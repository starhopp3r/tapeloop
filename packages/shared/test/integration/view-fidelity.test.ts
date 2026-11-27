// Integration test (pdk; network to make the renderer's environment; github for the CI part):
// /view-chip's pictures are the layout, drawn by KLayout with each PDK's own layer file (ADR 0012).
//
// 1. Colour and pattern, for each template's PDK: a made-up layout with one square per layer, each
//    square's pixels against the layer properties file, read independently (fixtures/view/fidelity.py).
// 2. Regions and zoom levels: what the panel's renderer produces for fixed views (the server, at the
//    panel's region and pixel size) is pixel-identical to a plain KLayout render of the same region;
//    and a square stays square at every level.
// 3. The whole chip against CI: the CI fixture's own layout (tt_submission) rendered at the size of
//    the gds_render.png CI published for the same commit: the same size, and the same geometry in
//    the same place (normalised mutual information, which ignores colour, peaks at zero offset).
//    Colour cannot match: CI's picture is gdstk's, in gdstk's colours (the panel's information says
//    so); part 1 proves colour instead.
//
// With TAPELOOP_VIEW_IMAGES=<dir>, writes the pictures for the owner to look at.
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  defaultRunner,
  findLyp,
  fitView,
  integrationEnabled,
  loadPins,
  loadTemplates,
  localLaunch,
  type OpenedLayout,
  panPixels,
  pdkRootFor,
  RenderServer,
  regionOf,
  scaleAt,
  toolDirs,
  viewerSetup,
  zoom,
} from "../../src/index.js";
import { CI_FIXTURE, FIXTURE_REPO } from "../ci-helpers.ts";
import { tempDir } from "../helpers.ts";

const enabled = integrationEnabled("pdk");
const github = integrationEnabled("github");
const SCRIPT = fileURLToPath(new URL("../fixtures/view/fidelity.py", import.meta.url));
const IMAGES = process.env.TAPELOOP_VIEW_IMAGES;

