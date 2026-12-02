// The footer (ctx.ui.setFooter): the current stage, the last harden (utilisation, worst setup slack,
// DRC count) or for analog projects the last DRC and LVS, the CI status, then Pi's usual model and
// token figures. A second line carries other extensions' statuses, as Pi's own footer does.
import { visibleWidth } from "@earendil-works/pi-tui";
import { clip, spread } from "./box.ts";
import type { FlowView } from "./flow.ts";
import { finish, type Ink } from "./ink.ts";

/** What Pi's footer shows: model, thinking level, token use and context, branch, statuses. */
export interface PiFooterInfo {
  model?: string;
  thinking?: string;
  tokensIn: number;
  tokensOut: number;
  contextPercent?: number;
  branch?: string;
  /** TapeLoop's sub-agents this session (ADR 0009), counted as the session's own tokens are. */
  subagents?: { tokensIn: number; tokensOut: number; cost: number };
  /** Statuses other extensions set with ctx.ui.setStatus. */
  statuses: string[];
}

export function tokens(n: number): string {
  if (n < 1000) return String(n);
  if (n < 10_000) return `${(n / 1000).toFixed(1)}k`;
  if (n < 1_000_000) return `${Math.round(n / 1000)}k`;
  return `${(n / 1_000_000).toFixed(1)}M`;
}

export function elapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const mm = String(Math.floor(s / 60)).padStart(2, "0");
  return `${mm}:${String(s % 60).padStart(2, "0")}`;
}

export function percent(p: number): string {
  return `${Number(p.toFixed(1))}%`;
}

export function slack(ns: number): string {
  return `${ns >= 0 ? "+" : ""}${ns.toFixed(2)} ns`;
}

/** The sum of the DRC counts a harden reports, or undefined when it reports none. */
export function drcTotal(drc: {
  magic?: number;
  klayout?: number;
  route?: number;
}): number | undefined {
  const counts = [drc.magic, drc.klayout, drc.route].filter((n): n is number => n !== undefined);
  return counts.length === 0 ? undefined : counts.reduce((a, b) => a + b, 0);
}

/** When the stage now in progress started, in ms since the epoch. */
export function runningSince(view: FlowView): number | undefined {
  const stage = view.stages.find((s) => s.status === "in-progress" && s.view.mode !== "check");
  const started =
    stage?.view.evidence && "startedAt" in stage.view.evidence
      ? stage.view.evidence.startedAt
      : undefined;
  if (started) return Date.parse(started);
  return view.running?.startedAt;
}

