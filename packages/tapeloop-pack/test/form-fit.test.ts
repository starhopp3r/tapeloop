// The new-project form, six rows taller since 2026-12-05, at every size from the smallest the panel
// host draws it at (ADR 0006, Amendments, 2026-12-05, the second):
//
// - every step, its information views, the discard question and an error, with the recorded shuttle
//   information, an ordinary day with a shuttle open (the 2026-11-27 fixtures) and 2026-12-04 (no
//   tile for the public): drawn, not "needs more room", inside its box, the key hints and the
//   selected row in view, and no line ending in "…" or "..." (a cut); /shuttle the same;
// - enter and esc do what they say at the smallest sizes and at the usual ones;
// - the smallest screen at which no step scrolls anything, found by drawing, for both days;
// - nothing left out silently (ADR 0006, Amendments, 2026-12-05, the third): at every size, what a
//   step says (its hint, choices and notes, the card, the notice, the shuttle heading and details,
//   the tile note, an error) is on the step whole, or the step shows the pointer ("i more" or "F1
//   more") and its information view says it; the pointer shows exactly when something is left out;
//   and from 60×20 every choice of every step is in view, at a shorter form where it must be.
//
// How a cut is told from a scroll marker: a cut ends a row (or a box's title) in "…" once the box's
// lines and the padding are taken off (endsInEllipsis); the panel host's markers say "↑ 3 more" or
// "↓ 3 more" and the answers box's "… 2 earlier", which end in a word.
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import {
  emptySources,
  type InfoDoc,
  type LiveSources,
  liveInfo,
  liveNow,
  loadTemplates,
  movedTemplatesParts,
  noticeForms,
  ProjectForm,
  parseChipsSource,
  parseNewArgs,
  parseShuttleApi,
  setLiveClock,
  setLiveSources,
  setLiveZone,
  shuttleChoicesFor,
  shuttleDetail,
  shuttleHelp,
  shuttleStepHeading,
  TILE_CHOICES,
  tileNote,
} from "@tapeloop/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isolateGit, tempDir } from "../../shared/test/helpers.ts";
import { LIVE_TEST_NOW } from "../../shared/test/live-clock.setup.ts";
import {
  NO_PUBLIC_TILES_NOW,
  noPublicTileSources,
  templatesWaitSources,
} from "../../shared/test/no-public-tiles.ts";
import type { UiCaps } from "../extensions/ui/caps.ts";
import { endsInEllipsis } from "../extensions/ui/fit-text.ts";
import { ink } from "../extensions/ui/ink.ts";
import { LEFT_OUT_HEADING } from "../extensions/ui/left-out.ts";
import {
  type HostedPanel,
  hostComponent,
  hostOverlayOptions,
  type PanelSizing,
  panelBox,
  type Size,
} from "../extensions/ui/panel-host.ts";
import {
  ANSWER_ROWS,
  ANSWERS_TITLE,
  FORM_MIN,
  formSizing,
  projectFormComponent,
} from "../extensions/ui/project-form.ts";
import {
  SHUTTLE_SIZING,
  shuttlePanel,
  shuttlePanelHint,
  shuttlePanelInfo,
  shuttlePanelInput,
  startState,
} from "../extensions/ui/shuttle-panel.ts";
import { CARD_LEVELS, cardText, renderCard } from "../extensions/ui/template-card.ts";
import { loadTheme } from "../extensions/ui/themes.ts";

const theme = loadTheme("tapeloop-dark");
const caps: UiCaps = { color: "truecolor", glyphs: "unicode" };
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

/**
 * The days the form is drawn on: the recorded values, an ordinary day, 2026-12-04, and 2026-12-04
 * with the templates that wait for newer tools (the template step only: the others are as dec4).
 */
type Day = "recorded" | "open" | "dec4" | "wait";
const DAYS: Day[] = ["recorded", "open", "dec4", "wait"];
const FIX = new URL("../../shared/test/fixtures/live/", import.meta.url);
/** 2026-11-27, 08:30 UTC: ttsky26e open with tiles for the public, ttsky26d full, the gf shuttles. */
function openDay(): LiveSources {
  const at = "2026-11-27T08:30:00.000Z";
  return {
    shuttles: {
      at,
      data: [
        ...parseShuttleApi(readFileSync(new URL("submission-stats.json", FIX), "utf8")).values(),
      ],
    },
    chips: {
      at,
      data: [...parseChipsSource(readFileSync(new URL("chips.html", FIX), "utf8")).values()],
    },
    heads: {},
    npm: {},
  };
}

