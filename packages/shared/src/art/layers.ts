/**
 * The Place and Apply steps' picture in two layers (ADR 0013 and ADR 0012, Amendments, 2026-12-02):
 *
 * - the **background**: the ground, the layout behind it (faint, as drawn, or left out), the power
 *   lines' corridors and the free space's outline. It changes only with the view, the zoom or the
 *   size, so it is drawn and sent once and kept;
 * - the **art layer**: the art alone, the size of its box, each pixel's coverage by the squares as
 *   its opacity. It is its own picture, placed over the background by the terminal, so moving the
 *   art moves its placement and never sends the background again.
 *
 * "Drawn as" decides both: dark on light (the default, as the picture, the previews and the squares
 * are drawn on every other step: the layout faint behind a light ground, the art dark) or bright on
 * dark (the layout dimmed on black, the art white). The layout as drawn is on KLayout's black
 * background, so the art over it is always bright. A terminal that cannot place one picture over
 * another gets the two composited into one (`compositeLayers`), the same pixels.
 *
 * The art's edges are blended by coverage, so a square that covers part of a pixel shades it in part:
 * no banding at fractional sizes. Visibility (d′, `artContrast`) is asserted for every view on every
 * PDK and size, and the layout is faint enough for it (`FAINT`, `DIM`).
 */
import { artCoverage, artMask, type Overlay, type Region } from "./compose.js";
import type { NmBox } from "./convert.js";
import { type MetalShade, squarePalette } from "./draw.js";
import type { Rgba } from "./png.js";

/** The Place view: art over the faint layout (the default), over the layout as drawn, or alone. */
export type LayerView = "faint" | "full" | "alone";
export const LAYER_VIEWS: readonly LayerView[] = ["faint", "full", "alone"];

/** How much a shape of the layout darkens the light ground, by its brightness (dark on light). */
export const FAINT = 0.1;
/** The power lines' corridors: their tint and their long sides. */
export const CORRIDOR_TINT = 0.05;
export const CORRIDOR_SIDE = 0.2;
/** The layout's brightness on black (bright on dark). */
export const DIM = 0.09;

type Rgb = readonly [number, number, number];

export interface LayerPalette {
  ground: Rgb;
  art: Rgb;
  repaired: Rgb;
  removed: Rgb;
  corridor: Rgb;
  room: Rgb;
  tile: Rgb;
}

/** The colours for a view and a way of drawing. */
export function layerPalette(view: LayerView, shade: MetalShade): LayerPalette {
  const bright = shade === "bright" || view === "full";
  const sq = squarePalette(bright ? "bright" : "dark");
  return bright
    ? {
        ground: view === "full" ? [0, 0, 0] : sq.ground,
        art: [255, 255, 255],
        repaired: [255, 150, 20],
        removed: [220, 60, 70],
        corridor: [200, 160, 64],
        room: [70, 150, 160],
        tile: [140, 145, 150],
      }
    : {
        ground: sq.ground,
        art: sq.metal,
        repaired: sq.repaired,
        removed: sq.removed,
        corridor: [176, 132, 30],
        room: [40, 120, 130],
        tile: [120, 124, 130],
      };
}

/** The colour the picture area's cells take around a picture: the background's own ground. */
export function layerGround(view: LayerView, shade: MetalShade): Rgb {
  return layerPalette(view, shade).ground;
}

function blend(d: Uint8Array, o: number, c: Rgb, a: number): void {
  d[o] = Math.round((d[o] ?? 0) * (1 - a) + c[0] * a);
  d[o + 1] = Math.round((d[o + 1] ?? 0) * (1 - a) + c[1] * a);
  d[o + 2] = Math.round((d[o + 2] ?? 0) * (1 - a) + c[2] * a);
}

/** Pixel columns [a, b) whose centres lie in [x0, x1) µm, clipped. */
function span(x0: number, x1: number, origin: number, s: number, n: number): [number, number] {
  return [
    Math.max(0, Math.ceil((x0 - origin) / s - 0.5)),
    Math.min(n, Math.ceil((x1 - origin) / s - 0.5)),
  ];
}

