// biome-ignore-all lint/suspicious/noControlCharactersInRegex: parsing terminal escape sequences is the point.
// Checks the shape of a panel (ADR 0006, Amendments, 2026-11-26): every row exactly the panel's
// width, the top and bottom padding rows blank, the side padding blank on every row, and, with a
// background, every cell of the panel in it, so nothing behind shows through. Display columns are
// measured: colour takes none, a wide character two.
import { visibleWidth } from "@earendil-works/pi-tui";

const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });

export interface Cell {
  ch: string;
  /** True when a background colour is set on this cell. */
  bg: boolean;
}

/** One Cell per display column, tracking the background through SGR sequences. */
export function bgCells(line: string): Cell[] {
  const out: Cell[] = [];
  let bg = false;
  let i = 0;
  let text = "";
  const flush = () => {
    for (const { segment } of segmenter.segment(text)) {
      const w = visibleWidth(segment);
      if (w === 0) continue;
      out.push({ ch: segment, bg });
      for (let k = 1; k < w; k++) out.push({ ch: "", bg });
    }
    text = "";
  };
  while (i < line.length) {
    if (line[i] === "\x1b") {
      flush();
      const csi = /^\x1b\[([0-9;:?]*)([A-Za-z])/.exec(line.slice(i));
      if (csi) {
        if (csi[2] === "m") {
          const p = (csi[1] ?? "").split(";");
          for (let k = 0; k < p.length; k++) {
            const n = p[k] === "" ? 0 : Number(p[k]);
            if (n === 38 || n === 58) k += p[k + 1] === "5" ? 2 : 4;
            else if (n === 48) {
              bg = true;
              k += p[k + 1] === "5" ? 2 : 4;
            } else if (n === 0 || n === 49) bg = false;
            else if ((n >= 40 && n <= 47) || (n >= 100 && n <= 107)) bg = true;
          }
        }
        i += csi[0].length;
        continue;
      }
      // OSC, APC and the like end at BEL or ST.
      const end = line.slice(i).search(/\x07|\x1b\\/);
      i += end < 0 ? line.length : end + (line[i + end] === "\x07" ? 1 : 2);
      continue;
    }
    text += line[i];
    i++;
  }
  flush();
  return out;
}

export interface PanelShape {
  width: number;
  /** Side padding expected: 2 where the content fits beside it, else 1. */
  padX: number;
  padY?: number;
  /** True when the panel has a background: every cell must carry it. */
  filled?: boolean;
}

/** Every problem with a panel's shape; empty when it is well formed. */
export function panelProblems(lines: readonly string[], shape: PanelShape): string[] {
  const { width, padX, padY = 1, filled = false } = shape;
  const problems: string[] = [];
  const rows = lines.map(bgCells);
  if (rows.length < 2 * padY + 1) problems.push(`only ${rows.length} rows`);
  rows.forEach((row, r) => {
    const plain = row.map((c) => c.ch).join("");
    const at = `row ${r}: ${JSON.stringify(plain)}`;
    if (row.length !== width) problems.push(`${row.length} columns, not ${width}, at ${at}`);
    const padRow = r < padY || r >= rows.length - padY;
    row.forEach((c, col) => {
      const edge = col < padX || col >= width - padX;
      if ((padRow || edge) && c.ch !== " ")
        problems.push(`content in the padding at column ${col}, ${at}`);
      if (filled && !c.bg) problems.push(`no panel background at column ${col}, ${at}`);
    });
  });
  return problems;
}
