// The digital tools' flows, driven by a fake step runner that replays real outputs: the sky
// harden's run directory and console (fixtures/harden/sky), its cocotb results and Tiny Tapeout's
// docs check. Also the stage rules ADR 0003 sets for these runs.
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import {
  badTestNames,
  COCOTB_TESTCASE_VERIFIED,
  cocotbTestcase,
  containerPath,
  createRunDir,
  detectProject,
  docsCheck,
  docsWorkflowPdk,
  finishStage,
  flowWarningSources,
  GATE_LEVEL_IVERILOG,
  glTest,
  harden,
  hardenReportFiles,
  lines,
  lint,
  listRunDirs,
  loadPins,
  loadTemplates,
  parseTileSizes,
  parseYosysStat,
  previousHardenSteps,
  projectStatus,
  readRunRecord,
  recordStage,
  render,
  rtlTest,
  runDirOf,
  type StepOptions,
  type StepResult,
  type StepSpec,
  simDockerfile,
  startStage,
  synth,
  type Template,
  type ToolContext,
  testMakeArgs,
  toolDirs,
  toolEnv,
  writeRunRecord,
} from "../src/index.ts";
import { createdFixture, fixtureDir, TEMPLATE_IDS, tempDir } from "./helpers.ts";

const FIX = fileURLToPath(new URL("./fixtures/harden/", import.meta.url));
const tmp = tempDir("tapeloop-eda-digital-");
afterAll(() => tmp.cleanup());
const templates = loadTemplates();
const sky = templates.find((t) => t.id === "sky") as Template;

type Handler = (spec: StepSpec) => { code: number; lines?: string[] };

/** Writes logs exactly as runStep does (header, lines, exit line) and calls onLine per line. */
function fakeExec(handle: Handler) {
  const calls: StepSpec[] = [];
  const exec = async (spec: StepSpec, options: StepOptions = {}): Promise<StepResult> => {
    calls.push(spec);
    const { code, lines: out = [] } = handle(spec);
    mkdirSync(join(spec.log, ".."), { recursive: true });
    writeFileSync(
      spec.log,
      [
        `$ (cd ${spec.cwd} && ${spec.command} ${spec.args.join(" ")})`,
        ...out,
        `TapeLoop: exit ${code}`,
        "",
      ].join("\n"),
    );
    for (const l of out) options.onLine?.(l);
    return {
      code,
      cancelled: false,
      log: spec.log,
      lines: out.length,
      firstLine: 2,
      tail: out.slice(-40),
    };
  };
  return { exec, calls };
}

let n = 0;
function project(): {
  root: string;
  ctx: (exec: ToolContext["exec"], progress?: (t: string) => void) => ToolContext;
} {
  const root = createdFixture("sky", join(tmp.path, `p${n++}`));
  const env = toolEnv(sky.pin, {
    dirs: toolDirs(join(tmp.path, "home")),
    base: { PATH: "/usr/bin" },
  });
  return {
    root,
    ctx: (exec, progress) => ({
      root,
      template: sky,
      env,
      run: createRunDir(root, "test"),
      ...(exec ? { exec } : {}),
      ...(progress ? { progress } : {}),
    }),
  };
}

const flag = (spec: StepSpec, f: string) => spec.args.includes(f);

/** Replays the real sky harden: its runs/wokwi reports and its console output. */
/**
 * The resizer step's log as LibreLane writes it: the warning, then the nets it found, indented
 * (the format of a real sky130A harden on 2026-11-24). The sky fixture keeps only the reports the
 * summary always reads, so this step log is added for the tests that need it.
 */
const RESIZER_LOG = [
  "[INFO RSZ-0035] Found 2 fanout violations.",
  "[INFO RSZ-0042] Inserted 23 tie sky130_fd_sc_hd__conb_1 instances.",
  "[WARNING RSZ-0020] found 2 floating nets.",
  " VGND",
  " VPWR",
  "+ detailed_placement -max_displacement  500 100 ",
  "",
].join("\n");

