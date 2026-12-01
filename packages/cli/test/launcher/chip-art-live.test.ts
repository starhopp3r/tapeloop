// /chip-art live, with the real tools (ADR 0013, Amendments, 2026-11-30): the panel driven in a
// pseudo-terminal that answers Kitty's graphics query, with the real KLayout renderer, the pinned
// Pillow and, when Docker has it, the real check, on sky130A, ihp-sg13cmos5l, gf180mcuD and SKY
// analog. Opt-in: TAPELOOP_INTEGRATION=pdk,docker (the PDKs' layer files, TapeLoop's environments).
//
// Each digital project's layout is made from the repository's DEF fixture of that template's tile
// (the die, the power stripes and pins on the art layer) with dense wiring on the layers below, so
// the art competes with a real PDK's colours; the analog project is the analog fixture's export.
// Checked on the pictures the terminal receives: the default view reaches the contrast target at
// every size, the three views and the picture view, s saves what is on screen, the timing figure,
// and every new key.
import { copyFileSync, cpSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  ART_DPRIME_TARGET,
  type Conversion,
  checkArt,
  convert,
  decodePng,
  encodePng,
  type GdsShape,
  integrationEnabled,
  loadArtData,
  minSquare,
  parseDefLayer,
  type Rgba,
  squareRules,
  writeGds,
} from "@tapeloop/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createdFixture } from "../../../shared/test/helpers.ts";
import { FAUX_ARGS, makeSandbox, type Sandbox } from "../helpers.ts";
import { answerKitty, pictures } from "../kitty-terminal.ts";
import { PtySession } from "../pty.ts";

const ON = integrationEnabled("pdk") && integrationEnabled("docker");
const settle = (ms = 400) => new Promise((r) => setTimeout(r, ms));
const FIX = new URL("../../../shared/test/fixtures/", import.meta.url).pathname;
const TOP = "tt_um_octocat_adder";

/** Layers below the art layer, for dense wiring: [layer, datatype] per PDK. */
const BELOW: Record<string, [number, number][]> = {
  sky130A: [
    [67, 20],
    [68, 20],
    [69, 20],
    [70, 20],
  ],
  "ihp-sg13cmos5l": [
    [8, 0],
    [10, 0],
    [30, 0],
  ],
  gf180mcuD: [
    [34, 0],
    [36, 0],
    [42, 0],
  ],
};

/** A layout like a harden's: the die's boundary, the DEF's stripes and pins, dense lower wiring. */
function layoutFromDef(defFile: string, pdkName: string): Buffer {
  const pdk = loadArtData().pdks[pdkName];
  if (!pdk) throw new Error(pdkName);
  const def = parseDefLayer(readFileSync(defFile, "utf8"), pdk.layer.lef);
  const shapes: GdsShape[] = [];
  const [L, D] = pdk.layer.gds;
  const [bl, bd] = pdk.boundary.gds;
  shapes.push({ ...def.die, layer: bl, datatype: bd });
  for (const s of [...def.stripes, ...def.pins]) shapes.push({ ...s, layer: L, datatype: D });
  const below = BELOW[pdkName] ?? [];
  let seed = 7;
  const rnd = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
  for (let y = def.die.y0 + 1000; y < def.die.y1 - 1000; y += 2720) {
    shapes.push({
      x0: def.die.x0 + 500,
      y0: y,
      x1: def.die.x1 - 500,
      y1: y + 480,
      layer: below[1]?.[0] ?? 0,
      datatype: below[1]?.[1] ?? 0,
    });
    for (let x = def.die.x0 + 1000; x < def.die.x1 - 2000; x += 900 + Math.floor(rnd() * 2000)) {
      const [ly, dt] = below[Math.floor(rnd() * below.length)] ?? [0, 0];
      const w = 200 + Math.floor(rnd() * 1200);
      const h = 300 + Math.floor(rnd() * 2000);
      shapes.push({
        x0: x,
        y0: y + 500,
        x1: x + w,
        y1: Math.min(def.die.y1 - 500, y + 500 + h),
        layer: ly,
        datatype: dt,
      });
    }
  }
  return writeGds({ name: "TEST", dbu: 0.001, cells: [{ name: TOP, shapes }] });
}