/** `f` with the day's live information, clock and zone; afterwards the unit tests' defaults. */
function on<T>(day: Day, f: () => T): T {
  if (day === "open") {
    setLiveSources(openDay());
    setLiveClock(() => LIVE_TEST_NOW);
    setLiveZone("Asia/Singapore");
  } else if (day === "dec4" || day === "wait") {
    setLiveSources(day === "wait" ? templatesWaitSources() : noPublicTileSources());
    setLiveClock(() => NO_PUBLIC_TILES_NOW);
    setLiveZone("Asia/Singapore");
  }
  try {
    return f();
  } finally {
    setLiveSources(emptySources());
    setLiveClock(() => LIVE_TEST_NOW);
    setLiveZone("UTC");
  }
}

const tmp = tempDir("tapeloop-form-fit-");
// The summary shows the directory's absolute path, so the rows it takes depend on how long the
// home's path is. The temporary folder is long on macOS (/var/folders/…) and short on Linux
// (/tmp/…), so the home is padded to one length everywhere: 87 characters, the length the sizes
// below were measured at on macOS (a typical home, such as /Users/ada, is shorter, so its summary
// takes no more rows than this).
const HOME_LENGTH = 87;
const homeRoom = HOME_LENGTH - tmp.path.length - 1;
// With a temporary folder too long to pad (TMPDIR set deep), the sizes cannot be checked: that
// test is skipped and says why; every other test runs.
const homePadded = homeRoom >= 1;
const home = homePadded ? join(tmp.path, "h".repeat(homeRoom)) : join(tmp.path, "home");
let restoreGit: () => void;
beforeAll(() => {
  restoreGit = isolateGit(tmp.path);
  mkdirSync(join(home, "work"), { recursive: true });
});
afterAll(() => {
  restoreGit();
  tmp.cleanup();
});

/** Each step in order: text typed into it, then the keys that answer it. */
const STEPS: { name: string; type?: string; keys: string[] }[] = [
  { name: "template", keys: ["\r"] },
  { name: "shuttle", keys: ["\r"] },
  { name: "tile", keys: ["\r"] },
  { name: "title", type: "Adder", keys: ["\r"] },
  { name: "author", type: "Octo Cat", keys: ["\r"] },
  { name: "description", type: "Adds two 4-bit numbers on every rising clock edge", keys: ["\r"] },
  { name: "tiles", keys: ["\r"] },
  { name: "top module", keys: ["\r"] },
  { name: "pins choice", keys: ["\x1b[B", "\r"] },
  { name: "pins", type: "ui[0]=a, ui[1]=b, uo[0]=sum, uo[1]=carry", keys: ["\r"] },
  { name: "directory", keys: ["\r"] },
  { name: "github", keys: ["\x1b[B", "\r"] },
  { name: "repository", keys: ["\r"] },
  { name: "visibility", keys: ["\r"] },
  { name: "create", keys: [] },
];

/** The steps whose words come from the live information. */
const LIVE_STEPS = ["shuttle", "tile", "create"];

interface Drawn {
  name: string;
  day: Day;
  sizing: PanelSizing;
  panel: HostedPanel;
  keys: RegExp;
  selected?: RegExp;
  /**
   * What the step says, each whole (the test's own list, from the form's and the live words), and
   * its information view: open, the content as last drawn, close. None for an information view.
   */
  says?: () => string[];
  info?: { open(): void; doc(): InfoDoc | undefined; close(): void };
}