function replayHarden(root: string, opts: { fail?: boolean; resizerLog?: boolean } = {}): Handler {
  return (spec) => {
    if (flag(spec, "--create-user-config")) {
      writeFileSync(join(root, "src", "user_config.json"), "{}");
      writeFileSync(join(root, "src", "config_merged.json"), "{}");
      return {
        code: 0,
        lines: ["2026-11-24 06:49:24,904 - project    - INFO     - creating include file"],
      };
    }
    if (flag(spec, "--harden")) {
      cpSync(join(FIX, "sky", "runs"), join(root, "runs"), { recursive: true });
      if (opts.resizerLog) {
        const d = join(root, "runs", "wokwi", "32-openroad-repairdesignpostgpl");
        mkdirSync(d, { recursive: true });
        writeFileSync(join(d, "openroad-repairdesignpostgpl.log"), RESIZER_LOG);
      }
      const console = lines(readFileSync(join(FIX, "sky", "harden-console.log"), "utf8"));
      if (opts.fail) {
        writeFileSync(
          join(root, "runs", "wokwi", "error.log"),
          "[ERROR GRT-0116] Global routing finished with congestion.\n",
        );
        const cut = console.findIndex((l) => l.includes("Running 'OpenROAD.GlobalRouting'"));
        return {
          code: 2,
          lines: [
            ...console.slice(0, cut + 1),
            "[07:00:00] ERROR    The following error was encountered while running the flow:   __main__.py:205",
          ],
        };
      }
      mkdirSync(join(root, "runs", "wokwi", "final", "gds"), { recursive: true });
      mkdirSync(join(root, "runs", "wokwi", "final", "pnl"), { recursive: true });
      writeFileSync(join(root, "runs", "wokwi", "final", "gds", "tt_um_octocat_adder.gds"), "gds");
      writeFileSync(
        join(root, "runs", "wokwi", "final", "pnl", "tt_um_octocat_adder.pnl.v"),
        "module tt_um_octocat_adder(); endmodule\n",
      );
      return { code: 0, lines: console };
    }
    if (flag(spec, "--print-warnings"))
      return {
        code: 0,
        lines: readFileSync(join(FIX, "sky", "print-warnings.txt"), "utf8")
          .split("\n")
          .filter(Boolean),
      };
    throw new Error(`unexpected ${spec.args.join(" ")}`);
  };
}

