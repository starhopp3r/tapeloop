// biome-ignore-all lint/suspicious/noControlCharactersInRegex: these patterns match terminal escape sequences.
// Every panel, dialog and overlay TapeLoop draws stays wholly on screen (ADR 0006, Amendments,
// 2026-11-27).
//
// 1. The source is read: every ctx.ui.custom and showOverlay must be panel-host.ts's, and every
//    panel opened (openPanel, hostedOverlay, the dialogs' show) names an id in PANEL_IDS. A panel
//    opened any other way fails here, so a panel added later is found without anyone remembering.
// 2. Every id in PANEL_IDS must have cases below (each mode it has); one without fails.
// 3. Each case is drawn by the host through a series of screen sizes, larger and smaller, too small
//    and back: the box always lies inside the screen less its margins, no row is longer than the box
//    or more rows than it, the key hints and the selected row are in view, the "needs more room"
//    panel appears wholly in view when the screen is too small, and the panel's state is the same
//    afterwards.
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { Editor, stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import {
  detectProject,
  emptySources,
  loadTemplates,
  ProjectForm,
  parseNewArgs,
  projectStatus,
  setLiveClock,
  setLiveSources,
  setLiveZone,
  shuttleHelp,
} from "@tapeloop/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isolateGit, tempDir } from "../../shared/test/helpers.ts";
import { LIVE_TEST_NOW } from "../../shared/test/live-clock.setup.ts";
import { NO_PUBLIC_TILES_NOW, noPublicTileSources } from "../../shared/test/no-public-tiles.ts";
import type { UiCaps } from "../extensions/ui/caps.ts";
import { CHIP_ART_SIZING } from "../extensions/ui/chip-art-frame.ts";
import { CHIP_SIZING } from "../extensions/ui/chip-panel.ts";
import { chipViewComponent } from "../extensions/ui/chip-view.ts";
import { dashboardPanel, dashboardSizing } from "../extensions/ui/dashboard.ts";
import {
  DIALOG_SIZING,
  inputComponent,
  listEditorComponent,
  selectComponent,
  typedConfirmComponent,
} from "../extensions/ui/dialogs.ts";
import { type FlowView, flowView } from "../extensions/ui/flow.ts";
import { ink } from "../extensions/ui/ink.ts";
import {
  type HostedPanel,
  hostComponent,
  hostOverlayOptions,
  PANEL_IDS,
  type PanelId,
  type PanelSizing,
  panelBox,
  SCREEN_MARGIN_X,
  SCREEN_MARGIN_Y,
  violations,
} from "../extensions/ui/panel-host.ts";
import {
  type PinCursor,
  pinInput,
  pinsPanel,
  pinsSizing,
  readPinPlan,
} from "../extensions/ui/pins.ts";
import { creationCover, formSizing, projectFormComponent } from "../extensions/ui/project-form.ts";
import { QUESTION_SIZING, questionComponent } from "../extensions/ui/question.ts";
import {
  SHUTTLE_SIZING,
  shuttlePanel,
  shuttlePanelInput,
  startState,
} from "../extensions/ui/shuttle-panel.ts";
import { loadTheme } from "../extensions/ui/themes.ts";
import { artPanel, closeArtPanels } from "./chip-art-helpers.ts";
import { buildState } from "./ui-states.ts";

const EXTENSIONS = join(import.meta.dirname, "..", "extensions");
const CLI_SRC = join(import.meta.dirname, "..", "..", "cli", "src");
const theme = loadTheme("tapeloop-dark");
const caps: UiCaps = { color: "truecolor", glyphs: "unicode" };
const k = () => ink(theme, caps);
const KEY: Record<string, string> = {
  "\r": "tui.select.confirm",
  "\x1b": "tui.select.cancel",
  "\x1b[A": "tui.select.up",
  "\x1b[B": "tui.select.down",
  "\x1b[5~": "tui.select.pageUp",
  "\x1b[6~": "tui.select.pageDown",
};
const keys = { matches: (d: string, a: string) => KEY[d] === a };
const templates = loadTemplates();

function sources(dir: string): string[] {
  const out: string[] = [];
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) out.push(...sources(p));
    else if (n.endsWith(".ts")) out.push(p);
  }
  return out;
}

