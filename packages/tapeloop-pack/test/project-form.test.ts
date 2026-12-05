// biome-ignore-all lint/suspicious/noControlCharactersInRegex: these tests match terminal escape sequences.
// The new-project form's panel (ADR 0006, Amendments, 2026-11-26): one panel whose width and height
// never change between steps, answers so far, the field, validation and questions in place.
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { loadTemplates, type NewArgs, ProjectForm, parseNewArgs } from "@tapeloop/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { tempDir } from "../../shared/test/helpers.ts";
import { ROUND, SQUARE } from "../extensions/ui/box.ts";
import type { UiCaps } from "../extensions/ui/caps.ts";
import { BLOCK_GAP } from "../extensions/ui/panel.ts";
import {
  ANSWERS_TITLE,
  FORM_ROWS,
  formHeight,
  projectFormComponent,
} from "../extensions/ui/project-form.ts";
import { loadTheme, THEME_NAMES } from "../extensions/ui/themes.ts";
import { boxProblems } from "./box-geometry.ts";
import { panelProblems } from "./panel-geometry.ts";

const templates = loadTemplates();
const KEY: Record<string, string> = {
  "\r": "tui.select.confirm",
  "\x1b": "tui.select.cancel",
  "\x1b[A": "tui.select.up",
  "\x1b[B": "tui.select.down",
};
const keys = { matches: (d: string, a: string) => KEY[d] === a };
const SHIFT_TAB = "\x1b[Z";
let tmp: ReturnType<typeof tempDir>;
let cwd: string;
beforeAll(() => {
  tmp = tempDir("tapeloop-form-ui-");
  cwd = join(tmp.path, "home", "work");
  mkdirSync(cwd, { recursive: true });
});
afterAll(() => tmp.cleanup());

/**
 * Most tests answer the shuttle and tile steps with flags, so their keys go from the template
 * straight to the title as before; walk() and the shuttle tests answer them in the panel.
 */
const PAST_SHUTTLE = ["--shuttle", "later", "--tile", "none"];

function open(
  preset: NewArgs = parseNewArgs(PAST_SHUTTLE).args,
  theme: (typeof THEME_NAMES)[number] = "tapeloop-dark",
  rows = 40,
  where = { cwd, home: join(tmp.path, "home") },
  caps: UiCaps = { color: "truecolor", glyphs: "unicode" },
) {
  const form = new ProjectForm(templates, preset, where);
  const result: { done: boolean; value: unknown } = { done: false, value: undefined };
  const c = projectFormComponent(
    form,
    loadTheme(theme),
    keys,
    (v) => {
      result.done = true;
      result.value = v;
    },
    () => {},
    { rows: () => rows, caps, frame: caps.corners === "square" ? SQUARE : ROUND },
  );
  const type = (text: string) => {
    for (const ch of text) c.handleInput(ch);
  };
  const text = (w = 80) => c.render(w).map((l) => stripTerminalSequences(l));
  return { c, form, result, type, text };
}

/** Walks every step of a GitHub project, collecting each step's rendering at `width`. */
function walk(
  width: number,
  theme: (typeof THEME_NAMES)[number] = "tapeloop-dark",
  where?: { cwd: string; home: string },
) {
  const f = open(parseNewArgs([]).args, theme, 40, where);
  const frames: string[][] = [f.c.render(width)];
  const step = (fn: () => void) => {
    fn();
    frames.push(f.c.render(width));
  };
  step(() => f.c.handleInput("\x1b[B")); // template 2
  step(() => f.c.handleInput("\r"));
  step(() => f.c.handleInput("\r")); // shuttle: the first choice
  step(() => f.c.handleInput("\r")); // tile: not yet
  for (const v of ["Adder", "Octo Cat", "Adds numbers"]) {
    step(() => f.type(v));
    step(() => f.c.handleInput("\r"));
  }
  step(() => f.c.handleInput("\r")); // tiles default
  step(() => f.c.handleInput("\r")); // top module suggestion
  step(() => f.c.handleInput("\x1b[B")); // pins: name them now
  step(() => f.c.handleInput("\r"));
  step(() => f.type("ui[0]=a, uo[0]=sum"));
  step(() => f.c.handleInput("\r"));
  step(() => f.c.handleInput("\r")); // directory suggestion
  step(() => f.c.handleInput("\x1b[B")); // GitHub
  step(() => f.c.handleInput("\r"));
  step(() => f.c.handleInput("\r")); // repository name
  step(() => f.c.handleInput("\r")); // private
  return { f, frames };
}

