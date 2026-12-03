// Silicon art's core (ADR 0013): the rules' data and the square size, the PNG codec, GDS writing
// and reading, picture to squares, free space from a harden's DEF, the instant check and placing.
import { readFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import {
  type ArtModel,
  analogSpace,
  artGds,
  artLayer,
  artLef,
  artMag,
  checkArt,
  convert,
  cornerContacts,
  decodePng,
  defaultConversion,
  digitalSpace,
  encodePng,
  exact,
  fitInside,
  fitted,
  flattenLayer,
  forbiddenSquares,
  gdsReal,
  gridSize,
  holePeriod,
  largestGap,
  loadArtData,
  maxSpacing,
  maxSquare,
  mergeRuns,
  minSquare,
  moved,
  type NmBox,
  obstructions,
  parseDefLayer,
  parseMagicReport,
  parseRdb,
  placedBox,
  type Raster,
  readGds,
  readGdsReal,
  resized,
  sample,
  shapesOf,
  sinCosDeg,
  slotLimit,
  solidWindows,
  squareRules,
  toBits,
  topCells,
  turned,
  wholeSquare,
  writeGds,
} from "../src/index.js";

const FIX = new URL("./fixtures/art/", import.meta.url);
const data = loadArtData();
const pdk = (name: string) => {
  const p = data.pdks[name];
  if (!p) throw new Error(`no art data for ${name}`);
  return p;
};
const sky = pdk("sky130A");
const ihp = pdk("ihp-sg13cmos5l");
const gf = pdk("gf180mcuD");

/** A raster from rows of characters: "#" black, "." white, " " transparent. */
function raster(rows: string[]): Raster {
  const height = rows.length;
  const width = Math.max(...rows.map((r) => r.length));
  const rgba = new Uint8Array(width * height * 4);
  rows.forEach((row, y) => {
    for (let x = 0; x < width; x++) {
      const c = row[x] ?? " ";
      const o = (y * width + x) * 4;
      const v = c === "#" ? 0 : 255;
      rgba[o] = v;
      rgba[o + 1] = v;
      rgba[o + 2] = v;
      rgba[o + 3] = c === " " ? 0 : 255;
    }
  });
  return { width, height, rgba };
}

function solid(w: number, h: number, value = 0, alpha = 255): Raster {
  const rgba = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) rgba.set([value, value, value, alpha], i * 4);
  return { width: w, height: h, rgba };
}

const bitsText = (s: { bits: Uint8Array; columns: number; rows: number }) =>
  Array.from({ length: s.rows }, (_, r) =>
    Array.from({ length: s.columns }, (_, c) => (s.bits[r * s.columns + c] ? "#" : ".")).join(""),
  );

