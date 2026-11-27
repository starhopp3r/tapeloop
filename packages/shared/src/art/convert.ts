/**
 * Picture to squares (ADR 0013). Written for TapeLoop from the idea of turning pixels into squares;
 * no code from any other project.
 *
 * 1. The picture is turned by the angle about its centre and sampled onto a grid `columns` squares
 *    wide (rows follow from the turned picture's proportions): each square averages 4×4 samples.
 * 2. A square is metal when it is opaque (at least half its samples) and dark: its luminance below
 *    the cut-off, or above it when black and white are swapped. With dithering, the error is spread
 *    to the neighbours (Floyd–Steinberg). Transparent squares are never metal.
 * 3. Squares that would come within the keep-outs (a power stripe and its spacing) are cleared.
 * 4. No two squares may touch only at a corner: one of the two empty squares between them is filled
 *    (one outside a keep-out; there always is one for a stripe's corridor), else one is cleared.
 * 5. Where a rule limits solid metal (GF's slotting rule), a regular pattern of one-square holes is
 *    opened inside solid areas.
 * 6. Runs of squares become rectangles: each row's runs, stacked while the run below is the same.
 *
 * Everything is in whole nanometres and the trigonometry is a fixed polynomial, so the same picture
 * and settings give the same squares on every machine.
 */

/** A decoded picture: RGBA, 4 bytes a pixel, rows top to bottom. */
export interface Raster {
  width: number;
  height: number;
  rgba: Uint8Array;
}

export interface Conversion {
  /** The cut-off between black and white, 0 to 255. */
  threshold: number;
  /** Swap which of the two becomes metal. */
  invert: boolean;
  dither: boolean;
  /** The square's side in µm. */
  square: number;
}

export interface Placement {
  /** Lower-left corner of the art's box in µm. */
  x: number;
  y: number;
  /** Width in squares; the height follows from the picture. */
  columns: number;
  /** Degrees clockwise, as seen on the chip. */
  angle: number;
}

/** A rectangle in whole nanometres. */
export interface NmBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** A merged run of squares: columns c0..c1-1, rows r0..r1-1 (row 0 at the top). */
export interface Run {
  c0: number;
  r0: number;
  c1: number;
  r1: number;
}

export interface ArtShapes {
  columns: number;
  rows: number;
  /** Square side in nanometres. */
  squareNm: number;
  /** The art's box (prBoundary) in nanometres, in die coordinates. */
  box: NmBox;
  /** Metal, row-major, row 0 at the top. */
  bits: Uint8Array;
  runs: Run[];
  /** The runs as rectangles in die coordinates (nm). */
  rects: NmBox[];
  /** Squares the picture wanted that were cleared for a keep-out. */
  cleared: number;
  /** One-square holes opened for a solid-metal limit. */
  holes: number;
  /** Squares filled to avoid corner-only contacts. */
  filled: number;
  metal: number;
  opaque: number;
}

// ---- deterministic trigonometry --------------------------------------------------------------

const PI = Math.PI; // a constant, the same on every machine

/** sin and cos of x in [-π/4, π/4], Taylor series in a fixed order. */
function sincosSmall(x: number): [number, number] {
  const x2 = x * x;
  let s = 0;
  let c = 0;
  let ts = x;
  let tc = 1;
  for (let n = 1; n <= 9; n++) {
    s += ts;
    c += tc;
    ts = (-ts * x2) / (2 * n * (2 * n + 1));
    tc = (-tc * x2) / ((2 * n - 1) * (2 * n));
  }
  return [s, c];
}

/** sin and cos of an angle in degrees: exact at multiples of 90°, deterministic elsewhere. */
export function sinCosDeg(deg: number): [number, number] {
  let d = deg % 360;
  if (d < 0) d += 360;
  const q = Math.round(d / 90);
  const r = d - q * 90; // in [-45, 45]
  const [s0, c0] = r === 0 ? [0, 1] : sincosSmall((r * PI) / 180);
  const z = (v: number) => (v === 0 ? 0 : v); // never -0
  switch (((q % 4) + 4) % 4) {
    case 0:
      return [z(s0), z(c0)];
    case 1:
      return [z(c0), z(-s0)];
    case 2:
      return [z(-s0), z(-c0)];
    default:
      return [z(-c0), z(s0)];
  }
}

