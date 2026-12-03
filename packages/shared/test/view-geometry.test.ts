// /view-chip's region and zoom arithmetic (ADR 0012).
import { describe, expect, it } from "vitest";
import {
  type Box,
  boxHeight,
  boxWidth,
  centre,
  clampCentre,
  FIT_MARGIN,
  fitScale,
  fitView,
  formatLength,
  formatPixel,
  levelOf,
  MAX_LEVEL,
  MIN_LEVEL,
  panPixels,
  panStep,
  regionOf,
  scaleAt,
  viewAt,
  zoom,
} from "../src/view/geometry.js";

const sky: Box = { left: 0, bottom: 0, right: 161, top: 111.52 };
const tall: Box = { left: 0, bottom: 0, right: 161, top: 225.76 };
const wide8: Box = { left: 0, bottom: 0, right: 1288, top: 223.04 };
const offset: Box = { left: -10, bottom: 5, right: 190.08, top: 159.98 };
const sizes = [
  { width: 1100, height: 600 },
  { width: 401, height: 233 },
  { width: 1600, height: 1800 },
];

describe("the fitted view", () => {
  for (const die of [sky, tall, wide8, offset])
    for (const size of sizes)
      it(`shows the whole ${boxWidth(die)}×${boxHeight(die)} die in ${size.width}×${size.height} px, centred, with the margin`, () => {
        const v = fitView(die, size);
        const r = regionOf(die, size, v);
        expect(r.left).toBeLessThanOrEqual(die.left);
        expect(r.right).toBeGreaterThanOrEqual(die.right);
        expect(r.bottom).toBeLessThanOrEqual(die.bottom);
        expect(r.top).toBeGreaterThanOrEqual(die.top);
        const s = v.scale;
        expect(s).toBe(scaleAt(die, size, 0));
        // Centred to within a pixel both ways (the centre sits on the pixel grid).
        expect(Math.abs((r.left + r.right) / 2 - (die.left + die.right) / 2)).toBeLessThanOrEqual(
          s,
        );
        expect(Math.abs((r.bottom + r.top) / 2 - (die.bottom + die.top) / 2)).toBeLessThanOrEqual(
          s,
        );
        // The tighter side has exactly the margin.
        const used = Math.max(boxWidth(die) / (size.width * s), boxHeight(die) / (size.height * s));
        expect(used).toBeCloseTo(1 - 2 * FIT_MARGIN, 9);
      });
});

describe("a region is never stretched", () => {
  it("is exactly pixels × scale in both directions, at every level", () => {
    for (const size of sizes)
      for (let level = MIN_LEVEL; level <= 12; level++) {
        const v = viewAt(sky, size, level, { x: 80, y: 55 });
        const r = regionOf(sky, size, v);
        const s = scaleAt(sky, size, level);
        expect(levelOf(sky, size, v)).toBe(level);
        expect(boxWidth(r) / size.width).toBeCloseTo(s, 12);
        expect(boxHeight(r) / size.height).toBeCloseTo(s, 12);
      }
  });
});