/** What a step of the form says, each part whole, with `choice` highlighted. */
function formSays(form: ProjectForm, choice: number): string[] {
  const s = form.step();
  const value = s.choices?.[choice]?.value ?? "";
  const out = [s.hint];
  for (const c of s.choices ?? []) out.push(c.label, c.note ?? "");
  if (s.id === "template") {
    const now = liveNow();
    const moved = movedTemplatesParts(form.templates, liveInfo(form.templates, now).templates, now);
    if (moved.length > 0) out.push(noticeForms(moved)[0] ?? "");
    const t = form.templates[choice];
    if (t) out.push(...cardText(t));
  }
  if (s.id === "shuttle") out.push(form.shuttleHeading() ?? "", ...form.shuttleDetail(value));
  if (s.id === "tile") out.push(...form.tileNote(value));
  if (form.asks[0]) out.push(`${form.asks[0].title} ${form.asks[0].message}`);
  else if (form.error) out.push(form.error);
  return out.filter((x) => x !== "");
}

/** The form's checks of what it says and its information view. */
function formInfo(
  day: Day,
  form: ProjectForm,
  c: ReturnType<typeof projectFormComponent>,
  also: readonly string[] = [],
): Pick<Drawn, "says" | "info"> {
  return {
    says: () => on(day, () => [...formSays(form, c.choice), ...also]),
    info: {
      open: () => on(day, () => c.handleInput("\x1bOP")),
      doc: () => c.infoDoc,
      close: () => on(day, () => c.handleInput("\x1b")),
    },
  };
}

/** A form on `day` for template `at`, walked to step `n` with that step's text typed. */
function formAt(day: Day, at: number, n: number, extra: string[] = []) {
  return on(day, () => {
    const cwd = join(home, "work");
    const form = new ProjectForm(templates, parseNewArgs([]).args, {
      cwd,
      home,
    });
    const done: { value?: unknown; called: boolean } = { called: false };
    const c = projectFormComponent(
      form,
      theme as never,
      keys,
      (v) => {
        done.called = true;
        done.value = v;
      },
      () => {},
      { rows: () => 40, caps },
    );
    for (let i = 0; i < at; i++) c.handleInput("\x1b[B");
    for (const step of STEPS.slice(0, n)) {
      for (const ch of step.type ?? "") c.handleInput(ch);
      for (const key of step.keys) c.handleInput(key);
    }
    for (const ch of STEPS[n]?.type ?? "") c.handleInput(ch);
    for (const key of extra) c.handleInput(key);
    return { form, c, done };
  });
}

