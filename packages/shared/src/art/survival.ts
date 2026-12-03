/**
 * What of the picture survived the conversion (ADR 0013, Amendments, 2026-11-30), for the line the
 * panel shows in the conversion and place steps:
 *
 * - kept: the share of the picture's dark pixels that land on a metal square;
 * - strokes: the picture's dark areas (8-connected, at least a quarter of a square), and how many
 *   have no metal square at all (lost), of those how many only because a power line's corridor
 *   cleared them;
 * - thinnest: the narrowest stroke that survives at this size, in picture pixels and on the chip;
 * - power: the share of the picture's metal the power lines' corridors cleared.
 *
 * It is measured on the picture reduced to at most ANALYSIS_SIDE pixels a side (a block's dark
 * share, so thin strokes stay connected), mapped to squares as the conversion samples them.
 */
import {
  type ArtShapes,
  type Conversion,
  gridSize,
  lineWeight,
  metricOf,
  nativeSize,
  type Placement,
  type Raster,
  sinCosDeg,
  styleOf,
} from "./convert.js";

export const ANALYSIS_SIDE = 1024;
/** Below this share kept, or with any stroke lost, the picture counts as badly damaged. */
export const DAMAGED_KEPT = 0.75;

export interface Survival {
  kept: number;
  strokes: number;
  lost: number;
  lostToPower: number;
  /** Strokes narrower than this many picture pixels are lost at this size. */
  thinnestPx: number;
  thinnestUm: number;
  /** Share of the picture's metal the keep-outs (power lines' corridors) cleared. */
  power: number;
  damaged: boolean;
}

interface Analysis {
  width: number;
  height: number;
  /** Source pixels per analysis pixel. */
  factor: number;
  /** Dark share of each analysis pixel. */
  dark: Float32Array;
  /** Stroke label per analysis pixel, -1 when not dark. */
  label: Int32Array;
  sizes: number[];
}

const cache = new WeakMap<Raster, Map<string, Analysis>>();
const ANALYSIS_KEPT = 8;

function analysis(raster: Raster, conv: Conversion): Analysis {
  const style = styleOf(conv);
  // Shaded pictures are judged by their clearly dark parts: mid-tones become dot patterns by design.
  const cut = style === "shaded" ? Math.min(conv.threshold, 64) : conv.threshold;
  const key = `${style}:${cut}:${conv.invert}`;
  let per = cache.get(raster);
  if (!per) {
    per = new Map();
    cache.set(raster, per);
  }
  const hit = per.get(key);
  if (hit) {
    per.delete(key);
    per.set(key, hit);
    return hit;
  }
  const metric = metricOf(raster, style === "shaded" ? "brightness" : style);
  const { width: W, height: H, rgba } = raster;
  const factor = Math.max(1, Math.ceil(Math.max(W, H) / ANALYSIS_SIDE));
  const w = Math.ceil(W / factor);
  const h = Math.ceil(H / factor);
  const dark = new Float32Array(w * h);
  const invF2 = 1 / (factor * factor);
  const isOutline = style === "outline";
  const invert = conv.invert;
  for (let y = 0; y < H; y++) {
    const ay = Math.floor(y / factor) * w;
    const rowK = y * W;
    for (let x = 0; x < W; x++) {
      const k = rowK + x;
      const m = metric[k] ?? 255;
      const opaque = (rgba[k * 4 + 3] ?? 0) >= 128 || (isOutline && m === 0);
      if (opaque && m < cut !== invert) {
        const a = ay + Math.floor(x / factor);
        dark[a] = (dark[a] ?? 0) + invF2;
      }
    }
  }
  const label = new Int32Array(w * h).fill(-1);
  const sizes: number[] = [];
  const stack = new Int32Array(w * h);
  for (let k = 0; k < w * h; k++) {
    if (!(dark[k] ?? 0) || (label[k] ?? 0) >= 0) continue;
    const id = sizes.length;
    label[k] = id;
    let sp = 0;
    stack[sp++] = k;
    let n = 0;
    while (sp > 0) {
      const j = stack[--sp] as number;
      n += dark[j] ?? 0;
      const y = (j / w) | 0;
      const x = j - y * w;
      const y0 = y > 0 ? y - 1 : 0;
      const y1 = y + 1 < h ? y + 1 : h - 1;
      const x0 = x > 0 ? x - 1 : 0;
      const x1 = x + 1 < w ? x + 1 : w - 1;
      for (let yy = y0; yy <= y1; yy++) {
        const row = yy * w;
        for (let xx = x0; xx <= x1; xx++) {
          const kk = row + xx;
          if ((dark[kk] ?? 0) > 0 && (label[kk] ?? 0) < 0) {
            label[kk] = id;
            stack[sp++] = kk;
          }
        }
      }
    }
    sizes.push(n);
  }
  const a = { width: w, height: h, factor, dark, label, sizes };
  per.set(key, a);
  while (per.size > ANALYSIS_KEPT) per.delete(per.keys().next().value as string);
  return a;
}

