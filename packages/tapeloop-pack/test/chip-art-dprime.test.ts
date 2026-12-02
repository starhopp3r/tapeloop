// The art stays the clearest thing on screen (ADR 0013, Amendments, 2026-11-30 and 2026-12-02):
// d′ ≥ ART_DPRIME_TARGET in the default view (the art dark on a light ground, the layout faint
// behind it) and in the bright-on-dark view, on every PDK, at four sizes from the largest gap to the
// whole free space, for a dithered picture, line art with keep lines and a picture by brightness, in
// a large and a small drawing area, over a dense layout. The art is the terminal's composite of the
// two layers the panel sends (layers.ts), its edges blended by coverage: no banding. TAPELOOP_DPRIME_OUT=<file> writes every figure (for the report);
// TAPELOOP_DPRIME_PICTURE=<png> adds a picture of your own (never committed).
import { readFileSync, writeFileSync } from "node:fs";
import {
  ART_DPRIME_TARGET,
  type ArtModel,
  type ArtPdk,
  artContrast,
  artLayer,
  boxPixels,
  type Conversion,
  compositeLayers,
  decodePng,
  digitalSpace,
  type FreeSpace,
  fitted,
  layerBackground,
  layerMask,
  loadArtData,
  maxSpacing,
  minSquare,
  parseDefLayer,
  type Raster,
  resized,
  shapesOf,
} from "@tapeloop/shared";
import { describe, expect, it } from "vitest";
import { busyLayout } from "./chip-art-helpers.ts";

const data = loadArtData();
const FIX = new URL("../../shared/test/fixtures/art/def/", import.meta.url);
const DEFS = { sky130A: "sky.def", "ihp-sg13cmos5l": "ihp.def", gf180mcuD: "gf.def" } as const;

function space(pdk: ArtPdk, file: string): FreeSpace {
  const def = parseDefLayer(readFileSync(new URL(file, FIX), "utf8"), pdk.layer.lef);
  return digitalSpace(def, {
    spacingNm: Math.round(maxSpacing(pdk) * 1000),
    marginNm: Math.round(data.corridorMargin * 1000),
    pinBandNm: Math.round(data.pinBand * 1000),
    source: file,
  });
}

function scene(w = 320, h = 240): Raster {
  const rgba = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let v = 255;
      const d = Math.hypot(x - 90, y - 100);
      if (d < 80)
        v = Math.round(40 + 200 * Math.exp(-(((x - 60) / 70) ** 2 + ((y - 70) / 70) ** 2)));
      if (x > 190 && x < 300 && y > 20 && y < 120) v = 0;
      for (let i = 0; i < 10; i++)
        if (x >= 30 + i * 26 && x < 52 + i * 26 && y > 190 && y < 230) v = i * 26;
      const k = (y * w + x) * 4;
      rgba.set([v, v, v, 255], k);
    }
  return { width: w, height: h, rgba };
}

function lineArt(w = 600, h = 400): Raster {
  const rgba = new Uint8Array(w * h * 4).fill(255);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const r = Math.hypot(x - 200, y - 200);
      const ring = Math.abs(r - 150) < 1.5 || Math.abs(r - 100) < 1.5;
      const spoke = Math.abs((x - 200) * 0.6 - (y - 200)) < 1.2 && r < 150;
      const bars = x > 400 && x < 560 && (y % 40 < 3 || x % 40 < 3);
      if (ring || spoke || bars) rgba.set([0, 0, 0, 255], (y * w + x) * 4);
    }
  return { width: w, height: h, rgba };
}

const PICTURES: { name: string; raster: () => Raster; conv: Partial<Conversion> }[] = [
  {
    name: "dithered (clustered)",
    raster: scene,
    conv: { style: "shaded", dither: true, halftone: "clustered" },
  },
  { name: "line art, keep lines", raster: lineArt, conv: { style: "brightness", keepLines: true } },
  { name: "brightness", raster: scene, conv: { style: "brightness" } },
];
const own = process.env.TAPELOOP_DPRIME_PICTURE;
if (own) {
  const p = decodePng(readFileSync(own));
  PICTURES.push({
    name: "your picture",
    raster: () => ({ width: p.width, height: p.height, rgba: p.data }),
    conv: { style: "colour", keepLines: true },
  });
}

