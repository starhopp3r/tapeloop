// biome-ignore-all lint/suspicious/noControlCharactersInRegex: these tests match terminal escape sequences.
// The new-project form's panel (ADR 0006, Amendments, 2026-11-26): one panel whose width and height
// never change between steps, answers so far, the field, validation and questions in place.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { loadTemplates, type NewArgs, ProjectForm, parseNewArgs } from "@tapeloop/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { tempDir } from "../../shared/test/helpers.ts";
import { ROUND } from "../extensions/ui/box.ts";
import { FORM_ROWS, formHeight, projectFormComponent } from "../extensions/ui/project-form.ts";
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

function open(
  preset: NewArgs = parseNewArgs([]).args,
  theme: (typeof THEME_NAMES)[number] = "tapeloop-dark",
  rows = 40,
) {
  const form = new ProjectForm(templates, preset, { cwd, home: join(tmp.path, "home") });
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
    { rows: () => rows, caps: { color: "truecolor", glyphs: "unicode" }, frame: ROUND },
  );
  const type = (text: string) => {
    for (const ch of text) c.handleInput(ch);
  };
  const text = (w = 80) => c.render(w).map((l) => stripTerminalSequences(l));
  return { c, form, result, type, text };
}

/** Walks every step of a GitHub project, collecting each step's rendering at `width`. */
function walk(width: number, theme: (typeof THEME_NAMES)[number] = "tapeloop-dark") {
  const f = open(undefined, theme);
  const frames: string[][] = [f.c.render(width)];
  const step = (fn: () => void) => {
    fn();
    frames.push(f.c.render(width));
  };
  step(() => f.c.handleInput("\x1b[B")); // template 2
  step(() => f.c.handleInput("\r"));
  for (const v of ["Adder", "Octo Cat", "Adds numbers"]) {
    step(() => f.type(v));
    step(() => f.c.handleInput("\r"));
  }
  step(() => f.c.handleInput("\r")); // tiles default
  step(() => f.c.handleInput("\r")); // top module suggestion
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
          expect(lines).toHaveLength(FORM_ROWS);
          for (const l of lines) expect(visibleWidth(l)).toBe(width);
          const padX = width >= 66 ? 2 : 1;
          expect(panelProblems(lines, { width, padX, filled: true }), `${name} ${width}`).toEqual(
            [],
          );
          expect(boxProblems(lines), `${name} ${width}`).toEqual([]);
        }
      }
    }
  });

  it("keeps its height on a short terminal too, at the most the overlay may take", () => {
    expect(formHeight(40)).toBe(FORM_ROWS);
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
    expect(t).toContain("New project · step 3 of 10");
    expect(t).toMatch(/So far[\s\S]*Template\s+IHP, digital Verilog[\s\S]*Project title\s+Adder/);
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
    const f = open(parseNewArgs(["--template", "sky"]).args);
    f.type("Add");
    f.c.handleInput("\x1b");
    expect(f.text().join("\n")).toContain("Discard what you entered?");
  });

  it("ends with the summary in the same panel and Create returns the request", () => {
    const { f } = walk(80);
    const t = f.text().join("\n");
    expect(t).toContain("New project · step 12 of 12");
    expect(t).toMatch(
      /Summary[\s\S]*Template: SkyWater 130, digital Verilog[\s\S]*GitHub: creates private repository adder/,
    );
    expect(t).toContain("› Create");
    f.c.handleInput("\r");
    expect(f.result.done).toBe(true);
    expect((f.result.value as { targetDir: string }).targetDir).toBe(join(cwd, "adder"));
  });
});
