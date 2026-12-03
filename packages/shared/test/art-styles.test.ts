// One set of styles, the same everywhere (ADR 0013, Amendments, 2026-12-01): the four names and
// their defaults defined once (styles.ts); the panel's style choice and the comparison sheet built
// from the same previews; a method no longer offered named plainly; the quality in plain words; and
// the drawing rules: metal dark on light by default, whole screen pixels a square when enlarged,
// averaged when shrunk, coverage-blended over the layout, never a fractional nearest-pixel square.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  ART_STYLES,
  type ArtModel,
  analysePicture,
  artCoverage,
  artGds,
  artQuality,
  CONVERSION_FIELDS,
  cellScale,
  decodePng,
  digitalSpace,
  drawSquares,
  fitted,
  keepLinesDefault,
  loadArtData,
  maxSpacing,
  OLD_DITHERING_NAME,
  PLACEMENT_FIELDS,
  parseArtSettings,
  parseDefLayer,
  plainImage,
  retiredMethod,
  STYLES,
  shapesOf,
  sheetStyleImage,
  styleConversion,
  styleLabel,
  stylePreviews,
  suggestedConversion,
  survival,
  writeComparisonSheet,
} from "../src/index.js";
import { illustration } from "./art-pictures.ts";
import { tempDir } from "./helpers.ts";

const data = loadArtData();
const sky = data.pdks.sky130A as NonNullable<(typeof data.pdks)["sky130A"]>;
const def = parseDefLayer(
  readFileSync(new URL("./fixtures/art/def/sky.def", import.meta.url), "utf8"),
  "met4",
);
const space = digitalSpace(def, {
  spacingNm: Math.round(maxSpacing(sky) * 1000),
  marginNm: 200,
  pinBandNm: 5000,
  source: "x",
});

const pic = illustration();
const kind = analysePicture(pic);
const model = (conversion = suggestedConversion(pic, kind, sky)): ArtModel => {
  const m: ArtModel = {
    raster: pic,
    conversion,
    placement: { x: 0, y: 0, columns: 1, angle: 0, fit: "whole" },
    pdk: sky,
    space,
    gridNm: 5,
  };
  return { ...m, placement: fitted(m, "whole") };
};

describe("the four styles", () => {
  it("are named once, in one order, with today's names", () => {
    expect(STYLES.map((s) => s.id)).toEqual([...ART_STYLES]);
    expect(STYLES.map((s) => s.name)).toEqual([
      "Brightness",
      "Colour counts as dark",
      "Outline",
      "Shaded (clustered dots)",
    ]);
    for (const s of STYLES) expect(s.what).toMatch(/\.$/);
  });

  it("name art made with a method no longer offered plainly, and today's method otherwise", () => {
    const old = { style: "shaded" as const, dither: true };
    expect(retiredMethod(old)).toBe(true);
    expect(styleLabel(old)).toBe(OLD_DITHERING_NAME);
    expect(styleLabel({ dither: true })).toBe(OLD_DITHERING_NAME);
    expect(styleLabel({ style: "shaded", dither: true, halftone: "clustered" })).toBe(
      "Shaded (clustered dots)",
    );
    expect(styleLabel({ dither: false })).toBe("Brightness");
  });

  it("start a coloured drawing with outlines as Outline, keep lines on, the smallest square, today's method", () => {
    expect(kind.style).toBe("outline");
    const c = suggestedConversion(pic, kind, sky);
    expect(c).toMatchObject({
      style: "outline",
      keepLines: true,
      halftone: "clustered",
      invert: false,
    });
    expect(c.square).toBe(0.3);
  });

  it("each style's defaults: Shaded never keeps lines (the comparison sheet's rule; the old panel's t kept them on)", () => {
    for (const style of ART_STYLES) {
      const c = styleConversion(pic, kind, style, { square: 0.3, invert: false });
      expect(c.style).toBe(style);
      expect(c.dither).toBe(style === "shaded");
      expect(c.halftone).toBe("clustered");
      expect(Boolean(c.keepLines)).toBe(keepLinesDefault(kind, style));
      expect(c.weight).toBeUndefined();
    }
    expect(keepLinesDefault({ keepLines: true }, "shaded")).toBe(false);
  });

  it("previews every style at the current size; the current one as adjusted, the others at their defaults", () => {
    const m = model();
    const adjusted = { ...m, conversion: { ...m.conversion, threshold: 150 } };
    const ps = stylePreviews(adjusted, kind);
    expect(ps.map((p) => p.name)).toEqual(STYLES.map((s) => s.name));
    const current = ps.find((p) => p.current);
    expect(current?.style).toBe("outline");
    expect(current?.conversion.threshold).toBe(150);
    for (const p of ps) {
      expect(p.shapes.columns).toBe(m.placement.columns);
      expect(p.suggested).toBe(p.style === "outline");
      if (!p.current)
        expect(p.conversion).toEqual(
          styleConversion(pic, kind, p.style, { square: 0.3, invert: false }),
        );
    }
  });

  it("a retired method is never shown as today's: the Shaded preview of old art is the clustered screen", () => {
    const m = model({ threshold: 128, invert: false, dither: true, square: 0.3 });
    const ps = stylePreviews(m, kind);
    const shaded = ps.find((p) => p.style === "shaded");
    expect(shaded?.current).toBe(false);
    expect(shaded?.conversion.halftone).toBe("clustered");
  });

  it("every conversion and placement setting is listed, and each survives project.json", () => {
    expect([...CONVERSION_FIELDS].sort()).toEqual(
      [
        "dither",
        "halftone",
        "invert",
        "keepLines",
        "pixel",
        "square",
        "style",
        "threshold",
        "weight",
      ].sort(),
    );
    expect([...PLACEMENT_FIELDS].sort()).toEqual(
      ["angle", "columns", "fit", "mirror", "x", "y"].sort(),
    );
    const full = {
      cell: "c",
      instance: "art_0",
      image: { name: "a.png", sha256: "a".repeat(64) },
      conversion: {
        threshold: 100,
        invert: true,
        dither: true,
        square: 0.3,
        style: "shaded",
        keepLines: true,
        weight: 2,
        pixel: { block: 2 },
        halftone: "clustered",
      },
      placement: { x: 1, y: 2, columns: 30, angle: 15, mirror: true, fit: "gap" },
      pillow: "13.0.0",
    };
    const back = parseArtSettings(JSON.parse(JSON.stringify(full)));
    for (const f of CONVERSION_FIELDS)
      expect(back?.conversion[f], f).toEqual((full.conversion as Record<string, unknown>)[f]);
    for (const f of PLACEMENT_FIELDS)
      expect(back?.placement[f], f).toEqual((full.placement as Record<string, unknown>)[f]);
  });
});