/** A thin-line logo, the kind keep lines is for. */
function logoPng(): Buffer {
  const w = 300;
  const h = 300;
  const data = new Uint8Array(w * h * 4).fill(255);
  // Anti-aliased, as a drawing exported from an editor is: grey at the stroke's edges, so it has
  // many colours and is taken for a drawing, not pixel art.
  const put = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= w || y >= h) return;
    data.set([0, 0, 0, 255], (Math.floor(y) * w + Math.floor(x)) * 4);
    for (const [dx, dy] of [
      [-1, 0],
      [1, 0],
      [0, -1],
      [0, 1],
    ] as const) {
      const xx = Math.floor(x) + dx;
      const yy = Math.floor(y) + dy;
      // Many grey levels, as an editor's smoothing gives.
      const v = 70 + ((xx * 7 + yy * 13) % 160);
      const o = (yy * w + xx) * 4;
      if (xx >= 0 && yy >= 0 && xx < w && yy < h && (data[o] ?? 0) > v) data.set([v, v, v, 255], o);
    }
  };
  for (let a = 0; a < 2000; a++) {
    const t = (a * Math.PI) / 1000;
    for (let d = 0; d < 2; d++) put(150 + (130 - d) * Math.cos(t), 150 + (130 - d) * Math.sin(t));
  }
  for (let i = 60; i < 240; i++) {
    put(i, 100);
    put(i, 101);
    put(150, i);
    put(151, i);
    put(i, i);
    put(i + 1, i);
  }
  return encodePng({ width: w, height: h, data });
}

/** d′ of a dimmed-view frame: art pixels are the solid art colour; blocks of a square's size. */
function frameContrast(img: Rgba, columns: number): { dprime: number; artPixels: number } {
  const W = img.width;
  const H = img.height;
  const mask = new Uint8Array(W * H);
  let x0 = W;
  let x1 = 0;
  let y0 = H;
  let y1 = 0;
  let n = 0;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const o = (y * W + x) * 4;
      if (img.data[o] === 255 && img.data[o + 1] === 255 && img.data[o + 2] === 255) {
        mask[y * W + x] = 1;
        n++;
        x0 = Math.min(x0, x);
        x1 = Math.max(x1, x);
        y0 = Math.min(y0, y);
        y1 = Math.max(y1, y);
      }
    }
  if (n === 0) return { dprime: 0, artPixels: 0 };
  const k = Math.max(1, Math.round((x1 - x0 + 1) / columns));
  const lum = (p: number) =>
    0.2126 * (img.data[p * 4] ?? 0) +
    0.7152 * (img.data[p * 4 + 1] ?? 0) +
    0.0722 * (img.data[p * 4 + 2] ?? 0);
  const art: number[] = [];
  const non: number[] = [];
  for (let y = y0; y + k <= y1 + 1; y += k)
    for (let x = x0; x + k <= x1 + 1; x += k) {
      let s = 0;
      let c = 0;
      for (let yy = y; yy < y + k; yy++)
        for (let xx = x; xx < x + k; xx++) {
          s += lum(yy * W + xx);
          c += mask[yy * W + xx] ?? 0;
        }
      const m = s / (k * k);
      if (c / (k * k) > 0.5) art.push(m);
      else if (c / (k * k) < 0.1) non.push(m);
    }
  const mean = (a: number[]) => a.reduce((p, q) => p + q, 0) / Math.max(1, a.length);
  const mn = mean(non);
  const clutter = Math.max(2, Math.sqrt(mean(non.map((v) => (v - mn) ** 2))));
  return { dprime: (mean(art) - mn) / clutter, artPixels: n };
}

const CASES = [
  { template: "sky", pdk: "sky130A", def: "sky" },
  { template: "ihp", pdk: "ihp-sg13cmos5l", def: "ihp" },
  { template: "gf", pdk: "gf180mcuD", def: "gf" },
  { template: "sky-analog", pdk: "sky130A", def: undefined },
] as const;

