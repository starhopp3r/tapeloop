// Projects on disk in each state the UI must show, for the snapshot tests and the PTY captures.
// Every result goes through the real project model (recordStage, startStage) and run records, so
// the components read what a real session would. Figures are invented, plausible numbers; they are
// not the mock's data.
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  createRunDir,
  detectProject,
  type HardenSummary,
  loadTemplates,
  type ProjectIdentity,
  type RecoveryAction,
  recordStage,
  saveViewerFindings,
  startStage,
  type TestSummary,
  viewerAdvice,
  writeRunRecord,
} from "@tapeloop/shared";
import { createdFixture } from "../../shared/test/helpers.ts";

export const UI_STATES = [
  "outside",
  "fresh",
  "pins-later",
  "progress",
  "failed",
  "stale",
  "disagreement",
  "viewer-failure",
  "ready",
] as const;
export type UiState = (typeof UI_STATES)[number];

export const TEMPLATE_IDS = ["ihp", "sky", "sky-analog", "gf"] as const;

const T0 = Date.parse("2026-11-24T09:00:00Z");
const COMMIT = "4f2a9c1e0b7d3a6f8e5c2b1a0d9e8f7a6b5c4d3e";
const REPO = "octocat/tt-demo";

let clock = T0;
let ids = 0;
const tick = () => {
  clock += 60_000;
  return new Date(clock);
};
const newId = () => `rec-${String(++ids).padStart(4, "0")}`;

function identity(dir: string): ProjectIdentity {
  return detectProject(dir, loadTemplates());
}

/** A run directory with run.json and a step log, as runChipTool writes them. */
function run(
  dir: string,
  tool: string,
  stage: string,
  outcome: "passed" | "failed",
  headline: string,
  summary: unknown,
) {
  const r = createRunDir(dir, tool, tick());
  const log = `${r.rel}/01-${tool}.log`;
  writeFileSync(join(dir, log), `${headline}\nTapeLoop: exit ${outcome === "passed" ? 0 : 1}\n`);
  writeRunRecord(r, {
    tool: `tt_${tool.replace(/-/g, "_")}`,
    stage,
    outcome,
    headline,
    command: `tt_${tool.replace(/-/g, "_")}`,
    steps: [{ label: tool, command: tool, exitCode: outcome === "passed" ? 0 : 1, log }],
    summary,
  });
  return { rel: r.rel, log };
}

function local(
  dir: string,
  stage: string,
  tool: string,
  passed: boolean,
  headline: string,
  summary: unknown,
) {
  const r = run(dir, tool, stage, passed ? "passed" : "failed", headline, summary);
  recordStage(
    identity(dir),
    stage,
    "local",
    {
      passed,
      command: `tt_${tool.replace(/-/g, "_")}`,
      log: r.log,
      summary: headline,
      exitCode: passed ? 0 : 1,
    },
    { now: tick, newId },
  );
}

const JOB_IDS: Record<string, number> = {
  test: 101,
  gds: 102,
  gl_test: 103,
  docs: 104,
  precheck: 105,
  viewer: 106,
};

function ci(dir: string, stage: string, passed: boolean, summary?: string) {
  const id = identity(dir);
  const job = id.template?.stages.find((s) => s.id === stage)?.ci?.job ?? "gds";
  recordStage(
    id,
    stage,
    "ci",
    {
      passed,
      commit: COMMIT,
      runId: 9000 + (JOB_IDS[job] ?? 0),
      attempt: 1,
      jobId: JOB_IDS[job] ?? 199,
      runUrl: `https://github.com/${REPO}/actions/runs/${9000 + (JOB_IDS[job] ?? 0)}/job/${JOB_IDS[job] ?? 199}`,
      summary: summary ?? `${job} ${passed ? "passed" : "failed"} in CI`,
    },
    { now: tick, newId },
  );
}

export function hardenSummary(passed: boolean, util: number): HardenSummary {
  return {
    stage: "harden",
    passed,
    ...(passed ? {} : { failedAt: "OpenROAD.GlobalPlacement" }),
    utilisationPct: util,
    ...(passed
      ? {
          cells: 1342,
          instances: 6120,
          setupWorstSlackNs: 3.214,
          holdWorstSlackNs: 0.287,
          setupViolations: 0,
          holdViolations: 0,
          lvsErrors: 0,
          antennaViolations: 0,
          gds: "runs/wokwi/final/gds/tt_um_octocat_adder.gds",
          gateLevelNetlist: "runs/wokwi/final/pnl/tt_um_octocat_adder.pnl.v",
        }
      : {}),
    drc: passed ? { magic: 0, klayout: 0, route: 0 } : {},
    warnings: [],
    errors: passed
      ? []
      : [{ message: "Utilisation is above 100%: the design does not fit the tile." }],
    reports: "",
  };
}

