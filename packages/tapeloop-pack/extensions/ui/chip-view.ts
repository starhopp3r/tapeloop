// /view-chip: the project's GDS layout as a picture in a panel (ADR 0012).
//
// The picture is KLayout's own render of the layout with the PDK's layer file, at exactly the
// panel's pixel size, shown with Kitty's graphics protocol as Unicode placeholder text. A terminal
// that does not answer the protocol's query gets no picture. Zooming renders the new region from
// the geometry; nothing enlarges an existing picture.
import { createHash } from "node:crypto";
import { createReadStream, existsSync, readFileSync, writeSync } from "node:fs";
import { join } from "node:path";
import { getCellDimensions, matchesKey, visibleWidth } from "@earendil-works/pi-tui";
import {
  type Box,
  boxHeight,
  boxWidth,
  type ChipLayout,
  centre,
  deleteImage,
  ensureIgnoredDir,
  fitView,
  formatCoord,
  formatPixel,
  type GraphicsSupport,
  MAX_PLACEHOLDER_CELLS,
  newImageId,
  type OpenedLayout,
  type PixelSize,
  type ProbeReply,
  panPixels,
  panStep,
  parseReplies,
  placeholderRows,
  probeSequence,
  type RenderServer,
  regionOf,
  scaleAt,
  scaleBarCells,
  supportFrom,
  transmitPng,
  type View,
  zoom,
} from "@tapeloop/shared";
import { card, clip, fit, spread } from "./box.ts";
import { finish, type Ink } from "./ink.ts";
import { panel } from "./panel.ts";

/** The keys, in the hint line. */
export const CHIP_KEYS = "+/- zoom · ←↑↓→ pan · f fit · q close";

/** Rows of the card that are not the picture: the blank, scale, source and keys lines. */
const TEXT_ROWS = 4;
/** Rows around the card: the panel's padding and the card's borders. */
const FRAME_ROWS = 4;
/** Columns around the picture: the panel's padding and the card's borders and spaces. */
const FRAME_COLS = 8;

/** The panel's fixed size and the picture's cells inside it. */
export interface ChipGeometry {
  width: number;
  height: number;
  imageColumns: number;
  imageRows: number;
}

/** The panel's size for a terminal: most of it, the picture at most MAX_PLACEHOLDER_CELLS a side. */
export function chipGeometry(columns: number, rows: number): ChipGeometry {
  const width = Math.max(20, Math.min(columns - 2, MAX_PLACEHOLDER_CELLS + FRAME_COLS));
  const height = Math.max(12, Math.min(rows - 2, MAX_PLACEHOLDER_CELLS + FRAME_ROWS + TEXT_ROWS));
  return {
    width,
    height,
    imageColumns: width - FRAME_COLS,
    imageRows: height - FRAME_ROWS - TEXT_ROWS,
  };
}

/** The cell size the picture is rendered for, and whether the terminal said so. */
export interface CellSize {
  widthPx: number;
  heightPx: number;
  /** "cell": the terminal reported it; "textArea": its text area divided by the grid; "estimated". */
  source: "cell" | "textArea" | "estimated";
}

export function pictureSize(g: ChipGeometry, cell: CellSize): PixelSize {
  return {
    width: Math.max(1, Math.round(g.imageColumns * cell.widthPx)),
    height: Math.max(1, Math.round(g.imageRows * cell.heightPx)),
  };
}

/** What the panel draws. */
export interface ChipViewState {
  layout: OpenedLayout;
  file: { rel: string; written: Date };
  pdk: string;
  geometry: ChipGeometry;
  cell: CellSize;
  view: View;
  /** The picture on screen: its image id and the view it shows. */
  shown?: { id: number; view: View; ms: number; cached: boolean };
  rendering: boolean;
  error?: string;
}

