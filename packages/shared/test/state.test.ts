import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  customizeProject,
  detectProject,
  editInfoYaml,
  emptySources,
  finishStage,
  formatProjectStatus,
  loadTemplates,
  PINS_NOT_NAMED,
  type ProjectIdentity,
  type ProjectStatus,
  projectStatus,
  readState,
  recordStage,
  STATE_FILE,
  StageError,
  type StageView,
  setLiveSources,
  startStage,
  type Template,
  writeState,
} from "../src/index.ts";
import { copyFixture, createdFixture, git, isolateGit, tempDir } from "./helpers.ts";

/** Fills in info.yaml the way a user would, without TapeLoop's project.json: an imported project. */
function customizeProjectForTest(dir: string, template: Template): void {
  customizeProject(dir, template, {
    title: "Imported",
    author: "Someone",
    description: "Made elsewhere",
    tiles: template.tiles.default,
    topModule: "tt_um_imported",
    pins: { "ua[0]": "vin" },
  });
}

const templates = loadTemplates();

let tmp: ReturnType<typeof tempDir>;
beforeEach(() => {
  tmp = tempDir();
});
afterEach(() => tmp.cleanup());

const detect = (dir: string): ProjectIdentity => detectProject(dir, templates);
const status = (dir: string): ProjectStatus => projectStatus(detect(dir));

/** Stage id -> status, for compact expectations. */
function table(dir: string): Record<string, string> {
  return Object.fromEntries(status(dir).stages.map((s) => [s.id, s.status]));
}

function stage(dir: string, id: string): StageView {
  const s = status(dir).stages.find((x) => x.id === id);
  if (!s) throw new Error(`no stage ${id}`);
  return s;
}

function write(dir: string, path: string, text: string): void {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), text);
}

function append(dir: string, path: string, text: string): void {
  appendFileSync(join(dir, path), text);
}

function editInfo(dir: string, edits: Parameters<typeof editInfoYaml>[1]): void {
  const path = join(dir, "info.yaml");
  writeFileSync(path, editInfoYaml(readFileSync(path, "utf8"), edits));
}

/** Records a passed local result for each stage, in order. */
function pass(dir: string, ...stages: string[]): void {
  for (const id of stages)
    recordStage(detect(dir), id, "local", { passed: true, command: `run ${id}` });
}

/** Turns the template's example into "the user's" RTL, so the rtl stage passes. */
function writeRtl(dir: string): void {
  append(dir, "src/project.v", "\n// the user's design\n");
}

describe("starting state", () => {
  it("of a digital project TapeLoop created: info passed, everything else not started", () => {
    const dir = createdFixture("sky", tmp.path);
    expect(table(dir)).toEqual({
      info: "passed",
      spec: "not-started",
      rtl: "not-started",
      "rtl-test": "not-started",
      harden: "not-started",
      "gl-test": "not-started",
      docs: "not-started",
      precheck: "not-started",
      viewer: "not-started",
      submit: "not-started",
    });
    expect(stage(dir, "rtl").reasons).toEqual([
      "src/ is unchanged since the project was created: it holds the template's example.",
    ]);
    expect(status(dir).readiness?.ready).toBe(false);
  });

  it("of the docs stage: not started, with the placeholder text as a hint", () => {
    const dir = createdFixture("gf", tmp.path);
    const docs = stage(dir, "docs");
    expect(docs.status).toBe("not-started");
    expect(docs.hints).toEqual([
      "docs/info.md still has the template's 'How it works' text.",
      "docs/info.md still has the template's 'How to test' text.",
    ]);
  });

  it("of an analog project TapeLoop created", () => {
    const dir = createdFixture("sky-analog", tmp.path, { pins: { "ua[0]": "vin" } });
    expect(table(dir)).toEqual({
      info: "passed",
      spec: "not-started",
      schematic: "not-started",
      simulation: "not-started",
      layout: "not-started",
      drc: "not-started",
      lvs: "not-started",
      "post-layout-sim": "not-started",
      export: "not-started",
      docs: "not-started",
      precheck: "not-started",
      viewer: "not-started",
      submit: "not-started",
    });
    expect(stage(dir, "export").hints).toEqual([
      "gds/tt_um_octocat_adder.gds is missing.",
      "lef/tt_um_octocat_adder.lef is missing.",
    ]);
  });

  it("of a template TapeLoop did not create, as shipped: nothing started", () => {
    const dir = copyFixture("ihp", tmp.path);
    expect(new Set(Object.values(table(dir)))).toEqual(new Set(["not-started"]));
    expect(stage(dir, "rtl").reasons).toEqual([
      "The top module is still the template's tt_um_example.",
    ]);
  });
});

