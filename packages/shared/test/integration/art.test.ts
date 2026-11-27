// Silicon art with the real tools (ADR 0013). Opt-in: TAPELOOP_INTEGRATION=pdk (Pillow and
// KLayout's module in TapeLoop's environments) and docker (the precheck tools image).
//
// - Pictures are read by the pinned Pillow: PNG, JPEG, BMP, transparency, EXIF turning.
// - Legal at any setting: for each PDK, a set of pictures (a solid block, a checkerboard, thin
//   lines, a dithered photograph, a transparent PNG, a very small and a very large picture) at
//   many sizes and angles, plus the art cleared around real power stripes and GF's solid-metal
//   rule, all pass CI precheck's own Magic and KLayout rules in the precheck tools image; a
//   corner-touching pair fails them, so the check is known to run.
// - What you see is what is written: the panel's preview (the overlay's rectangles) and the
//   written GDS drawn by /view-chip's renderer give the same picture, within one pixel.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
  type ArtPdk,
  artGds,
  type Conversion,
  checkPdkRoot,
  convert,
  decodePicture,
  decodePng,
  defaultRunner,
  digitalSpace,
  type GdsShape,
  imagePresent,
  integrationEnabled,
  loadArtData,
  loadPins,
  localLaunch,
  maxSquare,
  minSquare,
  type NmBox,
  parseDefLayer,
  pillowSetup,
  precheckImage,
  type Raster,
  RenderServer,
  runRealCheck,
  slotLimit,
  toolDirs,
  viewerSetup,
  writeGds,
} from "../../src/index.js";

const pdkOn = integrationEnabled("pdk");
const dockerOn = integrationEnabled("docker");
// Under the home directory: Docker in Colima (and Docker Desktop's default) shares only that.
const base = join(homedir(), ".cache", "tapeloop-tests");
mkdirSync(base, { recursive: true });
const tmp = (() => {
  const path = mkdtempSync(join(base, "art-int-"));
  return { path, cleanup: () => rmSync(path, { recursive: true, force: true }) };
})();
afterAll(() => {
  if (!process.env.TAPELOOP_KEEP_ART_REPORTS) tmp.cleanup();
});
const pins = loadPins();
const data = loadArtData();
const FIX = new URL("../fixtures/art/", import.meta.url);

// ---- pictures ----------------------------------------------------------------------------------

function raster(w: number, h: number, f: (x: number, y: number) => [number, number]): Raster {
  const rgba = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const [v, a] = f(x, y);
      rgba.set([v, v, v, a], (y * w + x) * 4);
    }
  return { width: w, height: h, rgba };
}

const PICTURES: { name: string; r: Raster; dither?: boolean }[] = [
  { name: "solid block", r: raster(40, 30, () => [0, 255]) },
  { name: "checkerboard", r: raster(24, 24, (x, y) => [(x + y) % 2 ? 0 : 255, 255]) },
  {
    name: "thin lines",
    r: raster(60, 40, (x, y) => [
      x % 7 === 0 || y % 9 === 0 || x === y || x === 59 - y ? 0 : 255,
      255,
    ]),
  },
  {
    name: "dithered photograph",
    r: raster(120, 90, (x, y) => [Math.round(127 + 120 * Math.sin(x / 9) * Math.cos(y / 7)), 255]),
    dither: true,
  },
  {
    name: "transparent PNG",
    r: raster(50, 50, (x, y) => {
      const d = Math.hypot(x - 25, y - 25);
      return d < 20 ? [d < 12 ? 0 : 255, 255] : [0, 0];
    }),
  },
  { name: "very small", r: raster(3, 2, (x) => [x === 1 ? 255 : 0, 255]) },
  {
    name: "very large",
    r: raster(1600, 1200, (x, y) => [(x * 7 + y * 13) % 256, 255]),
    dither: true,
  },
];

/** Sizes (columns) and angles each picture is tried at. */
const SETTINGS: [number, number][] = [
  [3, 0],
  [40, 1],
  [90, 15],
  [60, 45],
  [120, 90],
  [75, -133],
];

