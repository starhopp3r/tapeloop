// Smaller squares (ADR 0013, Amendments, 2026-11-30, smaller squares): the clean-up makes the art legal below the
// whole square, on every PDK and analog. Its invariants after every style, keep lines, dithering,
// pixel art and turns; its controls rule by rule; pixel art's first size; z's size-keeping switch;
// and the instant check's three new checks.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  type ArtModel,
  type ArtPdk,
  type ArtShapes,
  analogSpace,
  atMultiple,
  type Conversion,
  checkArt,
  cleanUp,
  convert,
  cornerContacts,
  digitalSpace,
  type FreeSpace,
  fitted,
  loadArtData,
  maxSpacing,
  minSquare,
  parseDefLayer,
  pixelStart,
  placedBox,
  type Raster,
  shapesOf,
  smallParts,
  solidWindows,
  squareRules,
  wholeSquare,
  withSquare,
} from "../src/index.js";

const FIX = new URL("./fixtures/art/", import.meta.url);
const data = loadArtData();
const PDKS = ["sky130A", "ihp-sg13cmos5l", "gf180mcuD"] as const;
const pdkOf = (n: string) => data.pdks[n] as ArtPdk;

function digital(pdk: ArtPdk, file: string): FreeSpace {
  const def = parseDefLayer(readFileSync(new URL(`def/${file}`, FIX), "utf8"), pdk.layer.lef);
  return digitalSpace(def, {
    spacingNm: Math.round(maxSpacing(pdk) * 1000),
    marginNm: Math.round(data.corridorMargin * 1000),
    pinBandNm: Math.round(data.pinBand * 1000),
    source: file,
  });
}

const SPACES: { name: string; pdk: string; space: () => FreeSpace; grid: number }[] = [
  { name: "sky130A", pdk: "sky130A", space: () => digital(pdkOf("sky130A"), "sky.def"), grid: 5 },
  {
    name: "ihp-sg13cmos5l",
    pdk: "ihp-sg13cmos5l",
    space: () => digital(pdkOf("ihp-sg13cmos5l"), "ihp.def"),
    grid: 5,
  },
  {
    name: "gf180mcuD",
    pdk: "gf180mcuD",
    space: () => digital(pdkOf("gf180mcuD"), "gf.def"),
    grid: 5,
  },
  {
    name: "sky130A analog",
    pdk: "sky130A",
    space: () =>
      analogSpace(
        { x0: 0, y0: 0, x1: 161000, y1: 225760 },
        [
          { x0: 20000, y0: 30000, x1: 60000, y1: 34000 },
          { x0: 90000, y0: 120000, x1: 96000, y1: 200000 },
        ],
        {
          spacingNm: Math.round(maxSpacing(pdkOf("sky130A")) * 1000),
          marginNm: Math.round(data.corridorMargin * 1000),
          source: "analog",
        },
      ),
    grid: 10,
  },
];

/** A picture drawn here: a shaded ball, a solid block, rings, a hairline and speckles. */
function scene(w = 320, h = 240): Raster {
  const rgba = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let v = 255;
      const d = Math.hypot(x - 90, y - 100);
      if (d < 80)
        v = Math.round(40 + 200 * Math.exp(-(((x - 60) / 70) ** 2 + ((y - 70) / 70) ** 2)));
      if (x > 190 && x < 300 && y > 20 && y < 120) v = 0;
      const r = Math.hypot(x - 245, y - 185);
      if (Math.abs(r - 18) < 1.2 || Math.abs(r - 36) < 1.2) v = 0;
      if (Math.abs(x - y + 10) < 0.7 && x < 180) v = 30;
      if ((x * 31 + y * 17) % 97 === 0 && y > 170) v = 0;
      const k = (y * w + x) * 4;
      rgba[k] = v;
      rgba[k + 1] = v;
      rgba[k + 2] = Math.min(255, v + 40 * ((x >> 6) & 1));
      rgba[k + 3] = 255;
    }
  return { width: w, height: h, rgba };
}

/** Pixel art with lone pixels and a one-pixel diagonal: not legal at one square a pixel. */
function speckled(): Raster {
  const w = 40;
  const h = 24;
  const rgba = new Uint8Array(w * h * 4).fill(255);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const on =
        (x >= 4 && x < 14 && y >= 4 && y < 12) ||
        (x * 7 + y * 13) % 29 === 0 ||
        (x - y === 10 && x > 20);
      if (on) rgba.set([0, 0, 0, 255], (y * w + x) * 4);
    }
  return { width: w, height: h, rgba };
}

