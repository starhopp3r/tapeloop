/**
 * The art as TapeLoop draws it in the panel (ADR 0012 and ADR 0013, Amendments, 2026-11-30). The
 * layout under it is KLayout's drawing with the PDK's layer file, as /view-chip draws it; the art is
 * not: it is TapeLoop's own overlay, a solid bright fill over everything, so it is the clearest
 * thing on screen and looks the same in every frame.
 *
 * Three views, cycled by one key:
 * - "dimmed" (the default): the layout at LAYOUT_DIM of its brightness, the art over it;
 * - "full": the layout as KLayout draws it, the art over it;
 * - "alone": the art on a plain background (black, or white in a light theme).
 * The power lines' corridors are a thin outline and a faint tint, the free space a thin dashed
 * outline: always weaker than the art.
 *
 * And the picture view: the original picture beside the squares, each square solid, on a plain
 * background, so the conversion is judged on the picture itself.
 */
import type { ArtShapes, NmBox, Raster } from "./convert.js";
import { drawPicture, drawSquares, type MetalShade, plainImage, squarePalette } from "./draw.js";
import type { Rgba } from "./png.js";

export type ArtView = "dimmed" | "full" | "alone";
export const ART_VIEWS: readonly ArtView[] = ["dimmed", "full", "alone"];
/** The layout's brightness under the art in the default view. */
export const LAYOUT_DIM = 0.2;
/**
 * The contrast the art must reach in the default view (d′, see `artContrast`), asserted on every
 * PDK, size and theme. The diagnosis measured 0.26–0.76 for the art drawn in the PDK's style (it
 * could not be seen) and 1.5–2.4 for the old quick frame (seen, as a blob without detail).
 */
export const ART_DPRIME_TARGET = 10;

type Rgb = readonly [number, number, number];

export interface ArtPalette {
  art: Rgb;
  /** Squares the corner repairs (and the clean-up) added (shown in pixel-art mode). */
  repaired: Rgb;
  /** Squares the clean-up removed (shown in pixel-art mode, weaker than the art). */
  removed: Rgb;
  plain: Rgb;
  corridor: Rgb;
  room: Rgb;
  tile: Rgb;
}

export function artPalette(
  appearance: "dark" | "light",
  view: ArtView,
  shade?: MetalShade,
): ArtPalette {
  // Over a layout (always on KLayout's black background) the art is white in either theme. Alone,
  // it follows the way squares are drawn (`shade`), else the theme.
  const light = view === "alone" && (shade ? shade === "dark" : appearance === "light");
  const sq = shade && view === "alone" ? squarePalette(shade) : undefined;
  return {
    art: sq ? sq.metal : light ? [20, 20, 20] : [255, 255, 255],
    repaired: [255, 150, 20],
    removed: [220, 60, 70],
    plain: sq ? sq.ground : light ? [255, 255, 255] : [0, 0, 0],
    corridor: light ? [190, 150, 40] : [200, 160, 64],
    room: light ? [40, 120, 130] : [70, 150, 160],
    tile: [140, 145, 150],
  };
}

/** A picture of a region of the chip: µm box and pixel size (square pixels). */
export interface Region {
  left: number;
  bottom: number;
  right: number;
  top: number;
  width: number;
  height: number;
}

export interface Overlay {
  /** The art's rectangles (nm). */
  rects: readonly NmBox[];
  /** Squares the corner repairs added (nm boxes), drawn in the repair colour. */
  repaired?: readonly NmBox[];
  /** Squares the clean-up removed (nm boxes), drawn faintly in their own colour. */
  removed?: readonly NmBox[];
  /** Keep-outs whose corridors to mark (nm). */
  corridors?: readonly NmBox[];
  /** The free space's rectangle (nm). */
  room?: NmBox;
  /** The tile's outline when there is no harden yet (nm). */
  tile?: NmBox;
}

/** Pixel columns [a, b) whose centres lie in [x0, x1) µm, clipped. */
function span(x0: number, x1: number, origin: number, s: number, n: number): [number, number] {
  const a = Math.max(0, Math.ceil((x0 - origin) / s - 0.5));
  const b = Math.min(n, Math.ceil((x1 - origin) / s - 0.5));
  return [a, b];
}

