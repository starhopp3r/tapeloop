/**
 * The digital templates' local tools, built on the commands in
 * https://tinytapeout.com/guides/local-hardening/ (tt-support-tools' `tt_tool.py`, LibreLane, the
 * template's cocotb test/Makefile), plus Tiny Tapeout's docs check (tt-gds-action `docs`).
 *
 * Each tool runs its steps with full logs in the run directory, copies the reports it cites there,
 * and returns a short structured summary. The raw logs never go to the model.
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { delimiter, join, sep } from "node:path";
import { parseDocument } from "yaml";
import { defaultRunner, type Runner } from "../project/run.js";
import {
  type CitedMessage,
  cite,
  displayCommand,
  type StepRecord,
  step,
  stepFailure,
  type ToolContext,
  type ToolResult,
} from "./flow.js";
import {
  consoleErrors,
  consoleStep,
  type HardenMetrics,
  lines,
  parseFlowMessages,
  parseMetrics,
  parseStaClockWarnings,
  parseSynthesisWarnings,
  parseUtilisation,
  parseVerilatorLint,
  stepDir,
} from "./parsers/librelane.js";
import { parseDocsCheck, parseJunit, type TestCase } from "./parsers/results.js";
import { keepReports, listRunDirs, projectPath } from "./runs.js";
import { containerPath, containerRun, containerTestVenv } from "./sim.js";
import { testVenvFor, venvBin } from "./toolenv.js";

const RUN = "runs/wokwi";

function ttTool(ctx: ToolContext, ...flags: string[]): string[] {
  return [ctx.env.python, join(ctx.root, "tt", "tt_tool.py"), "--pdk", ctx.env.pdk, ...flags];
}

function result<S>(
  ctx: ToolContext,
  tool: string,
  steps: StepRecord[],
  main: StepRecord | undefined,
  passed: boolean,
  cancelled: boolean,
  headline: string,
  summary: S,
): ToolResult<S> {
  return {
    tool,
    passed,
    cancelled,
    headline,
    command: main?.command ?? steps.map((s) => s.command).join(" && "),
    log: main?.log ?? steps.at(-1)?.log ?? ctx.run.rel,
    exitCode: main?.exitCode ?? steps.at(-1)?.exitCode ?? 0,
    steps,
    summary,
  };
}

/** The report files a harden summary cites, relative to runs/wokwi, found in this run. */
export function hardenReportFiles(runDir: string): string[] {
  if (!existsSync(runDir)) return [];
  const dirs = readdirSync(runDir);
  const files = [
    "final/metrics.json",
    "final/metrics.csv",
    "warning.log",
    "error.log",
    "flow.log",
    "pdk.json",
  ];
  const add = (suffix: string, ...paths: string[]) => {
    const d = stepDir(dirs, suffix);
    if (d) for (const p of paths) files.push(`${d}/${p}`);
  };
  add("verilator-lint", "verilator-lint.log");
  add("yosys-synthesis", "yosys-synthesis.log", "reports/stat.rpt");
  add("openroad-globalplacement", "openroad-globalplacement.log");
  add("magic-drc", "reports/drc.magic.rpt");
  add("netgen-lvs", "reports/lvs.netgen.rpt");
  const sta = stepDir(dirs, "openroad-stapostpnr");
  if (sta) {
    files.push(`${sta}/summary.rpt`);
    for (const corner of readdirSync(join(runDir, sta))) {
      if (existsSync(join(runDir, sta, corner, "checks.rpt")))
        files.push(`${sta}/${corner}/checks.rpt`);
    }
  }
  return files.filter((f) => existsSync(join(runDir, f)));
}

/** Where a LibreLane step first printed a message of warning.log, with the lines that follow it. */
export interface FlowSource {
  /** The step log, relative to the run directory (`32-openroad-repairdesignpostgpl/…log`). */
  file: string;
  line: number;
  /** The indented lines right after it, trimmed: often the names the message counts. */
  details: string[];
}

const MAX_DETAILS = 20;

/** Whether a step log line is the step's own print of a warning.log message. */
function printsMessage(line: string, message: string): boolean {
  const coded = /^\[([A-Z]+-\d+)\]\s*(.*)$/.exec(message);
  if (coded) return line.includes(`${coded[1]}]`) && line.includes(coded[2] as string);
  return line.includes(message);
}

/**
 * Finds, for each warning.log message, the step log that first printed it. warning.log collects
 * the messages without the lines a tool prints after them, so "[RSZ-0020] found 2 floating nets."
 * names no nets there; the resizer's own log lists them on the next lines. Each step log is read
 * once, in step order.
 */
export function flowWarningSources(
  runDir: string,
  messages: readonly string[],
): Map<string, FlowSource> {
  const found = new Map<string, FlowSource>();
  if (!existsSync(runDir) || messages.length === 0) return found;
  const steps = readdirSync(runDir)
    .filter((d) => /^\d+-/.test(d))
    .sort((a, b) => Number.parseInt(a, 10) - Number.parseInt(b, 10));
  for (const d of steps) {
    if (found.size === messages.length) break;
    let logs: string[];
    try {
      logs = readdirSync(join(runDir, d))
        .filter((f) => f.endsWith(".log"))
        .sort();
    } catch {
      continue;
    }
    for (const f of logs) {
      const text = readFileSync(join(runDir, d, f), "utf8");
      if (
        !messages.some((m) => !found.has(m) && text.includes(m.replace(/^\[[A-Z]+-\d+\]\s*/, "")))
      )
        continue;
      const ls = lines(text);
      for (const m of messages) {
        if (found.has(m)) continue;
        const i = ls.findIndex((l) => printsMessage(l, m));
        if (i < 0) continue;
        const details: string[] = [];
        for (let j = i + 1; j < ls.length && details.length < MAX_DETAILS; j++) {
          const next = ls[j] as string;
          if (!/^\s+\S/.test(next)) break;
          details.push(next.trim());
        }
        found.set(m, { file: `${d}/${f}`, line: i + 1, details });
      }
    }
  }
  return found;
}