describe("the form's panel", () => {
  it("is the same width and height at every step, at every width and in both themes", () => {
    for (const name of THEME_NAMES) {
      for (const width of [50, 60, 80, 100, 120]) {
        const { f, frames } = walk(width, name);
        expect(f.form.current()).toBe("create");
        for (const lines of frames) {
          expect(lines).toHaveLength(formHeight(40));
          for (const l of lines) expect(visibleWidth(l)).toBe(width);
          const padX = width >= 66 ? 2 : 1;
          expect(panelProblems(lines, { width, padX, filled: true }), `${name} ${width}`).toEqual(
            [],
          );
          expect(boxProblems(lines), `${name} ${width}`).toEqual([]);
        }
      }
    }
  }, 60_000);

  it("fits the whole box title in its top border, a line on each side, at every width", () => {
    expect(ANSWERS_TITLE).toBe("Project configuration");
    for (const width of [40, 44, 50, 60, 80, 100, 120]) {
      const f = open();
      for (let step = 0; step < 3; step++) {
        const top = f.text(width).find((l) => l.includes("╭─ Project"));
        expect(top, `${width}`).toMatch(/╭─ Project configuration ─+╮/);
        f.c.handleInput("\r");
        f.type("Adder");
      }
    }
  });

  it("keeps its height on a short terminal too, at the most the overlay may take", () => {
    // The full height needs a screen of 46 rows (ADR 0006, Amendments, 2026-12-05).
    expect(formHeight(46)).toBe(FORM_ROWS);
    expect(formHeight(40)).toBe(36);
    expect(formHeight(30)).toBe(27);
    const f = open(undefined, "tapeloop-dark", 30);
    const heights = new Set<number>();
    heights.add(f.c.render(60).length);
    f.c.handleInput("\r");
    f.type("Adder");
    heights.add(f.c.render(60).length);
    f.c.handleInput("\r");
    heights.add(f.c.render(60).length);
    expect([...heights]).toEqual([27]);
  });

  it("shows the progress, the answers so far, the field with its hint, and the keys", () => {
    const f = open();
    f.c.handleInput("\r");
    f.type("Adder");
    f.c.handleInput("\r");
    const t = f.text().join("\n");
    expect(t).toContain("New project · step 5 of 12");
    expect(t).toMatch(
      /Project configuration[\s\S]*Template\s+IHP, digital Verilog[\s\S]*Project title\s+Adder/,
    );
    expect(t).toMatch(/Author\s*\n.*Your name, as info\.yaml/);
    expect(t).toContain("enter next · shift+tab back · esc cancel");
  });

  it("dims the answers so far", () => {
    const f = open();
    f.c.handleInput("\r");
    const row = f.c
      .render(80)
      .find((l) => stripTerminalSequences(l).includes("IHP, digital Verilog"));
    expect(row).toContain(loadTheme("tapeloop-dark").fg("dim", "IHP, digital Verilog"));
  });

  it("shows the highlighted template's card, whole", () => {
    const f = open();
    f.c.handleInput("\x1b[B");
    const t = f.text().join("\n");
    expect(t).toContain("› 2  SkyWater 130, digital Verilog");
    expect(t).toMatch(/╭─ 2 {2}SkyWater 130, digital Verilog[\s\S]*╰─+╯/);
  });

  it("shows an invalid value's reason under the field and stays on the step", () => {
    const f = open();
    f.c.handleInput("\r");
    f.c.handleInput("\r");
    const t = f.text().join("\n");
    expect(f.form.current()).toBe("title");
    expect(t).toContain("Title cannot be empty.");
    expect(f.result.done).toBe(false);
    f.type("A");
    expect(f.text().join("\n")).toContain("Title cannot be empty.");
    f.c.handleInput("\r");
    expect(f.text().join("\n")).not.toContain("cannot be empty");
  });

  it("goes back one step with shift+tab, the answer in the input, later answers kept", () => {
    const f = open();
    f.c.handleInput("\r");
    f.type("Adder");
    f.c.handleInput("\r");
    f.type("Octo Cat");
    f.c.handleInput("\r");
    f.c.handleInput(SHIFT_TAB);
    f.c.handleInput(SHIFT_TAB);
    expect(f.form.current()).toBe("title");
    expect(f.text().join("\n")).toContain("> Adder");
    f.c.handleInput("\r");
    expect(f.text().join("\n")).toContain("> Octo Cat");
  });

  it("keeps text typed into a step, not yet submitted, when going back and returning", () => {
    const f = open();
    f.c.handleInput("\r");
    f.type("Adder");
    f.c.handleInput("\r");
    f.type("Oc");
    f.c.handleInput(SHIFT_TAB);
    f.c.handleInput("\r");
    expect(f.form.current()).toBe("author");
    expect(f.text().join("\n")).toContain("> Oc");
  });

  it("asks the directory's question in the panel", () => {
    const f = open(
      parseNewArgs([
        ...PAST_SHUTTLE,
        "--template",
        "sky",
        "--title",
        "A",
        "--author",
        "B",
        "--description",
        "C",
        "--tiles",
        "1x1",
        "--top-module",
        "tt_um_a",
        "--pins",
        "uo[0]=q",
        "~/x/y/chip",
      ]).args,
    );
    expect(f.form.current()).toBe("dir");
    f.c.handleInput("\r");
    const t = f.text().join("\n");
    expect(t).toContain("Create these directories?");
    expect(t).toContain("enter yes · esc no, change it");
    f.c.handleInput("\r");
    expect(f.form.current()).toBe("where");
  });

  it("cancels at once when nothing was entered", () => {
    const f = open();
    f.c.handleInput("\x1b");
    expect(f.result).toEqual({ done: true, value: undefined });
  });

  it("asks once before discarding what was entered: esc keeps editing, enter discards", () => {
    const f = open();
    f.c.handleInput("\r");
    f.c.handleInput("\x1b");
    expect(f.result.done).toBe(false);
    expect(f.text().join("\n")).toContain("Discard what you entered?");
    f.c.handleInput("\x1b");
    expect(f.text().join("\n")).not.toContain("Discard what you entered?");
    f.c.handleInput("\x1b");
    f.c.handleInput("\r");
    expect(f.result).toEqual({ done: true, value: undefined });
  });

  it("asks once too for text typed into the first answered step", () => {
    const f = open(parseNewArgs([...PAST_SHUTTLE, "--template", "sky"]).args);
    f.type("Add");
    f.c.handleInput("\x1b");
    expect(f.text().join("\n")).toContain("Discard what you entered?");
  });

  it("draws every box with square corners when ui.corners is square", () => {
    const f = open(undefined, "tapeloop-dark", 40, undefined, {
      color: "truecolor",
      glyphs: "unicode",
      corners: "square",
    });
    f.c.handleInput("\r");
    f.type("Adder");
    f.c.handleInput("\r");
    const t = f.text().join("\n");
    expect(t).toContain("Project configuration");
    expect(t).toContain("┌");
    expect(t).not.toMatch(/[╭╮╰╯]/);
  });

  it("ends with the summary in the same panel and Create returns the request", () => {
    const { f } = walk(80);
    const t = f.text().join("\n");
    expect(t).toContain("New project · step 15 of 15");
    expect(t).toMatch(
      /Summary[\s\S]*Template: SkyWater 130, digital Verilog[\s\S]*GitHub: creates private repository adder/,
    );
    expect(t).toContain("› Create");
    f.c.handleInput("\r");
    expect(f.result.done).toBe(true);
    expect((f.result.value as { targetDir: string }).targetDir).toBe(join(cwd, "adder"));
  });
});