/** The pixels a set of rectangles covers (pixel centres inside), as KLayout places shapes. */
export function artMask(region: Region, rects: readonly NmBox[]): Uint8Array {
  const { width: W, height: H } = region;
  const s = (region.right - region.left) / W;
  const mask = new Uint8Array(W * H);
  for (const r of rects) {
    const [x0, x1] = span(r.x0 / 1000, r.x1 / 1000, region.left, s, W);
    // Rows count down from the top.
    const [y0, y1] = span(region.top - r.y1 / 1000, region.top - r.y0 / 1000, 0, s, H);
    for (let y = y0; y < y1; y++) mask.fill(1, y * W + x0, y * W + Math.max(x0, x1));
  }
  return mask;
}

function blend(img: Rgba, k: number, c: Rgb, a: number): void {
  const o = k * 4;
  img.data[o] = Math.round((img.data[o] ?? 0) * (1 - a) + c[0] * a);
  img.data[o + 1] = Math.round((img.data[o + 1] ?? 0) * (1 - a) + c[1] * a);
  img.data[o + 2] = Math.round((img.data[o + 2] ?? 0) * (1 - a) + c[2] * a);
  img.data[o + 3] = 255;
}

/** The layout for a view: dimmed, as drawn, or a plain background. */
export function viewBase(
  bg: Rgba | undefined,
  region: Region,
  view: ArtView,
  appearance: "dark" | "light",
  shade?: MetalShade,
): Rgba {
  const { width: W, height: H } = region;
  const p = artPalette(appearance, view, shade);
  const data = new Uint8Array(W * H * 4);
  if (view === "alone" || !bg || bg.width !== W || bg.height !== H) {
    for (let k = 0; k < W * H; k++) data.set([p.plain[0], p.plain[1], p.plain[2], 255], k * 4);
    return { width: W, height: H, data };
  }
  const f = view === "dimmed" ? LAYOUT_DIM : 1;
  for (let k = 0; k < W * H; k++) {
    const o = k * 4;
    data[o] = Math.round((bg.data[o] ?? 0) * f);
    data[o + 1] = Math.round((bg.data[o + 1] ?? 0) * f);
    data[o + 2] = Math.round((bg.data[o + 2] ?? 0) * f);
    data[o + 3] = 255;
  }
  return { width: W, height: H, data };
}

/** The markers: corridors (thin outline, faint tint), free space (thin dashed outline), tile. */
export function paintMarkers(img: Rgba, region: Region, o: Overlay, p: ArtPalette): void {
  const { width: W, height: H } = region;
  const s = (region.right - region.left) / W;
  const rect = (b: NmBox) => {
    const [x0, x1] = span(b.x0 / 1000, b.x1 / 1000, region.left, s, W);
    const [y0, y1] = span(region.top - b.y1 / 1000, region.top - b.y0 / 1000, 0, s, H);
    return { x0, x1, y0, y1 };
  };
  for (const c of o.corridors ?? []) {
    const r = rect(c);
    for (let y = r.y0; y < r.y1; y++)
      for (let x = r.x0; x < r.x1; x++) blend(img, y * W + x, p.corridor, 0.1);
    // The two long sides, one pixel each.
    for (let y = r.y0; y < r.y1; y++) {
      if (r.x0 < r.x1) blend(img, y * W + r.x0, p.corridor, 0.55);
      if (r.x1 - 1 > r.x0) blend(img, y * W + r.x1 - 1, p.corridor, 0.55);
    }
  }
  const outline = (b: NmBox, c: Rgb, dashed: boolean) => {
    const ux0 = Math.ceil((b.x0 / 1000 - region.left) / s - 0.5);
    const ux1 = Math.ceil((b.x1 / 1000 - region.left) / s - 0.5);
    const uy0 = Math.ceil((region.top - b.y1 / 1000) / s - 0.5);
    const uy1 = Math.ceil((region.top - b.y0 / 1000) / s - 0.5);
    const r = {
      x0: Math.max(0, ux0),
      x1: Math.min(W, ux1),
      y0: Math.max(0, uy0),
      y1: Math.min(H, uy1),
    };
    if (r.x0 >= r.x1 || r.y0 >= r.y1) return;
    const on = (i: number) => !dashed || i % 10 < 6;
    for (let x = r.x0; x < r.x1; x++) {
      if (!on(x)) continue;
      if (uy0 >= 0 && uy0 < H) blend(img, uy0 * W + x, c, 0.7);
      if (uy1 - 1 >= 0 && uy1 - 1 < H) blend(img, (uy1 - 1) * W + x, c, 0.7);
    }
    for (let y = r.y0; y < r.y1; y++) {
      if (!on(y)) continue;
      if (ux0 >= 0 && ux0 < W) blend(img, y * W + ux0, c, 0.7);
      if (ux1 - 1 >= 0 && ux1 - 1 < W) blend(img, y * W + ux1 - 1, c, 0.7);
    }
  };
  if (o.room) outline(o.room, p.room, true);
  if (o.tile) outline(o.tile, p.tile, false);
}

