/**
 * /chip-art's work off the panel's thread (ADR 0013, Amendments, 2026-12-02): one request names the
 * art's settings and the pictures a step shows; `runArtJob` makes the squares, checks them and draws
 * and encodes the pictures. It is pure (the same request gives the same bytes), so the worker thread
 * (`worker.ts`) and the in-thread fallback give identical results.
 *
 * Two answers per request, so the picture is never held up by the figures: the first has the squares,
 * the instant check and the pictures; the second what survived, the quality and, on request, the best
 * spot clear of the power lines.
 */
import { readFileSync } from "node:fs";
import { type ArtStatus, checkArt } from "./check.js";
import type { Overlay, Region } from "./compose.js";
import type { ArtShapes, Conversion, Placement, Raster } from "./convert.js";
import {
  cellScale,
  drawPicture,
  drawSquares,
  type MetalShade,
  plainImage,
  squarePalette,
} from "./draw.js";
import { artLayer, compositeLayers, type LayerView, layerBackground } from "./layers.js";
import type { PictureKind } from "./picture.js";
import { decodePng, encodePng, type Rgba } from "./png.js";
import type { ArtPdk } from "./rules.js";
import { type ArtModel, leastCleared, shapesOf } from "./session.js";
import type { FitMode } from "./settings.js";
import type { FreeSpace } from "./space.js";
import { type ArtQuality, artQuality, type StylePreview, stylePreviews } from "./styles.js";
import { type Survival, survival } from "./survival.js";

/** The art's settings without the picture itself (the worker keeps pictures by their hash). */
export interface JobModel {
  sha: string;
  conversion: Conversion;
  placement: Placement & { fit: FitMode };
  pdk: ArtPdk;
  space?: FreeSpace;
  outline?: ArtModel["outline"];
  gridNm: number;
}

/** A picture a step shows, at its exact pixel size. */
export type JobPicture =
  /** The picture alone, centred on the ground (Picture). */
  | { id: string; kind: "original"; width: number; height: number; shade: MetalShade }
  /**
   * Adjust: the squares at the top of the right block, centred across; with `left`, the picture at
   * the same drawn size at the top of the left block.
   */
  | {
      id: string;
      kind: "adjust";
      right: { width: number; height: number };
      left?: { width: number; height: number };
      margin: number;
      shade: MetalShade;
      repairs: boolean;
    }
  /** The four style previews, each its own picture of a tile's size. */
  | { id: string; kind: "previews"; width: number; height: number; shade: MetalShade }
  /** Place and Apply: the background (layout, corridors, free space). */
  | {
      id: string;
      kind: "background";
      layout?: string;
      region: Region;
      overlay: Omit<Overlay, "rects" | "repaired" | "removed">;
      view: LayerView;
      shade: MetalShade;
    }
  /** Place and Apply: the art layer, with where it sits in the region. */
  | { id: string; kind: "layer"; region: Region; view: LayerView; shade: MetalShade }
  /** Place and Apply in a terminal that cannot place one picture over another: both in one. */
  | {
      id: string;
      kind: "composite";
      layout?: string;
      region: Region;
      overlay: Omit<Overlay, "rects" | "repaired" | "removed">;
      view: LayerView;
      shade: MetalShade;
    };

export interface ArtJob {
  /** Increases with every request; answers carry it. */
  seq: number;
  model: JobModel;
  /** Needed for the previews (the suggested style). */
  kind?: PictureKind;
  pictures: JobPicture[];
  /** Work out the best spot clear of the power lines (Place). */
  best?: boolean;
  /** Skip the squares (a picture that needs none: the original, the background). */
  noShapes?: boolean;
}

export interface JobImage {
  png: Uint8Array;
  width: number;
  height: number;
  /** Where it sits: a layer's top-left pixel in the region; the drawn box in a block. */
  x?: number;
  y?: number;
  /** Screen pixels a square gets in it. */
  squarePx?: number;
  /** The drawn picture's size (Adjust: the squares'). */
  drawn?: { width: number; height: number };
}

