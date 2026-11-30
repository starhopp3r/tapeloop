// /chip-art's panel (ADR 0013, Amendments, 2026-11-30): the steps and every key; the art as
// TapeLoop's own overlay, one frame per change, the three views and the picture view, the contrast
// target in the default view on every PDK, size and theme; the status lines (placement okay or not,
// what survived, what the power lines clear); pixel art; drawings saved and loaded back; the real
// check offered when it is first needed; applying with the art shown first, the copy asked then, the
// CI notice once and the docs picture; and a terminal without pictures.
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { stripTerminalSequences } from "@earendil-works/pi-tui";
import {
  ART_DPRIME_TARGET,
  artContrast,
  boxPixels,
  composeArt,
  decodePng,
  encodePng,
  pngText,
  type Raster,
  readAppliedArt,
  regionOf,
  viewBase,
} from "@tapeloop/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createdFixture, isolateGit, tempDir } from "../../shared/test/helpers.ts";
import {
  ART_ROWS,
  artInfo,
  artKeys,
  CHIP_ART_SIZING,
  conversionRow,
} from "../extensions/ui/chip-art-panel.ts";
import { keysWithMore } from "../extensions/ui/chip-panel.ts";
import { ink } from "../extensions/ui/ink.ts";
import { hostComponent, hostOverlayOptions } from "../extensions/ui/panel-host.ts";
import { loadTheme } from "../extensions/ui/themes.ts";
import { artPanel, busyLayout, testRaster } from "./chip-art-helpers.ts";

const dark = loadTheme("tapeloop-dark") as never;
const light = loadTheme("tapeloop-light") as never;
const caps = { color: "truecolor", glyphs: "unicode", corners: "round" } as never;
const k = () => ink(dark, caps);
const kLight = () => ink(light, caps);
const tmp = tempDir("tapeloop-chip-art-");
let restore: () => void;
beforeAll(() => {
  restore = isolateGit(tmp.path);
});
afterAll(() => {
  restore();
  tmp.cleanup();
});

const screen = (
  panel: { render(b: { width: number; height: number }): readonly string[] },
  columns = 160,
  rows = 50,
) => {
  const tui = { terminal: { columns, rows }, requestRender() {} };
  const host = hostComponent("chip-art", CHIP_ART_SIZING, panel as never, tui, dark, caps);
  const o = hostOverlayOptions(CHIP_ART_SIZING, () => tui)();
  return host
    .render(o.width)
    .map((l) => stripTerminalSequences(l))
    .join("\n");
};
const wait = (ms = 20) => new Promise((r) => setTimeout(r, ms));
const flat = (s: string) => s.replace(/\s*│\s*/g, " ").replace(/\s+/g, " ");

/** The pictures transmitted to the terminal (Kitty, a=T), decoded. */
function sentPictures(written: string[]) {
  const out: ReturnType<typeof decodePng>[] = [];
  let cur = "";
  // biome-ignore lint/suspicious/noControlCharactersInRegex: escape sequences.
  for (const m of written.join("").matchAll(/\x1b_G([^;\x1b]*);([^\x1b]*)\x1b\\/g)) {
    const keys = Object.fromEntries((m[1] ?? "").split(",").map((kv) => kv.split("=")));
    if (keys.a === "T") cur = m[2] ?? "";
    else if (keys.m !== undefined) cur += m[2] ?? "";
    if (keys.m === "0" || (keys.a === "T" && keys.m !== "1")) {
      out.push(decodePng(Buffer.from(cur, "base64")));
      cur = "";
    }
  }
  return out;
}

