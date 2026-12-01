// The /view-chip panel's drawing (ADR 0012): pure functions of the panel's state and its box, so its
// size, spacing and text are tested without a terminal. The host (panel-host.ts) gives the box from
// the screen as it is on every frame.
//
//   panel padding (PANEL_PAD_Y rows, PANEL_PAD_X columns, the panel's background)
//   ╭─ Chip · tt_um_example ──────────── sky130A · 161.00 × 111.52 µm ─╮
//   │                                                                  │  one blank row (PANEL_PAD_Y)
//   │  ██████████████████████████████████████████████████████████████  │  the drawing area: PANEL_PAD_X
//   │  ██████████████████████████████████████████████████████████████  │  columns from each border
//   │                                                                  │  one blank row (PANEL_PAD_Y)
//   │  Stale: the design changed since this harden (src/project.v).    │  only when it is stale
//   │  +/- zoom · ←↑↓→ pan · f fit · l layers · s save · i info · q    │  the keys
//   ╰──────────────────────────────────────────────────────────────────╯
//
// The drawing area holds Unicode placeholder cells only; the rows and columns around it are
// spaces, so no picture is ever drawn there. The file, where it came from, the die size and what a
// pixel covers are in the information view (i).

import { visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import {
  boxHeight,
  boxWidth,
  centre,
  formatCoord,
  formatPixel,
  type LayerInfo,
  MAX_PLACEHOLDER_CELLS,
  type OpenedLayout,
  type PixelSize,
  type Provenance,
  placeholderRows,
  type View,
} from "@tapeloop/shared";
import { card, clip, fit, spread } from "./box.ts";
import { finish, type Ink } from "./ink.ts";
import { PANEL_PAD_X, PANEL_PAD_Y, panel } from "./panel.ts";
import { fitBlocks, type PanelSizing, type Size, shortenHint } from "./panel-host.ts";

/** Gap between the card's border and the drawing area: the panel's own padding rule. */
export const AREA_GAP_X = PANEL_PAD_X;
export const AREA_GAP_Y = PANEL_PAD_Y;
/** Columns around the drawing area: panel padding, border, gap, on both sides. */
export const FRAME_COLS = 2 * (PANEL_PAD_X + 1 + AREA_GAP_X);
/** Rows around the drawing area: panel padding, borders, the gaps above and below, the keys. */
export const FRAME_ROWS = 2 * PANEL_PAD_Y + 2 + 2 * AREA_GAP_Y + 1;
/** Notes that may take a row of their own: stale (or a saved file), and an estimated cell size. */
export const MAX_NOTES = 2;
/** The smallest drawing area the panel shows a picture in. */
export const MIN_AREA = { columns: 20, rows: 4 };

/**
 * The panel's size (panel-host.ts): the whole room, the drawing area at most MAX_PLACEHOLDER_CELLS
 * a side. Below the minimum the host says it needs more room.
 */
export const CHIP_SIZING: PanelSizing = {
  want: () => ({
    width: MAX_PLACEHOLDER_CELLS + FRAME_COLS,
    height: MAX_PLACEHOLDER_CELLS + FRAME_ROWS + MAX_NOTES,
  }),
  min: { width: MIN_AREA.columns + FRAME_COLS, height: MIN_AREA.rows + FRAME_ROWS + MAX_NOTES },
};

/** Columns between the drawing area and a side column (/chip-art's settings list). */
export const SIDE_GAP = 2;

/** The panel's box and the drawing area's cells inside it. */
export interface ChipGeometry {
  width: number;
  height: number;
  imageColumns: number;
  imageRows: number;
  /** The drawing area's top-left cell within the panel. */
  areaX: number;
  areaY: number;
  /** Note rows under the drawing area. */
  notes: number;
  /** Rows above the drawing area (/chip-art's step bar). */
  top: number;
  /** Columns of a side column right of the drawing area, with its gap; 0 without one. */
  side: number;
}

/**
 * The geometry in a box, with `notes` note rows, `top` rows above the area and a side column of
 * `side` columns (its gap included); undefined when the area would be too small.
 */
export function chipGeometry(
  box: Size,
  notes = 0,
  layout: { top?: number; side?: number } = {},
): ChipGeometry | undefined {
  const top = layout.top ?? 0;
  const side = layout.side ?? 0;
  const imageColumns = Math.min(MAX_PLACEHOLDER_CELLS, box.width - FRAME_COLS - side);
  const imageRows = Math.min(MAX_PLACEHOLDER_CELLS, box.height - FRAME_ROWS - notes - top);
  if (imageColumns < MIN_AREA.columns || imageRows < MIN_AREA.rows) return undefined;
  return {
    width: imageColumns + FRAME_COLS + side,
    height: imageRows + FRAME_ROWS + notes + top,
    imageColumns,
    imageRows,
    areaX: PANEL_PAD_X + 1 + AREA_GAP_X,
    areaY: PANEL_PAD_Y + 1 + AREA_GAP_Y + top,
    notes,
    top,
    side,
  };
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
  cell: Pick<CellSize, "widthPx" | "heightPx">,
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

export type PanelMode = "picture" | "layers" | "info" | "keys";

/**
 * What another panel built on this one (/chip-art, ADR 0013) adds: its own title and keys, rows
 * under the drawing area, text in place of the picture, and its own information view.
 */
export interface ChipExtra {
  title: string;
  hint?: string[];
  /** Rows under the drawing area, above the keys, already inked: they take rows from the area. */
  rows: string[];
  /** The keys line's forms, longest first. */
  keys?: readonly string[];
  /** Rows in place of the drawing area (a form, a diff, the numbers without a picture). */
  area?: (columns: number, rows: number, ink: Ink) => string[];
  /** The information view's blocks, in place of /view-chip's. */
  info?: { heading: string; text: string[] }[];
  /** Rows above the drawing area, already inked (a step bar): they take rows from the area. */
  top?: string[];
  /** A column right of the drawing area (a settings list): its width and its rows for a height. */
  side?: { width: number; rows: (height: number, ink: Ink) => string[] };
  /** Every key of the picture mode for the key list (?), in place of the keys line's longest form. */
  allKeys?: string[];
  /** The keys line's forms are complete as given: the longest that fits, nothing added. */
  keysPlain?: boolean;
}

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
  /** The picture on screen: its image id, the view and the drawing area it was placed for. */
  shown?: { id: number; view: View; columns: number; rows: number; size: PixelSize };
  rendering: boolean;
  mode: PanelMode;
  layers: ListedLayer[];
  hidden: Set<string>;
  cursor: number;
  infoScroll: number;
  /** Mouse reports reach the panel (Pi's fullscreen mode). */
  mouse: boolean;
  /** A one-line note: a saved file, a failed render; `forms` are shorter whole sentences. */
  note?: { text: string; level: "info" | "error"; forms?: string[] };
  /** Another panel's additions (/chip-art). */
  extra?: ChipExtra;
  /** The last picture written to the terminal: its size and how long the write took. */
  lastSend?: { bytes: number; ms: number };
  /**
   * The last key's way to the screen (ADR 0012, Amendments, 2026-11-30): from the key to the
   * picture written, and its parts. Shown in the information view.
   */
  timing?: {
    keyToPicture: number;
    layoutMs: number;
    composeMs: number;
    sendMs: number;
    bytes: number;
  };
}

export const KEYS_LONG = "+/- zoom · ←↑↓→ pan · f fit · l layers · s save · i info · q close";
export const KEYS_SHORT = "+- zoom ←↑↓→ pan f fit l layers s save i info q close";
export const KEYS_TINY = "+- ←↑↓→ f l s i q";
const KEYS_MOUSE = "scroll zoom · drag pan · ";
const KEYS_LAYERS = "↑↓ move · space show/hide · o only this · h hide all · a show all · esc back";
const KEYS_INFO = "↑↓ scroll · esc back";
const KEYS_KEYS = "↑↓ scroll · esc back";

/** What a shortened keys line adds before its way out: the key that lists every key. */
export const MORE_KEYS = "? all keys";
const MORE_KEYS_SHORT = "? keys";

/** A keys form with the key list's key put before its last part (the way out). */
function withMore(form: string, more: string): string {
  const parts = form.split(" · ");
  const out = parts.pop() ?? "";
  return [...parts, more, out].filter((p) => p !== "").join(" · ");
}

/**
 * A keys line from its forms, longest (complete) first: the complete form when it fits; otherwise
 * the longest shorter form that fits with the key list's key ("? all keys", ADR 0006, Amendments)
 * before its way out, so no key is dropped without a way to see it, and the way out always stays.
 */
export function keysWithMore(forms: readonly string[], width: number): string {
  const full = forms[0] ?? "";
  if (visibleWidth(full) <= width) return full;
  for (const more of [MORE_KEYS, MORE_KEYS_SHORT])
    for (const f of forms.slice(1)) {
      const c = withMore(f, more);
      if (visibleWidth(c) <= width) return c;
    }
  // The narrowest: the key list and the way out only.
  const last = forms.at(-1) ?? full;
  const out = last.split(" · ").pop() ?? last;
  return shortenHint(`${MORE_KEYS_SHORT} · ${out}`, width);
}

/** The keys line for a mode and width: the complete form, or a shorter one with "? all keys". */
export function keysLine(mode: PanelMode, mouse: boolean, width: number): string {
  if (mode === "layers")
    return keysWithMore([KEYS_LAYERS, "↑↓ space o h a · esc back", "esc back"], width);
  if (mode === "info") return shortenHint(KEYS_INFO, width);
  if (mode === "keys") return shortenHint(KEYS_KEYS, width);
  return keysWithMore(
    [mouse ? KEYS_MOUSE + KEYS_LONG : KEYS_LONG, KEYS_LONG, KEYS_SHORT, KEYS_TINY],
    width,
  );
}

/** Every key of the picture mode, one per row, for the key list (?). */
export function allKeys(s: Pick<ChipViewState, "extra" | "mouse">): string[] {
  if (s.extra?.allKeys) return s.extra.allKeys;
  const full = s.extra?.keys?.[0] ?? (s.mouse ? KEYS_MOUSE + KEYS_LONG : KEYS_LONG);
  return [
    ...full.split(" · ").map((k) => k.trim()),
    `l, then: ${KEYS_LAYERS}`,
    "i or F1 information",
  ];
}

/** The longest of `forms` (longest first) that fits `width`; the last one otherwise. */
function longestFitting(forms: readonly string[], width: number): string {
  return forms.find((f) => visibleWidth(f) <= width) ?? forms.at(-1) ?? "";
}

/** A stale message's shorter forms: the whole, its first sentence, then a few words. */
function staleForms(stale: string): string[] {
  const first = stale.includes(" (") ? `${stale.slice(0, stale.indexOf(" ("))}.` : stale;
  return [stale, first, "Stale: the design changed.", "Stale layout"];
}

const CELL_FORMS = [
  "Cell size estimated: the terminal did not report it; i says more.",
  "Cell size estimated; i says more.",
  "Cell size estimated",
];

/** The note rows a state shows under the drawing area: stale (or a note), an estimated cell size. */
export function noteLines(
  s: Pick<ChipViewState, "provenance" | "cell" | "note" | "extra">,
  ink: Ink,
  width = Number.MAX_SAFE_INTEGER,
): string[] {
  const out: string[] = [...(s.extra?.rows ?? [])];
  if (s.note)
    out.push(
      ink.fg(
        s.note.level === "error" ? "error" : "success",
        longestFitting([s.note.text, ...(s.note.forms ?? [])], width),
      ),
    );
  else if (s.provenance.stale)
    out.push(ink.fg("warning", longestFitting(staleForms(s.provenance.stale), width)));
  if (s.cell.source === "estimated") out.push(ink.fg("warning", longestFitting(CELL_FORMS, width)));
  return out;
}

/** The rows above the area and the side column's columns (with its gap) a state needs. */
export function frameExtras(s: Pick<ChipViewState, "extra">): { top: number; side: number } {
  return {
    top: s.extra?.top?.length ?? 0,
    side: s.extra?.side ? s.extra.side.width + SIDE_GAP : 0,
  };
}

/** How many note rows a state needs: they take rows from the drawing area. */
export function noteCount(
  s: Pick<ChipViewState, "provenance" | "cell" | "note" | "extra">,
): number {
  return (
    (s.extra?.rows.length ?? 0) +
    (s.note || s.provenance.stale ? 1 : 0) +
    (s.cell.source === "estimated" ? 1 : 0)
  );
}

/** The die size for the title: "161.00 × 111.52 µm". */
export function dieWords(layout: OpenedLayout): string {
  return `${formatCoord(boxWidth(layout.die))} × ${formatCoord(boxHeight(layout.die))} µm`;
}

/**
 * The panel's rows: exactly `geometry.height` rows of `geometry.width` columns. Only the drawing
 * area's rows hold placeholder cells; the gap rows and columns are spaces in the panel's background.
 */
export function chipPanel(s: ChipViewState, ink: Ink): string[] {
  const g = s.geometry;
  const inner = g.width - 2 * PANEL_PAD_X;
  const content = inner - 2 * (1 + AREA_GAP_X);
  const side = " ".repeat(AREA_GAP_X - 1);
  const row = (text: string) => `${side}${fit(text, content)}${side}`;
  // The side column shows with the picture; the layer list, information and keys take its room.
  const sideCol = s.extra?.side && g.side > 0 && s.mode === "picture" ? s.extra.side : undefined;
  const areaCols = sideCol || (g.side > 0 && s.mode === "picture") ? g.imageColumns : content;
  const area = drawingArea(s, ink, areaCols);
  const sideRows = sideCol ? sideCol.rows(g.imageRows, ink).map((l) => fit(l, sideCol.width)) : [];
  const gap = " ".repeat(SIDE_GAP);
  const extraCols = sideCol ? content - g.imageColumns - SIDE_GAP - sideCol.width : 0;
  const notes = noteLines(s, ink, content)
    .slice(0, g.notes)
    .map((l) => clip(l, content));
  while (notes.length < g.notes) notes.push("");
  const mark = s.rendering ? ink.fg("warning", "rendering…") : "";
  const room = content - (mark ? visibleWidth("rendering…") + 2 : 0);
  const extraKeys = s.mode === "picture" ? s.extra?.keys : undefined;
  const keyText = extraKeys
    ? s.extra?.keysPlain
      ? shortenHint(longestFitting(extraKeys, room), room)
      : keysWithMore(extraKeys, room)
    : keysLine(s.mode, s.mouse, room);
  const keys = spread(ink.fg("dim", keyText), mark, content);
  const text = finish([...notes, keys], ink).map(row);
  const blank = Array.from({ length: AREA_GAP_Y }, () => row(""));
  const top = finish((s.extra?.top ?? []).slice(0, g.top), ink).map((l) => row(l));
  // Placeholder rows go in as they are: finish() would replace their characters.
  const areaRows = area.map((r, i) =>
    sideCol
      ? `${side}${r}${gap}${sideRows[i] ?? " ".repeat(sideCol.width)}${" ".repeat(Math.max(0, extraCols))}${side}`
      : `${side}${r}${side}`,
  );
  const rows = [...blank, ...top, ...areaRows, ...blank, ...text];
  // The die size beside the PDK when the title has room for both; the PDK alone otherwise.
  const hint = s.extra?.hint ?? [`${s.pdk} · ${dieWords(s.layout)}`, s.pdk];
  const box = card(ink, inner, s.extra?.title ?? `Chip · ${s.layout.top}`, hint, rows);
  return panel({ width: g.width, maxRows: g.height, fill: ink.fill }, () => box);
}

/** The drawing area's rows, each exactly `columns` wide. */
function drawingArea(s: ChipViewState, ink: Ink, columns: number): string[] {
  const g = s.geometry;
  if (s.mode === "layers") return layerRows(s, ink, columns, g.imageRows);
  if (s.mode === "info") return infoRows(s, ink, columns, g.imageRows);
  if (s.mode === "keys") return keyRows(s, ink, columns, g.imageRows);
  if (s.extra?.area) {
    const rows = s.extra.area(columns, g.imageRows, ink).map((l) => fit(l, columns));
    while (rows.length < g.imageRows) rows.push(" ".repeat(columns));
    return rows.slice(0, g.imageRows);
  }
  if (!s.shown) {
    return Array.from({ length: g.imageRows }, (_, i) =>
      i === Math.floor(g.imageRows / 2)
        ? centreText(finish([ink.fg("dim", "rendering…")], ink)[0] ?? "", columns)
        : " ".repeat(columns),
    );
  }
  // Until the picture is placed for a new area, its cells are cut to the area: never outside it.
  const c = Math.min(s.shown.columns, g.imageColumns);
  const r = Math.min(s.shown.rows, g.imageRows);
  const pic = placeholderRows(s.shown.id, c, r).map((l) => l + " ".repeat(columns - c));
  while (pic.length < g.imageRows) pic.push(" ".repeat(columns));
  return pic;
}

/** The layer list: the layers with shapes, their colour, name and whether they are shown. */
function layerRows(s: ChipViewState, ink: Ink, width: number, height: number): string[] {
  const hiddenCount = s.layers.filter((l) => s.hidden.has(l.key)).length;
  const head = finish(
    [
      ink.fg(
        "accent",
        `Layers with shapes: ${s.layers.length}${hiddenCount ? ` · ${hiddenCount} hidden` : ""}`,
      ),
    ],
    ink,
  ).map((l) => fit(l, width));
  const items = s.layers.map((l, i) => {
    const here = i === s.cursor;
    const on = !s.hidden.has(l.key);
    const box = ink.caps.glyphs === "ascii" ? (on ? "[x]" : "[ ]") : on ? "☑" : "☐";
    const swatch = ink.caps.color === "none" ? "" : `${hex(l.fill)}██\x1b[39m `;
    const mark = here ? ink.fg("accent", ink.caps.glyphs === "ascii" ? ">" : "›") : " ";
    const label = `${l.name || l.source}${l.name.includes(`${l.layer}/${l.datatype}`) ? "" : `  ${l.layer}/${l.datatype}`}`;
    const text = ink.fg(here ? "accent" : on ? "text" : "dim", label);
    return fit(`${mark} ${finish([box], ink)[0]} ${swatch}${text}`, width);
  });
  // The list scrolls with "↑/↓ N more", the highlighted layer always in view.
  const fitted = fitBlocks({
    head: [...head, " ".repeat(width)],
    body: items,
    focus: [s.cursor, s.cursor],
    height,
    width,
    ink,
  });
  const out = (fitted?.rows ?? head).map((l) => fit(l, width));
  while (out.length < height) out.push(" ".repeat(width));
  return out.slice(0, height);
}

function hex(colour: string): string {
  const n = Number.parseInt(colour.replace("#", ""), 16);
  return `\x1b[38;2;${(n >> 16) & 255};${(n >> 8) & 255};${n & 255}m`;
}

/** What the picture is, for the information view (i or F1): headings and paragraphs. */
export function infoText(
  s: Pick<
    ChipViewState,
    "renderer" | "pdk" | "cell" | "provenance" | "file" | "layout" | "view" | "shown" | "extra"
  >,
): { heading: string; text: string[] }[] {
  if (s.extra?.info) return s.extra.info;
  const view = s.shown?.view ?? s.view;
  const c = centre(s.layout.die, { width: 1, height: 1 }, view);
  return [
    {
      heading: "This layout",
      text: [
        `File: ${s.file.rel}, ${s.provenance.origin}.`,
        s.provenance.stale ??
          s.provenance.unknown ??
          s.provenance.current ??
          "It matches the design.",
        `Die: ${dieWords(s.layout)}. One pixel covers ${formatPixel(view.scale)} at this zoom; the view is centred on ${formatCoord(c.x)}, ${formatCoord(c.y)} µm.`,
      ],
    },
    {
      heading: "How it is drawn",
      text: [
        `By ${s.renderer}, KLayout's own renderer, with the ${s.pdk} PDK's KLayout layer properties file: every colour and stipple pattern is that file's. Each picture is rendered for exactly this region at the drawing area's pixel size, one sample per pixel, so the terminal never scales it and a micrometre is the same length across and down.`,
        "Zooming renders the new region from the geometry; it never enlarges a picture. Where shapes are smaller than a pixel, they are drawn as KLayout draws them.",
        s.cell.source === "estimated"
          ? "The terminal did not report its cell size, so the picture was rendered for an estimated one. The terminal fits it to the drawing area without stretching it, but a pixel on screen may not be exactly one rendered pixel."
          : `The terminal reported its cell size (${s.cell.source === "cell" ? "the cell itself" : "its text area divided by the grid"}), ${formatCoord(s.cell.widthPx)} × ${formatCoord(s.cell.heightPx)} pixels, so one rendered pixel is one pixel on screen.`,
      ],
    },
    {
      heading: "CI's picture looks different",
      text: [
        "The template's GitHub Actions publish gds_render.png, made by tt-support-tools with gdstk: gdstk's own colours, not the PDK's; no text labels; on IHP and GF the standard cells' layers drawn in a shuffled order; the lowest layers left out when a design is too complex; and the colours reduced by pngquant. It is the same geometry in other colours. TapeLoop's own test compares the two for size and placement, not colour; the colours are checked against the PDK's layer file instead.",
      ],
    },
    {
      heading: "Layers",
      text: [
        "l lists the layers that have shapes, with their colour from the layer file. Hiding one renders the picture again without it; o shows only the highlighted layer, h hides them all and a shows them all.",
      ],
    },
  ];
}

/** The key list (?): every key of the picture mode, scrolled. */
function keyRows(s: ChipViewState, ink: Ink, width: number, height: number): string[] {
  const lines = finish(
    [ink.fg("accent", "All keys"), ...allKeys(s).flatMap((k) => wrapTextWithAnsi(k, width))],
    ink,
  );
  const fitted = fitBlocks({ body: lines, scroll: s.infoScroll, height, width, ink });
  const out = (fitted?.rows ?? []).map((l) => fit(l, width));
  while (out.length < height) out.push(" ".repeat(width));
  return out.slice(0, height);
}

/** The information view's block about how quickly pictures reach the screen. */
export function timingBlock(
  s: Pick<ChipViewState, "timing">,
): { heading: string; text: string[] } | undefined {
  const t = s.timing;
  if (!t) return undefined;
  return {
    heading: "Picture timing",
    text: [
      `Last key to picture on screen: ${(t.keyToPicture / 1000).toFixed(2)} s. Of that: KLayout's layout ${(t.layoutMs / 1000).toFixed(2)} s (0 when it was already drawn), TapeLoop's drawing ${(t.composeMs / 1000).toFixed(2)} s, and writing the picture (${Math.round(t.bytes / 1024)} KB) to the terminal ${(t.sendMs / 1000).toFixed(2)} s. The write waits for the terminal to take the picture, so a slow terminal shows here.`,
    ],
  };
}

function infoLines(s: ChipViewState, ink: Ink, width: number): string[] {
  const lines: string[] = [];
  const timing = timingBlock(s);
  // The timing first, so it is in view without scrolling (ADR 0012, Amendments, 2026-11-30).
  for (const block of [...(timing ? [timing] : []), ...infoText(s)]) {
    if (lines.length > 0) lines.push("");
    lines.push(ink.fg("accent", block.heading));
    for (const p of block.text) lines.push(...wrapTextWithAnsi(p, width));
  }
  return finish(lines, ink);
}

function infoRows(s: ChipViewState, ink: Ink, width: number, height: number): string[] {
  const all = infoLines(s, ink, width);
  const fitted = fitBlocks({ body: all, scroll: s.infoScroll, height, width, ink });
  const out = (fitted?.rows ?? []).map((l) => fit(l, width));
  while (out.length < height) out.push(" ".repeat(width));
  return out.slice(0, height);
}

/** Lines in the information view, for scrolling. */
export function infoLength(s: ChipViewState, width: number): number {
  const timing = timingBlock(s);
  return [...(timing ? [timing] : []), ...infoText(s)].reduce(
    (n, b) => n + 2 + b.text.reduce((m, p) => m + wrapTextWithAnsi(p, width).length, 0),
    -1,
  );
}

function centreText(text: string, width: number): string {
  const left = Math.max(0, Math.floor((width - visibleWidth(text)) / 2));
  return fit(" ".repeat(left) + text, width);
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
  size: Pick<CellSize, "widthPx" | "heightPx">,
): { x: number; y: number } {
  return {
    x: (cell.column + 0.5) * size.widthPx,
    y: (g.imageRows - cell.row - 0.5) * size.heightPx,
  };
}
