/**
 * The instant check (ADR 0013): run after every change, in a few milliseconds, from the rules in
 * data/art.json. The art is legal by construction (convert.ts); this checks that construction, and
 * where the art stands: inside the tile, clear of the pin band, cleared around the power stripes.
 * The real check (precheck.ts: CI precheck's own Magic and KLayout decks on the art alone) and,
 * finally, the harden and CI's precheck are the judges.
 */
import type { ArtShapes, NmBox } from "./convert.js";
import { type ArtPdk, densityRule, minSquare, slotLimit } from "./rules.js";
import type { FreeSpace } from "./space.js";

export interface ArtProblem {
  /** The rule's id from data/art.json, or TapeLoop's own: "grid", "corner", "inside", "empty". */
  rule: string;
  words: string;
}

export type ArtState = "fits" | "cleared" | "outside" | "covers" | "rule" | "empty" | "unknown";

export interface ArtStatus {
  state: ArtState;
  /** One line in plain words. */
  line: string;
  problems: ArtProblem[];
  /** Metal as a share of the art's box, 0–100. */
  share: number;
  /** A note about the share against the PDK's density figure, when it is outside it. */
  densityNote?: string;
  /** Whether the art may be written. */
  legal: boolean;
}

const overlaps = (a: NmBox, b: NmBox) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
const inside = (a: NmBox, b: NmBox) => a.x0 >= b.x0 && a.y0 >= b.y0 && a.x1 <= b.x1 && a.y1 <= b.y1;

/** Squares that touch only at a corner: none should remain. */
export function cornerContacts(bits: Uint8Array, cols: number, rows: number): number {
  let n = 0;
  for (let r = 0; r + 1 < rows; r++)
    for (let c = 0; c + 1 < cols; c++) {
      const a = bits[r * cols + c] === 1;
      const b = bits[r * cols + c + 1] === 1;
      const d = bits[(r + 1) * cols + c] === 1;
      const e = bits[(r + 1) * cols + c + 1] === 1;
      if ((a && e && !b && !d) || (b && d && !a && !e)) n++;
    }
  return n;
}

/** Solid windows of k×k squares (no hole): GF's slotting rule, checked conservatively. */
export function solidWindows(bits: Uint8Array, cols: number, rows: number, k: number): number {
  if (k <= 0 || k > cols || k > rows) return 0;
  const sum = new Int32Array((cols + 1) * (rows + 1));
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++)
      sum[(r + 1) * (cols + 1) + c + 1] =
        (bits[r * cols + c] ?? 0) +
        (sum[r * (cols + 1) + c + 1] ?? 0) +
        (sum[(r + 1) * (cols + 1) + c] ?? 0) -
        (sum[r * (cols + 1) + c] ?? 0);
  let n = 0;
  for (let r = 0; r + k <= rows; r++)
    for (let c = 0; c + k <= cols; c++) {
      const s =
        (sum[(r + k) * (cols + 1) + c + k] ?? 0) -
        (sum[r * (cols + 1) + c + k] ?? 0) -
        (sum[(r + k) * (cols + 1) + c] ?? 0) +
        (sum[r * (cols + 1) + c] ?? 0);
      if (s === k * k) n++;
    }
  return n;
}

const pct = (n: number) => `${Math.round(n)}%`;

/** Checks the shapes and says where they stand. `space` undefined: free space is not known yet. */
export function checkArt(
  s: ArtShapes,
  pdk: ArtPdk,
  space: FreeSpace | undefined,
  gridNm: number = Math.round(pdk.grid * 1000),
): ArtStatus {
  const problems: ArtProblem[] = [];
  const min = minSquare(pdk);
  if (s.squareNm < Math.round(min.size * 1000))
    problems.push({
      rule: min.from.map((r) => r.id).join(", "),
      words: `squares are smaller than ${min.size} µm, the smallest the ${pdk.layer.name} rules allow`,
    });
  const off = (v: number) => v % gridNm !== 0;
  if ([s.box.x0, s.box.y0, s.squareNm].some(off))
    problems.push({ rule: "grid", words: `the art is off the ${gridNm / 1000} µm grid` });
  const corners = cornerContacts(s.bits, s.columns, s.rows);
  if (corners > 0)
    problems.push({ rule: "corner", words: `${corners} pairs of squares touch only at a corner` });
  const limit = slotLimit(pdk);
  if (limit !== undefined) {
    const k = Math.ceil(limit / (s.squareNm / 1000));
    if (solidWindows(s.bits, s.columns, s.rows, k) > 0) {
      const r = pdk.rules.find((x) => x.kind === "slot");
      problems.push({ rule: r?.id ?? "slot", words: `solid metal ${limit} µm wide without holes` });
    }
  }
  const share = (100 * s.metal) / Math.max(1, s.columns * s.rows);
  const d = densityRule(pdk);
  let densityNote: string | undefined;
  if (d?.max !== undefined && share > d.max)
    densityNote = `${pct(share)} of the art is metal, more than the ${d.max}% the PDK allows over ${d.scope ?? "an area"}. That limit applies after Tiny Tapeout fills the whole chip, so a tile's art alone cannot break it, but a lighter picture is closer to it: move the cut-off down, or press d for dithering.`;

  const empty = s.metal === 0;
  if (empty)
    problems.push({
      rule: "empty",
      words: "no squares are metal: move the cut-off, or press n to swap black and white",
    });

  const status = (state: ArtState, line: string, legal: boolean): ArtStatus => ({
    state,
    line,
    problems,
    share,
    ...(densityNote ? { densityNote } : {}),
    legal,
  });
  const rules = problems.filter((p) => p.rule !== "empty");
  if (rules.length > 0)
    return status("rule", `Breaks a rule: ${rules[0]?.words} (${rules[0]?.rule}).`, false);
  if (empty)
    return status(
      "empty",
      "No metal: move the cut-off, or press n to swap black and white.",
      false,
    );
  if (!space)
    return status(
      "unknown",
      "Free space cannot be judged until the design is hardened: the tile's outline is shown.",
      false,
    );
  const metalBox = s.rects.reduce<NmBox | undefined>(
    (m, r) =>
      m
        ? {
            x0: Math.min(m.x0, r.x0),
            y0: Math.min(m.y0, r.y0),
            x1: Math.max(m.x1, r.x1),
            y1: Math.max(m.y1, r.y1),
          }
        : { ...r },
    undefined,
  );
  if (!inside(s.box, space.die) || (metalBox && !inside(metalBox, space.die)))
    return status("outside", "Outside the tile: move it back inside.", false);
  if (space.pinBand && s.rects.some((r) => overlaps(r, space.pinBand as NmBox)))
    return status(
      "covers",
      `Over the pin band: keep the art ${(space.pinBand.y1 - space.pinBand.y0) / 1000} µm below the top edge, where the router reaches the pins.`,
      false,
    );
  if (metalBox && !inside(metalBox, space.room))
    return status("outside", "Too close to the tile's edge: move it in.", false);
  if (s.rects.some((r) => space.keepouts.some((k) => overlaps(r, k))))
    return status("rule", "Breaks a rule: a square is too close to a power line.", false);
  if (s.cleared > 0)
    return status(
      "cleared",
      space.keepoutKind === "power"
        ? "Power lines pass through the art here; the picture is cleared around them."
        : "The layout's own metal passes through the art here; the picture is cleared around it.",
      true,
    );
  return status("fits", "Fits: clear of the power lines and the pins.", true);
}
