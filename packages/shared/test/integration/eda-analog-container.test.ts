// The analog tools through TapeLoop's own code on the analog fixture (a layout made from the 1x2
// pin template), with each of Magic, netgen and ngspice run where TapeLoop chooses: locally when
// installed, otherwise in the pinned analog image (ADR 0004, Amendments, 2026-11-25).
//
// Needs TAPELOOP_INTEGRATION with docker and pdk: the analog image built and the precheck PDK
// installed (tapeloop doctor in a sky-analog project offers both). The project lives under
// ~/.tapeloop/tmp/, which a Docker VM such as Colima shares.
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import {
  analogDrc,
  analogLvs,
  analogSim,
  blockingChecks,
  chooseAnalogRunners,
  createRunDir,
  defaultRunner,
  doctorChecks,
  formatDoctor,
  integrationEnabled,
  loadPins,
  loadTemplates,
  runIn,
  type Template,
  type ToolContext,
  toolEnv,
  writeGds,
} from "../../src/index.ts";

const enabled = integrationEnabled("docker") && integrationEnabled("pdk");
const FIX = fileURLToPath(new URL("../fixtures/analog/", import.meta.url));
const base = join(homedir(), ".tapeloop", "tmp", `it-analog-${process.pid}`);
afterAll(() => {
  if (enabled) rmSync(base, { recursive: true, force: true });
});

describe.skipIf(!enabled)("analog tools, local or in the analog image", () => {
  const template = loadTemplates().find((t) => t.id === "sky-analog") as Template;
  const root = join(base, "project");

  async function ctx(tool: string): Promise<ToolContext> {
    const blockers = blockingChecks(
      await doctorChecks(root, template, { run: defaultRunner }),
      tool,
    ).filter((c) => c.id !== "tt-support-tools");
    if (blockers.length > 0)
      throw new Error(`Set up the tools first:\n${formatDoctor(blockers, root).join("\n")}`);
    const choice = await chooseAnalogRunners(runIn(defaultRunner, root), loadPins().analog);
    return {
      root,
      template,
      env: toolEnv(template.pin),
      run: createRunDir(root, tool.replace(/^tt_/, "")),
      analog: choice.runners,
    };
  }

  it("runs Magic DRC on the layout and reads its report", async () => {
    mkdirSync(base, { recursive: true });
    cpSync(join(FIX, "project"), root, { recursive: true });
    const r = await analogDrc(await ctx("tt_analog_drc"));
    if (r.summary.report === undefined)
      throw new Error(`${r.headline}\n${JSON.stringify(r.summary)}`);
    expect(r.summary.count).toBeTypeOf("number");
    expect(r.summary.runner).toMatch(/^(local|container tapeloop-analog:[0-9a-f]{12})$/);
  }, 600_000);

  // CI's Magic DRC fails on a shape Magic could not read (tt-support-tools precheck/precheck.py:93-97
  // at 53ac72e); so does the stage where it reads the GDS (ADR 0004 and ADR 0013, Amendments,
  // 2026-12-05). The control: a met4.blockage (71/10) rectangle, which the sky130A tech file's
  // cifinput does not map; Magic skips it and exits 0.
  it("on a GDS without a .mag, fails on a shape Magic could not read, and passes without it", async () => {
    // Runs alone too (-t): the doctor and the runner choice look at the main project.
    if (!existsSync(root)) cpSync(join(FIX, "project"), root, { recursive: true });
    const gdsOnly = join(base, "gds-only");
    cpSync(join(FIX, "project"), gdsOnly, { recursive: true });
    rmSync(join(gdsOnly, "mag"), { recursive: true });
    const top = "tt_um_tapeloop_analog";
    const met4 = { x0: 0, y0: 0, x1: 3000, y1: 3000, layer: 71, datatype: 20 };
    const blockage = { x0: 4000, y0: 0, x1: 4700, y1: 3000, layer: 71, datatype: 10 };
    const at = (shapes: (typeof met4)[]) =>
      writeFileSync(
        join(gdsOnly, "gds", `${top}.gds`),
        writeGds({ name: "TEST", dbu: 0.001, cells: [{ name: top, shapes }] }),
      );
    const drc = async () => {
      const c = await ctx("tt_analog_drc");
      return analogDrc({ ...c, root: gdsOnly, run: createRunDir(gdsOnly, "analog_drc") });
    };
    at([met4, blockage]);
    const bad = await drc();
    expect(bad.passed, bad.headline).toBe(false);
    expect(bad.summary.count).toBe(0);
    expect(bad.summary.problems.map((p) => p.message)).toEqual([
      `Magic could not read the GDS: Error while reading cell "${top}": Unknown layer/datatype in boundary, layer=71 type=10`,
    ]);
    at([met4]);
    const good = await drc();
    expect(good.passed, `${good.headline}\n${JSON.stringify(good.summary)}`).toBe(true);
  }, 600_000);

  it("extracts with Magic and compares with netgen", async () => {
    // The fixture's layout has pins and no devices; a schematic with the same pins and no devices.
    writeFileSync(
      join(root, "schematic.spice"),
      ".subckt tt_um_tapeloop_analog VGND VDPWR ua[0] ua[1]\n.ends\n",
    );
    const r = await analogLvs(await ctx("tt_analog_lvs"), { schematic: "schematic.spice" });
    expect(r.summary.layoutNetlist).toMatch(/tt_um_tapeloop_analog\.layout\.spice$/);
    expect(r.summary.report).toMatch(/lvs\.netgen\.rpt$/);
  }, 600_000);

  it("judges ngspice measurements against the spec's limits, and says when nothing judged them", async () => {
    mkdirSync(join(root, "sim"), { recursive: true });
    writeFileSync(
      join(root, "sim", "divider.spice"),
      "* divider\nV1 in 0 1.8\nR1 in out 1k\nR2 out 0 1k\n.tran 1u 10u\n.meas tran vout FIND v(out) AT=5u\n.end\n",
    );
    const spec = (row: string) => {
      mkdirSync(join(root, "docs"), { recursive: true });
      writeFileSync(
        join(root, "docs", "spec.md"),
        `## Verification\n\n| Testbench | Stage | Measurement | Min | Max | Unit |\n|---|---|---|---|---|---|\n${row}\n`,
      );
    };
    spec("| sim/divider.spice | simulation | vout | 0.85 | 0.95 | V |");
    const inside = await analogSim(await ctx("tt_analog_sim"), { stage: "simulation" });
    if (inside.summary.testbenches[0]?.ran !== true)
      throw new Error(`${inside.headline}\n${JSON.stringify(inside.summary, null, 1)}`);
    expect(inside.summary.judgements[0]).toMatchObject({ measurement: "vout", verdict: "inside" });
    expect(inside.passed).toBe(true);

    spec("| sim/divider.spice | simulation | vout | 1.0 | 1.2 | V |");
    const outside = await analogSim(await ctx("tt_analog_sim"), { stage: "simulation" });
    expect(outside.summary.verdict).toBe("failed");
    expect(outside.headline).toMatch(/vout = 9\.0+e-01 outside 1\.0 to 1\.2 V/);

    spec("| sim/divider.spice | simulation | vout | — | — | V |");
    const open = await analogSim(await ctx("tt_analog_sim"), { stage: "simulation" });
    expect(open.unjudged).toBe(true);
    expect(open.headline).toBe("simulation ran, not judged: vout has no limits in docs/spec.md");
  }, 600_000);
});