describe("zoom", () => {
  const size = { width: 1100, height: 600 };
  it("steps by √2 and stops at its limits", () => {
    let v = fitView(sky, size);
    const s0 = v.scale;
    v = zoom(sky, size, v, 2);
    expect(v.scale).toBeCloseTo(s0 / 2, 12);
    for (let i = 0; i < 100; i++) v = zoom(sky, size, v, 1);
    expect(levelOf(sky, size, v)).toBe(MAX_LEVEL);
    for (let i = 0; i < 100; i++) v = zoom(sky, size, v, -1);
    expect(levelOf(sky, size, v)).toBe(MIN_LEVEL);
  });

  it("keeps the layout point under the pointer within a pixel", () => {
    const v0 = fitView(sky, size);
    const at = { x: 300, y: 450 };
    const s0 = v0.scale;
    const c0 = centre(sky, size, v0);
    const p = { x: c0.x + (at.x - size.width / 2) * s0, y: c0.y + (at.y - size.height / 2) * s0 };
    const v1 = zoom(sky, size, v0, 3, at);
    const s1 = v1.scale;
    const c1 = centre(sky, size, v1);
    const q = { x: c1.x + (at.x - size.width / 2) * s1, y: c1.y + (at.y - size.height / 2) * s1 };
    expect(Math.abs(p.x - q.x)).toBeLessThanOrEqual(s1);
    expect(Math.abs(p.y - q.y)).toBeLessThanOrEqual(s1);
  });

  it("re-renders a region rather than enlarging one: each level asks for a smaller region at the same pixel size", () => {
    let v = fitView(sky, size);
    let prev = regionOf(sky, size, v);
    for (let i = 0; i < 6; i++) {
      v = zoom(sky, size, v, 1);
      const r = regionOf(sky, size, v);
      expect(boxWidth(r)).toBeCloseTo(boxWidth(prev) / Math.SQRT2, 9);
      prev = r;
    }
  });

  it("never zooms in the wrong direction after a window resize pushes the level past MAX_LEVEL or MIN_LEVEL", () => {
    const big = { width: 2200, height: 1200 };
    const small = { width: 400, height: 220 };
    // Zoom to MAX_LEVEL on big window, then shrink window so levelOf > MAX_LEVEL.
    const maxBig = viewAt(sky, big, MAX_LEVEL, { x: 80, y: 55 });
    expect(levelOf(sky, small, maxBig)).toBeGreaterThan(MAX_LEVEL);
    const zoomedIn = zoom(sky, small, maxBig, 1);
    expect(zoomedIn.scale).toBeLessThanOrEqual(maxBig.scale);

    // Zoom to MIN_LEVEL on small window, then enlarge window so levelOf < MIN_LEVEL.
    const minSmall = viewAt(sky, small, MIN_LEVEL, { x: 80, y: 55 });
    expect(levelOf(sky, big, minSmall)).toBeLessThan(MIN_LEVEL);
    const zoomedOut = zoom(sky, big, minSmall, -1);
    expect(zoomedOut.scale).toBeGreaterThanOrEqual(minSmall.scale);
  });
});

describe("pan", () => {
  const size = { width: 1100, height: 600 };
  it("moves by whole pixels, a quarter of the picture per key, and keeps the centre over the die", () => {
    const step = panStep(size);
    expect(step).toEqual({ x: 275, y: 150 });
    let v = zoom(sky, size, fitView(sky, size), 4);
    const before = regionOf(sky, size, v);
    v = panPixels(sky, size, v, step.x, 0);
    const after = regionOf(sky, size, v);
    const s = v.scale;
    expect((after.left - before.left) / s).toBeCloseTo(step.x, 9);
    for (let i = 0; i < 100; i++) v = panPixels(sky, size, v, step.x, step.y);
    const c = centre(sky, size, v);
    expect(c.x).toBeLessThanOrEqual(sky.right + s);
    expect(c.y).toBeLessThanOrEqual(sky.top + s);
    for (let i = 0; i < 200; i++) v = panPixels(sky, size, v, -step.x, -step.y);
    const d = centre(sky, size, v);
    expect(d).toEqual({ x: sky.left, y: sky.bottom });
  });

  it("keeps its scale and centre across a resize: the same part of the chip at the same zoom", () => {
    const v = panPixels(sky, size, zoom(sky, size, fitView(sky, size), 5), 40, -25);
    const before = centre(sky, size, v);
    for (const next of [
      { width: 780, height: 360 },
      { width: 2000, height: 1200 },
      { width: 301, height: 99 },
    ]) {
      const kept = clampCentre(sky, v);
      expect(kept.scale).toBe(v.scale);
      expect(centre(sky, next, kept)).toEqual(before);
      const r = regionOf(sky, next, kept);
      expect((r.right - r.left) / next.width).toBeCloseTo(v.scale, 12);
    }
  });

  it("gives the same region for the same view, so the cache key is exact", () => {
    const a = panPixels(sky, size, zoom(sky, size, fitView(sky, size), 3), 10, -7);
    const b = panPixels(sky, size, zoom(sky, size, fitView(sky, size), 3), 10, -7);
    expect(regionOf(sky, size, a)).toEqual(regionOf(sky, size, b));
  });
});

describe("words", () => {
  it("formats lengths and pixel sizes for people", () => {
    expect(formatLength(50)).toBe("50 µm");
    expect(formatLength(0.5)).toBe("500 nm");
    expect(formatLength(2000)).toBe("2 mm");
    expect(formatPixel(0.207)).toBe("207 nm");
    expect(formatPixel(1.234)).toBe("1.23 µm");
    expect(formatPixel(0.0000042)).toBe("4.2 pm");
  });

  it("fitScale is positive for a degenerate die", () => {
    expect(fitScale({ left: 0, bottom: 0, right: 0, top: 0 }, { width: 10, height: 10 })).toBe(1);
  });
});