// ---- sampling ---------------------------------------------------------------------------------

/** The grid a picture gives at a width in squares and an angle: rows from the turned box. */
export function gridSize(
  raster: Pick<Raster, "width" | "height">,
  columns: number,
  angle: number,
): { columns: number; rows: number } {
  const [s, c] = sinCosDeg(angle);
  const w = Math.abs(raster.width * c) + Math.abs(raster.height * s);
  const h = Math.abs(raster.width * s) + Math.abs(raster.height * c);
  const cols = Math.max(1, Math.floor(columns));
  return { columns: cols, rows: Math.max(1, Math.round((cols * h) / w)) };
}

const SAMPLES = 4;

/** Each square's mean luminance (0–255) over its opaque samples, and its opaque share (0–1). */
export function sample(
  raster: Raster,
  columns: number,
  angle: number,
): { columns: number; rows: number; lum: Float64Array; alpha: Float64Array } {
  const { columns: cols, rows } = gridSize(raster, columns, angle);
  const [s, c] = sinCosDeg(angle);
  const w = Math.abs(raster.width * c) + Math.abs(raster.height * s);
  const h = Math.abs(raster.width * s) + Math.abs(raster.height * c);
  const stepX = w / cols;
  const stepY = h / rows;
  const lum = new Float64Array(cols * rows);
  const alpha = new Float64Array(cols * rows);
  const { width: W, height: H, rgba } = raster;
  for (let r = 0; r < rows; r++) {
    for (let q = 0; q < cols; q++) {
      let a = 0;
      let l = 0;
      for (let j = 0; j < SAMPLES; j++) {
        // Turned picture coordinates, centre at the origin, y down as in the picture.
        const Y = -h / 2 + (r + (j + 0.5) / SAMPLES) * stepY;
        for (let i = 0; i < SAMPLES; i++) {
          const X = -w / 2 + (q + (i + 0.5) / SAMPLES) * stepX;
          // Back to the source. With y down, turning the picture clockwise by the angle is the
          // usual rotation matrix; its inverse turns the sample point back.
          const sx = X * c + Y * s + W / 2;
          const sy = -X * s + Y * c + H / 2;
          const ix = Math.floor(sx);
          const iy = Math.floor(sy);
          if (ix < 0 || iy < 0 || ix >= W || iy >= H) continue;
          const o = (iy * W + ix) * 4;
          const pa = (rgba[o + 3] ?? 0) / 255;
          if (pa <= 0) continue;
          const y =
            (2126 * (rgba[o] ?? 0) + 7152 * (rgba[o + 1] ?? 0) + 722 * (rgba[o + 2] ?? 0)) / 10000;
          a += pa;
          l += pa * y;
        }
      }
      const k = r * cols + q;
      alpha[k] = a / (SAMPLES * SAMPLES);
      lum[k] = a > 0 ? l / a : 255;
    }
  }
  return { columns: cols, rows, lum, alpha };
}

/** Metal or not, before keep-outs: threshold or dithering, never on transparent squares. */
export function toBits(
  s: { columns: number; rows: number; lum: Float64Array; alpha: Float64Array },
  conv: Pick<Conversion, "threshold" | "invert" | "dither">,
): Uint8Array {
  const { columns: cols, rows } = s;
  const bits = new Uint8Array(cols * rows);
  const t = conv.threshold;
  if (!conv.dither) {
    for (let k = 0; k < bits.length; k++) {
      if ((s.alpha[k] ?? 0) < 0.5) continue;
      const dark = (s.lum[k] ?? 255) < t;
      bits[k] = dark !== conv.invert ? 1 : 0;
    }
    return bits;
  }
  const v = Float64Array.from(s.lum);
  const opaque = (k: number) => (s.alpha[k] ?? 0) >= 0.5;
  for (let r = 0; r < rows; r++) {
    for (let q = 0; q < cols; q++) {
      const k = r * cols + q;
      if (!opaque(k)) continue;
      const old = v[k] ?? 255;
      const out = old < t ? 0 : 255;
      bits[k] = (out === 0) !== conv.invert ? 1 : 0;
      const err = old - out;
      const spread = (dq: number, dr: number, f: number) => {
        const qq = q + dq;
        const rr = r + dr;
        if (qq < 0 || qq >= cols || rr >= rows) return;
        const kk = rr * cols + qq;
        if (opaque(kk)) v[kk] = (v[kk] ?? 0) + (err * f) / 16;
      };
      spread(1, 0, 7);
      spread(-1, 1, 3);
      spread(0, 1, 5);
      spread(1, 1, 1);
    }
  }
  return bits;
}