describe("tt_harden", () => {
  it("runs the guide's three commands and summarises the real reports with citations", async () => {
    const p = project();
    const progress: string[] = [];
    const { exec, calls } = fakeExec(replayHarden(p.root));
    const ctx = p.ctx(exec, (t) => progress.push(t));
    const r = await harden(ctx);
    expect(calls.map((c) => c.args.slice(1))).toEqual([
      ["--pdk", "sky130A", "--create-user-config"],
      ["--pdk", "sky130A", "--harden"],
      ["--pdk", "sky130A", "--print-warnings"],
    ]);
    // tt_tool.py runs under the environment's python, never through its shebang.
    expect(calls[0]?.command).toBe(ctx.env.python);
    expect(calls[0]?.env.PDK_ROOT).toBe(ctx.env.pdkRoot);
    expect(r.passed).toBe(true);
    expect(r.command).toBe("python tt/tt_tool.py --pdk sky130A --harden");
    const s = r.summary;
    const reports = `${ctx.run.rel}/reports`;
    expect(s).toMatchObject({
      stage: "harden",
      passed: true,
      utilisationPct: 2.786,
      utilisationAt: {
        path: `${reports}/28-openroad-globalplacement/openroad-globalplacement.log`,
        line: 36,
      },
      cells: 75,
      instances: 4592,
      setupWorstSlackNs: 7.567,
      holdWorstSlackNs: 8.16,
      setupViolations: 0,
      holdViolations: 0,
      drc: { magic: 0, route: 0 },
      lvsErrors: 0,
      antennaViolations: 0,
      errors: [],
      gds: "runs/wokwi/final/gds/tt_um_octocat_adder.gds",
      gateLevelNetlist: "runs/wokwi/final/pnl/tt_um_octocat_adder.pnl.v",
    });
    expect(r.headline).toBe(
      "harden passed: 2.786% utilisation, 75 cells, setup slack 7.567 ns, 0 Magic DRC, 0 LVS errors",
    );
    // Warnings point at the copies in the run directory, which the next harden cannot overwrite.
    const sta = s.warnings.find((w) => w.message.startsWith("[STA-1140]"));
    expect(sta?.count).toBeGreaterThan(1);
    expect(sta?.at?.path).toBe(`${reports}/warning.log`);
    const copied = lines(readFileSync(join(p.root, sta?.at?.path as string), "utf8"));
    expect(copied[(sta?.at?.line as number) - 1]).toBe(sta?.message);
    expect(s.warnings.length).toBeLessThanOrEqual(10);
    // Progress names LibreLane's steps as they start.
    expect(progress).toContain("Harden: step 1, Verilator.Lint");
    expect(progress.some((t) => /^Harden: step \d+, OpenROAD\.DetailedRouting$/.test(t))).toBe(
      true,
    );
    // Full logs stay in the run directory; the summary is small.
    expect(JSON.stringify(s).length).toBeLessThan(5000);
    expect(existsSync(join(p.root, r.log))).toBe(true);
  });

  it("reports where a failed harden stopped and the errors LibreLane wrote", async () => {
    const p = project();
    const { exec, calls } = fakeExec(replayHarden(p.root, { fail: true }));
    const r = await harden(p.ctx(exec));
    expect(r.passed).toBe(false);
    expect(calls).toHaveLength(2); // no --print-warnings after a failure
    expect(r.summary.failedAt).toBe("OpenROAD.GlobalRouting");
    expect(r.summary.errors[0]).toMatchObject({
      message: "[ERROR GRT-0116] Global routing finished with congestion.",
      at: { line: 1 },
    });
    expect(
      r.summary.errors.some((e) => e.message.startsWith("The following error was encountered")),
    ).toBe(true);
    expect(r.headline).toMatch(/^harden failed in OpenROAD\.GlobalRouting: \[ERROR GRT-0116\]/);
  });

  it("stops after a failed --create-user-config", async () => {
    const p = project();
    const { exec } = fakeExec(() => ({
      code: 1,
      lines: [
        "2026-11-24 06:49:06,006 - project    - ERROR    - Error loading info.yaml: Project title cannot be empty",
      ],
    }));
    const r = await harden(p.ctx(exec));
    expect(r.passed).toBe(false);
    expect(r.summary.errors[0]?.message).toMatch(
      /--create-user-config exited with 1: .*title cannot be empty/,
    );
  });

  it("counts the steps of the last finished harden, so the next one can say 'step n of m'", async () => {
    const p = project();
    expect(previousHardenSteps(p.root)).toBeUndefined();
    const first = p.ctx(fakeExec(replayHarden(p.root)).exec);
    const firstRun = createRunDir(p.root, "harden", new Date("2026-11-24T10:00:00Z"));
    const r = await harden({ ...first, run: firstRun });
    writeRunRecord(firstRun, {
      tool: "tt_harden",
      stage: "harden",
      outcome: "passed",
      headline: r.headline,
      command: r.command,
      steps: r.steps,
      summary: r.summary,
    });
    // The real sky harden ran 74 LibreLane steps.
    expect(previousHardenSteps(p.root)).toBe(74);
    const progress: string[] = [];
    const second = p.ctx(fakeExec(replayHarden(p.root)).exec, (t) => progress.push(t));
    await harden({ ...second, run: createRunDir(p.root, "harden") });
    expect(progress).toContain("Harden: step 1 of 74, Verilator.Lint");
  });

  it("cites the step log that names what a warning counts, and keeps a copy of it", async () => {
    const p = project();
    const ctx = p.ctx(fakeExec(replayHarden(p.root, { resizerLog: true })).exec);
    const r = await harden(ctx);
    const reports = `${ctx.run.rel}/reports`;
    const rsz = r.summary.warnings.find((w) => w.message.startsWith("[RSZ-0020]"));
    expect(rsz).toMatchObject({
      message: "[RSZ-0020] found 2 floating nets.",
      at: {
        path: `${reports}/32-openroad-repairdesignpostgpl/openroad-repairdesignpostgpl.log`,
        line: 3,
      },
      details: ["VGND", "VPWR"],
    });
    expect(
      existsSync(
        join(
          p.root,
          reports,
          "32-openroad-repairdesignpostgpl",
          "openroad-repairdesignpostgpl.log",
        ),
      ),
    ).toBe(true);
    // A message no step log printed (LibreLane's own) is still cited in warning.log.
    const sdc = r.summary.warnings.find((w) => w.message.startsWith("'PNR_SDC_FILE'"));
    expect(sdc?.at?.path).toBe(`${reports}/warning.log`);
    expect(sdc?.details).toBeUndefined();
  });

  it("finds where each step first printed a warning.log message", () => {
    const run = join(tmp.path, "flow-sources");
    for (const [d, f, text] of [
      [
        "12-openroad-staprepnr",
        "openroad-staprepnr.log",
        "[WARNING STA-1140] lib x already exists.\n",
      ],
      ["32-openroad-repairdesignpostgpl", "openroad-repairdesignpostgpl.log", RESIZER_LOG],
      [
        "27-odb-applydeftemplate",
        "odb-applydeftemplate.log",
        "[WARNING] Bterm VPWR is declared as a 'POWER' pin.\n",
      ],
    ] as const) {
      mkdirSync(join(run, d), { recursive: true });
      writeFileSync(join(run, d, f), text);
    }
    const found = flowWarningSources(run, [
      "[STA-1140] lib x already exists.",
      "[RSZ-0020] found 2 floating nets.",
      "Bterm VPWR is declared as a 'POWER' pin.",
      "'VSRC_LOC_FILES' was not given a value.",
    ]);
    expect(Object.fromEntries(found)).toEqual({
      "[STA-1140] lib x already exists.": {
        file: "12-openroad-staprepnr/openroad-staprepnr.log",
        line: 1,
        details: [],
      },
      "[RSZ-0020] found 2 floating nets.": {
        file: "32-openroad-repairdesignpostgpl/openroad-repairdesignpostgpl.log",
        line: 3,
        details: ["VGND", "VPWR"],
      },
      "Bterm VPWR is declared as a 'POWER' pin.": {
        file: "27-odb-applydeftemplate/odb-applydeftemplate.log",
        line: 1,
        details: [],
      },
    });
  });

  it("lists the reports it keeps from a real run directory", () => {
    const files = hardenReportFiles(join(FIX, "sky", "runs", "wokwi"));
    expect(files).toContain("28-openroad-globalplacement/openroad-globalplacement.log");
    expect(files).toContain("55-openroad-stapostpnr/nom_tt_025C_1v80/checks.rpt");
    expect(files).toContain("66-netgen-lvs/reports/lvs.netgen.rpt");
  });
});

