// /chip-art's panel (ADR 0013): the steps and every key, quick frames then the sharp picture, the
// stripes drawn honestly, typed values, the real check's rows, applying, reopening and removing in
// a project, and a terminal without pictures.
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { stripTerminalSequences } from "@earendil-works/pi-tui";
import { encodePng, readAppliedArt } from "@tapeloop/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createdFixture, isolateGit, tempDir } from "../../shared/test/helpers.ts";
import { ART_ROWS, artInfo, artKeys, CHIP_ART_SIZING } from "../extensions/ui/chip-art-panel.ts";
import { ink } from "../extensions/ui/ink.ts";
import { hostComponent, hostOverlayOptions } from "../extensions/ui/panel-host.ts";
import { loadTheme } from "../extensions/ui/themes.ts";
import { artPanel, testRaster } from "./chip-art-helpers.ts";

const theme = loadTheme("tapeloop-dark") as never;
const caps = { color: "truecolor", glyphs: "unicode", corners: "round" } as never;
const k = () => ink(theme, caps);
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
  columns = 120,
  rows = 40,
) => {
  const tui = { terminal: { columns, rows }, requestRender() {} };
  const host = hostComponent("chip-art", CHIP_ART_SIZING, panel as never, tui, theme, caps);
  const o = hostOverlayOptions(CHIP_ART_SIZING, () => tui)();
  return host
    .render(o.width)
    .map((l) => stripTerminalSequences(l))
    .join("\n");
};
const wait = (ms = 20) => new Promise((r) => setTimeout(r, ms));

describe("placing", () => {
  it("opens on the art as it was left, with its values, status and the real check's row", () => {
    const { c } = artPanel({ root: tmp.path, initial: true }, k);
    expect(c.step).toBe("place");
    const s = screen(c);
    expect(s).toMatch(/Chip art · tt_um_example/);
    expect(s).toMatch(
      /x 24\.20 y 30\.00 µm · 15\.68 × 11\.76 µm · 32 × 24 squares of 0\.49 µm · 0° · \d+% metal/,
    );
    expect(s).toMatch(/Fits: clear of the power lines and the pins/);
    expect(s).toMatch(/Real check not run: the precheck tools image is not installed/);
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
    expect(screen(c)).toMatch(/0°/);
    c.handleInput("<");
    expect(screen(c)).toMatch(/15° anticlockwise/);
  });

  it("fits to the largest gap, then the whole free space across the stripes, and says which", () => {
    const { c } = artPanel({ root: tmp.path, initial: true }, k);
    c.handleInput("r");
    expect(c.work?.placement.fit).toBe("gap");
    expect(c.shapes?.cleared).toBe(0);
    expect(screen(c)).toMatch(/fitted to the largest unbroken gap/);
    c.handleInput("p");
    expect(c.work?.placement.fit).toBe("whole");
    expect(c.shapes?.cleared).toBeGreaterThan(0);
    const s = screen(c);
    expect(s).toMatch(/Power lines pass through the art here; the picture is cleared around them/);
    c.handleInput("p");
    expect(c.work?.placement.fit).toBe("gap");
  });

  it("says when the art leaves the tile and when it covers the pin band", () => {
    const { c } = artPanel({ root: tmp.path, initial: true }, k);
    for (let i = 0; i < 30; i++) c.handleInput("\x1b[1;2C");
    expect(c.status?.state).toBe("outside");
    expect(screen(c)).toMatch(/Outside the tile/);
    const p2 = artPanel({ root: tmp.path, initial: true }, k).c;
    for (let i = 0; i < 13; i++) p2.handleInput("\x1b[1;2A");
    expect(p2.status?.state).toBe("covers");
    expect(screen(p2)).toMatch(/Over the pin band/);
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
    expect(screen(c)).toMatch(/pan · tab move/);
    c.handleInput("\x1b[C");
    expect(c.work?.placement.x).toBe(x0);
    c.handleInput("\t");
    c.handleInput("\x1b[C");
    expect(c.work?.placement.x).not.toBe(x0);
  });

  it("conversion: cut-off, swap, dithering, square size never below the rules", () => {
    const { c } = artPanel({ root: tmp.path, initial: true }, k);
    c.handleInput("c");
    expect(c.step).toBe("convert");
    expect(screen(c)).toMatch(
      /cut-off 128 · dark is metal · dithering off · squares 0\.49 µm \(the smallest the rules allow\)/,
    );
    c.handleInput("\x1b[C");
    c.handleInput("\x1b[1;2C");
    expect(c.work?.conversion.threshold).toBe(139);
    const metal = c.shapes?.metal ?? 0;
    c.handleInput("n");
    expect(c.work?.conversion.invert).toBe(true);
    expect(c.shapes?.metal).not.toBe(metal);
    c.handleInput("d");
    expect(c.work?.conversion.dither).toBe(true);
    c.handleInput("[");
    expect(c.work?.conversion.square).toBe(0.49);
    c.handleInput("]");
    expect(c.work?.conversion.square).toBe(0.5);
    c.handleInput("\r");
    expect(c.step).toBe("place");
  });
});

