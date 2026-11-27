// /view-chip's panel in the TUI (ADR 0012): asks the terminal about images, renders the drawing
// area's exact pixel size with KLayout, and shows it as Kitty Unicode placeholder text.
//
// The last picture stays on screen while the next renders; zooming renders the new region from the
// geometry. Closing deletes every image this panel transmitted; the caller stops the renderer.
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeSync } from "node:fs";
import { join, relative } from "node:path";
import { getCellDimensions, matchesKey, type TuiMouseEvent } from "@earendil-works/pi-tui";
import {
  type ChipLayout,
  centre,
  deleteImage,
  ensureIgnoredDir,
  fitView,
  type GraphicsSupport,
  newImageId,
  type OpenedLayout,
  type PictureKey,
  type ProbeReply,
  type Provenance,
  panPixels,
  panStep,
  parseReplies,
  picturePath,
  probeSequence,
  pruneCache,
  type RenderServer,
  regionOf,
  scaleAt,
  supportFrom,
  touch,
  transmitPng,
  type View,
  zoom,
} from "@tapeloop/shared";
import {
  areaCell,
  type CellSize,
  type ChipGeometry,
  type ChipViewState,
  cellPixel,
  chipGeometry,
  chipPanel,
  infoLength,
  type ListedLayer,
  noteRows,
  pictureSize,
  tooSmallPanel,
} from "./chip-panel.ts";
import type { Ink } from "./ink.ts";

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