describe("tt_lint", () => {
  it("runs LibreLane up to the lint checkers in runs/lint and reports Verilator's messages", async () => {
    const p = project();
    let runDirExisted = false;
    const { exec, calls } = fakeExec((spec) => {
      if (spec.args.includes("librelane")) {
        // LibreLane refuses a --force-run-dir that does not exist: the tool must create it.
        runDirExisted = existsSync(join(p.root, "runs", "lint"));
        mkdirSync(join(p.root, "runs", "lint", "01-verilator-lint"), { recursive: true });
        writeFileSync(
          join(p.root, "runs", "lint", "01-verilator-lint", "verilator-lint.log"),
          "%Warning-UNUSEDSIGNAL: /p/src/project.v:27:8: Signal is not used: 'ena'\n",
        );
        return { code: 0, lines: ["Running 'Verilator.Lint' at 'runs/lint/01-verilator-lint'…"] };
      }
      return { code: 0 };
    });
    const r = await lint(p.ctx(exec));
    expect(runDirExisted).toBe(true);
    const ll = calls[1]?.args as string[];
    expect(ll.slice(0, 2)).toEqual(["-m", "librelane"]);
    expect(ll).toEqual(
      expect.arrayContaining([
        "--dockerized",
        "--run-tag",
        "lint",
        "--force-run-dir",
        "runs/lint",
        "--to",
        "Checker.LintWarnings",
        "src/config_merged.json",
      ]),
    );
    expect(r.passed).toBe(true);
    expect(r.summary).toMatchObject({ errors: 0, warnings: 1 });
    expect(r.summary.messages[0]?.message).toBe(
      "warning UNUSEDSIGNAL: /p/src/project.v:27: Signal is not used: 'ena'",
    );
  });
});