export interface HardenSummary {
  stage: "harden";
  passed: boolean;
  /** The LibreLane step that was running when the harden stopped, when it failed. */
  failedAt?: string;
  utilisationPct?: number;
  utilisationAt?: { path: string; line: number };
  cells?: number;
  instances?: number;
  setupWorstSlackNs?: number;
  holdWorstSlackNs?: number;
  setupViolations?: number;
  holdViolations?: number;
  drc: { magic?: number; klayout?: number; route?: number };
  lvsErrors?: number;
  antennaViolations?: number;
  warnings: CitedMessage[];
  errors: CitedMessage[];
  gds?: string;
  gateLevelNetlist?: string;
  reports: string;
}

function metricsOf(root: string, rel: string | undefined): HardenMetrics {
  if (!rel) return {};
  try {
    return parseMetrics(readFileSync(join(root, rel), "utf8"));
  } catch {
    return {};
  }
}

/** Finds where each line of `wanted` appears in the given files, for citing --print-warnings. */
function locate(
  root: string,
  files: readonly string[],
  wanted: string,
): { path: string; line: number } | undefined {
  for (const f of files) {
    const all = lines(readFileSync(join(root, f), "utf8"));
    const i = all.findIndex((l) => l.trim() === wanted);
    if (i !== -1) return { path: f, line: i + 1 };
  }
  return undefined;
}

/** The gate-level netlist path for the project's top module, from the registry. */
export function gateLevelNetlistPath(
  ctx: Pick<ToolContext, "template">,
  top: string,
): string | undefined {
  return ctx.template.gateLevelNetlist?.replace("{top_module}", top);
}

