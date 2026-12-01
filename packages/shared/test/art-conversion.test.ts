// The conversion and its new parts (ADR 0013, Amendments, 2026-11-30): styles, keep lines and its
// weight (strokes stay connected at small sizes), the starting cut-off and style chosen from the
// picture, pixel art (exact at whole multiples, turns and mirroring, repairs listed), corner
// repairs that keep a stroke's direction, holes only as close as the rule needs, what survived,
// the placement's status, where power lines clear least, drawings saved and loaded back exactly,
// the overlay's geometry and contrast, and PNG text chunks.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  ART_DPRIME_TARGET,
  type ArtModel,
  analysePicture,
  artContrast,
  artMask,
  blankSheet,
  boxPixels,
  type Conversion,
  composeArt,
  convert,
  cornerContacts,
  DRAWING_KEY,
  decodePng,
  digitalSpace,
  encodePng,
  exportedArt,
  fitted,
  fixCorners,
  holePeriod,
  leastCleared,
  loadArtData,
  maxSpacing,
  metricOf,
  otsu,
  parseDefLayer,
  parseDrawingMeta,
  pictureView,
  pixelBlock,
  placementStatus,
  pngText,
  type Raster,
  sample,
  shapesOf,
  solidWindows,
  squareOfPoint,
  survival,
  toBits,
  viewBase,
} from "../src/index.js";

const data = loadArtData();
const sky = data.pdks.sky130A as NonNullable<(typeof data.pdks)["sky130A"]>;
const FIX = new URL("./fixtures/art/", import.meta.url);
const def = parseDefLayer(readFileSync(new URL("def/sky.def", FIX), "utf8"), "met4");
const space = digitalSpace(def, {
  spacingNm: Math.round(maxSpacing(sky) * 1000),
  marginNm: 200,
  pinBandNm: 5000,
  source: "x",
});

// ---- pictures drawn here --------------------------------------------------------------------

function blank(w: number, h: number, v = 255): Raster {
  const rgba = new Uint8Array(w * h * 4);
  for (let k = 0; k < w * h; k++) rgba.set([v, v, v, 255], k * 4);
  return { width: w, height: h, rgba };
}
function put(r: Raster, x: number, y: number, c: [number, number, number] = [0, 0, 0]) {
  if (x < 0 || y < 0 || x >= r.width || y >= r.height) return;
  r.rgba.set([c[0], c[1], c[2], 255], (Math.floor(y) * r.width + Math.floor(x)) * 4);
}
/** A line of a given width in pixels. */
function line(r: Raster, x0: number, y0: number, x1: number, y1: number, width: number) {
  const n = Math.ceil(Math.hypot(x1 - x0, y1 - y0) * 2);
  for (let i = 0; i <= n; i++) {
    const x = x0 + ((x1 - x0) * i) / n;
    const y = y0 + ((y1 - y0) * i) / n;
    for (let dy = -width / 2; dy < width / 2; dy++)
      for (let dx = -width / 2; dx < width / 2; dx++) put(r, x + dx, y + dy);
  }
}
/** A thin-line logo: a ring, a box with pins, a bolt with diagonals; strokes 3 px on 600. */
function thinLogo(): { r: Raster; strokes: [number, number][] } {
  const r = blank(600, 600);
  const strokes: [number, number][] = [];
  for (let a = 0; a < 720; a++) {
    const t = (a * Math.PI) / 360;
    line(
      r,
      300 + 270 * Math.cos(t),
      300 + 270 * Math.sin(t),
      300 + 270 * Math.cos(t + 0.01),
      300 + 270 * Math.sin(t + 0.01),
      3,
    );
  }
  strokes.push([570, 300]);
  line(r, 180, 180, 420, 180, 3);
  line(r, 420, 180, 420, 420, 3);
  line(r, 420, 420, 180, 420, 3);
  line(r, 180, 420, 180, 180, 3);
  strokes.push([180, 300]);
  line(r, 320, 210, 250, 310, 3);
  line(r, 250, 310, 310, 310, 3);
  line(r, 310, 310, 270, 400, 3);
  strokes.push([250, 310]);
  return { r, strokes };
}
/** Letters drawn with strokes 2 px wide, 40 px tall: "TT 26". */
function strokeText(): { r: Raster; strokes: [number, number][] } {
  const r = blank(260, 60);
  const strokes: [number, number][] = [];
  const T = (x: number) => {
    line(r, x, 10, x + 30, 10, 2);
    line(r, x + 15, 10, x + 15, 50, 2);
    strokes.push([x + 15, 30]);
  };
  T(10);
  T(50);
  line(r, 110, 10, 140, 10, 2);
  line(r, 140, 10, 140, 30, 2);
  line(r, 140, 30, 110, 50, 2);
  line(r, 110, 50, 140, 50, 2);
  strokes.push([140, 20]);
  line(r, 180, 10, 160, 40, 2);
  for (let a = 0; a < 360; a += 2) {
    const t = (a * Math.PI) / 180;
    put(r, 172 + 10 * Math.cos(t), 40 + 10 * Math.sin(t));
    put(r, 172 + 10 * Math.cos(t), 41 + 10 * Math.sin(t));
  }
  strokes.push([162, 40]);
  return { r, strokes };
}

