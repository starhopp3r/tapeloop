/**
 * The clean-up (ADR 0013, Amendments, 2026-11-30, smaller squares): below the whole square, the art is legal after
 * clean-up instead of by construction. After the corridors are cleared:
 *
 * 1. corners, small shapes and small holes, repeated until nothing changes:
 *    - corners: no two squares touch only at a corner (`fixCorners`, keeping a stroke's direction);
 *    - a shape smaller than `nShape` squares grows into empty squares the picture is nearly dark
 *      over (within CLEANUP_MARGIN of the cut-off) that touch nothing else, or else it is removed;
 *    - an enclosed hole smaller than `nHole` squares grows into metal squares the picture is nearly
 *      light over that are surrounded by metal, or else it is filled;
 * 2. the lattice last: h × h holes every `period` squares, each opened only where the hole and its
 *    one-square ring are metal, so every solid k-window holds one and no hole makes a small shape,
 *    a small hole or a corner.
 *
 * Removing a whole shape or filling a whole hole cannot make a corner contact (every square around
 * it is the other colour); growth is checked square by square. An empty region that reaches the
 * art's edge, or holds a keep-out square, is not a hole. Proven by the real check, hardens,
 * gate-level tests, full prechecks and CI runs on every PDK (docs/plans/chip-art-squares.md).
 */
import { fixCorners } from "./convert.js";
import type { SquareRules } from "./rules.js";

/** How close to the cut-off (0–255) a square must be for a shape or hole to grow into it. */
export const CLEANUP_MARGIN = 48;

export interface CleanupStats {
  /** Squares made metal: corner repairs, grown shapes, filled holes (indices into the bits). */
  added: number[];
  /** Squares made empty: removed shapes, grown holes, lattice holes. */
  removed: number[];
  cornersFilled: number;
  cornersCleared: number;
  shapesGrown: number;
  shapesRemoved: number;
  holesGrown: number;
  holesFilled: number;
  latticeHoles: number;
  passes: number;
}

interface Component {
  cells: number[];
  border: boolean;
}

/** 4-connected regions of squares equal to `v`. */
export function components(bits: Uint8Array, cols: number, rows: number, v: 0 | 1): Component[] {
  const seen = new Uint8Array(cols * rows);
  const out: Component[] = [];
  const stack: number[] = [];
  for (let k0 = 0; k0 < bits.length; k0++) {
    if (bits[k0] !== v || seen[k0]) continue;
    const cells: number[] = [];
    let border = false;
    seen[k0] = 1;
    stack.push(k0);
    while (stack.length > 0) {
      const k = stack.pop() as number;
      cells.push(k);
      const r = (k / cols) | 0;
      const c = k - r * cols;
      if (r === 0 || c === 0 || r === rows - 1 || c === cols - 1) border = true;
      if (r > 0 && bits[k - cols] === v && !seen[k - cols]) {
        seen[k - cols] = 1;
        stack.push(k - cols);
      }
      if (r < rows - 1 && bits[k + cols] === v && !seen[k + cols]) {
        seen[k + cols] = 1;
        stack.push(k + cols);
      }
      if (c > 0 && bits[k - 1] === v && !seen[k - 1]) {
        seen[k - 1] = 1;
        stack.push(k - 1);
      }
      if (c < cols - 1 && bits[k + 1] === v && !seen[k + 1]) {
        seen[k + 1] = 1;
        stack.push(k + 1);
      }
    }
    out.push({ cells, border });
  }
  return out;
}

function near4(k: number, cols: number, rows: number): number[] {
  const r = (k / cols) | 0;
  const c = k - r * cols;
  const out: number[] = [];
  if (r > 0) out.push(k - cols);
  if (r < rows - 1) out.push(k + cols);
  if (c > 0) out.push(k - 1);
  if (c < cols - 1) out.push(k + 1);
  return out;
}

/** The eight neighbours; -1 for a place outside the art. */
function near8(k: number, cols: number, rows: number): number[] {
  const r = (k / cols) | 0;
  const c = k - r * cols;
  const out: number[] = [];
  for (let dr = -1; dr <= 1; dr++)
    for (let dc = -1; dc <= 1; dc++) {
      if (dr === 0 && dc === 0) continue;
      const rr = r + dr;
      const cc = c + dc;
      out.push(rr < 0 || cc < 0 || rr >= rows || cc >= cols ? -1 : rr * cols + cc);
    }
  return out;
}

/** Whether square k takes part in a corner-only contact. */
function cornerAt(bits: Uint8Array, cols: number, rows: number, k: number): boolean {
  const r = (k / cols) | 0;
  const c = k - r * cols;
  for (const [r0, c0] of [
    [r - 1, c - 1],
    [r - 1, c],
    [r, c - 1],
    [r, c],
  ] as const) {
    if (r0 < 0 || c0 < 0 || r0 + 1 >= rows || c0 + 1 >= cols) continue;
    const a = bits[r0 * cols + c0];
    const b = bits[r0 * cols + c0 + 1];
    const d = bits[(r0 + 1) * cols + c0];
    const e = bits[(r0 + 1) * cols + c0 + 1];
    if ((a && e && !b && !d) || (b && d && !a && !e)) return true;
  }
  return false;
}

/**
 * Cleans `bits` in place. `want(k)`: how much the picture wanted metal at square k, in cut-off
 * units (positive: it did); `weight`: the dark share per square, for corner repairs.
 */