describe("the rules' data", () => {
  it("cites a file and line for every value, and gives each PDK its art layer", () => {
    for (const p of Object.values(data.pdks)) {
      expect(p.layer.cite.length).toBeGreaterThan(0);
      for (const r of p.rules) expect(r.cite.length).toBeGreaterThan(0);
    }
    expect(sky.layer.gds).toEqual([71, 20]);
    expect(ihp.layer.gds).toEqual([50, 0]);
    expect(ihp.layer.conflict).toMatch(/TopMetal1/);
    expect(gf.layer.gds).toEqual([46, 0]);
    expect(gf.boundary.gds).toEqual([0, 0]);
  });

  it("works out the whole square: the largest width, spacing, and root of the areas", () => {
    expect(wholeSquare(sky).size).toBe(0.49); // √0.24 = 0.4899 (met4.4a)
    expect(wholeSquare(sky).from.map((r) => r.id)).toEqual(["met4.4a"]);
    expect(wholeSquare(ihp).size).toBe(0.6); // M4.f, beside metal wider than 10 µm
    expect(wholeSquare(gf).size).toBe(0.38); // √0.1444 (M4.3)
    expect(maxSpacing(sky)).toBe(0.4);
    expect(maxSpacing(ihp)).toBe(0.6);
    expect(slotLimit(gf)).toBe(30);
    expect(slotLimit(sky)).toBe(3); // met4.5a: no solid metal 3 µm wide (ADR 0013)
    expect(slotLimit(ihp)).toBeUndefined();
    expect(maxSquare(sky)).toBeCloseTo(0.75, 9);
    expect(maxSquare(gf)).toBeCloseTo(7.5, 9);
    expect(maxSquare(ihp)).toBe(10);
    // Every solid window as wide as the limit holds a hole away from its edge.
    for (const [limit, sq] of [
      [3, 0.49],
      [3, 0.6],
      [3, 0.75],
      [30, 0.38],
      [30, 7.5],
    ] as const) {
      const k = Math.ceil(limit / sq - 1e-9);
      expect(holePeriod(limit, sq), `${limit} at ${sq}`).toBeLessThanOrEqual(k - 2);
    }
  });

  it("works out the smallest square and what it asks of the clean-up (ADR 0013, Amendments, 2026-11-30, smaller squares)", () => {
    expect(minSquare(sky).size).toBe(0.3); // met4.1, met4.2
    expect(minSquare(ihp).size).toBe(0.24); // M4.e: a two-square line is wider than 0.39 µm
    expect(minSquare(ihp).from.map((r) => r.id)).toEqual(["M4.e"]);
    expect(minSquare(gf).size).toBe(0.28); // M4.1, M4.2a
    const pick = (r: ReturnType<typeof squareRules>) => ({
      whole: r.whole,
      nShape: r.nShape,
      nHole: r.nHole,
      limit: r.limit,
      k: r.k,
      holeSize: r.holeSize,
      period: r.period,
      limitRules: r.limitRules.map((x) => x.id),
    });
    expect(pick(squareRules(sky, 0.3))).toEqual({
      whole: false,
      nShape: 3, // 0.24 µm² (met4.4a) over 0.09
      nHole: 3, // 0.2 µm² (MR_met4.AR.2)
      limit: 3,
      k: 10,
      holeSize: 2,
      period: 7,
      limitRules: ["met4.5a", "met4.5b"],
    });
    expect(pick(squareRules(ihp, 0.24))).toEqual({
      whole: false,
      nShape: 3, // 0.144 µm² (M4.d)
      nHole: 1,
      limit: 10, // M4.f: kept from applying by holes
      k: 42,
      holeSize: 1,
      period: 40,
      limitRules: ["M4.f"],
    });
    expect(pick(squareRules(gf, 0.28))).toEqual({
      whole: false,
      nShape: 2, // 0.1444 µm² (M4.3)
      nHole: 1,
      limit: 10, // M4.2b, tighter than MSLOT4.1's 30 µm
      k: 36,
      holeSize: 1,
      period: 34,
      limitRules: ["M4.2b"],
    });
    // At the whole square, exactly as before: one-square holes for the slot rule only.
    expect(pick(squareRules(sky, 0.49))).toMatchObject({ whole: true, nShape: 1, period: 5 });
    expect(pick(squareRules(gf, 0.38))).toMatchObject({ whole: true, period: 77 });
    expect(pick(squareRules(ihp, 0.6))).toMatchObject({ whole: true, limit: undefined });
  });
});

describe("the PNG codec", () => {
  it("round-trips RGBA", () => {
    const img = {
      width: 3,
      height: 2,
      data: Uint8Array.from({ length: 24 }, (_, i) => (i * 37) % 256),
    };
    expect(decodePng(encodePng(img))).toEqual(img);
  });

  it("decodes every filter type and RGB without alpha", () => {
    const width = 4;
    const rows = [
      [1, 10, 20, 30, 11, 21, 31, 12, 22, 32, 13, 23, 33],
      [2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
      [3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      [4, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5],
      [0, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0, 1, 2],
    ];
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(width, 0);
    ihdr.writeUInt32BE(rows.length, 4);
    ihdr[8] = 8;
    ihdr[9] = 2;
    const chunk = (type: string, body: Buffer) => {
      const h = Buffer.alloc(8);
      h.writeUInt32BE(body.length, 0);
      h.write(type, 4, "latin1");
      return Buffer.concat([h, body, Buffer.alloc(4)]);
    };
    const png = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk("IHDR", ihdr),
      chunk("IDAT", deflateSync(Buffer.from(rows.flat()))),
      chunk("IEND", Buffer.alloc(0)),
    ]);
    const out = decodePng(png);
    // Row 0, sub filter: 10, 21, 31 accumulate across pixels.
    expect([...out.data.subarray(0, 8)]).toEqual([10, 20, 30, 255, 21, 41, 61, 255]);
    // Row 1, up filter: each byte is the row above plus one.
    expect([...out.data.subarray(16, 20)]).toEqual([11, 21, 31, 255]);
    expect(out.data[4 * 4 * 4 + 3]).toBe(255);
  });
});

