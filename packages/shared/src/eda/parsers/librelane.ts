/**
 * Parsers for what a LibreLane harden leaves in `runs/wokwi/` (LibreLane 3.0.14 and 3.1.0.dev4,
 * the versions in data/versions.json), and for its console output.
 *
 * Every parser takes text and returns data with line numbers; callers attach the file's path.
 * Tested against reports from real hardens of the templates (packages/shared/test/fixtures/harden).
 */

/** A place in a log: project-relative path and 1-based line. */
export interface LogRef {
  path: string;
  line: number;
}

/** A message found in a log, with where it first appears and how often. */
export interface LogFinding {
  message: string;
  line: number;
  count: number;
}

/** Splits text into lines without a trailing empty line. */
export function lines(text: string): string[] {
  const out = text.split(/\r?\n/);
  if (out.at(-1) === "") out.pop();
  return out;
}

function num(value: unknown): number | undefined {
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
  if (typeof value === "string" && value.trim() !== "" && !Number.isNaN(Number(value))) {
    const n = Number(value);
    return Number.isFinite(n) ? n : undefined;
  }
  return undefined;
}

/** The numbers TapeLoop reports from `final/metrics.json`. Absent keys stay undefined. */
export interface HardenMetrics {
  /** `design__instance__count`: every instance, fill and tap cells included. */
  instances?: number;
  /** Instances less fill and tap cells: what tt_tool.py --print-cell-category totals. */
  cells?: number;
  fillCells?: number;
  tapCells?: number;
  /** `design__instance__utilization`, as a percentage. */
  instanceUtilisationPct?: number;
  /** Worst setup and hold slack over all corners, in ns (`timing__setup__ws`, `timing__hold__ws`). */
  setupWorstSlack?: number;
  holdWorstSlack?: number;
  setupTns?: number;
  holdTns?: number;
  setupViolations?: number;
  holdViolations?: number;
  maxSlewViolations?: number;
  maxCapViolations?: number;
  maxFanoutViolations?: number;
  /** DRC: Magic's signoff count, KLayout's when it ran, and the router's final count. */
  magicDrcErrors?: number;
  klayoutDrcErrors?: number;
  routeDrcErrors?: number;
  /** `design__lvs_error__count`. */
  lvsErrors?: number;
  antennaViolatingNets?: number;
  antennaViolatingPins?: number;
  illegalOverlaps?: number;
  powerGridViolations?: number;
  disconnectedPins?: number;
  criticalDisconnectedPins?: number;
  lintErrors?: number;
  lintWarnings?: number;
  inferredLatches?: number;
  flowWarnings?: number;
  flowErrors?: number;
}

const METRIC_KEYS: Record<
  Exclude<keyof HardenMetrics, "cells" | "instanceUtilisationPct">,
  string
> = {
  instances: "design__instance__count",
  fillCells: "design__instance__count__class:fill_cell",
  tapCells: "design__instance__count__class:tap_cell",
  setupWorstSlack: "timing__setup__ws",
  holdWorstSlack: "timing__hold__ws",
  setupTns: "timing__setup__tns",
  holdTns: "timing__hold__tns",
  setupViolations: "timing__setup_vio__count",
  holdViolations: "timing__hold_vio__count",
  maxSlewViolations: "design__max_slew_violation__count",
  maxCapViolations: "design__max_cap_violation__count",
  maxFanoutViolations: "design__max_fanout_violation__count",
  magicDrcErrors: "magic__drc_error__count",
  klayoutDrcErrors: "klayout__drc_error__count",
  routeDrcErrors: "route__drc_errors",
  lvsErrors: "design__lvs_error__count",
  antennaViolatingNets: "antenna__violating__nets",
  antennaViolatingPins: "antenna__violating__pins",
  illegalOverlaps: "magic__illegal_overlap__count",
  powerGridViolations: "design__power_grid_violation__count",
  disconnectedPins: "design__disconnected_pin__count",
  criticalDisconnectedPins: "design__critical_disconnected_pin__count",
  lintErrors: "design__lint_error__count",
  lintWarnings: "design__lint_warning__count",
  inferredLatches: "design__inferred_latch__count",
  flowWarnings: "flow__warnings__count",
  flowErrors: "flow__errors__count",
};

/**
 * Reads `runs/wokwi/final/metrics.json`. LibreLane writes it with Python's json module, which
 * emits bare `Infinity` and `NaN` (for example `timing__hold_r2r__ws` with no register paths);
 * those become null before parsing.
 */
export function parseMetrics(json: string): HardenMetrics {
  const safe = json.replace(/(:\s*)(-?Infinity|NaN)(\s*[,}\n])/g, "$1null$3");
  const raw = JSON.parse(safe) as Record<string, unknown>;
  const m: HardenMetrics = {};
  for (const [field, key] of Object.entries(METRIC_KEYS)) {
    const v = num(raw[key]);
    if (v !== undefined) (m as Record<string, number>)[field] = v;
  }
  const util = num(raw.design__instance__utilization);
  if (util !== undefined) m.instanceUtilisationPct = Math.round(util * 100_000) / 1000;
  if (m.instances !== undefined) m.cells = m.instances - (m.fillCells ?? 0) - (m.tapCells ?? 0);
  return m;
}