const AREAS = [
  { name: "large", width: 1200, height: 800 },
  { name: "small", width: 560, height: 360 },
];
const SIZES = [
  { name: "largest gap", of: (m: ArtModel) => fitted(m, "gap") },
  { name: "one third", of: (m: ArtModel) => third(m, 1 / 3) },
  { name: "two thirds", of: (m: ArtModel) => third(m, 2 / 3) },
  { name: "whole free space", of: (m: ArtModel) => fitted(m, "whole") },
];
function third(m: ArtModel, f: number) {
  const whole = fitted(m, "whole");
  return resized({ ...m, placement: whole }, Math.round(whole.columns * f) - whole.columns);
}

const figures: string[] = [];

describe("d′ at the smallest squares, dark on light and bright on dark", () => {
  for (const [pdkName, def] of Object.entries(DEFS))
    it(`${pdkName}: every picture, size, theme and drawing area reaches d′ ${ART_DPRIME_TARGET}`, {
      timeout: 120_000,
    }, () => {
      const pdk = data.pdks[pdkName] as ArtPdk;
      const sp = space(pdk, def);
      let lowest = Number.POSITIVE_INFINITY;
      for (const pic of PICTURES)
        for (const size of SIZES)
          for (const area of AREAS)
            for (const shade of ["dark", "bright"] as const) {
              const m: ArtModel = {
                raster: pic.raster(),
                conversion: {
                  threshold: 128,
                  invert: false,
                  dither: false,
                  square: minSquare(pdk).size,
                  ...pic.conv,
                },
                pdk,
                space: sp,
                gridNm: 5,
                placement: { x: 0, y: 0, columns: 1, angle: 0, fit: "whole" },
              };
              m.placement = size.of(m);
              const shapes = shapesOf(m);
              const die = sp.die;
              const dieW = (die.x1 - die.x0) / 1000;
              const dieH = (die.y1 - die.y0) / 1000;
              // The fitted view: the whole die in the drawing area, as /chip-art opens.
              const scale = Math.max(dieW / (area.width - 40), dieH / (area.height - 30));
              const cx = dieW / 2 + die.x0 / 1000;
              const cy = dieH / 2 + die.y0 / 1000;
              const region = {
                left: cx - (area.width / 2) * scale,
                right: cx + (area.width / 2) * scale,
                bottom: cy - (area.height / 2) * scale,
                top: cy + (area.height / 2) * scale,
                width: area.width,
                height: area.height,
              };
              const layout = busyLayout(area.width, area.height);
              const markers = { corridors: sp.keepouts, room: sp.room };
              const base = layerBackground(layout, region, markers, "faint", shade);
              const layer = artLayer(region, { rects: shapes.rects }, "faint", shade, shapes.box);
              if (!layer) throw new Error("no art layer");
              const image = compositeLayers(base, layer);
              const mask = layerMask(region, layer);
              const squarePx = shapes.squareNm / 1000 / scale;
              const d = artContrast(image, base, mask, squarePx, boxPixels(region, shapes.box));
              // No banding: at a fractional size, squares' edges are blended by coverage.
              if (Math.abs(squarePx - Math.round(squarePx)) > 0.1) {
                let partial = 0;
                for (let i = 3; i < layer.image.data.length; i += 4) {
                  const a = layer.image.data[i] ?? 0;
                  if (a > 0 && a < 255) partial++;
                }
                expect(partial, "edges blended by coverage").toBeGreaterThan(0);
              }
              lowest = Math.min(lowest, d.dprime);
              figures.push(
                `${pdkName}\t${pic.name}\t${size.name}\t${shapes.columns}×${shapes.rows}\t${area.name}\t${shade}\t${squarePx.toFixed(2)} px/square\td′ ${d.dprime.toFixed(1)}`,
              );
              expect(
                d.dprime,
                `${pic.name}, ${size.name}, ${area.name}, ${shade}: ${squarePx.toFixed(2)} px a square`,
              ).toBeGreaterThanOrEqual(ART_DPRIME_TARGET);
            }
      figures.push(`${pdkName}\tlowest d′ ${lowest.toFixed(1)}`);
      if (process.env.TAPELOOP_DPRIME_OUT)
        writeFileSync(process.env.TAPELOOP_DPRIME_OUT, `${figures.join("\n")}\n`);
    });
});