// ---- keep-outs, corners, slots, runs -----------------------------------------------------------

const overlaps = (a: NmBox, b: NmBox) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

/** The square at (row, column) in die coordinates. */
export function squareBox(box: NmBox, rows: number, sq: number, r: number, c: number): NmBox {
  return {
    x0: box.x0 + c * sq,
    y0: box.y0 + (rows - r - 1) * sq,
    x1: box.x0 + (c + 1) * sq,
    y1: box.y0 + (rows - r) * sq,
  };
}

/** The squares that touch a keep-out: they can never be metal. */
export function forbiddenSquares(
  box: NmBox,
  cols: number,
  rows: number,
  sq: number,
  keepouts: readonly NmBox[],
): Uint8Array {
  const out = new Uint8Array(cols * rows);
  const near = keepouts.filter((k) => overlaps(k, box));
  if (near.length === 0) return out;
  for (const k of near) {
    const c0 = Math.max(0, Math.floor((k.x0 - box.x0) / sq));
    const c1 = Math.min(cols, Math.ceil((k.x1 - box.x0) / sq));
    const rTop = Math.max(0, Math.floor((box.y1 - k.y1) / sq));
    const rBottom = Math.min(rows, Math.ceil((box.y1 - k.y0) / sq));
    for (let r = rTop; r < rBottom; r++)
      for (let c = c0; c < c1; c++)
        if (overlaps(squareBox(box, rows, sq, r, c), k)) out[r * cols + c] = 1;
  }
  return out;
}

/** Fills (or, when both are forbidden, clears) so no two squares touch only at a corner. */
export function fixCorners(
  bits: Uint8Array,
  cols: number,
  rows: number,
  forbidden: Uint8Array,
): { filled: number; cleared: number } {
  let filled = 0;
  let cleared = 0;
  const at = (r: number, c: number) => bits[r * cols + c] === 1;
  const free = (r: number, c: number) => forbidden[r * cols + c] !== 1;
  for (let pass = 0; pass < 64; pass++) {
    let changed = false;
    for (let r = 0; r + 1 < rows; r++) {
      for (let c = 0; c + 1 < cols; c++) {
        const a = at(r, c);
        const b = at(r, c + 1);
        const d = at(r + 1, c);
        const e = at(r + 1, c + 1);
        let fix: [number, number][] | undefined;
        if (a && e && !b && !d)
          fix = [
            [r, c + 1],
            [r + 1, c],
          ];
        else if (b && d && !a && !e)
          fix = [
            [r, c],
            [r + 1, c + 1],
          ];
        if (!fix) continue;
        const ok = fix.find(([rr, cc]) => free(rr, cc));
        if (ok) {
          bits[ok[0] * cols + ok[1]] = 1;
          filled++;
        } else {
          // Both gaps forbidden: clear the lower right of the two squares.
          if (a && e) bits[(r + 1) * cols + c + 1] = 0;
          else bits[(r + 1) * cols + c] = 0;
          cleared++;
        }
        changed = true;
      }
    }
    if (!changed) break;
  }
  return { filled, cleared };
}

/**
 * The hole pattern's period in squares for a solid-metal limit. A solid window as wide as the
 * limit is k squares; a hole is opened only where all eight neighbours are metal, so every such
 * window must hold a lattice point away from its edge: at most k - 2 apart. GF's 30 µm rule passed
 * the real check with holes half the limit apart, so never further than that either.
 */
