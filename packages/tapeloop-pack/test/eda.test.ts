// The eda extension: chip tools as the agent sees them, the setup confirmation, stage recording,
// progress, cancellation, and /doctor. Tool steps and doctor checks run against fakes.
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createEventBus,
  type ExtensionAPI,
  type ExtensionCommandContext,
  type ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import {
  emptySources,
  type RunResult,
  readState,
  type StepOptions,
  type StepResult,
  type StepSpec,
  setLiveSources,
  type Template,
  toolDirs,
  toolEnv,
} from "@tapeloop/shared";
import { afterAll, describe, expect, it } from "vitest";
import { createdFixture, tempDir } from "../../shared/test/helpers.ts";
import {
  PROJECT_CHANGED,
  type ProjectChangedEvent,
  projectModel,
} from "../extensions/core/project.ts";
import { registerAnalogTools } from "../extensions/eda/analog-tools.ts";
import { registerDigitalTools } from "../extensions/eda/digital-tools.ts";
import { handleDoctor } from "../extensions/eda/doctor-command.ts";
import eda from "../extensions/eda/index.ts";
import type { ChipToolDeps, ChipToolDetails } from "../extensions/eda/run-tool.ts";

const FIX = fileURLToPath(new URL("../../shared/test/fixtures/harden/", import.meta.url));
const tmp = tempDir("tapeloop-pack-eda-");
afterAll(() => tmp.cleanup());

interface Result {
  content: { type: string; text?: string; data?: string }[];
  details: ChipToolDetails;
  isError?: boolean;
}
interface Tool {
  name: string;
  promptGuidelines?: string[];
  executionMode?: string;
  execute: (
    id: string,
    params: unknown,
    signal: AbortSignal | undefined,
    onUpdate: ((r: Result) => void) | undefined,
    ctx: ExtensionContext,
  ) => Promise<Result>;
}

function fakePi() {
  const events = createEventBus();
  const tools = new Map<string, Tool>();
  const commands = new Map<
    string,
    { handler: (args: string, ctx: ExtensionCommandContext) => Promise<void> }
  >();
  const pi = {
    events,
    registerTool: (t: Tool) => tools.set(t.name, t),
    registerCommand: (
      name: string,
      c: { handler: (args: string, ctx: ExtensionCommandContext) => Promise<void> },
    ) => commands.set(name, c),
    on: () => {},
  };
  const seen: ProjectChangedEvent[] = [];
  events.on(PROJECT_CHANGED, (d) => seen.push(d as ProjectChangedEvent));
  return { pi: pi as unknown as ExtensionAPI, tools, commands, seen, events };
}

function uiCtx(
  cwd: string,
  confirm: (title: string, message: string) => boolean,
  notes: string[] = [],
): ExtensionContext {
  return {
    mode: "rpc",
    hasUI: true,
    cwd,
    ui: {
      confirm: async (t: string, m: string) => confirm(t, m),
      notify: (m: string) => notes.push(m),
      setStatus: () => {},
    },
  } as unknown as ExtensionContext;
}
const printCtx = (cwd: string) =>
  ({ mode: "print", hasUI: false, cwd }) as unknown as ExtensionContext;

/** A step runner that writes logs the way runStep does. */
function fakeExec(
  handle: (
    spec: StepSpec,
    options: StepOptions,
  ) => { code: number; lines?: string[]; cancelled?: boolean },
) {
  const calls: StepSpec[] = [];
  const exec = async (spec: StepSpec, options: StepOptions = {}): Promise<StepResult> => {
    calls.push(spec);
    const { code, lines = [], cancelled = false } = handle(spec, options);
    mkdirSync(join(spec.log, ".."), { recursive: true });
    writeFileSync(
      spec.log,
      [`$ ${spec.command} ${spec.args.join(" ")}`, ...lines, `TapeLoop: exit ${code}`, ""].join(
        "\n",
      ),
    );
    for (const l of lines) options.onLine?.(l);
    return { code, cancelled, log: spec.log, lines: lines.length, firstLine: 2, tail: lines };
  };
  return { exec, calls };
}