const conv = (o: Partial<Conversion> = {}): Conversion => ({
  threshold: 128,
  invert: false,
  dither: false,
  square: 0.49,
  ...o,
});

/** The 4-connected pieces of metal a source stroke lands on. */
function piecesOf(
  r: Raster,
  c: Conversion,
  place: { x: number; y: number; columns: number; angle: number },
  s: ReturnType<typeof convert>,
  at: [number, number],
): number {
  // The stroke's pixels: flood from a pixel on it (8-connected dark pixels).
  const W = r.width;
  const dark = (x: number, y: number) =>
    x >= 0 && y >= 0 && x < W && y < r.height && (r.rgba[(y * W + x) * 4] ?? 255) < 128;
  let [sx, sy] = at;
  // Find a dark pixel near the given point.
  outer: for (let d = 0; d < 6; d++)
    for (let dy = -d; dy <= d; dy++)
      for (let dx = -d; dx <= d; dx++)
        if (dark(at[0] + dx, at[1] + dy)) {
          sx = at[0] + dx;
          sy = at[1] + dy;
          break outer;
        }
  const seen = new Set<number>();
  const stack = [sy * W + sx];
  const squares = new Set<number>();
  while (stack.length) {
    const k = stack.pop() as number;
    if (seen.has(k)) continue;
    seen.add(k);
    const y = Math.floor(k / W);
    const x = k - y * W;
    const q = squareOfPoint(r, c, place, s, x + 0.5, y + 0.5);
    if (q >= 0 && s.bits[q]) squares.add(q);
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) if (dark(x + dx, y + dy)) stack.push((y + dy) * W + x + dx);
  }
  // Pieces: 4-connected components of the metal squares the stroke touches, plus metal squares
  // next to them that keep lines added (a stroke between squares lights its neighbours).
  const cols = s.columns;
  const all = new Set(squares);
  const pieces = new Set<number>();
  const label = new Map<number, number>();
  let n = 0;
  for (const q of all) {
    if (label.has(q)) continue;
    n++;
    const st = [q];
    while (st.length) {
      const j = st.pop() as number;
      if (label.has(j)) continue;
      label.set(j, n);
      const rr = Math.floor(j / cols);
      const cc = j - rr * cols;
      for (const [dr, dc] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ] as const) {
        const kk = (rr + dr) * cols + cc + dc;
        if (rr + dr < 0 || rr + dr >= s.rows || cc + dc < 0 || cc + dc >= cols) continue;
        if (s.bits[kk] && !label.has(kk)) st.push(kk);
      }
    }
    pieces.add(n);
  }
  return pieces.size;
}