/** Pixel art drawn with two-pixel strokes and no corners: legal at one square a pixel. */
function chunky(): Raster {
  const w = 30;
  const h = 20;
  const rgba = new Uint8Array(w * h * 4).fill(255);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const on =
        (y >= 2 && y < 4 && x >= 2 && x < 28) ||
        (x >= 2 && x < 4 && y >= 2 && y < 18) ||
        (x >= 10 && x < 20 && y >= 8 && y < 14);
      if (on) rgba.set([0, 0, 0, 255], (y * w + x) * 4);
    }
  return { width: w, height: h, rgba };
}

const VARIANTS: {
  name: string;
  conv: Partial<Conversion>;
  raster?: () => Raster;
  angle?: number;
  mirror?: boolean;
}[] = [
  { name: "brightness", conv: { style: "brightness" } },
  {
    name: "shaded, Floyd–Steinberg (art before the smaller squares)",
    conv: { style: "shaded", dither: true },
  },
  {
    name: "shaded, clustered dots",
    conv: { style: "shaded", dither: true, halftone: "clustered" },
  },
  { name: "colour, keep lines", conv: { style: "colour", keepLines: true } },
  { name: "outline, thicker lines", conv: { style: "outline", keepLines: true, weight: 2 } },
  { name: "swapped", conv: { style: "brightness", invert: true } },
  {
    name: "turned 7°, mirrored",
    conv: { style: "brightness", keepLines: true },
    angle: 7,
    mirror: true,
  },
  { name: "pixel art", conv: { pixel: { block: 1 } }, raster: speckled },
  {
    name: "pixel art turned",
    conv: { pixel: { block: 1 } },
    raster: speckled,
    angle: 90,
    mirror: true,
  },
];

function model(
  sp: (typeof SPACES)[number],
  v: (typeof VARIANTS)[number],
  fit: "whole" | "gap" = "whole",
): ArtModel {
  const pdk = pdkOf(sp.pdk);
  const m: ArtModel = {
    raster: (v.raster ?? scene)(),
    conversion: {
      threshold: 128,
      invert: false,
      dither: false,
      square: minSquare(pdk).size,
      ...v.conv,
    },
    pdk,
    space: sp.space(),
    gridNm: sp.grid,
    placement: { x: 0, y: 0, columns: 1, angle: v.angle ?? 0, fit },
  };
  m.placement = { ...fitted(m, fit), ...(v.mirror ? { mirror: true } : {}) };
  return m;
}

function invariants(s: ArtShapes, pdk: ArtPdk) {
  const r = squareRules(pdk, s.squareNm / 1000);
  let inForbidden = 0;
  for (let k = 0; k < s.bits.length; k++) if (s.bits[k] && s.forbidden[k]) inForbidden++;
  return {
    corners: cornerContacts(s.bits, s.columns, s.rows),
    ...smallParts(s.bits, s.columns, s.rows, s.forbidden, r),
    solid: r.k !== undefined ? solidWindows(s.bits, s.columns, s.rows, r.k) : 0,
    inForbidden,
  };
}

describe("the clean-up's invariants at the smallest square", () => {
  for (const sp of SPACES)
    for (const v of VARIANTS)
      for (const fit of ["whole", "gap"] as const)
        it(`${sp.name}: ${v.name}, ${fit}`, () => {
          const m = model(sp, v, fit);
          const s = shapesOf(m);
          expect(s.squareNm).toBe(Math.round(minSquare(m.pdk).size * 1000));
          expect(s.cleanup).toBeDefined();
          expect(s.metal).toBeGreaterThan(0);
          expect(invariants(s, m.pdk)).toEqual({
            corners: 0,
            shapes: 0,
            holes: 0,
            solid: 0,
            inForbidden: 0,
          });
          const st = checkArt(s, m.pdk, m.space, sp.grid);
          expect(
            st.problems.filter((p) => p.rule !== "empty"),
            st.line,
          ).toEqual([]);
          expect(st.legal).toBe(true);
          // What it changed is listed, and the lists are exact.
          for (const k of s.cleanup?.added ?? []) expect(s.bits[k]).toBe(1);
          for (const k of s.cleanup?.removed ?? []) expect(s.bits[k]).toBe(0);
        });
});