describe("check stages", () => {
  it("info is in progress while info.yaml has errors, with their lines", () => {
    const dir = copyFixture("sky", tmp.path);
    editInfo(dir, { project: { title: "Half done" } });
    const info = stage(dir, "info");
    expect(info.status).toBe("in-progress");
    // The template ships no pin named: said first, in plain words, then the other errors.
    expect(info.reasons[0]).toBe(PINS_NOT_NAMED);
    expect(info.reasons[1]).toMatch(/^info\.yaml:\d+: Project author cannot be empty$/);
    expect(info.pinsUnnamed).toEqual({ only: false });
  });

  it("rtl passes once src/ changes, and is in progress when the top module is missing", () => {
    const dir = createdFixture("sky", tmp.path);
    writeRtl(dir);
    expect(stage(dir, "rtl")).toMatchObject({ status: "passed", reasons: [] });
    const v = readFileSync(join(dir, "src/project.v"), "utf8");
    writeFileSync(
      join(dir, "src/project.v"),
      v.replace("module tt_um_octocat_adder", "module other"),
    );
    expect(stage(dir, "rtl")).toMatchObject({
      status: "in-progress",
      reasons: ["No file in source_files declares module tt_um_octocat_adder."],
    });
  });

  it("rtl ignores files hardening writes into src/", () => {
    const dir = createdFixture("sky", tmp.path);
    write(dir, "src/user_config.json", "{}");
    write(dir, "src/config_merged.json", "{}");
    expect(stage(dir, "rtl").status).toBe("not-started");
  });

  it("schematic and layout follow the files an analog project adds", () => {
    const dir = createdFixture("sky-analog", tmp.path, { pins: { "ua[0]": "vin" } });
    write(dir, "xschem/amp.sch", "v {xschem}");
    write(dir, "mag/cell.mag", "magic");
    expect(table(dir)).toMatchObject({ schematic: "passed", layout: "in-progress" });
    expect(stage(dir, "layout").reasons).toEqual([
      "No Magic cell is named after the top module (tt_um_octocat_adder.mag).",
    ]);
    write(dir, "mag/tt_um_octocat_adder.mag", "magic");
    expect(stage(dir, "layout")).toMatchObject({
      status: "passed",
      evidence: { kind: "check", what: "mag/tt_um_octocat_adder.mag" },
    });
  });

  it("cannot be recorded: TapeLoop evaluates them itself", () => {
    const dir = createdFixture("sky", tmp.path);
    expect(() => recordStage(detect(dir), "info", "local", { passed: true })).toThrow(
      /evaluates info itself/,
    );
  });

  it("spec is not started until docs/spec.md has text, and is advisory", () => {
    const dir = createdFixture("sky", tmp.path);
    expect(stage(dir, "spec")).toMatchObject({
      status: "not-started",
      advisory: true,
      reasons: ["No design specification yet; write docs/spec.md."],
    });
    write(dir, "docs/spec.md", "  \n");
    expect(stage(dir, "spec").status).toBe("not-started");
  });

  it("spec passes only when every required section has text (ADR 0008)", () => {
    const dir = createdFixture("sky", tmp.path);
    write(
      dir,
      "docs/spec.md",
      "# Adder\n\nAdds two 4-bit numbers.\n\n## Pinout\n\n| ui[0] | a0 |\n\n## Timing\n",
    );
    expect(stage(dir, "spec")).toMatchObject({
      status: "in-progress",
      evidence: { kind: "check", what: "docs/spec.md" },
      reasons: [
        'docs/spec.md has no "Interface" section.',
        'The "Timing" section of docs/spec.md is empty.',
        'docs/spec.md has no "Tile budget" section.',
        'docs/spec.md has no "Verification" section.',
      ],
    });
    write(
      dir,
      "docs/spec.md",
      [
        "# Adder",
        "## Pinout",
        "| ui[0] | a0 |",
        "## Interface",
        "### Reset",
        "rst_n low clears the sum.",
        "## Timing assumptions",
        "50 MHz.",
        "## Tile budget",
        "1x1.",
        "```",
        "## Verification plan",
        "```",
        "## Verification plan",
        "cocotb: adds 3 and 4.",
      ].join("\n"),
    );
    expect(stage(dir, "spec")).toMatchObject({
      status: "passed",
      evidence: { kind: "check", what: "docs/spec.md" },
    });
  });

  it("spec on the analog template asks for operating conditions instead of timing", () => {
    const dir = createdFixture("sky-analog", tmp.path);
    write(
      dir,
      "docs/spec.md",
      "## Pinout\nx\n## Interface\nx\n## Timing\nx\n## Tile budget\nx\n## Verification\nx\n",
    );
    expect(stage(dir, "spec").reasons).toEqual([
      'docs/spec.md has no "Operating conditions" section.',
    ]);
  });
});