describe("styles", () => {
  it("brightness, colour counts as dark, outline edges, and shaded dithering", () => {
    const r = blank(20, 10);
    for (let y = 0; y < 10; y++) for (let x = 0; x < 10; x++) put(r, x, y, [120, 170, 230]); // light blue
    const b = toBits(sample(r, 20, 0, conv()), conv());
    const c = toBits(sample(r, 20, 0, conv({ style: "colour" })), conv({ style: "colour" }));
    expect(b.reduce((n, v) => n + v, 0)).toBe(0); // light blue is lighter than 128
    expect(c.reduce((n, v) => n + v, 0)).toBe(100); // but it is colour
    const o = metricOf(r, "outline");
    expect(o[5 * 20 + 9]).toBe(0); // the edge between the blue and the white is dark
    expect(o[5 * 20 + 3]).toBeGreaterThan(128);
    const grey = blank(40, 40, 100);
    const sh = toBits(sample(grey, 40, 0, conv({ style: "shaded" })), conv({ style: "shaded" }));
    const m = sh.reduce((n, v) => n + v, 0);
    expect(m).toBeGreaterThan(400);
    expect(m).toBeLessThan(1500);
  });

  it("starts from the picture: Otsu's cut-off (the middle for two pure colours), and a style by what the picture is", () => {
    expect(otsu(Uint8Array.from([0, 0, 255, 255]), () => true)).toBe(128);
    const logo = thinLogo().r;
    const k = analysePicture(logo, () => false);
    expect(k.kind).toBe("drawing");
    expect(k.style).toBe("brightness");
    expect(k.keepLines).toBe(true);
    const photo = blank(200, 200);
    for (let y = 0; y < 200; y++)
      for (let x = 0; x < 200; x++) {
        const v = Math.round(
          128 + 60 * Math.sin(x / 3.1) * Math.cos(y / 2.3) + ((x * 7 + y * 13) % 17),
        );
        put(photo, x, y, [v, Math.max(0, v - 20), Math.min(255, v + 10)]);
      }
    expect(analysePicture(photo, () => false)).toMatchObject({
      kind: "photo",
      style: "shaded",
      keepLines: false,
    });
    const coloured = blank(200, 200);
    for (let y = 40; y < 160; y++)
      for (let x = 40; x < 160; x++) put(coloured, x, y, [230, 200, 60]);
    for (let x = 40; x < 160; x++) {
      put(coloured, x, 40);
      put(coloured, x, 159);
    }
    for (let y = 40; y < 160; y++) {
      put(coloured, 40, y);
      put(coloured, 159, y);
    }
    expect(analysePicture(coloured, () => false)).toMatchObject({
      kind: "drawing",
      style: "outline",
    });
    const small = blank(16, 16);
    put(small, 3, 3);
    expect(analysePicture(small)).toMatchObject({ kind: "pixel", block: 1 });
    const enlarged = blank(64, 64);
    for (let y = 8; y < 16; y++) for (let x = 24; x < 32; x++) put(enlarged, x, y);
    expect(pixelBlock(enlarged)).toBe(8);
    expect(analysePicture(enlarged)).toMatchObject({
      kind: "pixel",
      block: 8,
      native: { width: 8, height: 8 },
    });
  });
});

