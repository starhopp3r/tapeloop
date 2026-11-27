// biome-ignore-all lint/suspicious/noControlCharactersInRegex: these tests match terminal escape sequences.
// Snapshots of every UI component (banner, compact header, rail, footer, dashboard, pin planner) at
// widths 50, 60, 80 and 100, in both TapeLoop themes and at each colour depth, for all four
// templates and every state in ui-states.ts.
//
// Each component and template has one text snapshot: per case, the plain text and a short hash of
// the exact ANSI output for each theme and depth, so any change to text or colour fails. A few
// representative cases are also kept as raw ANSI (.ans) files to `cat` in a terminal.
import { createHash } from "node:crypto";
import { join } from "node:path";
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { detectProject, loadTemplates, projectStatus } from "@tapeloop/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isolateGit, tempDir } from "../../shared/test/helpers.ts";
import { compactHeader, renderBanner } from "../extensions/ui/banner.ts";
import type { ColorDepth, UiCaps } from "../extensions/ui/caps.ts";
import { dashboardNeed, dashboardPanel, renderDashboard } from "../extensions/ui/dashboard.ts";
import { type FlowView, flowView } from "../extensions/ui/flow.ts";
import { type PiFooterInfo, renderFooter } from "../extensions/ui/footer.ts";
import { type Ink, ink } from "../extensions/ui/ink.ts";
import { pinsNeed, pinsPanel, readPinPlan, renderPins } from "../extensions/ui/pins.ts";
import { renderRail } from "../extensions/ui/rail.ts";
import { loadTheme, THEME_NAMES, type ThemeName } from "../extensions/ui/themes.ts";
import { boxProblems } from "./box-geometry.ts";
import { panelProblems } from "./panel-geometry.ts";
import { buildState, TEMPLATE_IDS, UI_STATES, type UiState } from "./ui-states.ts";

const WIDTHS = [50, 60, 80, 100] as const;
const DEPTHS: readonly ColorDepth[] = ["truecolor", "256", "none"];
// The footer shows when a running stage started, in local time: pin the zone so snapshots agree.
process.env.TZ = "UTC";
const PI: PiFooterInfo = {
  model: "claude-opus-5-5",
  thinking: "medium",
  tokensIn: 18_400,
  tokensOut: 2_150,
  contextPercent: 9.2,
  branch: "main",
  statuses: [],
};

const tmp = tempDir("tapeloop-ui-snap-");
let restoreGit: () => void;
const views = new Map<string, FlowView>();
const dirs = new Map<string, string>();
const key = (t: string, s: UiState) => `${t}/${s}`;

beforeAll(() => {
  restoreGit = isolateGit(tmp.path);
  const templates = loadTemplates();
  for (const t of TEMPLATE_IDS) {
    for (const s of UI_STATES) {
      const dir = buildState(t, s, tmp.path);
      dirs.set(key(t, s), dir);
      views.set(key(t, s), flowView(projectStatus(detectProject(dir, templates))));
    }
  }
});
afterAll(() => {
  restoreGit();
  tmp.cleanup();
});

function inkFor(
  theme: ThemeName,
  depth: ColorDepth,
  glyphs: UiCaps["glyphs"] = "unicode",
  corners: UiCaps["corners"] = "round",
): Ink {
  return ink(loadTheme(theme, depth === "256" ? "256color" : "truecolor"), {
    color: depth,
    glyphs,
    corners,
  });
}

/** The stage the dashboard opens on: the one a state is about. */
function focusStage(view: FlowView, state: UiState): { selected: number; detail: boolean } {
  const find = (pred: (s: FlowView["stages"][number]) => boolean) =>
    Math.max(0, view.stages.findIndex(pred));
  switch (state) {
    case "failed":
      return { selected: find((s) => s.status === "failed"), detail: true };
    case "stale":
      return { selected: find((s) => s.status === "stale"), detail: true };
    case "disagreement":
      return { selected: find((s) => s.disagreement), detail: true };
    case "viewer-failure":
      return { selected: find((s) => s.id === "viewer"), detail: true };
    default:
      return { selected: 0, detail: false };
  }
}

type Render = (view: FlowView, width: number, k: Ink, t: string, s: UiState) => string[];