export function cleanUp(
  bits: Uint8Array,
  cols: number,
  rows: number,
  forbidden: Uint8Array,
  rules: SquareRules,
  want: (k: number) => number,
  weight?: Float64Array,
): CleanupStats {
  const before = Uint8Array.from(bits);
  const st: CleanupStats = {
    added: [],
    removed: [],
    cornersFilled: 0,
    cornersCleared: 0,
    shapesGrown: 0,
    shapesRemoved: 0,
    holesGrown: 0,
    holesFilled: 0,
    latticeHoles: 0,
    passes: 0,
  };
  const margin = CLEANUP_MARGIN;
  for (let pass = 0; pass < 30; pass++) {
    st.passes = pass + 1;
    let changed = false;
    const fc = fixCorners(bits, cols, rows, forbidden, weight);
    st.cornersFilled += fc.filled;
    st.cornersCleared += fc.cleared;
    if (fc.filled || fc.cleared) changed = true;
    if (rules.nShape > 1)
      for (const comp of components(bits, cols, rows, 1)) {
        if (comp.cells.length >= rules.nShape) continue;
        const mine = new Set(comp.cells);
        const grown: number[] = [];
        let ok = true;
        while (mine.size < rules.nShape) {
          let best = -1;
          let bestW = Number.NEGATIVE_INFINITY;
          for (const k of mine)
            for (const j of near4(k, cols, rows)) {
              if (bits[j] || forbidden[j] || mine.has(j)) continue;
              // Only into empty space: nothing merges and no gap narrows.
              if (near8(j, cols, rows).some((n) => n >= 0 && bits[n] && !mine.has(n))) continue;
              const w = want(j);
              if (w < -margin) continue;
              bits[j] = 1;
              const bad = cornerAt(bits, cols, rows, j);
              bits[j] = 0;
              if (!bad && w > bestW) {
                bestW = w;
                best = j;
              }
            }
          if (best < 0) {
            ok = false;
            break;
          }
          bits[best] = 1;
          mine.add(best);
          grown.push(best);
        }
        if (ok) st.shapesGrown++;
        else {
          for (const j of grown) bits[j] = 0;
          for (const k of comp.cells) bits[k] = 0;
          st.shapesRemoved++;
        }
        changed = true;
      }
    if (rules.nHole > 1)
      for (const comp of components(bits, cols, rows, 0)) {
        if (comp.border || comp.cells.length >= rules.nHole) continue;
        if (comp.cells.some((k) => forbidden[k])) continue;
        const mine = new Set(comp.cells);
        const opened: number[] = [];
        let ok = true;
        while (mine.size < rules.nHole) {
          let best = -1;
          let bestW = Number.POSITIVE_INFINITY;
          for (const k of mine)
            for (const j of near4(k, cols, rows)) {
              if (!bits[j] || mine.has(j)) continue;
              // Only out of solid metal: the hole joins nothing and no metal thins to nothing.
              if (near8(j, cols, rows).some((n) => n < 0 || (!bits[n] && !mine.has(n)))) continue;
              const w = want(j);
              if (w > margin) continue;
              bits[j] = 0;
              const bad = cornerAt(bits, cols, rows, j);
              bits[j] = 1;
              if (!bad && w < bestW) {
                bestW = w;
                best = j;
              }
            }
          if (best < 0) {
            ok = false;
            break;
          }
          bits[best] = 0;
          mine.add(best);
          opened.push(best);
        }
        if (ok) st.holesGrown++;
        else {
          for (const j of opened) bits[j] = 1;
          for (const k of comp.cells) bits[k] = 1;
          st.holesFilled++;
        }
        changed = true;
      }
    if (!changed) break;
  }
  if (rules.period !== undefined) {
    const h = rules.holeSize;
    const p = rules.period;
    for (let r0 = 1; r0 + h < rows; r0 += p)
      for (let c0 = 1; c0 + h < cols; c0 += p) {
        let solid = true;
        for (let r = r0 - 1; r <= r0 + h && solid; r++)
          for (let c = c0 - 1; c <= c0 + h; c++)
            if (!bits[r * cols + c]) {
              solid = false;
              break;
            }
        if (!solid) continue;
        for (let r = r0; r < r0 + h; r++) for (let c = c0; c < c0 + h; c++) bits[r * cols + c] = 0;
        st.latticeHoles++;
      }
  }
  for (let k = 0; k < bits.length; k++) {
    if (bits[k] && !before[k]) st.added.push(k);
    else if (!bits[k] && before[k]) st.removed.push(k);
  }
  return st;
}

/** What breaks the clean-up's invariants: small shapes and small enclosed holes. */
export function smallParts(
  bits: Uint8Array,
  cols: number,
  rows: number,
  forbidden: Uint8Array | undefined,
  rules: Pick<SquareRules, "nShape" | "nHole">,
): { shapes: number; holes: number } {
  const shapes =
    rules.nShape > 1
      ? components(bits, cols, rows, 1).filter((c) => c.cells.length < rules.nShape).length
      : 0;
  const holes =
    rules.nHole > 1
      ? components(bits, cols, rows, 0).filter(
          (c) =>
            !c.border && c.cells.length < rules.nHole && !c.cells.some((k) => forbidden?.[k] === 1),
        ).length
      : 0;
  return { shapes, holes };
}
