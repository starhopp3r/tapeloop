// biome-ignore-all lint/suspicious/noControlCharactersInRegex: Kitty graphics commands start with ESC.
// /chip-art live, with the real tools (ADR 0013, Amendments, 2026-11-30): the panel driven in a
// pseudo-terminal that answers Kitty's graphics query, with the real KLayout renderer, the pinned
// Pillow and, when Docker has it, the real check, on sky130A, ihp-sg13cmos5l, gf180mcuD and SKY
// analog. Opt-in: TAPELOOP_INTEGRATION=pdk,docker (the PDKs' layer files, TapeLoop's environments).
//
// Each digital project's layout is made from the repository's DEF fixture of that template's tile
// (the die, the power stripes and pins on the art layer) with dense wiring on the layers below, so
// the art competes with a real PDK's colours; the analog project is the analog fixture's export.
// Checked on the pictures the terminal receives, composed as the terminal composes them (the
// background, and the art's own picture placed over it, ADR 0013, Amendments, 2026-12-02): the
// default view (dark on light, the layout faint) and the bright-on-dark view reach the contrast
// target at every size on every PDK; the views; s saves what is on screen; the help.
import { copyFileSync, cpSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ART_DPRIME_TARGET,
  artContrast,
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
import { BANNER_DRAWN, FAUX_ARGS, makeSandbox, type Sandbox } from "../helpers.ts";
import { answerKitty, lastPlacement, transmitted } from "../kitty-terminal.ts";
import { PtySession } from "../pty.ts";

const ON = integrationEnabled("pdk") && integrationEnabled("docker");
const settle = (ms = 400) => new Promise((r) => setTimeout(r, ms));
const FIX = fileURLToPath(new URL("../../../shared/test/fixtures/", import.meta.url));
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

/**
 * What the terminal shows in the picture area on Place: the background with the art's picture over
 * it at its placement, cropped as placed; and the art's mask (coverage over half) and box.
 */
function shownPlace(
  raw: string,
  cell: { width: number; height: number },
  from = 0,
):
  | {
      image: Rgba;
      base: Rgba;
      mask: Uint8Array;
      box: { x0: number; y0: number; x1: number; y1: number };
      /** The art's mean brightness (0 to 255) where it covers the layout. */
      artLight: number;
    }
  | undefined {
  const sent = transmitted(raw);
  // Only a placement written after `from` (a key) counts: one from before is the old art.
  const placed = lastPlacement(raw.slice(from), cell);
  if (!placed) return undefined;
  const bg = sent.get(placed.parent);
  const layer = sent.get(placed.id);
  if (!bg || !layer) return undefined;
  const base = decodePng(bg.png);
  const art = decodePng(layer.png);
  const image: Rgba = { width: base.width, height: base.height, data: Uint8Array.from(base.data) };
  const mask = new Uint8Array(base.width * base.height);
  let light = 0;
  let lit = 0;
  const src = placed.source ?? { x: 0, y: 0, width: art.width, height: art.height };
  for (let y = 0; y < src.height; y++)
    for (let x = 0; x < src.width; x++) {
      const tx = placed.x + x;
      const ty = placed.y + y;
      if (tx < 0 || ty < 0 || tx >= base.width || ty >= base.height) continue;
      const s = ((src.y + y) * art.width + (src.x + x)) * 4;
      const a = (art.data[s + 3] ?? 0) / 255;
      const d = (ty * base.width + tx) * 4;
      for (let c = 0; c < 3; c++)
        image.data[d + c] = Math.round(
          (image.data[d + c] ?? 0) * (1 - a) + (art.data[s + c] ?? 0) * a,
        );
      if (a > 0.5) {
        mask[ty * base.width + tx] = 1;
        light += ((art.data[s] ?? 0) + (art.data[s + 1] ?? 0) + (art.data[s + 2] ?? 0)) / 3;
        lit++;
      }
    }
  return {
    image,
    base,
    mask,
    box: {
      x0: placed.x - src.x,
      y0: placed.y - src.y,
      x1: placed.x - src.x + art.width,
      y1: placed.y - src.y + art.height,
    },
    artLight: lit ? light / lit : 0,
  };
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
      const cell = { width: 18, height: 36 };
      const count = () =>
        (s.raw.match(/\x1b_Ga=[Tt],/g) ?? []).length +
        (s.raw.match(/\x1b_Ga=p,i=\d+,p=7,/g) ?? []).length;
      const waitNew = async (after: number, what: string, ms = 120_000) => {
        const end = Date.now() + ms;
        while (count() <= after) {
          if (Date.now() > end)
            throw new Error(
              `${what}: no picture or move in ${ms / 1000} s (${count()} so far)${await s.whereItStopped()}`,
            );
          await settle(100);
        }
      };
      /**
       * Waits for the art the terminal shows after a key, and returns it: a placement written after
       * `from` (the output's length when the key was sent), its picture and the layout's both
       * received whole, the frame ended, the art drawn `shade`, and as many columns wide as the
       * column says (a picture for an earlier size is not this one). On a throttled CPU the art's
       * placement waits behind a picture sent ahead for the next step (written a slice at a time),
       * seconds after the layout appeared (2026-12-05, load 128: absent 2.7 s after the first new
       * picture, there 5 s later); a fixed pause guessed that time and lost.
       */
      let squarePx0: number | undefined;
      const artShown = async (from: number, shade: string, what: string, ms = 180_000) => {
        const end = Date.now() + ms;
        let seen = "nothing placed";
        for (;;) {
          const f = s.frameComplete() ? shownPlace(s.raw, cell, from) : undefined;
          if (f) {
            const cols = columnsShown();
            const squarePx = (f.box.x1 - f.box.x0) / Math.max(1, cols);
            const dark = f.artLight < 128;
            const sized =
              squarePx0 === undefined || Math.abs(squarePx - squarePx0) / squarePx0 < 0.02;
            if (dark === (shade === "dark on light") && sized) {
              squarePx0 ??= squarePx;
              return { f, cols, squarePx };
            }
            seen = `art ${f.box.x1 - f.box.x0} px wide for ${cols} columns (${squarePx.toFixed(2)} px a square, ${squarePx0?.toFixed(2) ?? "-"} at first), brightness ${f.artLight.toFixed(0)}`;
          }
          if (Date.now() > end)
            throw new Error(
              `${what}: the art over the layout never came in ${ms / 1000} s; last seen: ${seen}${await s.whereItStopped()}`,
            );
          await settle(100);
        }
      };
      const columnsShown = () => {
        const m = [...s.text().matchAll(/Size\s+(\d+) × \d+ squares/g)].at(-1);
        return Number(m?.[1] ?? 0);
      };
      try {
        await s.waitForMatch(BANNER_DRAWN);
        await s.command("/chip-art");
        await s.waitForText("PICTURE", 120_000);
        s.write(picture);
        await settle();
        s.write("\r");
        await s.waitForText("Use this picture", 60_000);
        s.write("\r");
        await s.waitForText("● 2 Style", 60_000);
        await settle(3000);
        s.write("\r");
        await s.waitForText("● 3 Adjust", 30_000);
        await settle(2000);
        const results: string[] = [];
        for (const shade of ["dark on light", "bright on dark"] as const) {
          if (shade === "bright on dark") {
            // Drawn as, in Adjust: the row above Reset to suggested.
            s.write("\x1b");
            await s.waitForText("● 3 Adjust", 30_000);
            for (let i = 0; i < 10; i++) s.write("\x1b[B");
            await settle(300);
            s.write("\x1b[A");
            await settle(300);
            s.write("\x1b[C");
            await s.waitForText("bright on dark", 10_000);
          }
          const enter = s.raw.length;
          s.write("\r");
          await s.waitForText("● 4 Place", 30_000);
          // The default view at every size: whole free space, the largest gap, smaller, much smaller.
          for (const keys of [[], ["p"], ["{", "{"], ["{", "{", "{", "{"]]) {
            // One key at a time, each waited for, so the art read is the last key's, never one
            // between.
            let shown = await artShown(enter, shade, `${shade}: Place`);
            for (const k of keys) {
              const from = s.raw.length;
              s.write(k);
              shown = await artShown(from, shade, `${shade}: after ${k}`);
            }
            const { f, cols, squarePx } = shown;
            const d = artContrast(f.image, f.base, f.mask, squarePx, f.box);
            results.push(
              `${shade}, ${keys.join("") || "whole"}: d′ ${d.dprime.toFixed(1)} (${cols} columns, ${squarePx.toFixed(2)} px a square)`,
            );
            if (process.env.ART_DUMP)
              writeFileSync(
                join(
                  process.env.ART_DUMP,
                  `${c.template}-${shade.split(" ")[0]}-${keys.join("") || "whole"}.png`,
                ),
                encodePng(f.image),
              );
            expect(d.dprime, results.join("; ")).toBeGreaterThanOrEqual(ART_DPRIME_TARGET);
          }
          // Back to the whole free space for the next view.
          s.write("p");
          await settle(800);
          s.write("p");
          await settle(800);
        }
        // The views: as drawn, alone, and back.
        let n = count();
        s.write("v");
        await waitNew(n, "v (as drawn)");
        n = count();
        s.write("v");
        await waitNew(n, "v (alone)");
        const back = s.raw.length;
        s.write("v");
        const last = (await artShown(back, "bright on dark", "v (back to dimmed)")).f;
        // s saves exactly the picture on screen.
        s.write("s");
        await s.waitForMatch(/Saved \.tapeloop\/views\/saved\/\S+\.png/, 60_000);
        const name = [...s.text().matchAll(/Saved (\.tapeloop\/views\/saved\/\S+?\.png)/g)].at(
          -1,
        )?.[1] as string;
        const file = decodePng(readFileSync(join(dir, name)));
        expect([file.width, file.height]).toEqual([last.image.width, last.image.height]);
        // The help, with every key and the information.
        s.write("?");
        await s.waitForText("KEYS", 10_000);
        s.write("\x1b");
        await settle(300);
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