describe("GDS", () => {
  it("writes reals as GDSII does and reads them back", () => {
    for (const v of [0.001, 1e-9, 1, 0.5, 90, -12.25, Math.PI])
      expect(readGdsReal(gdsReal(v))).toBeCloseTo(v, 12);
    expect([...gdsReal(1)]).toEqual([0x41, 0x10, 0, 0, 0, 0, 0, 0]);
  });

  it("gives the same bytes for the same shapes in any order, and reads them back", () => {
    const shapes = [
      { layer: 71, datatype: 20, x0: 0, y0: 0, x1: 490, y1: 980 },
      { layer: 235, datatype: 4, x0: 0, y0: 0, x1: 4900, y1: 4900 },
      { layer: 71, datatype: 20, x0: 980, y0: 490, x1: 1470, y1: 980 },
    ];
    const a = writeGds({ name: "L", dbu: 0.001, cells: [{ name: "x_art", shapes }] });
    const b = writeGds({
      name: "L",
      dbu: 0.001,
      cells: [{ name: "x_art", shapes: [...shapes].reverse() }],
    });
    expect(a.equals(b)).toBe(true);
    const lib = readGds(a);
    expect(lib.dbu).toBeCloseTo(0.001, 12);
    expect(lib.nmPerDbu).toBeCloseTo(1, 9);
    expect(topCells(lib)).toEqual(["x_art"]);
    expect(flattenLayer(lib, "x_art", 71, 20).length).toBe(2);
    expect(flattenLayer(lib, "x_art", 235, 4)[0]).toEqual([
      [0, 0],
      [4900, 0],
      [4900, 4900],
      [0, 4900],
    ]);
  });
});

