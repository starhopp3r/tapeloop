// Compact rows for every tt_ tool, local and CI: one line while collapsed ("▸ tt_test  12 passed ·
// 0 failed · 4.1 s"), the summary table when expanded (Pi's expand key, or in an open activity group), and for long runs a
// progress line under the header while they stream.
//
// The row is drawn by the result slot. Pi draws the call slot first, so until the first partial
// result arrives the call slot shows the tool's name; afterwards it is empty and the result slot
// draws the header itself, so the header and the outcome share one line as in the mock.
import type {
  AgentToolResult,
  ExtensionAPI,
  Theme,
  ToolRenderers,
} from "@earendil-works/pi-coding-agent";
import {
  type Component,
  Container,
  stripTerminalSequences,
  truncateToWidth,
  visibleWidth,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import type {
  DocsSummary,
  DrcSummary,
  HardenSummary,
  LintSummary,
  LvsSummary,
  SimSummary,
  TestSummary,
} from "@tapeloop/shared";
import type { UiCaps } from "./caps.ts";
import { drcTotal, elapsed, percent, slack } from "./footer.ts";
import { type Ink, ink as makeInk } from "./ink.ts";

/** What the chip tools put in details (extensions/eda/run-tool.ts, ChipToolDetails). */
interface ChipDetails {
  tool?: string;
  status?:
    | "running"
    | "passed"
    | "failed"
    | "unjudged"
    | "cancelled"
    | "blocked"
    | "ok"
    | "timeout";
  stage?: string;
  run?: string;
  progress?: string;
  headline?: string;
  summary?: unknown;
}

/** What the CI tools put in details (extensions/ci/tools.ts, CiToolDetails). */
interface CiDetails {
  /** tt_status (extensions/core/tt-status.ts, TtStatusDetails). */
  stages?: { id: string; status: string }[];
  ready?: boolean;
  commit?: string;
  jobs?: { workflow: string; job: string; outcome: string }[];
  recorded?: string[];
  viewer?: { cause: string; offers: string[]; upstream?: string }[];
  files?: string[];
}

type RenderContext = Parameters<NonNullable<ToolRenderers["renderCall"]>>[2];

interface RowState {
  hasResult?: boolean;
  startedAt?: number;
  timer?: ReturnType<typeof setInterval>;
}

/** A parsed progress line: "Harden: step 31 of 74, OpenROAD.DetailedRouting". */
export interface Progress {
  step?: number;
  total?: number;
  what: string;
}

/** "OpenROAD.DetailedRouting" → "detailed routing"; "OpenROAD.STAMidPNR-1" → "STA mid PNR 1". */
export function humanStep(id: string): string {
  const name = id.includes(".") ? id.slice(id.lastIndexOf(".") + 1) : id;
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .replace(/[-_]/g, " ")
    .split(" ")
    .filter(Boolean)
    .map((w) => (w.length > 1 && w === w.toUpperCase() ? w : w.toLowerCase()))
    .join(" ");
}

export function parseProgress(text: string | undefined): Progress | undefined {
  if (!text) return undefined;
  const m = /^[A-Za-z -]+: step (\d+)(?: of (\d+))?, (.+)$/.exec(text);
  if (m) {
    return {
      step: Number(m[1]),
      ...(m[2] ? { total: Number(m[2]) } : {}),
      what: humanStep(m[3] as string),
    };
  }
  return { what: text.replace(/^[A-Za-z][A-Za-z -]*: /, "") };
}

/** The bar under a long run: filled to step / total, with the percentage. */
export function progressBar(p: Progress, width: number, ink: Ink): string | undefined {
  if (!p.step || !p.total) return undefined;
  const frac = Math.max(0, Math.min(1, p.step / p.total));
  const n = Math.max(8, Math.min(28, width - 12));
  const filled = Math.round(frac * n);
  const [solid, dotted] = ink.caps.glyphs === "ascii" ? ["=", "-"] : ["━", "┄"];
  return `${ink.fg("warning", solid.repeat(filled))}${ink.fg("dim", dotted.repeat(n - filled))}  ${ink.fg("dim", `${Math.round(frac * 100)}%`)}`;
}

function seconds(ms: number | undefined): string | undefined {
  if (ms === undefined) return undefined;
  return ms < 60_000 ? `${(ms / 1000).toFixed(1)} s` : elapsed(ms);
}

function testLine(s: TestSummary, ink: Ink): string {
  const passed = s.tests - s.failures - s.errors - s.skipped;
  const bad = s.failures + s.errors;
  return `${ink.fg(bad > 0 ? "error" : "text", `${passed} passed`)}${ink.fg("dim", ` · ${bad} failed`)}`;
}

/** The one-line outcome after the tool's name. */
/** "1 error", "2 errors". */
function count(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? "" : "s"}`;
}

/**
 * After the DRC count of a .mag: what the exported GDS, CI's view, gave, or that it is not exported
 * yet (ADR 0004, Amendments, 2026-12-05, "the exported GDS"). Nothing for a GDS-only layout.
 */
export function exportedWords(d: DrcSummary, ink: Ink): string {
  const e = d.exported;
  if (!e) return d.file?.endsWith(".mag") ? ink.fg("dim", " · export not checked") : "";
  if (e.passed) return ink.fg("dim", " · export clean");
  const what = e.problems.some((p) => p.message.startsWith("Magic could not read the GDS"))
    ? "unreadable shapes"
    : e.count
      ? count(e.count, "DRC error")
      : "failed";
  return ink.fg("dim", " · ") + ink.fg("error", `export ${what}`);
}

export function outcomeText(name: string, details: ChipDetails & CiDetails, ink: Ink): string {
  const s = details.summary as Record<string, unknown> | undefined;
  const g = ink.caps.glyphs === "ascii";
  if (details.status === "blocked")
    return ink.fg("warning", `blocked · ${details.headline ?? "needs setup"}`);
  if (details.status === "cancelled") return ink.fg("warning", "cancelled");
  if (details.status === "timeout") return ink.fg("warning", "stopped waiting; the runs carry on");
  if (name === "tt_status" && details.stages) {
    const before = details.stages.filter((st) => st.id !== "submit");
    const passed = before.filter((st) => st.status === "passed").length;
    const failed = before.filter((st) => st.status === "failed").length;
    const head = `${passed} of ${before.length} passed`;
    if (details.ready) return ink.fg("success", `${g ? "*" : "●"} ready to submit`);
    return ink.fg("text", head) + (failed ? ink.fg("error", ` · ${failed} failed`) : "");
  }
  if (name.startsWith("tt_ci_") && details.jobs) {
    const failed = details.jobs.filter((j) => j.outcome === "failed").length;
    const passed = details.jobs.filter((j) => j.outcome === "passed").length;
    const running = details.jobs.length - failed - passed;
    const parts = [
      passed ? ink.fg("success", `${passed} passed`) : "",
      failed ? ink.fg("error", `${failed} failed`) : "",
      running ? ink.fg("warning", `${running} running`) : "",
    ].filter(Boolean);
    if (details.jobs.length === 0) return ink.fg("dim", "no runs");
    return parts.join(ink.fg("dim", " · "));
  }
  if (!s || typeof s !== "object") {
    const head = details.headline ?? (details.status === "ok" ? "done" : (details.status ?? ""));
    return ink.fg(details.status === "failed" ? "error" : "dim", head);
  }
  if (name === "tt_harden") {
    const h = s as unknown as HardenSummary;
    if (!h.passed) {
      const over = h.utilisationPct !== undefined && h.utilisationPct > 100;
      return ink.fg(
        "error",
        over
          ? `failed · utilisation ${percent(h.utilisationPct as number)}`
          : `failed${h.failedAt ? ` in ${h.failedAt}` : ""}`,
      );
    }
    const parts = [
      h.utilisationPct !== undefined ? `${percent(h.utilisationPct)} util` : "",
      h.setupWorstSlackNs !== undefined ? `${slack(h.setupWorstSlackNs)} slack` : "",
      drcTotal(h.drc) !== undefined ? `DRC ${drcTotal(h.drc)}` : "",
    ].filter(Boolean);
    return ink.fg("success", `${g ? "*" : "●"} `) + ink.fg("text", parts.join(" · "));
  }
  if (name === "tt_test" || name === "tt_gl_test")
    return testLine(s as unknown as TestSummary, ink);
  if (name === "tt_lint") {
    const l = s as unknown as LintSummary;
    return (
      ink.fg(l.errors > 0 ? "error" : "text", count(l.errors, "error")) +
      ink.fg("dim", ` · ${count(l.warnings, "warning")}`)
    );
  }
  if (name === "tt_docs_check") {
    const d = s as unknown as DocsSummary;
    return d.passed
      ? ink.fg("success", "docs check passed")
      : ink.fg("error", count(d.errors.length, "problem"));
  }
  if (name === "tt_analog_drc") {
    const d = s as unknown as DrcSummary;
    return (
      ink.fg(
        d.passed ? "text" : "error",
        d.count === undefined ? "no DRC count" : count(d.count, "DRC error"),
      ) + exportedWords(d, ink)
    );
  }
  if (name === "tt_analog_lvs") {
    const l = s as unknown as LvsSummary;
    return ink.fg(
      l.passed ? "success" : "error",
      l.passed ? "netlists match" : (l.result ?? "netlists differ"),
    );
  }
  if (name === "tt_analog_sim") {
    const m = s as unknown as SimSummary;
    const judged = m.judgements ?? [];
    const inside = judged.filter((j) => j.verdict === "inside").length;
    const note = m.recorded === false ? " · not recorded" : "";
    if (m.verdict === "not judged")
      return ink.fg("warning", "ran, not judged") + ink.fg("dim", `${note}`);
    return (
      ink.fg(m.passed ? "success" : "error", `${inside} of ${judged.length} inside limits`) +
      ink.fg("dim", `${m.errors.length ? ` · ${m.errors.length} errors` : ""}${note}`)
    );
  }
  const passed = (s as { passed?: unknown }).passed;
  return ink.fg(
    passed === false ? "error" : "text",
    details.headline ?? (passed ? "passed" : "done"),
  );
}

function kv(rows: [string, string | number | undefined][], ink: Ink): string[] {
  const shown = rows.filter(
    (r): r is [string, string | number] => r[1] !== undefined && r[1] !== "",
  );
  const w = Math.max(0, ...shown.map(([k]) => k.length));
  return shown.map(([k, v]) => `${ink.fg("dim", k.padEnd(w))}  ${ink.fg("text", String(v))}`);
}

/** The summary table shown when the row is expanded. */
export function summaryTable(name: string, details: ChipDetails & CiDetails, ink: Ink): string[] {
  const s = details.summary as Record<string, unknown> | undefined;
  const out: string[] = [];
  if (name === "tt_harden" && s) {
    const h = s as unknown as HardenSummary;
    out.push(
      ...kv(
        [
          ["utilisation", h.utilisationPct === undefined ? undefined : percent(h.utilisationPct)],
          ["cells", h.cells],
          [
            "setup slack",
            h.setupWorstSlackNs === undefined ? undefined : slack(h.setupWorstSlackNs),
          ],
          ["hold slack", h.holdWorstSlackNs === undefined ? undefined : slack(h.holdWorstSlackNs)],
          [
            "violations",
            h.setupViolations === undefined
              ? undefined
              : `${h.setupViolations} setup · ${h.holdViolations ?? 0} hold`,
          ],
          [
            "DRC",
            [
              h.drc.magic !== undefined ? `Magic ${h.drc.magic}` : "",
              h.drc.klayout !== undefined ? `KLayout ${h.drc.klayout}` : "",
              h.drc.route !== undefined ? `router ${h.drc.route}` : "",
            ]
              .filter(Boolean)
              .join(" · "),
          ],
          ["LVS errors", h.lvsErrors],
          ["antenna", h.antennaViolations],
          ["GDS", h.gds],
          ["netlist", h.gateLevelNetlist],
          ["stopped in", h.failedAt],
        ],
        ink,
      ),
    );
    for (const e of [...h.errors, ...h.warnings].slice(0, 6)) {
      out.push(
        `${ink.fg(h.errors.includes(e) ? "error" : "warning", "•")} ${e.message}${e.at ? ink.fg("dim", `  ${e.at.path}:${e.at.line}`) : ""}`,
      );
    }
  } else if ((name === "tt_test" || name === "tt_gl_test") && s) {
    const t = s as unknown as TestSummary;
    out.push(
      ...kv(
        [
          ["tests", t.tests],
          ["failures", t.failures],
          ["errors", t.errors],
          ["skipped", t.skipped],
          [
            "simulator",
            t.simulator.mode === "docker"
              ? `container ${t.simulator.image ?? ""}`.trim()
              : "Icarus Verilog (local)",
          ],
          ["results", t.results],
          ["waveform", t.waveform],
        ],
        ink,
      ),
    );
    for (const f of t.failed.slice(0, 5))
      out.push(
        `${ink.fg("error", "✗")} ${f.name}${f.message ? ink.fg("dim", `: ${f.message}`) : ""}`,
      );
  } else if (name === "tt_status" && details.stages) {
    out.push(
      ...kv(
        details.stages.map((st) => [st.id, st.status.replace("-", " ")]),
        ink,
      ),
    );
  } else if (details.jobs) {
    const w = Math.max(...details.jobs.map((j) => `${j.workflow} ${j.job}`.length), 0);
    for (const j of details.jobs) {
      const color =
        j.outcome === "passed" ? "success" : j.outcome === "failed" ? "error" : "warning";
      out.push(`${ink.fg("dim", `${j.workflow} ${j.job}`.padEnd(w))}  ${ink.fg(color, j.outcome)}`);
    }
    if (details.recorded?.length)
      out.push(ink.fg("dim", `recorded as evidence: ${details.recorded.join(", ")}`));
    for (const v of details.viewer ?? []) {
      out.push(
        `${ink.fg("warning", "viewer")} ${v.cause}${v.offers.length ? ink.fg("dim", ` · offers ${v.offers.join(", ")}`) : ""}`,
      );
    }
  } else if (s) {
    for (const [k, v] of Object.entries(s)) {
      if (typeof v === "string" || typeof v === "number" || typeof v === "boolean")
        out.push(...kv([[k, String(v)]], ink));
      else if (Array.isArray(v)) out.push(...kv([[k, `${v.length} items`]], ink));
    }
  }
  if (details.run) out.push(...kv([["logs", details.run]], ink));
  if (details.files?.length) out.push(...details.files.slice(0, 6).map((f) => ink.fg("dim", f)));
  return out;
}

// ---------------------------------------------------------------------------------------------
// Wrapping: a line too wide for the terminal continues under its own indent, broken between fields
// before it is broken inside one.

/** Where a line may break between fields: after " · ", ", ", "; " or a gap of two or more spaces. */
const FIELD_BREAK = / · |, |; | {2,}/g;
/** An escape sequence at the start of a string: CSI (colours) or OSC (links), as Ink writes them. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: matching escape sequences is the point.
const ESCAPE = /^(?:\x1b\[[0-9;:?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\))/;

/**
 * Inserts a newline before each plain-text position in `cuts` and drops the spaces that end a line
 * there, keeping escape sequences whole.
 */
function cutAt(line: string, plain: string, cuts: readonly number[]): string {
  const drop = new Set<number>();
  for (const c of cuts) for (let k = c - 1; k >= 0 && plain[k] === " "; k--) drop.add(k);
  let out = "";
  let at = 0;
  let next = 0;
  for (let i = 0; i < line.length; ) {
    const esc = ESCAPE.exec(line.slice(i, i + 256));
    if (esc) {
      out += esc[0];
      i += esc[0].length;
      continue;
    }
    if (next < cuts.length && at === cuts[next]) {
      out += "\n";
      next++;
    }
    if (!drop.has(at)) out += line[i];
    i++;
    at++;
  }
  return out;
}

/** Drops the first `n` visible characters of a line (its leading spaces), keeping its escapes. */
function dropLead(line: string, n: number): string {
  let out = "";
  let dropped = 0;
  for (let i = 0; i < line.length; ) {
    const esc = ESCAPE.exec(line.slice(i, i + 256));
    if (esc) {
      out += esc[0];
      i += esc[0].length;
    } else if (dropped < n) {
      dropped++;
      i++;
    } else {
      out += line.slice(i);
      break;
    }
  }
  return out;
}

/**
 * Where each line of `text` ends, for lines of at most `room` columns. A line ends between fields
 * when the field after the break then fits whole on the next line; otherwise (the next field is
 * split whichever way) it is filled to the last word that fits; a word wider than a line (a long
 * path) is cut where the line is full.
 */
function lineBreaks(text: string, room: number): number[] {
  const fields = [...text.matchAll(FIELD_BREAK)]
    .map((m) => (m.index ?? 0) + m[0].length)
    .filter((b) => b > 0 && b < text.length);
  const width = (from: number, to: number) => visibleWidth(text.slice(from, to).trimEnd());
  const cuts: number[] = [];
  let pos = 0;
  while (width(pos, text.length) > room) {
    // The furthest end that fits.
    let limit = pos + 1;
    while (limit < text.length && width(pos, limit + 1) <= room) limit++;
    const field = fields.filter((b) => b > pos && b <= limit && width(pos, b) <= room).at(-1);
    let cut: number | undefined;
    if (field !== undefined) {
      const after = fields.find((b) => b > field) ?? text.length;
      if (width(field, after) <= room) cut = field;
    }
    if (cut === undefined) {
      for (let i = limit; i > pos; i--) {
        if (text[i - 1] === " " && text[i] !== " ") {
          cut = i;
          break;
        }
      }
    }
    // A text that ends in spaces past the limit fits once they are dropped.
    if (cut === undefined && text.slice(limit).trim() === "") break;
    cut ??= limit;
    cuts.push(cut);
    pos = cut;
  }
  return cuts;
}

/**
 * One line of a chip row, fitted to `width`: when too wide, it is wrapped so every continuation
 * line keeps the line's own indent, breaking between fields (FIELD_BREAK) where that keeps the next
 * field whole, then between words, and inside a word (a long path) only when nothing else fits.
 * Never wider than `width`; colours carry over to the continuation lines.
 */
export function wrapIndented(line: string, width: number): string[] {
  if (width <= 0) return [""];
  if (visibleWidth(line) <= width) return [line];
  const plain = stripTerminalSequences(line);
  const lead = plain.length - plain.replace(/^ +/, "").length;
  // A very deep indent in a very narrow terminal gives way, so some text still fits.
  const indent = Math.min(lead, Math.max(0, width - 12));
  const room = width - indent;
  const text = plain.slice(lead);
  const pad = " ".repeat(indent);
  // Every piece fits; wrapping at `room` only carries the colours over to the next line.
  return wrapTextWithAnsi(cutAt(dropLead(line, lead), text, lineBreaks(text, room)), room).map(
    (l) => {
      // biome-ignore lint/suspicious/noControlCharactersInRegex: matching escape sequences is the point.
      const out = `${pad}${l.replace(/ +((?:\x1b\[[0-9;:]*m)*)$/, "$1")}`;
      return visibleWidth(out) > width ? truncateToWidth(out, width, "") : out;
    },
  );
}

/** A chip row's lines, each wrapped under its own indent at the width it is drawn at. */
export class IndentedLines implements Component {
  private readonly lines: readonly string[];
  private cache: { width: number; out: string[] } | undefined;
  constructor(lines: readonly string[]) {
    this.lines = lines;
  }
  render(width: number): string[] {
    if (this.cache?.width !== width)
      this.cache = { width, out: this.lines.flatMap((l) => wrapIndented(l, width)) };
    return this.cache.out;
  }
  invalidate(): void {
    this.cache = undefined;
  }
}

const RUNNING_TOOLS = new Set(["tt_harden", "tt_lint", "tt_test", "tt_gl_test", "tt_ci_watch"]);

function nameOf(toolName: string, details: { tool?: string } | undefined): string {
  return details?.tool?.startsWith("tt_") ? details.tool : toolName;
}

export function chipRenderers(toolName: string, caps: UiCaps): ToolRenderers {
  const header = (theme: Theme, open: boolean, name: string) => {
    const k = makeInk(theme, caps);
    const arrow = caps.glyphs === "ascii" ? (open ? "v" : ">") : open ? "▾" : "▸";
    return `${k.fg("dim", arrow)} ${k.bold(k.fg("accent", name))}`;
  };
  return {
    renderShell: "self",
    renderCall(args: unknown, theme: Theme, context: RenderContext) {
      const state = context.state as RowState;
      if (state.hasResult) return new Container();
      const k = makeInk(theme, caps);
      const a = args as Record<string, unknown> | undefined;
      const arg =
        typeof a?.commit === "string"
          ? a.commit
          : typeof a?.testbench === "string"
            ? a.testbench
            : "";
      const pad = " ".repeat(context.outputPad);
      return new IndentedLines([
        `${pad}${header(theme, true, toolName)}${arg ? k.fg("dim", `  ${arg}`) : ""}${k.fg("dim", "  starting")}`,
      ]);
    },
    renderResult(result: AgentToolResult<unknown>, options, theme: Theme, context: RenderContext) {
      const k = makeInk(theme, caps);
      const state = context.state as RowState;
      if (!state.hasResult) {
        state.hasResult = true;
        queueMicrotask(() => context.invalidate());
      }
      state.startedAt ??= Date.now();
      const details = (result.details ?? {}) as ChipDetails & CiDetails;
      const name = nameOf(toolName, details);
      const pad = " ".repeat(context.outputPad);
      const running = options.isPartial;
      if (running && !state.timer && RUNNING_TOOLS.has(name)) {
        state.timer = setInterval(() => context.invalidate(), 1000);
        state.timer.unref?.();
      }
      if (!running && state.timer) {
        clearInterval(state.timer);
        delete state.timer;
      }
      const head = header(theme, running || options.expanded, name);
      const lines: string[] = [];
      if (running) {
        const p = parseProgress(
          details.progress ??
            (result.content[0]?.type === "text" ? result.content[0].text : undefined),
        );
        lines.push(
          `${head}  ${k.fg("warning", `running · ${elapsed(Date.now() - state.startedAt)}`)}`,
        );
        if (p) {
          const step = p.step ? `step ${p.step}${p.total ? `/${p.total}` : ""}  ` : "";
          lines.push(`    ${k.fg("dim", `${step}${p.what}`)}`);
          const bar = progressBar(p, 40, k);
          if (bar) lines.push(`    ${bar}`);
        }
      } else {
        const time = seconds(context.durationMs);
        const outcome = outcomeText(name, details, k);
        lines.push(`${head}  ${outcome}${time ? k.fg("dim", ` · ${time}`) : ""}`);
        if (options.expanded) {
          const table = summaryTable(name, details, k);
          if (table.length > 0) lines.push(...table.map((l) => `    ${l}`));
          else {
            const text = result.content.find((c) => c.type === "text");
            if (text?.type === "text")
              lines.push(
                ...text.text
                  .split("\n")
                  .slice(0, 20)
                  .map((l) => `    ${k.fg("dim", l)}`),
              );
          }
        } else if (details.status === "blocked" || context.isError) {
          const text = result.content.find((c) => c.type === "text");
          const first = text?.type === "text" ? text.text.split("\n").slice(1, 3) : [];
          lines.push(...first.filter(Boolean).map((l) => `    ${k.fg("dim", l)}`));
        }
      }
      return new IndentedLines(lines.map((l) => `${pad}${l}`));
    },
  };
}

/** The tool names TapeLoop draws: every tt_ tool. */
export function isTapeloopTool(name: string): boolean {
  return /^tt_[a-z_]+$/.test(name);
}

export function registerToolRenderers(pi: ExtensionAPI, caps: UiCaps): void {
  pi.registerToolRenderer((toolName, next) => {
    if (!isTapeloopTool(toolName)) return next();
    return chipRenderers(toolName, caps);
  });
}

/** For tests: the visible width of the widest line. */
export function widest(lines: readonly string[]): number {
  return Math.max(0, ...lines.map((l) => visibleWidth(l)));
}