/**
 * The square a picture point (in source pixels) lands on, as the conversion samples it, or -1
 * outside the grid. Pixel art: the first square of the picture pixel's block.
 */
export function squareOfPoint(
  raster: Pick<Raster, "width" | "height">,
  conv: Pick<Conversion, "pixel">,
  place: Pick<Placement, "columns" | "angle" | "mirror">,
  shapes: Pick<ArtShapes, "columns" | "rows">,
  sx: number,
  sy: number,
): number {
  const cols = shapes.columns;
  const rows = shapes.rows;
  if (conv.pixel) {
    const block = Math.max(1, Math.floor(conv.pixel.block));
    const nat = nativeSize(raster, conv);
    let nx = Math.floor(sx / block);
    const ny = Math.floor(sy / block);
    if (nx < 0 || ny < 0 || nx >= nat.width || ny >= nat.height) return -1;
    if (place.mirror) nx = nat.width - 1 - nx;
    const quarter = ((Math.round(place.angle / 90) % 4) + 4) % 4;
    let tx: number;
    let ty: number;
    if (quarter === 0) [tx, ty] = [nx, ny];
    else if (quarter === 1) [tx, ty] = [nat.height - 1 - ny, nx];
    else if (quarter === 2) [tx, ty] = [nat.width - 1 - nx, nat.height - 1 - ny];
    else [tx, ty] = [ny, nat.width - 1 - nx];
    const turnedW = quarter % 2 ? nat.height : nat.width;
    const m = Math.max(1, Math.floor(cols / turnedW));
    const q = tx * m;
    const r = ty * m;
    return q < cols && r < rows ? r * cols + q : -1;
  }
  const { width: W, height: H } = raster;
  const [s, c] = sinCosDeg(place.angle);
  const w = Math.abs(W * c) + Math.abs(H * s);
  const h = Math.abs(W * s) + Math.abs(H * c);
  const px = place.mirror ? W - sx : sx;
  const X = (px - W / 2) * c - (sy - H / 2) * s;
  const Y = (px - W / 2) * s + (sy - H / 2) * c;
  const q = Math.floor(((X + w / 2) / w) * cols);
  const r = Math.floor(((Y + h / 2) / h) * rows);
  if (q < 0 || r < 0 || q >= cols || r >= rows) return -1;
  return r * cols + q;
}

