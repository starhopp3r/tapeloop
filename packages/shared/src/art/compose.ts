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

export function artPalette(appearance: "dark" | "light", view: ArtView): ArtPalette {
  // Over a layout (always on KLayout's black background) the art is white in either theme.
  const light = view === "alone" && appearance === "light";
  return {
    art: light ? [20, 20, 20] : [255, 255, 255],
    repaired: [255, 150, 20],
    removed: [220, 60, 70],
    plain: light ? [255, 255, 255] : [0, 0, 0],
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
): Rgba {
  const { width: W, height: H } = region;
  const p = artPalette(appearance, view);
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
    const r = rect(b);
    const on = (i: number) => !dashed || i % 10 < 6;
    for (let x = r.x0; x < r.x1; x++) {
      if (!on(x)) continue;
      if (r.y0 < H && r.y0 >= 0) blend(img, r.y0 * W + x, c, 0.7);
      if (r.y1 - 1 >= 0 && r.y1 - 1 < H) blend(img, (r.y1 - 1) * W + x, c, 0.7);
    }
    for (let y = r.y0; y < r.y1; y++) {
      if (!on(y)) continue;
      if (r.x0 < W) blend(img, y * W + r.x0, c, 0.7);
      if (r.x1 - 1 >= 0) blend(img, y * W + r.x1 - 1, c, 0.7);
    }
  };
  if (o.room) outline(o.room, p.room, true);
  if (o.tile) outline(o.tile, p.tile, false);
}

/** Paints the art: solid, over everything; repaired squares in their own colour. */
export function paintArt(img: Rgba, region: Region, o: Overlay, p: ArtPalette): Uint8Array {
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
): { image: Rgba; mask: Uint8Array } {
  const img = viewBase(bg, region, view, appearance);
  const p = artPalette(appearance, view);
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
 * The picture view: the original picture (left) and the squares (right), side by side on a plain
 * background, each square solid; corner repairs (and the clean-up's additions) in their own colour,
 * squares the clean-up removed in theirs, squares the corridors cleared faintly tinted. Returns the
 * image and where each half went.
 */
export function pictureView(
  raster: Raster,
  s: Pick<ArtShapes, "columns" | "rows" | "bits" | "forbidden" | "repaired" | "cleanup">,
  size: { width: number; height: number },
  appearance: "dark" | "light",
  showRepairs: boolean,
): {
  image: Rgba;
  squaresBox: { x0: number; y0: number; x1: number; y1: number };
  squarePx: number;
} {
  const { width: W, height: H } = size;
  const p = artPalette(appearance, "alone");
  const data = new Uint8Array(W * H * 4);
  for (let k = 0; k < W * H; k++) data.set([p.plain[0], p.plain[1], p.plain[2], 255], k * 4);
  const img: Rgba = { width: W, height: H, data };
  const gap = Math.max(4, Math.round(W * 0.02));
  const half = Math.floor((W - gap) / 2);
  // The original, fitted into the left half.
  const fit = Math.min(half / raster.width, H / raster.height);
  const ow = Math.max(1, Math.floor(raster.width * fit));
  const oh = Math.max(1, Math.floor(raster.height * fit));
  const ox = Math.floor((half - ow) / 2);
  const oy = Math.floor((H - oh) / 2);
  for (let y = 0; y < oh; y++)
    for (let x = 0; x < ow; x++) {
      // Box filter when reducing, nearest when enlarging.
      const sx0 = Math.floor((x * raster.width) / ow);
      const sx1 = Math.max(sx0 + 1, Math.floor(((x + 1) * raster.width) / ow));
      const sy0 = Math.floor((y * raster.height) / oh);
      const sy1 = Math.max(sy0 + 1, Math.floor(((y + 1) * raster.height) / oh));
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      let n = 0;
      const stepX = Math.max(1, Math.floor((sx1 - sx0) / 4));
      const stepY = Math.max(1, Math.floor((sy1 - sy0) / 4));
      for (let yy = sy0; yy < sy1; yy += stepY)
        for (let xx = sx0; xx < sx1; xx += stepX) {
          const o = (yy * raster.width + xx) * 4;
          const al = (raster.rgba[o + 3] ?? 0) / 255;
          r += (raster.rgba[o] ?? 0) * al;
          g += (raster.rgba[o + 1] ?? 0) * al;
          b += (raster.rgba[o + 2] ?? 0) * al;
          a += al;
          n++;
        }
      const al = a / n;
      const o = ((oy + y) * W + ox + x) * 4;
      const mix = (v: number, c: number) => Math.round(a > 0 ? (v / a) * al + c * (1 - al) : c);
      data[o] = mix(r, p.plain[0]);
      data[o + 1] = mix(g, p.plain[1]);
      data[o + 2] = mix(b, p.plain[2]);
    }
  // The squares, in the right half: whole pixels per square when they fit, else nearest.
  const cols = s.columns;
  const rows = s.rows;
  const px = Math.min(half / cols, H / rows);
  const per = px >= 1 ? Math.floor(px) : px;
  const sw = Math.max(1, Math.round(cols * per));
  const sh = Math.max(1, Math.round(rows * per));
  const sx = half + gap + Math.floor((W - half - gap - sw) / 2);
  const sy = Math.floor((H - sh) / 2);
  const rep = new Uint8Array(cols * rows);
  if (showRepairs) for (const k of s.repaired) rep[k] = 1;
  const gone = new Uint8Array(cols * rows);
  if (showRepairs) for (const k of s.cleanup?.removed ?? []) gone[k] = 1;
  const tint = [
    Math.round(p.plain[0] * 0.85 + p.corridor[0] * 0.15),
    Math.round(p.plain[1] * 0.85 + p.corridor[1] * 0.15),
    Math.round(p.plain[2] * 0.85 + p.corridor[2] * 0.15),
  ] as const;
  for (let y = 0; y < sh; y++)
    for (let x = 0; x < sw; x++) {
      const c = Math.min(cols - 1, Math.floor(x / per));
      const r = Math.min(rows - 1, Math.floor(y / per));
      const k = r * cols + c;
      const col = s.bits[k]
        ? rep[k]
          ? p.repaired
          : p.art
        : gone[k]
          ? p.removed
          : s.forbidden[k]
            ? tint
            : p.plain;
      data.set([col[0], col[1], col[2], 255], ((sy + y) * W + sx + x) * 4);
    }
  return { image: img, squaresBox: { x0: sx, y0: sy, x1: sx + sw, y1: sy + sh }, squarePx: per };
}