/** Every drawing of the form and /shuttle that the checks go through. */
function drawings(): Drawn[] {
  const out: Drawn[] = [];
  const gf = templates.findIndex((t) => t.id === "gf");
  const sky = templates.findIndex((t) => t.id === "sky");
  for (const day of DAYS) {
    // The template step at each template.
    templates.forEach((t, i) => {
      const { form, c } = formAt(day, i, 0);
      out.push({
        name: `${day}: template step at ${t.id}`,
        day,
        sizing: formSizing(form),
        panel: c,
        keys: /esc cancel/,
        selected: new RegExp(`› ${i + 1}`),
        ...formInfo(day, form, c),
      });
    });
    if (day === "wait") continue;
    // Every other step, with gf and sky.
    for (const [id, at] of [
      ["gf", gf],
      ["sky", sky],
    ] as const)
      STEPS.forEach((step, n) => {
        // The steps that say nothing live are the same on every day: with the recorded values only
        // those that do.
        if (n === 0 || (day === "recorded" && !LIVE_STEPS.includes(step.name))) return;
        const { form, c } = formAt(day, at, n);
        out.push({
          name: `${day}: ${id} step ${step.name}`,
          day,
          sizing: formSizing(form),
          panel: c,
          keys: /esc/,
          ...formInfo(day, form, c),
          ...(step.type
            ? { selected: new RegExp(step.type.slice(-4).replace(/[[\]]/g, "\\$&")) }
            : {}),
          ...(form.step().kind === "choice" ? { selected: /›/ } : {}),
        });
      });
    // The information views (i or F1), the discard question and an error.
    for (const [name, n, extra] of [
      ["shuttle information", 1, ["i"]],
      ["tile information", 2, ["i"]],
      ["pins information", 9, ["\x1bOP"]],
      ["discard question", 4, ["\x1b"]],
      ["directory question", 10, [..."\x7f".repeat(60), ..."new/parents/adder", "\r"]],
    ] as const) {
      const { form, c } = formAt(day, gf, n, [...extra]);
      out.push({
        name: `${day}: gf ${name}`,
        day,
        sizing: formSizing(form),
        panel: c,
        keys: /esc/,
        ...(name === "discard question"
          ? formInfo(day, form, c, [
              "Discard what you entered? The form closes and nothing is created.",
            ])
          : /question/.test(name)
            ? formInfo(day, form, c)
            : {}),
      });
    }
    const err = formAt(day, gf, 3);
    for (let i = 0; i < 5; i++) err.c.handleInput("\x7f");
    on(day, () => err.c.handleInput("\r"));
    out.push({
      name: `${day}: gf title left empty`,
      day,
      sizing: formSizing(err.form),
      panel: err.c,
      keys: /esc/,
      ...formInfo(day, err.form, err.c),
    });
    // /shuttle: both steps and the information view, on gf and sky.
    for (const id of ["gf", "sky"]) {
      const t = templates.find((x) => x.id === id);
      if (!t) throw new Error(id);
      const input = on(day, () => ({ template: t, info: shuttleHelp(t, "shuttle") }));
      for (const [name, key] of [
        ["shuttle step", undefined],
        ["tile step", "\r"],
        ["information", "i"],
      ] as const) {
        const s = on(day, () => startState(input));
        if (key) on(day, () => shuttlePanelInput(input, s, key, 30));
        let box: Size = { width: 0, height: 0 };
        out.push({
          name: `${day}: /shuttle on ${id}, ${name}`,
          day,
          sizing: SHUTTLE_SIZING,
          panel: {
            render: (b: Size) => {
              box = b;
              return shuttlePanel(input, s, b.width, b.height, ink(theme, caps));
            },
          },
          keys: /esc/,
          ...(name === "information"
            ? {}
            : {
                selected: /›/,
                says: () => on(day, () => shuttleSays(t, s.step, s.choice, s.shuttle)),
                info: {
                  open: () => on(day, () => shuttlePanelInput(input, s, "i", 30)),
                  doc: () =>
                    on(day, () =>
                      shuttlePanelInfo(input, s, box.width, box.height, ink(theme, caps)),
                    ),
                  close: () => on(day, () => shuttlePanelInput(input, s, "\x1b", 30)),
                },
              }),
        });
      }
    }
  }
  return out;
}

/** What a /shuttle step says, each part whole. */
function shuttleSays(
  t: (typeof templates)[number],
  step: "shuttle" | "tile",
  choice: number,
  shuttle: string | undefined,
): string[] {
  const choices =
    step === "shuttle" ? shuttleChoicesFor(t) : TILE_CHOICES.map((c) => ({ ...c, value: c.value }));
  const value = choices[choice]?.value ?? "";
  return [
    t.label,
    shuttlePanelHint(t, step),
    ...choices.map((c) => c.label),
    ...(step === "shuttle"
      ? [shuttleStepHeading(t) ?? "", ...shuttleDetail(t, value)]
      : tileNote(t, shuttle, value)),
  ].filter((x) => x !== "");
}

/** Text as compared: without spaces, line breaks and box lines, so wrapped text reads whole. */
function squash(text: string): string {
  return text.replace(/[\s│╭╮╰╯─|+-]/gu, "");
}

/** The pointer to what a step left out, in its key hints. */
const POINTER = /(?:^|· )(?:i|F1) more(?: ·|$)/;

/** A window of choices: "(3/5)" at the end of a row. */
const WINDOW = /\(\d+\/\d+\)\s*$/;

/** The smallest screen a sizing is drawn on: the fewest columns, and the fewest rows. */
function smallest(sizing: PanelSizing): Size {
  let width = 1;
  while (!panelBox({ width, height: 400 }, sizing)) width++;
  let height = 1;
  while (!panelBox({ width: 400, height }, sizing)) height++;
  return { width, height };
}

/** The panel drawn by the host on a screen, as plain rows. */
function draw(d: Drawn, screen: Size): string[] {
  const tui = { terminal: { columns: screen.width, rows: screen.height }, requestRender() {} };
  const host = hostComponent("new-project", d.sizing, d.panel, tui, theme, caps);
  const o = hostOverlayOptions(d.sizing, () => tui)();
  return on(d.day, () => host.render(o.width)).map((l) => stripTerminalSequences(l));
}