export function topModule(root: string): string | undefined {
  try {
    const data = parseDocument(readFileSync(join(root, "info.yaml"), "utf8"), {
      version: "1.1",
    }).toJS() as {
      project?: { top_module?: unknown };
    };
    return typeof data.project?.top_module === "string" ? data.project.top_module : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Builds the harden summary from the run's reports. Exported for the fixture tests: a real harden's
 * reports in, the summary out.
 */
export function summariseHarden(
  root: string,
  kept: Map<string, string>,
  opts: {
    passed: boolean;
    failedAt?: string;
    printWarnings?: string;
    console?: { path: string; text: string };
    gds?: string;
    netlist?: string;
    reports: string;
    /** Step logs that printed the warning.log messages (flowWarningSources), already kept. */
    flowSources?: Map<string, FlowSource>;
  },
): HardenSummary {
  const k = (suffix: string) => [...kept.entries()].find(([src]) => src.endsWith(suffix))?.[1];
  const m = metricsOf(root, k("final/metrics.json"));
  const gpl = k("openroad-globalplacement.log");
  const util = gpl ? parseUtilisation(readFileSync(join(root, gpl), "utf8")) : undefined;

  const warnings: CitedMessage[] = [];
  // 1. tt_tool.py --print-warnings: synthesis warnings and post-PnR clock warnings, as CI reports
  //    them in the GDS action's summary. Each is cited where it appears in the kept reports.
  const synth = k("yosys-synthesis.log");
  const checks = [...kept.entries()]
    .filter(([src]) => src.endsWith("checks.rpt"))
    .map(([, rel]) => rel);
  if (opts.printWarnings !== undefined) {
    for (const line of lines(opts.printWarnings)) {
      const w = /^\* (.+)$/.exec(line)?.[1];
      if (!w) continue;
      const at = locate(root, [...(synth ? [synth] : []), ...checks], w);
      warnings.push({ message: w, ...(at ? { at } : {}) });
    }
  } else {
    if (synth) {
      for (const f of parseSynthesisWarnings(readFileSync(join(root, synth), "utf8"))) {
        warnings.push({ message: f.message, at: cite(synth, f.line) });
      }
    }
    for (const c of checks) {
      for (const f of parseStaClockWarnings(readFileSync(join(root, c), "utf8"))) {
        warnings.push({ message: f.message, at: cite(c, f.line) });
      }
    }
  }
  // 2. Verilator lint warnings.
  const lint = k("verilator-lint.log");
  if (lint) {
    for (const l of parseVerilatorLint(readFileSync(join(root, lint), "utf8"))) {
      warnings.push({
        message: `${l.severity === "error" ? "Lint error" : "Lint warning"}${l.code ? ` ${l.code}` : ""}: ${l.file ? `${l.file}:${l.fileLine}: ` : ""}${l.message}`,
        at: cite(lint, l.line),
      });
    }
  }
  // 3. LibreLane's flow warnings, grouped by tool code.
  const wlog = k("warning.log");
  if (wlog) {
    for (const f of parseFlowMessages(readFileSync(join(root, wlog), "utf8"))) {
      // Cite the step log that printed it, with the lines after it, when the harden kept that log;
      // otherwise warning.log.
      const src = opts.flowSources?.get(f.message);
      const stepLog = src ? k(src.file) : undefined;
      warnings.push({
        message: f.message,
        ...(f.count > 1 ? { count: f.count } : {}),
        at: src && stepLog ? cite(stepLog, src.line) : cite(wlog, f.line),
        ...(src && stepLog && src.details.length > 0 ? { details: src.details } : {}),
      });
    }
  }

  const errors: CitedMessage[] = [];
  const elog = k("error.log");
  if (elog) {
    for (const f of parseFlowMessages(readFileSync(join(root, elog), "utf8"))) {
      errors.push({
        message: f.message,
        ...(f.count > 1 ? { count: f.count } : {}),
        at: cite(elog, f.line),
      });
    }
  }
  if (!opts.passed && opts.console) {
    for (const f of consoleErrors(opts.console.text)) {
      if (!errors.some((e) => e.message === f.message))
        errors.push({ message: f.message, at: cite(opts.console.path, f.line) });
    }
  }

  return {
    stage: "harden",
    passed: opts.passed,
    ...(opts.failedAt ? { failedAt: opts.failedAt } : {}),
    ...(util ? { utilisationPct: util.pct, utilisationAt: cite(gpl as string, util.line) } : {}),
    ...(m.cells !== undefined ? { cells: m.cells } : {}),
    ...(m.instances !== undefined ? { instances: m.instances } : {}),
    ...(m.setupWorstSlack !== undefined ? { setupWorstSlackNs: round(m.setupWorstSlack) } : {}),
    ...(m.holdWorstSlack !== undefined ? { holdWorstSlackNs: round(m.holdWorstSlack) } : {}),
    ...(m.setupViolations !== undefined ? { setupViolations: m.setupViolations } : {}),
    ...(m.holdViolations !== undefined ? { holdViolations: m.holdViolations } : {}),
    drc: {
      ...(m.magicDrcErrors !== undefined ? { magic: m.magicDrcErrors } : {}),
      ...(m.klayoutDrcErrors !== undefined ? { klayout: m.klayoutDrcErrors } : {}),
      ...(m.routeDrcErrors !== undefined ? { route: m.routeDrcErrors } : {}),
    },
    ...(m.lvsErrors !== undefined ? { lvsErrors: m.lvsErrors } : {}),
    ...(m.antennaViolatingNets !== undefined ? { antennaViolations: m.antennaViolatingNets } : {}),
    warnings: warnings.slice(0, 10),
    errors: errors.slice(0, 10),
    ...(opts.gds ? { gds: opts.gds } : {}),
    ...(opts.netlist ? { gateLevelNetlist: opts.netlist } : {}),
    reports: opts.reports,
  };
}

function round(n: number): number {
  return Math.round(n * 1000) / 1000;
}

export function hardenHeadline(s: HardenSummary): string {
  if (!s.passed)
    return `harden failed${s.failedAt ? ` in ${s.failedAt}` : ""}${s.errors[0] ? `: ${s.errors[0].message.slice(0, 120)}` : ""}`;
  const parts = [
    s.utilisationPct !== undefined ? `${s.utilisationPct}% utilisation` : "",
    s.cells !== undefined ? `${s.cells} cells` : "",
    s.setupWorstSlackNs !== undefined ? `setup slack ${s.setupWorstSlackNs} ns` : "",
    s.drc.magic !== undefined ? `${s.drc.magic} Magic DRC` : "",
    s.lvsErrors !== undefined ? `${s.lvsErrors} LVS errors` : "",
  ].filter(Boolean);
  return `harden passed: ${parts.join(", ")}`;
}

/**
 * How many LibreLane steps the project's last finished harden ran, read from its console log, so a
 * new harden can show "step 31 of 74". Undefined before the first harden. (The real hardens of all
 * three digital templates in packages/shared/test/fixtures/harden ran 74 steps each.)
 */
export function previousHardenSteps(root: string, exclude?: string): number | undefined {
  for (const run of listRunDirs(root, 50)) {
    if (run.tool !== "harden" || run.rel === exclude || !run.record) continue;
    const log = run.record.steps.find((s) => s.label === "Harden with LibreLane")?.log;
    if (!log) continue;
    try {
      const text = readFileSync(join(root, log), "utf8");
      const n = text.split("\n").filter((l) => consoleStep(l) !== undefined).length;
      if (n > 0) return n;
    } catch {
      // Logs may have been removed; try an older run.
    }
  }
  return undefined;
}

/** tt_harden: create the user config, harden, print warnings (the guide's step 6). */
export async function harden(ctx: ToolContext): Promise<ToolResult<HardenSummary>> {
  const steps: StepRecord[] = [];
  const done = (passed: boolean, cancelled: boolean, summary: HardenSummary, main?: StepRecord) =>
    result(ctx, "tt_harden", steps, main, passed, cancelled, hardenHeadline(summary), summary);
  const empty = (errors: CitedMessage[]): HardenSummary => ({
    stage: "harden",
    passed: false,
    drc: {},
    warnings: [],
    errors,
    reports: ctx.run.rel,
  });

  const cfg = await step(
    ctx,
    steps,
    "create-user-config",
    "Create the LibreLane user config",
    ttTool(ctx, "--create-user-config"),
  );
  if (cfg.code !== 0)
    return done(
      false,
      cfg.cancelled,
      empty([stepFailure(ctx, cfg, "--create-user-config")]),
      steps[0],
    );

  let current: string | undefined;
  let count = 0;
  const total = previousHardenSteps(ctx.root, ctx.run.rel);
  const hard = await step(ctx, steps, "harden", "Harden with LibreLane", ttTool(ctx, "--harden"), {
    onLine: (line) => {
      const s = consoleStep(line);
      if (s) {
        current = s;
        count++;
        ctx.progress?.(`Harden: step ${count}${total ? ` of ${total}` : ""}, ${s}`);
      } else if (/^Downloading /.test(line)) {
        ctx.progress?.(`Harden: ${line.replace(/\s*━.*$/, "")}`);
      }
    },
  });
  const main = steps[1];
  const runDir = join(ctx.root, RUN);
  // The step logs that printed warning.log's messages are kept too, so the summary can cite the
  // lines that name what each warning is about after the next harden overwrites runs/wokwi.
  const warningLog = join(runDir, "warning.log");
  const flowSources = flowWarningSources(
    runDir,
    existsSync(warningLog)
      ? parseFlowMessages(readFileSync(warningLog, "utf8"))
          .slice(0, 10)
          .map((f) => f.message)
      : [],
  );
  const kept = keepReports(ctx.root, ctx.run, runDir, [
    ...new Set([...hardenReportFiles(runDir), ...[...flowSources.values()].map((s) => s.file)]),
  ]);
  const consolePath = projectPath(ctx.root, hard.log);
  const consoleText = existsSync(hard.log) ? readFileSync(hard.log, "utf8") : "";

  let printWarnings: string | undefined;
  if (hard.code === 0) {
    const pw = await step(
      ctx,
      steps,
      "print-warnings",
      "Print synthesis and clock warnings",
      ttTool(ctx, "--print-warnings"),
    );
    if (pw.code === 0) printWarnings = lines(readFileSync(pw.log, "utf8")).slice(1, -1).join("\n");
  }
  const top = topModule(ctx.root);
  const netlist = top ? gateLevelNetlistPath(ctx, top) : undefined;
  const gds = top ? `${RUN}/final/gds/${top}.gds` : undefined;
  const summary = summariseHarden(ctx.root, kept, {
    passed: hard.code === 0,
    ...(hard.code === 0 || !current ? {} : { failedAt: current }),
    ...(printWarnings === undefined ? {} : { printWarnings }),
    console: { path: consolePath, text: consoleText },
    ...(gds && existsSync(join(ctx.root, gds)) ? { gds } : {}),
    ...(netlist && existsSync(join(ctx.root, netlist)) ? { netlist } : {}),
    reports: `${ctx.run.rel}/reports`,
    flowSources,
  });
  if (hard.code !== 0 && summary.errors.length === 0)
    summary.errors.push(stepFailure(ctx, hard, "--harden"));
  return done(hard.code === 0, hard.cancelled, summary, main);
}

export interface LintSummary {
  passed: boolean;
  errors: number;
  warnings: number;
  messages: CitedMessage[];
}

/**
 * tt_lint: the Verilator lint that hardening runs first (`RUN_LINTER` in src/config.json; the GDS
 * action prints `runs/wokwi/*-verilator-lint/verilator-lint.log`), run on its own. The guide has no
 * lint command, so TapeLoop runs LibreLane the way `tt_tool.py --harden` does (`project.py`,
 * `harden`) with `--to Checker.LintWarnings`, in `runs/lint/` so a harden's results stay.
 */
export async function lint(ctx: ToolContext): Promise<ToolResult<LintSummary>> {
  const steps: StepRecord[] = [];
  const cfg = await step(
    ctx,
    steps,
    "create-user-config",
    "Create the LibreLane user config",
    ttTool(ctx, "--create-user-config"),
  );
  const fail = (m: CitedMessage): ToolResult<LintSummary> =>
    result(
      ctx,
      "tt_lint",
      steps,
      steps.at(-1),
      false,
      cfg.cancelled,
      `lint did not run: ${m.message}`,
      {
        passed: false,
        errors: 0,
        warnings: 0,
        messages: [m],
      },
    );
  if (cfg.code !== 0) return fail(stepFailure(ctx, cfg, "--create-user-config"));
  // LibreLane refuses a --force-run-dir that does not exist ("Directory 'runs/lint' does not
  // exist"), and the guard rightly stops the agent from creating it by hand.
  mkdirSync(join(ctx.root, "runs", "lint"), { recursive: true });
  const pdkRoot = ctx.env.pdkRoot;
  const argv = [
    ctx.env.python,
    "-m",
    "librelane",
    "--pdk-root",
    pdkRoot,
    "--docker-no-tty",
    "--dockerized",
    "--pdk-root",
    pdkRoot,
    "--pdk",
    ctx.env.pdk,
    "--run-tag",
    "lint",
    "--force-run-dir",
    "runs/lint",
    "src/config_merged.json",
    "--to",
    "Checker.LintWarnings",
  ];
  const res = await step(ctx, steps, "lint", "Verilator lint (LibreLane)", argv, {
    onLine: (line) => {
      const s = consoleStep(line);
      if (s) ctx.progress?.(`Lint: ${s}`);
    },
  });
  const runDir = join(ctx.root, "runs", "lint");
  const dirs = existsSync(runDir) ? readdirSync(runDir) : [];
  const d = stepDir(dirs, "verilator-lint");
  const kept = keepReports(ctx.root, ctx.run, runDir, d ? [`${d}/verilator-lint.log`] : []);
  const rel = [...kept.values()][0];
  const msgs = rel ? parseVerilatorLint(readFileSync(join(ctx.root, rel), "utf8")) : [];
  const errors = msgs.filter((m) => m.severity === "error").length;
  const warnings = msgs.length - errors;
  const messages: CitedMessage[] = msgs.slice(0, 15).map((m) => ({
    message: `${m.severity}${m.code ? ` ${m.code}` : ""}: ${m.file ? `${m.file}:${m.fileLine}: ` : ""}${m.message}`,
    at: cite(rel as string, m.line),
  }));
  if (res.code !== 0 && errors === 0) messages.push(stepFailure(ctx, res, "lint"));
  const passed = res.code === 0 && errors === 0;
  return result(
    ctx,
    "tt_lint",
    steps,
    steps.at(-1),
    passed,
    res.cancelled,
    `lint ${passed ? "passed" : "failed"}: ${errors} errors, ${warnings} warnings`,
    { passed, errors, warnings, messages },
  );
}

export interface SynthSummary {
  passed: boolean;
  /** The design synthesised: the top module. */
  design?: string;
  cells?: number;
  /** Cell area in square micrometres, from Yosys's stat report. */
  cellArea?: number;
  sequentialArea?: number;
  /** The most-used cells, most first. */
  topCells: { cell: string; count: number }[];
  /** info.yaml's tile size and its die area (LibreLane's DIE_AREA for this run). */
  tiles?: string;
  dieArea?: number;
  /** The placer's target density, PL_TARGET_DENSITY_PCT in the run's configuration. */
  targetDensityPct?: number;
  /**
   * Cell area against the die area of each tile size the template offers, from tt-support-tools'
   * tech/<pdk>/tile_sizes.yaml in the project's tt/ checkout.
   */
  bySize: { tiles: string; dieArea: number; percent: number }[];
  /** Where the stat report was kept. */
  report?: string;
  messages: CitedMessage[];
}

/** Yosys's stat.json: the design's totals and its cells by type. */
export function parseYosysStat(
  text: string,
): Pick<SynthSummary, "design" | "cells" | "cellArea" | "sequentialArea" | "topCells"> {
  const json = JSON.parse(text) as {
    modules?: Record<string, unknown>;
    design?: {
      num_cells?: number;
      area?: number;
      sequential_area?: number;
      num_cells_by_type?: Record<string, number>;
    };
  };
  const d = json.design ?? {};
  const design = Object.keys(json.modules ?? {})[0]?.replace(/^\\/, "");
  const topCells = Object.entries(d.num_cells_by_type ?? {})
    .map(([cell, count]) => ({ cell, count }))
    .sort((a, b) => b.count - a.count || a.cell.localeCompare(b.cell))
    .slice(0, 10);
  return {
    ...(design ? { design } : {}),
    ...(typeof d.num_cells === "number" ? { cells: d.num_cells } : {}),
    ...(typeof d.area === "number" ? { cellArea: d.area } : {}),
    ...(typeof d.sequential_area === "number" ? { sequentialArea: d.sequential_area } : {}),
    topCells,
  };
}

/** tt-support-tools' tile_sizes.yaml: `1x1: "0 0 161.00 111.52"` per size, as die areas in um^2. */
export function parseTileSizes(text: string): Map<string, number> {
  const out = new Map<string, number>();
  for (const line of text.split("\n")) {
    const m = /^\s*"?(\d+x\d+)"?\s*:\s*"?\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)/.exec(line);
    if (!m) continue;
    const [x0, y0, x1, y1] = m.slice(2, 6).map(Number) as [number, number, number, number];
    out.set(m[1] as string, (x1 - x0) * (y1 - y0));
  }
  return out;
}

/**
 * tt_synth: synthesis only, to estimate area before choosing a tile size (ADR 0004, Amendments).
 * TapeLoop runs LibreLane as tt_lint does, with `--to Yosys.Synthesis`, in `runs/synth/`, and reads
 * Yosys's stat report. It records no stage: a harden adds buffers, clock tree and other cells.
 */
export async function synth(ctx: ToolContext): Promise<ToolResult<SynthSummary>> {
  const steps: StepRecord[] = [];
  const empty: SynthSummary = { passed: false, topCells: [], bySize: [], messages: [] };
  const cfg = await step(
    ctx,
    steps,
    "create-user-config",
    "Create the LibreLane user config",
    ttTool(ctx, "--create-user-config"),
  );
  if (cfg.code !== 0) {
    const m = stepFailure(ctx, cfg, "--create-user-config");
    return result(
      ctx,
      "tt_synth",
      steps,
      steps.at(-1),
      false,
      cfg.cancelled,
      `synthesis did not run: ${m.message}`,
      {
        ...empty,
        messages: [m],
      },
    );
  }
  mkdirSync(join(ctx.root, "runs", "synth"), { recursive: true });
  const pdkRoot = ctx.env.pdkRoot;
  const argv = [
    ctx.env.python,
    "-m",
    "librelane",
    "--pdk-root",
    pdkRoot,
    "--docker-no-tty",
    "--dockerized",
    "--pdk-root",
    pdkRoot,
    "--pdk",
    ctx.env.pdk,
    "--run-tag",
    "synth",
    "--force-run-dir",
    "runs/synth",
    "src/config_merged.json",
    "--to",
    "Yosys.Synthesis",
  ];
  const res = await step(ctx, steps, "synth", "Synthesis (LibreLane, Yosys)", argv, {
    onLine: (line) => {
      const s = consoleStep(line);
      if (s) ctx.progress?.(`Synthesis: ${s}`);
    },
  });
  const runDir = join(ctx.root, "runs", "synth");
  const dirs = existsSync(runDir) ? readdirSync(runDir) : [];
  const d = stepDir(dirs, "yosys-synthesis");
  const kept = keepReports(
    ctx.root,
    ctx.run,
    runDir,
    d ? [`${d}/reports/stat.json`, `${d}/reports/stat.rpt`, `${d}/config.json`] : [],
  );
  const statRel = d ? kept.get(`${d}/reports/stat.json`) : undefined;
  const configRel = d ? kept.get(`${d}/config.json`) : undefined;
  const messages: CitedMessage[] = [];
  if (res.code !== 0 || !statRel) {
    messages.push(stepFailure(ctx, res, "synthesis"));
    return result(
      ctx,
      "tt_synth",
      steps,
      steps.at(-1),
      false,
      res.cancelled,
      `synthesis failed: ${messages[0]?.message ?? "no stat report"}`,
      {
        ...empty,
        messages,
      },
    );
  }
  const stat = parseYosysStat(readFileSync(join(ctx.root, statRel), "utf8"));
  const config = configRel
    ? (JSON.parse(readFileSync(join(ctx.root, configRel), "utf8")) as Record<string, unknown>)
    : {};
  const die = Array.isArray(config.DIE_AREA) ? (config.DIE_AREA as number[]) : undefined;
  const dieArea =
    die && die.length === 4
      ? ((die[2] ?? 0) - (die[0] ?? 0)) * ((die[3] ?? 0) - (die[1] ?? 0))
      : undefined;
  // The step's configuration does not carry PL_TARGET_DENSITY_PCT; the project's src/config.json does.
  const projectConfig = (() => {
    try {
      return JSON.parse(readFileSync(join(ctx.root, "src", "config.json"), "utf8")) as Record<
        string,
        unknown
      >;
    } catch {
      return {};
    }
  })();
  const densityValue = config.PL_TARGET_DENSITY_PCT ?? projectConfig.PL_TARGET_DENSITY_PCT;
  const density = typeof densityValue === "number" ? densityValue : undefined;
  const info = existsSync(join(ctx.root, "info.yaml"))
    ? parseDocument(readFileSync(join(ctx.root, "info.yaml"), "utf8")).getIn(["project", "tiles"])
    : undefined;
  const sizesFile = join(ctx.root, "tt", "tech", ctx.env.pdk, "tile_sizes.yaml");
  const sizes = existsSync(sizesFile) ? parseTileSizes(readFileSync(sizesFile, "utf8")) : new Map();
  const area = stat.cellArea;
  const bySize =
    area === undefined
      ? []
      : ctx.template.tiles.allowed
          .filter((t) => sizes.has(t))
          .map((t) => {
            const a = sizes.get(t) as number;
            return { tiles: t, dieArea: round(a), percent: round((100 * area) / a) };
          });
  if (sizes.size === 0) {
    messages.push({
      message: `${projectPath(ctx.root, sizesFile)} was not found; only the current tile size is compared.`,
    });
  }
  const summary: SynthSummary = {
    passed: true,
    ...stat,
    ...(typeof info === "string" ? { tiles: info } : {}),
    ...(dieArea !== undefined ? { dieArea: round(dieArea) } : {}),
    ...(density !== undefined ? { targetDensityPct: density } : {}),
    bySize,
    report: statRel,
    messages,
  };
  const pct =
    area !== undefined && dieArea
      ? ` (${round((100 * area) / dieArea)} % of the ${summary.tiles ?? "current"} die)`
      : "";
  return result(
    ctx,
    "tt_synth",
    steps,
    steps.at(-1),
    true,
    res.cancelled,
    `synthesis passed: ${stat.cells ?? "?"} cells, ${area !== undefined ? round(area) : "?"} um^2 cell area${pct}`,
    summary,
  );
}

export interface TestSummary {
  stage: "rtl-test" | "gl-test";
  /** Only these tests ran (tt_test `tests`); such a run is not stage evidence. */
  only?: string[];
  /** The waveform dump's format: FST as the template sets it, or VCD when asked for. */
  waveFormat?: "fst" | "vcd";
  /** A copy of the dump in the run directory, kept so a later run does not overwrite it. */
  waveformKept?: string;
  passed: boolean;
  tests: number;
  failures: number;
  errors: number;
  skipped: number;
  failed: (Pick<TestCase, "name" | "message"> & { at?: string })[];
  results?: string;
  waveform?: string;
  netlist?: string;
  /** Where the simulation ran: Icarus Verilog on this machine, or the simulation container. */
  simulator: { mode: "local" | "docker"; image?: string; version?: string };
  problems: CitedMessage[];
}

/** The cocotb environment for the project's test/requirements.txt. */
export function testEnv(ctx: ToolContext): Record<string, string | undefined> {
  const req = existsSync(join(ctx.root, "test", "requirements.txt"))
    ? readFileSync(join(ctx.root, "test", "requirements.txt"), "utf8")
    : "";
  const venv = testVenvFor(ctx.env.dirs, req);
  const bin = venvBin(venv, "python").replace(/python(\.exe)?$/, "");
  return {
    ...ctx.env.env,
    VIRTUAL_ENV: venv,
    PATH: [bin.replace(/[\\/]$/, ""), ctx.env.env.PATH].filter(Boolean).join(delimiter),
  };
}

/** What a test run may narrow or change (ADR 0004, Amendments). */
export interface TestOptions {
  /** Run only these cocotb tests, by function name. */
  tests?: readonly string[];
  /** "vcd": dump VCD instead of the template's FST, so tt_wave can read it. */
  waves?: "vcd";
}

/**
 * The cocotb versions checked to honour COCOTB_TESTCASE as cocotbTestcase uses it: the templates'
 * test/requirements.txt pins on 2026-11-24 (`src/cocotb/regression.py` at each tag, and a run in
 * the simulation container). A template pin that moves to another version fails a unit test (the
 * fixtures follow the pins) until it is checked and added here; at run time, a run that ran tests it
 * was not asked to fails with the reason (ADR 0004, Amendments).
 */
export const COCOTB_TESTCASE_VERIFIED: readonly string[] = ["2.0.1", "2.1.0"];

/** A cocotb test name: a Python identifier, so it is safe where cocotb's makefile puts it. */
const TEST_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** The names that are not test function names, for a refusal. */
export function badTestNames(tests: readonly string[]): string[] {
  return tests.filter((t) => !TEST_NAME.test(t));
}

/**
 * cocotb's selection of the named tests. cocotb 2.0.1 and 2.1.0 (the templates' pins) turn each
 * comma-separated COCOTB_TESTCASE entry into the regular expression `<entry>$`, searched in the
 * test's full name `test.<name>` (`src/cocotb/regression.py`); `[.]` anchors it to the module's dot.
 * COCOTB_TEST_FILTER, the newer variable, cannot carry alternatives: cocotb's Makefile.inc writes it
 * unquoted into the simulator's shell command, where `(`, `|` and `$` break it.
 */
export function cocotbTestcase(tests: readonly string[]): string {
  return tests.map((t) => `[.]${t}`).join(",");
}

/**
 * The make variables for the options. The templates' test/Makefile passes `$(FST)` to vvp
 * (`FST ?= -fst`, cocotb's Makefile.icarus); `-vcd` makes vvp write VCD to the same file name.
 */
export function testMakeArgs(opts: TestOptions): string[] {
  return opts.waves === "vcd" ? ["FST=-vcd"] : [];
}

function simulatorOf(
  ctx: ToolContext,
  stage: "rtl-test" | "gl-test" = "rtl-test",
): TestSummary["simulator"] {
  const sim = ctx.simulator;
  if (sim?.mode === "docker") {
    const version = stage === "gl-test" ? (sim.gateLevelVersion ?? sim.version) : sim.version;
    return { mode: "docker", image: sim.image, version };
  }
  return { mode: "local", ...(sim?.version ? { version: sim.version } : {}) };
}

async function runTests(
  ctx: ToolContext,
  stage: "rtl-test" | "gl-test",
  steps: StepRecord[],
  netlist?: string,
  opts: TestOptions = {},
): Promise<ToolResult<TestSummary>> {
  const testDir = join(ctx.root, "test");
  const resultsPath = join(testDir, "results.xml");
  const started = (ctx.now ?? (() => new Date()))().getTime();
  const make = [
    ...(stage === "gl-test" ? ["make", "-B", "GATES=yes"] : ["make", "-B"]),
    ...testMakeArgs(opts),
  ];
  const only = opts.tests && opts.tests.length > 0 ? [...opts.tests] : undefined;
  const filterEnv: Record<string, string> = only ? { COCOTB_TESTCASE: cocotbTestcase(only) } : {};
  const sim = ctx.simulator ?? { mode: "local" as const };
  // The same make, either here or in the simulation container with the project, the PDK root and
  // the cocotb environment at the same paths, so results.xml and every path in it are the same.
  const container =
    sim.mode === "docker" ? `tapeloop-sim-${ctx.run.stamp}-${process.pid}` : undefined;
  let argv = make;
  if (sim.mode === "docker" && container) {
    const local = testEnv(ctx).VIRTUAL_ENV as string;
    const venv = containerTestVenv(local, sim.image);
    argv = containerRun({
      image: sim.image,
      name: container,
      cwd: testDir,
      root: ctx.root,
      // test/Makefile builds paths from $(PWD) (SRC_DIR = $(PWD)/../src). A shell would set it;
      // make started directly inherits whatever PWD its parent had, so TapeLoop sets it.
      env: {
        PWD: testDir,
        PDK_ROOT: ctx.env.pdkRoot,
        PDK: ctx.env.pdk,
        VIRTUAL_ENV: venv,
        PATH: containerPath(venv, stage === "gl-test"),
        ...filterEnv,
      },
      command: make,
    });
  }
  let n = 0;
  const res = await step(
    ctx,
    steps,
    stage === "gl-test" ? "make-gl" : "make",
    stage === "gl-test" ? "Gate-level test" : "RTL test",
    argv,
    {
      cwd: testDir,
      env: sim.mode === "docker" ? ctx.env.env : { ...testEnv(ctx), PWD: testDir, ...filterEnv },
      onLine: (line) => {
        const t = /^\s*[\d.]+\w*\s+INFO\s+cocotb\.regression\s+(.*)$/.exec(line)?.[1];
        if (t) ctx.progress?.(`${stage}: ${t.slice(0, 100)}`);
        else if (++n % 200 === 0) ctx.progress?.(`${stage}: ${n} lines of output`);
      },
    },
  );
  if (res.cancelled && container) {
    // docker run forwards SIGTERM; this removes a container whose client was killed first.
    await defaultRunner("docker", ["rm", "-f", container], { cwd: ctx.root, timeoutMs: 30_000 });
  }
  const main = steps.at(-1);
  const problems: CitedMessage[] = [];
  // `make` returns success even when tests fail (the template's test.yaml), so results.xml decides.
  // A results.xml older than this run is from an earlier one and does not count.
  const fresh = existsSync(resultsPath) && statSync(resultsPath).mtimeMs >= started - 1000;
  let summary: TestSummary = {
    stage,
    passed: false,
    tests: 0,
    failures: 0,
    errors: 0,
    skipped: 0,
    failed: [],
    ...(netlist ? { netlist } : {}),
    ...(only ? { only } : {}),
    waveFormat: opts.waves === "vcd" ? "vcd" : "fst",
    simulator: simulatorOf(ctx, stage),
    problems,
  };
  if (fresh) {
    const kept = keepReports(ctx.root, ctx.run, testDir, ["results.xml"]);
    const rel = kept.get("results.xml") as string;
    const r = parseJunit(readFileSync(resultsPath, "utf8"));
    const waveform = ["tb.fst", "tb.vcd"].find((f) => existsSync(join(testDir, f)));
    // A VCD asked for is kept with the run: the next run overwrites test/tb.fst, and comparing an
    // RTL dump with a gate-level one needs both. The template's testbench names its dump tb.fst
    // whatever the format, so the kept copy is named for what it holds: tb.vcd.
    const keptWave =
      waveform && opts.waves === "vcd"
        ? keepReports(ctx.root, ctx.run, testDir, [waveform], { [waveform]: "tb.vcd" }).get(
            waveform,
          )
        : undefined;
    summary = {
      ...summary,
      passed: res.code === 0 && r.tests > r.skipped && r.failures === 0 && r.errors === 0,
      tests: r.tests,
      failures: r.failures,
      errors: r.errors,
      skipped: r.skipped,
      failed: r.cases
        .filter((c) => c.status === "failed" || c.status === "error")
        .slice(0, 10)
        .map((c) => ({
          name: c.name,
          ...(c.message ? { message: c.message.slice(0, 300) } : {}),
          ...(c.file
            ? {
                at: `${
                  c.file.startsWith(`${ctx.root}${sep}`) || c.file.startsWith(`${ctx.root}/`)
                    ? c.file.slice(ctx.root.length + 1).replace(/\\/g, "/")
                    : c.file
                }:${c.fileLine}`,
              }
            : {}),
        })),
      results: rel,
      ...(waveform ? { waveform: `test/${waveform}` } : {}),
      ...(keptWave ? { waveformKept: keptWave } : {}),
    };
    if (r.tests === 0) problems.push({ message: "results.xml lists no tests" });
    if (only) {
      // A cocotb that stops honouring COCOTB_TESTCASE runs every test: say so rather than pass a
      // run the user did not ask for, or a subset of it.
      // cocotb 2.0.1 (the ihp template's pin) lists the tests the filter left out as skipped;
      // 2.1.0 leaves them out. A listed, skipped test did not run (2026-11-25 end-to-end test).
      const ran = r.cases.filter((c) => c.status !== "skipped").map((c) => c.name);
      const unnamed = ran.filter((n) => !only.includes(n));
      const missing = only.filter((n) => !ran.includes(n));
      if (unnamed.length > 0) {
        problems.unshift({
          message: `Test selection did not work: cocotb also ran ${unnamed.join(", ")}, which were not named. This cocotb version does not honour COCOTB_TESTCASE (verified for ${COCOTB_TESTCASE_VERIFIED.join(" and ")}); run without tests (ADR 0004, Amendments).`,
        });
      }
      if (missing.length > 0)
        problems.unshift({ message: `No test named ${missing.join(", ")} ran.` });
      if (unnamed.length > 0 || missing.length > 0) summary = { ...summary, passed: false };
    }
  } else {
    problems.push(stepFailure(ctx, res, argv.join(" ")));
    problems.push({ message: "No new test/results.xml: the simulation did not run to the end." });
  }
  const scope = only ? ` (only ${only.join(", ")}; not recorded as ${stage} evidence)` : "";
  const selection =
    only && fresh && /^(Test selection did not work|No test named)/.test(problems[0]?.message ?? "")
      ? problems[0]?.message
      : undefined;
  // A narrowed run counts the tests that ran, not the ones cocotb 2.0.1 lists as skipped.
  const counted = only ? summary.tests - summary.skipped : summary.tests;
  const headline = `${
    selection
      ? `${stage} failed: ${selection}`
      : summary.passed
        ? `${stage} passed: ${counted} test${counted === 1 ? "" : "s"}`
        : res.cancelled
          ? `${stage} cancelled`
          : fresh
            ? `${stage} failed: ${summary.failures + summary.errors} of ${counted} tests failed`
            : `${stage} failed: ${problems[0]?.message ?? "no results"}`
  }${scope}`;
  return result(
    ctx,
    stage === "gl-test" ? "tt_gl_test" : "tt_test",
    steps,
    main,
    summary.passed,
    res.cancelled,
    headline,
    summary,
  );
}

/** tt_test: the RTL tests (`cd test && make -B`, the guide's "Running the RTL tests"). */
export function rtlTest(
  ctx: ToolContext,
  opts: TestOptions = {},
): Promise<ToolResult<TestSummary>> {
  return runTests(ctx, "rtl-test", [], undefined, opts);
}

/**
 * tt_gl_test: the guide's "Running the gate level tests": find the top module, copy the hardened
 * netlist to test/gate_level_netlist.v, `make -B GATES=yes`. The netlist path is the registry's
 * `gateLevelNetlist`, where real hardens put it (AGENTS.md, Known source conflicts, item 9).
 */
export async function glTest(
  ctx: ToolContext,
  opts: TestOptions = {},
): Promise<ToolResult<TestSummary>> {
  const steps: StepRecord[] = [];
  const top = await step(
    ctx,
    steps,
    "print-top-module",
    "Find the top module",
    ttTool(ctx, "--print-top-module"),
  );
  const out = existsSync(top.log) ? lines(readFileSync(top.log, "utf8")) : [];
  const name = [...out]
    .reverse()
    .find((l) => /^tt_um_\w+$/.test(l.trim()))
    ?.trim();
  const fail = (message: string, cancelled = false): ToolResult<TestSummary> =>
    result(
      ctx,
      "tt_gl_test",
      steps,
      steps.at(-1),
      false,
      cancelled,
      `gl-test did not run: ${message}`,
      {
        stage: "gl-test",
        passed: false,
        tests: 0,
        failures: 0,
        errors: 0,
        skipped: 0,
        failed: [],
        simulator: simulatorOf(ctx, "gl-test"),
        problems: [{ message }],
      },
    );
  if (top.code !== 0 || !name)
    return fail(stepFailure(ctx, top, "--print-top-module").message, top.cancelled);
  const netlist = gateLevelNetlistPath(ctx, name);
  if (!netlist || !existsSync(join(ctx.root, netlist))) {
    // Nothing was simulated: a precondition, not a result (D4 of the 2026-11-25 end-to-end test).
    return {
      ...fail(`${netlist ?? "the gate-level netlist"} does not exist. Run tt_harden first.`),
      void: "precondition",
    };
  }
  copyFileSync(join(ctx.root, netlist), join(ctx.root, "test", "gate_level_netlist.v"));
  steps.push({
    label: "Copy the gate-level netlist",
    command: displayCommand(ctx, [
      "cp",
      join(ctx.root, netlist),
      join(ctx.root, "test", "gate_level_netlist.v"),
    ]),
    exitCode: 0,
    log: steps.at(-1)?.log ?? ctx.run.rel,
  });
  return runTests(ctx, "gl-test", steps, netlist, opts);
}

export interface RenderSummary {
  passed: boolean;
  png?: string;
  bytes?: number;
  problems: CitedMessage[];
}

/**
 * tt_render: `tt_tool.py --create-png` (the guide's "Exporting the hardened design to a PNG file").
 * It writes gds_render.png and intermediate files into its working directory, so TapeLoop runs it
 * in the run directory with `--project-dir` pointing at the project.
 */
export async function render(ctx: ToolContext): Promise<ToolResult<RenderSummary>> {
  const steps: StepRecord[] = [];
  const res = await step(
    ctx,
    steps,
    "create-png",
    "Render the GDS to PNG",
    [
      ctx.env.python,
      join(ctx.root, "tt", "tt_tool.py"),
      "--project-dir",
      ctx.root,
      "--pdk",
      ctx.env.pdk,
      "--create-png",
    ],
    { cwd: ctx.run.dir },
  );
  const png = join(ctx.run.dir, "gds_render.png");
  const ok = res.code === 0 && existsSync(png);
  const summary: RenderSummary = ok
    ? { passed: true, png: projectPath(ctx.root, png), bytes: statSync(png).size, problems: [] }
    : { passed: false, problems: [stepFailure(ctx, res, "--create-png")] };
  return result(
    ctx,
    "tt_render",
    steps,
    steps[0],
    ok,
    res.cancelled,
    ok ? `rendered ${summary.png}` : `render failed: ${summary.problems[0]?.message}`,
    summary,
  );
}

export interface DocsSummary {
  stage: "docs";
  passed: boolean;
  errors: CitedMessage[];
}

/**
 * tt_docs_check: Tiny Tapeout's docs check, `tt_tool.py --check-docs`, as the template's docs
 * workflow runs it (tt-gds-action `docs/action.yml`). That action passes `--pdk` only when the
 * workflow gives it one, so TapeLoop does the same (`docsPdk`).
 */
export async function docsCheck(
  ctx: ToolContext,
  docsPdk?: string,
): Promise<ToolResult<DocsSummary>> {
  const steps: StepRecord[] = [];
  const argv = [
    ctx.env.python,
    join(ctx.root, "tt", "tt_tool.py"),
    "--check-docs",
    ...(docsPdk ? ["--pdk", docsPdk] : []),
  ];
  const res = await step(ctx, steps, "check-docs", "Tiny Tapeout docs check", argv);
  const text = existsSync(res.log) ? readFileSync(res.log, "utf8") : "";
  const parsed = parseDocsCheck(text, res.code);
  const rel = projectPath(ctx.root, res.log);
  const summary: DocsSummary = {
    stage: "docs",
    passed: parsed.passed,
    errors: parsed.errors.map((e) => ({ message: e.message, at: cite(rel, e.line) })),
  };
  if (!parsed.passed && summary.errors.length === 0)
    summary.errors.push(stepFailure(ctx, res, "--check-docs"));
  return result(
    ctx,
    "tt_docs_check",
    steps,
    steps[0],
    parsed.passed,
    res.cancelled,
    parsed.passed
      ? "docs check passed"
      : `docs check failed: ${summary.errors[0]?.message ?? `exit ${res.code}`}`,
    summary,
  );
}

/** The `pdk:` the template's docs workflow passes to the docs action, if any. */
export function docsWorkflowPdk(root: string): string | undefined {
  const path = join(root, ".github", "workflows", "docs.yaml");
  if (!existsSync(path)) return undefined;
  try {
    const wf = parseDocument(readFileSync(path, "utf8")).toJS() as {
      jobs?: Record<string, { steps?: { uses?: string; with?: { pdk?: unknown } }[] }>;
    };
    for (const job of Object.values(wf.jobs ?? {})) {
      for (const s of job.steps ?? []) {
        if (
          typeof s.uses === "string" &&
          s.uses.includes("tt-gds-action/docs") &&
          typeof s.with?.pdk === "string"
        )
          return s.with.pdk;
      }
    }
  } catch {
    return undefined;
  }
  return undefined;
}

/**
 * After a cancelled harden or lint: stops any LibreLane container still working in this project.
 * `docker run` forwards SIGTERM and LibreLane passes `--rm`, so normally there is none; this covers
 * a docker client killed before it could forward the signal. Matches on the container's working
 * directory, which LibreLane sets to the project (`-w`, librelane/container.py).
 */
export async function stopProjectContainers(
  root: string,
  image: string,
  run: Runner,
): Promise<string[]> {
  const ps = await run("docker", ["ps", "-q", "--filter", `ancestor=${image}`], {
    cwd: root,
    timeoutMs: 20_000,
  });
  const stopped: string[] = [];
  for (const id of ps.stdout
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean)) {
    const wd = await run("docker", ["inspect", "-f", "{{.Config.WorkingDir}}", id], {
      cwd: root,
      timeoutMs: 20_000,
    });
    const dir = wd.stdout.trim();
    if (dir === root || dir.startsWith(`${root}/`)) {
      await run("docker", ["stop", id], { cwd: root, timeoutMs: 60_000 });
      stopped.push(id);
    }
  }
  return stopped;
}
