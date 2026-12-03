/**
 * Drawing pictures of the art without harsh scaling (ADR 0013, Amendments, 2026-12-01):
 *
 * - Enlarged, each square (and each picture pixel) gets a whole number of screen pixels.
 * - Shrunk, squares (and picture pixels) are averaged over the screen pixel they fall in, so shaded
 *   art reads as tones and a line thinner than a pixel is a lighter line, not a broken one.
 * - Never a fractional size by nearest pixel.
 *
 * The picture view and the style previews draw metal dark on a light ground by default, so they
 * compare directly with the picture beside them; `bright` draws metal bright on a dark ground.
 */
import type { ArtShapes, Raster } from "./convert.js";
import type { Rgba } from "./png.js";

export type MetalShade = "dark" | "bright";
export const METAL_SHADES: readonly MetalShade[] = ["dark", "bright"];

type Rgb = readonly [number, number, number];

export interface SquarePalette {
  metal: Rgb;
  ground: Rgb;
  /** Squares the corner repairs or the clean-up added (pixel art). */
  repaired: Rgb;
  /** Squares the clean-up removed (pixel art). */
  removed: Rgb;
  /** Squares a power line's corridor cleared: the ground, faintly tinted. */
  cleared: Rgb;
}

export function squarePalette(shade: MetalShade): SquarePalette {
  return shade === "dark"
    ? {
        metal: [24, 24, 24],
        ground: [250, 250, 250],
        repaired: [230, 120, 0],
        removed: [225, 80, 90],
        cleared: [236, 226, 196],
      }
    : {
        metal: [255, 255, 255],
        ground: [0, 0, 0],
        repaired: [255, 150, 20],
        removed: [220, 60, 70],
        cleared: [34, 28, 12],
      };
}

/** The short label that always says which colour is metal. */
export function metalLabel(shade: MetalShade | "overlay"): string {
  return shade === "dark" ? "metal is dark" : "metal is white";
}

/** The settings' words for the two ways of drawing. */
export function shadeWords(shade: MetalShade): string {
  return shade === "dark" ? "Metal dark on light" : "Metal bright on dark";
}

/**
 * How a grid of `cols` × `rows` cells fits a box of `w` × `h` pixels: enlarged by a whole number
 * (`per` ≥ 1), or reduced (`per` < 1, averaged). The drawn size is exact.
 */
export function cellScale(
  cols: number,
  rows: number,
  w: number,
  h: number,
): { per: number; width: number; height: number } {
  const px = Math.min(w / cols, h / rows);
  if (px >= 1) {
    const per = Math.floor(px);
    return { per, width: cols * per, height: rows * per };
  }
  return {
    per: px,
    width: Math.max(1, Math.min(w, Math.round(cols * px))),
    height: Math.max(1, Math.min(h, Math.round(rows * px))),
  };
}

/** For each destination pixel along one axis, the source cells it covers and their weights. */
function areaWeights(src: number, dst: number): { i: number; w: number }[][] {
  const f = src / dst;
  const out: { i: number; w: number }[][] = [];
  for (let d = 0; d < dst; d++) {
    const a = d * f;
    const b = (d + 1) * f;
    const list: { i: number; w: number }[] = [];
    for (let i = Math.floor(a); i < Math.min(src, Math.ceil(b)); i++) {
      const w = Math.min(b, i + 1) - Math.max(a, i);
      if (w > 1e-9) list.push({ i, w: w / f });
    }
    out.push(list);
  }
  return out;
}

/**
 * Resamples a grid of RGBA cells (premultiplied by alpha) to `dw` × `dh`: whole multiples when
 * enlarging (dw = sw × per), area averages when reducing.
 */