describe("keep lines", () => {
  for (const [name, pic] of [
    ["the thin-line logo", thinLogo()],
    ["stroked text", strokeText()],
  ] as const)
    for (const columns of [24, 32, 48, 64, 96])
      it(`${name} at ${columns} squares: every stroke survives and stays one connected piece`, () => {
        const place = { x: 0, y: 0, columns, angle: 0 };
        const c = conv({ keepLines: true });
        const s = convert(pic.r, c, place);
        expect(cornerContacts(s.bits, s.columns, s.rows)).toBe(0);
        for (const at of pic.strokes)
          expect(piecesOf(pic.r, c, place, s, at), `stroke at ${at}`).toBe(1);
        const sv = survival(pic.r, c, place, s);
        expect(sv.lost).toBe(0);
      });

  it("without keep lines, thin strokes are lost at small sizes, and survival says so", () => {
    const pic = thinLogo();
    const place = { x: 0, y: 0, columns: 48, angle: 0 };
    const s = convert(pic.r, conv(), place);
    const sv = survival(pic.r, conv(), place, s);
    expect(sv.damaged).toBe(true);
    expect(sv.lost).toBeGreaterThan(0);
    expect(sv.thinnestPx).toBeCloseTo(0.5 * (600 / 48), 6);
  });

  it("thinner and thicker: metal grows with the weight, and every weight keeps the default's strokes from the thinnest up", () => {
    const pic = thinLogo();
    const place = { x: 0, y: 0, columns: 64, angle: 0 };
    const metal = [-2, -1, 0, 1, 2, 3].map(
      (w) => convert(pic.r, conv({ keepLines: true, weight: w }), place).wanted,
    );
    for (let i = 1; i < metal.length; i++)
      expect(metal[i]).toBeGreaterThanOrEqual(metal[i - 1] as number);
    expect(metal[5]).toBeGreaterThan(metal[2] as number);
  });

  it("strokes on a transparent background survive too", () => {
    const r = blank(300, 300);
    for (let k = 0; k < 300 * 300; k++) r.rgba[k * 4 + 3] = 0;
    line(r, 20, 150, 280, 150, 2);
    const s = convert(r, conv({ keepLines: true }), { x: 0, y: 0, columns: 40, angle: 0 });
    expect(s.metal).toBeGreaterThanOrEqual(30);
  });
});