describe("placing", () => {
  it("opens on the art as it was left: its values, whether the placement is okay, what survived, what power lines clear, and the real check", () => {
    const { c } = artPanel({ root: tmp.path, initial: true }, k);
    expect(c.step).toBe("place");
    const s = flat(screen(c));
    expect(s).toMatch(/Chip art · tt_um_example/);
    expect(s).toMatch(
      /x 24\.20 y 30\.00 µm · 15\.68 × 11\.76 µm · 32 × 24 squares of 0\.49 µm · 0°/,
    );
    expect(s).toMatch(
      /Placement okay: inside the free space, clear of the pins, instant check clean/,
    );
    expect(s).toMatch(/\d+% of the picture's dark parts survived/);
    expect(s).toMatch(/Power lines clear none of the picture here/);
    expect(s).toMatch(
      /Real check not set up: the precheck tools image is not installed\. R sets it up/,
    );
  });

  it("moves by a square, ten with shift, resizes keeping proportions, and turns about the centre", () => {
    const { c } = artPanel({ root: tmp.path, initial: true }, k);
    const x = () => c.work?.placement.x ?? 0;
    const x0 = x();
    c.handleInput("\x1b[C");
    expect(x()).toBeCloseTo(x0 + 0.49, 6);
    c.handleInput("\x1b[1;2D");
    expect(x()).toBeCloseTo(x0 + 0.49 - 4.9, 6);
    c.handleInput("\x1b[A");
    expect(c.work?.placement.y).toBeCloseTo(30.49, 6);
    c.handleInput("]");
    expect(c.work?.placement.columns).toBe(33);
    c.handleInput("}");
    expect(c.work?.placement.columns).toBe(43);
    c.handleInput("{");
    c.handleInput("[");
    expect(c.work?.placement.columns).toBe(32);
    c.handleInput(".");
    expect(c.work?.placement.angle).toBe(1);
    c.handleInput(">");
    expect(c.work?.placement.angle).toBe(16);
    c.handleInput(",");
    c.handleInput("<");
    expect(c.work?.placement.angle).toBe(0);
    c.handleInput("<");
    expect(flat(screen(c))).toMatch(/15° anticlockwise/);
  });

  it("r starts again as a picture starts, at the smallest square; p switches to the largest gap and back; the power lines' cost is stated", () => {
    const { c } = artPanel({ root: tmp.path, initial: true }, k);
    c.handleInput("r");
    // This 32 × 24 two-colour picture is pixel art, already legal at one square a pixel (no
    // corners, no lone pixels): it starts there, centred.
    expect(c.work?.conversion.square).toBe(0.3);
    expect(c.work?.conversion.pixel).toEqual({ block: 1 });
    expect(c.work?.placement.fit).toBe("whole");
    expect(c.work?.placement.columns).toBe(32);
    c.handleInput("p");
    expect(c.work?.placement.fit).toBe("gap");
    expect(c.shapes?.cleared).toBe(0);
    let s = flat(screen(c));
    expect(s).toMatch(/\(fit: largest gap\)/);
    expect(s).toMatch(/Power lines clear none of the picture here/);
    c.handleInput("p");
    expect(c.work?.placement.fit).toBe("whole");
    expect(c.shapes?.cleared).toBeGreaterThan(0);
    s = flat(screen(c));
    expect(s).toMatch(/\(fit: whole free space\)/);
    expect(s).toMatch(/Power lines clear \d+% of the picture/);
  });

  it("says plainly when the placement is not okay, what is wrong and which way to go", () => {
    const { c } = artPanel({ root: tmp.path, initial: true }, k);
    for (let i = 0; i < 30; i++) c.handleInput("\x1b[1;2C");
    expect(c.placement?.okay).toBe(false);
    expect(flat(screen(c))).toMatch(
      /Not okay: it reaches outside the free space\. Move it left [\d.]+ µm \(←\)/,
    );
    const p2 = artPanel({ root: tmp.path, initial: true }, k).c;
    for (let i = 0; i < 14; i++) p2.handleInput("\x1b[1;2A");
    expect(p2.status?.state).toBe("covers");
    expect(flat(screen(p2))).toMatch(
      /Not okay: it covers the pin band.*Move it down [\d.]+ µm \(↓\)/,
    );
    const p3 = artPanel({ root: tmp.path, initial: true }, k).c;
    for (let i = 0; i < 40; i++) p3.handleInput("}");
    expect(flat(screen(p3))).toMatch(
      /Not okay: the art is larger than the free space\. Make it smaller/,
    );
  });

  it("g moves the art to the nearest place where the power lines clear the least of it", () => {
    const { c } = artPanel({ root: tmp.path, initial: true }, k);
    expect(c.survival?.power).toBe(0); // as left: between the stripes
    for (let i = 0; i < 4; i++) c.handleInput("\x1b[1;2C"); // onto a corridor
    expect(c.survival?.power).toBeGreaterThan(0);
    expect(flat(screen(c))).toMatch(/g moves it to the nearest place where they clear 0%/);
    c.handleInput("g");
    expect(c.survival?.power).toBe(0);
    c.handleInput("g");
    expect(flat(screen(c))).toMatch(/clear none of the picture here/);
  });

  it("takes exact values typed, snapped to the grid", () => {
    const { c } = artPanel({ root: tmp.path, initial: true }, k);
    c.handleInput("e");
    expect(c.step).toBe("exact");
    const clear = () => {
      for (let i = 0; i < 12; i++) c.handleInput("\x7f");
    };
    clear();
    for (const ch of "30.003") c.handleInput(ch);
    c.handleInput("\t");
    clear();
    for (const ch of "40") c.handleInput(ch);
    c.handleInput("\t");
    clear();
    for (const ch of "20") c.handleInput(ch);
    c.handleInput("\t");
    clear();
    for (const ch of "-30") c.handleInput(ch);
    c.handleInput("\r");
    expect(c.step).toBe("place");
    expect(c.work?.placement).toMatchObject({ x: 30, y: 40, columns: 40, angle: -30 });
    c.handleInput("e");
    clear();
    c.handleInput("\r");
    expect(screen(c)).toMatch(/x must be a number/);
    c.handleInput("\x1b");
    expect(c.step).toBe("place");
  });

  it("tab gives the arrows to the view (pan) and back to the art", () => {
    const { c } = artPanel({ root: tmp.path, initial: true }, k);
    const x0 = c.work?.placement.x;
    c.handleInput("\t");
    expect(flat(screen(c))).toMatch(/pan · tab move/);
    c.handleInput("\x1b[C");
    expect(c.work?.placement.x).toBe(x0);
    c.handleInput("\t");
    c.handleInput("\x1b[C");
    expect(c.work?.placement.x).not.toBe(x0);
  });
});

describe("conversion", () => {
  it("cut-off, swap, the four styles, keep lines and its weight, and square size never below the rules", () => {
    const { c } = artPanel({ root: tmp.path, initial: true }, k);
    c.handleInput("c");
    expect(c.step).toBe("convert");
    expect(c.showPicture).toBe(true);
    let s = flat(screen(c));
    expect(s).toMatch(
      /brightness · cut-off 128 · dark is metal · keep lines off · squares 0\.49 µm \(every shape legal on its own\)/,
    );
    expect(s).toMatch(/Size: 32 × 24 squares .* To change the size: enter, then \[ and \]/);
    c.handleInput("\x1b[C");
    c.handleInput("\x1b[1;2C");
    expect(c.work?.conversion.threshold).toBe(139);
    const metal = c.shapes?.metal ?? 0;
    c.handleInput("n");
    expect(c.work?.conversion.invert).toBe(true);
    expect(c.shapes?.metal).not.toBe(metal);
    c.handleInput("n");
    const styles: string[] = [];
    for (let i = 0; i < 4; i++) {
      c.handleInput("t");
      styles.push(c.work?.conversion.style ?? "");
    }
    expect(styles).toEqual(["colour", "outline", "shaded", "brightness"]);
    c.handleInput("d");
    expect(c.work?.conversion.style).toBe("shaded");
    c.handleInput("d");
    expect(c.work?.conversion.style).toBe("brightness");
    c.handleInput("k");
    expect(c.work?.conversion.keepLines).toBe(true);
    for (let i = 0; i < 5; i++) c.handleInput(")");
    expect(c.work?.conversion.weight).toBe(3);
    for (let i = 0; i < 9; i++) c.handleInput("(");
    expect(c.work?.conversion.weight).toBe(-2);
    s = flat(screen(c));
    expect(s).toMatch(/keep lines, weight -2/);
    c.handleInput("[");
    expect(c.work?.conversion.square).toBe(0.48);
    c.handleInput("]");
    expect(c.work?.conversion.square).toBe(0.49);
    c.handleInput("]");
    expect(c.work?.conversion.square).toBe(0.5);
    c.handleInput("[");
    // z: the smallest square, keeping the art's width; z again: the whole square.
    const width = (c.shapes?.box.x1 ?? 0) - (c.shapes?.box.x0 ?? 0);
    c.handleInput("z");
    expect(c.work?.conversion.square).toBe(0.3);
    expect(c.work?.placement.columns).toBe(Math.round(width / 300));
    expect(flat(screen(c))).toMatch(/squares 0\.3 µm \(the smallest, legal after clean-up\)/);
    for (let i = 0; i < 3; i++) c.handleInput("[");
    expect(c.work?.conversion.square).toBe(0.3); // never below the rules
    c.handleInput("z");
    expect(c.work?.conversion.square).toBe(0.49);
    c.handleInput("\r");
    expect(c.step).toBe("place");
    expect(c.showPicture).toBe(false);
  });

  it("says what survived, and a damaged picture is never only a green okay", () => {
    const thin: Raster = (() => {
      // Lines one pixel wide on a large picture: at few squares they cannot survive without keep lines.
      const w = 300;
      const h = 200;
      const rgba = new Uint8Array(w * h * 4).fill(255);
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++)
          if (x % 37 === 0 || y % 29 === 0) rgba.set([0, 0, 0, 255], (y * w + x) * 4);
      return { width: w, height: h, rgba };
    })();
    const { c, session } = artPanel({ root: tmp.path, initial: true }, k);
    if (!session.initial) throw new Error("no initial");
    session.initial.raster = thin;
    const p = artPanel({ root: tmp.path, initial: true }, k);
    const w = p.c.work;
    if (!w) throw new Error("no work");
    w.raster = thin;
    p.c.handleInput("c");
    p.c.handleInput("\x1b[D"); // any change: recomputed for the thin picture
    let s = flat(screen(p.c));
    expect(p.c.survival?.damaged).toBe(true);
    expect(s).toMatch(/strokes thinner than [\d.]+ px of the picture .* are lost at this size/);
    expect(s).toMatch(/\d+ of \d+ strokes lost/);
    p.c.handleInput("k");
    expect(p.c.survival?.lost).toBe(0);
    s = flat(screen(p.c));
    expect(s).toMatch(/all \d+ strokes kept/);
    expect(c).toBeDefined();
  });

  it("pixel art: P on, whole multiples only, quarter turns and mirroring, repairs shown and counted, P off", () => {
    const { c } = artPanel({ root: tmp.path, initial: true }, k);
    c.handleInput("c");
    c.handleInput("P");
    expect(c.work?.conversion.pixel).toEqual({ block: 1 });
    // P keeps the square (0.49 µm here, where every pixel is legal on its own): one per pixel.
    expect(c.work?.placement.columns).toBe(32);
    expect(flat(screen(c))).toMatch(/pixel art · cut-off/);
    c.handleInput("\r");
    for (let i = 0; i < 7; i++) c.handleInput("]");
    expect(c.work?.placement.columns).toBe(32 * 8);
    c.handleInput("]");
    expect(c.work?.placement.columns).toBe(32 * 9);
    c.handleInput("[");
    c.handleInput("[");
    c.handleInput(".");
    expect(c.work?.placement.angle).toBe(90);
    expect(c.shapes?.columns).toBe(24 * 7);
    c.handleInput(",");
    expect(c.work?.placement.angle).toBe(0);
    c.handleInput("m");
    expect(c.work?.placement.mirror).toBe(true);
    expect(flat(screen(c))).toMatch(/pixel art, each pixel 7 × 7 squares .* mirrored/);
    c.handleInput("c");
    c.handleInput("P");
    expect(c.work?.conversion.pixel).toBeUndefined();
  });

  it("pixel art: a diagonal of single pixels is joined by squares drawn in their own colour and counted", () => {
    const diag: Raster = (() => {
      const w = 8;
      const rgba = new Uint8Array(w * w * 4).fill(255);
      for (let i = 0; i < w; i++) rgba.set([0, 0, 0, 255], (i * w + i) * 4);
      return { width: w, height: w, rgba };
    })();
    const p = artPanel({ root: tmp.path, initial: true }, k);
    const w = p.c.work;
    if (!w) throw new Error("no work");
    w.raster = diag;
    w.conversion = { ...w.conversion, pixel: { block: 1 } };
    w.placement = { ...w.placement, columns: 8 };
    p.c.handleInput("c");
    p.c.handleInput("\x1b[D");
    p.c.handleInput("\x1b[C");
    expect(p.c.shapes?.repaired.length).toBe(7);
    expect(flat(screen(p.c))).toMatch(
      /7 squares added where pixels met only at a corner \(orange\)/,
    );
    const spec = p.c.compose();
    const img = spec.draw(undefined, {
      left: 0,
      bottom: 0,
      right: 161,
      top: 111.52,
      width: 400,
      height: 280,
    });
    let orange = 0;
    for (let i = 0; i < img.data.length; i += 4)
      if (img.data[i] === 255 && img.data[i + 1] === 150 && img.data[i + 2] === 20) orange++;
    expect(orange).toBeGreaterThan(0);
  });
});

