// biome-ignore-all lint/suspicious/noControlCharactersInRegex: these tests match terminal escape sequences.
// The UI extension's parts, one at a time: capabilities, themes against the mock, settings, the
// banner's widths, the rail's rules, the tool renderers, the question tool, skill aliases,
// the flow store, the pin planner's keys, the no-models rewording and the mode guards.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createEventBus,
  type ExtensionAPI,
  type ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { Container, stripTerminalSequences, Text, visibleWidth } from "@earendil-works/pi-tui";
import {
  detectProject,
  LOGIN_HELP_TUI,
  loadTemplates,
  NO_MODELS_TUI,
  projectStatus,
  type Template,
} from "@tapeloop/shared";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { isolateGit, tempDir } from "../../shared/test/helpers.ts";
import { projectModel } from "../extensions/core/project.ts";
import {
  aliasConflict,
  PI_COMMANDS,
  parseAliases,
  readAliases,
  registerSkillAliases,
  TAPELOOP_COMMANDS,
} from "../extensions/ui/aliases.ts";
import {
  bannerSize,
  COMPACT_FROM,
  cardPlace,
  compactHeader,
  FULL_FROM,
  PROJECT_HINTS,
  renderBanner,
} from "../extensions/ui/banner.ts";
import { colorDepth, glyphSet } from "../extensions/ui/caps.ts";
import {
  FLOW_CHANGED,
  FlowStore,
  type FlowView,
  flowView,
  projectTag,
} from "../extensions/ui/flow.ts";
import {
  clock,
  drcTotal,
  elapsed,
  percent,
  renderFooter,
  runningSince,
  slack,
  tokens,
} from "../extensions/ui/footer.ts";
import ui, { hasModel, rewordNoModels } from "../extensions/ui/index.ts";
import { ink } from "../extensions/ui/ink.ts";
import { hexRgb, MOCK } from "../extensions/ui/palette.ts";
import {
  type PinCursor,
  pinEdits,
  pinGroups,
  pinInput,
  pinsPanel,
  readPinPlan,
} from "../extensions/ui/pins.ts";
import {
  answerText,
  askUser,
  askWithDialogs,
  normalize,
  OTHER_LABEL,
  questionComponent,
} from "../extensions/ui/question.ts";
import {
  nodeGlyph,
  PITCH,
  type RailNode,
  railTracks,
  renderRail,
  solidLink,
} from "../extensions/ui/rail.ts";
import {
  chipRenderers,
  humanStep,
  outcomeText,
  parseProgress,
  progressBar,
} from "../extensions/ui/renderers.ts";
import { DEFAULT_UI_SETTINGS, readUiSettings } from "../extensions/ui/settings.ts";
import { loadTheme, readThemeFile, resolveColor, THEME_NAMES } from "../extensions/ui/themes.ts";
import {
  renderWordmark,
  WORDMARK_COMPACT_WIDTH,
  WORDMARK_FULL_WIDTH,
  WORDMARK_OUTLINE,
} from "../extensions/ui/wordmark.ts";
import { buildState, type UiState } from "./ui-states.ts";

const PI_DIR = fileURLToPath(
  new URL("../../../node_modules/@earendil-works/pi-coding-agent/", import.meta.url),
);
const templates = loadTemplates();
const sky = templates.find((t) => t.id === "sky") as Template;
const analog = templates.find((t) => t.id === "sky-analog") as Template;
const tmp = tempDir("tapeloop-ui-units-");
let restoreGit: () => void;
beforeAll(() => {
  restoreGit = isolateGit(tmp.path);
});
afterAll(() => {
  restoreGit();
  tmp.cleanup();
});
let n = 0;
const fresh = () => join(tmp.path, `case-${n++}`);
const viewOf = (t: string, s: UiState): FlowView =>
  flowView(projectStatus(detectProject(buildState(t, s, fresh()), templates)));
const dark = (
  color: "truecolor" | "256" | "none" = "truecolor",
  glyphs: "unicode" | "ascii" = "unicode",
) => ink(loadTheme("tapeloop-dark"), { color, glyphs });

describe("terminal capabilities", () => {
  it("turns colour off for NO_COLOR (set and not empty), TERM=dumb and FORCE_COLOR=0", () => {
    expect(colorDepth({ NO_COLOR: "1" }, "truecolor")).toBe("none");
    expect(colorDepth({ NO_COLOR: "" }, "truecolor")).toBe("truecolor");
    expect(colorDepth({ TERM: "dumb" }, "truecolor")).toBe("none");
    expect(colorDepth({ FORCE_COLOR: "0" }, "256color")).toBe("none");
    expect(colorDepth({}, "256color")).toBe("256");
  });

  it("uses ASCII when asked, on a dumb terminal, or with a non-UTF-8 locale", () => {
    expect(glyphSet({})).toBe("unicode");
    expect(glyphSet({ LANG: "C" })).toBe("unicode");
    expect(glyphSet({ LANG: "en_GB.UTF-8" })).toBe("unicode");
    expect(glyphSet({ LC_ALL: "en_US.ISO-8859-1" })).toBe("ascii");
    expect(glyphSet({ TAPELOOP_ASCII: "1" })).toBe("ascii");
  });
});

