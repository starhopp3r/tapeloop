// /view-chip's region and zoom arithmetic and its scale bars (ADR 0012).
import { describe, expect, it } from "vitest";
import {
  type Box,
  boxHeight,
  boxWidth,
  centre,
  eighthsBar,
  FIT_MARGIN,
  fitScale,
  fitView,
  formatLength,
  formatPixel,
  MAX_LEVEL,
  MIN_LEVEL,
  panPixels,
  panStep,
  regionOf,
  scaleAt,
  scaleBar,
  scaleBarCells,
  scaleBarEighths,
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
        const s = scaleAt(die, size, 0);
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
        const v = { ...fitView(sky, size), level };
        const r = regionOf(sky, size, v);
        const s = scaleAt(sky, size, level);
        expect(boxWidth(r) / size.width).toBeCloseTo(s, 12);
        expect(boxHeight(r) / size.height).toBeCloseTo(s, 12);
      }
  });
});

describe("zoom", () => {
  const size = { width: 1100, height: 600 };
  it("steps by √2 and stops at its limits", () => {
    let v = fitView(sky, size);
    const s0 = scaleAt(sky, size, v.level);
    v = zoom(sky, size, v, 2);
    expect(scaleAt(sky, size, v.level)).toBeCloseTo(s0 / 2, 12);
    for (let i = 0; i < 100; i++) v = zoom(sky, size, v, 1);
    expect(v.level).toBe(MAX_LEVEL);
    for (let i = 0; i < 100; i++) v = zoom(sky, size, v, -1);
    expect(v.level).toBe(MIN_LEVEL);
  });

  it("keeps the layout point under the pointer within a pixel", () => {
    const v0 = fitView(sky, size);
    const at = { x: 300, y: 450 };
    const s0 = scaleAt(sky, size, v0.level);
    const c0 = centre(sky, size, v0);
    const p = { x: c0.x + (at.x - size.width / 2) * s0, y: c0.y + (at.y - size.height / 2) * s0 };
    const v1 = zoom(sky, size, v0, 3, at);
    const s1 = scaleAt(sky, size, v1.level);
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
    const s = scaleAt(sky, size, v.level);
    expect((after.left - before.left) / s).toBeCloseTo(step.x, 9);
    for (let i = 0; i < 100; i++) v = panPixels(sky, size, v, step.x, step.y);
    const c = centre(sky, size, v);
    expect(c.x).toBeLessThanOrEqual(sky.right + s);
    expect(c.y).toBeLessThanOrEqual(sky.top + s);
    for (let i = 0; i < 200; i++) v = panPixels(sky, size, v, -step.x, -step.y);
    const d = centre(sky, size, v);
    expect(d).toEqual({ x: sky.left, y: sky.bottom });
  });

  it("gives the same region for the same view, so the cache key is exact", () => {
    const a = panPixels(sky, size, zoom(sky, size, fitView(sky, size), 3), 10, -7);
    const b = panPixels(sky, size, zoom(sky, size, fitView(sky, size), 3), 10, -7);
    expect(regionOf(sky, size, a)).toEqual(regionOf(sky, size, b));
  });
});

describe("scale bars", () => {
  it("scaleBar is a round length no longer than the room, its pixels the length over the scale", () => {
    for (const s of [0.001, 0.0137, 0.2, 1, 3.3, 47]) {
      const b = scaleBar(s, 200);
      expect(b.px).toBeLessThanOrEqual(200);
      expect(b.px).toBe(Math.round(b.um / s));
      expect(/^[125]0*$/.test(String(b.um).replace(".", "").replace(/^0+/, ""))).toBe(true);
    }
  });

  it("scaleBarCells states exactly the length it draws", () => {
    for (const s of [0.0217, 0.194, 0.207, 1.3, 9.81])
      for (const cw of [7, 9, 10, 17.5]) {
        const b = scaleBarCells(s, cw, 24);
        const drawn = b.cells * cw * s;
        expect(b.cells).toBeLessThanOrEqual(24);
        expect(Math.abs(drawn - b.um) / drawn).toBeLessThan(0.006);
      }
  });

  it("scaleBarEighths draws a round length to within a sixteenth of a cell, at every zoom level", () => {
    const size = { width: 1100, height: 600 };
    for (const cw of [8, 10, 14])
      for (let level = MIN_LEVEL; level <= MAX_LEVEL; level++) {
        const s = scaleAt(sky, size, level);
        const b = scaleBarEighths(s, cw, 24);
        expect(b.eighths).toBeGreaterThanOrEqual(24);
        expect(b.eighths).toBeLessThanOrEqual(24 * 8);
        const drawnCells = b.eighths / 8;
        const wantCells = b.um / (s * cw);
        expect(Math.abs(drawnCells - wantCells)).toBeLessThanOrEqual(1 / 16 + 1e-9);
        expect(b.label).toBe(formatLength(b.um));
      }
  });

  it("eighthsBar draws full blocks and one partial block", () => {
    expect(eighthsBar(8 * 3 + 5)).toBe("███▋");
    expect(eighthsBar(16)).toBe("██");
    expect(eighthsBar(3)).toBe("▍");
  });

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