/** Every picture at every setting, laid out apart in one cell, for one real check per PDK. */
function variants(
  p: ArtPdk,
  extra: { square?: number; keepouts?: NmBox[]; origin?: [number, number] }[] = [],
) {
  const sq = minSquare(p).size;
  const shapes: GdsShape[] = [];
  const [L, D] = p.layer.gds;
  // The variants go above the tile (y from 200 µm); art across the tile's stripes stays in the tile.
  let x = 0;
  let y = 200;
  let rowH = 0;
  let count = 0;
  const limit = slotLimit(p);
  const place = (
    r: Raster,
    conv: Conversion,
    columns: number,
    angle: number,
    keepouts: NmBox[] = [],
    at?: [number, number],
  ) => {
    const pos = at ?? [x, y];
    const s = convert(
      r,
      conv,
      { x: pos[0], y: pos[1], columns, angle },
      {
        keepouts,
        ...(limit !== undefined ? { slotLimit: limit } : {}),
      },
    );
    for (const rect of s.rects) shapes.push({ ...rect, layer: L, datatype: D });
    count++;
    if (!at) {
      const w = (s.box.x1 - s.box.x0) / 1000;
      const h = (s.box.y1 - s.box.y0) / 1000;
      x += w + 5;
      rowH = Math.max(rowH, h);
      if (x > 800) {
        x = 0;
        y += rowH + 5;
        rowH = 0;
      }
    }
    return s;
  };
  for (const pic of PICTURES)
    for (const [cols, angle] of SETTINGS)
      place(
        pic.r,
        { threshold: 128, invert: false, dither: pic.dither === true, square: sq },
        cols,
        angle,
      );
  // Larger squares, swapped, and the art across real power stripes, cleared around them.
  for (const e of extra) {
    const r = PICTURES[3]?.r as Raster;
    place(
      r,
      { threshold: 100, invert: true, dither: true, square: e.square ?? sq },
      200,
      7,
      e.keepouts ?? [],
      e.origin,
    );
  }
  return { shapes, count };
}

function gdsOf(cell: string, shapes: GdsShape[]): Buffer {
  return writeGds({ name: "TEST", dbu: 0.001, cells: [{ name: cell, shapes }] });
}

// ---- the tests ---------------------------------------------------------------------------------

describe.skipIf(!pdkOn)("pictures read with the pinned Pillow", () => {
  it("reads PNG, JPEG and BMP, keeps transparency, turns by EXIF, and gives the same pixels twice", async () => {
    const pil = await pillowSetup(defaultRunner, tmp.path, pins);
    if (!pil.ready)
      throw new Error(
        `Pillow's environment is not ready: ${pil.why} (run /chip-art once, or doctor)`,
      );
    const make = String.raw`
import sys
from PIL import Image
d = sys.argv[1]
im = Image.new("RGBA", (6, 4), (255, 255, 255, 0))
for x in range(3): im.putpixel((x, 0), (0, 0, 0, 255))
im.save(d + "/t.png")
im.convert("RGB").save(d + "/t.bmp")
im.convert("RGB").save(d + "/t.jpg", quality=95)
ex = Image.Exif(); ex[0x0112] = 6
im.convert("RGB").save(d + "/turned.jpg", quality=95, exif=ex)
open(d + "/t.txt", "w").write("not a picture")
`;
    execFileSync(pil.python, ["-I", "-c", make, tmp.path]);
    const cache = join(tmp.path, "cache");
    const png = await decodePicture(
      defaultRunner,
      tmp.path,
      pil.python,
      pil.pillow,
      join(tmp.path, "t.png"),
      cache,
    );
    expect(png.ok && png.raster.width).toBe(6);
    if (!png.ok) return;
    expect(png.raster.rgba[3]).toBe(255);
    expect(png.raster.rgba[3 * 4 + 3]).toBe(0); // transparent stays transparent
    for (const f of ["t.bmp", "t.jpg"]) {
      const d = await decodePicture(
        defaultRunner,
        tmp.path,
        pil.python,
        pil.pillow,
        join(tmp.path, f),
        cache,
      );
      expect(d.ok, f).toBe(true);
    }
    const turned = await decodePicture(
      defaultRunner,
      tmp.path,
      pil.python,
      pil.pillow,
      join(tmp.path, "turned.jpg"),
      cache,
    );
    expect(turned.ok && [turned.raster.width, turned.raster.height]).toEqual([4, 6]);
    const again = await decodePicture(
      defaultRunner,
      tmp.path,
      pil.python,
      pil.pillow,
      join(tmp.path, "t.png"),
      join(tmp.path, "cache2"),
    );
    expect(again.ok && Buffer.from(again.raster.rgba).equals(Buffer.from(png.raster.rgba))).toBe(
      true,
    );
    const txt = await decodePicture(
      defaultRunner,
      tmp.path,
      pil.python,
      pil.pillow,
      join(tmp.path, "t.txt"),
      cache,
    );
    expect(txt.ok).toBe(false);
    if (!txt.ok) expect(txt.why).toMatch(/PNG, JPEG or BMP/);
  });
});