function testSummary(stage: "rtl-test" | "gl-test"): TestSummary {
  return {
    stage,
    passed: true,
    tests: 4,
    failures: 0,
    errors: 0,
    skipped: 0,
    failed: [],
    simulator: { mode: "local" },
    problems: [],
  };
}

function digitalUpTo(dir: string, last: "rtl-test" | "harden" | "precheck") {
  local(dir, "rtl-test", "test", true, "4 tests passed", testSummary("rtl-test"));
  if (last === "rtl-test") return;
  local(
    dir,
    "harden",
    "harden",
    true,
    "harden passed: 47.3% utilisation",
    hardenSummary(true, 47.3),
  );
  if (last === "harden") return;
  local(dir, "gl-test", "gl-test", true, "4 tests passed", testSummary("gl-test"));
  local(dir, "docs", "docs-check", true, "docs check passed", {
    stage: "docs",
    passed: true,
    errors: [],
  });
  for (const s of ["rtl-test", "harden", "gl-test", "docs"]) ci(dir, s, true);
  ci(dir, "precheck", true);
}

function analogFiles(dir: string, top: string) {
  mkdirSync(join(dir, "xschem"), { recursive: true });
  mkdirSync(join(dir, "sim"), { recursive: true });
  mkdirSync(join(dir, "mag"), { recursive: true });
  writeFileSync(join(dir, "xschem", "bandgap.sch"), "v {xschem version=3.4.5 file_version=1.2}\n");
  writeFileSync(join(dir, "sim", "tb_bandgap.spice"), "* testbench\n.end\n");
  writeFileSync(join(dir, "mag", `${top}.mag`), "magic\ntech sky130A\n<< end >>\n");
}

function analogUpTo(dir: string, last: "simulation" | "drc" | "precheck") {
  local(dir, "simulation", "analog-sim", true, "simulation passed", {
    stage: "simulation",
    passed: true,
    netlist: "sim/tb_bandgap.spice",
    errors: [],
    warnings: [],
    measurements: { vref: "1.204" },
  });
  if (last === "simulation") return;
  local(dir, "drc", "analog-drc", true, "0 DRC errors", {
    stage: "drc",
    passed: true,
    count: 0,
    rules: [],
    problems: [],
  });
  if (last === "drc") return;
  local(dir, "lvs", "analog-lvs", true, "netlists match", {
    stage: "lvs",
    passed: true,
    result: "Circuits match uniquely.",
    problems: [],
  });
  local(dir, "post-layout-sim", "analog-sim", true, "post-layout simulation passed", {
    stage: "post-layout-sim",
    passed: true,
    netlist: "sim/tb_bandgap.spice",
    errors: [],
    warnings: [],
    measurements: { vref: "1.198" },
  });
  const top = "tt_um_octocat_bandgap";
  mkdirSync(join(dir, "gds"), { recursive: true });
  mkdirSync(join(dir, "lef"), { recursive: true });
  writeFileSync(join(dir, "gds", `${top}.gds`), "GDS stand-in\n");
  writeFileSync(join(dir, "lef", `${top}.lef`), "VERSION 5.7 ;\nEND LIBRARY\n");
  local(dir, "export", "analog-check", true, "analog check passed", {
    stage: "export",
    passed: true,
    errors: [],
    warnings: [],
    checklist: [],
    checked: [],
  });
  local(dir, "docs", "docs-check", true, "docs check passed", {
    stage: "docs",
    passed: true,
    errors: [],
  });
  for (const s of ["drc", "export", "docs"]) ci(dir, s, true);
  ci(dir, "precheck", true);
}

function viewerFailure(dir: string) {
  ci(
    dir,
    "viewer",
    false,
    'viewer failed in CI: No artifacts named "github-pages" were found for this workflow run',
  );
  const t = identity(dir).template;
  const ref = t?.pin.shuttle ?? "ttsky26d";
  const rerun = {
    ref,
    supported: false,
    why: `tt-gds-action@${ref} uploads every attempt's Pages artifact under one name, so a re-run would find the first attempt's artifact.`,
  };
  const diagnosis = {
    cause: "missing-artifact" as const,
    line: 212,
    text: 'No artifacts named "github-pages" were found for this workflow run',
  };
  const advice = viewerAdvice(diagnosis, { failedRecoveries: 0, rerun });
  saveViewerFindings(dir, REPO, [
    {
      repo: REPO,
      commit: COMMIT,
      runId: 9000 + (JOB_IDS.viewer as number),
      attempt: 1,
      jobId: JOB_IDS.viewer as number,
      cause: diagnosis.cause,
      line: diagnosis.line,
      text: diagnosis.text,
      notYourDesign: advice.notYourDesign,
      explanation: advice.explanation,
      offers: advice.offers as RecoveryAction[],
      rerun: { supported: rerun.supported, why: rerun.why },
      failedRecoveries: 0,
      savedAt: new Date(T0).toISOString(),
    },
  ]);
}

