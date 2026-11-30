// Measuring prior designs' layouts with the pinned KLayout (ADR 0014, Amendments, 2026-11-30,
// prior-design figures). Opt-in: TAPELOOP_INTEGRATION=network, with KLayout's environment set up
// (/view-chip or tapeloop doctor makes it); without it the tests skip and say so.
// - A layout built here with known contents is measured exactly.
// - On one real design per PDK, the published layout measured here agrees with the shuttle
//   repository's published stats (the harden's own figures).
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { integrationEnabled } from "../../src/integration.ts";
import { loadPins } from "../../src/pins.ts";
import { defaultRunner } from "../../src/project/run.ts";
import {
  figuresFromLayout,
  type LayoutMeasure,
  MEASURE_SCRIPT,
  priorDesign,
} from "../../src/research/prior.ts";
import { researchDirs } from "../../src/research/settings.ts";
import { viewerSetup } from "../../src/view/env.ts";
import { tempDir } from "../helpers.ts";

const enabled = integrationEnabled("network");

// Builds tt_um_fixture: 3 flip-flops (7.36 × 2.72 µm), 5 fill, 2 decap, 2 tap cells and a via cell,
// each standard cell with its outline on sky130's cell-area layer (81/4) and a well wider than it.
const BUILD = `
import sys, klayout.db as db
ly = db.Layout(); ly.dbu = 0.001
area = ly.layer(81, 4); nwell = ly.layer(64, 20)
def cell(name, w):
    c = ly.create_cell(name)
    c.shapes(area).insert(db.Box(0, 0, int(w * 1000), 2720))
    c.shapes(nwell).insert(db.Box(-190, 1305, int(w * 1000) + 190, 2910))
    return c
top = ly.create_cell("tt_um_fixture")
x = 0
for name, w, k in [("sky130_fd_sc_hd__dfxtp_1", 7.36, 3), ("sky130_fd_sc_hd__fill_1", 0.46, 5), ("sky130_fd_sc_hd__decap_4", 1.84, 2), ("sky130_fd_sc_hd__tapvpwrvgnd_1", 0.46, 2)]:
    c = cell(name, w)
    for i in range(k):
        top.insert(db.CellInstArray(c.cell_index(), db.Trans(db.Point(x, 0)))); x += int(w * 1000)
via = ly.create_cell("VIA_via1_2"); via.shapes(ly.layer(68, 20)).insert(db.Box(0, 0, 100, 100))
top.insert(db.CellInstArray(via.cell_index(), db.Trans(db.Point(0, 0))))
ly.write(sys.argv[1])
`;

async function klayoutPython(): Promise<string | undefined> {
  const s = await viewerSetup(defaultRunner, homedir(), loadPins());
  return s.ready ? s.python : undefined;
}

describe.skipIf(!enabled)("measuring layouts with the pinned KLayout", { timeout: 600_000 }, () => {
  it("measures a layout with known contents exactly", async (ctx) => {
    const py = await klayoutPython();
    if (!py)
      ctx.skip("KLayout's environment is not set up (/view-chip or tapeloop doctor makes it)");
    const t = tempDir("tapeloop-measure-");
    try {
      const gds = join(t.path, "fixture.gds");
      expect(
        (await defaultRunner(py as string, ["-I", "-c", BUILD, gds], { cwd: t.path })).code,
      ).toBe(0);
      const r = await defaultRunner(py as string, ["-I", "-c", MEASURE_SCRIPT, gds], {
        cwd: t.path,
      });
      const m = JSON.parse(r.stdout.trim()) as LayoutMeasure;
      expect(m.counts).toMatchObject({ logic: 3, fill: 5, decap: 2, tap: 2, other: 1, macro: 0 });
      expect(m.how).toEqual(["boundary"]);
      const f = figuresFromLayout(m);
      expect(f.logicArea).toBeCloseTo(3 * 7.36 * 2.72, 3);
      // The core is the cells' outlines side by side: 3×7.36 + 5×0.46 + 2×1.84 + 2×0.46 wide.
      expect(f.coreArea).toBeCloseTo((3 * 7.36 + 5 * 0.46 + 2 * 1.84 + 2 * 0.46) * 2.72, 3);
      expect(f.utilisation).toBeCloseTo(
        (3 * 7.36) / (3 * 7.36 + 5 * 0.46 + 2 * 1.84 + 2 * 0.46),
        5,
      );
    } finally {
      t.cleanup();
    }
  });

  // One digital design per PDK, from Tiny Tapeout's shuttle repositories, each with stats.
  const CASES = [
    ["ttgf26a", "tt_um_8bitcustomcomputer", "gf180mcuD"],
    ["ttihp25a", "tt_um_16_mic_beamformer_arghunter", "ihp-sg13g2"],
    ["tt06", "tt_um_7seg_animated", "sky130A"],
  ] as const;
  for (const [shuttle, project, pdk] of CASES)
    it(`agrees with the published stats on ${pdk} (${shuttle} ${project})`, async (ctx) => {
      const py = await klayoutPython();
      if (!py)
        ctx.skip("KLayout's environment is not set up (/view-chip or tapeloop doctor makes it)");
      const t = tempDir("tapeloop-prior-real-");
      try {
        const dirs = researchDirs(t.path);
        mkdirSync(dirs.index, { recursive: true });
        const p = await priorDesign(
          {
            dirs,
            run: defaultRunner,
            cwd: t.path,
            klayoutPython: py as string,
            maxLayoutBytes: 50e6,
          },
          shuttle,
          project,
        );
        expect(p.pdk).toBe(pdk);
        expect(p.stats?.logicCells, p.notes.join("; ")).toBeTypeOf("number");
        expect(p.layout?.logicCells, p.notes.join("; ")).toBe(p.stats?.logicCells);
        if (p.stats?.coreArea && p.layout?.coreArea)
          expect(Math.abs(p.layout.coreArea - p.stats.coreArea) / p.stats.coreArea).toBeLessThan(
            0.001,
          );
        if (p.stats?.logicArea && p.layout?.logicArea)
          expect(Math.abs(p.layout.logicArea - p.stats.logicArea) / p.stats.logicArea).toBeLessThan(
            0.001,
          );
        console.log(`${pdk}: ${p.layout?.agrees}`);
      } finally {
        t.cleanup();
      }
    });
});