describe("staleness", () => {
  let dir: string;
  beforeEach(() => {
    dir = createdFixture("sky", tmp.path);
    writeRtl(dir);
    pass(dir, "rtl-test", "harden", "gl-test", "docs");
  });

  it("starts with every recorded stage passed", () => {
    expect(table(dir)).toMatchObject({
      rtl: "passed",
      "rtl-test": "passed",
      harden: "passed",
      "gl-test": "passed",
      docs: "passed",
    });
  });

  it("editing src/ makes the tests, hardening and the docs check stale", () => {
    append(dir, "src/project.v", "// more\n");
    expect(table(dir)).toMatchObject({
      rtl: "passed",
      "rtl-test": "stale",
      harden: "stale",
      "gl-test": "stale",
      docs: "stale",
    });
    expect(stage(dir, "harden")).toMatchObject({
      was: "passed",
      reasons: ["src/project.v changed"],
    });
    expect(stage(dir, "gl-test").reasons).toEqual(["harden is stale"]);
  });

  it("adding a source file counts as a change", () => {
    write(dir, "src/alu.v", "module alu; endmodule\n");
    expect(stage(dir, "harden").reasons).toEqual(["src/alu.v added"]);
  });

  it("editing test/ makes only the simulations stale", () => {
    append(dir, "test/test.py", "# more\n");
    expect(table(dir)).toMatchObject({
      "rtl-test": "stale",
      harden: "passed",
      "gl-test": "stale",
      docs: "passed",
    });
    expect(stage(dir, "gl-test").reasons).toEqual(["test/test.py changed"]);
  });

  it("hardening reads only tiles, top_module and source_files from info.yaml", () => {
    editInfo(dir, { project: { description: "Adds three numbers" } });
    expect(table(dir)).toMatchObject({ harden: "passed", docs: "stale" });
    editInfo(dir, { project: { tiles: "1x2" } });
    expect(stage(dir, "harden")).toMatchObject({
      status: "stale",
      reasons: ["info.yaml project.tiles changed"],
    });
  });

  it("editing docs/ makes only the docs check stale", () => {
    append(dir, "docs/info.md", "\nMore.\n");
    expect(table(dir)).toMatchObject({ "rtl-test": "passed", harden: "passed", docs: "stale" });
  });

  it("editing the spec or its checklist leaves the docs check current", () => {
    // Tiny Tapeout's docs check reads info.yaml and docs/info.md, never TapeLoop's docs/spec.md.
    write(dir, "docs/spec.md", "# Spec\n\n## Build checklist\n\n- [x] 01\n");
    expect(table(dir)).toMatchObject({ docs: "passed", "rtl-test": "passed", harden: "passed" });
  });

  it("tool output never makes anything stale", () => {
    for (const path of [
      "src/user_config.json",
      "src/config_merged.json",
      "test/results.xml",
      "test/tb.fst",
      "test/sim_build/rtl/sim.vvp",
      "test/__pycache__/test.cpython-311.pyc",
      "test/gate_level_netlist.v",
      "runs/wokwi/final/pnl/tt_um_octocat_adder.pnl.v",
      "tt_submission/tt_um_octocat_adder.gds",
      "tt/tt_tool.py",
    ]) {
      write(dir, path, "output");
    }
    expect(table(dir)).toMatchObject({
      "rtl-test": "passed",
      harden: "passed",
      "gl-test": "passed",
      docs: "passed",
    });
  });

  it("a new hardening result makes the gate-level test stale", () => {
    pass(dir, "harden");
    expect(stage(dir, "gl-test")).toMatchObject({
      status: "stale",
      reasons: ["harden has a newer result"],
    });
    pass(dir, "gl-test");
    expect(stage(dir, "gl-test").status).toBe("passed");
  });

  it("a failed hardening makes the gate-level test stale, and a failure goes stale too", () => {
    recordStage(detect(dir), "harden", "local", { passed: false, summary: "Setup violations" });
    expect(stage(dir, "harden")).toMatchObject({ status: "failed", reasons: ["Setup violations"] });
    expect(stage(dir, "gl-test").status).toBe("stale");
    append(dir, "src/project.v", "// fix\n");
    expect(stage(dir, "harden")).toMatchObject({ status: "stale", was: "failed" });
  });

  it("reverting a change makes the result current again", () => {
    const original = readFileSync(join(dir, "src/project.v"), "utf8");
    append(dir, "src/project.v", "// temporary\n");
    expect(stage(dir, "harden").status).toBe("stale");
    writeFileSync(join(dir, "src/project.v"), original);
    expect(stage(dir, "harden").status).toBe("passed");
  });

  it("lists at most three changes", () => {
    for (const n of [1, 2, 3, 4, 5]) write(dir, `src/m${n}.v`, "");
    expect(stage(dir, "harden").reasons).toEqual([
      "src/m1.v added",
      "src/m2.v added",
      "src/m3.v added",
      "and 2 more",
    ]);
  });
});

describe("analog staleness", () => {
  let dir: string;
  beforeEach(() => {
    dir = createdFixture("sky-analog", tmp.path, { pins: { "ua[0]": "vin" } });
    write(dir, "xschem/amp.sch", "v1");
    write(dir, "mag/tt_um_octocat_adder.mag", "m1");
    write(dir, "gds/tt_um_octocat_adder.gds", "g1");
    write(dir, "lef/tt_um_octocat_adder.lef", "l1");
    pass(dir, "simulation", "drc", "lvs", "post-layout-sim", "export");
  });

  it("layout edits make DRC, LVS, post-layout simulation and the export stale, not simulation", () => {
    write(dir, "mag/tt_um_octocat_adder.mag", "m2");
    expect(table(dir)).toMatchObject({
      simulation: "passed",
      drc: "stale",
      lvs: "stale",
      "post-layout-sim": "stale",
      export: "stale",
    });
  });

  it("schematic edits make simulation, LVS and post-layout simulation stale, not DRC", () => {
    write(dir, "xschem/amp.sch", "v2");
    expect(table(dir)).toMatchObject({
      simulation: "stale",
      drc: "passed",
      lvs: "stale",
      "post-layout-sim": "stale",
      export: "passed",
    });
  });

  // tt_analog_drc also checks the exported GDS, CI's view, so a new export makes DRC stale (drc's
  // inputs, `gds/**`; ADR 0004, Amendments, 2026-12-05, "the exported GDS").
  it("a new export makes DRC stale, since it checks the export CI reads, not LVS or simulation", () => {
    write(dir, "gds/tt_um_octocat_adder.gds", "g2");
    expect(table(dir)).toMatchObject({
      simulation: "passed",
      drc: "stale",
      lvs: "passed",
      "post-layout-sim": "passed",
      export: "stale",
    });
  });

  it("the analog template's src/user_config.tcl output is ignored", () => {
    write(dir, "src/user_config.tcl", "set x 1");
    expect(stage(dir, "export").status).toBe("passed");
  });
});

