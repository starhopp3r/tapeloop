/**
 * Picture to squares (ADR 0013). Written for TapeLoop from the idea of turning pixels into squares;
 * no code from any other project.
 *
 * 1. Each pixel gets a darkness value for the conversion's style (`metricOf`): its brightness; or
 *    with "colour", brightness lowered by how colourful it is, so coloured areas count as dark; or
 *    with "outline", brightness with the edges between regions made dark.
 * 2. The picture is turned by the angle about its centre (mirrored first, when asked) and sampled
 *    onto a grid `columns` squares wide (rows follow from the turned picture's proportions). Each
 *    square takes n × n samples, n growing with how many picture pixels a square covers, so every
 *    pixel is looked at: the square's mean value, its opaque share, and the share of its area that
 *    is dark (its coverage).
 * 3. A square is metal when it is opaque (at least half its samples) and its mean value is below
 *    the cut-off (above it when black and white are swapped), or with "shaded", by a clustered-dot
 *    screen (`halftone: "clustered"`, since the smaller squares) or Floyd–Steinberg dithering
 *    (art made before). With "keep lines", a square whose dark coverage reaches the line weight's
 *    share is metal too, so a stroke narrower than a square becomes one square wide instead of
 *    vanishing; heavier weights widen those strokes by whole squares. Transparent pixels are never
 *    dark.
 * 4. Pixel art (`pixel`): one picture pixel is `columns / native width` squares a side, a whole
 *    number; only quarter turns and mirroring.
 * 5. Squares that would come within the keep-outs (a power stripe and its spacing) are cleared.
 * 6. No two squares may touch only at a corner: one of the two empty squares between them is filled,
 *    the one the picture is darker over (so the stroke keeps its direction), then the one with more
 *    metal next to it; else one is cleared. The filled squares are listed (`repaired`).
 * 7. Where a rule limits solid metal (sky130A's 3 µm, GF's slotting rule), a regular pattern of
 *    one-square holes is opened inside solid areas, no closer than the rule needs (`holePeriod`).
 *    Steps 6 and 7 are for squares at or above the whole square (rules.ts). Below it, the clean-up
 *    (cleanup.ts) takes their place: corners, then shapes and holes large enough for the area
 *    rules, repeated until stable, then a lattice of holes for every solid-metal limit.
 * 8. Runs of squares become rectangles: each row's runs, stacked while the run below is the same.
 *
 * Everything is in whole nanometres and the trigonometry is a fixed polynomial, so the same picture
 * and settings give the same squares on every machine.
 */
import { type CleanupStats, cleanUp } from "./cleanup.js";
import type { SquareRules } from "./rules.js";

/** A decoded picture: RGBA, 4 bytes a pixel, rows top to bottom. */
export interface Raster {
  width: number;
  height: number;
  rgba: Uint8Array;
}

/** How a picture's pixels become dark or light (ADR 0013, Amendments, 2026-11-30). */
export type ArtStyle = "brightness" | "colour" | "outline" | "shaded";
export const ART_STYLES: readonly ArtStyle[] = ["brightness", "colour", "outline", "shaded"];

export interface Conversion {
  /** The cut-off between black and white, 0 to 255. */
  threshold: number;
  /** Swap which of the two becomes metal. */
  invert: boolean;
  /** Dithering; kept for settings written before styles: true means the "shaded" style. */
  dither: boolean;
  /** The square's side in µm. */
  square: number;
  /** The conversion style; "brightness" (or "shaded" when `dither`) when absent. */
  style?: ArtStyle;
  /** Strokes narrower than a square are kept one square wide instead of dropped. */
  keepLines?: boolean;
  /** Line weight with keep lines: 0 the default, below thinner, above thicker (LINE_WEIGHTS). */
  weight?: number;
  /** Pixel art: one picture pixel per `block` source pixels a side (an enlarged picture's block). */
  pixel?: { block: number };
  /**
   * How "shaded" makes tones: "clustered", a clustered-dot screen whose dots survive the clean-up
   * (every picture since the smaller squares); absent, Floyd–Steinberg error diffusion, as art made before.
   */
  halftone?: "clustered";
}