/**
 * The background: the ground; the layout faint (mixed into the light ground), dimmed on black, or
 * as drawn; the corridors (a faint tint and their long sides); the free space's dashed outline; the
 * tile's outline when there is no harden yet. Opaque RGB(A).
 */
export function layerBackground(
  layout: Rgba | undefined,
  region: Region,
  o: Omit<Overlay, "rects" | "repaired" | "removed">,
  view: LayerView,
  shade: MetalShade,
): Rgba {
  const { width: W, height: H } = region;
  const p = layerPalette(view, shade);
  const data = new Uint8Array(W * H * 4);
  const has = view !== "alone" && layout && layout.width === W && layout.height === H;
  const bright = shade === "bright" || view === "full";
  const f = view === "full" ? 1 : bright ? DIM : FAINT;
  for (let k = 0; k < W * H; k++) {
    const q = k * 4;
    if (has && layout) {
      const l = layout.data;
      if (bright) {
        data[q] = Math.round((l[q] ?? 0) * f);
        data[q + 1] = Math.round((l[q + 1] ?? 0) * f);
        data[q + 2] = Math.round((l[q + 2] ?? 0) * f);
      } else {
        // The layout as a faint grey drawing on the light ground: its empty (black) background is
        // the ground itself, so the area is one colour as on every other step; its shapes darken
        // the ground by a share of their brightness.
        const lum = 0.2126 * (l[q] ?? 0) + 0.7152 * (l[q + 1] ?? 0) + 0.0722 * (l[q + 2] ?? 0);
        data[q] = Math.round(p.ground[0] - f * lum);
        data[q + 1] = Math.round(p.ground[1] - f * lum);
        data[q + 2] = Math.round(p.ground[2] - f * lum);
      }
    } else {
      data[q] = p.ground[0];
      data[q + 1] = p.ground[1];
      data[q + 2] = p.ground[2];
    }
    data[q + 3] = 255;
  }
  const s = (region.right - region.left) / W;
  const rect = (b: NmBox) => {
    const [x0, x1] = span(b.x0 / 1000, b.x1 / 1000, region.left, s, W);
    const [y0, y1] = span(region.top - b.y1 / 1000, region.top - b.y0 / 1000, 0, s, H);
    return { x0, x1, y0, y1 };
  };
  // The corridors: a faint tint and their long sides, weaker than the art in every view.
  for (const c of o.corridors ?? []) {
    const r = rect(c);
    for (let y = r.y0; y < r.y1; y++) {
      for (let x = r.x0; x < r.x1; x++) blend(data, (y * W + x) * 4, p.corridor, CORRIDOR_TINT);
      if (r.x0 < r.x1) blend(data, (y * W + r.x0) * 4, p.corridor, CORRIDOR_SIDE);
      if (r.x1 - 1 > r.x0) blend(data, (y * W + r.x1 - 1) * 4, p.corridor, CORRIDOR_SIDE);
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
      if (uy0 >= 0 && uy0 < H) blend(data, (uy0 * W + x) * 4, c, 0.7);
      if (uy1 - 1 >= 0 && uy1 - 1 < H) blend(data, ((uy1 - 1) * W + x) * 4, c, 0.7);
    }
    for (let y = r.y0; y < r.y1; y++) {
      if (!on(y)) continue;
      if (ux0 >= 0 && ux0 < W) blend(data, (y * W + ux0) * 4, c, 0.7);
      if (ux1 - 1 >= 0 && ux1 - 1 < W) blend(data, (y * W + ux1 - 1) * 4, c, 0.7);
    }
  };
  if (o.room) outline(o.room, p.room, true);
  if (o.tile) outline(o.tile, p.tile, false);
  return { width: W, height: H, data };
}

/** The art as its own picture: where its box falls in the region, and the picture (RGBA). */
export interface ArtLayer {
  /** The layer's top-left pixel in the region (may be outside it). */
  x: number;
  y: number;
  image: Rgba;
  /** The art's own pixels: coverage over 0.5 (for the contrast measure). */
  mask: Uint8Array;
}

/**
 * The art layer: the art's pixels in the region, each pixel's coverage by the squares as its
 * opacity, in the art's colour; squares the clean-up added in their colour, squares it removed
 * faintly in theirs (pixel art). Its box is the art's box in whole pixels; undefined when the art
 * covers no pixel.
 */