describe("the picture on screen", () => {
  it("draws a quick frame on each step once the background is there, and the sharp picture with the art after", async () => {
    const written: string[] = [];
    const { c, server } = artPanel(
      { root: tmp.path, initial: true, tui: { columns: 120, rows: 40, written } },
      k,
    );
    screen(c);
    await wait(400);
    await c.settleNow();
    await wait(50);
    screen(c);
    await wait(50);
    // The background: an overlay with no art, then a render.
    const firstOverlays = server.calls.filter((x) => x.op === "overlay");
    expect(
      firstOverlays.some((o) => Array.isArray(o.rects) && (o.rects as unknown[]).length === 0),
    ).toBe(true);
    // The stripes' corridors are always drawn.
    expect(
      firstOverlays.every(
        (o) => Array.isArray(o.corridors) && (o.corridors as unknown[]).length >= 8,
      ),
    ).toBe(true);
    const sent = written.length;
    c.handleInput("\x1b[C");
    expect(written.length).toBeGreaterThan(sent); // a quick frame went out at once
    await c.settleNow();
    await wait(50);
    const last = server.calls.filter((x) => x.op === "overlay").at(-1);
    expect((last?.rects as unknown[] | undefined)?.length).toBe(c.shapes?.rects.length);
  });

  it("without pictures shows the numbers, and s saves a picture of the art over the layout", async () => {
    const { c, server } = artPanel({ root: tmp.path, initial: true, pictures: false }, k);
    const s = screen(c);
    expect(s).toMatch(/cannot show pictures/);
    expect(s).toMatch(/s saves a picture/);
    expect(server.calls.filter((x) => x.op === "render")).toHaveLength(0);
    c.handleInput("s");
    await wait(50);
    const renders = server.calls.filter((x) => x.op === "render");
    expect(renders).toHaveLength(1);
    expect(String(renders[0]?.out)).toMatch(/\.tapeloop\/views\/saved\/tt_um_example-art-/);
    expect(screen(c)).toMatch(/Saved \.tapeloop\/views\/saved\//);
  });
});

describe("the picture step", () => {
  it("understands a dropped path, reads it, asks about keeping a copy, then shows the conversion", async () => {
    const seen: string[] = [];
    const dir = join(tmp.path, "My Pictures");
    const { c } = artPanel(
      {
        root: tmp.path,
        decode: async (p) => {
          seen.push(p);
          return {
            ok: true,
            raster: testRaster(),
            sha256: "d".repeat(64),
            format: "PNG",
            original: [32, 24],
            reduced: 1,
          };
        },
      },
      k,
    );
    expect(c.step).toBe("picture");
    for (const ch of `'${dir}/logo (1).png'`) c.handleInput(ch);
    c.handleInput("\r");
    await wait();
    expect(seen).toEqual([`${dir}/logo (1).png`]);
    expect(c.step).toBe("keep");
    const s = screen(c);
    expect(s).toMatch(/Keep a copy of the picture in the project\?/);
    expect(s).toMatch(/usually public/);
    c.handleInput("n");
    expect(c.work?.keepCopy).toBe(false);
    expect(c.step).toBe("convert");
    expect(c.work?.placement.fit).toBe("gap");
    expect(c.shapes?.cleared).toBe(0);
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
});

describe("applying and removing in a project", () => {
  it("shows the changes, writes them on enter, records them, reopens as left, and removes exactly", async () => {
    const dir = createdFixture("sky", tmp.path);
    const before = ["src/config.json", "src/project.v", "test/Makefile"].map((f) =>
      readFileSync(join(dir, f), "utf8"),
    );
    writeFileSync(
      join(dir, "logo.png"),
      encodePng({ width: 1, height: 1, data: new Uint8Array([0, 0, 0, 255]) }),
    );
    const { c } = artPanel({ root: dir, initial: true, target: { top: "tt_um_octocat_adder" } }, k);
    c.handleInput("\r");
    expect(c.step).toBe("review");
    let s = screen(c, 140, 60);
    expect(s).toMatch(/Apply the art: these changes/);
    expect(s).toMatch(/new {2}macros\/tt_um_example_art\.gds/);
    expect(s).toMatch(/\+\+\+ b\/src\/config\.json/);
    expect(s).toMatch(/real check has not run/);
    c.handleInput("\r");
    expect(c.step).toBe("message");
    s = screen(c);
    expect(s).toMatch(/Applied\./);
    expect(s).toMatch(/harden's evidence is now stale/);
    expect(s).toMatch(/Nothing was committed/);
    expect(existsSync(join(dir, "macros/tt_um_example_art.lef"))).toBe(true);
    const rec = readAppliedArt(dir);
    expect(rec).toHaveLength(1);
    expect(rec[0]?.placement.x).toBe(24.2);
    expect(readFileSync(join(dir, "src/config.json"), "utf8")).toMatch(/"MACROS"/);
    c.handleInput("\r");
    c.handleInput("x");
    expect(c.step).toBe("review");
    expect(screen(c, 140, 60)).toMatch(/Remove the art: these changes/);
    c.handleInput("\r");
    expect(screen(c)).toMatch(/Removed:/);
    expect(readAppliedArt(dir)).toEqual([]);
    expect(
      ["src/config.json", "src/project.v", "test/Makefile"].map((f) =>
        readFileSync(join(dir, f), "utf8"),
      ),
    ).toEqual(before);
    expect(existsSync(join(dir, "macros/tt_um_example_art.gds"))).toBe(false);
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
        target: { kind: "analog", top, mag: `mag/${top}.mag`, verilog: undefined },
      },
      k,
    );
    c.handleInput("\r");
    expect(screen(c, 140, 60)).toMatch(/\+use tt_um_example_art {2}art_0/);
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
    expect(screen(c)).toMatch(
      /removed from the Magic cells, but gds\/ and lef\/, which CI checks, still hold it/,
    );
    expect(readFileSync(join(dir, `mag/${top}.mag`), "utf8")).toBe(before);
    expect(existsSync(join(dir, "mag/tt_um_example_art.mag"))).toBe(false);
    c.handleInput("\x1b");
    expect(screen(c)).toMatch(/the exported files still hold the art/);
    expect(runs).toEqual(["export"]);
  });

  it("writes nothing when the art is not legal", () => {
    const dir = createdFixture("sky", join(tmp.path, "illegal"));
    const { c } = artPanel({ root: dir, initial: true }, k);
    for (let i = 0; i < 30; i++) c.handleInput("\x1b[1;2C");
    c.handleInput("\r");
    expect(c.step).toBe("message");
    expect(screen(c)).toMatch(/Nothing is written: Outside the tile/);
    expect(existsSync(join(dir, "macros"))).toBe(false);
  });
});

describe("the panel's text", () => {
  it("keeps /view-chip's keys for the view and its own for the art", () => {
    const place = artKeys("place", { panning: false, applied: true, pictures: true })[0] ?? "";
    for (const key of ["+/- zoom", "l layers", "i info", "s save", "q close"])
      expect(place).toContain(key);
    expect(place).toMatch(
      /←↑↓→ move \(shift ×10\) · \[ \] size \(\{ \} ×10\) · , \. turn \(< > 15°\)/,
    );
    expect(ART_ROWS).toBe(3);
  });

  it("says what art is, its layer, that it is hidden under the power metal and fill, the rules, how TapeLoop differs from the guide, and the judges", () => {
    const pdk = artPanel({ root: tmp.path }, k).session.pdk;
    const text = artInfo({ pdk, pdkName: "sky130A", kind: "digital", checkImage: false })
      .flatMap((b) => [b.heading, ...b.text])
      .join("\n");
    expect(text).toMatch(/met4 \(GDS 71\/20\)/);
    expect(text).toMatch(/cannot be seen on the finished chip without removing layers/);
    expect(text).toMatch(/Tiny Tapeout's guide adds art as a block macro/);
    expect(text).toMatch(/Logic can still be placed under the art/);
    expect(text).toMatch(/final judges/);
    const analog = artInfo({ pdk, pdkName: "sky130A", kind: "analog", checkImage: true })
      .flatMap((b) => b.text)
      .join("\n");
    expect(analog).toMatch(/adds capacitance/);
    expect(analog).toMatch(/LVS with art on a layout that has devices has not been proven yet/);
  });
});
