// Existing art keeps its square (ADR 0013, Amendments, 2026-11-30, smaller squares): a project whose art was applied
// before the smaller squares reopens with the square recorded for it, and the same settings still
// give the same files byte for byte. The hashes in fixtures/art/applied-square.json were recorded
// from the code merged in pull request #18 (before the smaller squares), on every PDK and analog,
// across the styles, keep lines, pixel art, turns and mirroring, at the square that code chose and
// one grid step coarser. Recording again (TAPELOOP_RECORD_APPLIED_SQUARE=1) is only ever right when
// that older code is what runs, or when a change to the files is a proven fix. Re-recorded once, on
// 2026-12-03, for such a fix: the 12 turned-mirrored and pixel-turned cases on sky, ihp and gf, whose
// boxes cross the pins' keep-outs, changed in their LEF only (the GDS and the squares are the same).
// The pins' keep-outs used to cut the art under them out of the obstructions, and hardens on all
// three digital templates failed Magic DRC where the router took the art layer down from a pin onto
// art it could not see (ADR 0013, Amendments, 2026-12-03).
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  type ArtModel,
  type ArtPdk,
  analogSpace,
  artGds,
  artLef,
  artMag,
  type Conversion,
  digitalSpace,
  type FreeSpace,
  fitted,
  loadArtData,
  maxSpacing,
  parseDefLayer,
  type Raster,
  shapesOf,
} from "../src/index.js";

const FIX = new URL("./fixtures/art/", import.meta.url);
const HASHES = new URL("applied-square.json", FIX);
const RECORD = process.env.TAPELOOP_RECORD_APPLIED_SQUARE === "1";
const data = loadArtData();

/** The square each PDK's art was applied at before the smaller squares (the merged #18 code). */
export const APPLIED_SQUARE: Record<string, number> = {
  sky130A: 0.49,
  "ihp-sg13cmos5l": 0.6,
  gf180mcuD: 0.38,
};

/** A picture drawn here: a shaded disc, a solid block, thin rings and a diagonal hairline. */
function picture(w = 240, h = 180): Raster {
  const rgba = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let v = 255;
      const d = Math.hypot(x - 70, y - 80);
      if (d < 60)
        v = Math.round(30 + 200 * Math.exp(-(((x - 50) / 60) ** 2 + ((y - 60) / 60) ** 2)));
      if (x > 150 && x < 220 && y > 20 && y < 80) v = 0;
      const r = Math.hypot(x - 185, y - 130);
      if (Math.abs(r - 20) < 1.5 || Math.abs(r - 35) < 1.5) v = 0;
      if (Math.abs(x - y - 20) < 0.8 && x < 140) v = 40;
      const k = (y * w + x) * 4;
      rgba[k] = v;
      rgba[k + 1] = Math.max(0, v - 30 * ((x >> 5) & 1));
      rgba[k + 2] = v;
      rgba[k + 3] = x < 4 ? 0 : 255;
    }
  return { width: w, height: h, rgba };
}

/** 40 × 24 pixel art: blocks, a one-pixel star field and a one-pixel diagonal. */
function pixelArt(): Raster {
  const w = 40;
  const h = 24;
  const rgba = new Uint8Array(w * h * 4).fill(255);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const on =
        (x >= 4 && x < 14 && y >= 4 && y < 12) ||
        (x * 7 + y * 13) % 29 === 0 ||
        (x - y === 10 && x > 20);
      if (!on) continue;
      const k = (y * w + x) * 4;
      rgba[k] = rgba[k + 1] = rgba[k + 2] = 0;
    }
  return { width: w, height: h, rgba };
}

function digital(pdk: ArtPdk, file: string): FreeSpace {
  const def = parseDefLayer(readFileSync(new URL(`def/${file}`, FIX), "utf8"), pdk.layer.lef);
  return digitalSpace(def, {
    spacingNm: Math.round(maxSpacing(pdk) * 1000),
    marginNm: Math.round(data.corridorMargin * 1000),
    pinBandNm: Math.round(data.pinBand * 1000),
    source: file,
  });
}

