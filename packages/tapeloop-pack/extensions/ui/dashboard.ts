// The dashboard overlay (/dash, or the ui.dashboardKey shortcut, F2 by default): a rounded box, in
// the shared panel (panel.ts), with tile utilisation as a grid of
// cells, timing, DRC and LVS, test results, CI jobs by stage, readiness with its blockers and recent
// runs with their log paths, then the stage list. Selecting a stage opens its evidence from both
// sources, the full wording of what a setup stage needs, and for a classified viewer failure the
// cause and the recovery TapeLoop offers. Analog projects show their DRC, LVS, simulation and export
// results and the manual checklist instead of the digital panels.
import { visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { ANALOG_CHECKLIST, OFFER_TEXT, type StageRecord, type StageView } from "@tapeloop/shared";
import { boxNeed, card, clip, fit } from "./box.ts";
import { type FlowStage, type FlowView, runLog } from "./flow.ts";
import { drcTotal, percent, slack } from "./footer.ts";
import { finish, type Ink, type InkColor } from "./ink.ts";
import { panel } from "./panel.ts";
import type { PanelSizing } from "./panel-host.ts";
import { nodeGlyph } from "./rail.ts";
import { exportedWords } from "./renderers.ts";

export const DASH_TITLE = "Dashboard";

export interface DashState {
  selected: number;
  detail: boolean;
  scroll: number;
}

const GRID_COLS = 20;
const GRID_ROWS = 3;

/** The tile-utilisation grid: cells filled column by column to the figure, in the theme's accent, red over 100%. */
export function tileGrid(util: number | undefined, ink: Ink): string[] {
  const g = ink.caps.glyphs === "ascii";
  const [full, empty] = g ? ["#", "."] : ["■", "□"];
  const filled = util === undefined ? 0 : Math.min(GRID_COLS, Math.round((util / 100) * GRID_COLS));
  const color = util !== undefined && util > 100 ? "error" : "accent";
  return Array.from(
    { length: GRID_ROWS },
    () => ink.fg(color, full.repeat(filled)) + ink.fg("dim", empty.repeat(GRID_COLS - filled)),
  );
}

function when(rec: StageRecord): string {
  return (rec.finishedAt ?? rec.startedAt).slice(5, 16).replace("T", " ");
}

function glyphOf(view: FlowView, stage: FlowStage, ink: Ink): string {
  const [glyph, color] = nodeGlyph(
    {
      short: stage.short,
      status: stage.status,
      role: stage.role,
      advisory: stage.advisory,
      disagreement: stage.disagreement,
    },
    ink.caps.glyphs,
  );
  void view;
  return ink.fg(color, glyph);
}

function statusColor(status: string): InkColor {
  return status === "passed"
    ? "success"
    : status === "failed"
      ? "error"
      : status === "in-progress" || status === "stale"
        ? "warning"
        : "dim";
}

/** A run stage in progress is running; a check stage in progress (info without pins) is not. */
function statusWord(status: string, mode?: string): string {
  if (status === "in-progress") return mode === "check" ? "in progress" : "running";
  return status.replace("-", " ");
}

/** Label column, then text: "Tests    rtl 12 passed". */
function row(label: string, text: string, ink: Ink): string {
  return `${ink.fg("dim", label.padEnd(9))}${text}`;
}

function digitalPanels(view: FlowView, inner: number, ink: Ink): string[] {
  const h = view.harden;
  const grid = tileGrid(h?.utilisationPct, ink);
  const facts = h
    ? [
        h.utilisationPct !== undefined
          ? `${ink.fg("dim", "util ")}${ink.fg(h.utilisationPct > 100 ? "error" : "text", percent(h.utilisationPct))}${ink.fg("dim", ` of ${view.tiles ?? "the tile"}`)}`
          : ink.fg("dim", h.passed ? "util not reported" : "harden failed before placement"),
        h.setupWorstSlackNs !== undefined
          ? `${ink.fg("dim", "setup ")}${ink.fg(h.setupWorstSlackNs < 0 ? "error" : "text", slack(h.setupWorstSlackNs))}${h.holdWorstSlackNs !== undefined ? `${ink.fg("dim", " · hold ")}${ink.fg(h.holdWorstSlackNs < 0 ? "error" : "text", slack(h.holdWorstSlackNs))}` : ""}`
          : ink.fg("dim", "no timing"),
        [
          drcTotal(h.drc) !== undefined
            ? `${ink.fg("dim", "DRC ")}${ink.fg(drcTotal(h.drc) ? "error" : "text", String(drcTotal(h.drc)))}`
            : "",
          h.lvsErrors !== undefined
            ? `${ink.fg("dim", "LVS ")}${ink.fg(h.lvsErrors ? "error" : "text", String(h.lvsErrors))}`
            : "",
          h.antennaViolations !== undefined
            ? `${ink.fg("dim", "antenna ")}${ink.fg("text", String(h.antennaViolations))}`
            : "",
        ]
          .filter(Boolean)
          .join(ink.fg("dim", " · ")) || ink.fg("dim", "no DRC or LVS figures"),
      ]
    : [ink.fg("dim", "no harden yet"), ink.fg("dim", "run tt_harden, or ask the agent"), ""];
  const lines = grid.map((g, i) => `${g}   ${facts[i] ?? ""}`);
  const test = (name: string, t: FlowView["tests"]["rtl"]) => {
    if (!t) return `${ink.fg("dim", `${name} `)}${ink.fg("dim", "not run")}`;
    const bad = t.failures + t.errors;
    return `${ink.fg("dim", `${name} `)}${ink.fg(bad ? "error" : "text", `${t.tests - bad - t.skipped}/${t.tests}`)}`;
  };
  lines.push(
    "",
    row(
      "Tests",
      `${test("rtl", view.tests.rtl)}${ink.fg("dim", " · ")}${test("gl", view.tests.gl)}`,
      ink,
    ),
  );
  void inner;
  return lines;
}

function analogPanels(view: FlowView, inner: number, ink: Ink): string[] {
  const lines: string[] = [];
  const d = view.drc;
  lines.push(
    row(
      "DRC",
      d
        ? `${ink.fg(d.passed ? "text" : "error", d.count === undefined ? "no count" : `${d.count} errors`)}${exportedWords(d, ink)}${d.report ? ink.fg("dim", `  ${d.report}`) : ""}`
        : ink.fg("dim", "not run (tt_analog_drc)"),
      ink,
    ),
  );
  const l = view.lvs;
  lines.push(
    row(
      "LVS",
      l
        ? ink.fg(
            l.passed ? "text" : "error",
            l.passed ? "netlists match" : (l.result ?? "netlists differ"),
          )
        : ink.fg("dim", "not run (tt_analog_lvs)"),
      ink,
    ),
  );
  const sim = (name: string, s: FlowView["sims"]["simulation"]) =>
    s
      ? `${ink.fg("dim", `${name} `)}${ink.fg(s.passed ? "text" : "error", `${s.errors.length} errors`)}`
      : `${ink.fg("dim", `${name} not run`)}`;
  lines.push(
    row(
      "Sim",
      `${sim("pre-layout", view.sims.simulation)}${ink.fg("dim", " · ")}${sim("post-layout", view.sims.postLayout)}`,
      ink,
    ),
  );
  void inner;
  return lines;
}

/** The analog spec's manual checks, which no tool can confirm. */
function checklist(inner: number, ink: Ink): string[] {
  const lines = [ink.fg("dim", "Checklist (a person confirms these; TapeLoop cannot)")];
  const box = ink.caps.glyphs === "ascii" ? "[ ]" : "☐";
  for (const item of ANALOG_CHECKLIST) {
    const wrapped = wrapTextWithAnsi(item, Math.max(10, inner - 4));
    wrapped.forEach((w, i) => {
      lines.push(`${i === 0 ? ` ${box} ` : "    "}${w}`);
    });
  }
  return lines;
}

function ciRow(view: FlowView, ink: Ink): string {
  const withCi = view.stages.filter((s) => s.view.ci);
  if (withCi.length === 0) return row("CI", ink.fg("dim", "no CI jobs in this template"), ink);
  const parts = withCi.map((s) => {
    const sv = s.view.sources.ci;
    const st = sv?.status ?? "not-started";
    const g =
      st === "passed"
        ? "●"
        : st === "failed"
          ? "✗"
          : st === "stale"
            ? "◌"
            : st === "in-progress"
              ? "◉"
              : "○";
    const glyph =
      ink.caps.glyphs === "ascii"
        ? ({ "●": "*", "✗": "x", "◌": "~", "◉": "@", "○": "o" } as Record<string, string>)[g]
        : g;
    return `${ink.fg("text", s.short)} ${ink.fg(statusColor(st), glyph as string)}`;
  });
  const watching = view.ci.watching ? ink.fg("warning", "  watching") : "";
  return row("CI", parts.join("  ") + watching, ink);
}

/** Readiness; the list of blockers wraps under its label at `width` instead of being cut. */
function readyRow(view: FlowView, ink: Ink, width: number): string[] {
  if (view.ready)
    return [
      row(
        "Ready",
        ink.fg("success", "yes · submit on the Tiny Tapeout website when you like"),
        ink,
      ),
    ];
  const blocking = view.blockers.map((b) => b.message.split(":")[0]).join(", ");
  const text = `no · blocked by ${blocking}`;
  return wrapTextWithAnsi(text, Math.max(10, width - 9)).map((l, i) =>
    row(
      i === 0 ? "Ready" : "",
      i === 0 ? `${ink.fg("warning", "no")}${ink.fg("dim", l.slice(2))}` : ink.fg("dim", l),
      ink,
    ),
  );
}

/** Silicon art (ADR 0013): its one line, wrapped under the label. */
function artRows(view: FlowView, ink: Ink, width: number): string[] {
  if (!view.art) return [];
  const text = view.art.line.replace(/^art /, "");
  return wrapTextWithAnsi(text, Math.max(10, width - 9)).map((l, i) =>
    row(i === 0 ? "Art" : "", ink.fg(view.art?.done ? "text" : "warning", l), ink),
  );
}

/** Deep research (ADR 0014): advisory, never a gate. */
function researchRows(view: FlowView, ink: Ink, width: number): string[] {
  if (!view.research) return [];
  const colour =
    view.research.status === "done" ? "text" : view.research.status === "older" ? "warning" : "dim";
  return wrapTextWithAnsi(view.research.line, Math.max(10, width - 9)).map((l, i) =>
    row(i === 0 ? "Research" : "", ink.fg(colour, l), ink),
  );
}

function runRows(view: FlowView, ink: Ink, max: number): string[] {
  if (view.runs.length === 0) return [row("Runs", ink.fg("dim", "none yet"), ink)];
  return view.runs.slice(0, max).map((r, i) => {
    const time = `${r.stamp.slice(9, 11)}:${r.stamp.slice(11, 13)}`;
    const outcome = r.record?.outcome;
    const mark =
      outcome === "passed" ? "●" : outcome === "failed" ? "✗" : outcome === "cancelled" ? "◌" : "◉";
    const color: InkColor =
      outcome === "passed" ? "success" : outcome === "failed" ? "error" : "warning";
    const glyph =
      ink.caps.glyphs === "ascii"
        ? ({ "●": "*", "✗": "x", "◌": "~", "◉": "@" } as Record<string, string>)[mark]
        : mark;
    return row(
      i === 0 ? "Runs" : "",
      `${ink.fg("text", `${time} ${r.tool.padEnd(12)}`)} ${ink.fg(color, glyph as string)}  ${ink.fg("dim", runLog(r))}`,
      ink,
    );
  });
}

function sourceLines(stage: StageView, ink: Ink): string[] {
  const out: string[] = [];
  for (const source of ["local", "ci"] as const) {
    const sv = stage.sources[source];
    const name = source === "local" ? "local" : "CI";
    if (!sv) {
      const runs = source === "local" ? stage.local : Boolean(stage.ci);
      out.push(
        row(
          name,
          ink.fg(
            "dim",
            runs
              ? "no result yet"
              : source === "local"
                ? "runs only in CI"
                : "no CI job for this stage",
          ),
          ink,
        ),
      );
      continue;
    }
    const r = sv.record;
    const what =
      source === "ci"
        ? [
            r.evidence.job ? `${r.evidence.workflow ?? ""} ${r.evidence.job}`.trim() : "",
            r.evidence.commit ? `@${r.evidence.commit.slice(0, 7)}` : "",
          ].join(" ")
        : (r.evidence.command ?? "");
    out.push(
      row(
        name,
        `${ink.fg(statusColor(sv.status), statusWord(sv.status))}${ink.fg("dim", ` · ${when(r)} · ${what}`)}`,
        ink,
      ),
    );
    if (r.evidence.summary) out.push(row("", ink.fg("text", r.evidence.summary), ink));
    const where = source === "ci" ? r.evidence.runUrl : r.evidence.log;
    if (where) out.push(row("", ink.fg("dim", where), ink));
    for (const reason of sv.reasons) {
      if (reason !== r.evidence.summary) out.push(row("", ink.fg("warning", reason), ink));
    }
  }
  return out;
}

/** The detail view of one stage. */
export function stageDetail(view: FlowView, stage: FlowStage, inner: number, ink: Ink): string[] {
  const v = stage.view;
  const wrap = (t: string) =>
    wrapTextWithAnsi(t, Math.max(10, inner - 9)).map((l, i) =>
      i === 0 ? l : `${" ".repeat(9)}${l}`,
    );
  const out = [
    `${glyphOf(view, stage, ink)} ${ink.bold(ink.fg("text", stage.label))}${ink.fg("dim", ` · ${stage.id} · `)}${ink.fg(statusColor(stage.status), statusWord(stage.status, stage.view.mode))}${stage.advisory ? ink.fg("dim", " · advisory, never blocks") : ""}${stage.role === "setup" ? ink.fg("dim", " · repository setup") : ""}`,
    "",
  ];
  if (v.disagreement) out.push(...wrap(row("!", ink.fg("error", v.disagreement.message), ink)));
  if (v.mode === "check") {
    out.push(
      row(
        "check",
        ink.fg("text", v.evidence?.kind === "check" ? v.evidence.what : "built-in check"),
        ink,
      ),
    );
  } else {
    out.push(...sourceLines(v, ink));
  }
  if (v.mode === "check")
    for (const r of v.reasons) out.push(...wrap(row("", ink.fg("warning", r), ink)));
  for (const h of v.hints.slice(0, 3)) out.push(...wrap(row("hint", ink.fg("dim", h), ink)));
  const f = stage.id === "viewer" ? view.viewerFinding : undefined;
  // A setup stage's instruction, unless a classified failure shows the setup is not the problem.
  const setupIsCause = !f || f.cause === "pages-not-enabled" || f.cause === "unknown";
  if (stage.action && stage.status !== "passed" && setupIsCause) {
    out.push("", ...wrap(row("to do", ink.fg("text", stage.action), ink)));
  }
  if (f) {
    out.push(
      "",
      ...wrap(
        row("cause", ink.fg(f.notYourDesign ? "text" : "warning", f.cause.replace(/-/g, " ")), ink),
      ),
    );
    out.push(...wrap(row("", ink.fg("text", f.explanation), ink)));
    if (f.line)
      out.push(...wrap(row("", ink.fg("dim", `log line ${f.line}: ${f.text ?? ""}`), ink)));
    if (f.rerun) out.push(...wrap(row("re-run", ink.fg("dim", f.rerun.why), ink)));
    if (f.upstream) {
      out.push(
        ...wrap(row("upstream", ink.fg("warning", `${f.upstream.message} ${f.upstream.url}`), ink)),
      );
    } else if (f.offers.length > 0) {
      out.push(
        ...wrap(
          row(
            "offer",
            ink.fg(
              "text",
              `TapeLoop can ${f.offers.map((o) => OFFER_TEXT[o]).join(", or ")}. Ask the agent (tt_ci_recover) or run /ship; it asks before running anything.`,
            ),
            ink,
          ),
        ),
      );
    }
  }
  return out;
}

/** The stage list, one line per stage, with the selected one marked. */
function stageList(view: FlowView, selected: number, ink: Ink): string[] {
  const idW = Math.max(...view.stages.map((s) => s.short.length));
  const lblW = Math.max(...view.stages.map((s) => s.label.length));
  return view.stages.map((s, i) => {
    const mark = i === selected ? ink.fg("accent", ink.caps.glyphs === "ascii" ? ">" : "›") : " ";
    const label =
      i === selected
        ? ink.fg("accent", s.label.padEnd(lblW))
        : ink.fg("text", s.label.padEnd(lblW));
    const extra = s.disagreement
      ? ink.fg("error", "  local and CI disagree")
      : s.advisory
        ? ink.fg("dim", "  advisory")
        : s.role === "setup"
          ? ink.fg("dim", "  setup")
          : "";
    return `${mark} ${glyphOf(view, s, ink)} ${ink.fg("dim", s.short.padEnd(idW))}  ${label}  ${ink.fg(statusColor(s.status), statusWord(s.status, s.view.mode).padEnd(11))}${extra}`;
  });
}

export interface DashFrame {
  lines: string[];
  /** The index (in body lines) of the selected stage, to keep it in view. */
  focus: number;
  bodyLength: number;
}

const dashHint = (state: DashState) =>
  state.detail ? "esc back" : "↑↓ stage · enter detail · esc close";

const dashTitle = (view: FlowView) => `${DASH_TITLE}${view.title ? ` · ${view.title}` : ""}`;

function noProjectRow(view: FlowView | undefined, ink: Ink): string {
  return view?.note
    ? ink.fg("warning", view.note)
    : ink.fg("dim", "No TapeLoop project here. Start one with /new-project.");
}

/**
 * The content width the dashboard needs to show its title, full key hint and rows without cutting
 * (readiness, the stage detail and the analog checklist wrap, so they set no width).
 */
export function dashboardNeed(view: FlowView | undefined, state: DashState, ink: Ink): number {
  if (!view?.inProject || view.stages.length === 0)
    return boxNeed(DASH_TITLE, "esc close", [noProjectRow(view, ink)]);
  const panels = view.kind === "analog" ? analogPanels(view, 0, ink) : digitalPanels(view, 0, ink);
  const rows = [
    ...panels,
    ciRow(view, ink),
    ...runRows(view, ink, 4),
    ...stageList(view, state.selected, ink),
  ];
  return boxNeed(dashTitle(view), dashHint(state), rows);
}

/** The dashboard in its panel: `width` columns, at most `height` rows, padding included. */
export function dashboardPanel(
  view: FlowView | undefined,
  width: number,
  height: number,
  state: DashState,
  ink: Ink,
): DashFrame {
  let frame: DashFrame = { lines: [], focus: 0, bodyLength: 0 };
  const lines = panel(
    { width, need: dashboardNeed(view, state, ink), maxRows: height, fill: ink.fill },
    (inner) => {
      frame = renderDashboard(view, inner, height - 2, state, ink);
      return frame.lines;
    },
  );
  return { ...frame, lines };
}

/** The dashboard card at a size. Height is the most rows it may use. */
export function renderDashboard(
  view: FlowView | undefined,
  width: number,
  height: number,
  state: DashState,
  ink: Ink,
): DashFrame {
  const w = Math.max(1, width);
  const inner = Math.max(1, w - 4);
  const hint = dashHint(state);
  if (!view?.inProject || view.stages.length === 0) {
    const lines = card(ink, w, DASH_TITLE, "esc close", [noProjectRow(view, ink)]);
    return { lines: finish(lines, ink), focus: 0, bodyLength: 1 };
  }
  const body: string[] = [];
  const twoCol = inner >= 116;
  const panels =
    view.kind === "analog"
      ? analogPanels(view, twoCol ? Math.floor(inner / 2) : inner, ink)
      : digitalPanels(view, inner, ink);
  const sideBy = twoCol && view.kind !== "analog";
  const leftW = sideBy ? Math.max(...panels.map((l) => visibleWidth(l))) + 3 : 0;
  const side = [
    ciRow(view, ink),
    ...readyRow(view, ink, inner - leftW),
    ...artRows(view, ink, inner - leftW),
    ...researchRows(view, ink, inner - leftW),
    ...runRows(view, ink, 4),
  ];
  if (sideBy) {
    const n = Math.max(panels.length, side.length);
    for (let i = 0; i < n; i++)
      body.push(`${fit(panels[i] ?? "", leftW)}${clip(side[i] ?? "", inner - leftW)}`);
  } else {
    body.push(...panels, "", ...side);
  }
  body.push("");
  let focus = body.length;
  const selected = Math.max(0, Math.min(view.stages.length - 1, state.selected));
  const detailStart = body.length;
  if (state.detail) {
    body.push(...stageDetail(view, view.stages[selected] as FlowStage, inner, ink));
  } else {
    body.push(ink.fg("dim", "Stages"));
    focus = body.length + selected;
    body.push(...stageList(view, selected, ink));
    if (view.kind === "analog") body.push("", ...checklist(inner, ink));
  }
  const room = Math.max(3, height - 2);
  const maxTop = Math.max(0, body.length - room);
  let top: number;
  if (state.detail) {
    // Open the detail at its first line; PgUp/PgDn move from there.
    top = Math.max(0, Math.min(maxTop, Math.min(detailStart, maxTop) + state.scroll));
  } else {
    top = Math.max(0, Math.min(state.scroll, maxTop));
    if (focus >= top + room) top = focus - room + 1;
    if (focus < top) top = focus;
  }
  const shown = body.slice(top, top + room);
  const more = body.length > room ? ` ${top + shown.length}/${body.length} ` : "";
  const lines = card(
    ink,
    w,
    dashTitle(view),
    // When the keys do not fit beside the title, keep at least the way out.
    [
      `${more}${hint}`,
      `${more}${state.detail ? "esc back" : "esc close"}`,
      state.detail ? "esc back" : "esc close",
    ],
    shown,
  );
  return { lines: finish(lines, ink), focus, bodyLength: body.length };
}

/**
 * The dashboard's size: as wide as its content needs and most of the screen's width, as tall as
 * the room (panel-host.ts). Below 40 by 10 it says it needs more room.
 */
export function dashboardSizing(
  view: () => FlowView | undefined,
  state: DashState,
  ink: () => Ink,
): PanelSizing {
  return {
    want: (screen) => ({
      width: Math.max(dashboardNeed(view(), state, ink()) + 4, Math.floor(screen.width * 0.94)),
    }),
    min: { width: 40, height: 10 },
  };
}
