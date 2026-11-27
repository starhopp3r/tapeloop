// The /view-chip panel's drawing (ADR 0012): pure functions of the panel's state, so its size,
// spacing and text are tested without a terminal.
//
//   panel padding (PANEL_PAD_Y rows, PANEL_PAD_X columns, the panel's background)
//   ╭─ Chip · tt_um_example ─────────────────── sky130A ─╮
//   │                                                    │  one blank row (PANEL_PAD_Y)
//   │  ████████████████████████████████████████████████  │  the drawing area: PANEL_PAD_X columns
//   │  ████████████████████████████████████████████████  │  from each border
//   │                                                    │  one blank row (PANEL_PAD_Y)
//   │  ━━━━━━ 20 µm   1 px = 194 nm    centre … · die …  │  scale
//   │  runs/wokwi/final/gds/….gds · harden …, passed      │  where the layout came from
//   │  Matches the design.                               │  stale, or other notes
//   │  +/- zoom · ←↑↓→ pan · … · q close     rendering…  │  keys
//   ╰────────────────────────────────────────────────────╯
//
// The drawing area holds Unicode placeholder cells only; the rows and columns around it are
// spaces, so no picture is ever drawn there.

import { visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import {
  type Box,
  boxHeight,
  boxWidth,
  centre,
  eighthsBar,
  formatCoord,
  formatPixel,
  type LayerInfo,
  MAX_PLACEHOLDER_CELLS,
  type OpenedLayout,
  type PixelSize,
  type Provenance,
  placeholderRows,
  scaleAt,
  scaleBarCells,
  scaleBarEighths,
  type View,
} from "@tapeloop/shared";
import { card, clip, fit, spread } from "./box.ts";
import { finish, type Ink } from "./ink.ts";
import { PANEL_PAD_X, PANEL_PAD_Y, panel } from "./panel.ts";

/** Gap between the card's border and the drawing area: the panel's own padding rule. */
export const AREA_GAP_X = PANEL_PAD_X;
export const AREA_GAP_Y = PANEL_PAD_Y;
/** Text rows under the drawing area: scale, source, status, keys. */
export const TEXT_ROWS = 4;
/** Columns around the drawing area: panel padding, border, gap, on both sides. */
export const FRAME_COLS = 2 * (PANEL_PAD_X + 1 + AREA_GAP_X);
/** Rows around the drawing area and its text: panel padding, borders, the gaps above and below. */
export const FRAME_ROWS = 2 * PANEL_PAD_Y + 2 + 2 * AREA_GAP_Y;
/** The smallest drawing area the panel shows a picture in. */
export const MIN_AREA = { columns: 20, rows: 4 };

/** The panel's size and the drawing area's cells inside it. */
export interface ChipGeometry {
  width: number;
  height: number;
  imageColumns: number;
  imageRows: number;
  /** The drawing area's top-left cell within the panel. */
  areaX: number;
  areaY: number;
  /** Text rows under the drawing area: TEXT_ROWS, and one more for a note that must stay. */
  textRows: number;
  /** The terminal size it was made for. */
  terminal: { columns: number; rows: number };
}

/**
 * The panel for a terminal: all of it but one column and row on each side, the drawing area at most
 * MAX_PLACEHOLDER_CELLS a side. Undefined when the terminal is too small for MIN_AREA.
 */
export function chipGeometry(
  columns: number,
  rows: number,
  extraText = 0,
): ChipGeometry | undefined {
  const textRows = TEXT_ROWS + extraText;
  const width = Math.min(columns - 2, MAX_PLACEHOLDER_CELLS + FRAME_COLS);
  const height = Math.min(rows - 2, MAX_PLACEHOLDER_CELLS + FRAME_ROWS + textRows);
  const imageColumns = width - FRAME_COLS;
  const imageRows = height - FRAME_ROWS - textRows;
  if (imageColumns < MIN_AREA.columns || imageRows < MIN_AREA.rows) return undefined;
  return {
    width,
    height,
    imageColumns,
    imageRows,
    areaX: PANEL_PAD_X + 1 + AREA_GAP_X,
    areaY: PANEL_PAD_Y + 1 + AREA_GAP_Y,
    textRows,
    terminal: { columns, rows },
  };
}

/** The smallest terminal that shows a picture (with the cell-size note: one row more). */
export const MIN_TERMINAL = {
  columns: MIN_AREA.columns + FRAME_COLS + 2,
  rows: MIN_AREA.rows + FRAME_ROWS + TEXT_ROWS + 2,
};

/** Rows the cell-size note takes: it has a row of its own, so nothing else can push it out. */
export function noteRows(cell: Pick<CellSize, "source">): number {
  return cell.source === "estimated" ? 1 : 0;
}

/** The cell size the picture is rendered for, and whether the terminal said so. */
export interface CellSize {
  widthPx: number;
  heightPx: number;
  /** "cell": the terminal reported it; "textArea": its text area divided by the grid; "estimated". */
  source: "cell" | "textArea" | "estimated";
}

/** The drawing area's exact pixel size: the picture is rendered at it, so nothing is scaled. */
export function pictureSize(
  g: Pick<ChipGeometry, "imageColumns" | "imageRows">,
  cell: CellSize,
): PixelSize {
  return {
    width: Math.max(1, Math.round(g.imageColumns * cell.widthPx)),
    height: Math.max(1, Math.round(g.imageRows * cell.heightPx)),
  };
}

/** A layer as the list shows it. */
export interface ListedLayer extends LayerInfo {
  /** "layer/datatype": how hidden layers are keyed. */
  key: string;
}

export type PanelMode = "picture" | "layers" | "info";

/** What the panel draws. */
export interface ChipViewState {
  layout: OpenedLayout;
  file: { rel: string };
  provenance: Provenance;
  pdk: string;
  /** "KLayout 0.30.8", or with the image it runs in. */
  renderer: string;
  geometry: ChipGeometry;
  cell: CellSize;
  view: View;
  /** The picture on screen: its image id, the view and the drawing area it was made for. */
  shown?: { id: number; view: View; columns: number; rows: number; size: PixelSize };
  rendering: boolean;
  mode: PanelMode;
  layers: ListedLayer[];
  hidden: Set<string>;
  cursor: number;
  infoScroll: number;
  /** Mouse reports reach the panel (Pi's fullscreen mode). */
  mouse: boolean;
  /** A one-line note: a saved file, a failed render. */
  note?: { text: string; level: "info" | "error" };
}

export const KEYS_LONG = "+/- zoom · ←↑↓→ pan · f fit · l layers · s save · i info · q close";
export const KEYS_SHORT = "+- zoom ←↑↓→ pan f fit l layers s save i info q close";
const KEYS_MOUSE = "scroll zoom · drag pan · ";
const KEYS_LAYERS = "↑↓ move · space show/hide · a show all · esc back";
const KEYS_INFO = "↑↓ scroll · esc back";

/** The keys line for a mode and width: the longest form that fits. */
export function keysLine(mode: PanelMode, mouse: boolean, width: number): string {
  if (mode === "layers") return KEYS_LAYERS;
  if (mode === "info") return KEYS_INFO;
  for (const k of [mouse ? KEYS_MOUSE + KEYS_LONG : "", KEYS_LONG, KEYS_SHORT])
    if (k && visibleWidth(k) <= width) return k;
  return KEYS_SHORT;
}

/**
 * The panel's rows: always `geometry.height` rows of `geometry.width` columns. Only the drawing
 * area's rows hold placeholder cells; the gap rows and columns are spaces in the panel's background.
 */
export function chipPanel(s: ChipViewState, ink: Ink): string[] {
  const g = s.geometry;
  const inner = g.width - 2 * PANEL_PAD_X;
  const content = inner - 2 * (1 + AREA_GAP_X);
  const side = " ".repeat(AREA_GAP_X - 1);
  const row = (text: string) => `${side}${fit(text, content)}${side}`;
  const area = drawingArea(s, ink, content);
  const text = finish(textRows(s, ink, content), ink).map(row);
  const blank = Array.from({ length: AREA_GAP_Y }, () => row(""));
  // Placeholder rows go in as they are: finish() would replace their characters.
  const rows = [...blank, ...area.map((r) => `${side}${r}${side}`), ...blank, ...text];
  const box = card(ink, inner, `Chip · ${s.layout.top}`, s.pdk, rows);
  return panel({ width: g.width, maxRows: g.height, fill: ink.fill }, () => box);
}

/** The drawing area's rows, each exactly `columns` wide. */
function drawingArea(s: ChipViewState, ink: Ink, columns: number): string[] {
  const g = s.geometry;
  if (s.mode === "layers") return layerRows(s, ink, columns, g.imageRows);
  if (s.mode === "info") return infoRows(s, ink, columns, g.imageRows);
  if (!s.shown) {
    return Array.from({ length: g.imageRows }, (_, i) =>
      i === Math.floor(g.imageRows / 2)
        ? centreText(finish([ink.fg("dim", "rendering…")], ink)[0] ?? "", columns)
        : " ".repeat(columns),
    );
  }
  // After a resize the last picture is shown, cut to the new area, until the new one is ready.
  const c = Math.min(s.shown.columns, g.imageColumns);
  const r = Math.min(s.shown.rows, g.imageRows);
  const pic = placeholderRows(s.shown.id, c, r).map((l) => l + " ".repeat(columns - c));
  while (pic.length < g.imageRows) pic.push(" ".repeat(columns));
  return pic;
}

function textRows(s: ChipViewState, ink: Ink, width: number): string[] {
  const shown = s.shown?.view ?? s.view;
  const size = s.shown?.size ?? pictureSize(s.geometry, s.cell);
  const scale = scaleAt(s.layout.die, size, shown.level);
  const c = centre(s.layout.die, size, shown);
  const die = s.layout.die;
  const maxCells = Math.max(4, Math.min(24, Math.floor(width / 4)));
  // Eighths of a cell put a round length within a sixteenth of a cell; the ASCII glyph set has no
  // partial blocks, so its bar is whole cells with the exact length it covers.
  let barText: string;
  let barLabel: string;
  if (ink.caps.glyphs === "ascii") {
    const b = scaleBarCells(scale, s.cell.widthPx, maxCells);
    barText = "=".repeat(b.cells);
    barLabel = b.label;
  } else {
    const b = scaleBarEighths(scale, s.cell.widthPx, maxCells);
    barText = eighthsBar(b.eighths);
    barLabel = b.label;
  }
  const scaleLine = spread(
    `${ink.fg("accent", barText)} ${barLabel}   ${ink.fg("dim", "1 px =")} ${formatPixel(scale)}`,
    ink.fg(
      "dim",
      `centre ${formatCoord(c.x)}, ${formatCoord(c.y)} µm · die ${formatCoord(boxWidth(die))} × ${formatCoord(boxHeight(die))} µm`,
    ),
    width,
  );
  const source = spread(
    ink.fg("dim", `${s.file.rel} · ${s.provenance.origin}`),
    ink.fg("dim", s.renderer),
    width,
  );
  const status = s.note
    ? ink.fg(s.note.level === "error" ? "error" : "success", s.note.text)
    : s.provenance.stale
      ? ink.fg("warning", s.provenance.stale)
      : s.provenance.unknown
        ? ink.fg("dim", s.provenance.unknown)
        : ink.fg("dim", s.provenance.current ?? "Matches the design.");
  const cellNote =
    s.cell.source === "estimated"
      ? [
          clip(
            ink.fg(
              "warning",
              "Cell size estimated: the terminal did not report it, so one rendered pixel may not be one screen pixel.",
            ),
            width,
          ),
        ]
      : [];
  const mark = s.rendering ? ink.fg("warning", "rendering…") : "";
  const room = width - (mark ? visibleWidth("rendering…") + 2 : 0);
  const keys = spread(ink.fg("dim", keysLine(s.mode, s.mouse, room)), mark, width);
  return [scaleLine, source, clip(status, width), ...cellNote, keys];
}

/** The layer list: the layers with shapes, their colour, name and whether they are shown. */
function layerRows(s: ChipViewState, ink: Ink, width: number, height: number): string[] {
  const hiddenCount = s.layers.filter((l) => s.hidden.has(l.key)).length;
  const head = ink.fg(
    "accent",
    `Layers with shapes: ${s.layers.length}${hiddenCount ? ` · ${hiddenCount} hidden` : ""}`,
  );
  const room = Math.max(1, height - 2);
  const top = Math.max(0, Math.min(s.cursor - Math.floor(room / 2), s.layers.length - room));
  const items = s.layers.slice(top, top + room).map((l, i) => {
    const here = top + i === s.cursor;
    const on = !s.hidden.has(l.key);
    const box = ink.caps.glyphs === "ascii" ? (on ? "[x]" : "[ ]") : on ? "☑" : "☐";
    const swatch = ink.caps.color === "none" ? "" : `${hex(l.fill)}██\x1b[39m `;
    const mark = here ? ink.fg("accent", ink.caps.glyphs === "ascii" ? ">" : "›") : " ";
    const label = `${l.name || l.source}${l.name.includes(`${l.layer}/${l.datatype}`) ? "" : `  ${l.layer}/${l.datatype}`}`;
    const text = ink.fg(here ? "accent" : on ? "text" : "dim", label);
    return fit(`${mark} ${finish([box], ink)[0]} ${swatch}${text}`, width);
  });
  const out = [fit(finish([head], ink)[0] ?? "", width), " ".repeat(width), ...items];
  while (out.length < height) out.push(" ".repeat(width));
  return out.slice(0, height);
}

function hex(colour: string): string {
  const n = Number.parseInt(colour.replace("#", ""), 16);
  return `\x1b[38;2;${(n >> 16) & 255};${(n >> 8) & 255};${n & 255}m`;
}

/** What the picture is, for the information view (i or F1). */
export function infoText(
  s: Pick<ChipViewState, "renderer" | "pdk" | "cell" | "provenance">,
): string[] {
  return [
    "What you are looking at",
    `The layout file drawn by ${s.renderer}, KLayout's own renderer, with the ${s.pdk} PDK's KLayout layer properties file: every colour and stipple pattern is that file's. Each picture is rendered for exactly this region at the drawing area's pixel size, one sample per pixel, so the terminal never scales it and a micrometre is the same length across and down.`,
    "Zooming renders the new region from the geometry; it never enlarges a picture. Where shapes are smaller than a pixel, the scale line says how much one pixel covers.",
    s.cell.source === "estimated"
      ? "The terminal did not report its cell size, so the picture was rendered for an estimated one. The terminal fits it to the drawing area without stretching it, but a pixel on screen may not be exactly one rendered pixel."
      : `The terminal reported its cell size (${s.cell.source === "cell" ? "the cell itself" : "its text area divided by the grid"}), so one rendered pixel is one pixel on screen.`,
    "CI's picture looks different",
    "The template's GitHub Actions publish gds_render.png, made by tt-support-tools with gdstk: gdstk's own colours, not the PDK's; no text labels; on IHP and GF the standard cells' layers drawn in a shuffled order; the lowest layers left out when a design is too complex; and the colours reduced by pngquant. It is the same geometry in other colours. TapeLoop's own test compares the two for size and placement, not colour; the colours are checked against the PDK's layer file instead.",
    "Layers",
    "l lists the layers that have shapes, with their colour from the layer file. Hiding one renders the picture again without it.",
  ];
}

function infoRows(s: ChipViewState, ink: Ink, width: number, height: number): string[] {
  const lines: string[] = [];
  infoText(s).forEach((p, i) => {
    const heading = i % 2 === 0 && p.length < 40;
    if (heading && lines.length > 0) lines.push("");
    if (heading) lines.push(ink.fg("accent", p));
    else lines.push(...wrapTextWithAnsi(p, width));
  });
  const top = Math.max(0, Math.min(s.infoScroll, lines.length - height));
  const out = finish(lines.slice(top, top + height), ink).map((l) => fit(l, width));
  while (out.length < height) out.push(" ".repeat(width));
  return out;
}

/** Lines in the information view, for scrolling. */
export function infoLength(s: ChipViewState, width: number): number {
  return infoText(s).reduce(
    (n, p, i) => n + (i % 2 === 0 && p.length < 40 ? 2 : wrapTextWithAnsi(p, width).length),
    0,
  );
}

function centreText(text: string, width: number): string {
  const left = Math.max(0, Math.floor((width - visibleWidth(text)) / 2));
  return fit(" ".repeat(left) + text, width);
}

/** The panel for a terminal too small for a picture: what size it needs. */
export function tooSmallPanel(columns: number, rows: number, ink: Ink): string[] {
  const width = Math.max(1, columns - 2);
  const text = `The terminal is ${columns}×${rows}; /view-chip needs at least ${MIN_TERMINAL.columns}×${MIN_TERMINAL.rows}. Make the window larger, or press q to close.`;
  return panel({ width, maxRows: Math.max(1, rows - 2), fill: ink.fill }, (w) =>
    finish(wrapTextWithAnsi(text, w), ink),
  );
}

/** The drawing area's cell under a panel position, or undefined outside it. */
export function areaCell(
  g: ChipGeometry,
  x: number,
  y: number,
): { column: number; row: number } | undefined {
  const column = x - g.areaX;
  const row = y - g.areaY;
  if (column < 0 || row < 0 || column >= g.imageColumns || row >= g.imageRows) return undefined;
  return { column, row };
}

/** A picture pixel from the lower-left corner for the middle of an area cell. */
export function cellPixel(
  cell: { column: number; row: number },
  g: ChipGeometry,
  size: CellSize,
): { x: number; y: number } {
  return {
    x: (cell.column + 0.5) * size.widthPx,
    y: (g.imageRows - cell.row - 0.5) * size.heightPx,
  };
}

/** Kept for the region type in tests. */
export type { Box };