describe("tt_test and tt_gl_test", () => {
  const results = (f: string) => readFileSync(join(FIX, f), "utf8");

  it("passes on a fresh results.xml with every test passed", async () => {
    const p = project();
    const { exec, calls } = fakeExec((spec) => {
      writeFileSync(join(spec.cwd, "results.xml"), results("sky/test/rtl-results.xml"));
      return {
        code: 0,
        lines: [
          "     0.00ns INFO     cocotb.regression                  running test.test_project (1/1)",
        ],
      };
    });
    const r = await rtlTest(p.ctx(exec));
    expect(calls[0]).toMatchObject({ command: "make", args: ["-B"], cwd: join(p.root, "test") });
    // cocotb comes from TapeLoop's environment for this test/requirements.txt.
    expect(calls[0]?.env.PATH).toMatch(/\.tapeloop\/toolchain\/venvs\/cocotb-[0-9a-f]{12}\/bin:/);
    expect(r.passed).toBe(true);
    expect(r.summary).toMatchObject({ stage: "rtl-test", tests: 1, failures: 0 });
    expect(r.headline).toBe("rtl-test passed: 1 test");
  });

  it("runs the same make in the simulation container, with the same summary shape", async () => {
    const run = async (mode: "local" | "docker") => {
      const p = project();
      const { exec, calls } = fakeExec(() => {
        writeFileSync(join(p.root, "test", "results.xml"), results("sky/test/rtl-results.xml"));
        return { code: 0 };
      });
      const ctx = p.ctx(exec);
      if (mode === "docker")
        ctx.simulator = {
          mode: "docker",
          image: "tapeloop-sim:0123456789ab",
          version: "Icarus Verilog 12.0-2build2",
        };
      return { r: await rtlTest(ctx), call: calls[0] as StepSpec, root: p.root };
    };
    const local = await run("local");
    const docker = await run("docker");
    expect(local.call).toMatchObject({ command: "make", args: ["-B"] });
    expect(docker.call.command).toBe("docker");
    const args = docker.call.args;
    expect(args.slice(0, 3)).toEqual(["run", "--rm", "--name"]);
    expect(args).toEqual(
      expect.arrayContaining(["-w", join(docker.root, "test"), "tapeloop-sim:0123456789ab"]),
    );
    expect(args.slice(-2)).toEqual(["make", "-B"]);
    expect(args.find((a) => a.startsWith("PATH="))).toMatch(
      /^PATH=.*\/venvs\/cocotb-[0-9a-f]{12}-sim-0123456789ab\/bin:/,
    );
    expect(args).toContain(`PDK=sky130A`);
    // test/Makefile uses $(PWD): both modes set it to the test directory.
    expect(args).toContain(`PWD=${join(docker.root, "test")}`);
    expect(local.call.env.PWD).toBe(join(local.root, "test"));
    // Identical in form: same keys, same values apart from where it ran and the run directory.
    const strip = (x: typeof local.r.summary) => ({ ...x, results: "", simulator: undefined });
    expect(Object.keys(docker.r.summary).sort()).toEqual(Object.keys(local.r.summary).sort());
    expect(strip(docker.r.summary)).toEqual(strip(local.r.summary));
    expect(local.r.summary.simulator).toEqual({ mode: "local" });
    expect(docker.r.summary.simulator).toEqual({
      mode: "docker",
      image: "tapeloop-sim:0123456789ab",
      version: "Icarus Verilog 12.0-2build2",
    });
    expect(docker.r.headline).toBe(local.r.headline);
  });

  // F5 of the 2026-11-25 end-to-end test: Ubuntu's Icarus 12.0 leaves the IHP cells' delayed
  // timing-check nets undriven, so every flip-flop stays X; CI's gate-level job uses Tiny Tapeout's
  // 13.0. The image builds 13.0 from source for gate-level runs; RTL runs keep 12.0.
  it("runs gate-level tests with CI's Icarus Verilog in the simulation image", async () => {
    const pin = loadPins().simulation;
    expect(pin.gateLevel.tag).toBe(`v${pin.ciGateLevelIverilog}`);
    const dockerfile = simDockerfile(pin);
    expect(dockerfile).toContain(`iverilog=${pin.iverilog}`);
    expect(dockerfile).toContain(`git checkout --detach ${pin.gateLevel.commit}`);
    expect(dockerfile).toContain(`./configure --prefix=${GATE_LEVEL_IVERILOG}`);
    expect(dockerfile).toContain(`grep -q "version ${pin.ciGateLevelIverilog} "`);
    expect(containerPath("/v", true)).toMatch(new RegExp(`^${GATE_LEVEL_IVERILOG}/bin:/v/bin:`));
    expect(containerPath("/v")).toMatch(/^\/v\/bin:/);

    const p = project();
    mkdirSync(join(p.root, "runs", "wokwi", "final", "pnl"), { recursive: true });
    writeFileSync(join(p.root, "runs", "wokwi", "final", "pnl", "tt_um_octocat_adder.pnl.v"), "");
    const { exec, calls } = fakeExec((spec) => {
      if (spec.args.includes("--print-top-module"))
        return { code: 0, lines: ["tt_um_octocat_adder"] };
      writeFileSync(join(p.root, "test", "results.xml"), results("sky/test/rtl-results.xml"));
      return { code: 0 };
    });
    const ctx = p.ctx(exec);
    ctx.simulator = {
      mode: "docker",
      image: "tapeloop-sim:0123456789ab",
      version: "Icarus Verilog 12.0-2build2",
      gateLevelVersion: "Icarus Verilog 13.0 (TinyTapeout/iverilog v13.0)",
    };
    const r = await glTest(ctx);
    const make = calls.find((c) => c.command === "docker") as StepSpec;
    expect(make.args.find((a) => a.startsWith("PATH="))).toMatch(
      new RegExp(`^PATH=${GATE_LEVEL_IVERILOG}/bin:.*/venvs/cocotb-`),
    );
    expect(r.summary.simulator).toMatchObject({
      version: "Icarus Verilog 13.0 (TinyTapeout/iverilog v13.0)",
    });
  });

  it("fails when results.xml shows a failure even though make succeeded", async () => {
    const p = project();
    const { exec } = fakeExec((spec) => {
      writeFileSync(join(spec.cwd, "results.xml"), results("cocotb-fail/results.xml"));
      return { code: 0 };
    });
    const r = await rtlTest(p.ctx(exec));
    expect(r.passed).toBe(false);
    expect(r.summary.failed[0]).toMatchObject({
      name: "test_project",
      at: expect.stringMatching(/test\/test\.py:37$/),
    });
    expect(r.headline).toBe("rtl-test failed: 1 of 1 tests failed");
  });

  it("does not count an old results.xml", async () => {
    const p = project();
    writeFileSync(join(p.root, "test", "results.xml"), results("sky/test/rtl-results.xml"));
    const { exec } = fakeExec(() => ({ code: 2, lines: ["make: *** [Makefile] Error 1"] }));
    const ctx = p.ctx(exec);
    ctx.now = () => new Date(Date.now() + 60_000);
    const r = await rtlTest(ctx);
    expect(r.passed).toBe(false);
    expect(r.summary.problems.map((x) => x.message)).toContain(
      "No new test/results.xml: the simulation did not run to the end.",
    );
  });

  it("copies the netlist from where the harden left it, then runs make -B GATES=yes", async () => {
    const p = project();
    mkdirSync(join(p.root, "runs", "wokwi", "final", "pnl"), { recursive: true });
    writeFileSync(
      join(p.root, "runs", "wokwi", "final", "pnl", "tt_um_octocat_adder.pnl.v"),
      "// netlist\n",
    );
    const { exec, calls } = fakeExec((spec) => {
      if (flag(spec, "--print-top-module")) return { code: 0, lines: ["tt_um_octocat_adder"] };
      writeFileSync(join(spec.cwd, "results.xml"), results("sky/test/gl-results.xml"));
      return { code: 0 };
    });
    const r = await glTest(p.ctx(exec));
    expect(
      calls.map((c) => [c.command === "make" ? "make" : "tt_tool", ...c.args.slice(-2)]),
    ).toEqual([
      ["tt_tool", "sky130A", "--print-top-module"],
      ["make", "-B", "GATES=yes"],
    ]);
    expect(readFileSync(join(p.root, "test", "gate_level_netlist.v"), "utf8")).toBe("// netlist\n");
    expect(r.passed).toBe(true);
    expect(r.summary.netlist).toBe("runs/wokwi/final/pnl/tt_um_octocat_adder.pnl.v");
    expect(r.steps.map((s) => s.command)).toContain(
      "cp runs/wokwi/final/pnl/tt_um_octocat_adder.pnl.v test/gate_level_netlist.v",
    );
  });

  it("asks for a harden when there is no netlist", async () => {
    const p = project();
    const { exec } = fakeExec(() => ({ code: 0, lines: ["tt_um_octocat_adder"] }));
    const r = await glTest(p.ctx(exec));
    expect(r.passed).toBe(false);
    expect(r.headline).toBe(
      "gl-test did not run: runs/wokwi/final/pnl/tt_um_octocat_adder.pnl.v does not exist. Run tt_harden first.",
    );
  });
});

