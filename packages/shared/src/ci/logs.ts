/**
 * Failed-step logs from `gh run view <run> --job <id> --attempt <n> --log-failed`.
 *
 * gh prints one line per log line as `<job>\t<step>\t<timestamp> <text>`. tt-gds-action's steps
 * are composite actions, so a whole job is often one step; the runner marks each sub-step with
 * `##[start-action display=<name>;id=<id>]` and `##[end-action id=<id>;outcome=<outcome>;…]`,
 * which is how TapeLoop names the part that failed. (The `--attempt` flag matters: without it gh
 * returns the run's latest attempt even for a job of an earlier one; seen 2026-11-24, gh 2.105.0.)
 */

export interface LogLine {
  /** 1-based line number in the saved log file. */
  line: number;
  job: string;
  step: string;
  /** The text without gh's prefix and the runner's timestamp. */
  text: string;
}

const TIMESTAMP = /^\uFEFF?\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z ?/;

export function parseLog(log: string): LogLine[] {
  const out: LogLine[] = [];
  let job = "";
  let step = "";
  log.split("\n").forEach((raw, i) => {
    if (raw === "" && i === log.split("\n").length - 1) return;
    const parts = raw.split("\t");
    let text = raw;
    if (parts.length >= 3) {
      job = parts[0] as string;
      step = parts[1] as string;
      text = parts.slice(2).join("\t");
    }
    out.push({ line: i + 1, job, step, text: text.replace(TIMESTAMP, "") });
  });
  return out;
}

/** A finding in a log, cited by line. */
export interface LogItem {
  line: number;
  text: string;
}

export interface FailedLogSummary {
  /** Steps gh reported as failed, in order. */
  steps: string[];
  /** Composite sub-steps whose outcome was failure, in order. */
  failedParts: string[];
  /** The lines that say what went wrong, most specific first, at most `limit`. */
  items: LogItem[];
}

const START_ACTION = /^##\[start-action display=(.*);id=([^;\]]+)\]$/;
const END_ACTION = /^##\[end-action id=([^;\]]+);outcome=([a-z]+)/;
const EXIT_CODE = /^##\[error\]Process completed with exit code \d+\.?$/;

/** Removes ANSI colour codes. */
function plain(text: string): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: ANSI escapes are control characters
  return text.replace(/\u001b\[[0-9;]*m|\^\[\[[0-9;]*m/g, "");
}

/** Summarises a failed-step log: the failed parts and the lines that say why. */
export function summarizeFailedLog(log: string, limit = 8): FailedLogSummary {
  const lines = parseLog(log);
  const steps: string[] = [];
  const display = new Map<string, string>();
  const failedParts: string[] = [];
  const specific: LogItem[] = [];
  const errors: LogItem[] = [];
  let exitLine: LogItem | undefined;
  let inErrorsBlock = false;
  for (const l of lines) {
    if (l.step && !steps.includes(l.step)) steps.push(l.step);
    const text = plain(l.text).trimEnd();
    const start = START_ACTION.exec(text);
    if (start) {
      display.set(start[2] as string, start[1] as string);
      continue;
    }
    const end = END_ACTION.exec(text);
    if (end) {
      if (end[2] === "failure") {
        const name = display.get(end[1] as string) ?? (end[1] as string);
        if (!failedParts.includes(name)) failedParts.push(name);
      }
      continue;
    }
    if (EXIT_CODE.test(text)) {
      exitLine ??= { line: l.line, text: text.replace("##[error]", "") };
      continue;
    }
    if (text.startsWith("##[error]")) {
      errors.push({ line: l.line, text: text.slice("##[error]".length) });
      continue;
    }
    // tt_tool.py --check-docs: "## Errors in docs/info.md" then "- <problem>" lines.
    if (/^## Errors in /.test(text)) {
      inErrorsBlock = true;
      specific.push({ line: l.line, text: text.replace(/^## /, "") });
      continue;
    }
    if (inErrorsBlock) {
      if (/^- /.test(text)) {
        specific.push({ line: l.line, text: text.slice(2) });
        continue;
      }
      if (text.trim() !== "") inErrorsBlock = false;
    }
    // tt-support-tools' logging: "<date> - project    - ERROR    - <message>".
    const tt = /\s-\s+ERROR\s+-\s+(.*)$/.exec(text);
    if (tt) {
      specific.push({ line: l.line, text: tt[1] as string });
      continue;
    }
    // precheck.py's failure table: "| Magic DRC | ❌ Fail: Magic DRC failed |".
    const pre = /^\|\s*([^|]+?)\s*\|\s*❌\s*Fail:\s*(.*?)\s*\|$/.exec(text);
    if (pre) {
      specific.push({ line: l.line, text: `precheck ${pre[1]}: ${pre[2]}` });
      continue;
    }
    // cocotb's summary table marks failed tests with FAIL.
    if (/^\*\*\s+\S+\s+FAIL\s/.test(text)) specific.push({ line: l.line, text: text.trim() });
  }
  const seen = new Set<string>();
  const items = [...specific, ...errors, ...(exitLine ? [exitLine] : [])].filter((it) => {
    if (seen.has(it.text)) return false;
    seen.add(it.text);
    return true;
  });
  return { steps, failedParts, items: items.slice(0, limit) };
}

/** One precheck check's result. */
export interface PrecheckCheck {
  name: string;
  passed: boolean;
  message?: string;
}

/**
 * The results table precheck.py prints when it fails ("Markdown report:" and one
 * `| <check> | ✅ |` or `| <check> | ❌ Fail: <reason> |` row per check). Undefined when the log
 * has no table, which means precheck failed before its checks ran.
 */
export function precheckFromLog(log: string): PrecheckCheck[] | undefined {
  const rows: PrecheckCheck[] = [];
  for (const l of parseLog(log)) {
    const m = /^\|\s*([^|]+?)\s*\|\s*(✅|❌\s*Fail:\s*(.*?))\s*\|$/.exec(plain(l.text).trimEnd());
    if (!m || m[1] === "Check") continue;
    rows.push(
      m[2] === "✅"
        ? { name: m[1] as string, passed: true }
        : { name: m[1] as string, passed: false, message: m[3] ?? "" },
    );
  }
  return rows.length > 0 ? rows : undefined;
}

function xmlUnescape(s: string): string {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

/** precheck's `results.xml` (JUnit) from the precheck_reports artifact. */
export function precheckFromXml(xml: string): PrecheckCheck[] {
  const out: PrecheckCheck[] = [];
  const re = /<testcase\s+name="([^"]*)"[^>]*?(\/>|>([\s\S]*?)<\/testcase>)/g;
  for (const m of xml.matchAll(re)) {
    const name = xmlUnescape(m[1] as string);
    const body = m[3] ?? "";
    const err = /<(?:error|failure)\s+message="([^"]*)"/.exec(body);
    out.push(
      err
        ? { name, passed: false, message: xmlUnescape(err[1] as string) }
        : { name, passed: true },
    );
  }
  return out;
}