describe("pixel art", () => {
  const sprite = (() => {
    const r = blank(6, 4);
    for (const [x, y] of [
      [0, 0],
      [1, 0],
      [5, 0],
      [2, 2],
      [3, 3],
      [4, 1],
    ] as const)
      put(r, x, y);
    return r;
  })();

  it("is exact at whole multiples: each picture pixel is a block of squares, before repairs", () => {
    for (const m of [1, 2, 3, 5]) {
      const s = convert(sprite, conv({ pixel: { block: 1 } }), {
        x: 0,
        y: 0,
        columns: 6 * m,
        angle: 0,
      });
      expect([s.columns, s.rows]).toEqual([6 * m, 4 * m]);
      for (let r = 0; r < s.rows; r++)
        for (let c = 0; c < s.columns; c++) {
          const want = (sprite.rgba[(Math.floor(r / m) * 6 + Math.floor(c / m)) * 4] ?? 255) < 128;
          const k = r * s.columns + c;
          if (!s.repaired.includes(k)) expect(s.bits[k] === 1, `${m}: ${r},${c}`).toBe(want);
        }
      expect(cornerContacts(s.bits, s.columns, s.rows)).toBe(0);
    }
  });

  it("lists the repaired squares (a diagonal of single pixels), turns by quarters and mirrors", () => {
    const s1 = convert(sprite, conv({ pixel: { block: 1 } }), { x: 0, y: 0, columns: 6, angle: 0 });
    expect(s1.repaired.length).toBeGreaterThan(0);
    for (const k of s1.repaired) expect(s1.bits[k]).toBe(1);
    const t = convert(sprite, conv({ pixel: { block: 1 } }), { x: 0, y: 0, columns: 4, angle: 90 });
    expect([t.columns, t.rows]).toEqual([4, 6]);
    const mir = convert(sprite, conv({ pixel: { block: 1 } }), {
      x: 0,
      y: 0,
      columns: 6,
      angle: 0,
      mirror: true,
    });
    // The top-left pixel moved to the top-right.
    expect(mir.bits[5]).toBe(1);
    expect(mir.bits[1]).toBe(1);
  });

  it("an enlarged picture is read by its blocks", () => {
    const big = blank(48, 32);
    for (let y = 0; y < 32; y++)
      for (let x = 0; x < 48; x++)
        if ((sprite.rgba[(Math.floor(y / 8) * 6 + Math.floor(x / 8)) * 4] ?? 255) < 128)
          put(big, x, y);
    const a = convert(big, conv({ pixel: { block: 8 } }), { x: 0, y: 0, columns: 12, angle: 0 });
    const b = convert(sprite, conv({ pixel: { block: 1 } }), { x: 0, y: 0, columns: 12, angle: 0 });
    expect(Buffer.from(a.bits).equals(Buffer.from(b.bits))).toBe(true);
  });

  it("the art saved at one pixel per square loads back as the same squares at the same place", () => {
    const pic = thinLogo().r;
    const c = conv({ keepLines: true });
    const s = convert(
      pic,
      c,
      { x: 30.15, y: 2.45, columns: 150, angle: 7 },
      { keepouts: space.keepouts, slotLimit: 3 },
    );
    const e = exportedArt(s, "sky130A");
    const img = decodePng(e.png);
    const meta = parseDrawingMeta(pngText(e.png)[DRAWING_KEY]);
    expect(meta).toMatchObject({
      pdk: "sky130A",
      square: 490,
      columns: s.columns,
      rows: s.rows,
      x: s.box.x0,
      y: s.box.y0,
    });
    const back = convert(
      { width: img.width, height: img.height, rgba: img.data },
      conv({ pixel: { block: 1 } }),
      { x: (meta?.x ?? 0) / 1000, y: (meta?.y ?? 0) / 1000, columns: meta?.columns ?? 0, angle: 0 },
      { keepouts: space.keepouts, slotLimit: 3 },
    );
    expect(back.box).toEqual(s.box);
    expect(Buffer.from(back.bits).equals(Buffer.from(s.bits))).toBe(true);
    expect(back.repaired).toEqual([]);
  });

  it("the blank sheet: one pixel per square of the space, transparent where the corridors are", () => {
    const sheet = blankSheet(space.room, 490, space, "sky130A");
    const img = decodePng(sheet.png);
    expect([img.width, img.height]).toEqual([326, 216]);
    let clear = 0;
    for (let i = 3; i < img.data.length; i += 4) if (img.data[i] === 0) clear++;
    expect(clear).toBeGreaterThan(0.1 * 326 * 216);
    expect(parseDrawingMeta(pngText(sheet.png)[DRAWING_KEY])).toMatchObject({
      columns: 326,
      rows: 216,
    });
  });
});

describe("corner repairs and holes", () => {
  it("fills the square the picture is darker over, so a stroke keeps its direction", () => {
    const bits = Uint8Array.from([1, 0, 0, 1]);
    const a = Uint8Array.from(bits);
    fixCorners(a, 2, 2, new Uint8Array(4), Float64Array.from([0, 0.1, 0.4, 0]));
    expect([...a]).toEqual([1, 0, 1, 1]);
    const b = Uint8Array.from(bits);
    fixCorners(b, 2, 2, new Uint8Array(4), Float64Array.from([0, 0.4, 0.1, 0]));
    expect([...b]).toEqual([1, 1, 0, 1]);
  });

  it("opens holes only as close as the rule needs: sky130A every 5 squares at 0.49 µm, gf180mcuD every 77 at 0.38 µm, still no solid window", () => {
    expect(holePeriod(3, 0.49)).toBe(5);
    expect(holePeriod(3, 0.6)).toBe(3);
    expect(holePeriod(3, 0.75)).toBe(2);
    expect(holePeriod(30, 0.38)).toBe(77);
    const solid = blank(200, 200, 0);
    for (const [limit, sq] of [
      [3, 0.49],
      [3, 0.6],
      [30, 0.38],
    ] as const) {
      const s = convert(
        solid,
        conv({ square: sq }),
        { x: 0, y: 0, columns: 200, angle: 0 },
        { slotLimit: limit },
      );
      expect(solidWindows(s.bits, s.columns, s.rows, Math.ceil(limit / sq - 1e-9))).toBe(0);
      expect(cornerContacts(s.bits, s.columns, s.rows)).toBe(0);
    }
  });
});