const COMPONENTS: Record<string, Render> = {
  banner: (v, w, k, _t, s) => renderBanner(s === "outside" ? undefined : v, w, k, {}),
  header: (v, w, k, _t, s) => {
    const line = compactHeader(s === "outside" ? undefined : v, w, k);
    return line === undefined ? [] : [line];
  },
  rail: (v, w, k) => renderRail(v, w, k),
  footer: (v, w, k) => renderFooter(v, w, k, PI),
  dashboard: (v, w, k, _t, s) =>
    renderDashboard(v, w, 40, { ...focusStage(v, s), scroll: 0 }, k).lines,
  pins: (_v, w, k, t, s) => {
    if (s !== "fresh" && s !== "pins-later") return [];
    const dir = dirs.get(key(t, s)) as string;
    const template = loadTemplates().find((x) => x.id === t);
    if (!template) return [];
    return renderPins(
      readPinPlan(dir, template),
      // Planned later: opened with no name, it says so in one line.
      s === "pins-later" ? { group: 0, index: 0 } : { group: 0, index: 1, editing: "load" },
      w,
      30,
      k,
    );
  },
};

const hash = (lines: readonly string[]) =>
  createHash("sha256").update(lines.join("\n")).digest("hex").slice(0, 12);

describe.each(Object.keys(COMPONENTS))("%s", (component) => {
  const render = COMPONENTS[component] as Render;

  it.each([...TEMPLATE_IDS])(
    "matches its snapshot for every state, width, theme and depth: %s",
    async (t) => {
      const out: string[] = [];
      for (const s of UI_STATES) {
        const view = views.get(key(t, s)) as FlowView;
        for (const w of WIDTHS) {
          const plain = render(view, w, inkFor("tapeloop-dark", "none"), t, s);
          if (plain.length === 0) continue;
          const colors = THEME_NAMES.flatMap((theme) =>
            DEPTHS.filter((d) => d !== "none").map(
              (d) =>
                `${theme.replace("tapeloop-", "")}/${d}=${hash(render(view, w, inkFor(theme, d), t, s))}`,
            ),
          );
          out.push(`=== ${s} · ${w} columns · ${colors.join(" ")}`);
          out.push(...plain.map((l) => `|${l}`));
        }
      }
      await expect(`${out.join("\n")}\n`).toMatchFileSnapshot(
        join("__snapshots__", "ui", component, `${t}.txt`),
      );
    },
  );

  // Thousands of renders: seconds on a CI runner, so this test gets its own timeout.
  it("never renders wider than the width it is given, at any width from 12 to 140", {
    timeout: 60_000,
  }, () => {
    for (const t of TEMPLATE_IDS) {
      for (const s of UI_STATES) {
        const view = views.get(key(t, s)) as FlowView;
        for (let w = 12; w <= 140; w += 4) {
          for (const depth of DEPTHS) {
            for (const glyphs of ["unicode", "ascii"] as const) {
              const k = inkFor("tapeloop-dark", depth, glyphs);
              for (const line of render(view, w, k, t, s)) {
                const wide = visibleWidth(line);
                if (wide > w)
                  throw new Error(
                    `${component} ${t}/${s} at ${w} (${depth}, ${glyphs}): ${wide} columns: ${JSON.stringify(stripTerminalSequences(line))}`,
                  );
              }
            }
          }
        }
      }
    }
  });

  // Every box goes through box.ts (ADR 0006, Amendments, 2026-11-25): no corner beside a space.
  it("draws every box with joined corners and straight sides, round and square, from 12 to 140 columns", {
    timeout: 60_000,
  }, () => {
    for (const t of TEMPLATE_IDS) {
      for (const s of UI_STATES) {
        const view = views.get(key(t, s)) as FlowView;
        for (let w = 12; w <= 140; w += 2) {
          for (const corners of ["round", "square"] as const) {
            const lines = render(
              view,
              w,
              inkFor("tapeloop-dark", "truecolor", "unicode", corners),
              t,
              s,
            );
            const problems = boxProblems(lines);
            if (problems.length > 0)
              throw new Error(
                `${component} ${t}/${s} at ${w} (${corners}):\n${problems.join("\n")}`,
              );
            if (corners === "square") expect(lines.join("")).not.toMatch(/[╭╮╰╯]/);
          }
        }
      }
    }
  });

  it("uses no colour at all without colour, and only ASCII with the ASCII glyph set", () => {
    for (const t of TEMPLATE_IDS) {
      for (const s of UI_STATES) {
        const view = views.get(key(t, s)) as FlowView;
        for (const line of render(view, 100, inkFor("tapeloop-dark", "none"), t, s)) {
          expect(line).not.toMatch(/\x1b\[/);
        }
        for (const line of render(view, 100, inkFor("tapeloop-dark", "none", "ascii"), t, s)) {
          expect(line).toMatch(/^[\x20-\x7e]*$/);
        }
      }
    }
  });
});

// The dashboard and pin planner overlays sit in the shared panel (ADR 0006, Amendments, 2026-11-26).
describe("the overlays' panel", () => {
  it("keeps two columns and one row of padding, filled, wherever the content fits beside them", {
    timeout: 60_000,
  }, () => {
    for (const t of TEMPLATE_IDS) {
      for (const s of UI_STATES) {
        const view = views.get(key(t, s)) as FlowView;
        // Outside a project there are no pins to plan.
        const plan =
          s === "outside"
            ? undefined
            : readPinPlan(
                dirs.get(key(t, s)) as string,
                loadTemplates().find((x) => x.id === t) as never,
              );
        for (const themeName of THEME_NAMES) {
          const k = inkFor(themeName, "truecolor");
          const state = { ...focusStage(view, s), scroll: 0 };
          for (let w = 12; w <= 140; w += 2) {
            const dash = dashboardPanel(view, w, 30, state, k).lines;
            const dashPad = w >= dashboardNeed(view, state, k) + 4 ? 2 : 1;
            const checks: [string, string[], number][] = [["dashboard", dash, dashPad]];
            if (plan)
              checks.push([
                "pins",
                pinsPanel(plan, { group: 0, index: 0 }, w, 30, k),
                w >= pinsNeed(plan) + 4 ? 2 : 1,
              ]);
            for (const [name, lines, padX] of checks) {
              const problems = [
                ...panelProblems(lines, { width: w, padX, filled: true }),
                ...boxProblems(lines),
              ];
              if (lines.length > 30) problems.push(`${lines.length} rows, more than 30`);
              if (problems.length > 0)
                throw new Error(
                  `${name} ${t}/${s} at ${w} (${themeName}):\n${problems.slice(0, 5).join("\n")}`,
                );
            }
          }
        }
      }
    }
  });

  it("draws the panel as plain spaces with colour off", () => {
    const view = views.get(key("sky", "ready")) as FlowView;
    const lines = dashboardPanel(
      view,
      100,
      30,
      { selected: 0, detail: false, scroll: 0 },
      inkFor("tapeloop-dark", "none"),
    ).lines;
    expect(lines.join("")).not.toMatch(/\x1b/);
    expect(panelProblems(lines, { width: 100, padX: 2 })).toEqual([]);
  });
});

describe("raw ANSI snapshots to view in a terminal (cat the .ans files)", () => {
  const cases: [string, UiState, number, ThemeName, ColorDepth][] = [
    ...UI_STATES.flatMap((s): [string, UiState, number, ThemeName, ColorDepth][] => [
      ["sky", s, 100, "tapeloop-dark", "truecolor"],
      ["sky-analog", s, 100, "tapeloop-dark", "truecolor"],
    ]),
    ["sky", "progress", 60, "tapeloop-light", "truecolor"],
    ["gf", "failed", 80, "tapeloop-light", "256"],
    ["ihp", "ready", 50, "tapeloop-dark", "256"],
  ];
  it.each(cases)("%s %s at %i columns, %s, %s", async (t, s, w, theme, depth) => {
    const view = views.get(key(t, s)) as FlowView;
    const k = inkFor(theme, depth);
    const lines = [
      ...(COMPONENTS.banner?.(view, w, k, t, s) ?? []),
      "",
      ...(COMPONENTS.header?.(view, w, k, t, s) ?? []),
      ...(COMPONENTS.rail?.(view, w, k, t, s) ?? []),
      "",
      ...(COMPONENTS.footer?.(view, w, k, t, s) ?? []),
      "",
      ...(COMPONENTS.dashboard?.(view, w, k, t, s) ?? []),
    ];
    await expect(`${lines.join("\n")}\n`).toMatchFileSnapshot(
      join(
        "__snapshots__",
        "ui",
        "ans",
        `${t}-${s}-${w}-${theme.replace("tapeloop-", "")}-${depth}.ans`,
      ),
    );
  });
});

describe("the states themselves", () => {
  it("put each project where its name says", () => {
    for (const t of TEMPLATE_IDS) {
      const v = (s: UiState) => views.get(key(t, s)) as FlowView;
      expect(v("outside").inProject).toBe(false);
      expect(
        v("fresh")
          .stages.map((s) => s.status)
          .filter((x) => x === "passed"),
      ).toEqual(["passed"]);
      expect(v("progress").stages.some((s) => s.status === "in-progress")).toBe(true);
      expect(v("failed").stages.some((s) => s.status === "failed")).toBe(true);
      expect(v("stale").stages.some((s) => s.status === "stale")).toBe(true);
      expect(v("disagreement").stages.some((s) => s.disagreement)).toBe(true);
      expect(v("viewer-failure").viewerFinding?.cause).toBe("missing-artifact");
      expect(v("ready").ready).toBe(true);
    }
  });
});