describe("picture to squares", () => {
  it("has exact sines and cosines at quarter turns and is symmetric", () => {
    expect(sinCosDeg(0)).toEqual([0, 1]);
    expect(sinCosDeg(90)).toEqual([1, 0]);
    expect(sinCosDeg(-90)).toEqual([-1, 0]);
    expect(sinCosDeg(180)).toEqual([0, -1]);
    const [s, c] = sinCosDeg(30);
    expect(s).toBeCloseTo(0.5, 15);
    expect(c).toBeCloseTo(Math.sqrt(3) / 2, 15);
  });

  it("makes dark opaque pixels metal, never transparent ones, and swaps on request", () => {
    const r = raster(["##..", "##..", "    ", "#..#"]);
    const s = sample(r, 4, 0);
    expect(
      bitsText({
        bits: toBits(s, { threshold: 128, invert: false, dither: false }),
        columns: 4,
        rows: 4,
      }),
    ).toEqual(["##..", "##..", "....", "#..#"]);
    expect(
      bitsText({
        bits: toBits(s, { threshold: 128, invert: true, dither: false }),
        columns: 4,
        rows: 4,
      }),
    ).toEqual(["..##", "..##", "....", ".##."]);
  });

  it("turns the picture clockwise for a positive angle", () => {
    const r = raster(["#...", "....", "....", "...."]);
    const turned90 = convert(
      r,
      { threshold: 128, invert: false, dither: false, square: 0.5 },
      { x: 0, y: 0, columns: 4, angle: 90 },
    );
    expect(bitsText(turned90)[0]).toBe("...#");
    const back = convert(
      r,
      { threshold: 128, invert: false, dither: false, square: 0.5 },
      { x: 0, y: 0, columns: 4, angle: -90 },
    );
    expect(bitsText(back)[3]).toBe("#...");
  });

  it("dithers a grey picture into a mixture, and the same settings give the same squares", () => {
    const grey = solid(40, 40, 100);
    const conv = { threshold: 128, invert: false, dither: true, square: 0.49 };
    const a = convert(grey, conv, { x: 0, y: 0, columns: 40, angle: 7 });
    const b = convert(grey, conv, { x: 0, y: 0, columns: 40, angle: 7 });
    expect(Buffer.from(a.bits).equals(Buffer.from(b.bits))).toBe(true);
    expect(a.metal).toBeGreaterThan(0.3 * 40 * 40);
    expect(a.metal).toBeLessThan(0.9 * 40 * 40);
    expect(cornerContacts(a.bits, a.columns, a.rows)).toBe(0);
  });

  it("leaves no two squares touching only at a corner, a checkerboard included", () => {
    const board = raster(
      Array.from({ length: 12 }, (_, y) =>
        Array.from({ length: 12 }, (_, x) => ((x + y) % 2 ? "#" : ".")).join(""),
      ),
    );
    const s = convert(
      board,
      { threshold: 128, invert: false, dither: false, square: 0.49 },
      { x: 0, y: 0, columns: 12, angle: 0 },
    );
    expect(cornerContacts(s.bits, s.columns, s.rows)).toBe(0);
    expect(s.filled).toBeGreaterThan(0);
  });

  it("clears squares within a keep-out, and fills corner gaps only outside it", () => {
    const r = solid(20, 10);
    const corridor: NmBox = { x0: 4000, y0: -1000, x1: 5500, y1: 20000 };
    const s = convert(
      r,
      { threshold: 128, invert: false, dither: false, square: 0.5 },
      { x: 0, y: 0, columns: 20, angle: 0 },
      { keepouts: [corridor] },
    );
    for (const rect of s.rects) expect(rect.x1 <= corridor.x0 || rect.x0 >= corridor.x1).toBe(true);
    expect(s.cleared).toBe(3 * 10); // columns 8, 9 and 10 of 0.5 µm touch 4.0–5.5 µm
    const forbidden = forbiddenSquares(s.box, s.columns, s.rows, s.squareNm, [corridor]);
    expect(forbidden.reduce((n, v) => n + v, 0)).toBe(30);
  });

  it("opens holes in solid metal under a slot limit so no 30 µm window is solid", () => {
    const r = solid(100, 100);
    const conv = { threshold: 128, invert: false, dither: false, square: 0.38 };
    const s = convert(r, conv, { x: 0, y: 0, columns: 100, angle: 0 }, { slotLimit: 30 });
    expect(s.holes).toBeGreaterThan(0);
    expect(solidWindows(s.bits, s.columns, s.rows, Math.ceil(30 / 0.38))).toBe(0);
    const none = convert(r, conv, { x: 0, y: 0, columns: 100, angle: 0 });
    expect(solidWindows(none.bits, none.columns, none.rows, Math.ceil(30 / 0.38))).toBeGreaterThan(
      0,
    );
  });

  it("merges runs into rectangles that cover exactly the metal squares", () => {
    const r = raster(["###..#", "###..#", "#....#", "######"]);
    const s = convert(
      r,
      { threshold: 128, invert: false, dither: false, square: 1 },
      { x: 0, y: 0, columns: 6, angle: 0 },
    );
    const covered = new Uint8Array(s.columns * s.rows);
    for (const u of s.runs)
      for (let rr = u.r0; rr < u.r1; rr++)
        for (let c = u.c0; c < u.c1; c++) {
          expect(covered[rr * s.columns + c]).toBe(0);
          covered[rr * s.columns + c] = 1;
        }
    expect(Buffer.from(covered).equals(Buffer.from(s.bits))).toBe(true);
    expect(mergeRuns(s.bits, s.columns, s.rows).length).toBe(s.runs.length);
    expect(s.runs.length).toBeLessThan(s.metal);
  });

  it("keeps a picture's proportions when turned", () => {
    expect(gridSize({ width: 64, height: 48 }, 64, 0)).toEqual({ columns: 64, rows: 48 });
    expect(gridSize({ width: 64, height: 48 }, 48, 90)).toEqual({ columns: 48, rows: 64 });
  });
});