describe("the picture on screen", () => {
  it("one frame per change, drawn by TapeLoop over KLayout's layout, which is not rendered again for the art", async () => {
    const written: string[] = [];
    const { c, server } = artPanel(
      { root: tmp.path, initial: true, tui: { columns: 160, rows: 50, written } },
      k,
    );
    screen(c);
    await wait(400);
    const renders = server.calls.filter((x) => x.op === "render").length;
    const before = sentPictures(written).length;
    expect(before).toBeGreaterThan(0);
    c.handleInput("\x1b[C");
    await wait(60);
    c.handleInput("\x1b[C");
    await wait(60);
    expect(sentPictures(written).length).toBe(before + 2);
    expect(server.calls.filter((x) => x.op === "render").length).toBe(renders);
    expect(server.calls.filter((x) => x.op === "overlay")).toHaveLength(0);
    // A new view (zoom) needs KLayout's layout for it.
    c.handleInput("+");
    await wait(80);
    expect(server.calls.filter((x) => x.op === "render").length).toBe(renders + 1);
  });

  it("v cycles the art over the layout dimmed, over it as drawn, and alone; b shows the picture; the title says which", async () => {
    const { c } = artPanel({ root: tmp.path, initial: true }, k);
    expect(c.artView).toBe("dimmed");
    expect(screen(c)).toMatch(/art over the layout, dimmed/);
    c.handleInput("v");
    expect(c.artView).toBe("full");
    expect(screen(c)).toMatch(/art over the layout ─/);
    c.handleInput("v");
    expect(c.artView).toBe("alone");
    expect(c.compose().layout).toBe(false);
    expect(screen(c)).toMatch(/art alone/);
    c.handleInput("v");
    expect(c.artView).toBe("dimmed");
    c.handleInput("b");
    expect(c.showPicture).toBe(true);
    expect(c.compose().layout).toBe(false);
    expect(screen(c)).toMatch(/the picture/);
  });

  for (const pdkName of ["sky130A", "ihp-sg13cmos5l", "gf180mcuD"] as const)
    for (const [theme, kk] of [
      ["dark", k],
      ["light", kLight],
    ] as const)
      it(`${pdkName}, ${theme} theme: the art reaches d′ ${ART_DPRIME_TARGET} in the default view at every size, and the markers are weaker than the art`, () => {
        const { c } = artPanel({ root: tmp.path, initial: true, pdkName }, kk);
        const sizes: string[][] = [
          ["r"],
          ["p"],
          ["r", "{", "{", "{"],
          ["r", "{", "{", "{", "{", "{", "{", "{", "{"],
        ];
        for (const keys of sizes) {
          for (const key of keys) c.handleInput(key);
          const shapes = c.shapes;
          if (!shapes) throw new Error("no shapes");
          const die = c.view.state.layout.die;
          const px = { width: 1200, height: 800 };
          const view = {
            scale: Math.max((die.right - die.left) / 1150, (die.top - die.bottom) / 760),
            cx: 0,
            cy: 0,
          };
          view.cx = Math.round((die.right - die.left) / 2 / view.scale);
          view.cy = Math.round((die.top - die.bottom) / 2 / view.scale);
          const box = regionOf(die, px, view);
          const region = { ...box, ...px };
          const layout = busyLayout(px.width, px.height);
          const spec = c.compose();
          expect(spec.layout).toBe(true);
          const shown = spec.draw(layout, region);
          const appearance = kk().appearance;
          const base = viewBase(layout, region, "dimmed", appearance);
          const { mask } = composeArt(
            layout,
            region,
            { rects: shapes.rects },
            "dimmed",
            appearance,
          );
          const squarePx = shapes.squareNm / 1000 / view.scale;
          const d = artContrast(shown, base, mask, squarePx, boxPixels(region, shapes.box));
          expect(d.dprime, `${keys.join("")}: d′ ${d.dprime.toFixed(1)}`).toBeGreaterThanOrEqual(
            ART_DPRIME_TARGET,
          );
          // The art is the brightest thing: every art pixel brighter than any marker or layout pixel.
          let artMin = 255;
          let rest = 0;
          for (let i = 0; i < mask.length; i++) {
            const l =
              0.2126 * (shown.data[i * 4] ?? 0) +
              0.7152 * (shown.data[i * 4 + 1] ?? 0) +
              0.0722 * (shown.data[i * 4 + 2] ?? 0);
            if (mask[i]) artMin = Math.min(artMin, l);
            else rest = Math.max(rest, l);
          }
          expect(artMin).toBeGreaterThan(rest);
        }
      });

  it("s saves exactly the picture on screen", async () => {
    const written: string[] = [];
    const { c } = artPanel(
      { root: tmp.path, initial: true, tui: { columns: 160, rows: 50, written } },
      k,
    );
    screen(c);
    await wait(300);
    c.handleInput("\x1b[C");
    await wait(80);
    c.handleInput("s");
    const saved = flat(screen(c)).match(/Saved (\.tapeloop\/views\/saved\/\S+\.png)/)?.[1];
    expect(saved).toBeDefined();
    const pics = sentPictures(written);
    const last = pics.at(-1);
    const file = decodePng(readFileSync(join(tmp.path, saved as string)));
    expect(Buffer.from(file.data).equals(Buffer.from(last?.data ?? []))).toBe(true);
  });

  it("the information view gives the time from the last key to the picture on screen, and its parts", async () => {
    const { c } = artPanel({ root: tmp.path, initial: true }, k);
    screen(c);
    await wait(300);
    c.handleInput("\x1b[C");
    await wait(80);
    c.handleInput("i");
    const s = flat(screen(c, 160, 80));
    expect(s).toMatch(/Picture timing/);
    expect(s).toMatch(/Last key to picture on screen: [\d.]+ s/);
  });

  it("without pictures shows the numbers, and s saves the picture of the art over the layout", async () => {
    const { c, server } = artPanel({ root: tmp.path, initial: true, pictures: false }, k);
    const s = screen(c);
    expect(s).toMatch(/cannot show pictures/);
    expect(server.calls.filter((x) => x.op === "render")).toHaveLength(0);
    c.handleInput("s");
    await wait(80);
    expect(server.calls.filter((x) => x.op === "render")).toHaveLength(1);
    expect(screen(c)).toMatch(/Saved \.tapeloop\/views\/saved\/tt_um_example-art-/);
  });
});

