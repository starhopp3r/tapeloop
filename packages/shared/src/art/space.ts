/**
 * Where art may go (ADR 0013).
 *
 * Digital: read from the last harden's DEF (runs/wokwi/final/def/<top>.def):
 * - the die (DIEAREA);
 * - every power stripe on the art layer (SPECIALNETS): the art's picture is cleared within each
 *   stripe's corridor, the stripe widened by the largest spacing rule and a margin on each side;
 *   art with an obstruction across a stripe makes the power generator cut it, which precheck fails;
 * - the signal pins on the art layer at the top edge: a band below the top edge (data/art.json,
 *   pinBand) is kept free so the router can reach them;
 * - a margin from the die's edge.
 * Analog: read from the exported GDS (gds/<top>.gds): every shape of the person's own on the art
 * layer is a keep-out, widened the same way, and the picture is cleared around it.
 *
 * Cells are placed under art (it is a cover macro) and the router keeps out of the art's
 * obstructions, so the other metal of a harden is not a keep-out: the next harden routes around.
 */
import type { NmBox } from "./convert.js";

export interface DefLayout {
  /** Database units per micrometre. */
  units: number;
  die: NmBox;
  /** Power stripes on the layer, in nm. */
  stripes: NmBox[];
  /** Pins on the layer, in nm, with their names. */
  pins: (NmBox & { name: string })[];
}

const toNm = (v: number, units: number) => Math.round((v * 1000) / units);