let n = 0;
function setup(id = "sky", extra: Partial<ChipToolDeps> = {}) {
  const f = fakePi();
  const model = projectModel(f.events);
  const root = createdFixture(id, join(tmp.path, `p${n++}`));
  const home = join(tmp.path, "home");
  const deps: ChipToolDeps = {
    model,
    skipPreflight: true,
    env: (t: Template) => toolEnv(t.pin, { dirs: toolDirs(home), base: { PATH: "/usr/bin" } }),
    ...extra,
    // Doctor reads ~/.tapeloop: a scratch home, never the developer's own.
    doctor: { home, dirs: toolDirs(home), ...extra.doctor },
  };
  registerDigitalTools(f.pi, deps);
  registerAnalogTools(f.pi, deps);
  return { f, root, deps };
}

function replayHarden(root: string) {
  return (spec: StepSpec) => {
    if (spec.args.includes("--harden")) {
      cpSync(join(FIX, "sky", "runs"), join(root, "runs"), { recursive: true });
      return {
        code: 0,
        lines: [
          "[22:57:04] VERBOSE  Running 'Verilator.Lint' at",
          "[22:57:05] VERBOSE  Running 'Yosys.Synthesis' at",
        ],
      };
    }
    return { code: 0 };
  };
}

describe("tool registration", () => {
  it("registers every chip tool and /doctor, with guidelines that name their tool", () => {
    const f = fakePi();
    eda(f.pi);
    expect([...f.tools.keys()].sort()).toEqual([
      "tt_analog_check",
      "tt_analog_drc",
      "tt_analog_lvs",
      "tt_analog_sim",
      "tt_docs_check",
      "tt_gl_test",
      "tt_harden",
      "tt_lint",
      "tt_render",
      "tt_synth",
      "tt_test",
      "tt_view",
      "tt_wave",
    ]);
    expect(f.commands.has("doctor")).toBe(true);
    for (const t of f.tools.values()) {
      for (const g of t.promptGuidelines ?? []) expect(g).toMatch(/tt_\w+/);
    }
    expect(f.tools.get("tt_harden")?.executionMode).toBe("sequential");
  });
});