describe("the comparison sheet", () => {
  it("shows each style's squares from the same previews: each picture is the preview drawn, byte for byte", () => {
    const dir = tempDir("tapeloop-sheet-");
    try {
      const m = model();
      const r = writeComparisonSheet(dir.path, m, kind, "dark", {
        pictureName: "pic.png",
        pdkName: "sky130A",
      });
      const page = readFileSync(r.page, "utf8");
      for (const s of STYLES) expect(page).toContain(`<b>${s.name.replace(/&/g, "&amp;")}</b>`);
      expect(existsSync(join(r.dir, "picture.png"))).toBe(true);
      for (const p of r.previews) {
        const file = readFileSync(join(r.dir, `${p.style}.png`));
        expect(
          file.equals(sheetStyleImage(shapesOf({ ...m, conversion: p.conversion }), "dark")),
        ).toBe(true);
        // The art the preview stands for: the file a style chosen in the panel writes.
        expect(
          artGds("c", p.shapes, sky).equals(
            artGds("c", shapesOf({ ...m, conversion: p.conversion }), sky),
          ),
        ).toBe(true);
      }
    } finally {
      dir.cleanup();
    }
  }, 60_000);

  it("does not return stale cached previews when keepout coordinates or PDK rules differ", () => {
    const m = model();
    const hit = stylePreviews(
      {
        ...m,
        space: {
          ...space,
          keepouts: [
            {
              x0: m.placement.x * 1000,
              y0: m.placement.y * 1000,
              x1: m.placement.x * 1000 + 200_000,
              y1: m.placement.y * 1000 + 200_000,
            },
          ],
        },
      },
      kind,
    );
    const miss = stylePreviews(
      {
        ...m,
        space: {
          ...space,
          keepouts: [{ x0: 900_000, y0: 900_000, x1: 901_000, y1: 901_000 }],
        },
      },
      kind,
    );
    expect(hit[0]?.shapes.metal).not.toBe(miss[0]?.shapes.metal);

    const ihp = data.pdks["ihp-sg13cmos5l"] as NonNullable<(typeof data.pdks)["ihp-sg13cmos5l"]>;
    const gf = data.pdks.gf180mcuD as NonNullable<(typeof data.pdks)["gf180mcuD"]>;
    expect(ihp.layer.name).toBe(gf.layer.name);
    const bigSpace = {
      ...space,
      die: { x0: 0, y0: 0, x1: 500_000, y1: 500_000 },
      room: { x0: 0, y0: 0, x1: 500_000, y1: 500_000 },
      keepouts: [],
    };
    const mid = {
      ...m,
      conversion: { ...m.conversion, square: 0.25 },
      placement: { ...m.placement, x: 10, y: 10, columns: 40 },
      space: bigSpace,
    };
    const ihpRes = stylePreviews({ ...mid, pdk: ihp }, kind);
    const gfRes = stylePreviews({ ...mid, pdk: gf }, kind);
    // Different PDKs (same layer name "Metal4") must not collide in previewCache.
    expect(ihpRes[0]?.legal).toBe(true);
    expect(gfRes[0]?.legal).toBe(false);
  });
});