/**
 * The screens checked: every width from the smallest to 120 columns at the smallest height, 24
 * rows and 46 (from which the form is at its full height), and every height from the smallest to
 * 50 rows at the smallest width, 80 columns and 120.
 */
function screensFrom(min: Size): Size[] {
  const out = new Map<string, Size>();
  const add = (width: number, height: number) => out.set(`${width}x${height}`, { width, height });
  for (const height of [min.height, 24, 46])
    for (let width = min.width; width <= 120; width++) add(width, height);
  for (const width of [min.width, 80, 120])
    for (let height = min.height; height <= 50; height++) add(width, height);
  return [...out.values()];
}

/** The rows of a drawing that say something is scrolled out of view. */
const SCROLLED = /[↑↓] \d+ more|… \d+ earlier|\(\d+\/\d+\)\s*$|lines \d+–\d+ of \d+/;

/**
 * Whether a drawing has something out of view because of the screen's size: a scroll marker, a
 * window of choices or a scrolled information view; or "… N earlier" in an answers box the screen
 * made shorter than its ten rows (with eleven answers, as a GitHub project's last steps have, it
 * shows at any size).
 */
function scrolledBySize(rows: readonly string[]): boolean {
  const top = rows.findIndex((r) => r.includes(`─ ${ANSWERS_TITLE} `));
  const bottom = top < 0 ? -1 : rows.findIndex((r, i) => i > top && /[╰└]─/.test(r));
  const answerRows = top < 0 ? 0 : bottom - top - 1;
  return rows.some(
    (r) => SCROLLED.test(r) && !(/… \d+ earlier/.test(r) && answerRows >= ANSWER_ROWS),
  );
}