/**
 * Core utilisation from global placement, the figure tt_tool.py --print-stats reports
 * (`project.py`, `print_stats`: `^\[INFO GPL-0019\] (Util|Utilization):`).
 */
export function parseUtilisation(text: string): { pct: number; line: number } | undefined {
  const all = lines(text);
  for (let i = 0; i < all.length; i++) {
    const m = /^\[INFO GPL-0019\] (?:Util|Utilization):\s*([\d.]+)\s*%/.exec(all[i] as string);
    if (m) return { pct: Number(m[1]), line: i + 1 };
  }
  return undefined;
}

/** The tool code in a message, such as `STA-1140` from `[STA-1140] …`. */
function codeOf(message: string): string | undefined {
  return /^\[(?:WARNING |ERROR )?([A-Z]{2,4}-\d{4})\]/.exec(message)?.[1];
}

/**
 * Groups the lines of LibreLane's `warning.log` or `error.log`: one finding per tool code (or per
 * distinct message when there is no code), in order of first appearance.
 */
export function parseFlowMessages(text: string): LogFinding[] {
  const groups = new Map<string, LogFinding>();
  lines(text).forEach((line, i) => {
    const message = line.trim();
    if (message === "") return;
    const key = codeOf(message) ?? message;
    const g = groups.get(key);
    if (g) g.count++;
    else groups.set(key, { message, line: i + 1, count: 1 });
  });
  return [...groups.values()];
}

/**
 * Yosys synthesis warnings the way tt_tool.py --print-warnings selects them (`project.py`,
 * `print_warnings`): lines starting "Warning:", except the bogus WIDTHLABEL one.
 */
export function parseSynthesisWarnings(text: string): LogFinding[] {
  const out: LogFinding[] = [];
  lines(text).forEach((line, i) => {
    if (line.startsWith("Warning:") && !line.includes("WIDTHLABEL")) {
      out.push({ message: line.trim(), line: i + 1, count: 1 });
    }
  });
  return out;
}

/** Clock warnings from OpenROAD's post-PnR STA `checks.rpt`, as --print-warnings selects them. */
export function parseStaClockWarnings(text: string): LogFinding[] {
  const out: LogFinding[] = [];
  lines(text).forEach((line, i) => {
    if (line.startsWith("Warning:") && line.includes("clock")) {
      out.push({ message: line.trim(), line: i + 1, count: 1 });
    }
  });
  return out;
}

export interface LintMessage {
  severity: "error" | "warning";
  /** Verilator's code, such as UNUSEDSIGNAL. */
  code?: string;
  file?: string;
  fileLine?: number;
  message: string;
  /** Line in the lint log. */
  line: number;
}

/** Verilator `%Warning-CODE: file:line:col: text` and `%Error: …` lines. */
export function parseVerilatorLint(text: string): LintMessage[] {
  const out: LintMessage[] = [];
  lines(text).forEach((line, i) => {
    const m =
      /^%(Warning|Error)(?:-([A-Z0-9_]+))?:\s*(?:([^:\s][^:]*):(\d+):(?:\d+:)?\s*)?(.*)$/.exec(
        line,
      );
    if (!m) return;
    out.push({
      severity: m[1] === "Error" ? "error" : "warning",
      ...(m[2] ? { code: m[2] } : {}),
      ...(m[3] ? { file: m[3], fileLine: Number(m[4]) } : {}),
      message: (m[5] ?? "").trim(),
      line: i + 1,
    });
  });
  return out;
}

/** One step LibreLane started, from its console output: `Running 'Yosys.Synthesis' at …`. */
export function consoleStep(line: string): string | undefined {
  return /Running '([A-Za-z0-9_.-]+)'/.exec(line)?.[1];
}

/** LibreLane's console error lines, such as `ERROR    The following error was encountered…`. */
export function consoleErrors(text: string): LogFinding[] {
  const out: LogFinding[] = [];
  lines(text).forEach((line, i) => {
    const m = /^(?:\[\d\d:\d\d:\d\d\]\s+)?ERROR\s+(.*?)(?:\s{2,}\S+\.py:\d+)?\s*$/.exec(line);
    if (m?.[1]) out.push({ message: m[1], line: i + 1, count: 1 });
  });
  return out;
}

/** The numbered step directories of a run, in order: "06-yosys-synthesis". */
export function stepDir(dirs: readonly string[], suffix: string): string | undefined {
  return dirs
    .filter((d) => new RegExp(`^\\d+-${suffix}$`).test(d))
    .sort((a, b) => Number.parseInt(a, 10) - Number.parseInt(b, 10))
    .at(-1);
}
