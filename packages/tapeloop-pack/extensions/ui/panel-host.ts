// The one place every TapeLoop panel, dialog and overlay gets its size and position (ADR 0006,
// Amendments, 2026-11-27).
//
// - Every panel is opened through openPanel() (or, for the creation cover, hostedOverlay()), with
//   an id from PANEL_IDS. A test reads the source and fails on any other ctx.ui.custom or
//   showOverlay, and checks every id here at many screen sizes.
// - On every frame the host reads the screen's current columns and rows, works out the panel's box
//   with panelBox() (what the panel wants, no larger than the screen less SCREEN_MARGIN on each
//   side), centres it, and asks the panel to draw itself in exactly that box. Nothing keeps a size
//   from when it opened.
// - A panel that cannot be drawn usefully in the room there is (smaller than its declared minimum)
//   is replaced by the "needs more room" panel, itself always wholly on screen; it comes back with
//   its state as soon as the screen is large enough. Input still reaches the panel, so esc closes.
// - fitBlocks() is the one way content taller than its box is shown: a head and a foot (the keys)
//   that always stay, a body that scrolls with the selected rows kept in view, and "↑ N more" /
//   "↓ N more" where rows are hidden.
import { visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import type { UiCaps } from "./caps.ts";
import { live } from "./exit.ts";
import { finish, type Ink, ink, type ThemeLike } from "./ink.ts";
import { PANEL_PAD_X, PANEL_PAD_Y, panelPadX } from "./panel.ts";

/** Every panel TapeLoop draws. A panel opened with another id does not compile. */
export const PANEL_IDS = [
  "new-project",
  "creation-cover",
  "dashboard",
  "pins",
  "shuttle",
  "question",
  "select",
  "confirm",
  "input",
  "typed-confirm",
  "list-editor",
  "view-chip",
  "chip-art",
] as const;
export type PanelId = (typeof PANEL_IDS)[number];

/** Blank columns and rows between the screen's edge and any panel. */
export const SCREEN_MARGIN_X = 1;
export const SCREEN_MARGIN_Y = 1;

export interface Size {
  width: number;
  height: number;
}

/** How a panel wants to be sized, given the screen. */
export interface PanelSizing {
  /** The size it would like; `height` undefined: as tall as the room (it may draw fewer rows). */
  want(screen: Size): { width: number; height?: number };
  /** The smallest box it can be drawn in usefully. */
  min: Size;
}

/** The room on a screen for a panel: the screen less the margins. */
export function screenRoom(screen: Size): Size {
  return {
    width: Math.max(0, Math.floor(screen.width) - 2 * SCREEN_MARGIN_X),
    height: Math.max(0, Math.floor(screen.height) - 2 * SCREEN_MARGIN_Y),
  };
}

/** The panel's box on this screen, or undefined when the room is smaller than its minimum. */
export function panelBox(screen: Size, sizing: PanelSizing): Size | undefined {
  const room = screenRoom(screen);
  const want = sizing.want(screen);
  // What it wants, but never less than its minimum when the room allows that.
  const width = Math.min(Math.max(sizing.min.width, Math.floor(want.width)), room.width);
  const height = Math.min(
    Math.max(sizing.min.height, Math.floor(want.height ?? room.height)),
    room.height,
  );
  if (width < sizing.min.width || height < sizing.min.height) return undefined;
  return { width, height };
}

/** Where a box sits on the screen: centred, inside the margins. */
export function boxPlace(screen: Size, box: Size): { row: number; col: number } {
  return {
    row: Math.max(SCREEN_MARGIN_Y, Math.floor((screen.height - box.height) / 2)),
    col: Math.max(SCREEN_MARGIN_X, Math.floor((screen.width - box.width) / 2)),
  };
}

/**
 * The "needs more room" panel: wholly inside the screen at any size, its text wrapped and, when even
 * that does not fit, cut with an ellipsis.
 */
export function needsRoomPanel(screen: Size, min: Size, k: Ink): string[] {
  const room = screenRoom(screen);
  // On a screen too small for even the margins, use what there is.
  const width = Math.max(1, room.width > 0 ? room.width : Math.floor(screen.width));
  const height = Math.max(1, room.height > 0 ? room.height : Math.floor(screen.height));
  const want = SCREEN_MARGIN_X * 2 + min.width;
  const wantRows = SCREEN_MARGIN_Y * 2 + min.height;
  // The longest form that fits whole; every form keeps "needs … room" whole.
  const forms = [
    `This needs more room: make the window at least ${want} columns by ${wantRows} rows (it is ${screen.width} by ${screen.height}), or press esc.`,
    `Needs more room: ${want}×${wantRows} or larger. Esc closes.`,
    "Needs more room",
    "Needs room",
  ];
  // With padding when there is room for it, without on the smallest screens.
  for (const padded of [true, false]) {
    for (const text of forms) {
      const w = Math.min(width, Math.max(24, Math.min(60, visibleWidth(text) + 2 * PANEL_PAD_X)));
      const px = padded ? panelPadX(w, Math.min(w, longestWord(text))) : 0;
      const py = padded && height >= 3 ? PANEL_PAD_Y : 0;
      const rows = wrapTextWithAnsi(k.fg("warning", text), Math.max(1, w - 2 * px));
      if (rows.length + 2 * py > height || rows.some((r) => visibleWidth(r) > w - 2 * px)) continue;
      const side = " ".repeat(px);
      const blank = Array.from({ length: py }, () => k.fill(" ".repeat(w)));
      return [
        ...blank,
        ...finish(rows, k).map((r) => k.fill(`${side}${fitTo(r, w - 2 * px)}${side}`)),
        ...blank,
      ];
    }
  }
  return [k.fill(fitTo(k.fg("warning", "…"), width))].slice(0, height);
}

function longestWord(text: string): number {
  return Math.max(1, ...text.split(/\s+/).map((w) => visibleWidth(w)));
}

function fitTo(text: string, width: number): string {
  return text + " ".repeat(Math.max(0, width - visibleWidth(text)));
}

/**
 * The pointer to what a step leaves out at its size, in the key hints: "i more" or "F1 more", the
 * key that opens the step's information view (ADR 0006, Amendments, 2026-12-05, the third).
 */
export const MORE_POINTER = /^(i|F1) more$/;

/**
 * A key hint in `width` columns, shortened in one set order: its parts (separated by " · ") are
 * dropped from the right, but the last part (how to close: "esc cancel", "esc close", "q close") is
 * always kept, so the way out stays in view, and the pointer to what is left out ("i more",
 * MORE_POINTER) is dropped only after every other part. Only when the way out alone is too wide is
 * it cut, with "…".
 */
export function shortenHint(full: string, width: number): string {
  if (visibleWidth(full) <= width) return full;
  const parts = full.split(" · ");
  const last = parts.pop() ?? "";
  while (parts.length > 0) {
    // The rightmost part that is not the pointer; the pointer when it is all that is left.
    let at = parts.length - 1;
    while (at > 0 && MORE_POINTER.test(parts[at] as string)) at--;
    parts.splice(at, 1);
    const h = [...parts, last].join(" · ");
    if (visibleWidth(h) <= width) return h;
  }
  if (visibleWidth(last) <= width) return last;
  return width <= 1 ? "…" : `${[...last].slice(0, width - 1).join("")}…`;
}

/** What fitBlocks shows. */
export interface FitInput {
  /** Rows that stay at the top. */
  head?: readonly string[];
  /** Rows that scroll when there is not room for all of them. */
  body: readonly string[];
  /** Rows that stay at the bottom: the keys, and whatever must stay in view with them. */
  foot?: readonly string[];
  /** Body rows to keep in view (the selected row or rows), first and last, inclusive. */
  focus?: readonly [number, number];
  /** The first body row to show, when the user has scrolled. */
  scroll?: number;
  /** The most rows. */
  height: number;
  /** The width the rows are, for the markers. */
  width: number;
  ink: Ink;
}

/**
 * The rows to draw in `height`: all of them when they fit; otherwise the head, as much of the body
 * as there is room for (with the focused rows in view) between "↑ N more" and "↓ N more", and the
 * foot. Undefined when the head, the foot and one body row cannot fit.
 */
export function fitBlocks(o: FitInput): { rows: string[]; scroll: number } | undefined {
  const head = [...(o.head ?? [])];
  const foot = [...(o.foot ?? [])];
  const body = [...o.body];
  const height = Math.max(0, Math.floor(o.height));
  if (head.length + body.length + foot.length <= height)
    return { rows: [...head, ...body, ...foot], scroll: 0 };
  const room = height - head.length - foot.length;
  if (room < 1) return undefined;
  const n = body.length;
  const marker = (text: string) => o.ink.fg("dim", fitMarker(text, o.width));
  /** The rows a window starting at `s` shows, with a marker row at each end that hides rows. */
  const at = (s: number) => {
    const top = s > 0 && room >= 2 ? 1 : 0;
    let visible = room - top;
    let bottom = 0;
    if (s + visible < n && visible >= 2) {
      bottom = 1;
      visible = room - top - 1;
    }
    return { top, visible, bottom };
  };
  let maxStart = 0;
  while (maxStart < n - 1 && maxStart + at(maxStart).visible < n) maxStart++;
  let start = Math.max(0, Math.min(Math.floor(o.scroll ?? 0), maxStart));
  if (o.focus) {
    const [fa, fb] = o.focus;
    if (fa < start) start = fa;
    while (start < maxStart && fb > start + at(start).visible - 1) start++;
    if (fa < start) start = Math.max(0, fa);
  }
  const { top, visible, bottom } = at(start);
  if (visible < 1) return undefined;
  const rows = [
    ...head,
    ...(top ? [marker(`↑ ${start} more`)] : []),
    ...body.slice(start, start + visible),
    ...(bottom ? [marker(`↓ ${n - start - visible} more`)] : []),
    ...foot,
  ];
  return { rows, scroll: start };
}

function fitMarker(text: string, width: number): string {
  return visibleWidth(text) <= width ? text : text.slice(0, Math.max(1, width));
}

/** Pi's TUI, as far as the host reads it. */
export interface HostTui {
  terminal: { columns: number; rows: number };
  requestRender(): void;
}

/** A panel the host draws: it renders itself in exactly the box it is given. */
export interface HostedPanel {
  /** At most `box.height` rows, each at most `box.width` columns. */
  render(box: Size): readonly string[];
  handleInput?(data: string): void;
  handleMouse?(event: never): unknown;
  invalidate?(): void;
  dispose?(): void;
  focused?: boolean;
}

/** Panels whose drawing broke the box (more rows or wider rows): for the tests. */
export const violations: { id: PanelId; box: Size; rows: number; widest: number }[] = [];

/**
 * The component Pi shows: on every render, the box from the screen as it is now, the panel drawn
 * in it, or the "needs more room" panel. Never a row beyond the box or wider than it.
 */
export function hostComponent(
  id: PanelId,
  sizing: PanelSizing,
  inner: HostedPanel,
  tui: HostTui,
  theme: ThemeLike,
  caps: UiCaps,
) {
  const screen = (): Size => ({ width: tui.terminal.columns, height: tui.terminal.rows });
  const host = {
    render(_width: number): string[] {
      const s = screen();
      const k = ink(theme, caps);
      const box = panelBox(s, sizing);
      if (!box) return needsRoomPanel(s, sizing.min, k);
      const lines = [...inner.render(box)];
      const widest = Math.max(0, ...lines.map((l) => visibleWidth(l)));
      if (lines.length > box.height || widest > box.width) {
        violations.push({ id, box, rows: lines.length, widest });
        return needsRoomPanel(s, sizing.min, k);
      }
      return lines;
    },
    handleInput(data: string): void {
      inner.handleInput?.(data);
    },
    handleMouse(event: never) {
      return inner.handleMouse?.(event);
    },
    invalidate(): void {
      inner.invalidate?.();
    },
    dispose(): void {
      inner.dispose?.();
    },
  };
  // Pi focuses the component; an input inside places the terminal's cursor (IME).
  Object.defineProperty(host, "focused", {
    get: () => inner.focused ?? false,
    set: (v: boolean) => {
      if ("focused" in inner) inner.focused = v;
    },
    enumerable: true,
  });
  return live(host);
}

/**
 * The overlay options for a hosted panel. Pi 1.6.1 calls an overlayOptions function only once, when
 * the overlay opens (dist/modes/interactive/interactive-mode.js, resolveOptions), although its docs
 * say it is re-evaluated; pi-tui then keeps the object and reads its fields on every frame
 * (dist/tui.js, resolveOverlayLayout). So width and maxHeight are getters that read the screen as it
 * is at that moment: a panel never keeps a size from when it opened (the pi-upgrade-gate suite
 * checks both facts).
 */
export function hostOverlayOptions(sizing: PanelSizing, tui: () => HostTui | undefined) {
  const box = () => {
    const t = tui();
    const s: Size = t
      ? { width: t.terminal.columns, height: t.terminal.rows }
      : { width: 80, height: 24 };
    const b = panelBox(s, sizing);
    const room = screenRoom(s);
    return {
      width: b?.width ?? Math.max(1, Math.min(room.width || s.width, 60)),
      height: b?.height ?? Math.max(1, room.height || s.height),
    };
  };
  const options = {
    anchor: "center" as const,
    margin: {
      left: SCREEN_MARGIN_X,
      right: SCREEN_MARGIN_X,
      top: SCREEN_MARGIN_Y,
      bottom: SCREEN_MARGIN_Y,
    },
    get width() {
      return box().width;
    },
    get maxHeight() {
      return box().height;
    },
  };
  return () => options;
}

/** The part of ctx.ui openPanel uses. */
export interface PanelContext {
  ui: {
    custom: unknown;
  };
}

type Factory<T> = (
  tui: HostTui,
  theme: ThemeLike,
  keys: never,
  done: (v: T) => void,
) => HostedPanel;

export interface OpenOptions {
  blocked?: { kind: "question" | "permission" | "auth"; message: string };
  caps: UiCaps;
}

/**
 * Opens a panel as a centred overlay, sized and placed by the host on every frame. The only way
 * TapeLoop shows a panel through ctx.ui.custom.
 */
export function openPanel<T>(
  ctx: PanelContext,
  id: PanelId,
  sizing: PanelSizing,
  factory: Factory<T>,
  options: OpenOptions,
): Promise<T> {
  let tuiRef: HostTui | undefined;
  const custom = ctx.ui.custom as (
    f: (tui: HostTui, theme: ThemeLike, keys: never, done: (v: T) => void) => unknown,
    o: Record<string, unknown>,
  ) => Promise<T>;
  return custom(
    (tui, theme, keys, done) => {
      tuiRef = tui;
      return hostComponent(id, sizing, factory(tui, theme, keys, done), tui, theme, options.caps);
    },
    {
      overlay: true,
      overlayOptions: hostOverlayOptions(sizing, () => tuiRef),
      ...(options.blocked ? { blocked: options.blocked } : {}),
    },
  );
}

/**
 * A full-screen panel put on the TUI itself (the creation cover, which must outlive a session
 * switch): the host draws the panel's box, centred, in a screen of blank rows.
 */
export function hostedOverlay(
  id: PanelId,
  sizing: PanelSizing,
  inner: HostedPanel,
  tui: HostTui & {
    showOverlay(c: unknown, o: Record<string, unknown>): { hide(): void };
  },
  theme: ThemeLike,
  caps: UiCaps,
): { hide(): void } {
  const host = hostComponent(id, sizing, inner, tui, theme, caps);
  const screenWide = live({
    render(width: number): string[] {
      const rows = tui.terminal.rows;
      const box = host.render(width);
      const w = Math.max(0, ...box.map((l) => visibleWidth(l)));
      const place = boxPlace({ width, height: rows }, { width: w, height: box.length });
      const blank = " ".repeat(width);
      const out: string[] = [];
      for (let r = 0; r < rows; r++) {
        const line = box[r - place.row];
        out.push(
          line === undefined
            ? blank
            : `${" ".repeat(place.col)}${line}${" ".repeat(Math.max(0, width - place.col - w))}`,
        );
      }
      return out;
    },
    invalidate() {},
  });
  return tui.showOverlay(screenWide, {
    anchor: "top-left",
    width: "100%",
    maxHeight: "100%",
    nonCapturing: true,
  });
}