export function artLayer(
  region: Region,
  o: Pick<Overlay, "rects" | "repaired" | "removed">,
  view: LayerView,
  shade: MetalShade,
  box: NmBox,
): ArtLayer | undefined {
  const W = region.width;
  const s = (region.right - region.left) / W;
  const x0 = Math.max(0, Math.floor((box.x0 / 1000 - region.left) / s));
  const x1 = Math.min(region.width, Math.ceil((box.x1 / 1000 - region.left) / s));
  const y0 = Math.max(0, Math.floor((region.top - box.y1 / 1000) / s));
  const y1 = Math.min(region.height, Math.ceil((region.top - box.y0 / 1000) / s));
  const w = x1 - x0;
  const h = y1 - y0;
  if (w <= 0 || h <= 0) return undefined;
  // The layer's own region: the art's box in whole pixels of the same grid.
  const sub: Region = {
    left: region.left + x0 * s,
    right: region.left + x1 * s,
    top: region.top - y0 * s,
    bottom: region.top - y1 * s,
    width: w,
    height: h,
  };
  const p = layerPalette(view, shade);
  const cov = artCoverage(sub, o.rects);
  const rep = o.repaired && o.repaired.length > 0 ? artMask(sub, o.repaired) : undefined;
  const gone = o.removed && o.removed.length > 0 ? artCoverage(sub, o.removed) : undefined;
  const data = new Uint8Array(w * h * 4);
  const mask = new Uint8Array(w * h);
  for (let k = 0; k < w * h; k++) {
    const a = cov[k] ?? 0;
    const q = k * 4;
    if (a > 0) {
      const c = rep?.[k] ? p.repaired : p.art;
      data[q] = c[0];
      data[q + 1] = c[1];
      data[q + 2] = c[2];
      data[q + 3] = Math.round(a * 255);
      if (a > 0.5) mask[k] = 1;
    } else if (gone && (gone[k] ?? 0) > 0) {
      data[q] = p.removed[0];
      data[q + 1] = p.removed[1];
      data[q + 2] = p.removed[2];
      data[q + 3] = Math.round((gone[k] ?? 0) * 0.6 * 255);
    }
  }
  return { x: x0, y: y0, image: { width: w, height: h, data }, mask };
}

/** The two layers as the terminal shows them: the art layer blended over the background. */
export function compositeLayers(bg: Rgba, layer: ArtLayer | undefined): Rgba {
  const out = { width: bg.width, height: bg.height, data: Uint8Array.from(bg.data) };
  if (!layer) return out;
  const L = layer.image;
  for (let y = 0; y < L.height; y++) {
    const yy = layer.y + y;
    if (yy < 0 || yy >= bg.height) continue;
    for (let x = 0; x < L.width; x++) {
      const xx = layer.x + x;
      if (xx < 0 || xx >= bg.width) continue;
      const s = (y * L.width + x) * 4;
      const a = (L.data[s + 3] ?? 0) / 255;
      if (a <= 0) continue;
      const d = (yy * bg.width + xx) * 4;
      out.data[d] = Math.round((out.data[d] ?? 0) * (1 - a) + (L.data[s] ?? 0) * a);
      out.data[d + 1] = Math.round((out.data[d + 1] ?? 0) * (1 - a) + (L.data[s + 1] ?? 0) * a);
      out.data[d + 2] = Math.round((out.data[d + 2] ?? 0) * (1 - a) + (L.data[s + 2] ?? 0) * a);
    }
  }
  return out;
}

/** The art layer's mask in the region's pixels (for the contrast measure over the composite). */
export function layerMask(region: Pick<Region, "width" | "height">, layer: ArtLayer): Uint8Array {
  const { width: W, height: H } = region;
  const m = new Uint8Array(W * H);
  for (let y = 0; y < layer.image.height; y++) {
    const yy = layer.y + y;
    if (yy < 0 || yy >= H) continue;
    for (let x = 0; x < layer.image.width; x++) {
      const xx = layer.x + x;
      if (xx < 0 || xx >= W) continue;
      m[yy * W + xx] = layer.mask[y * layer.image.width + x] ?? 0;
    }
  }
  return m;
}