/** Parses what free space needs from a DEF: die, stripes and pins on one layer. */
export function parseDefLayer(text: string, layer: string): DefLayout {
  const units = Number(/UNITS\s+DISTANCE\s+MICRONS\s+(\d+)/.exec(text)?.[1] ?? 1000);
  const dm = /DIEAREA((?:\s*\(\s*-?\d+\s+-?\d+\s*\))+)\s*;/.exec(text);
  const pts = [...(dm?.[1] ?? "").matchAll(/\(\s*(-?\d+)\s+(-?\d+)\s*\)/g)].map((m) => [
    Number(m[1]),
    Number(m[2]),
  ]);
  const xs = pts.map((p) => p[0] as number);
  const ys = pts.map((p) => p[1] as number);
  const die: NmBox = {
    x0: toNm(Math.min(...xs, 0), units),
    y0: toNm(Math.min(...ys, 0), units),
    x1: toNm(Math.max(...xs, 0), units),
    y1: toNm(Math.max(...ys, 0), units),
  };
  const stripes: NmBox[] = [];
  const sn = /\nSPECIALNETS\s+\d+\s*;([\s\S]*?)\nEND SPECIALNETS/.exec(text)?.[1] ?? "";
  // Each wire: "<layer> <width> [+ SHAPE x] [+ STYLE n] ( x y [ext] ) ( x|* y|* [ext] ) …".
  const wire = new RegExp(
    `(?:ROUTED|NEW|FIXED|COVER|SHIELD\\s+\\S+)\\s+${layer.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s+(\\d+)((?:\\s*\\+\\s*(?:SHAPE|STYLE|MASK)\\s+\\S+)*)((?:\\s*\\(\\s*(?:-?\\d+|\\*)\\s+(?:-?\\d+|\\*)(?:\\s+-?\\d+)?\\s*\\))+)`,
    "g",
  );
  for (const m of sn.matchAll(wire)) {
    const half = Number(m[1]) / 2;
    let px = 0;
    let py = 0;
    const points: [number, number][] = [];
    for (const p of (m[3] ?? "").matchAll(/\(\s*(-?\d+|\*)\s+(-?\d+|\*)/g)) {
      px = p[1] === "*" ? px : Number(p[1]);
      py = p[2] === "*" ? py : Number(p[2]);
      points.push([px, py]);
    }
    for (let i = 0; i + 1 < points.length; i++) {
      const [ax, ay] = points[i] as [number, number];
      const [bx, by] = points[i + 1] as [number, number];
      const x0 = Math.min(ax, bx) - (ax === bx ? half : 0);
      const x1 = Math.max(ax, bx) + (ax === bx ? half : 0);
      const y0 = Math.min(ay, by) - (ay === by ? half : 0);
      const y1 = Math.max(ay, by) + (ay === by ? half : 0);
      stripes.push({
        x0: toNm(x0, units),
        y0: toNm(y0, units),
        x1: toNm(x1, units),
        y1: toNm(y1, units),
      });
    }
  }
  const pins: (NmBox & { name: string })[] = [];
  const pinSection = /\nPINS\s+\d+\s*;([\s\S]*?)\nEND PINS/.exec(text)?.[1] ?? "";
  for (const entry of pinSection.split(/\n\s*-\s+/).slice(1)) {
    const name = /^(\S+)/.exec(entry)?.[1] ?? "";
    const placed = /\+\s*(?:PLACED|FIXED|COVER)\s*\(\s*(-?\d+)\s+(-?\d+)\s*\)\s*(\w+)/.exec(entry);
    if (!placed) continue;
    const ox = Number(placed[1]);
    const oy = Number(placed[2]);
    const orient = placed[3] ?? "N";
    for (const l of entry.matchAll(
      /\+\s*LAYER\s+(\S+)(?:\s+\S+\s+\d+)*\s*\(\s*(-?\d+)\s+(-?\d+)\s*\)\s*\(\s*(-?\d+)\s+(-?\d+)\s*\)/g,
    )) {
      if (l[1] !== layer) continue;
      let [ax, ay, bx, by] = [Number(l[2]), Number(l[3]), Number(l[4]), Number(l[5])];
      // Orientation turns the pin's shape about its placement point (LEF/DEF spec).
      switch (orient) {
        case "S":
          [ax, ay, bx, by] = [-ax, -ay, -bx, -by];
          break;
        case "FN":
          [ax, bx] = [-ax, -bx];
          break;
        case "FS":
          [ay, by] = [-ay, -by];
          break;
        case "E":
          [ax, ay, bx, by] = [ay, -ax, by, -bx];
          break;
        case "W":
          [ax, ay, bx, by] = [-ay, ax, -by, bx];
          break;
        case "FE":
          [ax, ay, bx, by] = [ay, ax, by, bx];
          break;
        case "FW":
          [ax, ay, bx, by] = [-ay, -ax, -by, -bx];
          break;
      }
      pins.push({
        name,
        x0: toNm(ox + Math.min(ax, bx), units),
        y0: toNm(oy + Math.min(ay, by), units),
        x1: toNm(ox + Math.max(ax, bx), units),
        y1: toNm(oy + Math.max(ay, by), units),
      });
    }
  }
  return { units, die, stripes, pins };
}

/** A box grown by `by` nm on every side. */
export const grow = (b: NmBox, by: number): NmBox => ({
  x0: b.x0 - by,
  y0: b.y0 - by,
  x1: b.x1 + by,
  y1: b.y1 + by,
});

/** Where art may go on a chip, in nm. */
export interface FreeSpace {
  die: NmBox;
  /** The rectangle the art's box must stay inside: the die less the margin and the pin band. */
  room: NmBox;
  /** Shapes whose corridors are cleared from the picture (stripes, or the layout's own metal). */
  keepouts: NmBox[];
  /** What the keep-outs are, for the status line. */
  keepoutKind: "power" | "layout";
  /** The pin band at the top edge (digital), whose lower edge `room` stops at. */
  pinBand?: NmBox;
  /** Where the facts came from. */
  source: string;
}

/** Free space for a digital tile from its DEF. */
export function digitalSpace(
  def: DefLayout,
  opts: { spacingNm: number; marginNm: number; pinBandNm: number; source: string },
): FreeSpace {
  const edge = opts.spacingNm + opts.marginNm;
  // The power generator bloats both a stripe and each obstruction by the layer's spacing and cuts
  // the stripe where the two meet (OpenROAD openroad/pdn/src/shape.cpp, Shape::generateObstruction,
  // at 789ca298), and a cut stripe fails precheck's pin check. So a stripe's corridor leaves twice
  // the largest spacing: on gf180mcuD one spacing (0.5 µm with the margin) was cut, ADR 0013.
  const corridor = 2 * opts.spacingNm + opts.marginNm;
  const band = opts.pinBandNm;
  const pinBand: NmBox = { x0: def.die.x0, y0: def.die.y1 - band, x1: def.die.x1, y1: def.die.y1 };
  return {
    die: def.die,
    room: { x0: def.die.x0 + edge, y0: def.die.y0 + edge, x1: def.die.x1 - edge, y1: pinBand.y0 },
    // A stripe's corridor runs the die's full height: every template's stripes span the tile, and a
    // DEF from a harden whose stripe art cut (ADR 0013) shows it shorter than the stripe must be.
    keepouts: [
      ...def.stripes.map((s) => grow({ ...s, y0: def.die.y0, y1: def.die.y1 }, corridor)),
      ...def.pins.map((s) => grow(s, edge)),
    ],
    keepoutKind: "power",
    pinBand,
    source: opts.source,
  };
}

/** Free space for an analog tile: the person's own shapes on the art layer are keep-outs. */
export function analogSpace(
  die: NmBox,
  shapes: readonly NmBox[],
  opts: { spacingNm: number; marginNm: number; source: string },
): FreeSpace {
  const edge = opts.spacingNm + opts.marginNm;
  return {
    die,
    room: { x0: die.x0 + edge, y0: die.y0 + edge, x1: die.x1 - edge, y1: die.y1 - edge },
    keepouts: shapes.map((s) => grow(s, edge)),
    keepoutKind: "layout",
    source: opts.source,
  };
}

const area = (b: NmBox) => Math.max(0, b.x1 - b.x0) * Math.max(0, b.y1 - b.y0);
const inter = (a: NmBox, b: NmBox): NmBox => ({
  x0: Math.max(a.x0, b.x0),
  y0: Math.max(a.y0, b.y0),
  x1: Math.min(a.x1, b.x1),
  y1: Math.min(a.y1, b.y1),
});

/**
 * The largest rectangle inside `room` that no keep-out enters: the picture starts whole there.
 * Candidate sides come from the keep-outs' edges; for each pair of left and right sides, the
 * tallest stretch between the keep-outs that cross that range.
 */
export function largestGap(space: Pick<FreeSpace, "room" | "keepouts">): NmBox | undefined {
  const room = space.room;
  if (room.x1 <= room.x0 || room.y1 <= room.y0) return undefined;
  const ks = space.keepouts.map((k) => inter(k, room)).filter((k) => area(k) > 0);
  const xs = [...new Set([room.x0, room.x1, ...ks.flatMap((k) => [k.x0, k.x1])])].sort(
    (a, b) => a - b,
  );
  let best: NmBox | undefined;
  for (let i = 0; i < xs.length; i++) {
    for (let j = i + 1; j < xs.length; j++) {
      const x0 = xs[i] as number;
      const x1 = xs[j] as number;
      const crossing = ks.filter((k) => k.x0 < x1 && x0 < k.x1).sort((a, b) => a.y0 - b.y0);
      let y = room.y0;
      const consider = (top: number) => {
        const cand = { x0, y0: y, x1, y1: top };
        if (top > y && (!best || area(cand) > area(best))) best = cand;
      };
      for (const k of crossing) {
        consider(k.y0);
        y = Math.max(y, k.y1);
      }
      consider(room.y1);
    }
  }
  return best;
}

/** Rounds down (or up) to a grid in nm. */
export const snapDown = (v: number, grid: number) => Math.floor(v / grid) * grid;
export const snapUp = (v: number, grid: number) => Math.ceil(v / grid) * grid;

/**
 * The biggest art of a picture's proportions that fits a rectangle, centred, on the grid: the
 * columns, and the lower-left corner in nm.
 */
export function fitInside(
  rect: NmBox,
  squareNm: number,
  gridNm: number,
  rowsFor: (columns: number) => number,
): { columns: number; x: number; y: number } | undefined {
  const w = rect.x1 - rect.x0;
  const h = rect.y1 - rect.y0;
  let cols = Math.floor(w / squareNm);
  while (cols >= 1 && rowsFor(cols) * squareNm > h) cols--;
  if (cols < 1) return undefined;
  const width = cols * squareNm;
  const height = rowsFor(cols) * squareNm;
  const x = snapDown(rect.x0 + Math.floor((w - width) / 2), gridNm);
  const y = snapDown(rect.y0 + Math.floor((h - height) / 2), gridNm);
  return {
    columns: cols,
    x: Math.max(x, snapUp(rect.x0, gridNm)),
    y: Math.max(y, snapUp(rect.y0, gridNm)),
  };
}