const PDKS: { pdk: string; template: string; def?: string; layer: string }[] = [
  { pdk: "sky130A", template: "sky", def: "sky", layer: "met4" },
  { pdk: "ihp-sg13cmos5l", template: "ihp", def: "ihp", layer: "Metal4" },
  { pdk: "gf180mcuD", template: "gf", def: "gf", layer: "Metal4" },
];

describe.skipIf(!(pdkOn && dockerOn))("legal at any setting, by CI precheck's own rules", () => {
  const img = precheckImage(pins.precheck, toolDirs());
  for (const c of PDKS)
    it(`${c.pdk}: every picture at every size and angle, and art across real power stripes, passes`, {
      timeout: 900_000,
    }, async () => {
      const p = data.pdks[c.pdk];
      const pin = pins.templates[c.template];
      if (!p || !pin) throw new Error(`no data for ${c.pdk}`);
      if (!(await imagePresent(defaultRunner, tmp.path, img.tag)))
        throw new Error(`${img.tag} is not built: open /chip-art once and accept the check image`);
      const root = checkPdkRoot(toolDirs(), pin);
      if (!root.ready)
        throw new Error(`${c.pdk} at precheck's version (${root.version}) is not in ${root.root}`);
      const def = parseDefLayer(readFileSync(new URL(`def/${c.def}.def`, FIX), "utf8"), c.layer);
      const space = digitalSpace(def, {
        spacingNm: Math.round(
          Math.max(
            ...p.rules
              .filter((r) => r.kind === "space" || r.kind === "wideSpace")
              .map((r) => r.value ?? 0),
          ) * 1000,
        ),
        marginNm: 200,
        pinBandNm: 10000,
        source: "def",
      });
      // The art across the tile's stripes, in the tile, cleared around them; and larger squares above.
      const { shapes, count } = variants(p, [
        {
          keepouts: space.keepouts,
          origin: [(space.room.x0 + 2000) / 1000, (space.room.y0 + 2000) / 1000],
        },
        { square: Math.min(minSquare(p).size * 2, maxSquare(p)) },
      ]);
      // The stripes themselves are added, as the harden draws them, so spacing to them is checked.
      const [L, D] = p.layer.gds;
      for (const s of def.stripes) shapes.push({ ...s, layer: L, datatype: D });
      const dir = join(tmp.path, c.pdk);
      const gds = join(dir, "art.gds");
      mkdirSync(dir, { recursive: true });
      writeFileSync(gds, gdsOf("art_variants", shapes));
      const r = await runRealCheck({
        run: defaultRunner,
        image: img.tag,
        pdk: c.pdk,
        pdkRoot: root.root,
        gds,
        cell: "art_variants",
        out: join(dir, "reports"),
        root: tmp.path,
      });
      expect(r.ran, r.line).toBe(true);
      expect(r.findings, `${count} variants: ${r.line}`).toEqual([]);
      // The negative control: two minimum squares touching only at a corner.
      const sq = Math.round(minSquare(p).size * 1000);
      const bad = join(dir, "bad.gds");
      writeFileSync(
        bad,
        gdsOf("bad", [
          { x0: 1000, y0: 1000, x1: 1000 + sq, y1: 1000 + sq, layer: L, datatype: D },
          {
            x0: 1000 + sq,
            y0: 1000 + sq,
            x1: 1000 + 2 * sq,
            y1: 1000 + 2 * sq,
            layer: L,
            datatype: D,
          },
        ]),
      );
      const b = await runRealCheck({
        run: defaultRunner,
        image: img.tag,
        pdk: c.pdk,
        pdkRoot: root.root,
        gds: bad,
        cell: "bad",
        out: join(dir, "bad-reports"),
        root: tmp.path,
      });
      expect(b.ran).toBe(true);
      expect(b.clean, b.line).toBe(false);
    });
});