describe("tt_docs_check", () => {
  it("passes on Tiny Tapeout's own success line", async () => {
    const p = project();
    const { exec, calls } = fakeExec(() => ({
      code: 0,
      lines: ["Documentation check passed successfully."],
    }));
    const r = await docsCheck(p.ctx(exec), docsWorkflowPdk(p.root));
    // The sky template's docs workflow passes no pdk, so neither does TapeLoop.
    expect(calls[0]?.args.slice(1)).toEqual(["--check-docs"]);
    expect(r.passed).toBe(true);
  });

  it("cites each problem from the real failure output", async () => {
    const p = project();
    const out = lines(readFileSync(join(FIX, "docs-check", "fail.txt"), "utf8"));
    const { exec } = fakeExec(() => ({ code: 1, lines: out }));
    const r = await docsCheck(p.ctx(exec));
    expect(r.summary.errors.map((e) => e.message)).toEqual([
      "info.yaml: Please fill in the 'pinout' section",
      "docs/info.md: Missing 'How it works' section in docs/info.md",
      "docs/info.md: Missing 'How to test' section in docs/info.md",
    ]);
    // Line 1 of the log is the command, so the first item is on line 3.
    expect(r.summary.errors[0]?.at?.line).toBe(3);
  });
});

describe("tt_render", () => {
  it("runs in the run directory so the PNG and its intermediates stay out of the project", async () => {
    const p = project();
    const { exec, calls } = fakeExec((spec) => {
      writeFileSync(join(spec.cwd, "gds_render.png"), "png");
      writeFileSync(join(spec.cwd, "gds_render_preview.svg"), "svg");
      return { code: 0 };
    });
    const ctx = p.ctx(exec);
    const r = await render(ctx);
    expect(calls[0]?.cwd).toBe(ctx.run.dir);
    expect(calls[0]?.args).toEqual(
      expect.arrayContaining(["--project-dir", p.root, "--create-png"]),
    );
    expect(r.summary.png).toBe(`${ctx.run.rel}/gds_render.png`);
    expect(existsSync(join(p.root, "gds_render.png"))).toBe(false);
  });
});

describe("stage rules for these runs (ADR 0003)", () => {
  it("the files a harden writes into src/ do not make it stale; editing the design does", () => {
    const p = project();
    const id = detectProject(p.root, templates);
    const rec = startStage(id, "harden", { command: "tt_harden", log: ".tapeloop/runs/x" });
    finishStage(id, "harden", rec.id, { passed: true, exitCode: 0, summary: "harden passed" });
    writeFileSync(join(p.root, "src", "user_config.json"), '{"DESIGN_NAME": "x"}');
    writeFileSync(join(p.root, "src", "config_merged.json"), '{"DESIGN_NAME": "x"}');
    mkdirSync(join(p.root, "runs", "wokwi", "final"), { recursive: true });
    writeFileSync(join(p.root, "runs", "wokwi", "final", "metrics.json"), "{}");
    const status = (s: string) =>
      projectStatus(detectProject(p.root, templates)).stages.find((x) => x.id === s);
    expect(status("harden")?.status).toBe("passed");
    writeFileSync(
      join(p.root, "src", "project.v"),
      `${readFileSync(join(p.root, "src", "project.v"), "utf8")}\n// edit\n`,
    );
    expect(status("harden")).toMatchObject({ status: "stale", reasons: ["src/project.v changed"] });
  });

  it("the gate-level test goes stale when a new harden replaces the netlist it tested", () => {
    const p = project();
    const id = () => detectProject(p.root, templates);
    recordStage(id(), "harden", "local", { passed: true });
    // The netlist copy and results the gate-level test writes into test/ are outputs, not inputs.
    writeFileSync(join(p.root, "test", "gate_level_netlist.v"), "// netlist\n");
    recordStage(id(), "gl-test", "local", { passed: true });
    writeFileSync(join(p.root, "test", "results.xml"), "<testsuites/>");
    const gl = () => projectStatus(id()).stages.find((x) => x.id === "gl-test");
    expect(gl()?.status).toBe("passed");
    recordStage(id(), "harden", "local", { passed: true });
    expect(gl()).toMatchObject({ status: "stale", reasons: ["harden has a newer result"] });
  });
});