describe("analog limits (docs/spec.md Verification)", () => {
  const TABLE = [
    "## Verification",
    "",
    "| Testbench | Stage | Measurement | Min | Max | Unit |",
    "|---|---|---|---|---|---|",
    "| sim/tb.spice | simulation | vout | 0.85 | 0.95 | V |",
    "| sim/tb_pl.spice | post-layout-sim | vout | 0.8 | 1.0 | V |",
    "",
  ].join("\n");

  it("stops advising to enable Pages once a CI read saw it on", () => {
    // O1 of the 2026-11-25 end-to-end test.
    const dir = createdFixture("sky", tmp.path);
    expect(stage(dir, "viewer").action).toMatch(/^Enable GitHub Pages/);
    mkdirSync(join(dir, ".tapeloop", "ci"), { recursive: true });
    writeFileSync(
      join(dir, ".tapeloop", "ci", "pages.json"),
      JSON.stringify({ repo: "octo/adder", enabled: true, checked: "2026-11-25T08:00:00.000Z" }),
    );
    expect(stage(dir, "viewer").action).toBe(
      "GitHub Pages is on (checked 2026-11-25); the viewer job publishes on the next run of the gds workflow, such as after /ship.",
    );
    expect(formatProjectStatus(status(dir))).not.toMatch(/Enable GitHub Pages/);
  });

  it("with nothing declared, simulation says exactly what to add and where", () => {
    const dir = createdFixture("sky-analog", tmp.path, { pins: { "ua[0]": "vin" } });
    const sim = stage(dir, "simulation");
    expect(sim.status).toBe("not-started");
    expect(sim.hints[0]).toMatch(
      /^No testbench is declared for simulation\. Add a "## Verification" section to docs\/spec\.md with the table \| Testbench \| Stage \| Measurement \| Min \| Max \| Unit \|.*The other spec sections are not needed\.$/,
    );
    expect(formatProjectStatus(status(dir))).toContain("No testbench is declared for simulation");
    expect(stage(dir, "post-layout-sim").hints[0]).toMatch(/declared for post-layout-sim/);
  });

  it("a declared testbench that does not exist is a hint; a malformed row is a spec problem too", () => {
    const dir = createdFixture("sky-analog", tmp.path, { pins: { "ua[0]": "vin" } });
    write(dir, "docs/spec.md", `${TABLE}| sim/tb.spice | simulation | vmax | lots | — | V |\n`);
    const sim = stage(dir, "simulation");
    expect(sim.hints).toEqual([
      expect.stringMatching(/^docs\/spec\.md:7: Limits row: Min "lots" is not a number/),
      "sim/tb.spice is declared in docs/spec.md:5 but does not exist.",
    ]);
    expect(stage(dir, "spec").reasons).toContainEqual(
      expect.stringMatching(/^docs\/spec\.md:7: Limits row: Min "lots"/),
    );
  });

  it("'ran, not judged' is in progress: it never passes and never fails the stage", () => {
    const dir = createdFixture("sky-analog", tmp.path, { pins: { "ua[0]": "vin" } });
    write(dir, "sim/tb.spice", "* tb\n");
    const id = detect(dir);
    const run = startStage(id, "simulation", { command: "tt_analog_sim" });
    finishStage(id, "simulation", run.id, {
      passed: false,
      unjudged: true,
      summary: "simulation ran, not judged: no limits declared for sim/tb.spice in docs/spec.md",
    });
    expect(readState(dir).state.stages.simulation?.local?.result).toBe("unjudged");
    const sim = stage(dir, "simulation");
    expect(sim.status).toBe("in-progress");
    expect(sim.reasons).toEqual([
      "simulation ran, not judged: no limits declared for sim/tb.spice in docs/spec.md",
    ]);
    expect(status(dir).readiness?.blockers.map((b) => b.stage)).toContain("simulation");
    // Stale, it says what it was.
    write(dir, "sim/tb.spice", "* tb 2\n");
    expect(stage(dir, "simulation")).toMatchObject({ status: "stale", was: "unjudged" });
    expect(formatProjectStatus(status(dir))).toContain("was ran, not judged");
  });

  it("only the Verification section's limits make simulation stale, not the rest of the spec", () => {
    const dir = createdFixture("sky-analog", tmp.path, { pins: { "ua[0]": "vin" } });
    write(dir, "sim/tb.spice", "* tb\n");
    write(dir, "docs/spec.md", `# Divider\n\n## Operating conditions\n\n1.8 V.\n\n${TABLE}`);
    pass(dir, "simulation");
    write(dir, "docs/spec.md", `# Divider\n\n## Operating conditions\n\n1.8 V, 27 C.\n\n${TABLE}`);
    expect(stage(dir, "simulation").status).toBe("passed");
    write(dir, "docs/spec.md", `# Divider\n\n${TABLE.replace("0.95", "0.96")}`);
    expect(stage(dir, "simulation")).toMatchObject({
      status: "stale",
      reasons: ["docs/spec.md Verification section changed"],
    });
  });

  it("an imported analog design with only a Verification table reaches readiness", () => {
    // Imported: no .tapeloop/project.json, so the template is inferred from the files.
    const dir = copyFixture("sky-analog", tmp.path);
    const tpl = templates.find((t) => t.id === "sky-analog");
    if (!tpl) throw new Error("no sky-analog");
    customizeProjectForTest(dir, tpl);
    expect(detect(dir).source).toBe("inferred");
    write(dir, "docs/spec.md", TABLE);
    write(dir, "sim/tb.spice", "* tb\n");
    write(dir, "sim/tb_pl.spice", "* tb\n");
    write(dir, "xschem/amp.sch", "v1");
    write(dir, "mag/tt_um_imported.mag", "m1");
    write(dir, "gds/tt_um_imported.gds", "g1");
    write(dir, "lef/tt_um_imported.lef", "l1");
    expect(stage(dir, "spec").status).toBe("in-progress");
    expect(stage(dir, "simulation").hints).toEqual([]);
    pass(dir, "simulation", "drc", "lvs", "post-layout-sim", "export", "docs");
    for (const id of ["precheck", "viewer"])
      recordStage(detect(dir), id, "ci", { passed: true, command: id });
    const st = status(dir);
    expect(st.readiness).toMatchObject({ ready: true, blockers: [] });
    expect(st.stages.find((x) => x.id === "spec")?.status).toBe("in-progress");
  });
});