describe.skipIf(!pdkOn)("what you see is what is written", () => {
  it("draws the preview's rectangles and the written GDS the same, within one pixel", {
    timeout: 300_000,
  }, async () => {
    const v = await viewerSetup(defaultRunner, tmp.path, pins);
    if (!v.ready) throw new Error(`KLayout's environment is not ready: ${v.why}`);
    const sky = data.pdks.sky130A as ArtPdk;
    const lyp = join(
      toolDirs().pdks,
      `precheck-${(pins.templates.sky?.precheckPdk ?? "").slice(0, 12)}`,
      "sky130A",
      "libs.tech",
      "klayout",
      "tech",
      "sky130A.lyp",
    );
    if (!existsSync(lyp)) throw new Error(`no sky130A layer file at ${lyp}`);
    const server = new RenderServer({
      launch: localLaunch(v.python),
      cwd: tmp.path,
      env: process.env,
    });
    try {
      await server.started();
      await server.open("", lyp, {
        editable: true,
        blank: { left: 0, bottom: 0, right: 161, top: 111.52 },
        blankLayer: sky.boundary.gds,
        top: "tt_um_x",
      });
      const r = PICTURES[3]?.r as Raster;
      const s = convert(
        r,
        { threshold: 128, invert: false, dither: true, square: 0.49 },
        { x: 24.2, y: 30, columns: 64, angle: 12 },
      );
      const gds = join(tmp.path, "tt_um_x_art.gds");
      writeFileSync(gds, artGds("tt_um_x_art", s, sky));
      const um = (b: NmBox): [number, number, number, number] => [
        b.x0 / 1000,
        b.y0 / 1000,
        b.x1 / 1000,
        b.y1 / 1000,
      ];
      for (const [i, box] of [
        { left: 0, bottom: 0, right: 161, top: 111.52 },
        { left: 20, bottom: 25, right: 60, top: 55 },
      ].entries()) {
        const a = join(tmp.path, `preview-${i}.png`);
        const b = join(tmp.path, `written-${i}.png`);
        await server.overlay({ layer: sky.layer.gds, rects: s.rects.map(um) });
        await server.render({ box, width: 800, height: 560, hidden: [], out: a });
        await server.overlay({
          layer: sky.layer.gds,
          gds,
          cell: "tt_um_x_art",
          at: [s.box.x0 / 1000, s.box.y0 / 1000],
        });
        await server.render({ box, width: 800, height: 560, hidden: [], out: b });
        const A = decodePng(readFileSync(a));
        const B = decodePng(readFileSync(b));
        expect([A.width, A.height]).toEqual([B.width, B.height]);
        // Every pixel of one has its colour in the other within one pixel, both ways.
        const near = (P: typeof A, Q: typeof A, x: number, y: number) => {
          const o = (y * P.width + x) * 4;
          for (let dy = -1; dy <= 1; dy++)
            for (let dx = -1; dx <= 1; dx++) {
              const xx = x + dx;
              const yy = y + dy;
              if (xx < 0 || yy < 0 || xx >= Q.width || yy >= Q.height) continue;
              const q = (yy * Q.width + xx) * 4;
              if (
                P.data[o] === Q.data[q] &&
                P.data[o + 1] === Q.data[q + 1] &&
                P.data[o + 2] === Q.data[q + 2]
              )
                return true;
            }
          return false;
        };
        let bad = 0;
        for (let y = 0; y < A.height; y++)
          for (let x = 0; x < A.width; x++) if (!near(A, B, x, y) || !near(B, A, x, y)) bad++;
        expect(bad, `view ${i}: ${bad} pixels differ by more than one pixel`).toBe(0);
      }
    } finally {
      server.stop();
    }
  });
});
