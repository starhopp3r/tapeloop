/**
 * What kind of picture it is, so /chip-art starts with a conversion that suits it (ADR 0013,
 * Amendments, 2026-11-30). The person can change every choice; these are only the start.
 *
 * - Pixel art: the picture is made of k × k blocks of one colour (an enlarged pixel-art picture),
 *   and at one block per square it is small (at most PIXEL_ART_SIDE squares a side) or has few
 *   colours (at most PIXEL_ART_COLOURS). It is offered as pixel art only when one block per square
 *   fits the free space.
 * - Photograph: few of its pixels match their neighbours (flatness below PHOTO_FLATNESS): tones
 *   everywhere, so it starts "shaded" (dithered) without keep lines.
 * - Otherwise a drawing (line art, text, a logo, an illustration): keep lines on. Colourful
 *   drawings start "outline" when they have dark outlines, else "colour"; grey ones "brightness".
 * - The starting cut-off is Otsu's threshold of the chosen style's values over the opaque pixels;
 *   shaded starts at the neutral 128, where the clustered screen keeps the picture's own tones.
 */
import { type ArtStyle, metricOf, type Raster } from "./convert.js";

export const PIXEL_ART_SIDE = 256;
export const PIXEL_ART_COLOURS = 16;
export const PHOTO_FLATNESS = 0.55;
/** A pixel this colourful (largest channel minus smallest) counts as coloured. */
export const COLOURFUL_CHROMA = 48;
/** A drawing is colourful when this share of its non-white pixels is coloured. */
export const COLOURFUL_SHARE = 0.3;
/** A drawing has dark outlines when this share of its non-white pixels is darker than 80. */
export const OUTLINE_SHARE = 0.03;

export interface PictureKind {
  kind: "pixel" | "photo" | "drawing";
  /** Source pixels per picture pixel a side: 1, or an enlarged pixel-art picture's block. */
  block: number;
  /** The picture's own size in picture pixels (blocks). */
  native: { width: number; height: number };
  /** Distinct opaque colours, counted up to 4097. */
  colours: number;
  /** Share of opaque pixels equal (within 6 a channel) to the pixels right of and below them. */
  flatness: number;
  colourful: boolean;
  outlines: boolean;
  /** The starting conversion. */
  style: ArtStyle;
  keepLines: boolean;
  threshold: number;
  /** Words for the panel: what it was taken for and why. */
  why: string;
}

/** The largest k such that the picture is made of k × k blocks of one colour (1 when none). */
export function pixelBlock(r: Raster): number {
  const { width: W, height: H, rgba } = r;
  const same = (a: number, b: number) =>
    rgba[a] === rgba[b] &&
    rgba[a + 1] === rgba[b + 1] &&
    rgba[a + 2] === rgba[b + 2] &&
    rgba[a + 3] === rgba[b + 3];
  // The run lengths across and down share a divisor with every block size; their gcd bounds k.
  const gcd = (a: number, b: number): number => {
    let x = a;
    let y = b;
    while (y !== 0) {
      const t = x % y;
      x = y;
      y = t;
    }
    return x;
  };
  let g = 0;
  for (let y = 0; y < H && g !== 1; y++) {
    let run = 1;
    const row = y * W * 4;
    for (let x = 1; x <= W; x++) {
      if (x < W && same(row + x * 4, row + (x - 1) * 4)) run++;
      else {
        g = gcd(g, run);
        if (g === 1) break;
        run = 1;
      }
    }
  }
  const stride = W * 4;
  for (let x = 0; x < W && g !== 1; x++) {
    let run = 1;
    const col = x * 4;
    for (let y = 1; y <= H; y++) {
      if (y < H && same(y * stride + col, (y - 1) * stride + col)) run++;
      else {
        g = gcd(g, run);
        if (g === 1) break;
        run = 1;
      }
    }
  }
  if (g <= 1) return 1;
  // Runs could all be multiples of g without blocks being aligned to g: check the grid.
  for (let k = g; k > 1; k--) {
    if (g % k !== 0) continue;
    let ok = true;
    for (let y = 0; y < H && ok; y++) {
      const byRow = (y - (y % k)) * stride;
      const yRow = y * stride;
      for (let x = 0; x < W; x++) {
        const bx = x - (x % k);
        if (!same(yRow + x * 4, byRow + bx * 4)) {
          ok = false;
          break;
        }
      }
    }
    if (ok) return k;
  }
  return 1;
}

function otsuHist(hist: Float64Array, n: number): number {
  if (n === 0) return 128;
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * (hist[i] ?? 0);
  let sumB = 0;
  let wB = 0;
  // Values below the cut are dark: a cut after t puts 0..t in the dark group. Where several cuts
  // split equally well (a picture of two pure colours), the middle one.
  let first = 128;
  let last = 128;
  let bestVar = -1;
  for (let t = 0; t < 255; t++) {
    const ht = hist[t] ?? 0;
    wB += ht;
    sumB += t * ht;
    if (wB === 0) continue;
    const wF = n - wB;
    if (wF === 0) break;
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const v = wB * wF * (mB - mF) ** 2;
    if (v > bestVar * (1 + 1e-12) + 1e-9) {
      bestVar = v;
      first = t + 1;
      last = t + 1;
    } else if (Math.abs(v - bestVar) <= bestVar * 1e-12 + 1e-9) last = t + 1;
  }
  return Math.max(16, Math.min(240, Math.round((first + last) / 2)));
}

/** Otsu's threshold of the values over the opaque pixels (the cut that best splits two groups). */
export function otsu(values: Uint8Array, opaque: (k: number) => boolean): number {
  const hist = new Float64Array(256);
  let n = 0;
  for (let k = 0; k < values.length; k++)
    if (opaque(k)) {
      hist[values[k] ?? 255] = (hist[values[k] ?? 255] ?? 0) + 1;
      n++;
    }
  return otsuHist(hist, n);
}