function analog(pdk: ArtPdk): FreeSpace {
  // A 1x2 analog tile with two shapes of the person's own met4.
  return analogSpace(
    { x0: 0, y0: 0, x1: 161000, y1: 225760 },
    [
      { x0: 20000, y0: 30000, x1: 60000, y1: 34000 },
      { x0: 90000, y0: 120000, x1: 96000, y1: 200000 },
    ],
    {
      spacingNm: Math.round(maxSpacing(pdk) * 1000),
      marginNm: Math.round(data.corridorMargin * 1000),
      source: "analog",
    },
  );
}

const TARGETS = [
  { name: "sky", pdk: "sky130A", space: (p: ArtPdk) => digital(p, "sky.def"), grid: 5 },
  { name: "ihp", pdk: "ihp-sg13cmos5l", space: (p: ArtPdk) => digital(p, "ihp.def"), grid: 5 },
  { name: "gf", pdk: "gf180mcuD", space: (p: ArtPdk) => digital(p, "gf.def"), grid: 5 },
  { name: "analog", pdk: "sky130A", space: analog, grid: 10 },
] as const;

const VARIANTS: {
  name: string;
  pixel?: boolean;
  conv: Partial<Conversion>;
  turn?: number;
  mirror?: boolean;
  fit?: "gap" | "whole";
}[] = [
  { name: "brightness-gap", conv: { style: "brightness" }, fit: "gap" },
  { name: "brightness-whole", conv: { style: "brightness" } },
  { name: "shaded", conv: { style: "shaded", dither: true } },
  { name: "colour-keep-lines", conv: { style: "colour", keepLines: true, weight: 0 } },
  { name: "outline-thicker", conv: { style: "outline", keepLines: true, weight: 2 } },
  {
    name: "turned-mirrored",
    conv: { style: "brightness", keepLines: true },
    turn: 7,
    mirror: true,
  },
  { name: "dither-legacy-flag", conv: { dither: true } },
  { name: "pixel", pixel: true, conv: { pixel: { block: 1 } } },
  { name: "pixel-turned", pixel: true, conv: { pixel: { block: 1 } }, turn: 90, mirror: true },
];

const sha = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");

function cases(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const t of TARGETS) {
    const pdk = data.pdks[t.pdk] as ArtPdk;
    const space = t.space(pdk);
    for (const coarser of [0, 1]) {
      const square = Math.round((APPLIED_SQUARE[t.pdk] as number) * 1000 + coarser * 10) / 1000;
      for (const v of VARIANTS) {
        const raster = v.pixel ? pixelArt() : picture();
        const conversion: Conversion = {
          threshold: 128,
          invert: false,
          dither: false,
          square,
          ...v.conv,
        };
        const m: ArtModel = {
          raster,
          conversion,
          pdk,
          space,
          gridNm: t.grid,
          placement: { x: 0, y: 0, columns: 1, angle: 0, fit: "gap" },
        };
        const start = fitted(m, v.fit ?? "whole");
        m.placement = {
          ...start,
          angle: v.turn ?? 0,
          ...(v.mirror ? { mirror: true } : {}),
        };
        const s = shapesOf(m);
        const files =
          t.name === "analog"
            ? artMag(s, "metal4", "sky130A")
            : Buffer.concat([
                artGds("tt_um_example_art", s, pdk),
                Buffer.from(artLef("tt_um_example_art", s, pdk, space.keepouts)),
              ]);
        out[`${t.name}/${square}/${v.name}`] = `${sha(files)} ${s.columns}x${s.rows} ${s.metal}`;
      }
    }
  }
  return out;
}

describe("art applied before the smaller squares", () => {
  it("the same settings give the same files, byte for byte, on every PDK and analog", () => {
    const now = cases();
    if (RECORD) writeFileSync(HASHES, `${JSON.stringify(now, null, 1)}\n`);
    expect(existsSync(HASHES)).toBe(true);
    const recorded = JSON.parse(readFileSync(HASHES, "utf8")) as Record<string, string>;
    expect(Object.keys(recorded).length).toBe(TARGETS.length * 2 * VARIANTS.length);
    expect(now).toEqual(recorded);
  }, 60_000);
});
