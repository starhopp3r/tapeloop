/**
 * Parsers for test and check results: cocotb's results.xml, tt_tool.py's output, netgen's LVS
 * report, the Magic DRC report TapeLoop's script writes, ngspice's batch output and Tiny Tapeout
 * precheck's results.xml. Each takes text and returns data with line numbers where there are lines.
 */
import { type LogFinding, lines } from "./librelane.js";

function attr(tag: string, name: string): string | undefined {
  const m = new RegExp(`\\b${name}="([^"]*)"`).exec(tag);
  return m ? decodeXml(m[1] as string) : undefined;
}

function decodeXml(s: string): string {
  return s
    .replace(/&#10;/g, "\n")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCharCode(Number(n)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

export interface TestCase {
  name: string;
  classname?: string;
  status: "passed" | "failed" | "error" | "skipped";
  /** First line of the failure message. */
  message?: string;
  /** Where the failure was raised, from the traceback: file and line in the user's test. */
  file?: string;
  fileLine?: number;
  seconds?: number;
}

export interface TestResults {
  tests: number;
  failures: number;
  errors: number;
  skipped: number;
  cases: TestCase[];
}

/**
 * JUnit-style results.xml, as cocotb writes it (`<testsuites><testsuite><testcase>` with
 * `<failure message=…>` or `<error>`), and as precheck writes it.
 */
export function parseJunit(xml: string): TestResults {
  const cases: TestCase[] = [];
  const re = /<testcase\b([^>]*?)(\/>|>([\s\S]*?)<\/testcase>)/g;
  for (const m of xml.matchAll(re)) {
    const head = m[1] as string;
    const body = m[3] ?? "";
    const name = attr(head, "name") ?? "(unnamed)";
    const classname = attr(head, "classname");
    const time = attr(head, "time");
    const fail = /<(failure|error)\b([^>]*?)(?:\/>|>([\s\S]*?)<\/\1>)/.exec(body);
    const skipped = /<skipped\b/.test(body);
    const tc: TestCase = {
      name,
      ...(classname ? { classname } : {}),
      status: fail ? (fail[1] === "error" ? "error" : "failed") : skipped ? "skipped" : "passed",
      ...(time && !Number.isNaN(Number(time)) ? { seconds: Number(time) } : {}),
    };
    if (fail) {
      const message = attr(fail[2] as string, "message") ?? decodeXml(fail[3] ?? "");
      const first = message.trim().split("\n")[0];
      if (first) tc.message = first;
      const text = decodeXml(fail[3] ?? "");
      const frames = [...text.matchAll(/File "([^"]+)", line (\d+)/g)];
      const last = frames.at(-1);
      if (last) {
        tc.file = last[1] as string;
        tc.fileLine = Number(last[2]);
      }
    }
    cases.push(tc);
  }
  return {
    tests: cases.length,
    failures: cases.filter((c) => c.status === "failed").length,
    errors: cases.filter((c) => c.status === "error").length,
    skipped: cases.filter((c) => c.status === "skipped").length,
    cases,
  };
}

/** One tt_tool.py log line: `2026-11-24 06:49:06,006 - project    - ERROR    - message`. */
export interface TtLogLine {
  level: string;
  module: string;
  message: string;
  line: number;
}

export function parseTtToolLog(text: string): TtLogLine[] {
  const out: TtLogLine[] = [];
  lines(text).forEach((line, i) => {
    const m = /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d,\d+ - (\S+)\s+- (\w+)\s+- (.*)$/.exec(line);
    if (m)
      out.push({
        module: m[1] as string,
        level: m[2] as string,
        message: m[3] as string,
        line: i + 1,
      });
  });
  return out;
}

export interface DocsCheckResult {
  passed: boolean;
  /** "## Errors in info.yaml" and "## Errors in docs/info.md" items, then logged errors. */
  errors: LogFinding[];
}

/**
 * The output of `tt_tool.py --check-docs` (tt-support-tools `project_checks.py`,
 * `check_project_docs`): "Documentation check passed successfully." or Markdown lists of errors,
 * followed by whatever `Project` logs while loading the sources.
 */
export function parseDocsCheck(text: string, exitCode: number): DocsCheckResult {
  const errors: LogFinding[] = [];
  let section = "";
  lines(text).forEach((line, i) => {
    const h = /^## Errors in (.+)$/.exec(line);
    if (h) {
      section = h[1] as string;
      return;
    }
    const item = /^- (.+)$/.exec(line);
    if (item && section) {
      errors.push({ message: `${section}: ${item[1]}`, line: i + 1, count: 1 });
      return;
    }
    if (line.trim() === "") section = "";
  });
  for (const l of parseTtToolLog(text)) {
    if (l.level === "ERROR" || l.level === "CRITICAL") {
      errors.push({ message: l.message, line: l.line, count: 1 });
    }
  }
  const passed = exitCode === 0 && /Documentation check passed successfully\./.test(text);
  return { passed, errors };
}

export interface LvsResult {
  /** netgen's "Final result:" line, e.g. "Circuits match uniquely." */
  result?: string;
  /**
   * True only for "Circuits match uniquely." with no property errors. netgen 1.5.316 still writes
   * that final result when only device sizes differ, followed by "Property errors were found.";
   * TapeLoop counts that as a failure, because wrong sizes are what analog LVS must catch.
   */
  matched: boolean;
  /** netgen found devices whose properties (W, L, value, multiplier) differ between the two sides. */
  propertyErrors: boolean;
  /** Lines that report mismatches: "Netlists do not match.", "Cell pin lists are altered", … */
  problems: LogFinding[];
  line?: number;
}

/**
 * netgen's LVS comparison report (`lvs` output file; LibreLane's `lvs.netgen.rpt`). Problems are
 * the summary lines: device and net count mismatches, "Netlists do not match.", pin-list
 * alterations and failures. Per-pin and per-net table rows are counted, not listed. Property errors
 * (devices that match by connection but differ in W, L or value) fail the comparison even though
 * netgen's final result still says "Circuits match uniquely.": each differing property is a problem.
 */
export function parseNetgenLvs(text: string): LvsResult {
  let result: string | undefined;
  let line: number | undefined;
  const problems: LogFinding[] = [];
  let pinRows = 0;
  let firstPinRow = 0;
  let propertyErrors = false;
  const all = lines(text);
  all.forEach((l, i) => {
    const t = l.trim();
    if (/^Property errors were found\.?$|^There were property errors\.?$/.test(t)) {
      propertyErrors = true;
      problems.push({ message: t, line: i + 1, count: 1 });
      return;
    }
    if (/^Netlists match .*with property errors/.test(t)) {
      propertyErrors = true;
      return;
    }
    // A property error: "<class>:<device> vs. <class>:<device>:" then one indented line per
    // property, " w circuit1: 4   circuit2: 2   (delta=66.7%, cutoff=1%)".
    const dev = /^(\S+) vs\. (\S+):$/.exec(t);
    if (dev) {
      for (let j = i + 1; j < all.length && /^\s+\S+\s+circuit1:/.test(all[j] as string); j++) {
        const detail = (all[j] as string).trim().replace(/\s{2,}/g, " ");
        problems.push({ message: `${dev[1]} vs. ${dev[2]}: ${detail}`, line: j + 1, count: 1 });
      }
      return;
    }
    const f = /^Final result:\s*(.+?)\s*$/.exec(t);
    if (f) {
      result = f[1] as string;
      line = i + 1;
      return;
    }
    if (
      /^Number of (devices|nets):.*\*\*Mismatch\*\*/.test(t) ||
      /^Netlists do not match/.test(t) ||
      /altered to match|failed pin matching|^Top level cell failed/.test(t)
    ) {
      problems.push({ message: t.replace(/\s{2,}/g, " "), line: i + 1, count: 1 });
    } else if (/\|.*\*\*Mismatch\*\*/.test(t)) {
      if (pinRows++ === 0) firstPinRow = i + 1;
    }
  });
  if (pinRows > 0)
    problems.push({
      message: `${pinRows} pin or net rows marked **Mismatch**`,
      line: firstPinRow,
      count: pinRows,
    });
  const matched =
    result !== undefined && /^Circuits match uniquely\.?$/.test(result) && !propertyErrors;
  return {
    ...(result ? { result } : {}),
    matched,
    propertyErrors,
    problems,
    ...(line ? { line } : {}),
  };
}

export interface DrcResult {
  /** Total error count Magic reported, when the report has one. */
  count?: number;
  /** One per rule: the rule text, how many boxes, and the report line. */
  rules: LogFinding[];
}

/**
 * The DRC report TapeLoop's Magic script writes (eda/analog.ts), which follows the layout of
 * LibreLane's `drc.magic.rpt`: the cell name, a dashed line, then per rule its text, a dashed line
 * and one box per line, and finally `[INFO] COUNT: <n>`.
 */
export function parseMagicDrc(text: string): DrcResult {
  const rules: LogFinding[] = [];
  let count: number | undefined;
  const all = lines(text);
  let current: LogFinding | undefined;
  for (let i = 0; i < all.length; i++) {
    const l = (all[i] as string).trim();
    const c = /^\[INFO\] COUNT:\s*(\d+)/.exec(l);
    if (c) {
      count = Number(c[1]);
      current = undefined;
      continue;
    }
    if (/^-{5,}$/.test(l) || l === "" || l.startsWith("[INFO]")) continue;
    if (/^-?\d+(?:\.\d+)?(?:um)?\s+-?\d+/.test(l)) {
      if (current) current.count++;
      continue;
    }
    // A rule heading is followed by a dashed line.
    if (/^-{5,}$/.test((all[i + 1] ?? "").trim()) && i > 1) {
      current = { message: l, line: i + 1, count: 0 };
      rules.push(current);
    }
  }
  return { ...(count === undefined ? {} : { count }), rules };
}

/**
 * The PDKs CI's precheck runs "Magic DRC" on, and so the PDKs where a GDS Magic cannot read fails
 * it (tt-support-tools `precheck/precheck.py:575-579` at `53ac72e`, `"techs": ["sky130A"]`).
 */
export const PRECHECK_MAGIC_DRC_PDKS: readonly string[] = ["sky130A"];

export interface MagicReadError {
  /** Magic's line without its byte position: `Error while reading cell "<cell>": <what>`. */
  message: string;
  /** What Magic could not read, its words after the byte position. */
  detail: string;
  /** The first line it appears on, 1-based. */
  line: number;
  count: number;
}

/**
 * GDS read errors in Magic's output, with the pattern CI's precheck fails "Magic DRC" on
 * (`MAGIC_READ_ERROR`, tt-support-tools `precheck/precheck.py:55` at `53ac72e`, "Same patterns as
 * LibreLane's MagicOutputProcessor", applied at 93-97): Magic skips a shape it cannot read (a
 * layer and datatype its tech file's cifinput does not map) and still exits 0. Python's `.` is
 * `[^\n]` here, and every match counts, as `findall` does. Magic reports such a layer once per cell
 * and only when the GDS is not read read-only (`calmaLayerError`, magic 8.3.568
 * `calma/CalmaRdpt.c:1219-1244`).
 */
export function parseMagicReadErrors(text: string): MagicReadError[] {
  const out = new Map<string, MagicReadError>();
  let line = 1;
  let at = 0;
  for (const m of text.matchAll(/Error while reading cell(?![^\n]*Warning:)[^\n]*/g)) {
    for (let i = at; i < m.index; i++) if (text.charCodeAt(i) === 10) line++;
    at = m.index;
    const message = m[0].replace(/\s*\(byte position \d+\)/, "").trim();
    const detail = (
      /^Error while reading cell(?: "[^"]*")?:?\s*(.*)$/.exec(message)?.[1] ?? ""
    ).trim();
    const seen = out.get(message);
    if (seen) seen.count++;
    else out.set(message, { message, detail: detail || message, line, count: 1 });
  }
  return [...out.values()];
}

export interface SpiceResult {
  errors: LogFinding[];
  warnings: LogFinding[];
  /** `.meas` results: name to value as printed. */
  measurements: Record<string, string>;
  /** True when ngspice reported its simulation finished. */
  completed: boolean;
}

/**
 * ngspice batch output (`ngspice -b -o log`). Measurements are read only inside its
 * "Measurements for … Analysis" sections, because the memory report at the end has the same
 * `name = value` shape. "Simulation interrupted due to error!" is an error and means the run did
 * not complete.
 */
export function parseNgspice(text: string): SpiceResult {
  const errors: LogFinding[] = [];
  const warnings: LogFinding[] = [];
  const measurements: Record<string, string> = {};
  let completed = false;
  let interrupted = false;
  let inMeasurements = false;
  lines(text).forEach((l, i) => {
    const t = l.trim();
    if (/^Measurements for /.test(t)) {
      inMeasurements = true;
      return;
    }
    if (inMeasurements) {
      const meas = /^([A-Za-z_][\w.]*)\s*=\s*(\S+)/.exec(t);
      if (meas) {
        measurements[meas[1] as string] = meas[2] as string;
        return;
      }
      if (t !== "") inMeasurements = false;
    }
    if (/^Error\b|^\*\*\* ?error|Simulation interrupted due to error/i.test(t)) {
      errors.push({ message: t, line: i + 1, count: 1 });
      if (/interrupted/i.test(t)) interrupted = true;
    } else if (/^warning\b/i.test(t)) {
      warnings.push({ message: t, line: i + 1, count: 1 });
    }
    if (/^Total analysis time/i.test(t)) completed = true;
  });
  return { errors, warnings, measurements, completed: completed && !interrupted };
}