/**
 * Builds a project in a state. Returns its directory (an empty one for "outside"). Results are
 * timed from `t0`: a fixed time for snapshots, or a few minutes ago for live captures.
 */
export function buildState(
  templateId: string,
  state: UiState,
  into: string,
  t0: number = T0,
): string {
  clock = t0;
  ids = 0;
  const base = join(into, `${templateId}-${state}`);
  mkdirSync(base, { recursive: true });
  if (state === "outside") return base;
  const analog = templateId === "sky-analog";
  const top = analog ? "tt_um_octocat_bandgap" : "tt_um_octocat_adder";
  const dir = createdFixture(templateId, base, {
    ...(analog
      ? { title: "Bandgap reference", topModule: top, description: "A 1.2 V bandgap reference" }
      : {}),
    // Created with the pins planned later (ADR 0002, Amendments, 2026-11-27): none named.
    ...(state === "pins-later" ? { pins: {} } : {}),
  });
  if (state === "fresh" || state === "pins-later") return dir;
  // A spec with every section the spec stage asks for (stages[].sections in the registry).
  const sections = loadTemplates()
    .find((t) => t.id === templateId)
    ?.stages.find((s) => s.id === "spec")?.sections ?? ["Specification"];
  writeFileSync(
    join(dir, "docs", "spec.md"),
    `# Specification\n\n${sections.map((s) => `## ${s}\n\nWhat the design does here.\n`).join("\n")}`,
  );
  if (analog) analogFiles(dir, top);
  // The rtl check passes once src/ differs from the template's example.
  else appendFileSync(join(dir, "src", "project.v"), "\n// adder: registered output\n");
  switch (state) {
    case "progress":
      if (analog) {
        analogUpTo(dir, "simulation");
        startStage(
          identity(dir),
          "drc",
          { command: "tt_analog_drc", log: ".tapeloop/runs/20261124T091500Z-analog-drc" },
          { now: tick, newId },
        );
      } else {
        // An unwritten spec shows the advisory stage not started while the flow goes on past it.
        writeFileSync(join(dir, "docs", "spec.md"), "");
        digitalUpTo(dir, "rtl-test");
        startStage(
          identity(dir),
          "harden",
          { command: "tt_harden", log: ".tapeloop/runs/20261124T091500Z-harden" },
          { now: tick, newId },
        );
      }
      break;
    case "failed":
      if (analog) {
        analogUpTo(dir, "simulation");
        local(dir, "drc", "analog-drc", false, "3 DRC errors", {
          stage: "drc",
          passed: false,
          count: 3,
          rules: [{ message: "Metal2 spacing < 0.14um (met2.2)", count: 3 }],
          problems: [],
        });
      } else {
        digitalUpTo(dir, "rtl-test");
        local(
          dir,
          "harden",
          "harden",
          false,
          "harden failed in OpenROAD.GlobalPlacement",
          hardenSummary(false, 104.6),
        );
      }
      break;
    case "stale":
      if (analog) {
        analogUpTo(dir, "drc");
        appendFileSync(join(dir, "mag", `${top}.mag`), "<< metal2 >>\nrect 0 0 10 10\n");
      } else {
        digitalUpTo(dir, "harden");
        appendFileSync(join(dir, "src", "project.v"), "\n// widened the adder\n");
      }
      break;
    case "disagreement":
      if (analog) {
        analogUpTo(dir, "drc");
        ci(dir, "drc", false, "precheck failed in CI: Magic DRC (3 errors)");
      } else {
        digitalUpTo(dir, "harden");
        ci(dir, "harden", false, "gds failed in CI: the GDS action ran out of routing resources");
      }
      break;
    case "viewer-failure":
      if (analog) analogUpTo(dir, "precheck");
      else digitalUpTo(dir, "precheck");
      viewerFailure(dir);
      break;
    case "ready":
      if (analog) analogUpTo(dir, "precheck");
      else digitalUpTo(dir, "precheck");
      ci(dir, "viewer", true);
      break;
  }
  return dir;
}