/** A drawing's words, without its frames and its key hints (which shorten by their own rule). */
function words(rows: readonly string[]): string[] {
  const body = rows.slice(0, Math.max(0, rows.map((r) => r.trim() !== "").lastIndexOf(true)));
  return body
    .join(" ")
    .replace(/[│╭╮╰╯─]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
}

describe("the smallest screen the form is drawn on", () => {
  it("is 42 columns by 18 rows, from the form's minimum box and the screen's margins", () => {
    const form = formAt("recorded", 0, 0).form;
    expect(FORM_MIN).toEqual({ width: 40, height: 16 });
    expect(smallest(formSizing(form))).toEqual({ width: 42, height: 18 });
    expect(panelBox({ width: 42, height: 18 }, formSizing(form))).toBeDefined();
    expect(panelBox({ width: 41, height: 18 }, formSizing(form))).toBeUndefined();
    expect(panelBox({ width: 42, height: 17 }, formSizing(form))).toBeUndefined();
    expect(smallest(SHUTTLE_SIZING)).toEqual({ width: 42, height: 14 });
  });
});

describe("every step at every size from the smallest up", () => {
  const all = drawings();
  for (const day of DAYS) {
    it(`${day}: drawn, keys and selection in view, no row cut with an ellipsis, nothing left out silently`, {
      timeout: 300_000,
    }, () => {
      const failures: string[] = [];
      let markers = 0;
      let left = 0;
      for (const d of all.filter((x) => x.day === day)) {
        const min = smallest(d.sizing);
        for (const screen of screensFrom(min)) {
          const rows = draw(d, screen);
          const at = `${d.name} · ${screen.width}×${screen.height}`;
          const text = rows.join("\n");
          if (/needs (more )?room/i.test(text)) {
            failures.push(`${at}: needs more room`);
            continue;
          }
          const box = panelBox(screen, d.sizing);
          if (!box || rows.length > box.height) failures.push(`${at}: ${rows.length} rows`);
          if (rows.some((r) => visibleWidth(r) > (box?.width ?? 0)))
            failures.push(`${at}: a row wider than the box`);
          if (!d.keys.test(rows.slice(-3).join("\n"))) failures.push(`${at}: no key hints`);
          if (d.selected && !d.selected.test(text)) failures.push(`${at}: no selected row`);
          for (const r of rows) if (endsInEllipsis(r)) failures.push(`${at}: cut: ${r.trim()}`);
          markers += rows.filter((r) => SCROLLED.test(r)).length;
          // From 60×20, every choice is in view: shorter forms before a window.
          if (screen.width >= 60 && screen.height >= 20 && rows.some((r) => WINDOW.test(r)))
            failures.push(`${at}: a window of choices`);
          if (!d.says) continue;
          // Nothing left out silently: each part is on the step whole, or the pointer shows and
          // the information view says it; the pointer shows only then.
          const shown = squash(rows.join("\n"));
          const missing = d.says().filter((p) => !shown.includes(squash(p)));
          const pointed = rows.slice(-3).some((r) => POINTER.test(r.trim()));
          if (pointed !== missing.length > 0)
            failures.push(
              `${at}: ${pointed ? "the pointer shows with nothing left out" : `left out without the pointer: ${missing.join(" | ")}`}`,
            );
          if (missing.length === 0 || !d.info) continue;
          left++;
          d.info.open();
          const view = draw(d, screen).join("\n");
          const doc = d.info.doc();
          d.info.close();
          if (!view.includes(LEFT_OUT_HEADING))
            failures.push(`${at}: the view does not open on it`);
          const said = squash((doc?.blocks ?? []).map((b) => b.text).join(" "));
          for (const p of missing)
            if (!said.includes(squash(p))) failures.push(`${at}: not in the view: ${p}`);
        }
      }
      // The scroll markers are drawn, and none was taken for a cut (the template step alone, on
      // the "wait" day, scrolls nothing).
      if (day !== "wait") expect(markers).toBeGreaterThan(0);
      // Something is left out at some size, so the checks above ran.
      if (day !== "recorded") expect(left).toBeGreaterThan(0);
      expect(failures.slice(0, 40)).toEqual([]);
    });
  }
});

describe("enter and esc on every step, at the smallest sizes and the usual ones", () => {
  const screens: Size[] = [
    ...Array.from({ length: 13 }, (_, i) => ({ width: 42, height: 18 + i })),
    { width: 60, height: 20 },
    { width: 80, height: 24 },
    { width: 100, height: 40 },
  ];
  it("enter answers the step and esc asks before discarding, or closes when nothing was entered", {
    timeout: 120_000,
  }, () => {
    const gf = templates.findIndex((t) => t.id === "gf");
    const failures: string[] = [];
    for (const screen of screens)
      STEPS.forEach((step, n) => {
        const at = `${step.name} · ${screen.width}×${screen.height}`;
        const render = (c: { render(b: Size): string[] }) => {
          const box = panelBox(screen, formSizing(templatesForm()));
          return on("dec4", () => c.render(box as Size)).map((l) => stripTerminalSequences(l));
        };
        // Enter.
        const a = formAt("dec4", gf, n);
        render(a.c);
        const before = a.form.index;
        on("dec4", () => a.c.handleInput("\r"));
        if (step.name === "create") {
          if (!a.done.called || !a.done.value) failures.push(`${at}: enter did not create`);
        } else if (a.form.index !== before + 1) failures.push(`${at}: enter stayed on the step`);
        // Esc.
        const b = formAt("dec4", gf, n);
        render(b.c);
        on("dec4", () => b.c.handleInput("\x1b"));
        if (n === 0) {
          if (!b.done.called || b.done.value !== undefined)
            failures.push(`${at}: esc did not close`);
          return;
        }
        const asked = render(b.c).join("\n");
        if (!asked.includes("Discard what you entered?") || !asked.includes("esc keep editing"))
          failures.push(`${at}: the discard question is not in view`);
        on("dec4", () => b.c.handleInput("\x1b"));
        if (b.done.called || b.form.index !== n) failures.push(`${at}: esc did not keep editing`);
        on("dec4", () => b.c.handleInput("\x1b"));
        on("dec4", () => b.c.handleInput("\r"));
        if (!b.done.called || b.done.value !== undefined)
          failures.push(`${at}: enter did not discard`);
      });
    expect(failures).toEqual([]);
  });
});

/** A form for its sizing alone. */
function templatesForm() {
  return formAt("recorded", 0, 0).form;
}

describe("the newcomer's heading (ADR 0006, Amendments, 2026-12-05, the second)", () => {
  // Colours as the theme writes them: the heading's, bold in the accent colour, and the warning's.
  const accent = (theme.fg("accent", "X") as string).split("X")[0] as string;
  const warning = (theme.fg("warning", "X") as string).split("X")[0] as string;
  const bold = (theme.bold("X") as string).split("X")[0] as string;
  const HEADING = /no tile (is available )?(to|for) the public/i;
  /** The rows that say the heading, with their colours. */
  const said = (rows: readonly string[]) =>
    rows.filter((r) => HEADING.test(stripTerminalSequences(r)));
  const isHeading = (rows: readonly string[]) => {
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) {
      expect(r).toContain(accent);
      expect(r).toContain(bold);
      expect(r).not.toContain(warning);
    }
  };
  const gf = templates.find((t) => t.id === "gf") as (typeof templates)[number];

  it("is in the heading colour, not the warning colour, on the template card at every level", () => {
    for (const level of CARD_LEVELS)
      isHeading(
        said(on("dec4", () => renderCard(gf, 3, true, 80, theme as never, undefined, level))),
      );
  });

  it("is in the heading colour on the Shuttle step and in /shuttle", () => {
    const { c } = formAt("dec4", templates.indexOf(gf), 1);
    isHeading(said(on("dec4", () => c.render({ width: 80, height: 41 }))));
    const input = on("dec4", () => ({ template: gf, info: shuttleHelp(gf, "shuttle") }));
    const s = on("dec4", () => startState(input));
    isHeading(said(on("dec4", () => shuttlePanel(input, s, 80, 41, ink(theme, caps)))));
  });

  it("leaves a closed PDK's line on the card in the warning colour: that one is a warning", () => {
    const sky = templates.find((t) => t.id === "sky") as (typeof templates)[number];
    const rows = on("dec4", () => renderCard(sky, 1, true, 80, theme as never, undefined, 0));
    const closed = rows.filter((r) => /No shuttle is open/.test(stripTerminalSequences(r)));
    expect(closed.length).toBeGreaterThan(0);
    for (const r of closed) expect(r).toContain(warning);
  });
});