/** The panel's rows: always `geometry.height` rows of `geometry.width` columns. */
export function chipPanel(s: ChipViewState, ink: Ink): string[] {
  const g = s.geometry;
  const size = pictureSize(g, s.cell);
  const inner = g.width - 4;
  const cardInner = inner - 4;
  const shownView = s.shown?.view ?? s.view;
  const scale = scaleAt(s.layout.die, size, shownView.level);
  const c = centre(s.layout.die, size, shownView);
  const pictureRows = s.shown
    ? placeholderRows(s.shown.id, g.imageColumns, g.imageRows)
    : Array.from({ length: g.imageRows }, (_, i) =>
        i === Math.floor(g.imageRows / 2)
          ? centreText(ink.fg("dim", s.error ? "" : "rendering…"), g.imageColumns)
          : " ".repeat(g.imageColumns),
      );
  const bar = scaleBarCells(scale, s.cell.widthPx, Math.min(24, Math.floor(cardInner / 3)));
  const barGlyph = ink.caps.glyphs === "ascii" ? "=" : "━";
  const die = s.layout.die;
  const scaleLine = spread(
    `${ink.fg("accent", barGlyph.repeat(bar.cells))} ${bar.label}   ${ink.fg("dim", "1 px =")} ${formatPixel(scale)}`,
    ink.fg(
      "dim",
      `centre ${formatCoord(c.x)}, ${formatCoord(c.y)} µm · die ${formatCoord(boxWidth(die))} × ${formatCoord(boxHeight(die))} µm`,
    ),
    cardInner,
  );
  const cellNote =
    s.cell.source === "estimated" ? " · cell size estimated: the terminal did not report it" : "";
  const source = s.error
    ? ink.fg("error", s.error)
    : ink.fg("dim", `${s.file.rel} · written ${stamp(s.file.written)}${cellNote}`);
  const mark = s.rendering ? ink.fg("warning", "rendering…") : "";
  const keys = spread(ink.fg("dim", CHIP_KEYS), mark, cardInner);
  const text = finish([scaleLine, clip(source, cardInner), keys], ink);
  const rows = [...pictureRows, "", ...text];
  const box = card(ink, inner, `Chip · ${s.layout.top}`, s.pdk, rows);
  // The picture's rows are text the terminal draws as the image: finish() must not touch them.
  return panel({ width: g.width, maxRows: g.height, fill: ink.fill }, () => box).map((l) =>
    fit(l, g.width),
  );
}

function centreText(text: string, width: number): string {
  const left = Math.max(0, Math.floor((width - visibleWidth(text)) / 2));
  return fit(" ".repeat(left) + text, width);
}

function stamp(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** The part of pi-tui's TUI the panel and the probe use. */
export interface TuiLike {
  terminal: { write(data: string): void; columns: number; rows: number };
  requestRender(): void;
  addInputListener(
    listener: (data: string) => { consume?: boolean; data?: string } | undefined,
  ): () => void;
}

/**
 * Asks the terminal whether it can show the picture and how big a cell is. Replies to the two
 * graphics queries, the text area size and the device attributes are taken from the input; the
 * cell size reply is left for pi-tui too, which keeps its own copy.
 */
export function probeTerminal(tui: TuiLike, timeoutMs = 1500): Promise<GraphicsSupport> {
  const ids = { query: newImageId(), feature: newImageId() };
  const replies: ProbeReply[] = [];
  return new Promise((resolve) => {
    let finished = false;
    const finishWith = () => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      // Late graphics replies to these ids are still swallowed for a moment.
      setTimeout(off, 2000).unref?.();
      resolve(
        supportFrom(replies, ids, { columns: tui.terminal.columns, rows: tui.terminal.rows }),
      );
    };
    const off = tui.addInputListener((data) => {
      const found = parseReplies(data);
      if (found.length === 0) return undefined;
      replies.push(...found);
      const ours = found.every(
        (r) =>
          (r.kind === "graphics" && (r.id === ids.query || r.id === ids.feature)) ||
          (!finished && (r.kind === "textArea" || r.kind === "attributes")),
      );
      if (found.some((r) => r.kind === "attributes")) setTimeout(finishWith, 0);
      // The cell size reply goes on to pi-tui as well.
      return ours && !found.some((r) => r.kind === "cell") ? { consume: true } : undefined;
    });
    const timer = setTimeout(finishWith, timeoutMs);
    tui.terminal.write(probeSequence(ids.query, ids.feature));
  });
}

/** The cell size from the probe, else pi-tui's (its own query, or its 9×18 default): estimated. */
export function cellSizeFrom(support: GraphicsSupport): CellSize {
  if (support.cell && support.cell.widthPx > 0 && support.cell.heightPx > 0)
    return { ...support.cell };
  const d = getCellDimensions();
  return { widthPx: d.widthPx, heightPx: d.heightPx, source: "estimated" };
}

/** The SHA-256 of a file, streamed. */
export function fileHash(path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const h = createHash("sha256");
    createReadStream(path)
      .on("data", (d) => h.update(d))
      .on("error", reject)
      .on("end", () => resolve(h.digest("hex")));
  });
}

/** The cache file for one picture: keyed by the layout's content and everything the picture shows. */
export function cachePath(
  dir: string,
  key: {
    gds: string;
    lyp: string;
    klayout: string;
    box: Box;
    size: PixelSize;
    hidden: readonly number[];
  },
): string {
  const r = (n: number) => Math.round(n * 1e6) / 1e6;
  const text = JSON.stringify({
    ...key,
    box: [r(key.box.left), r(key.box.bottom), r(key.box.right), r(key.box.top)],
    hidden: [...key.hidden].sort((a, b) => a - b),
  });
  return join(dir, `${createHash("sha256").update(text).digest("hex").slice(0, 32)}.png`);
}