describe("recording", () => {
  it("a local run is in progress until it finishes", () => {
    const dir = createdFixture("sky", tmp.path);
    const run = startStage(detect(dir), "rtl-test", {
      command: "make -B",
      log: ".tapeloop/runs/x/rtl-test.log",
    });
    expect(stage(dir, "rtl-test")).toMatchObject({ status: "in-progress" });
    expect(() => finishStage(detect(dir), "rtl-test", "other", { passed: true })).toThrow(
      StageError,
    );
    finishStage(detect(dir), "rtl-test", run.id, {
      passed: true,
      exitCode: 0,
      summary: "1 test passed",
    });
    const done = stage(dir, "rtl-test");
    expect(done.status).toBe("passed");
    expect(done.evidence).toMatchObject({
      kind: "local",
      evidence: {
        command: "make -B",
        exitCode: 0,
        summary: "1 test passed",
        log: ".tapeloop/runs/x/rtl-test.log",
      },
    });
    expect(
      done.evidence && "evidence" in done.evidence && done.evidence.evidence.pid,
    ).toBeUndefined();
  });

  it("measures a run's inputs when it starts, so edits during the run make it stale", () => {
    const dir = createdFixture("sky", tmp.path);
    const run = startStage(detect(dir), "harden", { command: "tt_tool.py --harden" });
    append(dir, "src/project.v", "// edited while hardening\n");
    finishStage(detect(dir), "harden", run.id, { passed: true });
    expect(stage(dir, "harden").status).toBe("stale");
  });

  it("a run whose process died shows as failed", () => {
    const dir = createdFixture("sky", tmp.path);
    const dead = spawnSync(process.execPath, ["-e", ""]).pid;
    const id = detect(dir);
    startStage(id, "harden", { command: "tt_tool.py --harden" });
    const { state } = readState(dir);
    const running = state.stages.harden?.local;
    if (!running) throw new Error("no local harden run");
    running.evidence.pid = dead;
    writeState(dir, state);
    expect(stage(dir, "harden")).toMatchObject({
      status: "failed",
      reasons: ["The run was interrupted: its process is gone."],
    });
  });

  it("records a CI result with the stage's workflow and job", () => {
    const dir = createdFixture("sky", tmp.path);
    recordStage(detect(dir), "precheck", "ci", {
      passed: true,
      commit: "0123456789abcdef",
      runUrl: "https://github.com/octocat/adder/actions/runs/1",
    });
    expect(stage(dir, "precheck").evidence).toMatchObject({
      kind: "ci",
      evidence: {
        workflow: ".github/workflows/gds.yaml",
        job: "precheck",
        commit: "0123456789abcdef",
      },
    });
  });

  it("refuses results a stage cannot have", () => {
    const sky = detect(createdFixture("sky", tmp.path));
    expect(() => recordStage(sky, "submit", "local", { passed: true })).toThrow(
      /never marks submit passed.*https:\/\/app\.tinytapeout\.com/,
    );
    expect(() => recordStage(sky, "submit", "ci", { passed: true })).toThrow(/never marks submit/);
    expect(() => recordStage(sky, "precheck", "local", { passed: true })).toThrow(
      /only in the template's CI/,
    );
    expect(() => recordStage(sky, "synth", "local", { passed: true })).toThrow(/no stage "synth"/);
    const analog = detect(
      createdFixture("sky-analog", join(tmp.path, "a"), { pins: { "ua[0]": "x" } }),
    );
    expect(() => recordStage(analog, "lvs", "ci", { passed: true })).toThrow(/no CI job/);
    expect(() => recordStage(detect(tmp.path), "docs", "local", { passed: true })).toThrow(
      /No TapeLoop template/,
    );
  });

  it("the docs stage passes only on a recorded docs check, never on TapeLoop's own reading", () => {
    const dir = createdFixture("sky", tmp.path);
    write(
      dir,
      "docs/info.md",
      "## How it works\n\nIt adds.\n\n## How to test\n\nSet the inputs.\n",
    );
    expect(stage(dir, "docs")).toMatchObject({ status: "not-started", hints: [] });
    recordStage(detect(dir), "docs", "ci", { passed: true });
    expect(stage(dir, "docs").status).toBe("passed");
  });

  it("treats an unreadable state.json as empty and says so", () => {
    const dir = createdFixture("sky", tmp.path);
    write(dir, STATE_FILE, "{ broken");
    const s = status(dir);
    expect(s.notes[0]).toMatch(/state\.json could not be read/);
    expect(s.stages.find((x) => x.id === "harden")?.status).toBe("not-started");
  });
});