// Where no step scrolls anything because of the screen's size (ADR 0006, Amendments, 2026-12-05,
// the second), found by drawing every step at every width with a binary search on the rows, on an
// ordinary day with a shuttle open and on 2026-12-04. The form is at most 41 rows tall, so at 44
// columns or fewer the summary scrolls at any height; from 57 columns 39 rows are enough at every
// width up to 200. The corners of the frontier are checked here, each with the size one column or
// one row smaller.
describe("the smallest screens on which no step scrolls", () => {
  const FRONTIER: Record<"open" | "dec4", [number, number][]> = {
    open: [
      [45, 46],
      [47, 45],
      [48, 44],
      [53, 43],
      [54, 40],
      [57, 39],
    ],
    dec4: [
      [42, 45],
      [43, 44],
      [47, 43],
      [48, 42],
      [54, 39],
    ],
  };
  for (const day of ["open", "dec4"] as const) {
    it.skipIf(!homePadded)(
      `on ${day === "open" ? "an ordinary day with a shuttle open" : "2026-12-04"}${homePadded ? "" : ` (skipped: the temporary folder ${tmp.path} is too long to pad the home to ${HOME_LENGTH} characters)`}`,
      {
        timeout: 300_000,
      },
      () => {
        const ds = drawings().filter(
          (d) => d.day === day && !/information|question|empty|\/shuttle/.test(d.name),
        );
        const scrolling = (width: number, height: number) =>
          ds.find((d) => scrolledBySize(draw(d, { width, height })))?.name;
        const minW = FRONTIER[day][0]?.[0] ?? 42;
        for (const [w, h] of FRONTIER[day]) {
          expect(scrolling(w, h), `${w}x${h}`).toBeUndefined();
          if (w > 42) expect(scrolling(w - 1, h), `${w - 1}x${h}`).toBeDefined();
          expect(scrolling(w, h - 1), `${w}x${h - 1}`).toBeDefined();
        }
        expect(scrolling(200, 39), "200x39").toBeUndefined();
        expect(scrolling(200, 38), "200x38").toBeDefined();
        if (minW > 42) expect(scrolling(minW - 1, 80), `${minW - 1}x80`).toBeDefined();
      },
    );
  }
});