const thresholdCache = new WeakMap<Raster, Map<ArtStyle, number>>();

/** The starting cut-off for a style: Otsu's over the picture's opaque pixels. */
export function startingThreshold(r: Raster, style: ArtStyle): number {
  // Shaded: the clustered screen reproduces the picture's own tones at the neutral 128; the cut-off
  // then makes it lighter or darker (ADR 0013, Amendments, 2026-11-30, smaller squares).
  if (style === "shaded") return 128;
  // Outline: the edges are already black; the cut-off decides the dark areas, by brightness.
  const key: ArtStyle = style === "outline" ? "brightness" : style;
  let per = thresholdCache.get(r);
  if (!per) {
    per = new Map();
    thresholdCache.set(r, per);
  }
  const hit = per.get(key);
  if (hit !== undefined) return hit;
  const values = metricOf(r, key);
  const { rgba } = r;
  const hist = new Float64Array(256);
  let n = 0;
  for (let k = 0; k < values.length; k++) {
    if ((rgba[k * 4 + 3] ?? 0) >= 128) {
      const v = values[k] ?? 255;
      hist[v] = (hist[v] ?? 0) + 1;
      n++;
    }
  }
  const t = otsuHist(hist, n);
  per.set(key, t);
  return t;
}

/**
 * What the picture is and how to start. `fitsAtOne(width, height)` says whether a pixel-art grid of
 * that many squares fits the free space at one square per picture pixel.
 */
export function analysePicture(
  r: Raster,
  fitsAtOne: (width: number, height: number) => boolean = () => true,
): PictureKind {
  const { width: W, height: H, rgba } = r;
  const block = pixelBlock(r);
  const native = { width: Math.floor(W / block), height: Math.floor(H / block) };
  const colours = new Set<number>();
  let opaque = 0;
  let flat = 0;
  let nonWhite = 0;
  let coloured = 0;
  let dark = 0;
  const rowStride = W * 4;
  for (let y = 0; y < H; y++) {
    const rowOff = y * rowStride;
    const hasDown = y + 1 < H;
    for (let x = 0; x < W; x++) {
      const o = rowOff + x * 4;
      if ((rgba[o + 3] ?? 0) < 128) continue;
      opaque++;
      const R = rgba[o] ?? 0;
      const G = rgba[o + 1] ?? 0;
      const B = rgba[o + 2] ?? 0;
      if (colours.size <= 4096) colours.add((R << 16) | (G << 8) | B);
      let isFlat = true;
      if (x + 1 < W) {
        const ro = o + 4;
        if (
          Math.abs(R - (rgba[ro] ?? 0)) > 6 ||
          Math.abs(G - (rgba[ro + 1] ?? 0)) > 6 ||
          Math.abs(B - (rgba[ro + 2] ?? 0)) > 6
        ) {
          isFlat = false;
        }
      }
      if (isFlat && hasDown) {
        const dn = o + rowStride;
        if (
          Math.abs(R - (rgba[dn] ?? 0)) > 6 ||
          Math.abs(G - (rgba[dn + 1] ?? 0)) > 6 ||
          Math.abs(B - (rgba[dn + 2] ?? 0)) > 6
        ) {
          isFlat = false;
        }
      }
      if (isFlat) flat++;
      const lum10k = 2126 * R + 7152 * G + 722 * B;
      if (lum10k < 2_400_000) {
        nonWhite++;
        if (Math.max(R, G, B) - Math.min(R, G, B) >= COLOURFUL_CHROMA) coloured++;
        if (lum10k < 800_000) dark++;
      }
    }
  }
  const flatness = opaque ? flat / opaque : 1;
  const colourful = nonWhite > 0 && coloured / nonWhite >= COLOURFUL_SHARE;
  const outlines = nonWhite > 0 && dark / nonWhite >= OUTLINE_SHARE;
  const smallOrFew =
    Math.max(native.width, native.height) <= PIXEL_ART_SIDE || colours.size <= PIXEL_ART_COLOURS;
  const pixel = smallOrFew && fitsAtOne(native.width, native.height);
  if (pixel) {
    const style: ArtStyle = colours.size > 2 && colourful ? "colour" : "brightness";
    return {
      kind: "pixel",
      block,
      native,
      colours: colours.size,
      flatness,
      colourful,
      outlines,
      style,
      keepLines: false,
      threshold: startingThreshold(r, style),
      why:
        block > 1
          ? `pixel art enlarged ${block} times (${native.width} × ${native.height} pixels, ${colours.size} colours)`
          : `pixel art (${native.width} × ${native.height} pixels, ${colours.size > 4096 ? "many" : colours.size} colours)`,
    };
  }
  if (flatness < PHOTO_FLATNESS) {
    return {
      kind: "photo",
      block: 1,
      native: { width: W, height: H },
      colours: colours.size,
      flatness,
      colourful,
      outlines,
      style: "shaded",
      keepLines: false,
      threshold: startingThreshold(r, "shaded"),
      why: `a photograph (only ${Math.round(flatness * 100)}% of its pixels match their neighbours)`,
    };
  }
  const style: ArtStyle = colourful ? (outlines ? "outline" : "colour") : "brightness";
  return {
    kind: "drawing",
    block: 1,
    native: { width: W, height: H },
    colours: colours.size,
    flatness,
    colourful,
    outlines,
    style,
    keepLines: true,
    threshold: startingThreshold(r, style),
    why: colourful
      ? outlines
        ? "a coloured drawing with dark outlines"
        : "a coloured drawing"
      : "a black-and-white drawing or text",
  };
}