let python = "";
function py<T>(...args: string[]): T {
  const out = execFileSync(python, ["-I", SCRIPT, ...args], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  return JSON.parse(out) as T;
}

/** The renderer's managed environment, made with its commands when network tests are on. */
async function rendererPython(cwd: string): Promise<string> {
  const pins = loadPins();
  let s = await viewerSetup(defaultRunner, cwd, pins);
  if (!s.ready && integrationEnabled("network")) {
    for (const c of s.commands) {
      const [cmd, ...args] = c.argv as [string, ...string[]];
      const r = await defaultRunner(cmd, args, { cwd, timeoutMs: 600_000 });
      if (r.code !== 0) throw new Error(`${c.argv.join(" ")} failed: ${r.stderr.slice(-500)}`);
    }
    s = await viewerSetup(defaultRunner, cwd, pins);
  }
  if (!s.ready)
    throw new Error(
      `the renderer's environment is not ready (${s.why}); run /view-chip once, or add network to TAPELOOP_INTEGRATION`,
    );
  return s.python;
}

describe.skipIf(!enabled)("/view-chip's fidelity with real KLayout", { timeout: 600_000 }, () => {
  let tmp: ReturnType<typeof tempDir>;
  beforeAll(async () => {
    tmp = tempDir("tapeloop-view-fidelity-");
    python = await rendererPython(tmp.path);
    if (IMAGES) mkdirSync(IMAGES, { recursive: true });
  }, 900_000);
  afterAll(() => tmp?.cleanup());

  const templates = loadTemplates();

  for (const id of ["sky", "sky-analog", "gf", "ihp"])
    it(`every layer of the ${id} template's PDK is drawn in its layer file's colour and pattern`, () => {
      const t = templates.find((x) => x.id === id);
      if (!t) throw new Error(id);
      const lyp = findLyp(pdkRootFor(toolDirs(), t.pin), t.pin.pdk);
      if (!lyp)
        throw new Error(
          `${t.pin.pdk} is not installed for ${id}: run tapeloop doctor in a ${id} project`,
        );
      const dir = join(tmp.path, `colours-${id}`);
      mkdirSync(dir);
      const r = py<{ layers: { source: string; ok: boolean; problem: string | null }[] }>(
        "colours",
        lyp,
        dir,
      );
      expect(r.layers.length).toBeGreaterThan(50);
      expect(r.layers.filter((l) => !l.ok).map((l) => `${l.source}: ${l.problem}`)).toEqual([]);
    });

  it("the panel's renderer draws exactly what KLayout draws for each region and zoom level, never stretched", async () => {
    const sky = templates.find((x) => x.id === "sky");
    const lyp = sky && findLyp(pdkRootFor(toolDirs(), sky.pin), sky.pin.pdk);
    if (!lyp) throw new Error("sky130A is not installed");
    const dir = join(tmp.path, "regions");
    mkdirSync(dir);
    const { gds } = py<{ gds: string }>("colours", lyp, dir);
    const server = new RenderServer({ launch: localLaunch(python), cwd: dir, env: process.env });
    try {
      const opened = await server.open(gds, lyp);
      const size = { width: 1080, height: 560 };
      const fit = fitView(opened.die, size);
      const views = [
        fit,
        zoom(opened.die, size, fit, 2),
        panPixels(opened.die, size, zoom(opened.die, size, fit, 5), 137, -91),
        zoom(opened.die, size, fit, 9, { x: 100, y: 450 }),
      ];
      for (const [i, v] of views.entries()) {
        const box = regionOf(opened.die, size, v);
        const a = join(dir, `server-${i}.png`);
        const b = join(dir, `plain-${i}.png`);
        await server.render({ box, ...size, hidden: [], out: a });
        py(
          "render",
          gds,
          lyp,
          [box.left, box.bottom, box.right, box.top].join(","),
          "1080",
          "560",
          b,
        );
        expect(py<{ same: boolean; differing?: number }>("same", a, b)).toMatchObject({
          same: true,
        });
      }
      // A hidden layer: the server's render without it is KLayout's render without it.
      const used = opened.layers.find((l) => l.used);
      if (!used) throw new Error("no layer");
      const box = regionOf(opened.die, size, fit);
      const a = join(dir, "server-hidden.png");
      const b = join(dir, "plain-hidden.png");
      await server.render({ box, ...size, hidden: [used.index], out: a });
      py(
        "render",
        gds,
        lyp,
        [box.left, box.bottom, box.right, box.top].join(","),
        "1080",
        "560",
        b,
        `${used.layer}/${used.datatype}`,
      );
      expect(py<{ same: boolean }>("same", a, b).same).toBe(true);
      // Never stretched: the first 10 µm square is as many pixels across as down, at every level.
      for (const level of [0, 3, 6]) {
        const sq = { left: -1, bottom: -1, right: 11, top: 11 };
        const s = scaleAt(sq, { width: 300, height: 200 }, level);
        const v = { scale: s, cx: Math.round(6 / s), cy: Math.round(6 / s) };
        const r = regionOf(sq, { width: 300, height: 200 }, v);
        const out = join(dir, `square-${level}.png`);
        await server.render({ box: r, width: 300, height: 200, hidden: [], out });
        const e = py<{ left: number; right: number; top: number; bottom: number }>("extent", out);
        const w = e.right - e.left + 1;
        const h = e.bottom - e.top + 1;
        if (w < 300 && h < 200) expect(Math.abs(w - h)).toBeLessThanOrEqual(1);
        expect(Math.abs(w - Math.min(300, 10 / s))).toBeLessThanOrEqual(2);
      }
    } finally {
      server.stop();
    }
  });

  describe.skipIf(!github)("against the layout render CI published", () => {
    let ciDir = "";
    let gds = "";
    let ciPng = "";
    beforeAll(() => {
      ciDir = join(tmp.path, "ci");
      mkdirSync(ciDir);
      const run = String(CI_FIXTURE.runs.gdsPassed);
      for (const name of ["tt_submission", "gds_render"])
        execFileSync(
          "gh",
          ["run", "download", run, "-R", FIXTURE_REPO, "-n", name, "-D", join(ciDir, name)],
          {
            stdio: "ignore",
          },
        );
      const sub = join(ciDir, "tt_submission", "tt_submission");
      gds = join(sub, readdirSync(sub).find((f) => f.endsWith(".gds")) as string);
      ciPng = join(ciDir, "gds_render", "gds_render.png");
    }, 300_000);

    it("is the same die, the same size and the same geometry in the same place", async () => {
      const sky = templates.find((x) => x.id === "sky");
      const lyp = sky && findLyp(pdkRootFor(toolDirs(), sky.pin), sky.pin.pdk);
      if (!lyp || !existsSync(gds)) throw new Error("sky130A or the CI layout is missing");
      const server = new RenderServer({
        launch: localLaunch(python),
        cwd: ciDir,
        env: process.env,
      });
      try {
        const opened: OpenedLayout = await server.open(gds, lyp);
        expect(opened.top).toBe("tt_um_tapeloop_ci_fixture");
        const die = opened.die;
        expect([die.right - die.left, die.top - die.bottom]).toEqual([161, 111.52]);
        // CI's picture: gdstk's SVG at 10 px a micrometre with no padding (tt-support-tools
        // render_utils.py), so its size is the die's.
        const ci = py<{ width: number; height: number }>("size", ciPng);
        expect(Math.abs(ci.width - 10 * (die.right - die.left))).toBeLessThanOrEqual(1);
        expect(Math.abs(ci.height - 10 * (die.top - die.bottom))).toBeLessThanOrEqual(1);
        const kl = join(ciDir, "klayout-at-ci-size.png");
        await server.render({ box: die, width: ci.width, height: ci.height, hidden: [], out: kl });
        // The best alignment is within a pixel of zero, and far better than unrelated ones. Not
        // exactly zero: KLayout draws a shape's outline on both edge pixels (a 10 µm square at
        // 10 px/µm spans 101 pixels), rsvg fills up to an edge without it, and CI's height rounds
        // 1115.2 pixels up to 1116 (ADR 0012).
        const near = [-1, 0, 1].flatMap((dx) => [-1, 0, 1].map((dy) => `${dx},${dy}`));
        const far = ["8,0", "-8,0", "0,8", "0,-8", "13,-11", "-21,17", "37,21"];
        const r = py<{ scores: Record<string, number> }>(
          "nmi",
          kl,
          ciPng,
          [...near, ...far].join(";"),
        );
        const best = Math.max(...near.map((o) => r.scores[o] ?? 0));
        const worstFar = Math.max(...far.map((o) => r.scores[o] ?? 0));
        expect(Math.max(...Object.values(r.scores))).toBe(best);
        expect(best).toBeGreaterThan(1.3 * worstFar);
        console.info(
          `CI comparison: best within a pixel ${best}, best unrelated offset ${worstFar}`,
        );
        if (IMAGES) {
          // The pictures for the owner: what the panel shows at 108 × 28 cells of 10 × 20 pixels.
          const size = { width: 1080, height: 560 };
          const fit = fitView(die, size);
          // Centred on the design's logic, near the top middle of the die (the rest is filler).
          const f0 = regionOf(die, size, fit);
          const s0 = scaleAt(die, size, 0);
          const logic = { x: f0.left + 640 * s0, y: f0.bottom + 505 * s0 };
          const at = (level: number) => {
            const s = scaleAt(die, size, level);
            return {
              scale: s,
              cx: Math.round((logic.x - die.left) / s),
              cy: Math.round((logic.y - die.bottom) / s),
            };
          };
          const shots: [string, ReturnType<typeof fitView>, number[]][] = [
            ["1-whole-chip", fit, []],
            ["2-zoom-x4", at(4), []],
            ["3-zoom-x16", at(8), []],
          ];
          const met1 = opened.layers.find((l) => l.layer === 68 && l.datatype === 20);
          if (met1) shots.push(["4-zoom-x4-met1-hidden", at(4), [met1.index]]);
          for (const [name, v, hidden] of shots)
            await server.render({
              box: regionOf(die, size, v),
              ...size,
              hidden,
              out: join(IMAGES, `${name}.png`),
            });
          copyFileSync(ciPng, join(IMAGES, "5-ci-gds_render.png"));
          copyFileSync(kl, join(IMAGES, "6-klayout-at-ci-size.png"));
        }
      } finally {
        server.stop();
      }
    });
  });
});