function resample(
  cells: Float32Array,
  sw: number,
  sh: number,
  dw: number,
  dh: number,
): Float32Array {
  const out = new Float32Array(dw * dh * 4);
  if (dw >= sw && dh >= sh && dw % sw === 0 && dh % sh === 0) {
    const px = dw / sw;
    const py = dh / sh;
    for (let y = 0; y < dh; y++) {
      const sy = Math.floor(y / py);
      for (let x = 0; x < dw; x++) {
        const s = (sy * sw + Math.floor(x / px)) * 4;
        const o = (y * dw + x) * 4;
        out[o] = cells[s] ?? 0;
        out[o + 1] = cells[s + 1] ?? 0;
        out[o + 2] = cells[s + 2] ?? 0;
        out[o + 3] = cells[s + 3] ?? 0;
      }
    }
    return out;
  }
  // Separable box filter: across, then down.
  const wx = areaWeights(sw, dw);
  const wy = areaWeights(sh, dh);
  const mid = new Float32Array(dw * sh * 4);
  for (let y = 0; y < sh; y++)
    for (let x = 0; x < dw; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (const { i, w } of wx[x] ?? []) {
        const s = (y * sw + i) * 4;
        r += (cells[s] ?? 0) * w;
        g += (cells[s + 1] ?? 0) * w;
        b += (cells[s + 2] ?? 0) * w;
        a += (cells[s + 3] ?? 0) * w;
      }
      const o = (y * dw + x) * 4;
      mid[o] = r;
      mid[o + 1] = g;
      mid[o + 2] = b;
      mid[o + 3] = a;
    }
  for (let y = 0; y < dh; y++)
    for (let x = 0; x < dw; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (const { i, w } of wy[y] ?? []) {
        const s = (i * dw + x) * 4;
        r += (mid[s] ?? 0) * w;
        g += (mid[s + 1] ?? 0) * w;
        b += (mid[s + 2] ?? 0) * w;
        a += (mid[s + 3] ?? 0) * w;
      }
      const o = (y * dw + x) * 4;
      out[o] = r;
      out[o + 1] = g;
      out[o + 2] = b;
      out[o + 3] = a;
    }
  return out;
}

/** Writes resampled cells (premultiplied) over a ground colour at (x0, y0) of an image. */
function put(
  img: Rgba,
  px: Float32Array,
  dw: number,
  dh: number,
  x0: number,
  y0: number,
  ground: Rgb,
): void {
  for (let y = 0; y < dh; y++) {
    const yy = y0 + y;
    if (yy < 0 || yy >= img.height) continue;
    for (let x = 0; x < dw; x++) {
      const xx = x0 + x;
      if (xx < 0 || xx >= img.width) continue;
      const s = (y * dw + x) * 4;
      const a = Math.min(1, px[s + 3] ?? 0);
      const o = (yy * img.width + xx) * 4;
      img.data[o] = Math.round((px[s] ?? 0) + ground[0] * (1 - a));
      img.data[o + 1] = Math.round((px[s + 1] ?? 0) + ground[1] * (1 - a));
      img.data[o + 2] = Math.round((px[s + 2] ?? 0) + ground[2] * (1 - a));
      img.data[o + 3] = 255;
    }
  }
}

/** A plain image of one colour. */
export function plainImage(width: number, height: number, c: Rgb): Rgba {
  const data = new Uint8Array(width * height * 4);
  const r = c[0];
  const g = c[1];
  const b = c[2];
  for (let o = 0; o < data.length; o += 4) {
    data[o] = r;
    data[o + 1] = g;
    data[o + 2] = b;
    data[o + 3] = 255;
  }
  return { width, height, data };
}

export interface PxBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/**
 * Draws the squares centred in a box of an image: metal, ground, cleared squares faintly tinted,
 * and (with `showRepairs`) the clean-up's additions and removals in their colours. Returns where
 * they went and how many screen pixels a square got.
 */
export function drawSquares(
  img: Rgba,
  box: PxBox,
  s: Pick<ArtShapes, "columns" | "rows" | "bits"> &
    Partial<Pick<ArtShapes, "forbidden" | "repaired" | "cleanup">>,
  shade: MetalShade,
  showRepairs = false,
): { box: PxBox; squarePx: number } {
  const p = squarePalette(shade);
  const cols = s.columns;
  const rows = s.rows;
  const w = Math.max(1, box.x1 - box.x0);
  const h = Math.max(1, box.y1 - box.y0);
  const sc = cellScale(cols, rows, w, h);
  const rep = new Uint8Array(cols * rows);
  const gone = new Uint8Array(cols * rows);
  if (showRepairs) {
    for (const k of s.repaired ?? []) rep[k] = 1;
    for (const k of s.cleanup?.removed ?? []) gone[k] = 1;
  }
  const x0 = box.x0 + Math.floor((w - sc.width) / 2);
  const y0 = box.y0 + Math.floor((h - sc.height) / 2);
  if (sc.per >= 1 && Number.isInteger(sc.per)) {
    // Enlarged by a whole number: each square fills its block (the same pixels as resampling).
    const per = sc.per;
    const d = img.data;
    const iw = img.width;
    const ih = img.height;
    const bits = s.bits;
    const forb = s.forbidden;
    for (let r = 0; r < rows; r++) {
      const yy0 = Math.max(0, y0 + r * per);
      const yy1 = Math.min(ih, y0 + (r + 1) * per);
      if (yy0 >= yy1) continue;
      const rowOff = r * cols;
      for (let q = 0; q < cols; q++) {
        const xx0 = Math.max(0, x0 + q * per);
        const xx1 = Math.min(iw, x0 + (q + 1) * per);
        if (xx0 >= xx1) continue;
        const idx = rowOff + q;
        const c = bits[idx]
          ? rep[idx]
            ? p.repaired
            : p.metal
          : gone[idx]
            ? p.removed
            : forb?.[idx]
              ? p.cleared
              : p.ground;
        const c0 = c[0];
        const c1 = c[1];
        const c2 = c[2];
        for (let yy = yy0; yy < yy1; yy++) {
          let o = (yy * iw + xx0) * 4;
          const end = (yy * iw + xx1) * 4;
          for (; o < end; o += 4) {
            d[o] = c0;
            d[o + 1] = c1;
            d[o + 2] = c2;
            d[o + 3] = 255;
          }
        }
      }
    }
    return { box: { x0, y0, x1: x0 + sc.width, y1: y0 + sc.height }, squarePx: per };
  }
  const cells = new Float32Array(cols * rows * 4);
  for (let k = 0; k < cols * rows; k++) {
    const c = s.bits[k]
      ? rep[k]
        ? p.repaired
        : p.metal
      : gone[k]
        ? p.removed
        : s.forbidden?.[k]
          ? p.cleared
          : p.ground;
    cells[k * 4] = c[0];
    cells[k * 4 + 1] = c[1];
    cells[k * 4 + 2] = c[2];
    cells[k * 4 + 3] = 1;
  }
  const out = resample(cells, cols, rows, sc.width, sc.height);
  put(img, out, sc.width, sc.height, x0, y0, p.ground);
  return { box: { x0, y0, x1: x0 + sc.width, y1: y0 + sc.height }, squarePx: sc.per };
}