describe("the clean-up, rule by rule", () => {
  const grid = (rows: string[]) => {
    const cols = rows[0]?.length ?? 0;
    const bits = new Uint8Array(cols * rows.length);
    rows.forEach((r, i) => {
      for (let c = 0; c < cols; c++) bits[i * cols + c] = r[c] === "#" ? 1 : 0;
    });
    return { bits, cols, rows: rows.length };
  };
  const sky = squareRules(pdkOf("sky130A"), 0.3);
  const none = (n: number) => new Uint8Array(n);

  it("removes a lone square the picture is not nearly dark around, and grows one it is", () => {
    const g = grid([".......", ".......", "...#...", ".......", "......."]);
    const light = () => -100;
    const removed = cleanUp(
      Uint8Array.from(g.bits),
      g.cols,
      g.rows,
      none(g.bits.length),
      sky,
      light,
    );
    expect(removed.shapesRemoved).toBe(1);
    expect(removed.removed.length).toBe(1);
    const bits = Uint8Array.from(g.bits);
    const nearlyDark = (k: number) => (k === 16 || k === 18 ? -20 : -100); // beside it, left and right
    const grown = cleanUp(bits, g.cols, g.rows, none(bits.length), sky, nearlyDark);
    expect(grown.shapesGrown).toBe(1);
    expect(grown.added.sort()).toEqual([16, 18]);
    expect(smallParts(bits, g.cols, g.rows, undefined, sky).shapes).toBe(0);
  });

  it("fills a hole smaller than the hole-area rule, or grows it where the picture is nearly light", () => {
    const g = grid(["#######", "#######", "###.###", "#######", "#######"]);
    const dark = () => 100;
    const filled = cleanUp(Uint8Array.from(g.bits), g.cols, g.rows, none(g.bits.length), sky, dark);
    expect(filled.holesFilled).toBe(1);
    const bits = Uint8Array.from(g.bits);
    const nearlyLight = (k: number) => (k === 16 || k === 18 ? 20 : 100);
    const grown = cleanUp(bits, g.cols, g.rows, none(bits.length), sky, nearlyLight);
    expect(grown.holesGrown).toBe(1);
    expect(smallParts(bits, g.cols, g.rows, undefined, sky).holes).toBe(0);
  });

  it("opens 2 × 2 holes every 7 squares in solid metal on sky130A, one square every 40 on IHP and 34 on GF", () => {
    for (const [pdk, sq, h, p] of [
      ["sky130A", 0.3, 2, 7],
      ["ihp-sg13cmos5l", 0.24, 1, 40],
      ["gf180mcuD", 0.28, 1, 34],
    ] as const) {
      const r = squareRules(pdkOf(pdk), sq);
      expect([r.holeSize, r.period]).toEqual([h, p]);
      const n = 90;
      const bits = new Uint8Array(n * n).fill(1);
      expect(solidWindows(bits, n, n, r.k as number)).toBeGreaterThan(0);
      const st = cleanUp(bits, n, n, none(n * n), r, () => 100);
      expect(st.latticeHoles).toBeGreaterThan(0);
      expect(solidWindows(bits, n, n, r.k as number)).toBe(0);
      expect(cornerContacts(bits, n, n)).toBe(0);
      expect(smallParts(bits, n, n, undefined, r)).toEqual({ shapes: 0, holes: 0 });
    }
  });

  it("at the whole square nothing is cleaned up: the art is made as before", () => {
    for (const name of PDKS) {
      const pdk = pdkOf(name);
      const r = squareRules(pdk, wholeSquare(pdk).size);
      expect(r.whole).toBe(true);
      const sp = SPACES.find(
        (x) => x.pdk === name && !x.name.includes("analog"),
      ) as (typeof SPACES)[number];
      const m = model(sp, VARIANTS[0] as (typeof VARIANTS)[number]);
      m.conversion = { ...m.conversion, square: wholeSquare(pdk).size };
      m.placement = fitted(m, "whole");
      expect(shapesOf(m).cleanup).toBeUndefined();
    }
  });
});