/**
 * The clustered-dot screen (4 × 4): each cell's dot grows from its centre as the picture darkens,
 * so dots are whole shapes, not lone squares (ADR 0013, Amendments, 2026-11-30, smaller squares).
 */
export const CLUSTERED_SCREEN: readonly (readonly number[])[] = [
  [12, 5, 6, 13],
  [4, 0, 1, 7],
  [11, 3, 2, 8],
  [15, 10, 9, 14],
];

export interface Placement {
  /** Lower-left corner of the art's box in µm. */
  x: number;
  y: number;
  /** Width in squares; the height follows from the picture. */
  columns: number;
  /** Degrees clockwise, as seen on the chip. */
  angle: number;
  /** Mirrored left to right before turning. */
  mirror?: boolean;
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
  /** Squares the picture wanted that were cleared for a keep-out (and for corner repairs there). */
  cleared: number;
  /** One-square holes opened for a solid-metal limit. */
  holes: number;
  /** Squares filled to avoid corner-only contacts. */
  filled: number;
  /** Which squares the corner repairs (and, below the whole square, the clean-up) filled. */
  repaired: number[];
  /** Below the whole square: what the clean-up changed (cleanup.ts). */
  cleanup?: CleanupStats;
  /** The squares a keep-out reaches (1), row-major. */
  forbidden: Uint8Array;
  /** Metal the picture gave before keep-outs, repairs and holes. */
  wanted: number;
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

// ---- the picture's darkness ------------------------------------------------------------------

/** The style a conversion uses (settings written before styles say only `dither`). */
export function styleOf(c: Pick<Conversion, "style" | "dither">): ArtStyle {
  return c.style ?? (c.dither ? "shaded" : "brightness");
}

const luminance = (r: number, g: number, b: number) => (2126 * r + 7152 * g + 722 * b) / 10000;

/** How much more than its brightness a colourful pixel counts as dark with "colour". */
export const COLOUR_WEIGHT = 1.5;
/** The colour step between neighbours (largest channel, two pixels apart) that makes an edge. */
export const EDGE_STEP = 64;

/** Precomputed `b / 255` for Uint8 alpha values — bit-identical to dividing per sample. */
const DIV255 = Float64Array.from({ length: 256 }, (_, i) => i / 255);

const metricCache = new WeakMap<Raster, Map<ArtStyle, Uint8Array>>();

/**
 * Each pixel's value for a style, 0 (dark) to 255 (light). Transparent pixels are 255. Computed
 * once per picture and style.
 */
export function metricOf(raster: Raster, style: ArtStyle): Uint8Array {
  // "shaded" uses the same luminance metric as "brightness"; share the cached array.
  const key: ArtStyle = style === "shaded" ? "brightness" : style;
  let per = metricCache.get(raster);
  if (!per) {
    per = new Map();
    metricCache.set(raster, per);
  }
  const hit = per.get(key);
  if (hit) return hit;
  const { width: W, height: H, rgba } = raster;
  if (key === "outline") {
    // An edge is a colour step of at least EDGE_STEP between the pixels on either side of a pixel,
    // across or down (transparency counts as a colour). Edge pixels become black.
    const out = Uint8Array.from(metricOf(raster, "brightness"));
    const rowStride = W * 4;
    for (let y = 0; y < H; y++) {
      const hasY = y > 0 && y + 1 < H;
      const rowOff = y * rowStride;
      const rowK = y * W;
      for (let x = 0; x < W; x++) {
        const o = rowOff + x * 4;
        let edge = false;
        if (x > 0 && x + 1 < W) {
          const l = o - 4;
          const r = o + 4;
          if (
            Math.abs((rgba[r] ?? 0) - (rgba[l] ?? 0)) >= EDGE_STEP ||
            Math.abs((rgba[r + 1] ?? 0) - (rgba[l + 1] ?? 0)) >= EDGE_STEP ||
            Math.abs((rgba[r + 2] ?? 0) - (rgba[l + 2] ?? 0)) >= EDGE_STEP ||
            Math.abs((rgba[r + 3] ?? 0) - (rgba[l + 3] ?? 0)) >= EDGE_STEP
          ) {
            edge = true;
          }
        }
        if (!edge && hasY) {
          const u = o - rowStride;
          const dn = o + rowStride;
          if (
            Math.abs((rgba[dn] ?? 0) - (rgba[u] ?? 0)) >= EDGE_STEP ||
            Math.abs((rgba[dn + 1] ?? 0) - (rgba[u + 1] ?? 0)) >= EDGE_STEP ||
            Math.abs((rgba[dn + 2] ?? 0) - (rgba[u + 2] ?? 0)) >= EDGE_STEP ||
            Math.abs((rgba[dn + 3] ?? 0) - (rgba[u + 3] ?? 0)) >= EDGE_STEP
          ) {
            edge = true;
          }
        }
        if (edge) out[rowK + x] = 0;
      }
    }
    per.set(key, out);
    return out;
  }
  const out = new Uint8Array(W * H);
  const isColour = key === "colour";
  for (let k = 0; k < W * H; k++) {
    const o = k * 4;
    const r = rgba[o] ?? 0;
    const g = rgba[o + 1] ?? 0;
    const b = rgba[o + 2] ?? 0;
    let v = luminance(r, g, b);
    if (isColour) {
      const chroma = Math.max(r, g, b) - Math.min(r, g, b);
      v -= COLOUR_WEIGHT * chroma;
    }
    out[k] = Math.max(0, Math.min(255, Math.round(v)));
  }
  per.set(key, out);
  return out;
}

/** An edge pixel can be transparent itself: with "outline" it still counts as an opaque dark pixel. */
function opacityOf(raster: Raster, style: ArtStyle, metric: Uint8Array, k: number): number {
  const a = (raster.rgba[k * 4 + 3] ?? 0) / 255;
  if (style === "outline" && metric[k] === 0 && a < 1) return 1;
  return a;
}

// ---- sampling ---------------------------------------------------------------------------------

/** The picture's own size, or its pixel-art grid (an enlarged picture's blocks). */
export function nativeSize(
  raster: Pick<Raster, "width" | "height">,
  conv?: Pick<Conversion, "pixel">,
): { width: number; height: number } {
  const b = Math.max(1, Math.floor(conv?.pixel?.block ?? 1));
  if (!conv?.pixel) return { width: raster.width, height: raster.height };
  return {
    width: Math.max(1, Math.floor(raster.width / b)),
    height: Math.max(1, Math.floor(raster.height / b)),
  };
}

/** The grid a picture gives at a width in squares and an angle: rows from the turned box. */
export function gridSize(
  raster: Pick<Raster, "width" | "height">,
  columns: number,
  angle: number,
  conv?: Pick<Conversion, "pixel">,
): { columns: number; rows: number } {
  const n = nativeSize(raster, conv);
  const [s, c] = sinCosDeg(angle);
  const w = Math.abs(n.width * c) + Math.abs(n.height * s);
  const h = Math.abs(n.width * s) + Math.abs(n.height * c);
  const cols = Math.max(1, Math.floor(columns));
  return { columns: cols, rows: Math.max(1, Math.round((cols * h) / w)) };
}

/** Samples a square takes across and down: at least 4, enough to see every pixel, at most 24. */
export function samplesPerSide(pixelsPerSquare: number, squares: number): number {
  const want = Math.max(4, Math.min(24, Math.ceil(pixelsPerSquare)));
  // About 4 million samples at most, so a very large picture at many squares stays quick.
  const cap = Math.max(4, Math.floor(Math.sqrt(4_000_000 / Math.max(1, squares))));
  return Math.min(want, cap);
}

export interface Sampled {
  columns: number;
  rows: number;
  /** Mean value (0–255) over the opaque samples; 255 when there are none. */
  lum: Float64Array;
  /** Opaque share, 0–1. */
  alpha: Float64Array;
  /** Share of the square that is opaque and darker than the cut-off, 0–1. */
  dark: Float64Array;
}

/**
 * Each square's mean value over its opaque samples, its opaque share and its dark coverage at the
 * cut-off. Without a conversion the value is brightness and the coverage uses 128.
 */
export function sample(
  raster: Raster,
  columns: number,
  angle: number,
  conv?: Partial<Conversion>,
  mirror = false,
): Sampled {
  const style = styleOf({
    dither: conv?.dither ?? false,
    ...(conv?.style ? { style: conv.style } : {}),
  });
  const metric = metricOf(raster, style);
  const cut = conv?.threshold ?? 128;
  const { columns: cols, rows } = gridSize(raster, columns, angle);
  const [s, c] = sinCosDeg(angle);
  const { width: W, height: H } = raster;
  const w = Math.abs(W * c) + Math.abs(H * s);
  const h = Math.abs(W * s) + Math.abs(H * c);
  const stepX = w / cols;
  const stepY = h / rows;
  const n = samplesPerSide(Math.max(stepX, stepY), cols * rows);
  const lum = new Float64Array(cols * rows);
  const alpha = new Float64Array(cols * rows);
  const dark = new Float64Array(cols * rows);
  for (let r = 0; r < rows; r++) {
    for (let q = 0; q < cols; q++) {
      let a = 0;
      let l = 0;
      let d = 0;
      for (let j = 0; j < n; j++) {
        // Turned picture coordinates, centre at the origin, y down as in the picture.
        const Y = -h / 2 + (r + (j + 0.5) / n) * stepY;
        for (let i = 0; i < n; i++) {
          const X = -w / 2 + (q + (i + 0.5) / n) * stepX;
          // Back to the source. With y down, turning the picture clockwise by the angle is the
          // usual rotation matrix; its inverse turns the sample point back.
          let sx = X * c + Y * s + W / 2;
          const sy = -X * s + Y * c + H / 2;
          if (mirror) sx = W - sx;
          const ix = Math.floor(sx);
          const iy = Math.floor(sy);
          if (ix < 0 || iy < 0 || ix >= W || iy >= H) continue;
          const k = iy * W + ix;
          const v = metric[k] ?? 255;
          const pa = opacityOf(raster, style, metric, k);
          if (pa <= 0) continue;
          a += pa;
          l += pa * v;
          if (v < cut) d += pa;
        }
      }
      const k = r * cols + q;
      alpha[k] = a / (n * n);
      lum[k] = a > 0 ? l / a : 255;
      dark[k] = d / (n * n);
    }
  }
  return { columns: cols, rows, lum, alpha, dark };
}

/**
 * The line weights with keep lines, thinnest first: the dark share of a square that keeps it, and
 * how many squares kept strokes are widened by. Index LINE_WEIGHT_DEFAULT is weight 0.
 */
export const LINE_WEIGHTS: readonly { share: number; grow: number }[] = [
  { share: 0.35, grow: 0 },
  { share: 0.2, grow: 0 },
  { share: 0.08, grow: 0 },
  { share: 0.03, grow: 0 },
  { share: 0.03, grow: 1 },
  { share: 0.03, grow: 2 },
];
export const LINE_WEIGHT_DEFAULT = 2;
export const LINE_WEIGHT_MIN = -LINE_WEIGHT_DEFAULT;
export const LINE_WEIGHT_MAX = LINE_WEIGHTS.length - 1 - LINE_WEIGHT_DEFAULT;

export function lineWeight(weight = 0): { share: number; grow: number } {
  const i = Math.max(
    0,
    Math.min(LINE_WEIGHTS.length - 1, LINE_WEIGHT_DEFAULT + Math.round(weight)),
  );
  return LINE_WEIGHTS[i] as { share: number; grow: number };
}

/** Metal or not, before keep-outs: the cut, dithering or keep lines; never on transparent squares. */
export function toBits(
  s: Sampled | Omit<Sampled, "dark">,
  conv: Pick<Conversion, "threshold" | "invert" | "dither"> & Partial<Conversion>,
): Uint8Array {
  const { columns: cols, rows } = s;
  const bits = new Uint8Array(cols * rows);
  const t = conv.threshold;
  const style = styleOf(conv);
  const opaque = (k: number) => (s.alpha[k] ?? 0) >= 0.5;
  if (style !== "shaded") {
    for (let k = 0; k < bits.length; k++) {
      if (!opaque(k)) continue;
      const darkSq = (s.lum[k] ?? 255) < t;
      bits[k] = darkSq !== conv.invert ? 1 : 0;
    }
  } else if (conv.halftone === "clustered") {
    // The cut-off moves the screen: at 128 its 16 levels span the whole range evenly.
    for (let r = 0; r < rows; r++)
      for (let q = 0; q < cols; q++) {
        const k = r * cols + q;
        if (!opaque(k)) continue;
        const level = ((CLUSTERED_SCREEN[r % 4] as readonly number[])[q % 4] as number) + 0.5;
        const cut = t + 255 * (0.5 - level / 16);
        bits[k] = (s.lum[k] ?? 255) < cut !== conv.invert ? 1 : 0;
      }
  } else {
    const v = Float64Array.from(s.lum);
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
  }
  const dark = (s as Sampled).dark;
  if (conv.keepLines && dark) {
    const wgt = lineWeight(conv.weight);
    // The share of the square that is the colour becoming metal: dark, or with swap the opaque rest.
    const lit = (k: number) => (conv.invert ? (s.alpha[k] ?? 0) - (dark[k] ?? 0) : (dark[k] ?? 0));
    let added = new Uint8Array(cols * rows);
    for (let k = 0; k < bits.length; k++) if (!bits[k] && lit(k) >= wgt.share - 1e-12) added[k] = 1;
    for (let g = 0; g < wgt.grow; g++) {
      const next = Uint8Array.from(added);
      for (let r = 0; r < rows; r++)
        for (let q = 0; q < cols; q++) {
          const k = r * cols + q;
          if (!added[k]) continue;
          for (const [dr, dq] of [
            [1, 0],
            [-1, 0],
            [0, 1],
            [0, -1],
          ] as const) {
            const rr = r + dr;
            const qq = q + dq;
            if (rr < 0 || qq < 0 || rr >= rows || qq >= cols) continue;
            const kk = rr * cols + qq;
            // Only over the picture itself: transparent margins stay empty.
            if ((s.alpha[kk] ?? 0) > 0) next[kk] = 1;
          }
        }
      added = next;
    }
    for (let k = 0; k < bits.length; k++) if (added[k]) bits[k] = 1;
  }
  return bits;
}

// ---- pixel art -------------------------------------------------------------------------------

/**
 * Pixel art: every picture pixel is a square of `multiple` × `multiple` squares; quarter turns and
 * mirroring only. Returns the grid and, per square, its value (for the cut) and opacity.
 */
export function samplePixels(
  raster: Raster,
  conv: Pick<Conversion, "pixel" | "style" | "dither">,
  place: Pick<Placement, "columns" | "angle" | "mirror">,
): Sampled & { multiple: number } {
  const style = styleOf(conv) === "shaded" ? "brightness" : styleOf(conv);
  const metric = metricOf(raster, style);
  const block = Math.max(1, Math.floor(conv.pixel?.block ?? 1));
  const nat = nativeSize(raster, conv);
  const quarter = ((Math.round(place.angle / 90) % 4) + 4) % 4;
  const turnedW = quarter % 2 ? nat.height : nat.width;
  const turnedH = quarter % 2 ? nat.width : nat.height;
  const multiple = Math.max(1, Math.floor(place.columns / turnedW));
  const cols = turnedW * multiple;
  const rows = turnedH * multiple;
  const lum = new Float64Array(cols * rows);
  const alpha = new Float64Array(cols * rows);
  const dark = new Float64Array(cols * rows);
  for (let r = 0; r < rows; r++)
    for (let q = 0; q < cols; q++) {
      // The turned picture pixel, then back to the picture's own pixel.
      const tx = Math.floor(q / multiple);
      const ty = Math.floor(r / multiple);
      let nx: number;
      let ny: number;
      if (quarter === 0) [nx, ny] = [tx, ty];
      else if (quarter === 1) [nx, ny] = [ty, nat.height - 1 - tx];
      else if (quarter === 2) [nx, ny] = [nat.width - 1 - tx, nat.height - 1 - ty];
      else [nx, ny] = [nat.width - 1 - ty, tx];
      if (place.mirror) nx = nat.width - 1 - nx;
      const sx = Math.min(raster.width - 1, nx * block + Math.floor(block / 2));
      const sy = Math.min(raster.height - 1, ny * block + Math.floor(block / 2));
      const k = sy * raster.width + sx;
      const a = opacityOf(raster, style, metric, k);
      const kk = r * cols + q;
      alpha[kk] = a;
      lum[kk] = a > 0 ? (metric[k] ?? 255) : 255;
      dark[kk] = 0;
    }
  return { columns: cols, rows, lum, alpha, dark, multiple };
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

/**
 * Fills (or, when both are forbidden, clears) so no two squares touch only at a corner. Of the two
 * empty squares that would join a diagonal pair, the one the picture is darker over (`weight`, a
 * square's dark coverage) is filled, so a stroke keeps its direction; on a tie the one with more
 * metal beside it; then the upper one. The filled squares are returned.
 */
export function fixCorners(
  bits: Uint8Array,
  cols: number,
  rows: number,
  forbidden: Uint8Array,
  weight?: Float64Array,
): { filled: number; cleared: number; repaired: number[] } {
  let filled = 0;
  let cleared = 0;
  const repaired: number[] = [];
  const at = (r: number, c: number) =>
    r >= 0 && c >= 0 && r < rows && c < cols && bits[r * cols + c] === 1;
  const free = (r: number, c: number) => forbidden[r * cols + c] !== 1;
  const beside = (r: number, c: number) =>
    (at(r - 1, c) ? 1 : 0) +
    (at(r + 1, c) ? 1 : 0) +
    (at(r, c - 1) ? 1 : 0) +
    (at(r, c + 1) ? 1 : 0);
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
        const ok = fix.filter(([rr, cc]) => free(rr, cc));
        if (ok.length > 0) {
          const score = ([rr, cc]: [number, number]) =>
            (weight ? (weight[rr * cols + cc] ?? 0) * 1000 : 0) + beside(rr, cc);
          const pick =
            ok.length === 1
              ? (ok[0] as [number, number])
              : ok.reduce((x, y) => (score(y) > score(x) ? y : x));
          bits[pick[0] * cols + pick[1]] = 1;
          repaired.push(pick[0] * cols + pick[1]);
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
  return { filled, cleared, repaired };
}

/**
 * The hole pattern's period in squares for a solid-metal limit. A solid window as wide as the limit
 * is k squares; a hole is opened only where all eight neighbours are metal, so every such window
 * must hold a lattice point away from its edge: holes at most k - 2 squares apart, and no closer
 * (ADR 0013, Amendments, 2026-11-30: sky130A 5 squares at 0.49 µm, gf180mcuD 77 at 0.38 µm).
 */
export function holePeriod(limitUm: number, squareUm: number): number {
  const k = Math.ceil(limitUm / squareUm - 1e-9);
  return Math.max(2, k - 2);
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
  /** The widest solid metal a rule allows, µm (sky130A's 3 µm, GF's slotting rule). */
  slotLimit?: number;
  /**
   * The square's rules (rules.ts `squareRules`). Below the whole square the clean-up replaces the
   * corner repairs and the slot holes; at or above it (or without rules) the art is made exactly
   * as before the smaller squares.
   */
  rules?: SquareRules;
}

/** How much the picture wanted metal at each square, in cut-off units (positive: it did). */
function wantOf(
  s: Pick<Sampled, "lum" | "alpha"> & { dark?: Float64Array },
  conv: Conversion,
): (k: number) => number {
  const sign = conv.invert ? -1 : 1;
  const line = conv.keepLines && s.dark ? lineWeight(conv.weight).share : undefined;
  return (k) => {
    if ((s.alpha[k] ?? 0) < 0.5) return -999;
    let w = sign * (conv.threshold - (s.lum[k] ?? 255));
    if (line !== undefined) {
      const dark = s.dark?.[k] ?? 0;
      const lit = conv.invert ? (s.alpha[k] ?? 0) - dark : dark;
      if (lit >= line - 1e-12) w = Math.max(w, 0);
    }
    return w;
  };
}

/** The squares before keep-outs: sampled and cut, or a pixel-art grid. */
export function pictureBits(
  raster: Raster,
  conv: Conversion,
  place: Placement,
): { sampled: Sampled; bits: Uint8Array; columns: number; rows: number } {
  if (conv.pixel) {
    const p = samplePixels(raster, conv, place);
    const bits = new Uint8Array(p.columns * p.rows);
    for (let k = 0; k < bits.length; k++) {
      if ((p.alpha[k] ?? 0) < 0.5) continue;
      bits[k] = (p.lum[k] ?? 255) < conv.threshold !== conv.invert ? 1 : 0;
    }
    return { sampled: p, bits, columns: p.columns, rows: p.rows };
  }
  const s = sampledFor(raster, place.columns, place.angle, conv, place.mirror === true);
  return { sampled: s, bits: toBits(s, conv), columns: s.columns, rows: s.rows };
}

/**
 * The sampled squares, kept for the last few settings per picture (ADR 0013, Amendments,
 * 2026-12-02): moving the art does not change how the picture is sampled (the squares are counted
 * from the art's own corner), so a move reuses them and only the clearing and clean-up run again.
 * Nothing reads a sampled array to change it, so the result is the same as sampling again.
 */
const sampleCache = new WeakMap<Raster, Map<string, SampleBuffer>>();
const SAMPLES_KEPT = 4;

/** Every sample of every square, in the order `sample` takes them: its value and opacity byte. */
interface SampleBuffer {
  columns: number;
  rows: number;
  n: number;
  v: Uint8Array;
  pa: Uint8Array;
  lum: Float64Array;
  alpha: Float64Array;
  /** The last cut-off's dark coverage. */
  dark?: { cut: number; dark: Float64Array };
}

export function sampledFor(
  raster: Raster,
  columns: number,
  angle: number,
  conv: Conversion,
  mirror: boolean,
): Sampled {
  let per = sampleCache.get(raster);
  if (!per) {
    per = new Map();
    sampleCache.set(raster, per);
  }
  const rawStyle = styleOf(conv);
  // "shaded" and "brightness" have identical metric and opacity, so share the sampled buffer.
  const style: ArtStyle = rawStyle === "shaded" ? "brightness" : rawStyle;
  const key = JSON.stringify([columns, angle, mirror, style]);
  let b = per.get(key);
  if (b) {
    per.delete(key);
    per.set(key, b);
  } else {
    b = sampleBuffer(raster, columns, angle, style, mirror);
    per.set(key, b);
    while (per.size > SAMPLES_KEPT) per.delete(per.keys().next().value as string);
  }
  const cut = conv.threshold ?? 128;
  if (b.dark?.cut !== cut) {
    // The same sums, in the same order, as `sample`: the values are identical.
    const nn = b.n * b.n;
    const dark = new Float64Array(b.columns * b.rows);
    const { pa: bpa, v: bv } = b;
    for (let k = 0; k < dark.length; k++) {
      let d = 0;
      const at = k * nn;
      for (let i = 0; i < nn; i++) {
        const ab = bpa[at + i] as number;
        if (ab === 0) continue;
        if ((bv[at + i] as number) < cut) d += DIV255[ab] as number;
      }
      dark[k] = d / nn;
    }
    b.dark = { cut, dark };
  }
  return { columns: b.columns, rows: b.rows, lum: b.lum, alpha: b.alpha, dark: b.dark.dark };
}

function sampleBuffer(
  raster: Raster,
  columns: number,
  angle: number,
  style: ArtStyle,
  mirror: boolean,
): SampleBuffer {
  const metric = metricOf(raster, style);
  const { columns: cols, rows } = gridSize(raster, columns, angle);
  const [s, c] = sinCosDeg(angle);
  const { width: W, height: H, rgba } = raster;
  const w = Math.abs(W * c) + Math.abs(H * s);
  const h = Math.abs(W * s) + Math.abs(H * c);
  const stepX = w / cols;
  const stepY = h / rows;
  const n = samplesPerSide(Math.max(stepX, stepY), cols * rows);
  const nn = n * n;
  const v = new Uint8Array(cols * rows * nn);
  const pa = new Uint8Array(cols * rows * nn);
  const lum = new Float64Array(cols * rows);
  const alpha = new Float64Array(cols * rows);
  const halfW = W / 2;
  const halfH = H / 2;
  const negHalfW = -w / 2;
  const negHalfH = -h / 2;
  const isOutline = style === "outline";
  // Precompute per-column X projections and per-row Y projections using the exact same operations
  // as `sample` so sx = X*c + Y*s + W/2 and sy = -X*s + Y*c + H/2 are bit-for-bit identical.
  const sub = new Float64Array(n);
  for (let i = 0; i < n; i++) sub[i] = (i + 0.5) / n;
  const xc = new Float64Array(cols * n);
  const negXs = new Float64Array(cols * n);
  for (let q = 0; q < cols; q++) {
    const base = q * n;
    for (let i = 0; i < n; i++) {
      const X = negHalfW + (q + (sub[i] as number)) * stepX;
      xc[base + i] = X * c;
      negXs[base + i] = -X * s;
    }
  }
  const ysTab = new Float64Array(rows * n);
  const ycTab = new Float64Array(rows * n);
  for (let r = 0; r < rows; r++) {
    const base = r * n;
    for (let j = 0; j < n; j++) {
      const Y = negHalfH + (r + (sub[j] as number)) * stepY;
      ysTab[base + j] = Y * s;
      ycTab[base + j] = Y * c;
    }
  }
  for (let r = 0; r < rows; r++) {
    const rBase = r * n;
    for (let q = 0; q < cols; q++) {
      const k = r * cols + q;
      const qBase = q * n;
      let a = 0;
      let l = 0;
      let at = k * nn;
      for (let j = 0; j < n; j++) {
        const ys = ysTab[rBase + j] as number;
        const yc = ycTab[rBase + j] as number;
        for (let i = 0; i < n; i++, at++) {
          let sx = (xc[qBase + i] as number) + ys + halfW;
          const sy = (negXs[qBase + i] as number) + yc + halfH;
          if (mirror) sx = W - sx;
          const ix = Math.floor(sx);
          const iy = Math.floor(sy);
          if (ix < 0 || iy < 0 || ix >= W || iy >= H) continue;
          const kk = iy * W + ix;
          const val = metric[kk] ?? 255;
          let ab = rgba[kk * 4 + 3] ?? 0;
          if (isOutline && val === 0 && ab < 255) ab = 255;
          if (ab === 0) continue;
          v[at] = val;
          pa[at] = ab;
          const o = DIV255[ab] as number;
          a += o;
          l += o * val;
        }
      }
      alpha[k] = a / nn;
      lum[k] = a > 0 ? l / a : 255;
    }
  }
  return { columns: cols, rows, n, v, pa, lum, alpha };
}

/** The whole pipeline: picture and settings to squares and rectangles. */
export function convert(
  raster: Raster,
  conv: Conversion,
  place: Placement,
  options: ConvertOptions = {},
): ArtShapes {
  const { sampled: s, bits, columns: cols, rows } = pictureBits(raster, conv, place);
  const sq = nm(conv.square);
  const box: NmBox = {
    x0: nm(place.x),
    y0: nm(place.y),
    x1: nm(place.x) + cols * sq,
    y1: nm(place.y) + rows * sq,
  };
  const opaque = s.alpha.reduce((n, a) => n + (a >= 0.5 ? 1 : 0), 0);
  const wanted = bits.reduce((n, b) => n + b, 0);
  const forbidden = forbiddenSquares(box, cols, rows, sq, options.keepouts ?? []);
  let cleared = 0;
  for (let k = 0; k < bits.length; k++)
    if (forbidden[k] === 1 && bits[k] === 1) {
      bits[k] = 0;
      cleared++;
    }
  let holes: number;
  let filled: number;
  let repaired: number[];
  let cleanup: CleanupStats | undefined;
  if (options.rules && !options.rules.whole) {
    cleanup = cleanUp(bits, cols, rows, forbidden, options.rules, wantOf(s, conv), s.dark);
    cleared += cleanup.cornersCleared;
    holes = cleanup.latticeHoles;
    filled = cleanup.cornersFilled;
    repaired = cleanup.added;
  } else {
    const corners = fixCorners(bits, cols, rows, forbidden, s.dark);
    cleared += corners.cleared;
    holes =
      options.slotLimit !== undefined
        ? openHoles(bits, cols, rows, holePeriod(options.slotLimit, conv.square))
        : 0;
    filled = corners.filled;
    // A hole can never fall on a repaired square's neighbourhood without all eight being metal, so
    // the repaired list stays the squares that were filled and are still metal.
    repaired = corners.repaired.filter((k) => bits[k] === 1);
  }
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
    filled,
    repaired,
    ...(cleanup ? { cleanup } : {}),
    forbidden,
    wanted,
    metal,
    opaque,
  };
}