describe("run directories", () => {
  it("lists runs newest first with their run.json, and finds a log's run directory", () => {
    const p = project();
    const older = createRunDir(p.root, "harden", new Date("2026-11-24T09:00:00Z"));
    const newer = createRunDir(p.root, "gl-test", new Date("2026-11-24T10:00:00Z"));
    createRunDir(p.root, "gl-test", new Date("2026-11-24T10:00:00Z"));
    writeRunRecord(older, {
      tool: "tt_harden",
      stage: "harden",
      outcome: "failed",
      headline: "harden failed",
      command: "python tt/tt_tool.py --harden",
      steps: [],
      summary: { passed: false },
    });
    const runs = listRunDirs(p.root).filter((r) => r.tool !== "test");
    expect(runs.map((r) => [r.tool, r.stamp])).toEqual([
      ["gl-test", "20261124T100000Z"],
      ["gl-test", "20261124T100000Z"],
      ["harden", "20261124T090000Z"],
    ]);
    expect(runs[2]?.record?.headline).toBe("harden failed");
    expect(runs[0]?.record).toBeUndefined();
    expect(readRunRecord(p.root, newer.rel)).toBeUndefined();
    expect(runDirOf(`${older.rel}/02-harden.log`)).toBe(older.rel);
    expect(runDirOf(older.rel)).toBe(older.rel);
    expect(runDirOf("runs/wokwi/x.log")).toBeUndefined();
  });
});

describe("tt_test options (ADR 0004, Amendments)", () => {
  const results = (f: string) => readFileSync(join(FIX, f), "utf8");

  it("selects cocotb tests by name, each anchored at the module's dot, and refuses other names", () => {
    expect(cocotbTestcase(["test_project", "test_b"])).toBe("[.]test_project,[.]test_b");
    // cocotb appends $ to each entry and searches the full name.
    const re = new RegExp(`${cocotbTestcase(["test_project"])}$`);
    expect(re.test("test.test_project")).toBe(true);
    expect(re.test("test.my_test_project")).toBe(false);
    expect(re.test("test.test_project_more")).toBe(false);
    expect(badTestNames(["test_ok", "a b", "x;rm", "test.x", "1x"])).toEqual([
      "a b",
      "x;rm",
      "test.x",
      "1x",
    ]);
  });

  it("asks make for VCD with FST=-vcd, and nothing else by default", () => {
    expect(testMakeArgs({ waves: "vcd" })).toEqual(["FST=-vcd"]);
    expect(testMakeArgs({})).toEqual([]);
  });

  it("runs only the named tests, says the run is not stage evidence, and keeps the VCD", async () => {
    const p = project();
    const { exec, calls } = fakeExec((spec) => {
      writeFileSync(join(spec.cwd, "results.xml"), results("sky/test/rtl-results.xml"));
      writeFileSync(join(spec.cwd, "tb.fst"), "$timescale 1ps $end\n");
      return { code: 0 };
    });
    const r = await rtlTest(p.ctx(exec), { tests: ["test_project"], waves: "vcd" });
    expect(calls[0]?.args).toEqual(["-B", "FST=-vcd"]);
    expect(calls[0]?.env.COCOTB_TESTCASE).toBe("[.]test_project");
    expect(r.summary).toMatchObject({ only: ["test_project"], waveFormat: "vcd" });
    expect(r.summary.waveformKept).toMatch(/^\.tapeloop\/runs\/.*\/reports\/tb\.vcd$/);
    expect(r.headline).toBe(
      "rtl-test passed: 1 test (only test_project; not recorded as rtl-test evidence)",
    );
  });
});