export interface ChipViewSession {
  root: string;
  layout: Extract<ChipLayout, { found: true }>;
  server: RenderServer;
  opened: OpenedLayout;
  gdsHash: string;
  lypHash: string;
  support: GraphicsSupport;
}

/** Every image id this process transmitted and has not deleted: freed at exit. */
const transmitted = new Set<number>();
let exitHooked = false;
function hookExit(): void {
  if (exitHooked) return;
  exitHooked = true;
  process.on("exit", () => {
    if (transmitted.size === 0) return;
    try {
      writeSync(1, [...transmitted].map(deleteImage).join(""));
    } catch {
      // The terminal is gone.
    }
  });
}

/**
 * The panel component: draws chipPanel, handles the keys, renders on demand and keeps the last
 * picture on screen until the next one is ready. `close()` deletes every image it transmitted and
 * stops the renderer.
 */
export function chipViewComponent(
  session: ChipViewSession,
  tui: TuiLike,
  ink: () => Ink,
  done: () => void,
) {
  hookExit();
  const geometry = chipGeometry(tui.terminal.columns, tui.terminal.rows);
  const cell = cellSizeFrom(session.support);
  const size = pictureSize(geometry, cell);
  const die = session.opened.die;
  const state: ChipViewState = {
    layout: session.opened,
    file: { rel: session.layout.rel, written: session.layout.written },
    pdk: session.layout.pdk,
    geometry,
    cell,
    view: fitView(die, size),
    rendering: false,
  };
  const cacheDir = ensureIgnoredDir(session.root, "views");
  let busy = false;
  let closed = false;
  const hidden: number[] = [];

  const sameView = (a: View, b: View) => a.level === b.level && a.cx === b.cx && a.cy === b.cy;

  const pump = async () => {
    if (busy || closed) return;
    const want = state.view;
    if (state.shown && sameView(state.shown.view, want)) {
      state.rendering = false;
      tui.requestRender();
      return;
    }
    busy = true;
    state.rendering = true;
    tui.requestRender();
    try {
      const box = regionOf(die, size, want);
      const out = cachePath(cacheDir, {
        gds: session.gdsHash,
        lyp: session.lypHash,
        klayout: session.server.klayout ?? "",
        box,
        size,
        hidden,
      });
      let ms = 0;
      const cached = existsSync(out);
      if (!cached) ms = (await session.server.render({ box, ...size, hidden, out })).ms;
      if (closed) return;
      const id = newImageId();
      tui.terminal.write(
        transmitPng(
          readFileSync(out).toString("base64"),
          id,
          geometry.imageColumns,
          geometry.imageRows,
        ),
      );
      transmitted.add(id);
      const old = state.shown?.id;
      state.shown = { id, view: want, ms, cached };
      delete state.error;
      tui.requestRender();
      // The old picture is deleted once the new one's text has been drawn over it.
      if (old !== undefined)
        setTimeout(() => {
          if (!closed && transmitted.delete(old)) tui.terminal.write(deleteImage(old));
        }, 250);
    } catch (e) {
      if (closed) return;
      state.error = `Rendering failed: ${e instanceof Error ? e.message : String(e)}`;
    } finally {
      busy = false;
      state.rendering = !closed && !!state.shown && !sameView(state.shown.view, state.view);
      if (!closed) {
        tui.requestRender();
        if (!state.error) void pump();
      }
    }
  };

  const close = () => {
    if (closed) return;
    closed = true;
    session.server.stop();
    const ids = [...transmitted];
    transmitted.clear();
    if (ids.length > 0) tui.terminal.write(ids.map(deleteImage).join(""));
  };

  const go = (next: View) => {
    if (sameView(next, state.view)) return;
    state.view = next;
    delete state.error;
    void pump();
    tui.requestRender();
  };

  void pump();

  return {
    state,
    render(_width: number): string[] {
      return chipPanel(state, ink());
    },
    handleInput(data: string): void {
      const step = panStep(size);
      if (matchesKey(data, "escape") || data === "q") {
        close();
        done();
        return;
      }
      if (data === "+" || data === "=") go(zoom(die, size, state.view, 1));
      else if (data === "-" || data === "_") go(zoom(die, size, state.view, -1));
      else if (data === "f" || data === "0") go(fitView(die, size));
      else if (matchesKey(data, "left") || data === "h")
        go(panPixels(die, size, state.view, -step.x, 0));
      else if (matchesKey(data, "right") || data === "l")
        go(panPixels(die, size, state.view, step.x, 0));
      else if (matchesKey(data, "up") || data === "k")
        go(panPixels(die, size, state.view, 0, step.y));
      else if (matchesKey(data, "down") || data === "j")
        go(panPixels(die, size, state.view, 0, -step.y));
    },
    invalidate() {},
    dispose: close,
    close,
  };
}