describe.skipIf(!ON)("/chip-art live with the real tools", () => {
  let sb: Sandbox;
  beforeEach(() => {
    sb = makeSandbox();
  });
  afterEach(() => sb.cleanup());

  for (const c of CASES)
    it(`${c.template} (${c.pdk}): the art stands out in the default view at every size, the views, the picture view, save, timing and the keys`, {
      timeout: 600_000,
    }, async () => {
      // The real toolchain (PDKs, KLayout's and Pillow's environments), linked into the sandbox.
      const tools = join(sb.home, ".tapeloop", "toolchain");
      mkdirSync(tools, { recursive: true });
      for (const d of ["pdk", "venvs"])
        symlinkSync(join(homedir(), ".tapeloop", "toolchain", d), join(tools, d));
      // Docker's own configuration (Colima's socket), so the real check can run when its image is here.
      try {
        symlinkSync(join(homedir(), ".docker"), join(sb.home, ".docker"));
      } catch {}
      writeFileSync(
        join(sb.home, ".tapeloop", "tapeloop.json"),
        JSON.stringify({ art: { checkImage: "declined" } }),
      );
      let dir: string;
      if (c.def) {
        dir = createdFixture(c.template, sb.cwd);
        mkdirSync(join(dir, "runs/wokwi/final/def"), { recursive: true });
        mkdirSync(join(dir, "runs/wokwi/final/gds"), { recursive: true });
        copyFileSync(
          join(FIX, "art", "def", `${c.def}.def`),
          join(dir, `runs/wokwi/final/def/${TOP}.def`),
        );
        writeFileSync(
          join(dir, `runs/wokwi/final/gds/${TOP}.gds`),
          layoutFromDef(join(FIX, "art", "def", `${c.def}.def`), c.pdk),
        );
      } else {
        dir = join(sb.cwd, "analog");
        cpSync(join(FIX, "analog", "project"), dir, { recursive: true });
        mkdirSync(join(dir, ".tapeloop"), { recursive: true });
        writeFileSync(
          join(dir, ".tapeloop/project.json"),
          `${JSON.stringify({ schemaVersion: 1, template: "sky-analog", pdk: "sky130A" }, null, 2)}\n`,
        );
      }
      const picture = join(sb.root, "logo.png");
      writeFileSync(picture, logoPng());
      const s = new PtySession(
        { ...sb, cwd: dir },
        ["--tui-mode", "fullscreen", ...FAUX_ARGS],
        { PATH: process.env.PATH ?? "" },
        { cols: 150, rows: 46, raw: true },
      );
      const stop = answerKitty(s, { width: 18, height: 36 });
      const shown = () => pictures(s.raw).map((p) => decodePng(p.png));
      // A new picture, or, when the key left the picture as it was (fitting to a gap the art
      // already fills), the one on screen.
      const waitNew = async (after: number, ms = 8_000) => {
        const end = Date.now() + ms;
        while (Date.now() < end) {
          if (pictures(s.raw).length > after) {
            await settle(300);
            return;
          }
          await settle(100);
        }
      };
      const columnsShown = () => {
        // The Size row's value (it may wrap under its label in the list).
        const m = [...s.text().matchAll(/(\d+) × \d+ squares \(/g)].at(-1);
        return Number(m?.[1] ?? 0);
      };
      try {
        await s.waitForText("Chip design harness for Tiny Tapeout");
        await s.command("/chip-art");
        await s.waitForText("The picture", 120_000);
        s.write(picture);
        await settle();
        s.write("\r");
        await s.waitForText("● 2 Style", 60_000);
        // The Style step: the four previews, metal dark on a light ground. Each step's picture
        // arrives after its text: wait for the one that shows it.
        const untilShown = async (ok: (p: Rgba) => boolean, what: string) => {
          const end = Date.now() + 30_000;
          while (Date.now() < end) {
            const p = shown().at(-1);
            if (p && ok(p)) return p;
            await settle(200);
          }
          throw new Error(`no picture with ${what}`);
        };
        const hasGround = (p: Rgba) => {
          for (let i = 0; i < p.data.length; i += 4) if (p.data[i] === 250) return true;
          return false;
        };
        await untilShown(hasGround, "the previews' light ground");
        s.write("\r");
        await s.waitForText("● 3 Adjust", 30_000);
        // Adjust: the picture beside its squares, on the light ground from its top-left corner.
        await untilShown((p) => p.data[0] === 250, "the picture view's light ground");
        let n = pictures(s.raw).length;
        s.write("\r");
        await s.waitForText("● 4 Place", 30_000);
        await s.waitForText("Arrows move the art", 30_000);
        // The default view at every size: whole free space, the largest gap, smaller, much smaller.
        const results: string[] = [];
        for (const keys of [[], ["p"], ["{", "{"], ["{", "{", "{", "{"]]) {
          n = pictures(s.raw).length;
          for (const k of keys) {
            s.write(k);
            await settle(150);
          }
          if (keys.length) await waitNew(n);
          else await settle(2000);
          const f = frameContrast(shown().at(-1) as Rgba, columnsShown());
          results.push(
            `${keys.join("") || "whole"}: d′ ${f.dprime.toFixed(1)} (${f.artPixels} art pixels, ${columnsShown()} columns)`,
          );
          expect(f.artPixels, results.join("; ")).toBeGreaterThan(0);
          expect(f.dprime, results.join("; ")).toBeGreaterThanOrEqual(ART_DPRIME_TARGET);
        }
        // The smaller squares (ADR 0013, Amendments, 2026-11-30, smaller squares): the art starts at
        // the smallest square, the row under it says how many screen pixels a square gets, and z
        // switches to the whole square and back.
        // The smaller squares: the art starts at the smallest square; z switches to the whole
        // square (fewer columns, the same size) and back. Details say how many screen pixels a square gets.
        await settle(1000);
        const startCols = columnsShown();
        n = pictures(s.raw).length;
        s.write("z");
        await waitNew(n);
        await settle(1000);
        expect(columnsShown()).toBeLessThan(startCols);
        n = pictures(s.raw).length;
        s.write("z");
        await waitNew(n);
        await settle(1000);
        // Back at the smallest square: the same size, to within a square's rounding each way.
        expect(Math.abs(columnsShown() - startCols)).toBeLessThanOrEqual(2);
        s.write("i");
        await s.waitForMatch(/each square is [\d.]+ screen pixels in this view/, 10_000);
        s.write("\x1b");
        await settle(300);
        // The views: full, alone (plain background), back to dimmed; the picture view.
        n = pictures(s.raw).length;
        s.write("v");
        await waitNew(n);
        n = pictures(s.raw).length;
        s.write("v");
        await waitNew(n);
        const alone = shown().at(-1) as Rgba;
        let plain = 0;
        // Art only: metal dark on the light ground, as the picture is drawn.
        for (let i = 0; i < alone.data.length; i += 4)
          if (alone.data[i] === 250 && alone.data[i + 1] === 250) plain++;
        expect(plain).toBeGreaterThan(alone.width * alone.height * 0.5);
        s.write("v");
        n = pictures(s.raw).length;
        s.write("b");
        await waitNew(n);
        s.write("b");
        await settle(800);
        // s saves exactly the picture on screen.
        const saved = new Promise<void>((resolve) => {
          const t = setInterval(() => {
            if (/Saved \.tapeloop\/views\/saved\/\S+\.png/.test(s.text())) {
              clearInterval(t);
              resolve();
            }
          }, 100);
        });
        s.write("s");
        await saved;
        const name = [...s.text().matchAll(/Saved (\.tapeloop\/views\/saved\/\S+?\.png)/g)].at(
          -1,
        )?.[1] as string;
        const file = decodePng(readFileSync(join(dir, name)));
        const last = shown().at(-1) as Rgba;
        expect(Buffer.from(file.data).equals(Buffer.from(last.data))).toBe(true);
        // The timing figure.
        s.write("\x1b[C");
        await settle(800);
        s.write("i");
        await s.waitForText("Last key to picture on screen", 10_000);
        s.write("\x1b");
        await settle(300); // esc and ? at once would read as one alt chord
        // Every key, listed.
        s.write("?");
        await s.waitForText("All keys", 10_000);
        s.write("\x1b");
        s.write("q");
        await settle(500);
        process.stdout.write(`${c.template}: ${results.join("; ")}\n`);
      } finally {
        stop();
        await s.quit();
      }
    });

  it("the conversion the live runs use is legal by the instant check on every PDK, at the smallest square", () => {
    const img = decodePng(logoPng());
    for (const name of ["sky130A", "ihp-sg13cmos5l", "gf180mcuD"]) {
      const pdk = loadArtData().pdks[name];
      if (!pdk) throw new Error(`no art data for ${name}`);
      const conv: Conversion = {
        threshold: 128,
        invert: false,
        dither: false,
        square: minSquare(pdk).size,
        keepLines: true,
      };
      const s = convert(
        { width: img.width, height: img.height, rgba: img.data },
        conv,
        { x: 0, y: 0, columns: 80, angle: 0 },
        { rules: squareRules(pdk, conv.square) },
      );
      expect(s.metal).toBeGreaterThan(0);
      expect(checkArt(s, pdk, undefined).problems, name).toEqual([]);
    }
  });
});
