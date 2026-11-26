// Real hardens through TapeLoop's own code: a project made from each digital template, the
// machine's TapeLoop-managed tools (set up with `tapeloop doctor`), LibreLane in Docker.
//
// Needs TAPELOOP_INTEGRATION with docker, pdk and network (it clones tt-support-tools into each
// project's tt/, as the local hardening guide does). The projects live under
// ~/.tapeloop/tmp/, because LibreLane mounts the home directory into its container and Docker VMs
// such as Colima share only the home directory. Each harden takes a few minutes. The RTL and
// gate-level tests use Icarus Verilog when it is installed, otherwise the pinned simulation
// container; either way their tools must be set up (tapeloop doctor) or the tests fail.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
  blockingChecks,
  chooseSimulator,
  createRunDir,
  defaultRunner,
  docsCheck,
  doctorChecks,
  formatDoctor,
  glTest,
  harden,
  integrationEnabled,
  loadPins,
  loadTemplates,
  rtlTest,
  runIn,
  type Template,
  toolEnv,
} from "../../src/index.ts";
import { createdFixture } from "../helpers.ts";

const enabled =
  integrationEnabled("docker") && integrationEnabled("pdk") && integrationEnabled("network");
const base = join(homedir(), ".tapeloop", "tmp", `it-harden-${process.pid}`);
afterAll(() => {
  if (enabled) rmSync(base, { recursive: true, force: true });
});

const HARDEN_MS = 30 * 60_000;

describe.skipIf(!enabled).each(["sky", "gf", "ihp"])("real harden of the %s template", (id) => {
  const template = loadTemplates().find((t) => t.id === id) as Template;
  let root = "";

  it(
    "hardens with LibreLane, records reports and finds the netlist where the registry says",
    async () => {
      mkdirSync(base, { recursive: true });
      root = createdFixture(id, base);
      // tt_tool.py --harden records the project's commit, as a project from tapeloop new has.
      for (const args of [
        ["init", "-q"],
        ["add", "-A"],
        ["commit", "-q", "-m", "Initial commit"],
      ]) {
        execFileSync("git", args, { cwd: root });
      }
      execFileSync(
        "git",
        ["clone", "-q", "https://github.com/TinyTapeout/tt-support-tools", "tt"],
        { cwd: root },
      );
      const checks = await doctorChecks(root, template, { run: defaultRunner });
      const blockers = blockingChecks(checks, "tt_harden");
      if (blockers.length > 0) {
        throw new Error(
          `Set up the tools first (tapeloop doctor):\n${formatDoctor(blockers, root).join("\n")}`,
        );
      }
      const progress: string[] = [];
      const ctx = {
        root,
        template,
        env: toolEnv(template.pin),
        run: createRunDir(root, "harden"),
        progress: (t: string) => progress.push(t),
      };
      const r = await harden(ctx);
      if (!r.passed) throw new Error(`${r.headline}\n${JSON.stringify(r.summary, null, 1)}`);
      expect(r.summary.utilisationPct).toBeGreaterThan(0);
      expect(r.summary.cells).toBeGreaterThan(0);
      expect(typeof r.summary.setupWorstSlackNs).toBe("number");
      expect(r.summary.drc.magic).toBe(0);
      expect(r.summary.lvsErrors).toBe(0);
      expect(r.summary.gateLevelNetlist).toBe(
        template.gateLevelNetlist?.replace("{top_module}", "tt_um_octocat_adder"),
      );
      expect(existsSync(join(root, r.summary.gateLevelNetlist as string))).toBe(true);
      expect(progress.some((p) => /^Harden: step \d+, /.test(p))).toBe(true);
    },
    HARDEN_MS,
  );

  it("runs Tiny Tapeout's docs check, which rejects the template's placeholder docs/info.md", async () => {
    const r = await docsCheck({
      root,
      template,
      env: toolEnv(template.pin),
      run: createRunDir(root, "docs"),
    });
    expect(r.passed).toBe(false);
    expect(r.summary.errors.map((e) => e.message)).toContain(
      "docs/info.md: Missing 'How it works' section in docs/info.md",
    );
  }, 120_000);

  /** Local Icarus Verilog when installed, otherwise the pinned simulation container. */
  async function simulatorFor(tool: "tt_test" | "tt_gl_test") {
    const checks = await doctorChecks(root, template, { run: defaultRunner });
    const blockers = blockingChecks(checks, tool);
    if (blockers.length > 0) {
      throw new Error(
        `Set up the test tools first (tapeloop doctor):\n${formatDoctor(blockers, root).join("\n")}`,
      );
    }
    const choice = await chooseSimulator(runIn(defaultRunner, root), loadPins().simulation);
    if (!choice.simulator) throw new Error(choice.missing);
    return choice.simulator;
  }

  it("runs the RTL test, locally or in the simulation container", async () => {
    const simulator = await simulatorFor("tt_test");
    const r = await rtlTest({
      root,
      template,
      env: toolEnv(template.pin),
      run: createRunDir(root, "test"),
      simulator,
    });
    if (!r.passed) throw new Error(`${r.headline}\n${JSON.stringify(r.summary, null, 1)}`);
    expect(r.summary).toMatchObject({
      stage: "rtl-test",
      tests: 1,
      failures: 0,
      simulator: { mode: simulator.mode },
    });
  }, 600_000);

  it("runs the gate-level test on the hardened netlist, locally or in the simulation container", async () => {
    const simulator = await simulatorFor("tt_gl_test");
    const r = await glTest({
      root,
      template,
      env: toolEnv(template.pin),
      run: createRunDir(root, "gl-test"),
      simulator,
    });
    if (!r.passed) throw new Error(`${r.headline}\n${JSON.stringify(r.summary, null, 1)}`);
    expect(r.summary).toMatchObject({
      stage: "gl-test",
      tests: 1,
      failures: 0,
      simulator: { mode: simulator.mode },
    });
    expect(r.summary.netlist).toBe(
      template.gateLevelNetlist?.replace("{top_module}", "tt_um_octocat_adder"),
    );
  }, 600_000);
});
