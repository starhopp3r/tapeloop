import { fit } from "./box.ts";

/** Blank columns between the panel's left and right edges and its content. */
export const PANEL_PAD_X = 2;
/** Blank rows between the panel's top and bottom edges and its content. */
export const PANEL_PAD_Y = 1;
/** Side padding when the content does not fit beside the full padding. */
export const PANEL_NARROW_PAD_X = 1;
/** The theme background a panel is filled with (`raised` in TapeLoop's themes). */
export const PANEL_BG = "customMessageBg";

/** Paints one full-width panel row in the panel's background. */
export type Fill = (line: string) => string;

/**
 * The side padding of a panel `width` columns wide whose content needs `need` columns to show
 * without cutting: two columns when they fit beside it, else one (none below three columns).
 */
export function panelPadX(width: number, need = 1): number {
  if (width - 2 * PANEL_PAD_X >= Math.max(1, need)) return PANEL_PAD_X;
  return width >= 2 * PANEL_NARROW_PAD_X + 1 ? PANEL_NARROW_PAD_X : 0;
}

/** The content width of a panel: its width less the side padding. */
export function panelInner(width: number, need = 1): number {
  return Math.max(0, width - 2 * panelPadX(width, need));
}

/** True when an SGR sequence's parameters end the background colour (0, 49 or none). */
function endsBackground(params: string): boolean {
  if (params === "") return true;
  const p = params.split(";");
  for (let i = 0; i < p.length; i++) {
    const n = p[i] === "" ? 0 : Number(p[i]);
    // Extended colours carry their own numbers: skip them, so a 0 inside one is not a reset.
    if (n === 38 || n === 48 || n === 58) {
      i += p[i + 1] === "5" ? 2 : p[i + 1] === "2" ? 4 : 1;
      continue;
    }
    if (n === 0 || n === 49) return true;
  }
  return false;
}

// biome-ignore lint/suspicious/noControlCharactersInRegex: matching escape sequences is the point.
const SGR = /\x1b\[([0-9;]*)m/g;

/**
 * A Fill from a background's escape sequence: the row starts in the background, and it is opened
 * again after every reset inside the row (pi-tui's truncation, a selected item's own background),
 * so the whole row keeps it. No sequence (colour off): rows are left as they are.
 */
export function panelFill(bgOpen: string | undefined): Fill {
  if (!bgOpen) return (line) => line;
  return (line) =>
    `${bgOpen}${line.replace(SGR, (m, params: string) => (endsBackground(params) ? m + bgOpen : m))}\x1b[49m`;
}

/** The part of Pi's Theme a panel's fill needs. */
export interface PanelTheme {
  getBgAnsi?(color: typeof PANEL_BG): string;
}

/** The panel's Fill for a theme; plain when colour is off or the theme has no background. */
export function themeFill(theme: PanelTheme, color: "none" | string = "truecolor"): Fill {
  if (color === "none" || typeof theme.getBgAnsi !== "function") return panelFill(undefined);
  try {
    return panelFill(theme.getBgAnsi(PANEL_BG));
  } catch {
    return panelFill(undefined);
  }
}

export interface PanelOptions {
  /** Display columns of every row, padding included. */
  width: number;
  /** Columns the content needs to show without cutting; the side padding narrows below it. */
  need?: number | undefined;
  /** Most rows, padding included: the content is cut at the bottom, the bottom padding kept. */
  maxRows?: number | undefined;
  /** The background. Default: none. */
  fill?: Fill | undefined;
}

/**
 * The panel around `content`, rendered at the content width. Every row is exactly `width` columns:
 * content is cut or padded to the content width, then padded and filled.
 */
export function panel(o: PanelOptions, content: (inner: number) => readonly string[]): string[] {
  const w = Math.max(0, Math.floor(o.width));
  if (w === 0) return [];
  const px = panelPadX(w, o.need);
  const inner = w - 2 * px;
  const fill = o.fill ?? ((line: string) => line);
  const py = o.maxRows !== undefined && o.maxRows < 2 * PANEL_PAD_Y + 1 ? 0 : PANEL_PAD_Y;
  let rows = [...content(inner)];
  if (o.maxRows !== undefined) rows = rows.slice(0, Math.max(0, o.maxRows - 2 * py));
  const side = " ".repeat(px);
  const blank = Array.from({ length: py }, () => fill(" ".repeat(w)));
  return [...blank, ...rows.map((r) => fill(`${side}${fit(r, inner)}${side}`)), ...blank];
}