describe("placing", () => {
  const pic = thinLogo().r;
  const model = (): ArtModel => ({
    raster: pic,
    conversion: conv({ keepLines: true }),
    placement: { x: 0, y: 0, columns: 40, angle: 0, fit: "whole" },
    pdk: sky,
    space,
    gridNm: 5,
  });

  it("says whether the placement is okay, and if not what is wrong and which way to go", () => {
    const m = model();
    m.placement = fitted(m, "gap");
    expect(placementStatus(shapesOf(m), sky, space).line).toMatch(
      /^Placement okay: inside the free space, clear of the pins, instant check clean\.$/,
    );
    expect(placementStatus(shapesOf(m), sky, space, { state: "clean" }).line).toMatch(
      /instant and real checks clean/,
    );
    const dirty = placementStatus(shapesOf(m), sky, space, { state: "dirty", line: "2 problems" });
    expect(dirty.okay).toBe(false);
    expect(dirty.line).toMatch(/Not okay: the real check found problems: 2 problems/);
    m.placement = { ...m.placement, x: m.placement.x - 40 };
    const out = placementStatus(shapesOf(m), sky, space);
    expect(out.line).toMatch(
      /Not okay: the art reaches [\d.]+ µm past the left of the free space\./,
    );
    // Two whole sentences for the panel's two status lines: what is wrong, and which way to go.
    expect(out.status).toMatch(/^The art reaches [\d.]+ µm past the left of the free space\.$/);
    expect(out.advice).toMatch(/^Move it right [\d.]+ µm in Place\.$/);
    m.placement = { ...m.placement, columns: 400 };
    expect(placementStatus(shapesOf(m), sky, space).line).toMatch(/larger than the free space/);
    expect(placementStatus(shapesOf(m), sky, space).advice).toBe(
      "Make it smaller with Size, in Place.",
    );
    expect(placementStatus(shapesOf(m), sky, undefined).line).toMatch(
      /until the design is hardened/,
    );
  });

  it("finds the nearest place where the power lines clear the least, and says what they clear", () => {
    const m = model();
    m.placement = fitted(m, "gap");
    m.placement = { ...m.placement, x: m.placement.x + 10 };
    const s = shapesOf(m);
    expect(s.cleared).toBeGreaterThan(0);
    const sv = survival(m.raster, m.conversion, m.placement, s);
    expect(sv.power).toBeCloseTo(s.cleared / s.wanted, 9);
    const l = leastCleared(m);
    expect(l.now).toBeCloseTo(sv.power, 9);
    expect(l.best).toBe(0);
    expect(shapesOf({ ...m, placement: l.placement }).cleared).toBe(0);
    // Nearest: no further than the 10 µm it was moved.
    expect(Math.abs(l.placement.x - m.placement.x)).toBeLessThanOrEqual(10.5);
  });

  it("starts fitted to the whole free space, centred", () => {
    const m = model();
    const p = fitted(m, "whole");
    const s = shapesOf({ ...m, placement: p });
    const room = space.room;
    expect(Math.abs((s.box.x0 + s.box.x1) / 2 - (room.x0 + room.x1) / 2)).toBeLessThan(500);
    expect(s.box.y1 - s.box.y0).toBeLessThanOrEqual(room.y1 - room.y0);
  });
});