describe("the quality line", () => {
  it("is good, fair or poor in plain words, with a reason and a suggestion", () => {
    const m = model();
    const sh = shapesOf(m);
    const sv = survival(pic, m.conversion, m.placement, sh);
    const q = artQuality(sv, sh, m.conversion);
    expect(["good", "fair", "poor"]).toContain(q.level);
    expect(q.word).toBe(q.level.charAt(0).toUpperCase() + q.level.slice(1));
    const lost = artQuality(
      { ...sv, strokes: 10, lost: 6, lostToPower: 0, kept: 0.9, power: 0 },
      sh,
      { style: "brightness", dither: false },
    );
    expect(lost).toMatchObject({ level: "poor", reason: "fine lines are being lost" });
    expect(lost.suggestion).toBe("Try Outline, or make it larger.");
    const clean = { metal: sh.metal, wanted: sh.wanted };
    const power = artQuality(
      { ...sv, strokes: 0, lost: 0, kept: 0.9, power: 0.2 },
      clean,
      m.conversion,
    );
    expect(power.reason).toMatch(/power lines clear 20%/);
    // The style previews judge the conversion only: the power lines clear every style alike.
    expect(
      artQuality({ ...sv, strokes: 0, lost: 0, kept: 0.9, power: 0.2 }, clean, m.conversion, {
        placement: false,
      }).level,
    ).toBe("good");
  });
});

describe("drawing without harsh scaling", () => {
  const checker = (n: number) => {
    const bits = new Uint8Array(n * n);
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) bits[r * n + c] = (r + c) % 2;
    return { columns: n, rows: n, bits };
  };

  it("enlarges by whole screen pixels a square, never a fractional size", () => {
    for (const [n, side] of [
      [100, 150],
      [100, 299],
      [37, 200],
      [10, 10],
    ] as const) {
      const sc = cellScale(n, n, side, side);
      expect(Number.isInteger(sc.per)).toBe(true);
      expect(sc.width).toBe(n * sc.per);
      const img = plainImage(side, side, [128, 0, 0]);
      const r = drawSquares(img, { x0: 0, y0: 0, x1: side, y1: side }, checker(n), "dark");
      expect(r.squarePx).toBe(sc.per);
      // Every square is exactly per × per screen pixels of one colour.
      for (let y = r.box.y0; y < r.box.y1; y++)
        for (let x = r.box.x0; x < r.box.x1; x++) {
          const c = Math.floor((x - r.box.x0) / sc.per);
          const row = Math.floor((y - r.box.y0) / sc.per);
          const want = (row + c) % 2 ? 24 : 250;
          expect(img.data[(y * side + x) * 4]).toBe(want);
        }
    }
  });

  it("shrinks by averaging, so fine dots read as tones", () => {
    const img = plainImage(40, 40, [0, 0, 0]);
    const r = drawSquares(img, { x0: 0, y0: 0, x1: 40, y1: 40 }, checker(100), "dark");
    expect(r.squarePx).toBeLessThan(1);
    const values = new Set<number>();
    for (let y = r.box.y0; y < r.box.y1; y++)
      for (let x = r.box.x0; x < r.box.x1; x++) values.add(img.data[(y * 40 + x) * 4] ?? 0);
    for (const v of values) expect(Math.abs(v - (24 + 250) / 2)).toBeLessThan(20);
  });

  it("measures how much of each pixel the art covers", () => {
    const region = { left: 0, bottom: 0, right: 10, top: 10, width: 10, height: 10 };
    // A square of half a pixel, and one whose edges fall in the middle of pixels.
    const cov = artCoverage(region, [
      { x0: 2000, y0: 7000, x1: 2500, y1: 7500 },
      { x0: 4500, y0: 4500, x1: 6500, y1: 5500 },
    ]);
    expect(cov[2 * 10 + 2]).toBeCloseTo(0.25, 5);
    expect(cov[5 * 10 + 4]).toBeCloseTo(0.25, 5);
    expect(cov[5 * 10 + 5]).toBeCloseTo(0.5, 5);
    expect(cov[4 * 10 + 5]).toBeCloseTo(0.5, 5);
  });

  it("the sheet's pictures follow the same rule", () => {
    const png = decodePng(sheetStyleImage(checker(100), "dark"));
    expect(png.width % 100).toBe(0);
  });
});
