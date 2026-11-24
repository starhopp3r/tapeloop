// Width-safe text helpers and the rounded card the mock uses for the project card, the dashboard
// and the pin planner: a title on the top border, an optional hint on its right.
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { frameChars, type Ink } from "./ink.ts";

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

/**
 * A rounded card `width` cells wide. Rows are cut to fit; the title and hint sit on the top border.
 */
export function card(
  ink: Ink,
  width: number,
  title: string,
  hint: string,
  rows: readonly string[],
): string[] {
  const f = frameChars(ink.caps);
  if (width < 8) return [clip(title, width), ...rows.map((r) => clip(r, width))];
  const w = width;
  const inner = w - 4;
  const edge = (s: string) => ink.fg("dim", s);
  const t = clip(title, Math.max(1, inner - 2));
  const hintRoom = inner - visibleWidth(t) - 4;
  const h = hintRoom >= visibleWidth(hint) ? hint : "";
  const fill = w - 3 - visibleWidth(t) - (h ? visibleWidth(h) + 2 : 0);
  const top =
    edge(`${f.tl} `) +
    ink.fg("accent", t) +
    edge(` ${f.h.repeat(Math.max(0, fill - 1))}${h ? ` ${h} ` : ""}${f.tr}`);
  return [
    w - visibleWidth(top) === 0 ? top : clip(top, w),
    ...rows.map((r) => `${edge(f.v)} ${fit(r, inner)} ${edge(f.v)}`),
    edge(`${f.bl}${f.h.repeat(w - 2)}${f.br}`),
  ];
}