/**
 * Draws the original picture centred in a box: enlarged by a whole number, or reduced by averaging
 * every pixel it covers; transparency shows the ground.
 */
export function drawPicture(img: Rgba, box: PxBox, raster: Raster, ground: Rgb): PxBox {
  const w = Math.max(1, box.x1 - box.x0);
  const h = Math.max(1, box.y1 - box.y0);
  const sw = raster.width;
  const sh = raster.height;
  const sc = cellScale(sw, sh, w, h);
  const dw = sc.width;
  const dh = sc.height;
  const x0 = box.x0 + Math.floor((w - dw) / 2);
  const y0 = box.y0 + Math.floor((h - dh) / 2);
  const rgba = raster.rgba;
  if (dw >= sw && dh >= sh && dw % sw === 0 && dh % sh === 0) {
    const px = dw / sw;
    const py = dh / sh;
    const d = img.data;
    const iw = img.width;
    const ih = img.height;
    const gr = ground[0];
    const gg = ground[1];
    const gb = ground[2];
    for (let y = 0; y < dh; y++) {
      const yy = y0 + y;
      if (yy < 0 || yy >= ih) continue;
      const syRow = Math.floor(y / py) * sw;
      const dstRow = yy * iw;
      for (let x = 0; x < dw; x++) {
        const xx = x0 + x;
        if (xx < 0 || xx >= iw) continue;
        const s = (syRow + Math.floor(x / px)) * 4;
        const a = (rgba[s + 3] ?? 0) / 255;
        const inv = 1 - a;
        const o = (dstRow + xx) * 4;
        d[o] = Math.round((rgba[s] ?? 0) * a + gr * inv);
        d[o + 1] = Math.round((rgba[s + 1] ?? 0) * a + gg * inv);
        d[o + 2] = Math.round((rgba[s + 2] ?? 0) * a + gb * inv);
        d[o + 3] = 255;
      }
    }
    return { x0, y0, x1: x0 + dw, y1: y0 + dh };
  }
  // Separable box filter directly from raster.rgba, avoiding a full-resolution Float32Array copy.
  const wx = areaWeights(sw, dw);
  const wy = areaWeights(sh, dh);
  const mid = new Float32Array(dw * sh * 4);
  for (let y = 0; y < sh; y++) {
    const srcRow = y * sw;
    const midRow = y * dw;
    for (let x = 0; x < dw; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      const list = wx[x] ?? [];
      for (let t = 0; t < list.length; t++) {
        const item = list[t] as { i: number; w: number };
        const s = (srcRow + item.i) * 4;
        const al = (rgba[s + 3] ?? 0) / 255;
        const aw = al * item.w;
        r += (rgba[s] ?? 0) * aw;
        g += (rgba[s + 1] ?? 0) * aw;
        b += (rgba[s + 2] ?? 0) * aw;
        a += aw;
      }
      const o = (midRow + x) * 4;
      mid[o] = r;
      mid[o + 1] = g;
      mid[o + 2] = b;
      mid[o + 3] = a;
    }
  }
  const d = img.data;
  const iw = img.width;
  const ih = img.height;
  const gr = ground[0];
  const gg = ground[1];
  const gb = ground[2];
  for (let y = 0; y < dh; y++) {
    const yy = y0 + y;
    if (yy < 0 || yy >= ih) continue;
    const list = wy[y] ?? [];
    const dstRow = yy * iw;
    for (let x = 0; x < dw; x++) {
      const xx = x0 + x;
      if (xx < 0 || xx >= iw) continue;
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let t = 0; t < list.length; t++) {
        const item = list[t] as { i: number; w: number };
        const s = (item.i * dw + x) * 4;
        const wt = item.w;
        r += (mid[s] ?? 0) * wt;
        g += (mid[s + 1] ?? 0) * wt;
        b += (mid[s + 2] ?? 0) * wt;
        a += (mid[s + 3] ?? 0) * wt;
      }
      const alpha = Math.min(1, a);
      const inv = 1 - alpha;
      const o = (dstRow + xx) * 4;
      d[o] = Math.round(r + gr * inv);
      d[o + 1] = Math.round(g + gg * inv);
      d[o + 2] = Math.round(b + gb * inv);
      d[o + 3] = 255;
    }
  }
  return { x0, y0, x1: x0 + dw, y1: y0 + dh };
}