describe("every panel is found by reading the source", () => {
  const files = [...sources(EXTENSIONS), ...sources(CLI_SRC)];
  const code = (f: string) =>
    readFileSync(f, "utf8")
      .split("\n")
      .filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l))
      .join("\n");

  it("opens overlays only through the host", () => {
    const found = files.flatMap((f) =>
      [...code(f).matchAll(/\.custom\s*(<[^(]*>)?\s*\(|\.showOverlay\s*\(/g)].map(() =>
        relative(EXTENSIONS, f),
      ),
    );
    expect(found.filter((f) => f !== join("ui", "panel-host.ts"))).toEqual([]);
  });

  it("uses Pi's own dialogs only where there is no TUI (RPC, and Pi's fallback for a timeout)", () => {
    const allowed: Record<string, number> = {
      // The fallbacks when not in the TUI, or with a timeout.
      [join("ui", "dialogs.ts")]: 5,
      // askWithDialogs: RPC.
      [join("ui", "question.ts")]: 2,
      // /pins in RPC.
      [join("ui", "index.ts")]: 2,
      // The dialog wizard: RPC.
      [join("core", "new-project.ts")]: 1,
    };
    const counts: Record<string, number> = {};
    for (const f of files) {
      const n = [...code(f).matchAll(/\.ui\.(select|confirm|input)\s*\(/g)].length;
      if (n > 0) counts[relative(EXTENSIONS, f)] = n;
    }
    expect(counts).toEqual(allowed);
  });

  it("names every panel it opens with an id in PANEL_IDS, and every id is used", () => {
    const ids = new Set<string>();
    for (const f of files) {
      const c = code(f);
      for (const m of c.matchAll(
        /openPanel\s*(?:<[^(]*>)?\s*\(\s*[\w.]+\s*(?:as[^,]+)?,\s*"([a-z-]+)"/g,
      ))
        ids.add(m[1] as string);
      for (const m of c.matchAll(/hostedOverlay\s*\(\s*"([a-z-]+)"/g)) ids.add(m[1] as string);
      for (const m of c.matchAll(/show\s*<[^(]*>\s*\(\s*ctx,\s*"([a-z-]+)"/g))
        ids.add(m[1] as string);
    }
    expect([...ids].sort()).toEqual([...PANEL_IDS].sort());
  });
});

/** One panel in one mode, as the in-view check drives it. */
interface Case {
  id: PanelId;
  name: string;
  sizing: PanelSizing;
  panel: HostedPanel;
  /** Text that must be in view: the key hints. */
  keys: RegExp;
  /** The selected row, when there is one. */
  selected?: RegExp;
  /** Other text that must be in view at every size the panel is drawn at. */
  inView?: RegExp[];
  /** The panel's state, to compare after the sizes. */
  state(): unknown;
}

const tmp = tempDir("tapeloop-panels-");
let restoreGit: () => void;
let view: FlowView;
let fresh: string;
beforeAll(() => {
  restoreGit = isolateGit(tmp.path);
  const dir = buildState("sky", "ready", tmp.path);
  view = flowView(projectStatus(detectProject(dir, templates)));
  fresh = buildState("sky", "fresh", tmp.path);
});
afterAll(() => {
  restoreGit();
  tmp.cleanup();
});

const LONG = Array.from(
  { length: 40 },
  (_, i) => `M src/module_${i}.v (a changed file the commit would take)`,
).join("\n");

function dialogCases(): Case[] {
  const choice = selectComponent(
    `TapeLoop asks before this command\n\n${LONG}`,
    ["Allow", "Allow git commit for the rest of this run", "Block"],
    theme,
    keys,
    () => {},
    caps,
  );
  choice.handleInput("\x1b[B");
  const many = selectComponent(
    "Cancel which sub-agent?",
    Array.from({ length: 30 }, (_, i) => `implementer ${i}: building item ${i}`),
    theme,
    keys,
    () => {},
    caps,
  );
  for (let i = 0; i < 24; i++) many.handleInput("\x1b[B");
  const confirm = selectComponent(
    `Push to octo/adder?\n${LONG}`,
    ["Yes", "No"],
    theme,
    keys,
    () => {},
    caps,
  );
  const input = inputComponent(`Label for ui[0]\n${LONG}`, theme, keys, () => {}, caps);
  for (const ch of "enable") input.handleInput(ch);
  const typed = typedConfirmComponent(
    "Make the repository public?",
    LONG,
    "octo/adder",
    theme,
    keys,
    () => {},
    caps,
  );
  for (const ch of "octo/ad") typed.handleInput(ch);
  // Deep research's plan (ADR 0014): five questions, the third selected.
  const list = listEditorComponent(
    `Edit the research questions: a UART transmitter\n${LONG}`,
    Array.from(
      { length: 5 },
      (_, i) => `Question ${i + 1}: ${"what others built and how big it was. ".repeat(2)}`,
    ),
    theme,
    keys,
    () => {},
    caps,
  );
  for (let i = 0; i < 2; i++) list.handleInput("\x1b[B");
  return [
    {
      id: "select",
      name: "guard: allow for the run",
      sizing: DIALOG_SIZING,
      panel: choice,
      keys: /esc cancel/,
      selected: /› Allow git commit/,
      state: () => choice.selectedIndex,
    },
    {
      id: "select",
      name: "thirty choices",
      sizing: DIALOG_SIZING,
      panel: many,
      keys: /esc cancel/,
      selected: /› implementer 24:/,
      state: () => many.selectedIndex,
    },
    {
      id: "confirm",
      name: "push with a long message",
      sizing: DIALOG_SIZING,
      panel: confirm,
      keys: /esc cancel/,
      selected: /› Yes/,
      state: () => confirm.selectedIndex,
    },
    {
      id: "input",
      name: "typed text",
      sizing: DIALOG_SIZING,
      panel: input,
      keys: /esc cancel/,
      selected: /enable/,
      state: () => input.value,
    },
    {
      id: "typed-confirm",
      name: "typed name",
      sizing: DIALOG_SIZING,
      panel: typed,
      keys: /esc cancel/,
      selected: /octo\/ad/,
      state: () => "typed",
    },
    {
      id: "list-editor",
      name: "five research questions",
      sizing: DIALOG_SIZING,
      panel: list,
      keys: /esc/,
      selected: /> 3\. Question 3/,
      state: () => list.items.join("|"),
    },
  ];
}

function questionCases(): Case[] {
  const questions = ["clock", "tiles", "pins"].map((id, n) => ({
    id,
    label: id,
    prompt: `Question ${n + 1}: which ${id} should the design use? ${"Some context. ".repeat(6)}`,
    options: Array.from({ length: 6 }, (_, i) => ({
      label: `Option ${i + 1} for ${id}`,
      description: `What option ${i + 1} means, at some length so that it wraps on a narrow screen.`,
    })),
    allowOther: true,
  }));
  const c = questionComponent(
    questions,
    theme as never,
    { requestRender() {} },
    () => {},
    (t) => new Editor({ requestRender() {} } as never, t),
    "truecolor",
  );
  for (let i = 0; i < 4; i++) c.handleInput("\x1b[B");
  return [
    {
      id: "question",
      name: "three questions, the fifth option chosen",
      sizing: QUESTION_SIZING,
      panel: c,
      keys: /esc cancel/,
      selected: /› 5\. Option 5/,
      state: () => "q",
    },
  ];
}

function dashboardCases(): Case[] {
  const state = { selected: 4, detail: false, scroll: 0 };
  const detail = { selected: 4, detail: true, scroll: 0 };
  const panel = (s: typeof state): HostedPanel => ({
    render: (b) => dashboardPanel(view, b.width, b.height, s, k()).lines,
  });
  return [
    {
      id: "dashboard",
      name: "stages",
      sizing: dashboardSizing(() => view, state, k),
      panel: panel(state),
      keys: /esc/,
      selected: /harden/i,
      state: () => ({ ...state }),
    },
    {
      id: "dashboard",
      name: "a stage's evidence",
      sizing: dashboardSizing(() => view, detail, k),
      panel: panel(detail),
      keys: /esc/,
      state: () => ({ ...detail }),
    },
  ];
}

function pinsCases(): Case[] {
  const template = templates.find((t) => t.id === "sky");
  if (!template) throw new Error("sky");
  const plan = readPinPlan(fresh, template);
  const cursor: PinCursor = { group: 2, index: 7 };
  const infoCursor: PinCursor = { group: 0, index: 0 };
  pinInput(plan, infoCursor, "i");
  const editing: PinCursor = { group: 1, index: 3 };
  pinInput(plan, editing, "\r");
  for (const ch of "sum") pinInput(plan, editing, ch);
  const p = (c: typeof cursor): HostedPanel => ({
    render: (b) => pinsPanel(plan, c, b.width, b.height, k()),
  });
  return [
    {
      id: "pins",
      name: "the last pin selected",
      sizing: pinsSizing(plan),
      panel: p(cursor),
      keys: /esc close/,
      selected: /›\s*uio\[7\]/,
      state: () => ({ ...cursor }),
    },
    {
      id: "pins",
      name: "a label being typed",
      sizing: pinsSizing(plan),
      panel: p(editing),
      keys: /enter keep/,
      selected: /sum/,
      state: () => editing.editing,
    },
    {
      id: "pins",
      name: "the information view",
      sizing: pinsSizing(plan),
      panel: p(infoCursor),
      keys: /esc|↑↓/,
      state: () => infoCursor.info?.scroll,
    },
  ];
}

function shuttleCases(): Case[] {
  const gf = templates.find((t) => t.id === "gf");
  if (!gf) throw new Error("gf");
  const input = { template: gf, info: shuttleHelp(gf, "shuttle") };
  const s1 = startState(input);
  const s2 = startState(input);
  shuttlePanelInput(input, s2, "\r", 30);
  const s3 = startState(input);
  shuttlePanelInput(input, s3, "i", 30);
  const p = (s: typeof s1): HostedPanel => ({
    render: (b) => shuttlePanel(input, s, b.width, b.height, k()),
  });
  return [
    {
      id: "shuttle",
      name: "the shuttle step",
      sizing: SHUTTLE_SIZING,
      panel: p(s1),
      keys: /esc cancel/,
      selected: /›/,
      state: () => ({ ...s1 }),
    },
    {
      id: "shuttle",
      name: "the tile step",
      sizing: SHUTTLE_SIZING,
      panel: p(s2),
      keys: /esc cancel/,
      selected: /›/,
      state: () => ({ ...s2 }),
    },
    {
      id: "shuttle",
      name: "the information view",
      sizing: SHUTTLE_SIZING,
      panel: p(s3),
      keys: /esc|↑↓/,
      state: () => s3.info?.scroll,
    },
  ];
}

/** The form at every step, with text typed into each field before moving on. */
function formCases(): Case[] {
  const cwd = join(tmp.path, "home", "work");
  mkdirSync(cwd, { recursive: true });
  const cases: Case[] = [];
  const steps: { name: string; type?: string; keys: string[] }[] = [
    { name: "template", keys: ["\x1b[B", "\r"] },
    { name: "shuttle", keys: ["\r"] },
    { name: "tile", keys: ["\r"] },
    { name: "title", type: "Adder", keys: ["\r"] },
    { name: "author", type: "Octo Cat", keys: ["\r"] },
    { name: "description", type: "Adds numbers", keys: ["\r"] },
    { name: "tiles", keys: ["\r"] },
    { name: "top module", keys: ["\r"] },
    { name: "pins choice", keys: ["\x1b[B", "\r"] },
    { name: "pins", type: "ui[0]=a, uo[0]=sum", keys: ["\r"] },
    { name: "directory", keys: ["\r"] },
    { name: "github", keys: ["\x1b[B", "\r"] },
    { name: "repository", keys: ["\r"] },
    { name: "visibility", keys: ["\r"] },
    { name: "create", keys: [] },
  ];
  // One form per step, walked to that step, with that step's text typed.
  steps.forEach((step, n) => {
    const form = new ProjectForm(templates, parseNewArgs([]).args, {
      cwd,
      home: join(tmp.path, "home"),
    });
    const c = projectFormComponent(
      form,
      theme as never,
      keys,
      () => {},
      () => {},
      { rows: () => 40, caps },
    );
    for (const prev of steps.slice(0, n)) {
      for (const ch of prev.type ?? "") c.handleInput(ch);
      for (const key of prev.keys) c.handleInput(key);
    }
    for (const ch of step.type ?? "") c.handleInput(ch);
    cases.push({
      id: "new-project",
      name: `step: ${step.name}${step.type ? " (typed)" : ""}`,
      sizing: formSizing(form),
      panel: c,
      keys: /esc|enter/,
      ...(step.type
        ? { selected: new RegExp(step.type.slice(0, 5).replace(/[[\]]/g, "\\$&")) }
        : {}),
      state: () => [form.index, form.current()],
    });
  });
  // The pins step's information view.
  const form = new ProjectForm(
    templates,
    parseNewArgs([
      "--template",
      "sky",
      "--shuttle",
      "later",
      "--tile",
      "none",
      "--title",
      "A",
      "--author",
      "B",
      "--description",
      "C",
    ]).args,
    { cwd, home: join(tmp.path, "home") },
  );
  const c = projectFormComponent(
    form,
    theme as never,
    keys,
    () => {},
    () => {},
    { rows: () => 40, caps },
  );
  c.handleInput("\r");
  c.handleInput("\r");
  c.handleInput("\x1b[B");
  c.handleInput("\r");
  c.handleInput("\x1bOP");
  cases.push({
    id: "new-project",
    name: "the pins information view",
    sizing: formSizing(form),
    panel: c,
    keys: /esc|↑↓/,
    state: () => form.index,
  });
  const cover = creationCover(form, theme, { rows: () => 40, caps });
  cover.setLines(["Fetching the template", "Filling in info.yaml", "Making the git repository"]);
  cases.push({
    id: "creation-cover",
    name: "creating",
    sizing: formSizing(form),
    panel: cover,
    keys: /New project · creating/,
    state: () => 0,
  });
  return cases;
}

/**
 * Live information as it was on 2026-12-04, when no shuttle had a tile for the public, around `f`
 * (ADR 0011, Amendments, 2026-12-05); afterwards the unit tests' fixed clock and no live data.
 */
function onDec4<T>(f: () => T): T {
  setLiveSources(noPublicTileSources());
  setLiveClock(() => NO_PUBLIC_TILES_NOW);
  setLiveZone("Asia/Singapore");
  try {
    return f();
  } finally {
    setLiveSources(emptySources());
    setLiveClock(() => LIVE_TEST_NOW);
    setLiveZone("UTC");
  }
}

/** A hosted panel drawn on 2026-12-04. */
function drawnOnDec4(p: HostedPanel): HostedPanel {
  return { render: (b) => onDec4(() => p.render(b)), dispose: () => p.dispose?.() };
}

/**
 * The new-project form and /shuttle on 2026-12-04 (ADR 0006 and ADR 0011, Amendments, 2026-12-05):
 * every template's card in view on the template step at every size the form is drawn at, and the
 * summary's Shuttle line in view without scrolling.
 */
function noPublicTileCases(): Case[] {
  const cwd = join(tmp.path, "home", "work-dec4");
  mkdirSync(cwd, { recursive: true });
  const formAt = (walk: (c: ReturnType<typeof projectFormComponent>) => void) =>
    onDec4(() => {
      const form = new ProjectForm(templates, parseNewArgs([]).args, {
        cwd,
        home: join(tmp.path, "home"),
      });
      const c = projectFormComponent(
        form,
        theme as never,
        keys,
        () => {},
        () => {},
        { rows: () => 40, caps },
      );
      walk(c);
      return { form, c };
    });
  const cases: Case[] = [];
  templates.forEach((t, i) => {
    const { form, c } = formAt((c) => {
      for (let n = 0; n < i; n++) c.handleInput("\x1b[B");
    });
    const label = t.label.replace(/[()]/g, "\\$&");
    cases.push({
      id: "new-project",
      name: `2026-12-04: the template step at ${t.id}`,
      sizing: formSizing(form),
      panel: drawnOnDec4(c),
      keys: /esc|enter/,
      selected: new RegExp(`› ${i + 1}`),
      // The card's title: the template's own box, never left out.
      inView: [new RegExp(`[╭┌]─ ${i + 1}  ${label}`)],
      state: () => [form.index, form.current()],
    });
  });
  for (const id of ["gf", "sky"]) {
    const at = templates.findIndex((t) => t.id === id);
    const { form, c } = formAt((c) => {
      for (let n = 0; n < at; n++) c.handleInput("\x1b[B");
      c.handleInput("\r"); // the shuttle step, at the most useful shuttle or Decide later
      c.handleInput("\r"); // the tile step
      c.handleInput("\r"); // no tile yet
      for (const v of ["Adder", "Octo Cat", "Adds numbers"]) {
        for (const ch of v) c.handleInput(ch);
        c.handleInput("\r");
      }
      for (let n = 0; n < 5; n++) c.handleInput("\r"); // tiles, top module, pins, directory, local
    });
    if (id === "gf")
      cases.push({
        id: "new-project",
        name: "2026-12-04: the summary for gf",
        sizing: formSizing(form),
        panel: drawnOnDec4(c),
        keys: /esc|enter/,
        selected: /› Create/,
        inView: [/Shuttle: ttgf26e/],
        state: () => [form.index, form.current()],
      });
    else
      cases.push({
        id: "new-project",
        name: "2026-12-04: the summary for sky",
        sizing: formSizing(form),
        panel: drawnOnDec4(c),
        keys: /esc|enter/,
        selected: /› Create/,
        inView: [/Shuttle: decide later/],
        state: () => [form.index, form.current()],
      });
  }
  const gf = templates.find((t) => t.id === "gf");
  if (!gf) throw new Error("gf");
  const input = onDec4(() => ({ template: gf, info: shuttleHelp(gf, "shuttle") }));
  const s = onDec4(() => startState(input));
  cases.push({
    id: "shuttle",
    name: "2026-12-04: /shuttle on gf",
    sizing: SHUTTLE_SIZING,
    panel: drawnOnDec4({ render: (b) => shuttlePanel(input, s, b.width, b.height, k()) }),
    keys: /esc cancel/,
    selected: /›/,
    state: () => ({ ...s }),
  });
  return cases;
}

function chipCases(): Case[] {
  const die = { left: 0, bottom: 0, right: 161, top: 111.52 };
  const layers = Array.from({ length: 33 }, (_, i) => ({
    index: i,
    name: `layer${i}.drawing - ${i}/20`,
    source: `${i}/20@1`,
    layer: i,
    datatype: 20,
    fill: "#336699",
    frame: "#336699",
    dither: 1,
    visible: true,
    used: true,
  }));
  const root = join(tmp.path, "chip");
  const server = {
    async render(r: { out: string }) {
      mkdirSync(dirname(r.out), { recursive: true });
      writeFileSync(r.out, "png");
      return { ms: 1 };
    },
    stop() {},
  };
  const tui = {
    terminal: { columns: 120, rows: 40, write() {} },
    requestRender() {},
    addInputListener: () => () => {},
  };
  const make = (stale: boolean) =>
    chipViewComponent(
      {
        root,
        layout: {
          found: true,
          gds: "/p/a.gds",
          rel: "runs/wokwi/final/gds/a.gds",
          top: "tt_um_example",
          pdk: "sky130A",
          lyp: "/pdk/a.lyp",
          written: new Date(),
        },
        provenance: stale
          ? {
              origin: "harden of …",
              stale: "Stale: the design changed since this harden (src/project.v changed).",
            }
          : { origin: "harden of …", current: "The design has not changed since this harden." },
        server: server as never,
        renderer: "KLayout 0.30.8",
        opened: { top: "tt_um_example", tops: ["tt_um_example"], dbu: 0.001, die, layers },
        gdsHash: "a".repeat(64),
        lypHash: "b".repeat(64),
        support: {
          graphics: true,
          placeholders: true,
          cell: { widthPx: 10, heightPx: 20, source: "cell" },
          complete: true,
        },
        mouse: false,
      },
      tui,
      k,
      () => {},
      { width: 118, height: 38 },
    );
  const picture = make(false);
  const stale = make(true);
  const list = make(false);
  list.handleInput("l");
  for (let i = 0; i < 25; i++) list.handleInput("\x1b[B");
  const info = make(false);
  info.handleInput("i");
  return [
    {
      id: "view-chip",
      name: "the picture",
      sizing: CHIP_SIZING,
      panel: picture,
      keys: /q close|q$|\bq\b/,
      state: () => picture.state.view,
    },
    {
      id: "view-chip",
      name: "a stale layout",
      sizing: CHIP_SIZING,
      panel: stale,
      keys: /\bq\b/,
      selected: /Stale/,
      state: () => stale.state.mode,
    },
    {
      id: "view-chip",
      name: "the layer list",
      sizing: CHIP_SIZING,
      panel: list,
      keys: /esc back/,
      selected: /›.*layer25\.drawing/,
      state: () => list.state.cursor,
    },
    {
      id: "view-chip",
      name: "the information view",
      sizing: CHIP_SIZING,
      panel: info,
      keys: /esc back/,
      state: () => info.state.mode,
    },
  ];
}

function chipArtCases(): Case[] {
  const root = fresh;
  const at = (o: Parameters<typeof artPanel>[0], keys: string[] = []) => {
    const p = artPanel(o, k);
    for (const key of keys) p.c.handleInput(key);
    return p.c;
  };
  const picture = at({ root });
  for (const ch of "/Users/someone/Pictures/a long folder name/logo.png") picture.handleInput(ch);
  const place = at({ root, initial: true });
  const placeList = at({ root, initial: true }, ["\t", "\x1b[B", "\x1b[B", "\x1b[B"]);
  const style = at({ root, initial: true }, ["\x1b", "\x1b"]);
  const styleList = at({ root, initial: true }, ["\x1b", "\x1b", "\t"]);
  const adjust = at({ root, initial: true }, ["\x1b"]);
  const typing = at({ root, initial: true }, ["\x1b", "1", "2"]);
  const apply = at({ root, initial: true }, ["\r"]);
  const changes = at({ root, initial: true }, ["\r", "\x1b[A"]);
  changes.handleInput("\r");
  for (let i = 0; i < 30; i++) changes.handleInput("\x1b[B");
  const help = at({ root, initial: true }, ["?"]);
  const offer = artPanel(
    {
      root,
      initial: true,
      offer: {
        title: "Check the art with CI's own precheck rules?",
        text: ["It needs a Docker image of about 1.5 GB."],
        commands: ["docker build -t tapeloop-precheck:x ."],
        declined: true,
        decline() {},
        run: async () => ({ ok: true, line: "" }),
      },
    },
    k,
  ).c;
  offer.handleInput("R");
  const info = at({ root, initial: true }, ["i"]);
  const layers = at({ root, initial: true }, ["l"]);
  const numbers = at({ root, initial: true, pictures: false });
  const back = at({ root, initial: true }, ["\x1b", "\x1b", "\x1b"]);
  const cases: [string, ReturnType<typeof at>, RegExp, RegExp | undefined][] = [
    ["the picture's path", picture, /esc cancel|esc/, undefined],
    ["placing: moving the art", place, /esc back|esc/, undefined],
    ["placing: the settings", placeList, /esc back|esc/, /▌/],
    ["the four styles", style, /esc back|esc/, undefined],
    ["the four styles: the settings", styleList, /esc back|esc/, /▌/],
    ["adjusting", adjust, /esc back|esc/, /▌/],
    ["a number typed", typing, /esc cancel|esc/, undefined],
    ["applying", apply, /esc back|esc/, /▌/],
    ["the changes", changes, /esc back/, undefined],
    ["help", help, /esc back/, /KEYS|↑ \d+ more|↓ \d+ more/],
    ["the real check's offer", offer, /esc back/, /▌/],
    ["the information", info, /esc back/, undefined],
    ["the layer list", layers, /esc back/, /›/],
    ["no pictures: the numbers", numbers, /esc back|esc/, undefined],
    ["back to the picture", back, /esc close|esc/, /▌/],
  ];
  return cases.map(([name, panel, keys, selected]) => ({
    id: "chip-art" as const,
    name,
    sizing: CHIP_ART_SIZING,
    panel,
    keys,
    ...(selected ? { selected } : {}),
    state: () => [panel.step, panel.work?.placement, panel.mode, panel.overlay, panel.focus],
  }));
}

/** The screens every case goes through: larger and smaller, too small, and back. */
const SCREENS: [number, number][] = [
  [120, 40],
  [160, 50],
  [100, 30],
  [80, 24],
  [70, 22],
  [60, 20],
  [50, 18],
  [44, 16],
  [36, 14],
  [24, 10],
  [12, 5],
  [90, 28],
  [200, 60],
  [120, 40],
];

describe("every panel stays wholly on screen", () => {
  it("has cases for every id in PANEL_IDS", () => {
    const all = allCases();
    for (const id of PANEL_IDS)
      expect(
        all.some((c) => c.id === id),
        `no case for ${id}`,
      ).toBe(true);
  });

  let cached: Case[] | undefined;
  // The panels close before the folder goes (the file's afterAll): an open one's timers would
  // otherwise draw into the project again after it was removed.
  afterAll(() => {
    for (const c of cached ?? []) (c.panel as { dispose?: () => void }).dispose?.();
    closeArtPanels();
  });
  function allCases(): Case[] {
    cached ??= [
      ...dialogCases(),
      ...questionCases(),
      ...dashboardCases(),
      ...pinsCases(),
      ...shuttleCases(),
      ...formCases(),
      ...noPublicTileCases(),
      ...chipCases(),
      ...chipArtCases(),
    ];
    return cached;
  }

  it("through a series of sizes: inside the screen, no row too long, keys and selection in view, the needs-more-room panel when too small, and the state kept", {
    timeout: 120_000,
  }, () => {
    const failures: string[] = [];
    for (const c of allCases()) {
      const before = JSON.stringify(c.state());
      let sawRoom = false;
      let sawPanel = false;
      for (const [columns, rows] of SCREENS) {
        const tui = { terminal: { columns, rows }, requestRender() {} };
        const host = hostComponent(c.id, c.sizing, c.panel, tui, theme, caps);
        const o = hostOverlayOptions(c.sizing, () => tui)();
        const lines = host.render(o.width);
        const at = `${c.id} · ${c.name} · ${columns}×${rows}`;
        const plain = lines.map((l) => stripTerminalSequences(l));
        if (o.width > Math.max(1, columns - 2 * SCREEN_MARGIN_X) && columns > 2 * SCREEN_MARGIN_X)
          failures.push(`${at}: box ${o.width} wide on a ${columns}-column screen`);
        if (lines.length > o.maxHeight)
          failures.push(`${at}: ${lines.length} rows in a ${o.maxHeight}-row box`);
        if (lines.length > rows - (rows > 2 * SCREEN_MARGIN_Y ? 2 * SCREEN_MARGIN_Y : 0))
          failures.push(`${at}: ${lines.length} rows on a ${rows}-row screen`);
        lines.forEach((l, i) => {
          if (visibleWidth(l) > o.width)
            failures.push(`${at}: row ${i} is ${visibleWidth(l)} wide`);
        });
        const box = panelBox({ width: columns, height: rows }, c.sizing);
        if (!box) {
          sawRoom = true;
          if (!/needs (more )?room/i.test(plain.join(" ").replace(/[\s│]+/g, " ")))
            failures.push(`${at}: too small, but no "needs more room"`);
          continue;
        }
        sawPanel = true;
        const text = plain.join("\n");
        if (text.includes("needs more room"))
          failures.push(`${at}: drew "needs more room" in a ${box.width}×${box.height} box`);
        if (!c.keys.test(text)) failures.push(`${at}: the key hints are not in view`);
        if (c.selected && !c.selected.test(text))
          failures.push(`${at}: the selected row is not in view`);
        for (const re of c.inView ?? [])
          if (!re.test(text)) failures.push(`${at}: ${re} is not in view`);
      }
      if (!sawRoom) failures.push(`${c.id} · ${c.name}: never too small in the series`);
      if (!sawPanel) failures.push(`${c.id} · ${c.name}: never drawn in the series`);
      if (JSON.stringify(c.state()) !== before) failures.push(`${c.id} · ${c.name}: state changed`);
    }
    expect(violations).toEqual([]);
    expect(failures).toEqual([]);
  });
});