describe("tt_synth", () => {
  const SYNTH = fileURLToPath(new URL("./fixtures/synth/pwm/", import.meta.url));

  it("reads Yosys's stat report", () => {
    const s = parseYosysStat(readFileSync(join(SYNTH, "stat.json"), "utf8"));
    expect(s).toMatchObject({ design: "tt_um_hobbyist_pwm", cells: 139, cellArea: 1482.672 });
    expect(s.sequentialArea).toBe(744.464);
    expect(s.topCells.length).toBeGreaterThan(0);
    expect(s.topCells[0]?.count).toBeGreaterThanOrEqual(s.topCells.at(-1)?.count ?? 0);
  });

  it("reads tile sizes as die areas", () => {
    const sizes = parseTileSizes('1x1: "0 0 100.00 50.00"\n1x2: "0 0 100 120"\n# comment\n');
    expect([...sizes]).toEqual([
      ["1x1", 5000],
      ["1x2", 12000],
    ]);
  });

  it("runs LibreLane to Yosys.Synthesis in runs/synth and compares cell area with each tile size", async () => {
    const p = project();
    mkdirSync(join(p.root, "tt", "tech", "sky130A"), { recursive: true });
    writeFileSync(
      join(p.root, "tt", "tech", "sky130A", "tile_sizes.yaml"),
      '1x1: "0 0 161.00 111.52"\n1x2: "0 0 161.00 225.76"\n3x4: "0 0 508.76 511.36"\n',
    );
    const { exec, calls } = fakeExec((spec) => {
      if (spec.args.includes("librelane")) {
        const d = join(p.root, "runs", "synth", "06-yosys-synthesis");
        mkdirSync(join(d, "reports"), { recursive: true });
        cpSync(join(SYNTH, "stat.json"), join(d, "reports", "stat.json"));
        cpSync(join(SYNTH, "config.json"), join(d, "config.json"));
        return { code: 0 };
      }
      return { code: 0 };
    });
    const r = await synth(p.ctx(exec));
    expect(calls[1]?.args).toEqual(
      expect.arrayContaining([
        "--run-tag",
        "synth",
        "--force-run-dir",
        "runs/synth",
        "--to",
        "Yosys.Synthesis",
      ]),
    );
    expect(r.passed).toBe(true);
    expect(r.summary).toMatchObject({
      cells: 139,
      cellArea: 1482.672,
      tiles: "1x1",
      dieArea: 17954.72,
      targetDensityPct: 60,
    });
    // Only the sizes the template offers: 3x4 is in tt-support-tools but not in the template.
    expect(r.summary.bySize.map((b) => b.tiles)).toEqual(["1x1", "1x2"]);
    expect(r.summary.bySize[0]?.percent).toBe(8.258);
    expect(r.headline).toBe(
      "synthesis passed: 139 cells, 1482.672 um^2 cell area (8.258 % of the 1x1 die)",
    );
  });
});

describe("test selection and the pinned cocotb (ADR 0004, Amendments)", () => {
  const results = (f: string) => readFileSync(join(FIX, f), "utf8");

  it("every template's pinned cocotb is one checked to honour COCOTB_TESTCASE", () => {
    // tt_test runs only on digital templates (the analog template's test/ pins another cocotb).
    for (const id of TEMPLATE_IDS) {
      if (templates.find((t) => t.id === id)?.kind !== "digital") continue;
      const req = join(fixtureDir(id), "test", "requirements.txt");
      const pin = /^cocotb==(\S+)$/m.exec(readFileSync(req, "utf8"))?.[1];
      expect(
        COCOTB_TESTCASE_VERIFIED.includes(pin ?? ""),
        `The ${id} template pins cocotb ${pin}, which TapeLoop has not checked: tt_test's tests option sends COCOTB_TESTCASE. Read src/cocotb/regression.py and src/cocotb_tools/makefiles/Makefile.inc at that tag, run the docker integration test (eda-synth-waves), then add the version to COCOTB_TESTCASE_VERIFIED.`,
      ).toBe(true);
    }
  });

  it("fails a narrowed run, saying why, when cocotb runs tests that were not named", async () => {
    const p = project();
    const { exec } = fakeExec((spec) => {
      // results.xml lists test_project: what a cocotb ignoring COCOTB_TESTCASE would run.
      writeFileSync(join(spec.cwd, "results.xml"), results("sky/test/rtl-results.xml"));
      return { code: 0 };
    });
    const r = await rtlTest(p.ctx(exec), { tests: ["test_other"] });
    expect(r.passed).toBe(false);
    expect(r.headline).toMatch(/^rtl-test failed: No test named test_other ran\./);
    expect(r.summary.problems.map((m) => m.message).join("\n")).toMatch(
      /Test selection did not work: cocotb also ran test_project, which were not named\. This cocotb version does not honour COCOTB_TESTCASE/,
    );
  });

  it("passes a narrowed run whose cocotb lists the tests it left out as skipped (cocotb 2.0.1)", async () => {
    // The 2026-11-25 end-to-end test on the ihp template (cocotb 2.0.1): the log ran only the named
    // test, results.xml also listed the others with <skipped />, and TapeLoop said selection failed.
    const p = project();
    const xml = [
      '<testsuites name="results"><testsuite name="all" package="all">',
      '<testcase name="test_a" classname="test" time="0"><skipped /></testcase>',
      '<testcase name="test_b" classname="test" time="0.01" sim_time_ns="120.0"></testcase>',
      "</testsuite></testsuites>",
    ].join("\n");
    const { exec } = fakeExec((spec) => {
      writeFileSync(join(spec.cwd, "results.xml"), xml);
      return { code: 0 };
    });
    const r = await rtlTest(p.ctx(exec), { tests: ["test_b"] });
    expect(r.summary.problems).toEqual([]);
    expect(r.passed).toBe(true);
    expect(r.headline).toBe(
      "rtl-test passed: 1 test (only test_b; not recorded as rtl-test evidence)",
    );
    // A test that was neither run nor listed is still reported.
    const missing = await rtlTest(p.ctx(exec), { tests: ["test_c"] });
    expect(missing.headline).toMatch(/No test named test_c ran\./);
  });
});