/** A frame of `t` pixels just inside a box. */
export function drawFrame(img: Rgba, b: PxBox, c: Rgb, t: number): void {
  const d = img.data;
  const iw = img.width;
  const ih = img.height;
  const yStart = Math.max(0, b.y0);
  const yEnd = Math.min(ih, b.y1);
  const xStart = Math.max(0, b.x0);
  const xEnd = Math.min(iw, b.x1);
  const r = c[0];
  const g = c[1];
  const bl = c[2];
  for (let y = yStart; y < yEnd; y++) {
    const rowEdge = y < b.y0 + t || y >= b.y1 - t;
    const row = y * iw;
    for (let x = xStart; x < xEnd; x++) {
      if (!rowEdge && x >= b.x0 + t && x < b.x1 - t) continue;
      const o = (row + x) * 4;
      d[o] = r;
      d[o + 1] = g;
      d[o + 2] = bl;
      d[o + 3] = 255;
    }
  }
}

/** The frame colour of the chosen style preview: clear on a light and on a dark ground. */
export const SELECTED_FRAME: Rgb = [235, 140, 20];

/**
 * The style previews: each preview's squares in its tile (pixel boxes, laid out by the panel so its
 * name can sit under it), the chosen one framed. The tiles' ground fills the image.
 */
export function drawStyleTiles(
  size: { width: number; height: number },
  tiles: readonly {
    box: PxBox;
    shapes: Pick<ArtShapes, "columns" | "rows" | "bits" | "forbidden">;
  }[],
  selected: number,
  shade: MetalShade,
  backdrop: Rgb,
): { image: Rgba; squarePx: number[] } {
  const p = squarePalette(shade);
  const img = plainImage(size.width, size.height, backdrop);
  const px: number[] = [];
  tiles.forEach((t, i) => {
    const b = t.box;
    const frame = Math.max(2, Math.round(Math.min(b.x1 - b.x0, b.y1 - b.y0) / 160));
    const inset = 2 * frame + 2;
    const inner = { x0: b.x0 + inset, y0: b.y0 + inset, x1: b.x1 - inset, y1: b.y1 - inset };
    const sc = cellScale(t.shapes.columns, t.shapes.rows, inner.x1 - inner.x0, inner.y1 - inner.y0);
    // The tile's ground hugs the drawn squares, so the chosen frame sits around the art itself.
    const gx0 = inner.x0 + Math.floor((inner.x1 - inner.x0 - sc.width) / 2) - inset;
    const gy0 = inner.y0 + Math.floor((inner.y1 - inner.y0 - sc.height) / 2) - inset;
    const ground = {
      x0: gx0,
      y0: gy0,
      x1: gx0 + sc.width + 2 * inset,
      y1: gy0 + sc.height + 2 * inset,
    };
    const gr = p.ground[0];
    const gg = p.ground[1];
    const gb = p.ground[2];
    const gxStart = Math.max(0, ground.x0);
    const gxEnd = Math.min(size.width, ground.x1);
    for (let y = Math.max(0, ground.y0); y < Math.min(size.height, ground.y1); y++) {
      let o = (y * size.width + gxStart) * 4;
      const end = (y * size.width + gxEnd) * 4;
      for (; o < end; o += 4) {
        img.data[o] = gr;
        img.data[o + 1] = gg;
        img.data[o + 2] = gb;
        img.data[o + 3] = 255;
      }
    }
    const r = drawSquares(img, inner, t.shapes, shade);
    px.push(r.squarePx);
    if (i === selected) drawFrame(img, ground, SELECTED_FRAME, frame);
  });
  return { image: img, squarePx: px };
}