describe("the picture step", () => {
  const decodeOf =
    (raster: Raster, text: Record<string, string> = {}) =>
    async () => ({
      ok: true as const,
      raster,
      sha256: "d".repeat(64),
      format: "PNG",
      original: [raster.width, raster.height] as [number, number],
      reduced: 1,
      text,
    });

  it("says what kind of picture works and how many squares the space holds", () => {
    const { c } = artPanel({ root: tmp.path }, k);
    const s = flat(screen(c, 160, 60));
    expect(s).toMatch(/strokes at least two squares thick/);
    expect(s).toMatch(
      /This chip's free space holds 532 × 353 squares of 0\.3 µm; the widest stretch between power lines holds \d+ × \d+/,
    );
  });

  it("understands a dropped path, reads it, says what it took the picture for, and shows the conversion with the picture beside the squares", async () => {
    const seen: string[] = [];
    const dir = join(tmp.path, "My Pictures");
    const decode = decodeOf(testRaster());
    const { c } = artPanel(
      {
        root: tmp.path,
        decode: async (p) => {
          seen.push(p);
          return decode();
        },
      },
      k,
    );
    expect(c.step).toBe("picture");
    for (const ch of `'${dir}/logo (1).png'`) c.handleInput(ch);
    c.handleInput("\r");
    await wait();
    expect(seen).toEqual([`${dir}/logo (1).png`]);
    expect(c.step).toBe("convert");
    expect(c.showPicture).toBe(true);
    expect(c.work?.placement.fit).toBe("whole");
    expect(flat(screen(c))).toMatch(/Taken for /);
  });

  it("says plainly what it accepts when the file is not a picture", async () => {
    const { c } = artPanel(
      {
        root: tmp.path,
        decode: async () => ({
          ok: false,
          why: "that file is not a picture TapeLoop reads: give a PNG, JPEG or BMP file",
        }),
      },
      k,
    );
    for (const ch of "/x/notes.txt") c.handleInput(ch);
    c.handleInput("\r");
    await wait();
    expect(screen(c)).toMatch(/give a PNG, JPEG or BMP file/);
    expect(c.step).toBe("picture");
  });

  it("w saves a blank sheet one pixel per square, transparent where power lines run; W saves the art, which loads back exactly", async () => {
    const root = join(tmp.path, "drawings");
    mkdirSync(root, { recursive: true });
    const { c } = artPanel({ root, initial: true }, k);
    c.handleInput("r"); // a fresh start at the smallest square
    c.handleInput("p");
    c.handleInput("p"); // the whole free space, across the stripes
    c.handleInput("w");
    let s = flat(screen(c));
    const sheet = s.match(/Saved (\.tapeloop\/art\/\S+-sheet-\d+x\d+\.png)/)?.[1];
    expect(sheet).toBeDefined();
    const png = readFileSync(join(root, sheet as string));
    const img = decodePng(png);
    expect([img.width, img.height]).toEqual([532, 353]);
    let clear = 0;
    for (let i = 3; i < img.data.length; i += 4) if (img.data[i] === 0) clear++;
    expect(clear).toBeGreaterThan(0);
    expect(pngText(png)["tapeloop-art"]).toMatch(/"pdk":"sky130A"/);
    c.handleInput("W");
    s = flat(screen(c));
    const exported = s.match(/Saved (\.tapeloop\/art\/\S+-art-\d+x\d+\.png)/)?.[1];
    expect(exported).toBeDefined();
    const bytes = readFileSync(join(root, exported as string));
    const art = decodePng(bytes);
    const before = { bits: Buffer.from(c.shapes?.bits ?? []), box: c.shapes?.box };
    const p2 = artPanel(
      {
        root,
        decode: decodeOf({ width: art.width, height: art.height, rgba: art.data }, pngText(bytes)),
      },
      k,
    ).c;
    for (const ch of "/x/art.png") p2.handleInput(ch);
    p2.handleInput("\r");
    await wait();
    expect(p2.work?.conversion.pixel).toEqual({ block: 1 });
    expect(p2.shapes?.box).toEqual(before.box);
    expect(Buffer.from(p2.shapes?.bits ?? []).equals(before.bits)).toBe(true);
  });
});