/**
 * How much of each pixel a set of rectangles covers, 0 to 1 (ADR 0013, Amendments, 2026-12-01): a
 * square smaller than a pixel, or one whose edge falls inside a pixel, covers it in part, so the art
 * is blended by coverage instead of being drawn at a fractional size by nearest pixel. The rectangles
 * never overlap (merged runs of squares).
 */
export function artCoverage(region: Region, rects: readonly NmBox[]): Float32Array {
  const { width: W, height: H } = region;
  const s = (region.right - region.left) / W;
  const cov = new Float32Array(W * H);
  for (const r of rects) {
    const fx0 = (r.x0 / 1000 - region.left) / s;
    const fx1 = (r.x1 / 1000 - region.left) / s;
    const fy0 = (region.top - r.y1 / 1000) / s;
    const fy1 = (region.top - r.y0 / 1000) / s;
    const x0 = Math.max(0, Math.floor(fx0));
    const x1 = Math.min(W, Math.ceil(fx1));
    const y0 = Math.max(0, Math.floor(fy0));
    const y1 = Math.min(H, Math.ceil(fy1));
    for (let y = y0; y < y1; y++) {
      const cy = Math.min(fy1, y + 1) - Math.max(fy0, y);
      if (cy <= 0) continue;
      for (let x = x0; x < x1; x++) {
        const cx = Math.min(fx1, x + 1) - Math.max(fx0, x);
        if (cx <= 0) continue;
        const k = y * W + x;
        cov[k] = Math.min(1, (cov[k] ?? 0) + cx * cy);
      }
    }
  }
  return cov;
}

/** Paints the art: solid, over everything; repaired squares in their own colour. */
export function paintArt(img: Rgba, region: Region, o: Overlay, p: ArtPalette): Uint8Array {
  // Over the layout the art is solid on the pixels whose centres it covers, as KLayout places
  // shapes. Blending partly covered pixels (tried 2026-12-01) made them grey clutter and took the
  // contrast below ART_DPRIME_TARGET at the whole free space on ihp-sg13cmos5l, gf180mcuD and SKY
  // analog in the live runs; the picture view, the style previews and the sheet average instead.
  if (o.removed && o.removed.length > 0) {
    const gone = artMask(region, o.removed);
    for (let k = 0; k < gone.length; k++) if (gone[k]) blend(img, k, p.removed, 0.6);
  }
  const mask = artMask(region, o.rects);
  const rep = o.repaired && o.repaired.length > 0 ? artMask(region, o.repaired) : undefined;
  for (let k = 0; k < mask.length; k++) {
    if (!mask[k]) continue;
    const c = rep?.[k] ? p.repaired : p.art;
    img.data.set([c[0], c[1], c[2], 255], k * 4);
  }
  return mask;
}

/** One frame of the panel: the layout for the view, the markers, the art. */
export function composeArt(
  bg: Rgba | undefined,
  region: Region,
  o: Overlay,
  view: ArtView,
  appearance: "dark" | "light",
  shade?: MetalShade,
): { image: Rgba; mask: Uint8Array } {
  const img = viewBase(bg, region, view, appearance, shade);
  const p = artPalette(appearance, view, shade);
  paintMarkers(img, region, o, p);
  const mask = paintArt(img, region, o, p);
  return { image: img, mask };
}