/** What survived of the picture in these squares. */
export function survival(
  raster: Raster,
  conv: Conversion,
  place: Placement,
  shapes: Pick<
    ArtShapes,
    "columns" | "rows" | "bits" | "forbidden" | "squareNm" | "cleared" | "wanted"
  >,
): Survival {
  const a = analysis(raster, conv);
  const cols = shapes.columns;
  const nat = nativeSize(raster, conv);
  const { columns: gc } = gridSize(raster, place.columns, place.angle, conv);
  const [s, c] = sinCosDeg(place.angle);
  const turnedW = Math.abs(nat.width * c) + Math.abs(nat.height * s);
  // Source pixels per square across.
  const pxPerSquare = conv.pixel
    ? Math.max(1, Math.floor(conv.pixel.block)) /
      Math.max(1, Math.floor(cols / Math.max(1, turnedW)))
    : (turnedW * (raster.width / nat.width)) / Math.max(1, gc);
  const minStroke = Math.max(
    1 / (a.factor * a.factor),
    (pxPerSquare * pxPerSquare) / 4 / (a.factor * a.factor),
  );
  let ink = 0;
  let hit = 0;
  const strokeHit = new Uint8Array(a.sizes.length);
  const strokeFree = new Uint8Array(a.sizes.length);
  const rows = shapes.rows;
  const { bits, forbidden } = shapes;
  const aW = a.width;
  const aH = a.height;
  const aF = a.factor;
  const aDark = a.dark;
  const aLabel = a.label;
  if (conv.pixel) {
    const block = Math.max(1, Math.floor(conv.pixel.block));
    const quarter = ((Math.round(place.angle / 90) % 4) + 4) % 4;
    const pTurnedW = quarter % 2 ? nat.height : nat.width;
    const m = Math.max(1, Math.floor(cols / pTurnedW));
    const mirror = Boolean(place.mirror);
    for (let y = 0; y < aH; y++) {
      const ny = Math.floor(((y + 0.5) * aF) / block);
      const row = y * aW;
      for (let x = 0; x < aW; x++) {
        const k = row + x;
        const d = aDark[k] ?? 0;
        if (d <= 0) continue;
        ink += d;
        let nx = Math.floor(((x + 0.5) * aF) / block);
        if (nx < 0 || ny < 0 || nx >= nat.width || ny >= nat.height) continue;
        if (mirror) nx = nat.width - 1 - nx;
        let tx: number;
        let ty: number;
        if (quarter === 0) {
          tx = nx;
          ty = ny;
        } else if (quarter === 1) {
          tx = nat.height - 1 - ny;
          ty = nx;
        } else if (quarter === 2) {
          tx = nat.width - 1 - nx;
          ty = nat.height - 1 - ny;
        } else {
          tx = ny;
          ty = nat.width - 1 - nx;
        }
        const q = tx * m;
        const r = ty * m;
        if (q >= cols || r >= rows) continue;
        const sq = r * cols + q;
        const lab = aLabel[k] ?? -1;
        if (bits[sq]) {
          hit += d;
          if (lab >= 0) strokeHit[lab] = 1;
        }
        if (!forbidden[sq] && lab >= 0) strokeFree[lab] = 1;
      }
    }
  } else {
    const { width: W, height: H } = raster;
    const halfW = W / 2;
    const halfH = H / 2;
    const w = Math.abs(W * c) + Math.abs(H * s);
    const h = Math.abs(W * s) + Math.abs(H * c);
    const halfw = w / 2;
    const halfh = h / 2;
    const mirror = Boolean(place.mirror);
    for (let y = 0; y < aH; y++) {
      const sy = (y + 0.5) * aF;
      const dy = sy - halfH;
      const dyS = dy * s;
      const dyC = dy * c;
      const row = y * aW;
      for (let x = 0; x < aW; x++) {
        const k = row + x;
        const d = aDark[k] ?? 0;
        if (d <= 0) continue;
        ink += d;
        const sx = (x + 0.5) * aF;
        const px = mirror ? W - sx : sx;
        const dx = px - halfW;
        const X = dx * c - dyS;
        const Y = dx * s + dyC;
        const q = Math.floor(((X + halfw) / w) * cols);
        const r = Math.floor(((Y + halfh) / h) * rows);
        if (q < 0 || r < 0 || q >= cols || r >= rows) continue;
        const sq = r * cols + q;
        const lab = aLabel[k] ?? -1;
        if (bits[sq]) {
          hit += d;
          if (lab >= 0) strokeHit[lab] = 1;
        }
        if (!forbidden[sq] && lab >= 0) strokeFree[lab] = 1;
      }
    }
  }
  let strokes = 0;
  let lost = 0;
  let lostToPower = 0;
  a.sizes.forEach((n, i) => {
    if (n < minStroke) return;
    strokes++;
    if (!strokeHit[i]) {
      lost++;
      if (!strokeFree[i]) lostToPower++;
    }
  });
  const share = conv.pixel
    ? 0
    : styleOf(conv) !== "shaded" && conv.keepLines
      ? lineWeight(conv.weight).share
      : 0.5;
  const thinnestPx = conv.pixel ? Math.max(1, Math.floor(conv.pixel.block)) : share * pxPerSquare;
  const kept = ink > 0 ? hit / ink : 1;
  const power = shapes.wanted > 0 ? shapes.cleared / shapes.wanted : 0;
  return {
    kept,
    strokes,
    lost,
    lostToPower,
    thinnestPx,
    thinnestUm: ((thinnestPx / pxPerSquare) * shapes.squareNm) / 1000,
    power,
    damaged: kept < DAMAGED_KEPT || lost > 0,
  };
}