describe("readiness and submit", () => {
  it("is ready when every stage passed, and still never marks submit passed", () => {
    const dir = createdFixture("ihp", tmp.path);
    writeRtl(dir);
    pass(dir, "rtl-test", "harden", "gl-test", "docs");
    for (const id of ["precheck", "viewer"]) recordStage(detect(dir), id, "ci", { passed: true });
    const s = status(dir);
    // No docs/spec.md: the spec stage is advisory, so it does not hold submission back.
    expect(s.stages.find((x) => x.id === "spec")?.status).toBe("not-started");
    expect(s.readiness).toMatchObject({
      ready: true,
      blockers: [],
      url: "https://app.tinytapeout.com/",
    });
    expect(s.stages.at(-1)).toMatchObject({ id: "submit", status: "not-started" });
    // The ihp template's shuttle is recorded as listed under Future Chips: readiness says so plainly.
    expect(s.readiness?.shuttle).toMatchObject({ id: "ttihp27a", open: false });
    expect(formatProjectStatus(s)).toMatch(
      /submit +ready +ready, but no shuttle is open for this template \(ttihp27a\): nothing can be submitted until one opens/,
    );
    expect(formatProjectStatus(s)).toMatch(
      /^Shuttle: the template's shuttle \(the user has not recorded a choice\); tile not recorded; ttihp27a not open yet, estimated March 2027; as recorded on 2026-11-27 \(upstream not read\)$/m,
    );
    expect(s.stages.at(-1)?.reasons[0]).toMatch(
      /^Ready, but ttihp27a not open yet, expected March 2027: a project cannot be submitted to it now\.$/,
    );
  });

  it("says a ready project can be submitted while its shuttle is open", () => {
    const dir = createdFixture("sky", tmp.path);
    writeRtl(dir);
    pass(dir, "rtl-test", "harden", "gl-test", "docs");
    for (const id of ["precheck", "viewer"]) recordStage(detect(dir), id, "ci", { passed: true });
    const s = status(dir);
    const open = s.readiness?.shuttle?.open;
    // The recorded status says open until a date; after that date it reads as closed.
    expect(formatProjectStatus(s)).toMatch(
      open
        ? /submit +ready +ready: submit at https:\/\/app\.tinytapeout\.com\/ \(TapeLoop does not submit\)/
        : /submit +ready +ready, but no shuttle is open for this template \(ttsky26d\)/,
    );
  });

  it("lists what blocks submission", () => {
    const dir = createdFixture("sky", tmp.path);
    expect(status(dir).readiness?.blockers.map((b) => b.message)).toEqual([
      "rtl (not started)",
      "rtl-test (not started)",
      "harden (not started)",
      "gl-test (not started)",
      "docs (not started)",
      "precheck (not started)",
      "viewer (not started): Enable GitHub Pages on the repository: Settings → Pages → Source: GitHub Actions.",
    ]);
  });

  it("tells the user exactly what to do for the viewer, a setup stage", () => {
    const dir = createdFixture("sky", tmp.path);
    expect(formatProjectStatus(status(dir))).toMatch(
      /^ {2}viewer +not started +Enable GitHub Pages on the repository: Settings → Pages → Source: GitHub Actions$/m,
    );
    recordStage(detect(dir), "viewer", "ci", { passed: false, summary: "Pages is not enabled" });
    expect(formatProjectStatus(status(dir))).toMatch(
      /^ {2}viewer +failed +Enable GitHub Pages on the repository: Settings → Pages → Source: GitHub Actions; Pages is not enabled$/m,
    );
  });
});

