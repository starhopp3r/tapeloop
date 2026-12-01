/**
 * The comparison sheet (ADR 0013, Amendments, 2026-12-01): the picture in all four styles at the
 * current size, saved as a page with one picture per style, from the same previews the panel's Style
 * step shows (`stylePreviews`), so a style chosen in the panel gives exactly the squares the sheet
 * shows for it. Written into `.tapeloop/art/` (git-ignored); nothing in the project changes.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ArtShapes, Raster } from "./convert.js";
import { drawPicture, drawSquares, type MetalShade, plainImage, squarePalette } from "./draw.js";
import type { PictureKind } from "./picture.js";
import { encodePng } from "./png.js";
import type { ArtModel } from "./session.js";
import { type StylePreview, stylePreviews } from "./styles.js";

/** The longest side of each picture on the sheet, in pixels. */
export const SHEET_SIDE = 1200;

/** One style's picture on the sheet: its squares, whole pixels a square or averaged. */
export function sheetStyleImage(
  s: Pick<ArtShapes, "columns" | "rows" | "bits"> & Partial<Pick<ArtShapes, "forbidden">>,
  shade: MetalShade,
): Buffer {
  const img = plainImage(SHEET_SIDE, SHEET_SIDE, squarePalette(shade).ground);
  const r = drawSquares(img, { x0: 0, y0: 0, x1: SHEET_SIDE, y1: SHEET_SIDE }, s, shade);
  return encodePng(crop(img, r.box), { channels: "rgb", filter: 1, level: 9 });
}

/** The original picture on the sheet. */
export function sheetPictureImage(raster: Raster, shade: MetalShade): Buffer {
  const ground = squarePalette(shade).ground;
  const img = plainImage(SHEET_SIDE, SHEET_SIDE, ground);
  const b = drawPicture(img, { x0: 0, y0: 0, x1: SHEET_SIDE, y1: SHEET_SIDE }, raster, ground);
  return encodePng(crop(img, b), { channels: "rgb", filter: 1, level: 9 });
}

function crop(
  img: { width: number; height: number; data: Uint8Array },
  b: { x0: number; y0: number; x1: number; y1: number },
) {
  const w = b.x1 - b.x0;
  const h = b.y1 - b.y0;
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++)
    data.set(
      img.data.subarray(((b.y0 + y) * img.width + b.x0) * 4, ((b.y0 + y) * img.width + b.x1) * 4),
      y * w * 4,
    );
  return { width: w, height: h, data };
}

const esc = (t: string) =>
  t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const pct = (v: number) => `${Math.round(v * 100)}%`;

export interface SheetWritten {
  /** The page, an absolute path. */
  page: string;
  dir: string;
  previews: StylePreview[];
}

/**
 * Writes the comparison sheet for the art as it stands into `dir`/styles-<cols>x<rows>/: the
 * picture, each style's squares and a page that names them, with each style's quality and figures.
 */
export function writeComparisonSheet(
  dir: string,
  m: ArtModel,
  kind: PictureKind,
  shade: MetalShade,
  o: { pictureName: string; pdkName: string },
): SheetWritten {
  const previews = stylePreviews(m, kind);
  const first = previews[0] as StylePreview;
  const out = join(dir, `styles-${first.shapes.columns}x${first.shapes.rows}`);
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, "picture.png"), sheetPictureImage(m.raster, shade));
  for (const p of previews)
    writeFileSync(join(out, `${p.style}.png`), sheetStyleImage(p.shapes, shade));
  const sq = m.conversion.square;
  const head = `${first.shapes.columns} × ${first.shapes.rows} squares of ${sq} µm on ${o.pdkName}`;
  const cell = (p: StylePreview) => `<figure${p.current ? ' class="current"' : ""}>
  <img src="${p.style}.png" alt="${esc(p.name)}">
  <figcaption><b>${esc(p.name)}</b> · ${esc(p.quality.word)}${p.suggested ? " · suggested" : ""}${p.current ? " · chosen" : ""}${p.unavailable ? ` · ${esc(p.unavailable)}` : ""}<br>
  <small>${p.shapes.metal} metal squares · ${pct(p.survival.kept)} of the dark parts kept · ${p.survival.strokes ? `${p.survival.strokes - p.survival.lost} of ${p.survival.strokes} strokes kept` : "no separate strokes"} · power lines clear ${pct(p.survival.power)}${p.shapes.cleanup ? ` · clean-up +${p.shapes.cleanup.added.length} −${p.shapes.cleanup.removed.length}` : ""}${p.legal ? "" : " · does not pass the instant check here"}</small>
  <br><small>Cut-off ${p.conversion.threshold}${p.conversion.keepLines ? " · keep lines" : ""}${p.conversion.invert ? " · light parts are metal" : ""}${p.quality.reason ? ` · ${esc(p.quality.reason)}` : ""}</small></figcaption>
</figure>`;
  const page = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Chip art styles</title>
<style>
body{font:15px/1.45 system-ui,sans-serif;margin:24px;background:#fff;color:#222}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:18px}
figure{margin:0}figure img{width:100%;image-rendering:auto;border:1px solid #ddd;background:#fafafa}
figure.current img{outline:3px solid #eb8c14}figcaption{margin-top:6px}small{color:#555}
</style></head><body>
<h1>Chip art styles</h1>
<p>${esc(o.pictureName)} in all four styles at the current size: ${esc(head)}. Metal is drawn ${shade === "dark" ? "dark on light" : "bright on dark"}; each picture gives a square a whole number of pixels, or averages squares when it is smaller. Made by TapeLoop's /chip-art from the same previews as its Style step; choosing a style there gives exactly these squares.</p>
<div class="grid">
<figure><img src="picture.png" alt="The picture"><figcaption><b>The picture</b></figcaption></figure>
${previews.map(cell).join("\n")}
</div></body></html>
`;
  const pagePath = join(out, "index.html");
  writeFileSync(pagePath, page);
  return { page: pagePath, dir: out, previews };
}