/** The squares a corner repair added (or, given a list, those squares), as nm boxes. */
export function repairedBoxes(
  s: Pick<ArtShapes, "repaired" | "columns" | "rows" | "box" | "squareNm">,
  list: readonly number[] = s.repaired,
): NmBox[] {
  return list.map((k) => {
    const r = Math.floor(k / s.columns);
    const c = k - r * s.columns;
    return {
      x0: s.box.x0 + c * s.squareNm,
      y0: s.box.y0 + (s.rows - r - 1) * s.squareNm,
      x1: s.box.x0 + (c + 1) * s.squareNm,
      y1: s.box.y0 + (s.rows - r) * s.squareNm,
    };
  });
}

const lum = (d: Uint8Array, o: number) =>
  0.2126 * (d[o] ?? 0) + 0.7152 * (d[o + 1] ?? 0) + 0.0722 * (d[o + 2] ?? 0);

/**
 * How clearly the art stands out (the diagnosis's d′): square-sized blocks inside the art's box; the
 * mean brightness of blocks that are mostly art minus that of blocks with almost none, in the shown
 * picture, over the spread of block means in the same view without the art (at least 2, so a plain
 * background is not a division by zero).
 */
export function artContrast(
  shown: Rgba,
  base: Rgba,
  mask: Uint8Array,
  squarePx: number,
  box: { x0: number; y0: number; x1: number; y1: number },
): { dprime: number; signal: number; clutter: number } {
  const W = shown.width;
  const k = Math.max(1, Math.round(squarePx));
  const art: number[] = [];
  const non: number[] = [];
  const all: number[] = [];
  for (let y = Math.max(0, box.y0); y + k <= Math.min(shown.height, box.y1); y += k)
    for (let x = Math.max(0, box.x0); x + k <= Math.min(W, box.x1); x += k) {
      let sv = 0;
      let bv = 0;
      let c = 0;
      for (let yy = y; yy < y + k; yy++)
        for (let xx = x; xx < x + k; xx++) {
          const p = yy * W + xx;
          sv += lum(shown.data, p * 4);
          bv += lum(base.data, p * 4);
          c += mask[p] ?? 0;
        }
      const n = k * k;
      all.push(bv / n);
      if (c / n > 0.5) art.push(sv / n);
      else if (c / n < 0.1) non.push(sv / n);
    }
  const mean = (a: number[]) => (a.length ? a.reduce((p, q) => p + q, 0) / a.length : 0);
  const m = mean(all);
  const clutter = Math.max(2, Math.sqrt(mean(all.map((v) => (v - m) ** 2))));
  const signal = art.length && non.length ? Math.abs(mean(art) - mean(non)) : 0;
  return { dprime: signal / clutter, signal, clutter };
}

/** The art's box in a region's pixels. */
export function boxPixels(
  region: Region,
  b: NmBox,
): { x0: number; y0: number; x1: number; y1: number } {
  const s = (region.right - region.left) / region.width;
  return {
    x0: Math.floor((b.x0 / 1000 - region.left) / s),
    x1: Math.ceil((b.x1 / 1000 - region.left) / s),
    y0: Math.floor((region.top - b.y1 / 1000) / s),
    y1: Math.ceil((region.top - b.y0 / 1000) / s),
  };
}

/**
 * The picture view: the original picture (left) and the squares (right), side by side, metal dark on
 * a light ground by default (`shade`), so the squares compare directly with the picture; corner
 * repairs (and the clean-up's additions) in their own colour, squares the clean-up removed in
 * theirs, squares the corridors cleared faintly tinted. Enlarged by whole pixels, reduced by
 * averaging (draw.ts). Returns the image and where each half went.
 */
export function pictureView(
  raster: Raster,
  s: Pick<ArtShapes, "columns" | "rows" | "bits" | "forbidden" | "repaired" | "cleanup">,
  size: { width: number; height: number },
  shade: MetalShade,
  showRepairs: boolean,
): {
  image: Rgba;
  squaresBox: { x0: number; y0: number; x1: number; y1: number };
  squarePx: number;
} {
  const { width: W, height: H } = size;
  const p = squarePalette(shade);
  const img = plainImage(W, H, p.ground);
  const gap = Math.max(4, Math.round(W * 0.02));
  const half = Math.floor((W - gap) / 2);
  drawPicture(img, { x0: 0, y0: 0, x1: half, y1: H }, raster, p.ground);
  const r = drawSquares(img, { x0: half + gap, y0: 0, x1: W, y1: H }, s, shade, showRepairs);
  return { image: img, squaresBox: r.box, squarePx: r.squarePx };
}