describe("the real check's setup, offered when it is first needed", () => {
  const offerOf = (declined = false) => {
    const calls: string[] = [];
    return {
      calls,
      offer: {
        title: "Check the art with CI's own precheck rules?",
        text: ["It needs a Docker image."],
        commands: ["docker build …"],
        declined,
        decline: () => void calls.push("decline"),
        run: async () => {
          calls.push("run");
          return { ok: true, line: "The real check is set up.", image: "img", pdkRoot: "/pdk" };
        },
      },
    };
  };

  it("not before a picture; once the art is still, offered; not now goes back; R offers it again; yes sets it up and the check runs", async () => {
    const o = offerOf();
    const { c } = artPanel({ root: tmp.path, initial: true, offer: o.offer }, k);
    expect(c.step).toBe("place");
    c.handleInput("\x1b[C");
    await c.settleNow();
    expect(c.step).toBe("offer");
    expect(flat(screen(c))).toMatch(/Check the art with CI's own precheck rules\?.*docker build/);
    c.handleInput("n");
    expect(c.step).toBe("place");
    expect(o.calls).toEqual(["decline"]);
    c.handleInput("\x1b[C");
    await c.settleNow();
    expect(c.step).toBe("place"); // not offered by itself again
    c.handleInput("R");
    expect(c.step).toBe("offer");
    c.handleInput("y");
    await wait(30);
    expect(o.calls).toEqual(["decline", "run"]);
    expect(c.step).toBe("place");
    expect(c.check.state).toBe("idle");
  });

  it("declined before: never offered by itself, only with R", async () => {
    const o = offerOf(true);
    const { c } = artPanel({ root: tmp.path, initial: true, offer: o.offer }, k);
    c.handleInput("\x1b[C");
    await c.settleNow();
    expect(c.step).toBe("place");
    c.handleInput("R");
    expect(c.step).toBe("offer");
  });
});

describe("applying and removing in a project", () => {
  it("shows the art first and asks about the copy then; writes on enter; says once that CI's picture will not show the art; saves the docs picture; removes exactly", async () => {
    const dir = createdFixture("sky", tmp.path);
    const before = ["src/config.json", "src/project.v", "test/Makefile"].map((f) =>
      readFileSync(join(dir, f), "utf8"),
    );
    writeFileSync(
      join(dir, "logo.png"),
      encodePng({ width: 1, height: 1, data: new Uint8Array([0, 0, 0, 255]) }),
    );
    const { c, server } = artPanel(
      { root: dir, initial: true, target: { top: "tt_um_octocat_adder" } },
      k,
    );
    c.handleInput("\r");
    expect(c.step).toBe("reviewArt");
    expect(c.compose().layout).toBe(false); // the picture itself
    let s = flat(screen(c));
    expect(s).toMatch(/This is what will be written: 32 × 24 squares, \d+ rectangles on met4/);
    expect(s).toMatch(/Keep a copy of the picture in the project\?.*usually public/);
    c.handleInput("n");
    expect(c.step).toBe("review");
    s = flat(screen(c, 160, 70));
    expect(s).toMatch(/Apply the art: these changes/);
    expect(s).toMatch(/new macros\/tt_um_example_art\.gds/);
    expect(s).toMatch(/real check has not run/);
    c.handleInput("\r");
    expect(c.step).toBe("message");
    s = flat(screen(c, 160, 60));
    expect(s).toMatch(/Applied\./);
    expect(s).toMatch(
      /The picture CI renders \(gds_render\.png\) will not show the art: Tiny Tapeout's renderer/,
    );
    expect(s).toMatch(
      /y saves TapeLoop's picture of the art on your layout to docs\/tt_um_example_art\.png/,
    );
    expect(existsSync(join(dir, "macros/tt_um_example_art.lef"))).toBe(true);
    const renders = server.calls.filter((x) => x.op === "render").length;
    c.handleInput("y");
    await wait(80);
    expect(server.calls.filter((x) => x.op === "render").length).toBe(renders + 1);
    expect(existsSync(join(dir, "docs/tt_um_example_art.png"))).toBe(true);
    expect(readAppliedArt(dir)[0]?.files.map((f) => f.path)).toContain(
      "docs/tt_um_example_art.png",
    );
    expect(flat(screen(c))).toMatch(/Saved docs\/tt_um_example_art\.png/);
    c.handleInput("\r");
    // A second apply says nothing more about CI's picture.
    c.handleInput("\x1b[C");
    c.handleInput("\r");
    c.handleInput("n");
    c.handleInput("\r");
    expect(flat(screen(c, 160, 60))).not.toMatch(/will not show the art/);
    c.handleInput("\r");
    c.handleInput("x");
    expect(c.step).toBe("review");
    c.handleInput("\r");
    expect(screen(c)).toMatch(/Removed:/);
    expect(readAppliedArt(dir)).toEqual([]);
    expect(
      ["src/config.json", "src/project.v", "test/Makefile"].map((f) =>
        readFileSync(join(dir, f), "utf8"),
      ),
    ).toEqual(before);
    expect(existsSync(join(dir, "macros/tt_um_example_art.gds"))).toBe(false);
    expect(existsSync(join(dir, "docs/tt_um_example_art.png"))).toBe(false);
  });

  it("y keeps a copy of the picture in the project", () => {
    const dir = createdFixture("sky", join(tmp.path, "keep"));
    const { c, work } = artPanel(
      { root: dir, initial: true, target: { top: "tt_um_octocat_adder" } },
      k,
    );
    writeFileSync(
      work.imagePath,
      encodePng({ width: 1, height: 1, data: new Uint8Array([0, 0, 0, 255]) }),
    );
    c.handleInput("\r");
    c.handleInput("y");
    expect(c.work?.keepCopy).toBe(true);
    expect(flat(screen(c, 160, 70))).toMatch(
      /macros\/tt_um_example_art\.source\.png .*a copy of the picture/,
    );
  });

  it("analog: writes the art cell and one use block, offers the export after applying and after removing, and restores the top cell exactly", async () => {
    const fixture = new URL("../../shared/test/fixtures/analog/project", import.meta.url).pathname;
    const dir = join(tmp.path, "analog");
    cpSync(fixture, dir, { recursive: true });
    mkdirSync(join(dir, ".tapeloop"));
    writeFileSync(
      join(dir, ".tapeloop/project.json"),
      `${JSON.stringify({ schemaVersion: 1, template: "sky-analog", pdk: "sky130A" }, null, 2)}\n`,
    );
    const top = "tt_um_tapeloop_analog";
    const before = readFileSync(join(dir, `mag/${top}.mag`), "utf8");
    writeFileSync(
      join(dir, "logo.png"),
      encodePng({ width: 1, height: 1, data: new Uint8Array([0, 0, 0, 255]) }),
    );
    const runs: string[] = [];
    const exportCommands = {
      shown: ["cd mag", "magic -dnull -noconsole …"],
      run: async () => {
        runs.push("export");
        return { ok: true, line: "Exported gds/ and lef/ with Magic." };
      },
    };
    const { c } = artPanel(
      {
        root: dir,
        initial: true,
        exportCommands,
        target: { kind: "analog", top, mag: `mag/${top}.mag` },
      },
      k,
    );
    c.handleInput("\r");
    c.handleInput("n");
    expect(flat(screen(c, 160, 70))).toMatch(/\+use tt_um_example_art art_0/);
    c.handleInput("\r");
    expect(c.step).toBe("export");
    expect(screen(c)).toMatch(/not yet in gds\/ and lef\//);
    expect(existsSync(join(dir, "mag/tt_um_example_art.mag"))).toBe(true);
    c.handleInput("\r");
    await wait();
    expect(runs).toEqual(["export"]);
    expect(screen(c)).toMatch(/Exported gds\/ and lef\/ with Magic/);
    c.handleInput("\r");
    c.handleInput("x");
    c.handleInput("\r");
    expect(c.step).toBe("export");
    expect(flat(screen(c))).toMatch(
      /removed from the Magic cells, but gds\/ and lef\/, which CI checks, still hold it/,
    );
    expect(readFileSync(join(dir, `mag/${top}.mag`), "utf8")).toBe(before);
    expect(existsSync(join(dir, "mag/tt_um_example_art.mag"))).toBe(false);
    c.handleInput("\x1b");
    expect(flat(screen(c))).toMatch(/the exported files still hold the art/);
    expect(runs).toEqual(["export"]);
  });

  it("writes nothing when the art is not legal, and says what is wrong", () => {
    const dir = createdFixture("sky", join(tmp.path, "illegal"));
    const { c } = artPanel({ root: dir, initial: true }, k);
    for (let i = 0; i < 30; i++) c.handleInput("\x1b[1;2C");
    c.handleInput("\r");
    expect(c.step).toBe("message");
    expect(flat(screen(c))).toMatch(
      /Nothing is written: Not okay: it reaches outside the free space/,
    );
    expect(existsSync(join(dir, "macros"))).toBe(false);
  });
});

describe("the panel's text", () => {
  it("lists every key of every step, and a narrow line keeps the way out and offers the full list (?)", () => {
    const place =
      artKeys("place", { panning: false, applied: true, pictures: true, pixel: false })[0] ?? "";
    for (const key of [
      "+/- zoom",
      "l layers",
      "i info",
      "s save",
      "q close",
      "v view",
      "b picture",
      "w blank sheet",
      "W art as pixels",
      "R real check",
      "g least power-line cost",
      "p fit",
      "? all keys",
    ])
      expect(place).toContain(key);
    expect(place).toMatch(
      /←↑↓→ move \(shift ×10\) · \[ \] size \(\{ \} ×10\) · , \. turn \(< > 15°\)/,
    );
    const pixel =
      artKeys("place", { panning: false, applied: false, pictures: true, pixel: true })[0] ?? "";
    expect(pixel).toMatch(/size by whole multiples · , \. quarter turn · m mirror/);
    const convert =
      artKeys("convert", { panning: false, applied: false, pictures: true, pixel: false })[0] ?? "";
    for (const key of [
      "t style",
      "k keep lines",
      "( ) thinner/thicker",
      "P pixel art",
      "[ ] squares",
      "z smallest/whole squares",
    ])
      expect(convert).toContain(key);
    expect(ART_ROWS).toBe(6);
    const forms = artKeys("place", {
      panning: false,
      applied: false,
      pictures: true,
      pixel: false,
    });
    for (const width of [40, 60, 90, 130]) {
      const line = keysWithMore(forms, width);
      expect(line.length).toBeLessThanOrEqual(width);
      expect(line).toMatch(/\?/);
      expect(line).toMatch(/q$|q close$/);
    }
  });

  it("? opens every key in the drawing area; esc goes back", () => {
    const { c } = artPanel({ root: tmp.path, initial: true }, k);
    c.handleInput("?");
    expect(c.view.state.mode).toBe("keys");
    const s = flat(screen(c, 160, 80));
    expect(s).toMatch(/All keys/);
    expect(s).toMatch(/g least power-line cost/);
    c.handleInput("\x1b");
    expect(c.view.state.mode).toBe("picture");
  });

  it("the conversion row names the style, cut-off and lines", () => {
    const pdk = artPanel({ root: tmp.path }, k).session.pdk;
    expect(
      conversionRow(
        {
          threshold: 90,
          invert: false,
          dither: false,
          square: 0.49,
          style: "outline",
          keepLines: true,
          weight: 1,
        },
        pdk,
      ),
    ).toBe(
      "outline · cut-off 90 · dark is metal · keep lines, weight +1 · squares 0.49 µm (every shape legal on its own)",
    );
  });

  it("says what art is, what pictures work, the layer, the hole spacing at this square size, how TapeLoop differs from the guide, and the judges", () => {
    const pdk = artPanel({ root: tmp.path }, k).session.pdk;
    const text = (square: number) =>
      artInfo({ pdk, pdkName: "sky130A", kind: "digital", checkImage: false, square })
        .flatMap((b) => [b.heading, ...b.text])
        .join("\n");
    const t = text(0.49);
    expect(t).toMatch(/met4 \(GDS 71\/20\)/);
    expect(t).toMatch(/strokes at least two squares thick/);
    expect(t).toMatch(/one square is left out every 5 squares \(2\.45 µm\) at 0\.49 µm squares/);
    expect(text(0.6)).toMatch(/every 3 squares \(1\.80 µm\) at 0\.6 µm squares/);
    expect(t).toMatch(/cannot be seen on the finished chip without removing layers/);
    expect(t).toMatch(/Tiny Tapeout's guide adds art as a block macro/);
    expect(t).toMatch(/gds_render\.png\) will not show the art/);
    expect(t).toMatch(/final judges/);
    expect(t).toMatch(/R sets it up/);
    const analog = artInfo({ pdk, pdkName: "sky130A", kind: "analog", checkImage: true })
      .flatMap((b) => b.text)
      .join("\n");
    expect(analog).toMatch(/adds capacitance/);
    expect(analog).toMatch(/LVS with art on a layout that has devices has not been proven yet/);
  });
});

describe("smaller squares (ADR 0013, Amendments, 2026-12-01)", () => {
  it("reopened art applied at the old square keeps it, says the smaller square is there, and z tries it", async () => {
    const { c } = artPanel({ root: tmp.path, initial: true, applied: true }, k);
    screen(c);
    await wait(60);
    expect(c.work?.conversion.square).toBe(0.49);
    expect(c.shapes?.squareNm).toBe(490);
    expect(c.shapes?.cleanup).toBeUndefined();
    expect(flat(screen(c))).toMatch(
      /Applied at 0\.49 µm squares\. z tries 0\.3 µm \(2\.7× as many\); nothing changes until you apply again\./,
    );
    const width = (c.shapes?.box.x1 ?? 0) - (c.shapes?.box.x0 ?? 0);
    c.handleInput("z");
    expect(c.work?.conversion.square).toBe(0.3);
    expect(Math.abs((c.shapes?.box.x1 ?? 0) - (c.shapes?.box.x0 ?? 0) - width)).toBeLessThanOrEqual(
      300,
    );
    expect(flat(screen(c))).toMatch(
      /0\.3 µm squares, the smallest: lone dots and small holes are cleaned up/,
    );
    expect(flat(screen(c))).toMatch(
      /survived · clean-up (\+\d+ −\d+ squares|changed nothing)/,
    );
    c.handleInput("z");
    expect(c.work?.conversion.square).toBe(0.49);
  });

  it("says how many screen pixels a square gets, and when that is too few to judge the art", () => {
    const { c } = artPanel({ root: tmp.path, initial: true, square: 0.3 }, k);
    const spec = c.compose();
    const die = { left: 0, bottom: 0, right: 161, top: 111.52 };
    spec.draw(busyLayout(1610, 1115), { ...die, width: 1610, height: 1115 });
    expect(flat(screen(c))).toMatch(/Each square is 3\.0 screen pixels here\./);
    spec.draw(busyLayout(240, 166), { ...die, width: 240, height: 166 });
    expect(flat(screen(c))).toMatch(
      /Each square is 0\.4 screen pixels here, too small to judge the art: b shows the picture beside its squares, \+ zooms in\./,
    );
  });

  it("pixel art not legal at one square a pixel starts at two, says why, and [ shows one with the changes in their colours", async () => {
    const speckled: Raster = (() => {
      const w = 40;
      const h = 24;
      const rgba = new Uint8Array(w * h * 4).fill(255);
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++)
          if ((x >= 4 && x < 14 && y >= 4 && y < 12) || (x * 7 + y * 13) % 29 === 0)
            rgba.set([0, 0, 0, 255], (y * w + x) * 4);
      return { width: w, height: h, rgba };
    })();
    const { c } = artPanel({ root: tmp.path, initial: true, square: 0.3 }, k);
    const w = c.work;
    if (!w) throw new Error("no work");
    w.raster = speckled;
    w.kind = undefined;
    c.handleInput("c");
    c.handleInput("P");
    expect(c.work?.placement.columns).toBe(80);
    screen(c);
    await wait(60);
    expect(flat(screen(c))).toMatch(
      /Two squares a pixel: at one, the clean-up would change \d+ pixels\. \[ goes to one, changes shown\./,
    );
    c.handleInput("\r");
    c.handleInput("p"); // the largest gap: away from the power lines
    c.handleInput("[");
    expect(c.work?.placement.columns).toBe(40);
    const removed = c.shapes?.cleanup?.removed.length ?? 0;
    expect(removed).toBeGreaterThan(0);
    expect(flat(screen(c))).toMatch(
      /clean-up \+\d+ −\d+ squares \(orange, red\)/,
    );
    const img = c.compose().draw(undefined, {
      left: 0,
      bottom: 0,
      right: 161,
      top: 111.52,
      width: 1610,
      height: 1115,
    });
    let red = 0;
    for (let i = 0; i < img.data.length; i += 4)
      if (img.data[i] === 132 && img.data[i + 1] === 36 && img.data[i + 2] === 42) red++;
    expect(red).toBeGreaterThan(0);
  });
});