describe("tt_harden through the extension", () => {
  it("streams progress, records the harden stage and returns a short summary (print mode)", async () => {
    const { f, root, deps } = setup();
    const { exec } = fakeExec(replayHarden(root));
    deps.exec = exec;
    const updates: Result[] = [];
    const r = (await f.tools
      .get("tt_harden")
      ?.execute("1", {}, undefined, (u) => updates.push(u), printCtx(root))) as Result;
    const text = r.content[0]?.text ?? "";
    expect(text.split("\n")[0]).toBe(
      "harden passed: 2.786% utilisation, 75 cells, setup slack 7.567 ns, 0 Magic DRC, 0 LVS errors",
    );
    expect(text).toContain('"utilisationPct": 2.786');
    expect(text).toContain("Recorded as harden evidence (passed).");
    expect(text).toMatch(/Logs: \.tapeloop\/runs\/\d{8}T\d{6}Z-harden/);
    expect(text.length).toBeLessThan(6000);
    expect(r.details).toMatchObject({ tool: "tt_harden", status: "passed", stage: "harden" });
    expect(updates.length).toBeGreaterThan(0);
    expect(updates.every((u) => u.details.status === "running")).toBe(true);
    const rec = readState(root).state.stages.harden?.local;
    expect(rec).toMatchObject({
      result: "passed",
      source: "local",
      evidence: { exitCode: 0, summary: r.details.headline },
    });
    expect(rec?.evidence.log).toMatch(/^\.tapeloop\/runs\/.*-harden\/02-harden\.log$/);
    expect(f.seen.filter((e) => e.reason === "recorded").map((e) => e.stage)).toEqual([
      "harden",
      "harden",
    ]);
    const runJson = JSON.parse(
      readFileSync(join(root, r.details.run as string, "run.json"), "utf8"),
    );
    expect(runJson).toMatchObject({ tool: "tt_harden", stage: "harden", outcome: "passed" });
    expect(runJson.steps.map((s: { command: string }) => s.command)).toEqual([
      "python tt/tt_tool.py --pdk sky130A --create-user-config",
      "python tt/tt_tool.py --pdk sky130A --harden",
      "python tt/tt_tool.py --pdk sky130A --print-warnings",
    ]);
  });

  /** A ready-looking harden: a local pass and a CI pass on the current inputs. */
  function passedHarden(root: string, deps: ChipToolDeps) {
    deps.model.recordStage(root, "harden", "local", {
      passed: true,
      summary: "harden passed: before",
    });
    deps.model.recordStage(root, "harden", "ci", { passed: true, summary: "gds passed in CI" });
  }

  // D4 of the 2026-11-25 end-to-end test: a run that never exercised the design is void (ADR 0003
  // and ADR 0004, Amendments). It leaves each source's previous result, makes no disagreement and
  // does not change the stage.
  it("leaves the previous results in place when a harden is cancelled, and says so", async () => {
    const { f, root, deps } = setup();
    passedHarden(root, deps);
    const ctl = new AbortController();
    const { exec } = fakeExec((spec) => {
      if (spec.args.includes("--harden")) {
        ctl.abort();
        return { code: 143, cancelled: true, lines: ["TapeLoop: cancelled; sending SIGTERM"] };
      }
      return { code: 0 };
    });
    deps.exec = exec;
    const r = (await f.tools
      .get("tt_harden")
      ?.execute("1", {}, ctl.signal, undefined, printCtx(root))) as Result;
    expect(r.details.status).toBe("cancelled");
    expect(r.details.headline).toMatch(
      /^tt_harden was cancelled.*\. This is not a result about the design; the stage's previous results stand\.$/,
    );
    expect(r.content[0]?.text).toContain("Not recorded as harden evidence: this run was cancelled");
    const entry = readState(root).state.stages.harden;
    expect(entry?.local).toMatchObject({
      result: "passed",
      evidence: { summary: "harden passed: before" },
    });
    expect(entry?.local?.previous).toBeUndefined();
    expect(entry?.void).toMatchObject({ source: "local", reason: "cancelled" });
    const harden = deps.model.status(root).stages.find((s) => s.id === "harden");
    expect(harden?.status).toBe("passed");
    expect(harden?.disagreement).toBeUndefined();
    expect(deps.model.summary(root)).toMatch(
      /^ {2}harden +passed +last local run cancelled, not evidence; local: harden passed: before/m,
    );
    const runJson = JSON.parse(
      readFileSync(join(root, r.details.run as string, "run.json"), "utf8"),
    );
    expect(runJson.outcome).toBe("cancelled");
  });

  it("treats a harden whose container runtime went away as void, without naming a product", async () => {
    const { f, root, deps } = setup();
    passedHarden(root, deps);
    const { exec } = fakeExec((spec) =>
      spec.args.includes("--harden")
        ? {
            code: 1,
            lines: [
              "Found 16 disconnected pin(s), of which 0 are critical.",
              'time="2026-11-25T13:24:19+08:00" level=error msg="Error waiting for container: Canceled: grpc: the client connection is closing: context canceled"',
              "2026-11-25 13:24:19,868 - project    - ERROR    - harden failed",
            ],
          }
        : { code: 0 },
    );
    deps.exec = exec;
    const r = (await f.tools
      .get("tt_harden")
      ?.execute("1", {}, undefined, undefined, printCtx(root))) as Result;
    expect(r.details.status).toBe("blocked");
    expect(r.details.headline).toMatch(
      /^tt_harden stopped because the container runtime went away during the run \(.*02-harden\.log:\d+: "time=.*Error waiting for container/,
    );
    expect(r.details.headline).not.toMatch(/Docker Desktop|Colima|OrbStack/);
    const entry = readState(root).state.stages.harden;
    expect(entry?.local?.result).toBe("passed");
    expect(entry?.void?.reason).toBe("runtime-lost");
    expect(deps.model.status(root).stages.find((s) => s.id === "harden")?.status).toBe("passed");
    expect(deps.model.summary(root)).toMatch(
      /harden +passed +last local run stopped because the container runtime went away, not evidence/,
    );
  });

  it("a harden that fails on its own is still recorded as failed", async () => {
    const { f, root, deps } = setup();
    passedHarden(root, deps);
    const { exec } = fakeExec((spec) =>
      spec.args.includes("--harden")
        ? { code: 1, lines: ["[GPL-0301] Utilization 146.959 % exceeds 100%."] }
        : { code: 0 },
    );
    deps.exec = exec;
    await f.tools.get("tt_harden")?.execute("1", {}, undefined, undefined, printCtx(root));
    const entry = readState(root).state.stages.harden;
    expect(entry?.local?.result).toBe("failed");
    expect(entry?.void).toBeUndefined();
    expect(
      deps.model.status(root).stages.find((s) => s.id === "harden")?.disagreement,
    ).toBeDefined();
  });

  it("a gate-level run with no netlist is void: the previous gl-test result stands", async () => {
    // A simulator is given, so the test does not depend on this machine's (CI has none).
    const { f, root, deps } = setup("sky", { simulator: { mode: "local" } });
    deps.model.recordStage(root, "gl-test", "ci", {
      passed: true,
      summary: "gl_test passed in CI",
    });
    const { exec } = fakeExec((spec) =>
      spec.args.includes("--print-top-module")
        ? { code: 0, lines: ["tt_um_octocat_adder"] }
        : { code: 0 },
    );
    deps.exec = exec;
    const r = (await f.tools
      .get("tt_gl_test")
      ?.execute("1", {}, undefined, undefined, printCtx(root))) as Result;
    expect(r.details.headline).toMatch(
      /^gl-test did not run: .* does not exist\. Run tt_harden first\./,
    );
    expect(r.details.status).toBe("blocked");
    const entry = readState(root).state.stages["gl-test"];
    expect(entry?.local).toBeUndefined();
    expect(entry?.void?.reason).toBe("precondition");
    const gl = deps.model.status(root).stages.find((s) => s.id === "gl-test");
    expect(gl?.disagreement).toBeUndefined();
    expect(deps.model.summary(root)).toMatch(
      /gl-test +\S.*last local run did not start, not evidence \(runs\/wokwi\/final\/pnl\//,
    );
  });
});

describe("setup before a tool runs", () => {
  const brokenMachine =
    (fixed: { done: boolean }) =>
    async (command: string, args: string[]): Promise<RunResult> => {
      const key = [command, ...args].join(" ");
      if (key.startsWith("docker info"))
        return fixed.done
          ? { code: 0, stdout: "29\n", stderr: "" }
          : { code: 1, stdout: "", stderr: "Cannot connect" };
      if (key.startsWith("docker context ls")) return { code: 0, stdout: "", stderr: "" };
      if (key.startsWith("colima --version"))
        return { code: 0, stdout: "colima 0.9\n", stderr: "" };
      return { code: 127, stdout: "", stderr: "not found" };
    };

  it("without a UI, never runs setup: it returns the commands that would fix it", async () => {
    const { f, root } = setup("sky", { skipPreflight: false, run: brokenMachine({ done: false }) });
    const r = (await f.tools
      .get("tt_test")
      ?.execute("1", {}, undefined, undefined, printCtx(root))) as Result;
    expect(r.isError).toBe(true);
    expect(r.details.status).toBe("blocked");
    const text = r.content[0]?.text ?? "";
    expect(text).toMatch(/^tt_test cannot run yet:/);
    expect(text).toContain("Icarus Verilog");
    expect(text).toMatch(/TapeLoop runs them only after the user agrees/);
    expect(readState(root).state.stages["rtl-test"]).toBeUndefined();
  });

  it("with a UI, shows the exact commands and runs them only after the user agrees", async () => {
    const fixed = { done: false };
    const run = async (command: string): Promise<RunResult> => {
      if (command === "iverilog")
        return fixed.done
          ? { code: 0, stdout: "Icarus Verilog version 12.0\n", stderr: "" }
          : { code: 127, stdout: "", stderr: "" };
      return { code: 127, stdout: "", stderr: "" };
    };
    const { f, root, deps } = setup("sky", {
      skipPreflight: false,
      run,
      doctor: { platform: "darwin", exists: () => false },
    });
    rmSync(join(root, "test", "requirements.txt"));
    const { exec, calls } = fakeExec((spec) => {
      if (spec.command === "brew") fixed.done = true;
      if (spec.command === "make")
        writeFileSync(
          join(spec.cwd, "results.xml"),
          readFileSync(join(FIX, "sky", "test", "rtl-results.xml")),
        );
      return { code: 0 };
    });
    deps.exec = exec;
    const asked: string[] = [];
    const declined = (await f.tools.get("tt_test")?.execute(
      "1",
      {},
      undefined,
      undefined,
      uiCtx(root, (t, m) => {
        asked.push(`${t}\n${m}`);
        return false;
      }),
    )) as Result;
    expect(declined.details.status).toBe("blocked");
    expect(declined.content[0]?.text).toMatch(/the user declined the setup commands/);
    expect(calls).toEqual([]);
    expect(asked[0]).toMatch(
      /^TapeLoop needs to set up tools for tt_test\n- Simulator: Icarus Verilog is not installed and Docker is not installed/,
    );
    expect(asked[0]).toContain("$ brew install icarus-verilog");

    const r = (await f.tools.get("tt_test")?.execute(
      "2",
      {},
      undefined,
      undefined,
      uiCtx(root, () => true),
    )) as Result;
    expect(calls.map((c) => [c.command, ...c.args].join(" "))).toEqual([
      "brew install icarus-verilog",
      "make -B",
    ]);
    expect(r.details).toMatchObject({ status: "passed", stage: "rtl-test" });
    expect(readState(root).state.stages["rtl-test"]?.local?.result).toBe("passed");
  });

  it("offers fixes that build on each other in successive dialogs, and stops when one does not take", async () => {
    const state = { tt: false, venv: false };
    const run = async (command: string, args: string[]): Promise<RunResult> => {
      const key = [command, ...args].join(" ");
      if (key.startsWith("docker info")) return { code: 0, stdout: "29\n", stderr: "" };
      if (key.startsWith("docker image inspect tapeloop-analog:"))
        return { code: 0, stdout: "785000000\n", stderr: "" };
      if (key.startsWith("docker image inspect")) return { code: 1, stdout: "", stderr: "" };
      if (/^python3(\.1[12])? -c/.test(key)) return { code: 0, stdout: "3.12\n", stderr: "" };
      if (key.includes("import sys, yaml"))
        return state.venv
          ? { code: 0, stdout: "3.12\n", stderr: "" }
          : { code: 1, stdout: "", stderr: "" };
      return { code: 127, stdout: "", stderr: "" };
    };
    const { f, root, deps } = setup("sky-analog", {
      skipPreflight: false,
      run,
      doctor: {
        platform: "darwin",
        // Its own tool directory: never the machine's real PDKs or environments.
        home: join(tmp.path, "home-chain"),
        dirs: toolDirs(join(tmp.path, "home-chain")),
        exists: (p: string) =>
          (p.endsWith("tt_tool.py") && state.tt) || (p.includes("venvs") && state.venv),
      },
    });
    const { exec, calls } = fakeExec((spec) => {
      if (spec.command === "git") state.tt = true;
      if (spec.args.includes("venv")) state.venv = true;
      return { code: 0 };
    });
    deps.exec = exec;
    mkdirSync(join(root, "docs"), { recursive: true });
    writeFileSync(
      join(root, "docs", "spec.md"),
      "## Verification\n\n| Testbench | Stage | Measurement | Min | Max | Unit |\n|---|---|---|---|---|---|\n| sim/tb.spice | simulation | vout | 0.85 | 0.95 | V |\n",
    );
    const asked: string[] = [];
    const r = (await f.tools.get("tt_analog_sim")?.execute(
      "1",
      {},
      undefined,
      undefined,
      uiCtx(root, (t, m) => {
        asked.push(`${t}\n${m}`);
        return true;
      }),
    )) as Result;
    // Round 1: tt-support-tools; round 2: its Python environment; round 3: the PDK, whose fix does
    // not take here, so the tool stops with the commands instead of asking again.
    expect(asked[0]).toMatch(
      /\$ git clone https:\/\/github\.com\/TinyTapeout\/tt-support-tools tt/,
    );
    expect(asked[1]).toMatch(/Managed Python environment/);
    expect(asked.length).toBeLessThanOrEqual(3);
    expect(r.details.status).toBe("blocked");
    expect(r.content[0]?.text).toMatch(/^tt_analog_sim cannot run yet:/);
    expect(calls[0]?.command).toBe("git");
  });

  it("records no stage for a run narrowed to named tests (ADR 0004, Amendments)", async () => {
    const { f, root, deps } = setup("sky", { simulator: { mode: "local" } });
    const results = readFileSync(join(FIX, "sky", "test", "rtl-results.xml"), "utf8");
    const { exec, calls } = fakeExec(() => {
      writeFileSync(join(root, "test", "results.xml"), results);
      return { code: 0 };
    });
    deps.exec = exec;
    const r = (await f.tools
      .get("tt_test")
      ?.execute("1", { tests: ["test_project"] }, undefined, undefined, printCtx(root))) as Result;
    expect(r.details.status).toBe("passed");
    expect(r.details.stage).toBeUndefined();
    expect(calls[0]?.env.COCOTB_TESTCASE).toBe("[.]test_project");
    expect(readState(root).state.stages["rtl-test"]).toBeUndefined();
    await expect(
      f.tools
        .get("tt_test")
        ?.execute("2", { tests: ["x;rm"] }, undefined, undefined, printCtx(root)),
    ).rejects.toThrow(/Not a cocotb test function name: x;rm/);
  });

  it("blocks tools of the other kind and projects for another PDK", async () => {
    const { f, root } = setup();
    const r = (await f.tools
      .get("tt_analog_drc")
      ?.execute("1", {}, undefined, undefined, printCtx(root))) as Result;
    expect(r.content[0]?.text).toBe(
      "tt_analog_drc is for analog projects; this is the sky template (digital).",
    );
    const elsewhere = (await f.tools
      .get("tt_harden")
      ?.execute("1", {}, undefined, undefined, printCtx(tmp.path))) as Result;
    expect(elsewhere.content[0]?.text).toMatch(/^tt_harden: no TapeLoop project here\./);
  });

  it("runs the docs check on the analog template too, with its tt-support-tools environment", async () => {
    const { exec, calls } = fakeExec(() => ({
      code: 0,
      lines: ["Documentation check passed successfully."],
    }));
    const { f, root } = setup("sky-analog", { exec });
    const r = (await f.tools
      .get("tt_docs_check")
      ?.execute("1", {}, undefined, undefined, printCtx(root))) as Result;
    expect(r.details).toMatchObject({ stage: "docs", status: "passed" });
    // tt_tool.py --check-docs with the analog environment's python (no LibreLane, ADR 0004) and no
    // --pdk, as the template's docs workflow names none.
    expect(calls[0]?.command).toMatch(/venvs\/tt-support-tools\/bin\/python$/);
    expect(calls[0]?.args).toEqual([join(root, "tt", "tt_tool.py"), "--check-docs"]);
    expect(readState(root).state.stages.docs?.local?.result).toBe("passed");
    // The other digital tools still refuse the analog template.
    const harden = (await f.tools
      .get("tt_harden")
      ?.execute("2", {}, undefined, undefined, printCtx(root))) as Result;
    expect(harden.content[0]?.text).toBe(
      "tt_harden is for digital projects; this is the sky-analog template (analog).",
    );
  });
});

describe("tt_analog_check through the extension", () => {
  it("records the export stage", async () => {
    const { f, root } = setup("sky-analog");
    const r = (await f.tools
      .get("tt_analog_check")
      ?.execute("1", {}, undefined, undefined, printCtx(root))) as Result;
    expect(r.details.stage).toBe("export");
    expect(r.details.status).toBe("failed"); // a new project has no gds/ or lef/
    expect(r.content[0]?.text).toContain("gds/tt_um_octocat_adder.gds is missing.");
    expect(readState(root).state.stages.export?.local?.result).toBe("failed");
  });
});

describe("tt_analog_sim through the extension", () => {
  const RC = fileURLToPath(new URL("../../shared/test/fixtures/analog/reports/", import.meta.url));
  function simProject(rows: string[]) {
    const { exec, calls } = fakeExec((spec) => {
      const o = spec.args.indexOf("-o");
      writeFileSync(spec.args[o + 1] as string, readFileSync(join(RC, "ngspice-rc.log")));
      return { code: 0 };
    });
    const s = setup("sky-analog", { exec });
    mkdirSync(join(s.root, "sim"), { recursive: true });
    cpSync(join(RC, "rc.spice"), join(s.root, "sim", "rc.spice"));
    mkdirSync(join(s.root, "docs"), { recursive: true });
    writeFileSync(
      join(s.root, "docs", "spec.md"),
      `## Verification\n\n| Testbench | Stage | Measurement | Min | Max | Unit |\n|---|---|---|---|---|---|\n${rows.join("\n")}\n`,
    );
    return { ...s, calls };
  }
  const run = (s: ReturnType<typeof simProject>, params: unknown) =>
    s.f.tools
      .get("tt_analog_sim")
      ?.execute("1", params, undefined, undefined, printCtx(s.root)) as Promise<Result>;

  it("a run of the declared testbenches records the stage, judged against the spec's limits", async () => {
    const s = simProject(["| sim/rc.spice | simulation | vmax | 1.7 | 1.9 | V |"]);
    const r = await run(s, {});
    expect(r.details).toMatchObject({ stage: "simulation", status: "passed" });
    expect(r.content[0]?.text).toContain("Recorded as simulation evidence (passed).");
    expect(readState(s.root).state.stages.simulation?.local?.result).toBe("passed");
  });

  it("without limits it records 'ran, not judged', which does not pass the stage", async () => {
    const s = simProject(["| sim/rc.spice | simulation | vmax | — | — | V |"]);
    const r = await run(s, {});
    expect(r.details.status).toBe("unjudged");
    expect(r.content[0]?.text).toContain(
      "Recorded as simulation evidence (ran, not judged: it does not pass the stage).",
    );
    expect(readState(s.root).state.stages.simulation?.local?.result).toBe("unjudged");
    expect(s.deps.model.status(s.root).stages.find((x) => x.id === "simulation")?.status).toBe(
      "in-progress",
    );
  });

  it("a named testbench or record: false records nothing, and the evidence stays", async () => {
    const s = simProject(["| sim/rc.spice | simulation | vmax | 1.7 | 1.9 | V |"]);
    await run(s, {});
    const before = readState(s.root).state.stages.simulation?.local?.id;
    writeFileSync(
      join(s.root, "sim", "rc_try.spice"),
      readFileSync(join(s.root, "sim", "rc.spice")),
    );
    const named = await run(s, { testbench: "sim/rc_try.spice", limitsFrom: "sim/rc.spice" });
    expect(named.details.stage).toBeUndefined();
    expect(named.details.status).toBe("passed");
    expect(named.content[0]?.text).not.toContain("Recorded as");
    const quiet = await run(s, { record: false });
    expect(quiet.details.stage).toBeUndefined();
    expect(readState(s.root).state.stages.simulation?.local?.id).toBe(before);
  });

  it("with nothing declared it runs nothing and says what to add", async () => {
    const s = simProject([]);
    writeFileSync(join(s.root, "docs", "spec.md"), "# Spec\n");
    const r = await run(s, {});
    expect(s.calls).toHaveLength(0);
    expect(r.details.stage).toBeUndefined();
    expect(r.details).toMatchObject({ status: "blocked" });
    expect(r.details.headline).toMatch(/^No testbench is declared for simulation\./);
    expect(readState(s.root).state.stages.simulation).toBeUndefined();
  });

  it("blocks with the doctor's advice when ngspice can run nowhere", async () => {
    const s = setup("sky-analog", { analogRunners: {} });
    const r = (await s.f.tools
      .get("tt_analog_drc")
      ?.execute("1", {}, undefined, undefined, printCtx(s.root))) as Result;
    expect(r.details.status).toBe("blocked");
    expect(r.content[0]?.text).toMatch(
      /magic cannot run: not installed locally, and TapeLoop's analog image is not built/,
    );
  });
});

describe("/doctor", () => {
  it("reports the checks and offers each fix with its commands, running only what the user accepts", async () => {
    const f = fakePi();
    const model = projectModel(f.events);
    const root = createdFixture("sky", join(tmp.path, `d${n++}`));
    const notes: string[] = [];
    const asked: string[] = [];
    let docker = false;
    const run = async (command: string, args: string[]): Promise<RunResult> => {
      const key = [command, ...args].join(" ");
      if (key.startsWith("docker info"))
        return docker
          ? { code: 0, stdout: "29\n", stderr: "" }
          : { code: 1, stdout: "", stderr: "down" };
      if (key.startsWith("docker context ls")) return { code: 0, stdout: "", stderr: "" };
      if (key.startsWith("colima --version")) return { code: 0, stdout: "colima\n", stderr: "" };
      return { code: 127, stdout: "", stderr: "" };
    };
    const { exec, calls } = fakeExec((spec) => {
      if (spec.command === "colima") docker = true;
      return { code: 0 };
    });
    await handleDoctor(
      "",
      uiCtx(
        root,
        (t, m) => {
          asked.push(`${t} | ${m}`);
          return t.startsWith("Fix Docker");
        },
        notes,
      ) as unknown as ExtensionCommandContext,
      { model, run, exec, home: join(tmp.path, "home") },
    );
    expect(notes[0]).toMatch(/^Doctor for sky \(sky130A\):/);
    expect(asked[0]).toBe(
      "Fix Docker? Start Colima's Docker VM | TapeLoop will run:\n\n$ colima start",
    );
    expect(calls.map((c) => [c.command, ...c.args].join(" "))).toEqual(["colima start"]);
    expect(notes).toContain("Docker: fixed");
    // Declined fixes are not run.
    expect(asked.length).toBeGreaterThan(1);
    expect(existsSync(join(root, ".tapeloop", "runs"))).toBe(true);
  });

  it("prints to stderr without a UI and never runs fixes", async () => {
    const f = fakePi();
    const model = projectModel(f.events);
    const root = createdFixture("sky", join(tmp.path, `d${n++}`));
    const writes: string[] = [];
    const orig = process.stderr.write.bind(process.stderr);
    process.stderr.write = ((s: string, cb?: () => void) => {
      writes.push(String(s));
      cb?.();
      return true;
    }) as typeof process.stderr.write;
    try {
      await handleDoctor("", printCtx(root) as unknown as ExtensionCommandContext, {
        model,
        home: join(tmp.path, "home"),
        run: async () => ({ code: 127, stdout: "", stderr: "" }),
      });
    } finally {
      process.stderr.write = orig;
    }
    expect(writes.join("")).toMatch(/FAIL Docker: the docker command is not installed/);
  });

  it("says in one line when CI runs other tools, from the session's live information (ADR 0004, Amendments, 2026-12-05)", async () => {
    const f = fakePi();
    const model = projectModel(f.events);
    const moved = "c3bc88b5690120c76e1dbd802544452cd36fa40c";
    const at = "2026-11-27T08:00:00.000Z";
    setLiveSources({
      heads: {},
      npm: {},
      gdsTags: { at, data: { ttihp27a: moved } },
      gdsAction: {
        [moved]: {
          at,
          data: {
            librelane: { "ihp-sg13cmos5l": "3.1.0.dev8" },
            precheckPdk: { "ihp-sg13cmos5l": "e73adb4045731ddec21634146d536380057f6a26" },
          },
        },
      },
    });
    const doctor = async (template: string) => {
      const root = createdFixture(template, join(tmp.path, `d${n++}`));
      const writes: string[] = [];
      const orig = process.stderr.write.bind(process.stderr);
      process.stderr.write = ((s: string, cb?: () => void) => {
        writes.push(String(s));
        cb?.();
        return true;
      }) as typeof process.stderr.write;
      try {
        await handleDoctor("", printCtx(root) as unknown as ExtensionCommandContext, {
          model,
          home: join(tmp.path, "home"),
          run: async () => ({ code: 127, stdout: "", stderr: "" }),
          fetchText: async (url) => {
            throw new Error(`no request expected: ${url}`);
          },
        });
      } finally {
        process.stderr.write = orig;
      }
      return writes.join("");
    };
    try {
      const text = await doctor("ihp");
      expect(text).toContain(
        "\nwarn CI tools: CI runs newer tools than TapeLoop does here: LibreLane 3.1.0.dev8 (here 3.1.0.dev4) and the ihp-sg13cmos5l PDK e73adb40 for precheck (here 89d42ee6), because tt-gds-action's ttihp27a tag moved; local and CI results can differ.\n",
      );
      expect(await doctor("gf")).not.toContain("CI runs");
      // A template waiting upstream for newer tools: its sentence, from the same live information.
      const skyHead = "9b7c4c5441c83268b3e53596b471a4e92a3e2ab5";
      setLiveSources({
        heads: { "TinyTapeout/ttsky-verilog-template": { at, data: skyHead } },
        npm: {},
        gdsTags: { at, data: { ttsky27a: moved } },
        workflowTags: { [skyHead]: { at, data: "ttsky27a" } },
        gdsAction: { [moved]: { at, data: { librelane: { sky130A: "3.0.17" }, precheckPdk: {} } } },
      });
      expect(await doctor("sky")).toContain(
        "\nwarn CI tools: The sky template upstream now targets ttsky27a, whose CI runs LibreLane 3.0.17 (TapeLoop's pin is 3.0.14); new projects keep the tested template a42e6662 until TapeLoop is updated",
      );
    } finally {
      setLiveSources(emptySources());
    }
  });

  it("checks analog and simulation pins too when called with --check-pins", async () => {
    const f = fakePi();
    const model = projectModel(f.events);
    const root = createdFixture("sky", join(tmp.path, `d${n++}`));
    const notes: string[] = [];
    const fetched: string[] = [];
    await handleDoctor(
      "--check-pins",
      uiCtx(root, () => false, notes) as unknown as ExtensionCommandContext,
      {
        model,
        home: join(tmp.path, "home"),
        run: async () => ({ code: 1, stdout: "", stderr: "offline" }),
        fetchText: async (url) => {
          fetched.push(url);
          throw new Error("offline");
        },
      },
    );
    const out = notes.join("\n");
    expect(out).toMatch(/CI's gate-level Icarus Verilog/);
    expect(fetched.filter((u) => u.endsWith("/precheck/default.nix"))).toHaveLength(2);
  });
});