/**
 * The spacing rule (panel.ts, layout()): the label and its hint, then exactly BLOCK_GAP blank rows,
 * then the input or the choices; and no run of more than BLOCK_GAP blank rows anywhere between the
 * header and the keys except the spare rows right above the keys. Returns the problems.
 */
function spacingProblems(lines: readonly string[], label: string): string[] {
  const rows = lines.map((l) => stripTerminalSequences(l).trim()).slice(1, -1); // panel padding
  const problems: string[] = [];
  const at = rows.indexOf(label);
  if (at < 0) return [`no label "${label}"`];
  let i = at + 1;
  while (i < rows.length && rows[i] !== "") i++; // the hint, one or two rows
  if (i === at + 1) problems.push("no hint under the label");
  let blanks = 0;
  while (i < rows.length && rows[i] === "") {
    blanks++;
    i++;
  }
  if (blanks !== BLOCK_GAP) problems.push(`${blanks} blank rows between the hint and the input`);
  const keys = rows.length - 1;
  for (let r = 0, run = 0; r < keys; r++) {
    run = rows[r] === "" ? run + 1 : 0;
    const spare = rows.slice(r, keys).every((x) => x === "");
    if (run > BLOCK_GAP && !spare) problems.push(`${run} blank rows in a row at row ${r}`);
  }
  if (rows[keys - 1] !== "") problems.push("no gap above the keys");
  return problems;
}