export interface ChipViewSession {
  root: string;
  layout: Extract<ChipLayout, { found: true }>;
  provenance: Provenance;
  server: RenderServer;
  /** "KLayout 0.30.8" or "KLayout 0.30.7 in <image>". */
  renderer: string;
  opened: OpenedLayout;
  gdsHash: string;
  lypHash: string;
  support: GraphicsSupport;
  /** Mouse reports reach overlays (Pi's fullscreen mode). */
  mouse: boolean;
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

/** The layers the list shows: those with shapes, in the layer file's order. */
export function listedLayers(opened: OpenedLayout): ListedLayer[] {
  return opened.layers
    .filter((l) => l.used)
    .map((l) => ({ ...l, key: `${l.layer}/${l.datatype}` }));
}

/** Where cached pictures go: .tapeloop/views/cache/ (git-ignored). */
export function cacheDir(root: string): string {
  const dir = join(ensureIgnoredDir(root, "views"), "cache");
  mkdirSync(dir, { recursive: true });
  return dir;
}

const sameView = (a: View, b: View) => a.level === b.level && a.cx === b.cx && a.cy === b.cy;

/**
 * The panel component. `geometry` is the panel's size when it opened; on a resize it is made again
 * for the new terminal and the view keeps its centre and nearest scale.
 */
export function chipViewComponent(
  session: ChipViewSession,
  tui: TuiLike,
  ink: () => Ink,
  done: () => void,
  geometry: ChipGeometry,
) {
  hookExit();
  const cell = cellSizeFrom(session.support);
  // The cell-size note takes a row of its own: the geometry is made again with it.
  const t0 = geometry.terminal;
  geometry = chipGeometry(t0.columns, t0.rows, noteRows(cell)) ?? geometry;
  const die = session.opened.die;
  const state: ChipViewState = {
    layout: session.opened,
    file: { rel: session.layout.rel },
    provenance: session.provenance,
    pdk: session.layout.pdk,
    renderer: session.renderer,
    geometry,
    cell,
    view: fitView(die, pictureSize(geometry, cell)),
    rendering: false,
    mode: "picture",
    layers: listedLayers(session.opened),
    hidden: new Set(),
    cursor: 0,
    infoScroll: 0,
    mouse: session.mouse,
  };
  const dir = cacheDir(session.root);
  let tooSmall: { columns: number; rows: number } | undefined;
  let terminalSize = { ...geometry.terminal };
  /** The images this panel sent and has not deleted. */
  const mine = new Set<number>();
  let busy = false;
  let closed = false;
  let drag: { x: number; y: number } | undefined;
  /** The view and hidden set the shown picture was made for. */
  let shownKey = "";

  const size = () => pictureSize(state.geometry, cell);
  const wantKey = () =>
    JSON.stringify([
      state.view,
      [...state.hidden].sort(),
      state.geometry.imageColumns,
      state.geometry.imageRows,
    ]);
  const hiddenIndices = () =>
    session.opened.layers
      .filter((l) => state.hidden.has(`${l.layer}/${l.datatype}`))
      .map((l) => l.index);

  const key = (box: ReturnType<typeof regionOf>, px: ReturnType<typeof size>): PictureKey => ({
    gds: session.gdsHash,
    lyp: session.lypHash,
    klayout: session.renderer,
    box,
    size: px,
    hidden: [...state.hidden],
  });

  const pump = async () => {
    if (busy || closed || tooSmall) return;
    const target = wantKey();
    if (target === shownKey) {
      state.rendering = false;
      tui.requestRender();
      return;
    }
    busy = true;
    state.rendering = true;
    tui.requestRender();
    const view = state.view;
    const g = state.geometry;
    const px = size();
    try {
      const box = regionOf(die, px, view);
      const out = picturePath(dir, key(box, px));
      if (existsSync(out)) touch(out);
      else {
        await session.server.render({ box, ...px, hidden: hiddenIndices(), out });
        pruneCache(dir);
      }
      if (closed) return;
      const id = newImageId();
      tui.terminal.write(
        transmitPng(readFileSync(out).toString("base64"), id, g.imageColumns, g.imageRows),
      );
      transmitted.add(id);
      mine.add(id);
      const old = state.shown?.id;
      state.shown = { id, view, columns: g.imageColumns, rows: g.imageRows, size: px };
      shownKey = JSON.stringify([view, [...state.hidden].sort(), g.imageColumns, g.imageRows]);
      if (state.note?.level === "error") delete state.note;
      tui.requestRender();
      // The old picture is deleted once the new one's text has been drawn over it.
      if (old !== undefined)
        setTimeout(() => {
          if (!closed && mine.delete(old)) {
            transmitted.delete(old);
            tui.terminal.write(deleteImage(old));
          }
        }, 250).unref?.();
    } catch (e) {
      if (closed) return;
      state.note = {
        text: `Rendering failed: ${e instanceof Error ? e.message : String(e)}`,
        level: "error",
      };
      shownKey = target; // Not retried until the view changes.
    } finally {
      busy = false;
      if (!closed) {
        state.rendering = wantKey() !== shownKey;
        tui.requestRender();
        if (state.rendering) void pump();
      }
    }
  };

  const close = () => {
    if (closed) return;
    closed = true;
    const ids = [...mine];
    mine.clear();
    for (const id of ids) transmitted.delete(id);
    if (ids.length > 0) tui.terminal.write(ids.map(deleteImage).join(""));
  };

  const go = (next: View) => {
    if (sameView(next, state.view)) return;
    state.view = next;
    if (state.note?.level === "error") delete state.note;
    void pump();
    tui.requestRender();
  };

  /** A new terminal size: a new panel, the same centre, the nearest scale. */
  const resize = (columns: number, rows: number) => {
    const g = chipGeometry(columns, rows, noteRows(cell));
    if (!g) {
      tooSmall = { columns, rows };
      return;
    }
    tooSmall = undefined;
    const before = state.geometry;
    if (g.width === before.width && g.height === before.height) {
      state.geometry = g;
      return;
    }
    const oldSize = pictureSize(before, cell);
    const c = centre(die, oldSize, state.view);
    const scale = scaleAt(die, oldSize, state.view.level);
    state.geometry = g;
    const newSize = size();
    const fit0 = scaleAt(die, newSize, 0);
    const level = Math.round(2 * Math.log2(fit0 / scale));
    const s1 = scaleAt(die, newSize, level);
    state.view = panPixels(
      die,
      newSize,
      { level, cx: 0, cy: 0 },
      (c.x - die.left) / s1,
      (c.y - die.bottom) / s1,
    );
    void pump();
  };

  const save = () => {
    if (!state.shown) return;
    const box = regionOf(die, state.shown.size, state.shown.view);
    const from = picturePath(dir, key(box, state.shown.size));
    if (!existsSync(from)) return;
    const savedDir = join(ensureIgnoredDir(session.root, "views"), "saved");
    mkdirSync(savedDir, { recursive: true });
    const p = (n: number) => String(n).padStart(2, "0");
    const d = new Date();
    const name = `${session.opened.top}-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.png`;
    copyFileSync(from, join(savedDir, name));
    state.note = {
      text: `Saved ${relative(session.root, join(savedDir, name))} (${state.shown.size.width}×${state.shown.size.height} px)`,
      level: "info",
    };
  };

  void pump();

  return {
    state,
    render(_width: number): string[] {
      const t = tui.terminal;
      if (t.columns !== terminalSize.columns || t.rows !== terminalSize.rows) {
        terminalSize = { columns: t.columns, rows: t.rows };
        resize(t.columns, t.rows);
      }
      if (tooSmall) return tooSmallPanel(t.columns, t.rows, ink());
      return chipPanel(state, ink());
    },
    handleInput(data: string): void {
      const close1 = () => {
        close();
        done();
      };
      if (state.mode === "layers") {
        if (matchesKey(data, "escape") || data === "l") state.mode = "picture";
        else if (matchesKey(data, "up") || data === "k")
          state.cursor = Math.max(0, state.cursor - 1);
        else if (matchesKey(data, "down") || data === "j")
          state.cursor = Math.min(state.layers.length - 1, state.cursor + 1);
        else if (data === " " || matchesKey(data, "enter")) {
          const l = state.layers[state.cursor];
          if (l) {
            if (state.hidden.has(l.key)) state.hidden.delete(l.key);
            else state.hidden.add(l.key);
            void pump();
          }
        } else if (data === "a") {
          state.hidden.clear();
          void pump();
        } else if (data === "q") {
          close1();
          return;
        }
        tui.requestRender();
        return;
      }
      if (state.mode === "info") {
        const max = Math.max(
          0,
          infoLength(state, state.geometry.imageColumns) - state.geometry.imageRows,
        );
        if (matchesKey(data, "escape") || data === "i" || matchesKey(data, "f1"))
          state.mode = "picture";
        else if (matchesKey(data, "up") || data === "k")
          state.infoScroll = Math.max(0, state.infoScroll - 1);
        else if (matchesKey(data, "down") || data === "j")
          state.infoScroll = Math.min(max, state.infoScroll + 1);
        else if (data === "q") {
          close1();
          return;
        }
        tui.requestRender();
        return;
      }
      const px = size();
      const step = panStep(px);
      if (matchesKey(data, "escape") || data === "q") {
        close1();
        return;
      }
      delete state.note;
      if (data === "+" || data === "=") go(zoom(die, px, state.view, 1));
      else if (data === "-" || data === "_") go(zoom(die, px, state.view, -1));
      else if (data === "f" || data === "0") go(fitView(die, px));
      else if (matchesKey(data, "left")) go(panPixels(die, px, state.view, -step.x, 0));
      else if (matchesKey(data, "right")) go(panPixels(die, px, state.view, step.x, 0));
      else if (matchesKey(data, "up")) go(panPixels(die, px, state.view, 0, step.y));
      else if (matchesKey(data, "down")) go(panPixels(die, px, state.view, 0, -step.y));
      else if (data === "l") state.mode = "layers";
      else if (data === "i" || matchesKey(data, "f1")) {
        state.mode = "info";
        state.infoScroll = 0;
      } else if (data === "s") save();
      tui.requestRender();
    },
    handleMouse(e: TuiMouseEvent) {
      if (state.mode !== "picture" || tooSmall) return undefined;
      const g = state.geometry;
      const px = size();
      const at = areaCell(g, e.x, e.y);
      if (e.type === "wheel" && at) {
        const steps = (e.wheelDelta ?? 0) < 0 ? 1 : -1;
        go(zoom(die, px, state.view, steps, cellPixel(at, g, cell)));
        return { handled: true };
      }
      if (e.type === "press" && e.button === "left" && at) {
        drag = { x: e.x, y: e.y };
        return { capture: true };
      }
      if (e.type === "drag" && drag) {
        const dx = e.x - drag.x;
        const dy = e.y - drag.y;
        if (dx !== 0 || dy !== 0) {
          drag = { x: e.x, y: e.y };
          go(panPixels(die, px, state.view, -dx * cell.widthPx, dy * cell.heightPx));
        }
        return { handled: true };
      }
      if (e.type === "release" && drag) {
        drag = undefined;
        return { handled: true };
      }
      return undefined;
    },
    invalidate() {},
    dispose: close,
    close,
  };
}