export function holePeriod(limitUm: number, squareUm: number): number {
  const k = Math.ceil(limitUm / squareUm - 1e-9);
  return Math.max(2, Math.min(k - 2, Math.floor(limitUm / 2 / squareUm)));
}

/** Opens one-square holes on a lattice inside solid areas (all eight neighbours metal). */
export function openHoles(bits: Uint8Array, cols: number, rows: number, period: number): number {
  let holes = 0;
  const at = (r: number, c: number) =>
    r >= 0 && c >= 0 && r < rows && c < cols && bits[r * cols + c] === 1;
  for (let r = period - 1; r < rows; r += period)
    for (let c = period - 1; c < cols; c += period) {
      let solid = true;
      for (let dr = -1; dr <= 1 && solid; dr++)
        for (let dc = -1; dc <= 1; dc++)
          if (!at(r + dr, c + dc)) {
            solid = false;
            break;
          }
      if (solid) {
        bits[r * cols + c] = 0;
        holes++;
      }
    }
  return holes;
}

/** Merges squares into rectangles: each row's runs, extended downwards while the run repeats. */
export function mergeRuns(bits: Uint8Array, cols: number, rows: number): Run[] {
  const open = new Map<string, Run>();
  const out: Run[] = [];
  for (let r = 0; r <= rows; r++) {
    const here = new Set<string>();
    if (r < rows) {
      let c = 0;
      while (c < cols) {
        if (bits[r * cols + c] === 1) {
          const s = c;
          while (c < cols && bits[r * cols + c] === 1) c++;
          const key = `${s}:${c}`;
          here.add(key);
          if (!open.has(key)) open.set(key, { c0: s, r0: r, c1: c, r1: r + 1 });
        } else c++;
      }
    }
    for (const [key, run] of open) {
      if (here.has(key)) run.r1 = r + 1;
      else {
        out.push(run);
        open.delete(key);
      }
    }
  }
  return out.sort((a, b) => a.r0 - b.r0 || a.c0 - b.c0);
}

/** Micrometres to whole nanometres. */
export const nm = (um: number) => Math.round(um * 1000);

export interface ConvertOptions {
  /** Keep-outs in die coordinates (nm): the squares touching them are cleared. */
  keepouts?: readonly NmBox[];
  /** The widest solid metal a rule allows, µm (GF's slotting rule). */
  slotLimit?: number;
}

/** The whole pipeline: picture and settings to squares and rectangles. */
export function convert(
  raster: Raster,
  conv: Conversion,
  place: Placement,
  options: ConvertOptions = {},
): ArtShapes {
  const s = sample(raster, place.columns, place.angle);
  const cols = s.columns;
  const rows = s.rows;
  const sq = nm(conv.square);
  const box: NmBox = {
    x0: nm(place.x),
    y0: nm(place.y),
    x1: nm(place.x) + cols * sq,
    y1: nm(place.y) + rows * sq,
  };
  const bits = toBits(s, conv);
  const opaque = s.alpha.reduce((n, a) => n + (a >= 0.5 ? 1 : 0), 0);
  const forbidden = forbiddenSquares(box, cols, rows, sq, options.keepouts ?? []);
  let cleared = 0;
  for (let k = 0; k < bits.length; k++)
    if (forbidden[k] === 1 && bits[k] === 1) {
      bits[k] = 0;
      cleared++;
    }
  const corners = fixCorners(bits, cols, rows, forbidden);
  cleared += corners.cleared;
  const holes =
    options.slotLimit !== undefined
      ? openHoles(bits, cols, rows, holePeriod(options.slotLimit, conv.square))
      : 0;
  const runs = mergeRuns(bits, cols, rows);
  const rects = runs.map((u) => ({
    x0: box.x0 + u.c0 * sq,
    y0: box.y0 + (rows - u.r1) * sq,
    x1: box.x0 + u.c1 * sq,
    y1: box.y0 + (rows - u.r0) * sq,
  }));
  const metal = bits.reduce((n, b) => n + b, 0);
  return {
    columns: cols,
    rows,
    squareNm: sq,
    box,
    bits,
    runs,
    rects,
    cleared,
    holes,
    filled: corners.filled,
    metal,
    opaque,
  };
}
