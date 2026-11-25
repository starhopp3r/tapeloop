// Checks the shape of every box in rendered output (ADR 0006, Amendments, 2026-11-25): a corner
// touches a line on both open sides and never a space, the top and bottom borders reach both
// corners, both sides are straight lines on every row between the corners, and every row of a box
// is as wide as its top border. Display columns are measured: colour takes none, a wide
// character two.
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";

const H = "─";
const V = "│";
const TL = "╭┌";
const TR = "╮┐";
const BL = "╰└";
const BR = "╯┘";
const CORNERS = TL + TR + BL + BR;

const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** One string per display column: a wide character fills its first column, "" the second. */
export function cells(line: string): string[] {
  const out: string[] = [];
  for (const { segment } of segmenter.segment(stripTerminalSequences(line))) {
    const w = visibleWidth(segment);
    if (w === 0) continue;
    out.push(segment);
    for (let i = 1; i < w; i++) out.push("");
  }
  return out;
}

/** Every problem with the boxes in `lines`; empty when all of them are well formed. */
export function boxProblems(lines: readonly string[]): string[] {
  const grid = lines.map(cells);
  const at = (r: number, c: number) => grid[r]?.[c] ?? " ";
  const problems: string[] = [];
  const where = (r: number, c: number) =>
    `row ${r}, column ${c}: ${JSON.stringify(lines.map(stripTerminalSequences)[r])}`;
  grid.forEach((row, r) => {
    row.forEach((ch, c) => {
      if (ch === "" || !CORNERS.includes(ch)) return;
      const left = at(r, c - 1);
      const right = at(r, c + 1);
      const up = at(r - 1, c);
      const down = at(r + 1, c);
      const okSide = (s: string, also: string) => s === V || (s !== "" && also.includes(s));
      if (TL.includes(ch) && (right !== H || !okSide(down, BL)))
        problems.push(`top-left corner not joined at ${where(r, c)}`);
      if (TR.includes(ch) && (left !== H || !okSide(down, BR)))
        problems.push(`top-right corner not joined at ${where(r, c)}`);
      if (BL.includes(ch) && (right !== H || !okSide(up, TL)))
        problems.push(`bottom-left corner not joined at ${where(r, c)}`);
      if (BR.includes(ch) && (left !== H || !okSide(up, TR)))
        problems.push(`bottom-right corner not joined at ${where(r, c)}`);
      if (!TL.includes(ch)) return;
      // Trace the box from its top-left corner.
      const c1 = row.findIndex((x, i) => i > c && x !== "" && TR.includes(x));
      if (c1 < 0) {
        problems.push(`top border without a top-right corner at ${where(r, c)}`);
        return;
      }
      for (let rr = r + 1; ; rr++) {
        if (rr >= grid.length) {
          problems.push(`box from ${where(r, c)} has no bottom border`);
          return;
        }
        const a = at(rr, c);
        const b = at(rr, c1);
        if (a !== "" && BL.includes(a)) {
          if (b === "" || !BR.includes(b))
            problems.push(`bottom border not as wide as the top at ${where(rr, c)}`);
          for (let cc = c + 1; cc < c1; cc++)
            if (at(rr, cc) !== H) {
              problems.push(`bottom border broken at ${where(rr, cc)}`);
              break;
            }
          return;
        }
        if (a !== V || b !== V)
          problems.push(`side not straight at ${where(rr, a !== V ? c : c1)}`);
      }
    });
  });
  return problems;
}