describe("state.json and git", () => {
  it("lives in .tapeloop/, ignored by git, while project.json is committed", () => {
    const restore = isolateGit(tmp.path);
    try {
      const dir = createdFixture("sky", tmp.path);
      git(dir, "init", "-q");
      pass(dir, "rtl-test");
      expect(existsSync(join(dir, STATE_FILE))).toBe(true);
      expect(git(dir, "check-ignore", ".tapeloop/state.json")).toBe(".tapeloop/state.json");
      expect(git(dir, "check-ignore", ".tapeloop/runs/x/harden.log")).toBe(
        ".tapeloop/runs/x/harden.log",
      );
      expect(
        spawnSync("git", ["check-ignore", "-q", ".tapeloop/project.json"], { cwd: dir }).status,
      ).toBe(1);
    } finally {
      restore();
    }
  });

  it("creates the .gitignore for a project TapeLoop did not create, on its first result", () => {
    const dir = copyFixture("sky", tmp.path);
    expect(existsSync(join(dir, ".tapeloop"))).toBe(false);
    recordStage(detect(dir), "rtl-test", "local", { passed: true });
    const ignore = readFileSync(join(dir, ".tapeloop/.gitignore"), "utf8");
    expect(ignore).toMatch(/^state\.json$/m);
    expect(ignore).toMatch(/^runs\/$/m);
    expect(ignore).toMatch(/^ci\/$/m);
    expect(existsSync(join(dir, ".tapeloop/project.json"))).toBe(false);
  });

  it("leaves an existing .tapeloop/.gitignore alone", () => {
    const dir = copyFixture("sky", tmp.path);
    write(dir, ".tapeloop/.gitignore", "# mine\n");
    recordStage(detect(dir), "rtl-test", "local", { passed: true });
    expect(readFileSync(join(dir, ".tapeloop/.gitignore"), "utf8")).toBe("# mine\n");
  });
});

