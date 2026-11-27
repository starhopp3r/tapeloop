// /view-chip's panel in the TUI (ADR 0012): asks the terminal about images, renders the drawing
// area's exact pixel size with KLayout, and shows it as Kitty Unicode placeholder text.
//
// The last picture stays on screen while the next renders; zooming renders the new region from the
// geometry. Closing deletes every image this panel transmitted; the caller stops the renderer.
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeSync } from "node:fs";
import { join, relative } from "node:path";
import { getCellDimensions, matchesKey, type TuiMouseEvent } from "@earendil-works/pi-tui";
import {
  CELL_QUERY,
  type ChipLayout,
  cellFromResize,
  clampCentre,
  deleteImage,
  ensureIgnoredDir,
  fitView,
  type GraphicsSupport,
  IN_BAND_RESIZE_OFF,
  IN_BAND_RESIZE_ON,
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
  supportFrom,
  touch,
  transmitPng,
  type View,
  zoom,
} from "@tapeloop/shared";
import {
  areaCell,
  type CellSize,
  type ChipExtra,
  type ChipGeometry,
  type ChipViewState,
  cellPixel,
  chipGeometry,
  chipPanel,
  infoLength,
  type ListedLayer,
  noteCount,
  pictureSize,
} from "./chip-panel.ts";
import type { Ink } from "./ink.ts";
import type { Size } from "./panel-host.ts";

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
/** In-band resize reports are on while a panel is open: turned off at exit. */
let reportsOn = 0;
let exitHooked = false;
function hookExit(): void {
  if (exitHooked) return;
  exitHooked = true;
  process.on("exit", () => {
    if (transmitted.size === 0 && reportsOn === 0) return;
    try {
      writeSync(
        1,
        `${[...transmitted].map(deleteImage).join("")}${reportsOn > 0 ? IN_BAND_RESIZE_OFF : ""}`,
      );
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

const sameView = (a: View, b: View) => a.scale === b.scale && a.cx === b.cx && a.cy === b.cy;

/**
 * What another panel built on this one adds (/chip-art, ADR 0013). Without hooks the panel is
 * /view-chip exactly.
 */
export interface ChipHooks {
  /** Title, rows, keys, drawing-area text and information view, read on every frame. */
  extra?: () => ChipExtra | undefined;
  /** Part of what decides a picture's pixels besides the view (the art's state). */
  key?: () => string;
  /** Run, under the renderer's lock, before a picture is rendered (sets the art's overlay). */
  prepare?: () => Promise<void>;
  /** Keys first: true when handled; "close" to close the panel. */
  onKey?: (data: string, mode: ChipViewState["mode"]) => boolean | "close";
  /** False in a terminal without pictures: nothing is rendered or sent unless asked. */
  pictures?: boolean;
}

/** The quiet time after the last change of size before the sharp picture is rendered. */
export const SETTLE_MS = 250;
/** How long to wait for the terminal's cell size after asking again. */
export const CELL_WAIT_MS = 300;

/**
 * The panel component, drawn in the box the host gives on every frame. A new box (a resize, a font
 * size change) lays the panel out again at once and re-places the current picture for the new
 * cells, so a picture always shows and never outside the drawing area; once the size has been still
 * for SETTLE_MS it asks the terminal's cell size again and renders the sharp picture at the drawing
 * area's exact new pixel size. The view keeps its centre and scale, or fits again when it was fitted.
 */
export function chipViewComponent(
  session: ChipViewSession,
  tui: TuiLike,
  ink: () => Ink,
  done: () => void,
  first: Size,
  hooks: ChipHooks = {},
) {
  hookExit();
  const pictures = hooks.pictures !== false;
  const die = session.opened.die;
  const cell: CellSize = cellSizeFrom(session.support);
  const probe = { provenance: session.provenance, cell };
  const g0 =
    chipGeometry(first, noteCount(probe)) ??
    (chipGeometry({ width: 1000, height: 1000 }, noteCount(probe)) as ChipGeometry);
  const state: ChipViewState = {
    layout: session.opened,
    file: { rel: session.layout.rel },
    provenance: session.provenance,
    pdk: session.layout.pdk,
    renderer: session.renderer,
    geometry: g0,
    cell,
    view: fitView(die, pictureSize(g0, cell)),
    rendering: false,
    mode: "picture",
    layers: listedLayers(session.opened),
    hidden: new Set(),
    cursor: 0,
    infoScroll: 0,
    mouse: session.mouse,
  };
  const dir = cacheDir(session.root);
  let busy = false;
  let closed = false;
  let drag: { x: number; y: number } | undefined;
  /** The view was fitted to the whole chip: a resize fits it again. */
  let fitted = true;
  /** The view, hidden layers and pixel size the shown picture was rendered for. */
  let shownKey = "";
  /** The shown picture's file, for placing it again on a new area. */
  let shownFile = "";
  /** Until the size has been still for SETTLE_MS, nothing is rendered sharp. */
  let settling = false;
  let settleTimer: NodeJS.Timeout | undefined;
  let placeTimer: NodeJS.Timeout | undefined;
  let cellWaiter: ((c: { widthPx: number; heightPx: number } | undefined) => void) | undefined;
  /** The images this panel sent and has not deleted. */
  const mine = new Set<number>();

  const size = () => pictureSize(state.geometry, state.cell);
  const wantKey = () =>
    JSON.stringify([
      state.view,
      [...state.hidden].sort(),
      size(),
      state.geometry.imageColumns,
      state.geometry.imageRows,
      hooks.key?.() ?? "",
    ]);
  /** The renderer is used by one request pair at a time (an overlay and its render). */
  let lock: Promise<unknown> = Promise.resolve();
  const exclusive = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = lock.then(fn, fn);
    lock = run.catch(() => undefined);
    return run;
  };
  const hiddenIndices = () =>
    session.opened.layers
      .filter((l) => state.hidden.has(`${l.layer}/${l.datatype}`))
      .map((l) => l.index);
  const key = (box: ReturnType<typeof regionOf>, px: ReturnType<typeof size>): PictureKey => ({
    gds: hooks.key ? `${session.gdsHash}:${hooks.key()}` : session.gdsHash,
    lyp: session.lypHash,
    klayout: session.renderer,
    box,
    size: px,
    hidden: [...state.hidden],
  });

  const send = (file: string | Buffer, columns: number, rows: number): number => {
    const id = newImageId();
    const data = typeof file === "string" ? readFileSync(file) : file;
    tui.terminal.write(transmitPng(data.toString("base64"), id, columns, rows));
    transmitted.add(id);
    mine.add(id);
    return id;
  };
  const dropLater = (old: number | undefined) => {
    if (old === undefined) return;
    // Deleted once the new picture's text has been drawn over the old one's.
    setTimeout(() => {
      if (!closed && mine.delete(old)) {
        transmitted.delete(old);
        tui.terminal.write(deleteImage(old));
      }
    }, 250).unref?.();
  };

  const pump = async () => {
    if (busy || closed || settling || !pictures) return;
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
        await exclusive(async () => {
          await hooks.prepare?.();
          await session.server.render({ box, ...px, hidden: hiddenIndices(), out });
        });
        pruneCache(dir);
      }
      if (closed) return;
      // A resize while it rendered: this picture is for the old area; render again once settled.
      if (g !== state.geometry || settling) return;
      const id = send(out, g.imageColumns, g.imageRows);
      const old = state.shown?.id;
      state.shown = { id, view, columns: g.imageColumns, rows: g.imageRows, size: px };
      shownKey = target;
      shownFile = out;
      if (state.note?.level === "error") delete state.note;
      tui.requestRender();
      dropLater(old);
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
        state.rendering = settling || wantKey() !== shownKey;
        tui.requestRender();
        if (!settling && wantKey() !== shownKey) void pump();
      }
    }
  };

  /** The picture on screen, placed again for the drawing area as it is now (same pixels). */
  const placeAgain = () => {
    placeTimer = undefined;
    const g = state.geometry;
    if (closed || !state.shown || !shownFile || !existsSync(shownFile)) return;
    if (state.shown.columns === g.imageColumns && state.shown.rows === g.imageRows) return;
    const old = state.shown.id;
    const id = send(shownFile, g.imageColumns, g.imageRows);
    state.shown = { ...state.shown, id, columns: g.imageColumns, rows: g.imageRows };
    tui.requestRender();
    dropLater(old);
  };

  /** Asks the terminal's cell size again; resolves with it, or undefined when it does not answer. */
  const askCell = () =>
    new Promise<{ widthPx: number; heightPx: number } | undefined>((resolve) => {
      const t = setTimeout(() => {
        cellWaiter = undefined;
        resolve(undefined);
      }, CELL_WAIT_MS);
      t.unref?.();
      cellWaiter = (c) => {
        clearTimeout(t);
        cellWaiter = undefined;
        resolve(c);
      };
      tui.terminal.write(CELL_QUERY);
    });

  const settle = async () => {
    settleTimer = undefined;
    if (closed) return;
    const asked = await askCell();
    if (closed || settleTimer) return;
    if (asked) Object.assign(state.cell, asked, { source: "cell" as const });
    // A new cell size can change the notes (the estimate's row) and so the area.
    relayout(lastBox, false);
    const px = size();
    state.view = fitted ? fitView(die, px) : clampCentre(die, state.view);
    settling = false;
    state.rendering = pictures && wantKey() !== shownKey;
    tui.requestRender();
    void pump();
  };

  const settleSoon = () => {
    settling = true;
    state.rendering = pictures;
    if (settleTimer) clearTimeout(settleTimer);
    settleTimer = setTimeout(() => void settle(), SETTLE_MS);
    settleTimer.unref?.();
  };

  let lastBox: Size = first;
  /** A new box: the panel laid out again now; the picture placed again soon, rendered once settled. */
  const relayout = (box: Size, fromResize = true) => {
    lastBox = box;
    const g = chipGeometry(box, noteCount(state));
    if (!g) return;
    const before = state.geometry;
    const changed =
      g.width !== before.width ||
      g.height !== before.height ||
      g.imageColumns !== before.imageColumns ||
      g.imageRows !== before.imageRows;
    state.geometry = g;
    if (!changed) return;
    if (!placeTimer) {
      placeTimer = setTimeout(placeAgain, 60);
      placeTimer.unref?.();
    }
    if (fromResize) settleSoon();
  };

  // The terminal's in-band resize reports, and its answers about the cell size.
  tui.terminal.write(IN_BAND_RESIZE_ON);
  reportsOn++;
  const offInput = tui.addInputListener((data) => {
    const found = parseReplies(data);
    if (found.length === 0) return undefined;
    let ours = true;
    for (const r of found) {
      if (r.kind === "resize") {
        const c = cellFromResize(r);
        if (c) Object.assign(state.cell, c, { source: "cell" as const });
        settleSoon();
        tui.requestRender();
      } else if (r.kind === "cell") {
        cellWaiter?.({ widthPx: r.widthPx, heightPx: r.heightPx });
        ours = false; // pi-tui keeps its own copy too
      } else if (r.kind === "textArea") {
        const t = tui.terminal;
        if (cellWaiter && t.columns > 0 && t.rows > 0)
          cellWaiter({ widthPx: r.widthPx / t.columns, heightPx: r.heightPx / t.rows });
      } else ours = false;
    }
    return ours ? { consume: true } : undefined;
  });

  const close = () => {
    if (closed) return;
    closed = true;
    if (settleTimer) clearTimeout(settleTimer);
    if (placeTimer) clearTimeout(placeTimer);
    offInput();
    const ids = [...mine];
    mine.clear();
    for (const id of ids) transmitted.delete(id);
    reportsOn = Math.max(0, reportsOn - 1);
    tui.terminal.write(`${ids.map(deleteImage).join("")}${IN_BAND_RESIZE_OFF}`);
  };

  const go = (next: View, keepFit = false) => {
    if (sameView(next, state.view)) return;
    state.view = next;
    fitted = keepFit;
    if (state.note?.level === "error") delete state.note;
    void pump();
    tui.requestRender();
  };

  const save = () => {
    if (!state.shown || !shownFile || !existsSync(shownFile)) return;
    const savedDir = join(ensureIgnoredDir(session.root, "views"), "saved");
    mkdirSync(savedDir, { recursive: true });
    const p = (n: number) => String(n).padStart(2, "0");
    const d = new Date();
    const name = `${session.opened.top}-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.png`;
    copyFileSync(shownFile, join(savedDir, name));
    state.note = {
      text: `Saved ${relative(session.root, join(savedDir, name))} (${state.shown.size.width}×${state.shown.size.height} px)`,
      level: "info",
    };
    relayout(lastBox, false);
  };

  let started = false;

  /** A quick frame (/chip-art while a key is held): shown now, replaced by the sharp picture. */
  const showFrame = (png: Buffer) => {
    if (closed || settling || !pictures) return;
    const g = state.geometry;
    const old = state.shown?.id;
    const id = send(png, g.imageColumns, g.imageRows);
    state.shown = {
      id,
      view: state.view,
      columns: g.imageColumns,
      rows: g.imageRows,
      size: size(),
    };
    tui.requestRender();
    dropLater(old);
  };

  return {
    state,
    exclusive,
    showFrame,
    /** The picture's region and pixel size as they are now. */
    region() {
      const px = size();
      return { box: regionOf(die, px, state.view), px, view: state.view };
    },
    /** Something the picture depends on changed (the art): render it again. */
    refresh() {
      void pump();
      tui.requestRender();
    },
    /** Renders the current view to a file, whatever the terminal (s in a terminal without pictures). */
    async renderTo(out: string) {
      const px = size();
      const box = regionOf(die, px, state.view);
      await exclusive(async () => {
        await hooks.prepare?.();
        await session.server.render({ box, ...px, hidden: hiddenIndices(), out });
      });
      return { px };
    },
    go(next: View, keepFit = false) {
      go(next, keepFit);
    },
    get size() {
      return size();
    },
    get fitted() {
      return fitted;
    },
    get settling() {
      return settling;
    },
    render(box: Size): string[] {
      const extra = hooks.extra?.();
      if (extra) state.extra = extra;
      else delete state.extra;
      if (box.width !== lastBox.width || box.height !== lastBox.height || !started)
        relayout(box, started);
      else if (noteCount(state) !== state.geometry.notes) relayout(box, false);
      if (!started) {
        started = true;
        state.view = fitView(die, size());
        void pump();
      }
      return chipPanel(state, ink());
    },
    handleInput(data: string): void {
      const close1 = () => {
        close();
        done();
      };
      const mine = hooks.onKey?.(data, state.mode);
      if (mine === "close") {
        close1();
        return;
      }
      if (mine) {
        tui.requestRender();
        return;
      }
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
      if (state.note) {
        delete state.note;
        relayout(lastBox, false);
      }
      if (data === "+" || data === "=") go(zoom(die, px, state.view, 1));
      else if (data === "-" || data === "_") go(zoom(die, px, state.view, -1));
      else if (data === "f" || data === "0") go(fitView(die, px), true);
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
      if (state.mode !== "picture") return undefined;
      const g = state.geometry;
      const px = size();
      const at = areaCell(g, e.x, e.y);
      if (e.type === "wheel" && at) {
        const steps = (e.wheelDelta ?? 0) < 0 ? 1 : -1;
        go(zoom(die, px, state.view, steps, cellPixel(at, g, state.cell)));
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
          go(panPixels(die, px, state.view, -dx * state.cell.widthPx, dy * state.cell.heightPx));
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