export interface PreviewResult {
  style: StylePreview["style"];
  name: string;
  conversion: Conversion;
  quality: ArtQuality;
  legal: boolean;
  suggested: boolean;
  current: boolean;
  unavailable?: string;
  image: JobImage;
}

/** The first answer: the squares, the instant check, the pictures. */
export interface JobShapes {
  seq: number;
  phase: "shapes";
  shapes?: ArtShapes;
  status?: ArtStatus;
  images: Record<string, JobImage>;
  previews?: PreviewResult[];
  ms: number;
}

/** The second answer: the figures. */
export interface JobFigures {
  seq: number;
  phase: "figures";
  survival?: Survival;
  quality?: ArtQuality;
  best?: { now: number; best: number; placement: Placement & { fit: FitMode } };
  ms: number;
}

/** How a picture is encoded: quick, since each is sent once. */
const PNG_FAST = { channels: "rgb" as const, filter: 1 as const, level: 1 };

/**
 * The model without keep-outs: the conversion alone, as Style and Adjust show it (no power-line or
 * layout bars through the picture; Place and Apply show the art as it sits on the chip).
 */
function alone(m: ArtModel): ArtModel {
  return m.space ? { ...m, space: { ...m.space, keepouts: [] } } : m;
}

function modelOf(m: JobModel, raster: Raster): ArtModel {
  return {
    raster,
    conversion: m.conversion,
    placement: m.placement,
    pdk: m.pdk,
    gridNm: m.gridNm,
    ...(m.space ? { space: m.space } : {}),
    ...(m.outline ? { outline: m.outline } : {}),
  };
}

const layoutCache: { file?: string; img?: Rgba } = {};
function layoutOf(file: string | undefined): Rgba | undefined {
  if (!file) return undefined;
  if (layoutCache.file !== file) {
    layoutCache.img = decodePng(readFileSync(file));
    layoutCache.file = file;
  }
  return layoutCache.img;
}

function image(img: Rgba, extra: Partial<JobImage> = {}, rgba = false): JobImage {
  return {
    png: new Uint8Array(encodePng(img, rgba ? { ...PNG_FAST, channels: "rgba" } : PNG_FAST)),
    width: img.width,
    height: img.height,
    ...extra,
  };
}