describe("free space from the last harden", () => {
  const def = (id: string, layer: string) =>
    parseDefLayer(readFileSync(new URL(`def/${id}.def`, FIX), "utf8"), layer);

  it("reads the die, the power stripes on the art layer and the pins", () => {
    const d = def("sky", "met4");
    expect(d.die).toEqual({ x0: 0, y0: 0, x1: 161000, y1: 111520 });
    expect(d.stripes).toHaveLength(8);
    expect(d.stripes).toContainEqual({ x0: 57150, y0: 2480, x1: 58750, y1: 109040 });
    expect(d.pins.filter((p) => p.name === "clk")).toHaveLength(1);
    const g = def("gf", "Metal4");
    expect(g.units).toBe(2000);
    expect(g.die.x1).toBe(346640);
    expect(def("ihp", "Metal4").stripes.length).toBeGreaterThan(0);
  });

  it("keeps the corridors, the pin band and a margin out of reach, and finds the largest gap", () => {
    const d = def("sky", "met4");
    const s = digitalSpace(d, { spacingNm: 400, marginNm: 200, pinBandNm: 10000, source: "x" });
    expect(s.room).toEqual({ x0: 600, y0: 600, x1: 160400, y1: 101520 });
    const gap = largestGap(s);
    expect(gap).toBeDefined();
    // Between the stripe pairs, each corridor twice the spacing plus the margin, because the power
    // generator bloats both the stripe and the obstruction by it: 23.18 + 1.0 to 57.15 - 1.0 µm.
    expect((gap as NmBox).x1 - (gap as NmBox).x0).toBe(57150 - 1000 - (23180 + 1000));
    // A stripe a harden cut short still keeps its corridor the die's full height.
    const cut = { ...d, stripes: d.stripes.map((st, i) => (i === 0 ? { ...st, y0: 89440 } : st)) };
    const sc = digitalSpace(cut, { spacingNm: 400, marginNm: 200, pinBandNm: 10000, source: "x" });
    expect(sc.keepouts[0]).toMatchObject({ y0: d.die.y0 - 1000, y1: d.die.y1 + 1000 });
    // The pins keep one spacing and the margin.
    const pin = d.pins[0] as NmBox;
    const want = [pin.x0 - 600, pin.y0 - 600, pin.x1 + 600, pin.y1 + 600];
    expect(s.keepouts.some((k) => [k.x0, k.y0, k.x1, k.y1].join() === want.join())).toBe(true);
  });

  it("fits a picture's proportions in a rectangle, centred on the grid", () => {
    const f = fitInside({ x0: 0, y0: 0, x1: 10000, y1: 5000 }, 490, 5, (c) =>
      Math.round((c * 3) / 4),
    );
    expect(f).toBeDefined();
    const fit = f as NonNullable<typeof f>;
    expect(Math.round((fit.columns * 3) / 4) * 490).toBeLessThanOrEqual(5000);
    expect(fit.x % 5).toBe(0);
  });
});

describe("the instant check and placing", () => {
  const d = parseDefLayer(readFileSync(new URL("def/sky.def", FIX), "utf8"), "met4");
  const space = digitalSpace(d, { spacingNm: 400, marginNm: 200, pinBandNm: 10000, source: "x" });
  const pic = raster([
    "..####..",
    ".#....#.",
    "#.#..#.#",
    "#......#",
    "#.#..#.#",
    "#..##..#",
    ".#....#.",
    "..####..",
  ]);
  const model = (): ArtModel => ({
    raster: pic,
    conversion: defaultConversion(sky),
    placement: { x: 0, y: 0, columns: 40, angle: 0, fit: "gap" as const },
    pdk: sky,
    space,
    gridNm: 5,
  });

  it("first placement: the largest gap, the art whole and centred; whole space spans stripes", () => {
    const m = model();
    m.placement = fitted(m, "gap");
    const s = shapesOf(m);
    expect(s.cleared).toBe(0);
    expect(checkArt(s, sky, space).state).toBe("fits");
    m.placement = fitted(m, "whole");
    const w = shapesOf(m);
    const st = checkArt(w, sky, space);
    expect(st.state).toBe("cleared");
    expect(st.line).toMatch(/Power lines pass through the art/);
    expect(st.legal).toBe(true);
  });

  it("says when the art is outside the tile, over the pin band, or free space is unknown", () => {
    const m = model();
    m.placement = fitted(m, "gap");
    m.placement = { ...m.placement, x: 150 };
    expect(checkArt(shapesOf(m), sky, space).state).toBe("outside");
    const g = fitted(model(), "gap");
    const h = placedBox(m, g);
    m.placement = { ...g, y: (105000 - (h.y1 - h.y0)) / 1000 }; // top at 105 µm, in the band
    expect(checkArt(shapesOf(m), sky, space).state).toBe("covers");
    expect(checkArt(shapesOf(model()), sky, undefined).state).toBe("unknown");
  });

  it("moves by squares, resizes and turns about the centre, and takes exact values on the grid", () => {
    const m = model();
    m.placement = fitted(m, "gap");
    const before = placedBox(m, m.placement);
    const right = moved(m, 1, 0);
    expect(Math.round(right.x * 1000) - before.x0).toBe(300);
    const bigger = resized(m, 10);
    const after = placedBox(m, bigger);
    expect(Math.abs((after.x0 + after.x1) / 2 - (before.x0 + before.x1) / 2)).toBeLessThanOrEqual(
      5,
    );
    expect(bigger.columns).toBe(m.placement.columns + 10);
    const t = turned(m, 15);
    expect(t.angle).toBe(15);
    expect(turned({ ...m, placement: { ...m.placement, angle: 175 } }, 15).angle).toBe(-170);
    const e = exact(m, { x: 10.003, y: 20.0071, width: 20, angle: -30 });
    expect(e.x).toBe(10);
    expect(e.y).toBe(20.005);
    expect(e.columns).toBe(Math.floor(20000 / 300));
  });
});