describe("the instant check below the whole square", () => {
  const pdk = pdkOf("sky130A");
  const base = (bits: Uint8Array, cols: number, rows: number) => convertLike(bits, cols, rows, 300);
  function convertLike(bits: Uint8Array, cols: number, rows: number, sq: number): ArtShapes {
    const s = convert(
      { width: 1, height: 1, rgba: new Uint8Array([0, 0, 0, 255]) },
      { threshold: 128, invert: false, dither: false, square: sq / 1000 },
      { x: 30, y: 30, columns: 1, angle: 0 },
    );
    return {
      ...s,
      bits,
      columns: cols,
      rows,
      forbidden: new Uint8Array(cols * rows),
      box: { x0: 30000, y0: 30000, x1: 30000 + cols * sq, y1: 30000 + rows * sq },
      metal: bits.reduce((a, b) => a + b, 0),
    };
  }
  it("flags shapes smaller than the area rule, small holes and solid metal as wide as a limit", () => {
    const lone = new Uint8Array(25);
    lone[12] = 1;
    expect(checkArt(base(lone, 5, 5), pdk, undefined).line).toMatch(
      /1 shapes are smaller than 3 squares \(met4\.4a\)/,
    );
    const holed = new Uint8Array(25).fill(1);
    holed[12] = 0;
    expect(checkArt(base(holed, 5, 5), pdk, undefined).line).toMatch(
      /1 holes are smaller than 3 squares \(MR_met4\.AR\.2\)/,
    );
    const solid = new Uint8Array(12 * 12).fill(1);
    expect(checkArt(base(solid, 12, 12), pdk, undefined).line).toMatch(
      /solid metal 3 µm wide without holes \(met4\.5a, met4\.5b\)/,
    );
    // Squares below the smallest are refused outright.
    expect(
      checkArt(convertLike(new Uint8Array(9).fill(1), 3, 3, 250), pdk, undefined).line,
    ).toMatch(/smaller than 0\.3 µm/);
  });
});

describe("pixel art's first size and z", () => {
  const sp = SPACES[0] as (typeof SPACES)[number];
  const pixelModel = (raster: Raster): ArtModel => {
    const pdk = pdkOf("sky130A");
    return {
      raster,
      conversion: {
        threshold: 128,
        invert: false,
        dither: false,
        square: minSquare(pdk).size,
        pixel: { block: 1 },
      },
      pdk,
      space: sp.space(),
      gridNm: 5,
      placement: { x: 0, y: 0, columns: 1, angle: 0, fit: "whole" },
    };
  };

  it("starts at one square a pixel when the drawing is already legal there", () => {
    const st = pixelStart(pixelModel(chunky()));
    expect(st.multiple).toBe(1);
    expect(st.changedAtOne).toBe(0);
    expect(st.placement.columns).toBe(30);
  });

  it("otherwise at two, saying how many pixels one a pixel would change; [ still goes to one", () => {
    const m = pixelModel(speckled());
    const st = pixelStart(m);
    expect(st.multiple).toBe(2);
    expect(st.changedAtOne).toBeGreaterThan(0);
    expect(st.placement.columns).toBe(80);
    // At two squares a pixel, away from the power lines, no pixel is lost: the clean-up only fills
    // corners and opens the 2 × 2 holes the solid block needs. (Where a corridor cuts a pixel into
    // slivers, those go.)
    const two = shapesOf({ ...m, placement: atMultiple(m, 2, "gap") });
    expect(two.cleanup?.shapesRemoved).toBe(0);
    expect(two.cleanup?.removed.length).toBe((two.cleanup?.latticeHoles ?? 0) * 4);
    expect(two.cleanup?.latticeHoles).toBeGreaterThan(0);
    const one = shapesOf({ ...m, placement: atMultiple(m, 1, "whole") });
    expect((one.cleanup?.added.length ?? 0) + (one.cleanup?.removed.length ?? 0)).toBe(
      st.changedAtOne,
    );
  });

  it("z keeps the art's width and centre when the square changes", () => {
    const m = model(sp, VARIANTS[0] as (typeof VARIANTS)[number], "gap");
    m.conversion = { ...m.conversion, square: wholeSquare(m.pdk).size };
    m.placement = fitted(m, "gap");
    const before = placedBox(m, m.placement);
    const next = withSquare(m, minSquare(m.pdk).size);
    const after = placedBox({ ...m, conversion: next.conversion }, next.placement);
    expect(Math.abs(after.x1 - after.x0 - (before.x1 - before.x0))).toBeLessThanOrEqual(300);
    expect(Math.abs((after.x0 + after.x1) / 2 - (before.x0 + before.x1) / 2)).toBeLessThanOrEqual(
      300,
    );
  });
});