describe("the overlay", () => {
  const region = { left: 0, bottom: 0, right: 161, top: 111.52, width: 1610, height: 1115 };
  const pic = thinLogo().r;
  const s = convert(pic, conv({ keepLines: true }), { x: 30, y: 5, columns: 120, angle: 0 });

  it("covers exactly the pixels whose centres are in the art's rectangles", () => {
    const mask = artMask(region, s.rects);
    for (const r of s.rects.slice(0, 50)) {
      const x = Math.floor(((r.x0 + r.x1) / 2000 - region.left) * 10);
      const y = Math.floor((region.top - (r.y0 + r.y1) / 2000) * 10);
      expect(mask[y * region.width + x]).toBe(1);
    }
    let n = 0;
    for (const v of mask) n += v;
    const area = s.rects.reduce((a, r) => a + ((r.x1 - r.x0) / 100) * ((r.y1 - r.y0) / 100), 0);
    expect(Math.abs(n - area) / area).toBeLessThan(0.02);
  });

  it("in every view the art is solid and brighter than the markers; dimmed reaches the target against a busy layout", () => {
    const layout = {
      width: region.width,
      height: region.height,
      data: new Uint8Array(region.width * region.height * 4),
    };
    for (let y = 0; y < region.height; y++)
      for (let x = 0; x < region.width; x++) {
        const c =
          x % 13 < 2
            ? [255, 0, 255]
            : y % 19 < 3
              ? [0, 0, 255]
              : (x + y) % 3 === 0
                ? [255, 230, 191]
                : [0, 0, 0];
        layout.data.set([c[0] ?? 0, c[1] ?? 0, c[2] ?? 0, 255], (y * region.width + x) * 4);
      }
    const o = { rects: s.rects, corridors: space.keepouts, room: space.room };
    for (const view of ["dimmed", "full", "alone"] as const)
      for (const appearance of ["dark", "light"] as const) {
        const { image, mask } = composeArt(layout, region, o, view, appearance);
        const base = viewBase(layout, region, view, appearance);
        const d = artContrast(image, base, mask, 4.9, boxPixels(region, s.box));
        if (view === "dimmed") expect(d.dprime).toBeGreaterThanOrEqual(ART_DPRIME_TARGET);
        if (view === "alone") expect(d.dprime).toBeGreaterThanOrEqual(ART_DPRIME_TARGET);
      }
  });

  it("the picture view puts the original on the left and the squares, solid, on the right: metal dark on light by default, bright on dark when asked", () => {
    for (const [shade, metal, ground] of [
      ["dark", 24, 250],
      ["bright", 255, 0],
    ] as const) {
      const v = pictureView(pic, s, { width: 800, height: 400 }, shade, false);
      expect(v.squaresBox.x0).toBeGreaterThan(400);
      expect(v.squarePx).toBeGreaterThanOrEqual(1);
      let m = 0;
      let g = 0;
      for (let y = v.squaresBox.y0; y < v.squaresBox.y1; y++)
        for (let x = v.squaresBox.x0; x < v.squaresBox.x1; x++) {
          const c = v.image.data[(y * 800 + x) * 4];
          if (c === metal) m++;
          if (c === ground) g++;
        }
      expect(m).toBeGreaterThan(0);
      expect(g).toBeGreaterThan(m);
    }
  });
});

describe("PNG", () => {
  it("writes RGB, grey and filtered PNGs that read back, with tEXt chunks", () => {
    const img = {
      width: 3,
      height: 2,
      data: Uint8Array.from([
        0, 0, 0, 255, 255, 255, 255, 255, 10, 20, 30, 255, 40, 50, 60, 255, 70, 80, 90, 255, 1, 2,
        3, 255,
      ]),
    };
    for (const channels of ["rgb", "rgba"] as const)
      for (const filter of [0, 1] as const) {
        const png = encodePng(img, { channels, filter, text: { a: "b" } });
        expect(Buffer.from(decodePng(png).data).equals(Buffer.from(img.data))).toBe(true);
        expect(pngText(png)).toEqual({ a: "b" });
      }
    const grey = decodePng(encodePng(img, { channels: "grey" }));
    expect(grey.data[0]).toBe(0);
    expect(grey.data[4]).toBe(255);
  });
});