describe("the macro's files", () => {
  const d = parseDefLayer(readFileSync(new URL("def/sky.def", FIX), "utf8"), "met4");
  const space = digitalSpace(d, { spacingNm: 400, marginNm: 200, pinBandNm: 10000, source: "x" });
  const s = convert(
    solid(100, 30),
    { threshold: 128, invert: false, dither: false, square: 0.49 },
    { x: 30, y: 20, columns: 100, angle: 0 },
    { keepouts: space.keepouts },
  );

  it("puts obstructions over the art on each side of a stripe, never across one", () => {
    const obs = obstructions(s, space.keepouts);
    expect(obs.length).toBeGreaterThanOrEqual(2);
    for (const o of obs)
      for (const k of space.keepouts)
        expect(o.x1 <= k.x0 || o.x0 >= k.x1 || o.y1 <= k.y0 || o.y0 >= k.y1).toBe(true);
    const lef = artLef("tt_um_x_art", s, sky, space.keepouts);
    expect(lef).toMatch(/CLASS COVER ;/);
    expect(lef).toMatch(/LAYER met4 ;/);
    expect(lef).toMatch(/SIZE 49\.000 BY 14\.700 ;/);
  });

  it("covers every square when the box reaches into the pin band, where only the pins are keep-outs (audit review, 2026-12-03)", () => {
    // Apply accepts art whose metal is inside the free space while its box (white rows on top)
    // reaches into the pin band. The pins' keep-outs do not run the box's height: they must not
    // cut the art under them out of the obstructions, or the router takes the art layer down from
    // the pin onto the art (hardens on sky130A, ihp-sg13cmos5l and gf180mcuD failed Magic DRC).
    const band = digitalSpace(d, { spacingNm: 400, marginNm: 200, pinBandNm: 5000, source: "x" });
    const W = 300;
    const T = 8;
    const R = 20;
    const rgba = new Uint8Array(W * (T + R) * 4).fill(255);
    for (let y = T; y < T + R; y++)
      for (let x = 0; x < W; x += 2) rgba.fill(0, (y * W + x) * 4, (y * W + x) * 4 + 3);
    const comb = { width: W, height: T + R, rgba };
    const c = convert(
      comb,
      { threshold: 128, invert: false, dither: false, square: 0.49 },
      { x: (band.room.x0 + 1000) / 1000, y: (band.room.y1 - R * 490) / 1000, columns: W, angle: 0 },
      { keepouts: band.keepouts },
    );
    const pinBand = band.pinBand as NmBox;
    expect(c.box.y1).toBeGreaterThan(pinBand.y0);
    expect(Math.max(...c.rects.map((r) => r.y1))).toBeLessThanOrEqual(band.room.y1);
    const crossed = band.keepouts.filter(
      (k) => k.x0 < c.box.x1 && c.box.x0 < k.x1 && k.y0 < c.box.y1 && c.box.y0 < k.y1,
    );
    expect(crossed.some((k) => k.y0 > c.box.y0)).toBe(true); // a pin's keep-out, not a corridor
    const obs = obstructions(c, band.keepouts);
    const uncovered = c.rects.filter(
      (r) => !obs.some((o) => o.x0 <= r.x0 && o.y0 <= r.y0 && o.x1 >= r.x1 && o.y1 >= r.y1),
    );
    expect(uncovered).toEqual([]);
    for (const o of obs)
      for (const k of band.keepouts)
        expect(o.x1 <= k.x0 || o.x0 >= k.x1 || o.y1 <= k.y0 || o.y0 >= k.y1).toBe(true);
  });

  it("writes the GDS with the art from the origin and a prBoundary over its box", () => {
    const lib = readGds(artGds("tt_um_x_art", s, sky));
    const boundary = flattenLayer(lib, "tt_um_x_art", 235, 4);
    expect(boundary).toHaveLength(1);
    expect(boundary[0]?.[2]).toEqual([49000, 14700]);
    expect(flattenLayer(lib, "tt_um_x_art", 71, 20)).toHaveLength(s.rects.length);
  });

  it("writes a Magic cell in 5 nm units with metal4 rectangles", () => {
    const mag = artMag(s, "metal4", "sky130A");
    expect(mag.split("\n").slice(0, 3)).toEqual(["magic", "tech sky130A", "magscale 1 2"]);
    expect(mag).toMatch(/<< metal4 >>\nrect 0 /);
  });

  it("analog free space keeps the layout's own metal out", () => {
    const a = analogSpace(
      { x0: 0, y0: 0, x1: 160000, y1: 225000 },
      [{ x0: 1000, y0: 500, x1: 3000, y1: 220000 }],
      {
        spacingNm: 400,
        marginNm: 200,
        source: "gds",
      },
    );
    expect(a.keepouts[0]).toEqual({ x0: 400, y0: -100, x1: 3600, y1: 220600 });
    expect(a.keepoutKind).toBe("layout");
  });
});