describe("formatProjectStatus", () => {
  it("is one header, one identity line and one line per stage, each short", () => {
    const dir = createdFixture("sky-analog", tmp.path, { pins: { "ua[0]": "vin" } });
    const text = formatProjectStatus(status(dir));
    const lines = text.split("\n");
    expect(lines[0]).toBe(
      '"Adder" (tt_um_octocat_adder, 1x2 tiles), sky-analog template (analog), PDK sky130A, shuttle ttsky27a',
    );
    expect(lines[1]).toMatch(
      /^Identity: \.tapeloop\/project\.json \(created by TapeLoop from [0-9a-f]{12}\)$/,
    );
    expect(lines[2]).toMatch(
      /^Shuttle: the template's shuttle \(the user has not recorded a choice\); tile not recorded; ttsky27a not open yet, estimated May 2027; as recorded on 2026-12-05 \(upstream not read\)$/,
    );
    expect(lines[3]).toBe("Stages:");
    expect(lines).toHaveLength(4 + 13);
    // Every line is short except the shuttle's: the model quotes its dates only from there, so it
    // is never cut (ADR 0011, Amendments, 2026-11-27).
    for (const line of lines.filter((l) => !/^(Shuttle|Also open on [^:]+):/.test(l)))
      expect(line.length).toBeLessThanOrEqual(130);
    expect(lines[4]).toBe("  info             passed       TapeLoop's info.yaml check");
    expect(lines[5]).toBe(
      "  spec             not started  advisory; No design specification yet; write docs/spec.md",
    );
  });

  it("explains staleness on the stage's line", () => {
    const dir = createdFixture("sky", tmp.path);
    writeRtl(dir);
    pass(dir, "harden");
    append(dir, "src/project.v", "//\n");
    expect(formatProjectStatus(status(dir))).toMatch(
      /^ {2}harden +stale +was passed; src\/project\.v changed$/m,
    );
  });

  it("says plainly when the directory is not a project", () => {
    expect(formatProjectStatus(status(tmp.path))).toMatch(/^Not a Tiny Tapeout project: /);
  });

  it("says in one line when CI runs other tools because the template's shuttle tag moved (ADR 0004, Amendments, 2026-12-05)", () => {
    const ihp = loadTemplates().find((t) => t.id === "ihp") as Template;
    const moved = "c3bc88b5690120c76e1dbd802544452cd36fa40c";
    const at = "2026-11-27T08:00:00.000Z";
    const line =
      "CI runs newer tools than TapeLoop does here: LibreLane 3.1.0.dev8 (here 3.1.0.dev4) and the ihp-sg13cmos5l PDK e73adb40 for precheck (here 89d42ee6), because tt-gds-action's ttihp27a tag moved; local and CI results can differ.";
    const dirIhp = createdFixture("ihp", tmp.path);
    const dirSky = createdFixture("sky", tmp.path);
    expect(formatProjectStatus(status(dirIhp))).not.toContain("CI runs");
    setLiveSources({
      heads: {},
      npm: {},
      gdsTags: { at, data: { ttihp27a: moved, ttsky26d: ihp.pin.shuttleCommit } },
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
    try {
      const lines = formatProjectStatus(status(dirIhp)).split("\n");
      expect(lines.filter((l) => l.startsWith("CI runs"))).toEqual([line]);
      expect(formatProjectStatus(status(dirSky))).not.toContain("CI runs");
    } finally {
      setLiveSources(emptySources());
    }
  });
});

describe("evidence per source", () => {
  /** A created sky project and a way to record a result as of the current files. */
  function proj() {
    const dir = createdFixture("sky", tmp.path);
    const rec = (stageId: string, source: "local" | "ci", passed: boolean, summary?: string) =>
      recordStage(detect(dir), stageId, source, { passed, ...(summary ? { summary } : {}) });
    return { dir, rec };
  }

  // D4 of the 2026-11-25 end-to-end test (ADR 0003, Amendments): a run that never exercised the
  // design is void. It puts the source's previous result back and is never evidence.
  it("a void run restores the previous local result, or none, and the next result clears it", () => {
    const { dir, rec } = proj();
    // No earlier local result: the slot is left empty, the CI failure still counts on its own.
    rec("harden", "ci", false, "gds failed in CI");
    const first = startStage(detect(dir), "harden", { command: "tt_harden" });
    expect(
      finishStage(detect(dir), "harden", first.id, {
        passed: false,
        void: "cancelled",
        summary: "cancelled",
      }),
    ).toBeUndefined();
    expect(readState(dir).state.stages.harden?.local).toBeUndefined();
    expect(stage(dir, "harden")).toMatchObject({
      status: "failed",
      voided: { reason: "cancelled" },
    });
    expect(stage(dir, "harden").disagreement).toBeUndefined();
    // With an earlier local pass: it comes back exactly as it was, and the note is read back.
    rec("harden", "local", true, "harden passed: earlier");
    const kept = readState(dir).state.stages.harden?.local;
    const run = startStage(detect(dir), "harden", { command: "tt_harden" });
    expect(run.previous?.id).toBe(kept?.id);
    finishStage(detect(dir), "harden", run.id, {
      passed: false,
      void: "runtime-lost",
      summary: "tt_harden stopped because the container runtime went away",
    });
    expect(readState(dir).state.stages.harden?.local).toEqual(kept);
    expect(readState(dir).state.stages.harden?.void).toMatchObject({ reason: "runtime-lost" });
    // A real result is newer than the void run, which then says nothing.
    const again = startStage(detect(dir), "harden", { command: "tt_harden" });
    finishStage(detect(dir), "harden", again.id, { passed: true, summary: "harden passed" });
    expect(readState(dir).state.stages.harden?.void).toBeUndefined();
    expect(readState(dir).state.stages.harden?.local?.previous).toBeUndefined();
    expect(stage(dir, "harden").voided).toBeUndefined();
  });

  it("keeps a local and a CI result side by side", () => {
    const { dir, rec } = proj();
    rec("harden", "local", true);
    rec("harden", "ci", true);
    const s = readState(dir).state.stages.harden;
    expect(s?.local?.source).toBe("local");
    expect(s?.ci?.source).toBe("ci");
    expect(stage(dir, "harden")).toMatchObject({ status: "passed" });
    expect(Object.keys(stage(dir, "harden").sources)).toEqual(["local", "ci"]);
  });

  it("fails a stage when either current result failed, and shows a disagreement", () => {
    const { dir, rec } = proj();
    rec("harden", "local", true);
    rec("harden", "ci", false, "gds failed in CI");
    const h = stage(dir, "harden");
    expect(h.status).toBe("failed");
    expect(h.disagreement).toEqual({
      passed: "local",
      failed: "ci",
      message: "the local run passed but CI failed on the same inputs",
    });
    expect(h.reasons).toEqual([
      "the local run passed but CI failed on the same inputs",
      "gds failed in CI",
    ]);
    expect(h.evidence).toMatchObject({ kind: "ci", result: "failed" });
    // The other way round reads the same: a pass never hides a failure.
    rec("harden", "local", false, "local harden failed");
    rec("harden", "ci", true);
    expect(stage(dir, "harden").disagreement?.failed).toBe("local");
    expect(stage(dir, "harden").status).toBe("failed");
  });

  it("counts only results on the current inputs", () => {
    const { dir, rec } = proj();
    rec("harden", "ci", false, "old CI failure");
    append(dir, "src/project.v", "// edit\n");
    rec("harden", "local", true);
    const h = stage(dir, "harden");
    expect(h.status).toBe("passed");
    expect(h.disagreement).toBeUndefined();
    expect(h.sources.ci?.status).toBe("stale");
    expect(formatProjectStatus(status(dir))).toMatch(/harden +passed +local: .*; CI .*\[stale\]/);
  });

  it("is stale only when every result is, and says what the newest was", () => {
    const { dir, rec } = proj();
    rec("harden", "local", true);
    rec("harden", "ci", false, "CI failed");
    append(dir, "src/project.v", "// edit\n");
    const h = stage(dir, "harden");
    expect(h.status).toBe("stale");
    expect(h.was).toBe("failed");
    expect(h.reasons).toEqual(["src/project.v changed"]);
  });

  it("measures `after` against the dependant's own source", () => {
    const { dir, rec } = proj();
    rec("harden", "local", true);
    rec("gl-test", "local", true);
    expect(stage(dir, "gl-test").status).toBe("passed");
    // A CI harden does not invalidate the local gate-level test, which used the local netlist.
    rec("harden", "ci", true);
    expect(stage(dir, "gl-test").status).toBe("passed");
    // A new local harden does.
    rec("harden", "local", true);
    expect(stage(dir, "gl-test")).toMatchObject({
      status: "stale",
      reasons: ["harden has a newer result"],
    });
  });

  it("reads a version 1 state.json, one result per stage, into its source slot", () => {
    const { dir, rec } = proj();
    rec("harden", "ci", true);
    const v2 = readState(dir).state;
    const v1 = { schemaVersion: 1, stages: { harden: v2.stages.harden?.ci } };
    write(dir, STATE_FILE, JSON.stringify(v1));
    expect(readState(dir).state.stages.harden?.ci?.id).toBe(v2.stages.harden?.ci?.id);
    expect(stage(dir, "harden").status).toBe("passed");
    rec("harden", "local", true);
    expect(JSON.parse(readFileSync(join(dir, STATE_FILE), "utf8")).schemaVersion).toBe(2);
  });
});