describe("the form's spacing", () => {
  it("has exactly one blank row between the hint and the input, on every step, in every state, at every width", () => {
    for (const width of [50, 60, 80, 100, 120]) {
      const f = open();
      const check = (state: string) => {
        const lines = f.c.render(width);
        const problems = spacingProblems(lines, f.form.step().label);
        expect(
          problems,
          `${width} ${f.form.current()} ${state}:\n${lines.map(stripTerminalSequences).join("\n")}`,
        ).toEqual([]);
      };
      check("template");
      f.c.handleInput("\x1b[B");
      check("template, card 2");
      f.c.handleInput("\r");
      check("title");
      f.c.handleInput("\r");
      check("title with an error");
      for (const v of ["Adder", "Octo Cat", "Adds numbers"]) {
        f.type(v);
        f.c.handleInput("\r");
        check("text");
      }
      f.c.handleInput("\r"); // tiles
      check("top module");
      f.c.handleInput("\r");
      check("pins: plan later or name now");
      f.c.handleInput("\x1b[B");
      check("pins: name now highlighted");
      f.c.handleInput("\r");
      check("pin names");
      f.type("ui[0]=a");
      f.c.handleInput("\r");
      check("directory");
      f.type("/x");
      f.c.handleInput("\x15");
      f.type("~/deep/er/chip");
      f.c.handleInput("\r");
      check("directory's question");
      f.c.handleInput("\r");
      check("where it lives");
      f.c.handleInput("\x1b");
      check("discard question");
      f.c.handleInput("\x1b");
      f.c.handleInput("\r");
      check("summary");
      f.c.handleInput("\x1b");
      check("summary, discard question");
    }
  });

  it("puts the label at the same row on every step but the summary", () => {
    const { frames } = walk(80);
    const labelRow = (lines: string[]) =>
      lines.findIndex(
        (l, i) => i > 3 && /^\s{2}[A-Z]/.test(stripTerminalSequences(l)) && !/│|╭|╰/.test(l),
      );
    const rowsSeen = new Set(frames.slice(0, -1).map((l) => labelRow(l.map((x) => x))));
    expect(rowsSeen.size).toBe(1);
  });

  it("matches the snapshot of every step", async () => {
    // A short, fixed-looking directory, so the paths the steps show are the same on every run.
    const base = mkdtempSync("/tmp/tlf-");
    try {
      mkdirSync(join(base, "home", "work"), { recursive: true });
      const { frames } = walk(80, "tapeloop-dark", {
        cwd: join(base, "home", "work"),
        home: join(base, "home"),
      });
      const out = frames.map(
        (lines, i) =>
          `=== frame ${i}\n${lines
            .map((l) => `|${stripTerminalSequences(l).replaceAll(base, "/tmp/tlf-XXXXXX")}|`)
            .join("\n")}`,
      );
      await expect(`${out.join("\n")}\n`).toMatchFileSnapshot(
        join(import.meta.dirname, "__snapshots__/form/steps.txt"),
      );
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });
});

describe("the top module step's suggestion", () => {
  const user = { login: "Star-Hopp3r", source: "gh" as const };

  /** The form with a lookup the test answers, walked to the top module step. */
  function withLookup(width = 80) {
    let answer: (u: { login: string; source: "gh" } | undefined) => void = () => {};
    const lookup = new Promise<{ login: string; source: "gh" } | undefined>((r) => {
      answer = r;
    });
    const form = new ProjectForm(templates, parseNewArgs(PAST_SHUTTLE).args, {
      cwd,
      home: join(tmp.path, "home"),
    });
    let renders = 0;
    const c = projectFormComponent(
      form,
      loadTheme("tapeloop-dark"),
      keys,
      () => {},
      () => renders++,
      {
        rows: () => 40,
        caps: { color: "truecolor", glyphs: "unicode" },
        frame: ROUND,
        githubUser: lookup,
      },
    );
    const type = (text: string) => {
      for (const ch of text) c.handleInput(ch);
    };
    const text = () => c.render(width).map((l) => stripTerminalSequences(l));
    const toTop = () => {
      c.handleInput("\r");
      for (const v of ["Smol GPU", "Octo Cat", "A GPU"]) {
        type(v);
        c.handleInput("\r");
      }
      c.handleInput("\r");
      expect(form.current()).toBe("topModule");
    };
    const settle = () => new Promise((r) => setTimeout(r, 0));
    return { c, form, type, text, toTop, answer, settle, renders: () => renders };
  }

  it("opens without waiting for the lookup, then fills the username in when it answers", async () => {
    const f = withLookup();
    f.toTop();
    expect(f.text().join("\n")).toContain("> tt_um_smol_gpu");
    expect(f.text().join("\n")).toContain("adding your GitHub username keeps the name unique");
    const before = f.renders();
    f.answer(user);
    await f.settle();
    expect(f.renders()).toBeGreaterThan(before);
    const t = f.text().join("\n");
    expect(t).toContain("> tt_um_star_hopp3r_smol_gpu");
    expect(t).toContain("Built from your GitHub username (gh login) and the project title.");
    f.c.handleInput("\r");
    expect(f.form.request()).toBeUndefined();
    expect(f.form.shown().find((a) => a.label === "Top module")?.value).toBe(
      "tt_um_star_hopp3r_smol_gpu",
    );
  });

  it("never overwrites what the user typed when the username comes", async () => {
    const f = withLookup();
    f.toTop();
    f.type("_x");
    f.answer(user);
    await f.settle();
    expect(f.text().join("\n")).toContain("> tt_um_smol_gpu_x");
  });

  it("goes on without a username when the lookup finds none", async () => {
    const f = withLookup();
    f.answer(undefined);
    await f.settle();
    f.toTop();
    expect(f.text().join("\n")).toContain("> tt_um_smol_gpu");
  });

  it("matches the snapshot with a username found and with none, at 100 and 60 columns", async () => {
    const out: string[] = [];
    for (const found of [true, false]) {
      for (const width of [100, 60]) {
        const f = withLookup(width);
        f.answer(found ? user : undefined);
        await f.settle();
        f.toTop();
        out.push(
          `=== ${found ? "username found" : "no username"}, ${width} columns`,
          ...f.text().map((l) => `|${l}|`),
        );
      }
    }
    await expect(`${out.join("\n")}\n`).toMatchFileSnapshot(
      join(import.meta.dirname, "__snapshots__/form/top-module.txt"),
    );
  });
});

describe("editing a step's starting text", () => {
  it("puts the cursor at its end, so typing appends to a suggestion", () => {
    const f = open();
    f.c.handleInput("\r");
    for (const v of ["Smol GPU", "Octo Cat", "A GPU"]) {
      f.type(v);
      f.c.handleInput("\r");
    }
    f.c.handleInput("\r");
    f.type("_v2");
    f.c.handleInput("\r");
    expect(f.form.shown().find((a) => a.label === "Top module")?.value).toBe("tt_um_smol_gpu_v2");
  });
});

describe("the pins step's information view", () => {
  const F1 = "\x1bOP";
  /** The form at the pins step of a template, every earlier answer given as a flag. */
  function atPins(template = "sky", width = 80) {
    const f = open(
      parseNewArgs([
        ...PAST_SHUTTLE,
        "--template",
        template,
        "--title",
        "A",
        "--author",
        "B",
        "--description",
        "C",
        "--tiles",
        template === "sky-analog" ? "1x2" : "1x1",
        "--top-module",
        "tt_um_a",
      ]).args,
    );
    expect(f.form.current()).toBe("pinPlan");
    f.c.handleInput("\x1b[B"); // Name pins now
    f.c.handleInput("\r");
    expect(f.form.current()).toBe("pins");
    const lines = () => f.c.render(width);
    const shown = () => f.text(width).join("\n");
    return { ...f, lines, shown };
  }
  const isOpen = (s: string) => s.includes("Pins: what this step asks");

  it("opens with i while the field is empty, and types i once it has text", () => {
    const f = atPins();
    expect(f.shown()).toContain("i info · shift+tab back · esc cancel");
    f.c.handleInput("i");
    expect(isOpen(f.shown())).toBe(true);
    f.c.handleInput("i"); // i also closes it
    expect(isOpen(f.shown())).toBe(false);
    f.type("ui[0]=");
    expect(f.shown()).toContain("F1 info · shift+tab back · esc cancel");
    f.type("in");
    expect(isOpen(f.shown())).toBe(false);
    expect(f.shown()).toContain("> ui[0]=in");
  });

  it("opens with F1 at any time, and esc, i or F1 return with the text as typed", () => {
    for (const close of ["\x1b", "i", F1]) {
      const f = atPins();
      f.type("ui[0]=go");
      f.c.handleInput(F1);
      expect(isOpen(f.shown()), JSON.stringify(close)).toBe(true);
      f.c.handleInput(close);
      expect(isOpen(f.shown())).toBe(false);
      expect(f.shown()).toContain("> ui[0]=go");
      expect(f.result.done).toBe(false);
      f.c.handleInput("\r");
      expect(f.form.current()).toBe("dir");
    }
  });

  it("keeps the panel's size and frame, at every width and in both themes", () => {
    for (const name of THEME_NAMES)
      for (const width of [60, 80, 100]) {
        const f = open(
          parseNewArgs([
            ...PAST_SHUTTLE,
            "--template",
            "sky",
            "--title",
            "A",
            "--author",
            "B",
            "--description",
            "C",
          ]).args,
          name,
        );
        f.c.handleInput("\r");
        f.c.handleInput("\r");
        // Both pins steps: the choice, then the names.
        for (const step of ["pinPlan", "pins"]) {
          if (step === "pins") {
            f.c.handleInput("\x1b[B");
            f.c.handleInput("\r");
          }
          expect(f.form.current()).toBe(step);
          const before = f.c.render(width);
          f.c.handleInput("i");
          const during = f.c.render(width);
          expect(during).toHaveLength(before.length);
          expect(during).toHaveLength(formHeight(40));
          for (const l of during) expect(visibleWidth(l)).toBe(width);
          const padX = width >= 66 ? 2 : 1;
          expect(
            panelProblems(during, { width, padX, filled: true }),
            `${name} ${width} ${step}`,
          ).toEqual([]);
          // Nothing is cut at the side: the text wraps.
          for (const l of during) expect(stripTerminalSequences(l)).not.toMatch(/…\s*$/);
          f.c.handleInput("\x1b");
        }
      }
  });

  it("scrolls when the text is longer than the panel, and says so", () => {
    const f = atPins("sky-analog", 60);
    f.c.handleInput("i");
    const first = f.shown();
    expect(first).toMatch(/lines 1–\d+ of \d+ · ↓ more/);
    expect(first).toContain("↑↓ scroll · esc, i or F1 back");
    expect(first).not.toContain("Where this came from");
    for (let i = 0; i < 60; i++) f.c.handleInput("\x1b[B");
    const last = f.shown();
    expect(last).toMatch(/lines \d+–(\d+) of \1 · ↑ more/);
    expect(last).toContain("Where this came from");
    expect(last).toContain("https://tinytapeout.com/specs/analog/, checked 2026-11-26");
    f.c.handleInput("\x1b[A");
    expect(f.shown()).toMatch(/↑ more · ↓ more/);
  });

  it("never ends a scrolled window on a heading cut from its text", () => {
    for (const template of ["sky", "ihp", "sky-analog"])
      for (const width of [60, 100]) {
        const f = atPins(template, width);
        f.c.handleInput("i");
        for (let i = 0; i < 40; i++) {
          const rows = f.text(width).map((r) => r.trim());
          const at = rows.findIndex((r) => /^lines \d/.test(r));
          if (at < 0) break;
          // The last text row sits two rows above the position line (one gap between).
          const lastText = rows[at - 2] ?? "";
          expect(
            ["What you are doing", "Your pins", "Example", "Where this came from"].includes(
              lastText,
            ),
            `${template} ${width}: ${lastText}`,
          ).toBe(false);
          f.c.handleInput("\x1b[B");
        }
      }
  });

  it("shows only the template's own limits", () => {
    for (const template of ["ihp", "gf"]) {
      const f = atPins(template, 100);
      f.c.handleInput("i");
      for (let i = 0; i < 40; i++) f.c.handleInput("\x1b[B");
      const t = f.shown().replace(/[\s│]+/g, " ");
      expect(t).toContain("no official figures were found");
      expect(t).not.toMatch(/66 MHz|4 mA|3\.3 V/);
    }
  });

  it("matches the snapshot of every template's view at 100 and 60 columns", async () => {
    const out: string[] = [];
    for (const template of ["sky", "ihp", "gf", "sky-analog"])
      for (const width of [100, 60]) {
        const f = atPins(template, width);
        f.c.handleInput("i");
        out.push(
          `=== ${template}, ${width} columns, first screen`,
          ...f.text(width).map((l) => `|${l}|`),
        );
        for (let i = 0; i < 60; i++) f.c.handleInput("\x1b[B");
        out.push(
          `=== ${template}, ${width} columns, scrolled to the end`,
          ...f.text(width).map((l) => `|${l}|`),
        );
      }
    await expect(`${out.join("\n")}\n`).toMatchFileSnapshot(
      join(import.meta.dirname, "__snapshots__/form/pins-info.txt"),
    );
  });
});

describe("the pins step: plan later or name now (ADR 0002, Amendments, 2026-11-27)", () => {
  /** The form at the Pins choice, every earlier answer given as a flag. */
  function atChoice(template = "sky") {
    const f = open(
      parseNewArgs([
        ...PAST_SHUTTLE,
        "--template",
        template,
        "--title",
        "A",
        "--author",
        "B",
        "--description",
        "C",
        "--tiles",
        template === "sky-analog" ? "1x2" : "1x1",
        "--top-module",
        "tt_um_a",
      ]).args,
    );
    expect(f.form.current()).toBe("pinPlan");
    return f;
  }

  it("highlights Plan pins later, with one line under it, at every width", () => {
    for (const width of [60, 80, 100]) {
      const t = atChoice().text(width).join("\n");
      expect(t).toMatch(/› Plan pins later\s*│?\n[^\n]*TapeLoop helps work them out/);
      expect(t).toContain("  Name pins now");
      expect(t).toContain("i info");
    }
    const f = atChoice();
    expect(f.text(100).filter((l) => l.includes("TapeLoop helps work them out"))).toHaveLength(1);
  });

  it("planning later goes straight to the directory, and the summary says Pins: plan later", () => {
    const f = atChoice();
    f.c.handleInput("\r");
    expect(f.form.current()).toBe("dir");
    f.c.handleInput("\r"); // directory suggestion
    f.c.handleInput("\r"); // local
    expect(f.form.current()).toBe("create");
    expect(f.text(100).join("\n")).toContain("Pins: plan later");
    f.c.handleInput("\r");
    expect((f.result.value as { fields: { pins: object } }).fields.pins).toEqual({});
  });

  it("i opens the choice's own view: both choices, and nothing lost by waiting", () => {
    const f = atChoice();
    f.c.handleInput("i");
    const t = f.text(100).join("\n");
    expect(t).toContain("Pins: now or later");
    expect(t).toContain("Nothing is lost by waiting.");
    f.c.handleInput("\x1b");
    expect(f.text(100).join("\n")).toContain("› Plan pins later");
  });

  it("matches the snapshot of the choice and its view on every template at 100 and 60 columns", async () => {
    const out: string[] = [];
    for (const template of ["sky", "ihp", "gf", "sky-analog"])
      for (const width of [100, 60]) {
        const f = atChoice(template);
        out.push(
          `=== ${template}, ${width} columns, the choice`,
          ...f.text(width).map((l) => `|${l}|`),
        );
        f.c.handleInput("i");
        out.push(
          `=== ${template}, ${width} columns, its view`,
          ...f.text(width).map((l) => `|${l}|`),
        );
      }
    await expect(`${out.join("\n")}\n`).toMatchFileSnapshot(
      join(import.meta.dirname, "__snapshots__/form/pins-plan.txt"),
    );
  });
});
