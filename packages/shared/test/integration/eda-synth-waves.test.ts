// tt_synth and tt_test's VCD option through TapeLoop's own code, on a project made from the sky
// template (ADR 0004, Amendments): LibreLane to Yosys.Synthesis in Docker, and the template's
// cocotb test with FST=-vcd, locally or in the pinned simulation container.
//
// Needs TAPELOOP_INTEGRATION with docker, pdk and network (it clones tt-support-tools into tt/, as
// the local hardening guide does). The project lives under ~/.tapeloop/tmp/, which LibreLane's
// container can mount. The tools must be set up first (tapeloop doctor).
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
  blockingChecks,
  chooseSimulator,
  createRunDir,
  defaultRunner,
  doctorChecks,
  formatDoctor,
  integrationEnabled,
  loadPins,
  loadTemplates,
  looksLikeVcd,
  parseVcd,
  rtlTest,
  runIn,
  synth,
  type Template,
  toolEnv,
} from "../../src/index.ts";
import { createdFixture } from "../helpers.ts";

const enabled =
  integrationEnabled("docker") && integrationEnabled("pdk") && integrationEnabled("network");
const base = join(homedir(), ".tapeloop", "tmp", `it-synth-${process.pid}`);
afterAll(() => {
  if (enabled) rmSync(base, { recursive: true, force: true });
});

describe.skipIf(!enabled)("synthesis only and VCD waves on the sky template", () => {
  const template = loadTemplates().find((t) => t.id === "sky") as Template;
  let root = "";

  it("synthesises with Yosys and compares the cell area with the template's tile sizes", async () => {
    mkdirSync(base, { recursive: true });
    root = createdFixture("sky", base);
    for (const args of [
      ["init", "-q"],
      ["add", "-A"],
      ["commit", "-q", "-m", "Initial commit"],
    ]) {
      execFileSync("git", args, { cwd: root });
    }
    execFileSync("git", ["clone", "-q", "https://github.com/TinyTapeout/tt-support-tools", "tt"], {
      cwd: root,
    });
    const blockers = blockingChecks(
      await doctorChecks(root, template, { run: defaultRunner }),
      "tt_lint",
    );
    if (blockers.length > 0) {
      throw new Error(`Set up the tools first:\n${formatDoctor(blockers, root).join("\n")}`);
    }
    const r = await synth({
      root,
      template,
      env: toolEnv(template.pin),
      run: createRunDir(root, "synth"),
    });
    if (!r.passed) throw new Error(`${r.headline}\n${JSON.stringify(r.summary, null, 1)}`);
    expect(r.summary.cells).toBeGreaterThan(0);
    expect(r.summary.cellArea).toBeGreaterThan(0);
    expect(r.summary.tiles).toBe("1x1");
    expect(r.summary.dieArea).toBeGreaterThan(0);
    expect(r.summary.targetDensityPct).toBe(60);
    expect(r.summary.bySize.map((b) => b.tiles)).toEqual(template.tiles.allowed);
  }, 1_200_000);

  it("runs only the named test of two, and dumps VCD the wave reader can parse", async () => {
    const blockers = blockingChecks(
      await doctorChecks(root, template, { run: defaultRunner }),
      "tt_test",
    );
    if (blockers.length > 0) {
      throw new Error(`Set up the test tools first:\n${formatDoctor(blockers, root).join("\n")}`);
    }
    const choice = await chooseSimulator(runIn(defaultRunner, root), loadPins().simulation);
    if (!choice.simulator) throw new Error(choice.missing);
    // A second test that must not run: if the pinned cocotb stopped honouring COCOTB_TESTCASE it
    // would run and fail, and tt_test would say test selection did not work.
    appendFileSync(
      join(root, "test", "test.py"),
      '\n\n@cocotb.test()\nasync def test_selection_probe(dut):\n    assert False, "only test_project was named"\n',
    );
    const r = await rtlTest(
      {
        root,
        template,
        env: toolEnv(template.pin),
        run: createRunDir(root, "test"),
        simulator: choice.simulator,
      },
      { tests: ["test_project"], waves: "vcd" },
    );
    if (!r.passed) throw new Error(`${r.headline}\n${JSON.stringify(r.summary, null, 1)}`);
    expect(r.summary).toMatchObject({
      tests: 1,
      failures: 0,
      only: ["test_project"],
      waveFormat: "vcd",
      problems: [],
    });
    const text = readFileSync(join(root, r.summary.waveformKept as string), "latin1");
    expect(looksLikeVcd(text.slice(0, 64))).toBe(true);
    const wave = parseVcd(text);
    expect(wave.signals.map((s) => s.name)).toContain("tb.uo_out");
    expect(wave.end).toBeGreaterThan(0);
  }, 600_000);
});