describe("the real check's reports", () => {
  it("reads precheck's Magic report", () => {
    const f = parseMagicReport(readFileSync(new URL("reports/sky-bad-magic_drc.txt", FIX), "utf8"));
    expect(f.map((x) => x.rule)).toEqual([
      "Metal4 width < 0.3um (met4.1)",
      "Metal4 spacing < 0.3um (met4.2)",
    ]);
    expect(f.reduce((n, x) => n + x.count, 0)).toBe(45);
  });

  it("reads KLayout's report databases", () => {
    const sky = parseRdb(readFileSync(new URL("reports/sky-bad-beol.xml", FIX), "utf8"));
    expect(sky.reduce((n, x) => n + x.count, 0)).toBe(36);
    const gfr = parseRdb(readFileSync(new URL("reports/gf-corner.xml", FIX), "utf8"));
    expect(gfr.map((x) => x.rule).sort()).toEqual(["M4.1", "M4.2a"]);
  });
});

describe("artLayer viewport clipping", () => {
  it("clips the allocated layer image to the viewport region and returns undefined when off-screen", () => {
    const region = { left: 40, right: 50, bottom: 40, top: 50, width: 100, height: 100 };
    const hugeBox = { x0: 0, y0: 0, x1: 200_000, y1: 200_000 };
    const layer = artLayer(
      region,
      { rects: [{ x0: 42_000, y0: 42_000, x1: 48_000, y1: 48_000 }] },
      "faint",
      "dark",
      hugeBox,
    );
    expect(layer).toBeDefined();
    expect(layer?.x).toBeGreaterThanOrEqual(0);
    expect(layer?.y).toBeGreaterThanOrEqual(0);
    expect(layer?.image.width).toBeLessThanOrEqual(region.width);
    expect(layer?.image.height).toBeLessThanOrEqual(region.height);

    const offscreen = artLayer(
      region,
      { rects: [{ x0: 0, y0: 0, x1: 10_000, y1: 10_000 }] },
      "faint",
      "dark",
      { x0: 0, y0: 0, x1: 10_000, y1: 10_000 },
    );
    expect(offscreen).toBeUndefined();
  });
});