describe("themes", () => {
  const piTokens = Object.keys(
    (
      JSON.parse(readFileSync(join(PI_DIR, "dist/modes/interactive/theme/dark.json"), "utf8")) as {
        colors: object;
      }
    ).colors,
  ).sort();

  it.each(THEME_NAMES)("%s defines exactly Pi's tokens, with every value resolvable", (name) => {
    const file = readThemeFile(name);
    expect(Object.keys(file.colors).sort()).toEqual(piTokens);
    for (const value of Object.values(file.colors))
      expect(resolveColor(file, value)).toMatch(/^#[0-9a-fA-F]{6}$/);
    expect(loadTheme(name).appearance).toBe(name.endsWith("dark") ? "dark" : "light");
  });

  it.each(["dark", "light"] as const)("takes its colours from the mock (%s)", (appearance) => {
    const file = readThemeFile(`tapeloop-${appearance}`);
    const c = (token: string) => resolveColor(file, file.colors[token] as string).toLowerCase();
    const m = MOCK[appearance];
    expect([c("text"), c("dim"), c("success"), c("error"), c("warning"), c("accent")]).toEqual(
      [m.fg, m.dim, m.green, m.red, m.yellow, m.blue].map((x) => x.toLowerCase()),
    );
    expect(file.appearance).toBe(appearance);
  });
});

describe("colour helpers", () => {
  it("reads hex colours", () => {
    expect(hexRgb("#7fd6a1")).toEqual([127, 214, 161]);
  });
});

describe("UI settings", () => {
  it('opens the dashboard with F2 by default, takes another key in Pi\'s syntax, and "" for none', () => {
    const file = join(fresh(), "tapeloop.json");
    mkdirSync(join(file, ".."), { recursive: true });
    expect(readUiSettings(file).dashboardKey).toBe("f2");
    for (const [key, want] of [
      ["ctrl+alt+d", "ctrl+alt+d"],
      ["f9", "f9"],
      ["", ""],
      ["not a key!", "f2"],
      [7, "f2"],
    ]) {
      writeFileSync(file, JSON.stringify({ ui: { dashboardKey: key } }));
      expect(readUiSettings(file).dashboardKey).toBe(want);
    }
  });

  it('draws round corners by default and square ones only for "square"', () => {
    const file = join(fresh(), "tapeloop.json");
    mkdirSync(join(file, ".."), { recursive: true });
    expect(readUiSettings(file).corners).toBe("round");
    expect(DEFAULT_UI_SETTINGS.corners).toBe("round");
    for (const [value, want] of [
      ["square", "square"],
      ["round", "round"],
      ["Square", "round"],
      [true, "round"],
    ]) {
      writeFileSync(file, JSON.stringify({ ui: { corners: value } }));
      expect(readUiSettings(file).corners).toBe(want);
    }
  });
});

/** The line the banner had under the wordmark until 2026-12-04, removed at every size. */
const OLD_SUBTITLE = "Chip design harness for Tiny Tapeout";

/** First and last drawn columns of some rows (0-based), from their text without colour. */
function drawnSpan(rows: readonly string[]): [number, number] {
  const drawn = rows.filter((r) => r.trim() !== "");
  return [
    Math.min(...drawn.map((r) => r.length - r.trimStart().length)),
    Math.max(...drawn.map((r) => r.trimEnd().length)) - 1,
  ];
}

/** A banner's wordmark rows (those above the first blank row) and its card's rows, as text. */
function bannerParts(lines: readonly string[]) {
  const text = lines.map((l) => stripTerminalSequences(l));
  const blank = text.indexOf("");
  const top = text.findIndex((l) => /^\s*[╭┌+]/.test(l));
  const bottom = text.findIndex((l, i) => i > top && /^\s*[╰└+]/.test(l));
  return { text, wordmark: text.slice(0, blank), blank, card: text.slice(top, bottom + 1), top };
}

describe("the banner", () => {
  it("is text only: the wordmark, one blank row, then the card, left-aligned", () => {
    const lines = renderBanner(undefined, 100, dark(), {}).map((l) => stripTerminalSequences(l));
    expect(lines[0]?.startsWith(" ████████╗")).toBe(true);
    expect(lines[5]?.startsWith("    ╚═╝")).toBe(true);
    expect(lines[6]).toBe("");
    expect(lines[7]?.startsWith(" ╭─ No Tiny Tapeout project here ")).toBe(true);
    for (const l of lines.slice(0, 6)) expect(l.startsWith(" ")).toBe(true);
    const word = renderWordmark("full", { color: "truecolor", glyphs: "unicode" }, "dark");
    const colours = new Set(word.join("").match(/\x1b\[38;2;[0-9;]+m/g));
    expect([...colours]).toEqual(["\x1b[38;2;236;238;243m"]);
    const light = renderWordmark("full", { color: "truecolor", glyphs: "unicode" }, "light");
    expect(new Set(light.join("").match(/\x1b\[38;2;[0-9;]+m/g))).toEqual(
      new Set(["\x1b[38;2;44;44;42m"]),
    );
  });

  it("picks the full wordmark from 68 columns, the compact one from 32, and plain text below", () => {
    const k = dark();
    expect(WORDMARK_FULL_WIDTH).toBe(67);
    expect(WORDMARK_COMPACT_WIDTH).toBe(31);
    expect(WORDMARK_OUTLINE).toEqual({
      full: { left: 0, width: 67 },
      compact: { left: 0, width: 31 },
    });
    expect([FULL_FROM, COMPACT_FROM]).toEqual([68, 32]);
    expect(bannerSize(68, k)).toBe("full");
    expect(bannerSize(67, k)).toBe("compact");
    expect(bannerSize(32, k)).toBe("compact");
    expect(bannerSize(31, k)).toBe("plain");
    const compact = renderBanner(undefined, 50, k, {}).map((l) => stripTerminalSequences(l));
    expect(compact[0]).toBe(" ▀█▀ █▀█ █▀█ █▀▀ █   █▀█ █▀█ █▀█");
    expect(compact[3]).toBe("");
    const plain = renderBanner(undefined, 31, k, {}).map((l) => stripTerminalSequences(l));
    expect(plain.slice(0, 2)).toEqual([" TapeLoop", ""]);
    for (const w of [31, 32, 67, 68]) {
      for (const l of renderBanner(undefined, w, k, {}))
        expect(visibleWidth(l)).toBeLessThanOrEqual(w);
    }
  });

  it("draws its card from the T's left edge to the P's right edge at each wordmark size", () => {
    const views: [string, FlowView | undefined][] = [
      ["outside", undefined],
      ["sky fresh", viewOf("sky", "fresh")],
      ["sky progress", viewOf("sky", "progress")],
      ["sky-analog pins-later", viewOf("sky-analog", "pins-later")],
      ["gf failed", viewOf("gf", "failed")],
      ["ihp ready", viewOf("ihp", "ready")],
    ];
    const cases: [string, number[]][] = [
      ["full", [68, 69, 80, 100, 140, 200]],
      ["compact", [32, 33, 40, 50, 60, 67]],
    ];
    for (const [size, widths] of cases) {
      for (const w of widths) {
        for (const color of ["truecolor", "none"] as const) {
          for (const [name, v] of views) {
            for (const noModel of [false, true]) {
              const at = `${size} at ${w}, ${color}, ${name}${noModel ? ", no model" : ""}`;
              const k = dark(color);
              expect(bannerSize(w, k), at).toBe(size);
              const { wordmark, blank, card, top, text } = bannerParts(
                renderBanner(v, w, k, { noModel }),
              );
              expect(wordmark, at).toHaveLength(size === "full" ? 6 : 3);
              // One blank row between the wordmark and the card.
              expect(top, at).toBe(blank + 1);
              const [first, last] = drawnSpan(wordmark);
              expect(first, at).toBe(1);
              // Every row of the card, both borders included, starts and ends under the wordmark.
              for (const row of card)
                expect(drawnSpan([row]), `${at}: ${row}`).toEqual([first, last]);
              expect(card[0]?.[first], at).toBe("╭");
              expect(card[0]?.[last], at).toBe("╮");
              expect(card.at(-1)?.[last], at).toBe("╯");
              expect(text.join("\n"), at).not.toContain(OLD_SUBTITLE);
            }
          }
        }
      }
    }
  });

  it("wraps the compact card's rows instead of cutting them, and keeps their padding", () => {
    const k = dark("none");
    const { card } = bannerParts(renderBanner(undefined, 40, k, {}));
    const inside = card.slice(1, -1);
    for (const r of inside) {
      expect(r.slice(1, 4)).toMatch(/^│ \S/);
      expect(r).not.toContain("…");
    }
    const flat = inside.map((r) => r.slice(3, -2).trim()).join(" ");
    expect(flat).toBe(
      "Start one from a template with /new-project. In a shell: tapeloop new <dir>",
    );
    const project = bannerParts(renderBanner(viewOf("sky", "progress"), 40, k, {})).card;
    expect(project.slice(1, -1).join(" ")).not.toContain("…");
  });

  it("keeps the card's old width under plain text, wholly in view", () => {
    const views = [undefined, viewOf("sky", "progress")];
    const cases: [number, "unicode" | "ascii"][] = [
      ...[12, 16, 20, 24, 28, 31].map((w) => [w, "unicode"] as [number, "unicode"]),
      ...[12, 31, 32, 50, 67, 68, 80, 100, 140].map((w) => [w, "ascii"] as [number, "ascii"]),
    ];
    for (const [w, glyphs] of cases) {
      const k = dark("none", glyphs);
      expect(bannerSize(w, k)).toBe("plain");
      expect(cardPlace(w, "plain")).toEqual({ left: 1, width: Math.min(w - 2, 64) });
      for (const v of views) {
        for (const noModel of [false, true]) {
          const lines = renderBanner(v, w, k, { noModel });
          const { card, text } = bannerParts(lines);
          expect(text[0]).toBe(" TapeLoop");
          expect(text[1]).toBe("");
          for (const l of lines) expect(visibleWidth(l), `${w} ${glyphs}`).toBeLessThanOrEqual(w);
          for (const row of card)
            expect(drawnSpan([row]), `${w} ${glyphs}: ${row}`).toEqual([1, Math.min(w - 2, 64)]);
          expect(text.join("\n")).not.toContain(OLD_SUBTITLE);
        }
      }
    }
  });

  it("never shows the removed line, at any width", () => {
    const views = [undefined, viewOf("sky", "fresh")];
    for (let w = 8; w <= 140; w++) {
      for (const glyphs of ["unicode", "ascii"] as const) {
        for (const v of views) {
          const text = renderBanner(v, w, dark("none", glyphs), { noModel: w % 2 === 0 })
            .map((l) => stripTerminalSequences(l))
            .join("\n");
          expect(text, `${w} ${glyphs}`).not.toContain("Chip design");
        }
      }
    }
  });

  it("says how to start a project outside one, and shows the project card inside one", () => {
    const outside = renderBanner(undefined, 80, dark("none"), {}).join("\n");
    expect(outside).toContain("/new-project");
    const v = viewOf("sky", "progress");
    const inside = renderBanner(v, 80, dark("none"), {}).join("\n");
    expect(inside).toContain("Adder");
    expect(inside).toContain("tt_um_octocat_adder");
    expect(inside).toContain("sky130A · 1x1");
    expect(inside).toContain(`${v.passed} of 9 stages passed · next: Harden to GDS (running)`);
    for (const cmd of [
      "/grill-with-docs",
      "/to-spec",
      "/implement",
      "/ask-tapeloop",
      "/dash",
      "/pins",
      "/doctor",
      "/ship",
    ])
      expect(inside).toContain(cmd);
    expect(inside).not.toContain("/login");
  });

  it("says how to log in on the welcome card when no model is set up", () => {
    for (const v of [undefined, viewOf("gf", "fresh")]) {
      const text = renderBanner(v, 80, dark("none"), { noModel: true })
        .map((l) => l.replace(/[│╭╮╰╯─]/g, " ").trim())
        .join(" ")
        .replace(/\s+/g, " ");
      expect(text).toContain(`No model is set up yet. ${LOGIN_HELP_TUI}`);
    }
  });

  it("starts the compact header with the project's title at the margin, and has none outside", () => {
    const k = dark();
    const line = compactHeader(viewOf("sky", "fresh"), 100, k) as string;
    expect(stripTerminalSequences(line)).toBe(" Adder · tt_um_octocat_adder · sky130A · 1x1");
    expect(line).not.toContain("TapeLoop");
    // The title and top module in the text colour, the PDK and tiles dim, as before.
    expect(line).toContain(k.fg("text", "Adder · tt_um_octocat_adder"));
    expect(line).toContain(k.fg("dim", " · sky130A · 1x1"));
    expect(compactHeader(undefined, 100, k)).toBeUndefined();
  });

  it("shortens the top module first when narrow, and never wraps", () => {
    const k = dark();
    const at = (w: number) =>
      stripTerminalSequences(compactHeader(viewOf("sky", "fresh"), w, k) as string);
    expect(at(50)).toBe(" Adder · tt_um_octocat_adder · sky130A · 1x1");
    expect(at(40)).toBe(" Adder · tt_um_octocat_… · sky130A · 1x1");
    expect(at(40)).toHaveLength(40);
    expect(at(30)).toBe(" Adder · tt_u… · sky130A · 1x1");
    for (const w of [100, 60, 50, 40, 30, 20, 12]) {
      expect(visibleWidth(at(w)), `${w}`).toBeLessThanOrEqual(w);
      expect(at(w)).not.toContain("\n");
    }
  });
});

describe("the flow view", () => {
  it("tags a project with its PDK, analog where it applies, and tiles", () => {
    expect(projectTag("sky130A", "analog", "1x2")).toBe("sky130A analog · 1x2");
    expect(projectTag("gf180mcuD", "digital", "1x1")).toBe("gf180mcuD · 1x1");
    expect(projectTag()).toBeUndefined();
  });

  it("reads the last harden's summary and the saved viewer finding", () => {
    expect(viewOf("sky", "failed").harden?.utilisationPct).toBe(104.6);
    expect(viewOf("sky", "ready").harden?.setupWorstSlackNs).toBe(3.214);
    expect(viewOf("gf", "viewer-failure").viewerFinding?.offers).toEqual(["fresh-run"]);
    expect(viewOf("sky", "ready").ci).toMatchObject({ stages: 6, seen: 6, passed: 6, failed: 0 });
  });

  it("announces on pi.events when the project changes or a tool runs, and not otherwise", () => {
    const dir = buildState("sky", "fresh", fresh());
    const events = createEventBus();
    const model = projectModel(events);
    const store = new FlowStore(events, (cwd) => model.status(cwd));
    const seen: FlowView[] = [];
    events.on(FLOW_CHANGED, (v) => seen.push(v as FlowView));
    store.load(dir);
    expect(seen).toHaveLength(1);
    store.setRunning({ tool: "tt_harden", startedAt: 1 });
    store.setRunning({ tool: "tt_harden", startedAt: 1 });
    expect(seen).toHaveLength(2);
    expect(seen.at(-1)?.running?.tool).toBe("tt_harden");
    model.editInfo(dir, { pinout: { "ui[2]": "carry" } });
    expect(seen.length).toBeGreaterThanOrEqual(3);
    store.dispose();
  });
});

describe("the rail", () => {
  const node = (status: RailNode["status"], extra: Partial<RailNode> = {}): RailNode => ({
    short: "x",
    status,
    role: "design",
    advisory: false,
    disagreement: false,
    ...extra,
  });

  it("gives each status and role its own glyph", () => {
    const g = (n: RailNode) => nodeGlyph(n, "unicode")[0];
    expect(
      ["passed", "in-progress", "failed", "not-started", "stale"].map((s) =>
        g(node(s as RailNode["status"])),
      ),
    ).toEqual(["●", "◉", "✗", "○", "◌"]);
    expect(g(node("passed", { advisory: true }))).toBe("◆");
    expect(g(node("not-started", { advisory: true }))).toBe("◇");
    expect(g(node("passed", { role: "setup" }))).toBe("■");
    expect(g(node("not-started", { role: "setup" }))).toBe("□");
    expect(g(node("failed", { disagreement: true }))).toBe("◐");
    expect(g(node("passed", { role: "submit", ready: true }))).toBe("◎");
  });

  it("draws solid links between finished stages, looking through an unpassed advisory stage", () => {
    const nodes = [
      node("passed"),
      node("not-started", { advisory: true }),
      node("passed"),
      node("in-progress"),
      node("not-started"),
    ];
    expect([0, 1, 2, 3].map((i) => solidLink(nodes, i))).toEqual([true, true, true, false]);
  });

  it("fits the digital rail on one row from 80 columns, wraps it below, and wraps analog below 100", () => {
    expect(railTracks(10, 80)).toEqual({ tracks: 1, per: 10 });
    expect(railTracks(10, 60)).toEqual({ tracks: 2, per: 5 });
    expect(railTracks(13, 80)).toEqual({ tracks: 2, per: 7 });
    expect(railTracks(13, 100)).toEqual({ tracks: 1, per: 13 });
    const v = viewOf("sky-analog", "progress");
    const lines = renderRail(v, 80, dark("none"));
    expect(lines).toHaveLength(4);
    expect(lines[1]).toMatch(/^ info {3}spec {3}schem {2}sim {4}layout drc {4}lvs$/);
    expect(PITCH).toBe(7);
  });
});

describe("tool renderers", () => {
  it("names LibreLane steps in words and reads the progress line", () => {
    expect(humanStep("OpenROAD.DetailedRouting")).toBe("detailed routing");
    expect(humanStep("OpenROAD.STAMidPNR-1")).toBe("STA mid PNR 1");
    expect(parseProgress("Harden: step 31 of 74, OpenROAD.DetailedRouting")).toEqual({
      step: 31,
      total: 74,
      what: "detailed routing",
    });
    expect(parseProgress("Harden: step 3, Yosys.Synthesis")).toEqual({
      step: 3,
      what: "synthesis",
    });
    expect(parseProgress("Checking the tool environment")).toEqual({
      what: "Checking the tool environment",
    });
    const bar = stripTerminalSequences(
      progressBar({ step: 37, total: 74, what: "" }, 40, dark()) as string,
    );
    expect(bar).toBe(`${"━".repeat(14)}${"┄".repeat(14)}  50%`);
  });

  it("puts the outcome on the tool's line", () => {
    const k = dark("none");
    expect(
      outcomeText(
        "tt_test",
        {
          summary: {
            stage: "rtl-test",
            passed: true,
            tests: 12,
            failures: 0,
            errors: 0,
            skipped: 0,
            failed: [],
            simulator: { mode: "local" },
            problems: [],
          },
        },
        k,
      ),
    ).toBe("12 passed · 0 failed");
    expect(
      outcomeText(
        "tt_harden",
        { summary: { passed: false, utilisationPct: 104.6, drc: {}, warnings: [], errors: [] } },
        k,
      ),
    ).toBe("failed · utilisation 104.6%");
    expect(
      outcomeText(
        "tt_ci_status",
        {
          status: "ok",
          jobs: [
            { workflow: "gds", job: "gds", outcome: "passed" },
            { workflow: "gds", job: "viewer", outcome: "failed" },
          ],
        },
        k,
      ),
    ).toBe("1 passed · 1 failed");
    expect(
      outcomeText(
        "tt_status",
        {
          stages: [
            { id: "info", status: "passed" },
            { id: "submit", status: "not-started" },
          ],
          ready: false,
        },
        k,
      ),
    ).toBe("1 of 1 passed");
    expect(
      outcomeText("tt_harden", { status: "blocked", headline: "tt_harden cannot run yet:" }, k),
    ).toBe("blocked · tt_harden cannot run yet:");
  });

  it("puts the exported GDS's DRC, CI's view, after the .mag's on tt_analog_drc's line", () => {
    const k = dark("none");
    const drc = (summary: Record<string, unknown>) =>
      outcomeText(
        "tt_analog_drc",
        { summary: { stage: "drc", rules: [], problems: [], ...summary } },
        k,
      );
    const gds = { file: "gds/t.gds", rules: [] };
    expect(drc({ passed: true, file: "mag/t.mag", count: 0 })).toBe(
      "0 DRC errors · export not checked",
    );
    expect(
      drc({
        passed: true,
        file: "mag/t.mag",
        count: 0,
        exported: { ...gds, passed: true, count: 0, problems: [] },
      }),
    ).toBe("0 DRC errors · export clean");
    expect(
      drc({
        passed: false,
        file: "mag/t.mag",
        count: 0,
        exported: {
          ...gds,
          passed: false,
          count: 0,
          problems: [{ message: "Magic could not read the GDS: x" }],
        },
      }),
    ).toBe("0 DRC errors · export unreadable shapes");
    expect(
      drc({
        passed: false,
        file: "mag/t.mag",
        count: 1,
        exported: { ...gds, passed: false, count: 3, problems: [] },
      }),
    ).toBe("1 DRC error · export 3 DRC errors");
    // A GDS-only layout, and a result recorded before the export was checked: the count alone.
    expect(drc({ passed: true, file: "gds/t.gds", count: 0 })).toBe("0 DRC errors");
    expect(drc({ passed: false, count: 2 })).toBe("2 DRC errors");
  });

  it("draws a running harden as a header, its step and a progress bar, then one line when done", () => {
    const theme = loadTheme("tapeloop-dark");
    const r = chipRenderers("tt_harden", { color: "none", glyphs: "unicode" });
    const state: Record<string, unknown> = {};
    const context = {
      state,
      outputPad: 0,
      invalidate: () => {},
      durationMs: undefined,
      isError: false,
      args: {},
    } as never;
    const partial = r.renderResult?.(
      {
        content: [{ type: "text", text: "x" }],
        details: {
          tool: "tt_harden",
          status: "running",
          progress: "Harden: step 31 of 74, OpenROAD.DetailedRouting",
        },
      },
      { expanded: false, isPartial: true },
      theme,
      context,
    ) as Text;
    const lines = stripTerminalSequences(partial.render(80).join("\n"))
      .split("\n")
      .map((l) => l.trimEnd());
    expect(lines[0]).toMatch(/^▾ tt_harden {2}running · 00:0\d$/);
    expect(lines[1]).toBe("    step 31/74  detailed routing");
    expect(lines[2]).toMatch(/^ {4}━+┄+ {2}42%$/);
    clearInterval(state.timer as ReturnType<typeof setInterval>);
    const call = r.renderCall?.({}, theme, context) as Container | undefined;
    expect(call?.children ?? []).toHaveLength(0);
    const done = r.renderResult?.(
      {
        content: [],
        details: {
          tool: "tt_harden",
          status: "passed",
          summary: {
            passed: true,
            utilisationPct: 47.3,
            setupWorstSlackNs: 3.214,
            drc: { magic: 0 },
            warnings: [],
            errors: [],
          },
        },
      },
      { expanded: false, isPartial: false },
      theme,
      { ...(context as object), durationMs: 4100 } as never,
    ) as Text;
    expect(stripTerminalSequences(done.render(100)[0] as string).trimEnd()).toBe(
      "▸ tt_harden  ● 47.3% util · +3.21 ns slack · DRC 0 · 4.1 s",
    );
  });
});

describe("the question tool", () => {
  const questions = normalize({
    questions: [
      {
        id: "tiles",
        prompt: "How many tiles?",
        options: [{ label: "1x1" }, { label: "1x2", description: "twice the area" }],
      },
      {
        id: "clock",
        label: "Clock",
        prompt: "Clock speed?",
        options: [{ label: "10 MHz" }],
        allowOther: true,
      },
    ],
  });

  it("asks through plain dialogs in RPC mode, including a typed answer", async () => {
    const select = vi
      .fn()
      .mockResolvedValueOnce("2. 1x2 (twice the area)")
      .mockResolvedValueOnce(OTHER_LABEL);
    const input = vi.fn().mockResolvedValueOnce("  25 MHz ");
    const d = await askWithDialogs({ ui: { select, input } } as never, questions);
    expect(select.mock.calls[0]).toEqual([
      "How many tiles?",
      ["1. 1x1", "2. 1x2 (twice the area)", OTHER_LABEL],
    ]);
    expect(d.answers).toEqual([
      { id: "tiles", label: "1x2", wasCustom: false, index: 2 },
      { id: "clock", label: "25 MHz", wasCustom: true },
    ]);
    expect(answerText(d)).toBe("Q1: the user chose 2. 1x2\nClock: the user wrote: 25 MHz");
  });

  it("reports a cancel", async () => {
    const d = await askWithDialogs(
      { ui: { select: vi.fn().mockResolvedValue(undefined), input: vi.fn() } } as never,
      questions,
    );
    expect(answerText(d)).toBe("The user cancelled the question without answering.");
  });

  it("cancels immediately when given an already-aborted signal in TUI or RPC mode", async () => {
    const ac = new AbortController();
    ac.abort();
    const custom = vi.fn(() => new Promise(() => {}));
    const tuiRes = await askUser(
      { mode: "tui", hasUI: true, ui: { custom } } as never,
      questions,
      ac.signal,
      "none",
    );
    expect(tuiRes).toEqual({ questions, answers: [], cancelled: true });
    expect(custom).not.toHaveBeenCalled();

    const ac2 = new AbortController();
    const select = vi.fn().mockImplementationOnce(async () => {
      ac2.abort();
      return "1. 1x1";
    });
    const rpcRes = await askUser(
      { mode: "rpc", hasUI: true, ui: { select, input: vi.fn() } } as never,
      questions,
      ac2.signal,
      "none",
    );
    expect(rpcRes.cancelled).toBe(true);
    expect(select).toHaveBeenCalledTimes(1);
  });

  it("answers with keys in the TUI component, one tab per question", () => {
    const theme = loadTheme("tapeloop-dark");
    let result: unknown;
    const c = questionComponent(
      questions,
      theme,
      { requestRender: () => {} },
      (d) => {
        result = d;
      },
      () => ({ render: () => [], handleInput: () => {}, setText: () => {} }) as never,
    );
    expect(stripTerminalSequences(c.render(60).join("\n"))).toContain("How many tiles?");
    c.handleInput("2");
    c.handleInput("\r");
    expect(stripTerminalSequences(c.render(60).join("\n"))).toContain("Clock speed?");
    c.handleInput("\r");
    c.handleInput("\r");
    expect(result).toMatchObject({
      cancelled: false,
      answers: [
        { id: "tiles", label: "1x2" },
        { id: "clock", label: "10 MHz" },
      ],
    });
    for (const l of c.render(30)) expect(visibleWidth(l)).toBeLessThanOrEqual(30);
  });
});

describe("skill aliases", () => {
  it("lists every built-in command of the pinned Pi version as reserved", () => {
    const docs = readFileSync(join(PI_DIR, "docs/slash-commands.md"), "utf8");
    const documented = [...docs.matchAll(/^\| `\/([a-z-]+)/gm)].map((m) => m[1]);
    const runtime = [
      ...readFileSync(join(PI_DIR, "dist/core/slash-commands.js"), "utf8").matchAll(
        /name: "([a-z-]+)"/g,
      ),
    ].map((m) => m[1]);
    for (const name of [...documented, ...runtime]) expect(PI_COMMANDS).toContain(name);
  });

  it("hints on the welcome card only at commands that exist", () => {
    const commands = [...TAPELOOP_COMMANDS, ...readAliases().aliases.map((a) => a.command)];
    for (const [cmd] of PROJECT_HINTS) expect(commands).toContain(cmd.slice(1));
  });

  it("validates the data file, and never shadows a Pi or TapeLoop command", () => {
    expect(readAliases().problems).toEqual([]);
    expect(
      parseAliases({ aliases: [{ command: "Bad", skill: "x", description: "d" }] }).problems,
    ).toHaveLength(1);
    const alias = (command: string) => ({
      command,
      skill: "grill-me",
      description: "Talk an idea through",
    });
    expect(aliasConflict(alias("new"), new Set())).toMatch(/Pi command/);
    expect(aliasConflict(alias("dash"), new Set())).toMatch(/TapeLoop command/);
    expect(aliasConflict(alias("skill-x"), new Set())).toMatch(/skill/);
    expect(aliasConflict(alias("grill-me"), new Set())).toBeUndefined();
    expect(TAPELOOP_COMMANDS).toContain("new-project");
  });

  it("registers /command to run /skill:<name>, and says so when the skill is missing", async () => {
    const commands = new Map<string, { handler: (args: string, ctx: unknown) => Promise<void> }>();
    const sent: [string, unknown][] = [];
    let installed = false;
    const pi = {
      registerCommand: (name: string, c: never) => commands.set(name, c),
      getCommands: () => (installed ? [{ name: "skill:grill-me" }] : []),
      sendUserMessage: (text: string, opts: unknown) => sent.push([text, opts]),
    };
    const skipped = registerSkillAliases(pi as never, [
      { command: "grill-me", skill: "grill-me", description: "Talk an idea through" },
      { command: "model", skill: "x", description: "y" },
    ]);
    expect([...commands.keys()]).toEqual(["grill-me"]);
    expect(skipped).toEqual(["model: /model is a Pi command"]);
    const notify = vi.fn();
    await commands
      .get("grill-me")
      ?.handler("a counter", { hasUI: true, ui: { notify }, isIdle: () => true });
    expect(notify).toHaveBeenCalledWith(
      "The grill-me skill is not installed, so /grill-me cannot run it.",
      "warning",
    );
    installed = true;
    await commands
      .get("grill-me")
      ?.handler("a counter", { hasUI: true, ui: { notify }, isIdle: () => true });
    expect(sent).toEqual([["/skill:grill-me a counter", { expandPromptTemplates: true }]]);
  });
});

describe("the pin planner", () => {
  it("offers the template's pin groups, with analog pins up to analog_pins", () => {
    expect(pinGroups(sky, undefined).map((g) => [g.id, g.pins.length])).toEqual([
      ["ui", 8],
      ["uo", 8],
      ["uio", 8],
    ]);
    expect(pinGroups(analog, 4).map((g) => [g.id, g.pins.length])).toEqual([
      ["ui", 8],
      ["uo", 8],
      ["uio", 8],
      ["ua", 4],
    ]);
    expect(pinGroups(analog, 0).map((g) => g.id)).toEqual(["ui", "uo", "uio"]);
  });

  it("edits a label with keys, refuses a bad one, and asks before discarding", () => {
    const dir = buildState("sky", "fresh", fresh());
    const plan = readPinPlan(dir, sky);
    const cursor: PinCursor = { group: 0, index: 0 };
    pinInput(plan, cursor, "\x1b[B");
    pinInput(plan, cursor, "\r");
    for (const ch of "load") pinInput(plan, cursor, ch);
    pinInput(plan, cursor, "\r");
    expect(pinEdits(plan)).toEqual({ "ui[1]": "load" });
    pinInput(plan, cursor, "\x1b[C");
    expect(cursor).toMatchObject({ group: 1, index: 1 });
    expect(pinInput(plan, cursor, "\x1b")).toBeUndefined();
    expect(cursor.confirmDiscard).toBe(true);
    expect(pinInput(plan, cursor, "s")).toBe("save");
    expect(pinInput(plan, cursor, "\x1b")).toBe("close");
  });

  it("opens the pins information with i, or F1 while typing a label, in a panel of the same size", () => {
    const dir = buildState("sky", "fresh", fresh());
    const plan = readPinPlan(dir, sky);
    const cursor: PinCursor = { group: 0, index: 0 };
    const k = dark();
    const shown = () => pinsPanel(plan, cursor, 80, 30, k).map((l) => stripTerminalSequences(l));
    const planner = pinsPanel(plan, cursor, 80, 30, k);
    expect(shown().join("\n")).toContain("i info · esc close");
    pinInput(plan, cursor, "i");
    const view = pinsPanel(plan, cursor, 80, 30, k);
    expect(view).toHaveLength(planner.length);
    for (const l of view) expect(visibleWidth(l)).toBe(80);
    const viewText = shown().join("\n");
    expect(viewText).toContain("Pins: what the names are for");
    expect(viewText).not.toContain("this step");
    expect(viewText).not.toContain("How much to enter");
    expect(pinInput(plan, cursor, "\x1b")).toBeUndefined(); // closes the view, not the planner
    expect(cursor.info).toBeUndefined();
    // While typing a label, i is a letter and F1 opens the view; the label survives.
    pinInput(plan, cursor, "\r");
    for (const ch of "in") pinInput(plan, cursor, ch);
    expect(cursor.editing).toBe("a0in");
    expect(shown().join("\n")).toContain("F1 info");
    pinInput(plan, cursor, "\x1bOP");
    expect(cursor.info).toBeDefined();
    pinInput(plan, cursor, "\x1bOP");
    expect(cursor.info).toBeUndefined();
    expect(cursor.editing).toBe("a0in");
  });

  it("says in its information view that names change here and save to info.yaml", async () => {
    const out: string[] = [];
    for (const [id, t] of [
      ["sky", sky],
      ["sky-analog", analog],
    ] as const) {
      const dir = buildState(id, "fresh", fresh());
      const plan = readPinPlan(dir, t);
      const cursor: PinCursor = { group: 0, index: 0 };
      pinInput(plan, cursor, "i");
      for (let i = 0; i < 60; i++) pinInput(plan, cursor, "\x1b[B");
      const end = pinsPanel(plan, cursor, 80, 34, dark()).map((l) => stripTerminalSequences(l));
      // The planner's panel is short, so check the whole text the view scrolls through.
      const joined = (plan.info?.blocks ?? []).map((b) => b.text).join(" ");
      expect(plan.info?.title).toBe("Pins: what the names are for");
      expect(joined).toContain("Add or change names here at any time");
      expect(joined).toContain("s saves the names to info.yaml");
      expect(joined).not.toContain("One name is enough");
      out.push(`=== ${id}, 80 columns, scrolled to the end`, ...end.map((l) => `|${l}|`));
      cursor.info = { scroll: 0 };
      for (let i = 0; i < 18; i++) pinInput(plan, cursor, "\x1b[B");
      const middle = pinsPanel(plan, cursor, 80, 34, dark()).map((l) => stripTerminalSequences(l));
      out.push(`=== ${id}, 80 columns, scrolled 18 lines`, ...middle.map((l) => `|${l}|`));
    }
    await expect(`${out.join("\n")}\n`).toMatchFileSnapshot(
      join(import.meta.dirname, "__snapshots__/ui/pins-info.txt"),
    );
  });

  it("saves through the project model, keeping info.yaml's comments", () => {
    const dir = buildState("sky", "fresh", fresh());
    const before = readFileSync(join(dir, "info.yaml"), "utf8");
    const model = projectModel(createEventBus());
    expect(model.editInfo(dir, { pinout: { "uo[0]": "sum0" } }).written).toBe(true);
    const after = readFileSync(join(dir, "info.yaml"), "utf8");
    expect(after).toContain('uo[0]: "sum0"');
    expect(after.split("\n").filter((l) => l.includes("#"))).toEqual(
      before.split("\n").filter((l) => l.includes("#")),
    );
  });
});

describe("footer figures", () => {
  it("formats tokens, times, percentages, slack and DRC", () => {
    expect([tokens(950), tokens(18_400), tokens(2_150), tokens(1_500_000)]).toEqual([
      "950",
      "18k",
      "2.1k",
      "1.5M",
    ]);
    expect(elapsed(134_000)).toBe("02:14");
    const at = new Date(2026, 10, 24, 9, 5).getTime();
    expect(clock(at)).toBe("09:05");
    expect([percent(2.786), percent(104.6), percent(61)]).toEqual(["2.8%", "104.6%", "61%"]);
    expect([slack(3.214), slack(-0.5)]).toEqual(["+3.21 ns", "-0.50 ns"]);
    expect(drcTotal({ magic: 1, route: 2 })).toBe(3);
    expect(drcTotal({})).toBeUndefined();
  });

  it("reads runningSince from the active run stage rather than an in-progress check stage", () => {
    const startedAt = "2026-11-24T09:05:00.000Z";
    const view = {
      stages: [
        {
          id: "info",
          short: "info",
          status: "in-progress",
          view: { mode: "check", evidence: {} },
        },
        {
          id: "harden",
          short: "harden",
          status: "in-progress",
          view: { mode: "run", evidence: { startedAt } },
        },
      ],
    } as unknown as FlowView;
    expect(runningSince(view)).toBe(Date.parse(startedAt));
  });
});

describe("rewording Pi's no-models warning", () => {
  it("finds the warning in the chat and replaces it, and leaves other text alone", () => {
    const theme = loadTheme("tapeloop-dark");
    const chat = new Container();
    chat.addChild(new Text("hello", 1, 0));
    chat.addChild(
      new Text(
        "Warning: No models available. Use /login to log into a provider via OAuth or API key. See:\n  /x/node_modules/p/docs/providers.md\n  /x/node_modules/p/docs/models.md",
        1,
        0,
      ),
    );
    const doc = new Container();
    doc.addChild(new Container());
    doc.addChild(chat);
    expect(rewordNoModels({ children: [doc] as never }, theme)).toBe(true);
    const text = stripTerminalSequences(chat.render(300).join("\n"));
    expect(text).toContain(NO_MODELS_TUI);
    expect(text).not.toContain("node_modules");
    expect(text).toContain("hello");
    expect(rewordNoModels({ children: [doc] as never }, theme)).toBe(false);
    // When the message is not found, or the tree is not shaped as expected, nothing happens.
    const throwing = {
      render: () => {
        throw new Error("boom");
      },
    };
    for (const tree of [
      undefined,
      null,
      42,
      {},
      { children: "x" },
      { children: [null, 7, throwing, {}] },
    ]) {
      expect(rewordNoModels(tree, theme)).toBe(false);
    }
    expect(hasModel({ id: "unknown", provider: "unknown" })).toBe(false);
    expect(hasModel({ id: "echo", provider: "faux" })).toBe(true);
    expect(hasModel(undefined)).toBe(false);
  });
});

describe("the extension in each mode", () => {
  function fakePi() {
    const events = createEventBus();
    const handlers = new Map<string, ((e: unknown, ctx: ExtensionContext) => Promise<void>)[]>();
    const commands = new Map<
      string,
      { handler: (a: string, c: ExtensionContext) => Promise<void> }
    >();
    const tools: string[] = [];
    const shortcuts: string[] = [];
    const pi = {
      events,
      on: (name: string, h: never) => handlers.set(name, [...(handlers.get(name) ?? []), h]),
      registerTool: (t: { name: string }) => tools.push(t.name),
      registerCommand: (name: string, c: never) => commands.set(name, c),
      registerShortcut: (key: string) => shortcuts.push(key),
      registerToolRenderer: () => {},
      getCommands: () => [],
      sendUserMessage: () => {},
      getThinkingLevel: () => "off",
    };
    const fire = async (name: string, e: unknown, ctx: ExtensionContext) => {
      for (const h of handlers.get(name) ?? []) await h(e, ctx);
    };
    return { pi: pi as unknown as ExtensionAPI, fire, commands, tools, shortcuts };
  }

  it("registers /dash, /pins, the dashboard shortcut and the question tool", () => {
    const f = fakePi();
    ui(f.pi, {
      caps: { color: "none", glyphs: "unicode" },
      settings: DEFAULT_UI_SETTINGS,
    });
    expect([...f.commands.keys()]).toEqual(expect.arrayContaining(["dash", "pins"]));
    expect(f.shortcuts).toEqual(["f2"]);
    expect(f.tools).toEqual(["question"]);
  });

  it("touches no TUI-only API in print or RPC mode, and gives the dashboard as text", async () => {
    const dir = buildState("sky", "progress", fresh());
    for (const mode of ["print", "json", "rpc"] as const) {
      const f = fakePi();
      ui(f.pi, {
        caps: { color: "none", glyphs: "unicode" },
        settings: DEFAULT_UI_SETTINGS,
      });
      const notify = vi.fn();
      const forbidden = () => {
        throw new Error(`TUI-only call in ${mode} mode`);
      };
      const ctx = {
        mode,
        hasUI: mode === "rpc",
        cwd: dir,
        model: undefined,
        ui: {
          notify,
          setHeader: forbidden,
          setWidget: forbidden,
          setFooter: forbidden,
          custom: forbidden,
          setWorkingIndicator: forbidden,
          setWorkingMessage: forbidden,
        },
      } as unknown as ExtensionContext;
      await f.fire("session_start", {}, ctx);
      await f.fire("tool_execution_start", { toolCallId: "1", toolName: "tt_harden" }, ctx);
      await f.fire(
        "tool_execution_update",
        {
          toolCallId: "1",
          toolName: "tt_harden",
          partialResult: {
            details: { tool: "tt_harden", progress: "Harden: step 1, Verilator.Lint" },
          },
        },
        ctx,
      );
      await f.fire("tool_execution_end", { toolCallId: "1", toolName: "tt_harden" }, ctx);
      const write = vi.spyOn(process.stderr, "write").mockImplementation(((
        _s: string,
        cb?: () => void,
      ) => {
        cb?.();
        return true;
      }) as never);
      await f.commands.get("dash")?.handler("", ctx);
      const wrote = write.mock.calls.map((c) => String(c[0])).join("");
      write.mockRestore();
      if (mode === "rpc") expect(notify.mock.calls[0]?.[0]).toContain("harden");
      else expect(wrote).toContain("harden");
    }
  });

  it("clears the running ticker, exit watcher and flow store on session_shutdown", async () => {
    vi.useFakeTimers();
    const beforeSigint = process.listenerCount("SIGINT");
    try {
      const f = fakePi();
      ui(f.pi, {
        caps: { color: "none", glyphs: "unicode" },
        settings: DEFAULT_UI_SETTINGS,
      });
      const setWorkingMessage = vi.fn();
      const ctx = {
        mode: "tui",
        hasUI: true,
        cwd: buildState("sky", "fresh", fresh()),
        model: { id: "echo", provider: "faux" },
        ui: {
          theme: loadTheme("tapeloop-dark"),
          notify: vi.fn(),
          setHeader: vi.fn(),
          setWidget: vi.fn(),
          setFooter: vi.fn(),
          setWorkingIndicator: vi.fn(),
          setWorkingMessage,
        },
      } as unknown as ExtensionContext;
      await f.fire("session_start", {}, ctx);
      await f.fire(
        "tool_execution_start",
        { toolCallId: "t1", toolName: "bash", args: { command: "ls" } },
        ctx,
      );
      vi.advanceTimersByTime(1000);
      expect(setWorkingMessage).toHaveBeenCalled();

      await f.fire("session_shutdown", {}, ctx);
      setWorkingMessage.mockClear();
      vi.advanceTimersByTime(3000);
      expect(setWorkingMessage).not.toHaveBeenCalled();
      expect(process.listenerCount("SIGINT")).toBe(beforeSigint);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("sub-agent usage in the footer (ADR 0009)", () => {
  const base = {
    model: "gpt",
    tokensIn: 18_400,
    tokensOut: 2_150,
    contextPercent: 9.2,
    branch: "main",
    statuses: [],
  };
  const line = (width: number, sub?: { tokensIn: number; tokensOut: number; cost: number }) =>
    stripTerminalSequences(
      renderFooter(undefined, width, dark("none"), {
        ...base,
        ...(sub ? { subagents: sub } : {}),
      })[0] ?? "",
    );

  it("shows the sub-agents' tokens and cost beside the session's own, labelled", () => {
    const text = line(140, { tokensIn: 50_200, tokensOut: 3_300, cost: 0.1538 });
    expect(text).toContain("↑18k ↓2.1k · sub-agents ↑50k ↓3.3k $0.15 · gpt");
  });

  it("keeps the sub-agents' figure when the line is short, dropping the branch and context first", () => {
    const text = line(75, { tokensIn: 50_200, tokensOut: 3_300, cost: 0.1538 });
    expect(text).toContain("sub-agents ↑50k ↓3.3k $0.15");
    expect(text).not.toContain("main");
  });

  it("shows nothing for sub-agents in a session that started none", () => {
    expect(line(140)).not.toContain("sub-agents");
  });
});