/** A start time as the footer shows it: local hours and minutes. */
export function clock(ms: number): string {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function current(view: FlowView, ink: Ink): string {
  const g = ink.caps.glyphs === "ascii";
  // Only a run stage runs; a check stage in progress (info without pins) is the next step.
  const running = view.stages.find((s) => s.status === "in-progress" && s.view.mode !== "check");
  if (running) {
    const since = runningSince(view);
    // When it started, not a ticking clock: the footer only changes when the project does.
    const time = since ? ` since ${clock(since)}` : "";
    return `${ink.fg("text", running.short)} ${ink.fg("warning", `${g ? "@" : "◉"} running${time}`)}`;
  }
  const failed = view.stages.find((s) => s.status === "failed" && !s.advisory);
  if (failed)
    return `${ink.fg("text", failed.short)} ${ink.fg("error", `${g ? "x" : "✗"} failed`)}`;
  if (view.ready) return ink.fg("success", `${g ? "*" : "●"} ready to submit`);
  if (view.next?.view.pinsUnnamed?.only)
    return `${ink.fg("dim", "next ")}${ink.fg("text", "pins")}`;
  if (view.next) return `${ink.fg("dim", "next ")}${ink.fg("text", view.next.short)}`;
  return ink.fg("dim", `${view.passed}/${view.total}`);
}

function layoutPart(view: FlowView, ink: Ink): string {
  const sep = ink.fg("dim", " · ");
  if (view.kind === "analog") {
    const parts: string[] = [];
    if (view.drc?.count !== undefined) {
      parts.push(
        `${ink.fg("dim", "DRC ")}${ink.fg(view.drc.count === 0 ? "text" : "error", String(view.drc.count))}`,
      );
    }
    if (view.lvs) {
      const ok = view.lvs.passed;
      parts.push(
        `${ink.fg("dim", "LVS ")}${ink.fg(ok ? "text" : "error", ok ? "match" : "mismatch")}`,
      );
    }
    return parts.length > 0 ? parts.join(sep) : ink.fg("dim", "no DRC yet");
  }
  const h = view.harden;
  if (!h) return ink.fg("dim", "no harden yet");
  const util = h.utilisationPct;
  if (!h.passed) {
    const over = util !== undefined && util > 100;
    const what = over
      ? `util ${percent(util as number)}`
      : h.failedAt
        ? `in ${h.failedAt}`
        : "failed";
    return `${ink.fg("dim", "harden ")}${ink.fg("error", `${ink.caps.glyphs === "ascii" ? "x" : "✗"} ${what}`)}`;
  }
  const parts = [
    util !== undefined
      ? `${ink.fg("dim", "util ")}${ink.fg(util > 100 ? "error" : "text", percent(util))}`
      : "",
    h.setupWorstSlackNs !== undefined
      ? ink.fg(h.setupWorstSlackNs < 0 ? "error" : "text", slack(h.setupWorstSlackNs))
      : "",
  ];
  const drc = drcTotal(h.drc);
  if (drc !== undefined)
    parts.push(`${ink.fg("dim", "DRC ")}${ink.fg(drc === 0 ? "text" : "error", String(drc))}`);
  return parts.filter(Boolean).join(sep);
}

function ciPart(view: FlowView, ink: Ink): string {
  const g = ink.caps.glyphs === "ascii";
  const ci = view.ci;
  const label = ink.fg("dim", "CI ");
  if (ci.watching) return label + ink.fg("warning", `${g ? "@" : "◉"} watching`);
  if (ci.seen === 0) return label + ink.fg("dim", "—");
  if (ci.failed > 0) return label + ink.fg("error", `${g ? "x" : "✗"} ${ci.failed} failed`);
  if (ci.passed === ci.stages)
    return label + ink.fg("success", `${g ? "*" : "●"} ${ci.passed}/${ci.stages}`);
  if (ci.stale > 0 && ci.passed === 0) return label + ink.fg("warning", `${g ? "~" : "◌"} stale`);
  return label + ink.fg("text", `${ci.passed}/${ci.stages}`);
}

/** Pi's figures, by name, for the footer's drop order. */
function piParts(pi: PiFooterInfo): Record<string, string | undefined> {
  const model = pi.model ? `${pi.model}${pi.thinking ? ` · ${pi.thinking}` : ""}` : "no model";
  const ctx = pi.contextPercent === undefined ? undefined : `${percent(pi.contextPercent)} ctx`;
  const used =
    pi.tokensIn || pi.tokensOut ? `↑${tokens(pi.tokensIn)} ↓${tokens(pi.tokensOut)}` : undefined;
  const s = pi.subagents;
  const sub =
    s && (s.tokensIn || s.tokensOut || s.cost)
      ? `sub-agents ↑${tokens(s.tokensIn)} ↓${tokens(s.tokensOut)}${s.cost > 0 ? ` $${s.cost.toFixed(2)}` : ""}`
      : undefined;
  return { branch: pi.branch, used, sub, model, ctx };
}

/**
 * The order the footer drops its parts in when the line is too short, first dropped first: Pi's
 * figures (the branch, the session's tokens, the context, the sub-agents' usage, the model), then
 * TapeLoop's (the harden's figures, then CI). The current stage stays to the last and is then cut
 * with "…" (ADR 0006, Amendments, 2026-11-27).
 */
export const FOOTER_DROP_ORDER = ["branch", "used", "ctx", "sub", "model", "layout", "ci"] as const;

export function renderFooter(
  view: FlowView | undefined,
  width: number,
  ink: Ink,
  pi: PiFooterInfo,
): string[] {
  const sep = ink.fg("dim", " · ");
  const inProject = view?.inProject && view.stages.length > 0;
  const tl: Record<string, string> = inProject
    ? { stage: current(view, ink), layout: layoutPart(view, ink), ci: ciPart(view, ink) }
    : {
        stage: view?.inProject
          ? ink.fg("warning", view.note ?? "unknown template")
          : ink.fg("dim", "no project · /new-project"),
      };
  const pp = piParts(pi);
  const dropped = new Set<string>();
  const build = () => {
    const left = ` ${["stage", "layout", "ci"]
      .filter((k) => tl[k] && !dropped.has(k))
      .map((k) => tl[k])
      .join(sep)}`;
    const right = ["branch", "used", "sub", "model", "ctx"]
      .filter((k) => pp[k] && !dropped.has(k))
      .map((k) => pp[k])
      .join(" · ");
    return { left, right: right ? ink.fg("dim", right) : "" };
  };
  let parts = build();
  for (const key of FOOTER_DROP_ORDER) {
    if (visibleWidth(parts.left) + (parts.right ? visibleWidth(parts.right) + 3 : 0) <= width)
      break;
    dropped.add(key);
    parts = build();
  }
  const lines = [spread(parts.left, parts.right ? `${parts.right} ` : "", width)];
  if (pi.statuses.length > 0) lines.push(clip(` ${pi.statuses.join(sep)}`, width));
  return finish(lines, ink);
}