/** The first answer for a request. */
export function runArtShapes(job: ArtJob, raster: Raster): JobShapes {
  const t = performance.now();
  const m = modelOf(job.model, raster);
  const shapes = job.noShapes ? undefined : shapesOf(m);
  const status = shapes ? checkArt(shapes, m.pdk, m.space, m.gridNm) : undefined;
  const images: Record<string, JobImage> = {};
  let previews: PreviewResult[] | undefined;
  const overlayArt = (): Pick<Overlay, "rects" | "repaired" | "removed"> => ({
    rects: shapes?.rects ?? [],
    ...(shapes && m.conversion.pixel
      ? {
          repaired: boxesOf(shapes, shapes.repaired),
          ...(shapes.cleanup ? { removed: boxesOf(shapes, shapes.cleanup.removed) } : {}),
        }
      : {}),
  });
  for (const p of job.pictures) {
    if (p.kind === "original") {
      const g = squarePalette(p.shade).ground;
      const img = plainImage(p.width, p.height, g);
      const m8 = Math.round(Math.min(p.width, p.height) * 0.03);
      const b = drawPicture(
        img,
        { x0: m8, y0: m8, x1: p.width - m8, y1: p.height - m8 },
        raster,
        g,
      );
      images[p.id] = image(img, { drawn: { width: b.x1 - b.x0, height: b.y1 - b.y0 } });
    } else if (p.kind === "adjust" && shapes) {
      const g = squarePalette(p.shade).ground;
      const drawn = m.space?.keepouts.length ? shapesOf(alone(m)) : shapes;
      const R = p.right;
      const right = plainImage(R.width, R.height, g);
      const inner = { x0: p.margin, y0: p.margin, x1: R.width - p.margin, y1: R.height - p.margin };
      const sc = cellScale(drawn.columns, drawn.rows, inner.x1 - inner.x0, inner.y1 - inner.y0);
      // Top-aligned: the squares from the top margin down, centred across.
      const box = { x0: inner.x0, y0: inner.y0, x1: inner.x1, y1: inner.y0 + sc.height };
      const r = drawSquares(right, box, drawn, p.shade, p.repairs);
      images[`${p.id}:right`] = image(right, {
        squarePx: r.squarePx,
        drawn: { width: sc.width, height: sc.height },
      });
      if (p.left) {
        const L = p.left;
        const left = plainImage(L.width, L.height, g);
        const x0 = Math.max(0, Math.floor((L.width - sc.width) / 2));
        drawPicture(
          left,
          { x0, y0: p.margin, x1: Math.min(L.width, x0 + sc.width), y1: p.margin + sc.height },
          raster,
          g,
        );
        images[`${p.id}:left`] = image(left);
      }
    } else if (p.kind === "previews" && job.kind) {
      // The conversion alone: no power lines through the previews, and their quality is the
      // conversion's, not the placement's.
      const ps = stylePreviews(alone(m), job.kind);
      previews = ps.map((v) => {
        const g = squarePalette(p.shade).ground;
        const img = plainImage(p.width, p.height, g);
        const r = drawSquares(img, { x0: 0, y0: 0, x1: p.width, y1: p.height }, v.shapes, p.shade);
        return {
          style: v.style,
          name: v.name,
          conversion: v.conversion,
          quality: v.quality,
          legal: v.legal,
          suggested: v.suggested,
          current: v.current,
          ...(v.unavailable ? { unavailable: v.unavailable } : {}),
          image: image(img, { squarePx: r.squarePx }),
        };
      });
    } else if (p.kind === "background") {
      const bg = layerBackground(layoutOf(p.layout), p.region, p.overlay, p.view, p.shade);
      images[p.id] = image(bg);
    } else if (p.kind === "layer" && shapes) {
      const l = artLayer(p.region, overlayArt(), p.view, p.shade, shapes.box);
      if (l) images[p.id] = image(l.image, { x: l.x, y: l.y }, true);
    } else if (p.kind === "composite") {
      const bg = layerBackground(layoutOf(p.layout), p.region, p.overlay, p.view, p.shade);
      const l = shapes ? artLayer(p.region, overlayArt(), p.view, p.shade, shapes.box) : undefined;
      images[p.id] = image(compositeLayers(bg, l));
    }
  }
  return {
    seq: job.seq,
    phase: "shapes",
    ...(shapes ? { shapes } : {}),
    ...(status ? { status } : {}),
    images,
    ...(previews ? { previews } : {}),
    ms: performance.now() - t,
  };
}

/** The second answer: what survived, the quality and the best spot. */
export function runArtFigures(
  job: ArtJob,
  raster: Raster,
  shapes: ArtShapes | undefined,
): JobFigures {
  const t = performance.now();
  if (!shapes) return { seq: job.seq, phase: "figures", ms: 0 };
  const m = modelOf(job.model, raster);
  const sv = survival(raster, m.conversion, m.placement, shapes);
  const quality = artQuality(sv, shapes, m.conversion);
  const best = job.best && m.space ? leastCleared(m) : undefined;
  return {
    seq: job.seq,
    phase: "figures",
    survival: sv,
    quality,
    ...(best ? { best } : {}),
    ms: performance.now() - t,
  };
}

function boxesOf(
  s: Pick<ArtShapes, "columns" | "rows" | "box" | "squareNm">,
  list: readonly number[],
): { x0: number; y0: number; x1: number; y1: number }[] {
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
