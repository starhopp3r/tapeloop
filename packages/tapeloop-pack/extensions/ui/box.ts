// Width-safe text helpers and the one definition of a box border in TapeLoop's UI (ADR 0006,
// Amendments, 2026-11-25). Every box goes through box(): the project card, the no-project card,
// the dashboard, the pin planner and the template cards of the new-project form. Dialogs and overlays sit in the
// panel from panel.ts.
//
// A corner always touches a line on both open sides:
//   ╭─ Title ───────────── hint ─╮
//   │ row                        │
//   ╰────────────────────────────╯
// and every row is exactly `width` display columns wide.
import { stripTerminalSequences, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import type { Corners, UiCaps } from "./caps.ts";
import type { Ink } from "./ink.ts";

/** Cuts to width (with an ellipsis) and pads with spaces to exactly width. */
export function fit(text: string, width: number): string {
  if (width <= 0) return "";
  const cut = visibleWidth(text) > width ? truncateToWidth(text, width, "…") : text;
  return cut + " ".repeat(Math.max(0, width - visibleWidth(cut)));
}

/** Cuts to width without padding. */
export function clip(text: string, width: number): string {
  if (width <= 0) return "";
  return visibleWidth(text) > width ? truncateToWidth(text, width, "…") : text;
}

/** Left and right parts on one line of exactly width, the right part dropped first when short. */
export function spread(left: string, right: string, width: number): string {
  const lw = visibleWidth(left);
  const rw = visibleWidth(right);
  if (right && lw + 2 + rw <= width) return left + " ".repeat(width - lw - rw) + right;
  return fit(left, width);
}

/** Box-drawing characters. */
export interface Frame {
  tl: string;
  tr: string;
  bl: string;
  br: string;
  h: string;
  v: string;
}

export const ROUND: Frame = { tl: "╭", tr: "╮", bl: "╰", br: "╯", h: "─", v: "│" };
export const SQUARE: Frame = { tl: "┌", tr: "┐", bl: "└", br: "┘", h: "─", v: "│" };
export const ASCII_FRAME: Frame = { tl: "+", tr: "+", bl: "+", br: "+", h: "-", v: "|" };

/** The frame for a terminal and the `ui.corners` setting. The ASCII glyph set keeps "+". */
export function frameChars(caps: Pick<UiCaps, "glyphs"> & { corners?: Corners }): Frame {
  if (caps.glyphs === "ascii") return ASCII_FRAME;
  return caps.corners === "square" ? SQUARE : ROUND;
}

/** Below this width box() draws no border: the title and rows are clipped to width instead. */
export const MIN_BOX_WIDTH = 8;

export interface BoxOptions {
  frame: Frame;
  /** Display columns of every row, borders included. */
  width: number;
  /** Plain text on the top border; shortened with an ellipsis to fit, dropped below 1 column. */
  title?: string;
  /**
   * Plain text at the right of the top border. Alternatives go longest first: the first that fits
   * beside the title is shown, and none when the title leaves no room for any.
   */
  hint?: string | readonly string[];
  /** Content rows, cut or padded to width - 4. May carry colour. */
  rows: readonly string[];
  /** Colours border characters: every corner, line and the spaces between them. */
  border: (s: string) => string;
  /** Colours the title. Default: the border colour. */
  titleStyle?: (s: string) => string;
  /** Colours the hint. Default: the border colour. */
  hintStyle?: (s: string) => string;
}

/** Control characters (a newline in a project title) would break a one-line border. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: removing control characters is the point.
const oneLine = (s: string) => s.replace(/[\x00-\x1f\x7f]+/g, " ").trim();

/**
 * A box exactly `width` columns wide on every row. The top border is a corner, at least one line,
 * a space, the title, a space, a line filling the width and, with a hint, a space, the hint, a
 * space and at least one line, then the corner. The bottom border is unbroken; each row has a
 * vertical line at both ends.
 */
export function box(o: BoxOptions): string[] {
  const { frame: f, width: w, border } = o;
  const title = oneLine(o.title ?? "");
  const hints = (typeof o.hint === "string" ? [o.hint] : (o.hint ?? [])).map(oneLine);
  if (w < MIN_BOX_WIDTH) {
    return [...(title ? [clip(title, Math.max(0, w))] : []), ...o.rows.map((r) => clip(r, w))];
  }
  const titleStyle = o.titleStyle ?? border;
  const hintStyle = o.hintStyle ?? border;
  // "╭─ " + title + " " + fill(≥1) + "╮": the title has w - 6 columns at most.
  const t = title ? clip(title, w - 6) : "";
  const tw = visibleWidth(t);
  let top: string;
  if (tw === 0) {
    top = border(f.tl + f.h.repeat(w - 2) + f.tr);
  } else {
    // With a hint: "╭─ " + title + " " + fill(≥1) + " " + hint + " ─╮".
    const hint = hints.find((x) => x !== "" && tw + visibleWidth(x) + 9 <= w) ?? "";
    const withHint = hint !== "";
    const fill = withHint ? w - tw - visibleWidth(hint) - 8 : w - tw - 5;
    top =
      border(`${f.tl}${f.h} `) +
      titleStyle(t) +
      border(` ${f.h.repeat(fill)}`) +
      (withHint ? border(" ") + hintStyle(hint) + border(` ${f.h}${f.tr}`) : border(f.tr));
  }
  const inner = w - 4;
  return [
    top,
    ...o.rows.map((r) => `${border(`${f.v} `)}${fit(r, inner)}${border(` ${f.v}`)}`),
    border(f.bl + f.h.repeat(w - 2) + f.br),
  ];
}

/** Display columns of a line without its trailing spaces (and the colour codes around them). */
export function naturalWidth(line: string): number {
  return visibleWidth(stripTerminalSequences(line).trimEnd());
}

/**
 * The narrowest box() width that shows the title, the first (longest) hint and every row without
 * cutting any of them.
 */
export function boxNeed(
  title: string,
  hint: string | readonly string[] | undefined,
  rows: readonly string[],
): number {
  const t = visibleWidth(oneLine(title));
  const h = visibleWidth(oneLine((typeof hint === "string" ? hint : hint?.[0]) ?? ""));
  // The top border: "╭─ " + title + " ─╮" (6), with a hint " " + hint + " ─" more (3).
  const top = t === 0 ? MIN_BOX_WIDTH : h > 0 ? t + h + 9 : t + 6;
  return Math.max(top, ...rows.map((r) => naturalWidth(r) + 4));
}

/** TapeLoop's card: box() in the theme's dim border with an accent title, from an Ink. */
export function card(
  ink: Ink,
  width: number,
  title: string,
  hint: string | readonly string[],
  rows: readonly string[],
): string[] {
  const dim = (s: string) => ink.fg("dim", s);
  return box({
    frame: frameChars(ink.caps),
    width,
    title,
    hint,
    rows,
    border: dim,
    titleStyle: (s) => ink.fg("accent", s),
    hintStyle: dim,
  });
}
