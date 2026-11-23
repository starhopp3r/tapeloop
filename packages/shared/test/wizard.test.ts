import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  GITHUB_CHOICE,
  LOCAL_CHOICE,
  loadTemplates,
  type NewArgs,
  parseNewArgs,
  runWizard,
  type Template,
  type WizardUI,
} from "../src/index.ts";
import { tempDir } from "./helpers.ts";

type Step =
  | { input: string | undefined }
  | { select: string | undefined }
  | { confirm: boolean }
  | { template: string | undefined };

/** A UI that answers from a script and records every prompt and notification. */
function scripted(steps: Step[]) {
  const asked: string[] = [];
  const notes: string[] = [];
  const next = (kind: string, title: string) => {
    asked.push(`${kind}: ${title}`);
    const step = steps.shift();
    if (!step || !(kind in step))
      throw new Error(`unexpected ${kind} "${title}"; next step ${JSON.stringify(step)}`);
    return (step as Record<string, unknown>)[kind];
  };
  const ui: WizardUI = {
    async chooseTemplate(templates: readonly Template[]) {
      const id = next("template", templates.map((t) => t.id).join(",")) as string | undefined;
      return templates.find((t) => t.id === id);
    },
    async input(title) {
      return next("input", title) as string | undefined;
    },
    async select(title, options) {
      const answer = next("select", `${title} [${options.join(" | ")}]`) as string | undefined;
      return answer === undefined ? undefined : options.find((o) => o.startsWith(answer));
    },
    async confirm(title) {
      return next("confirm", title) as boolean;
    },
    notify(message) {
      notes.push(message);
    },
  };
  return { ui, asked, notes, remaining: steps };
}

const templates = loadTemplates();
const none: NewArgs = parseNewArgs([]).args;
let tmp: ReturnType<typeof tempDir>;
beforeAll(() => {
  tmp = tempDir();
});
afterAll(() => tmp.cleanup());

describe("runWizard", () => {
  it("asks for everything in order and builds a local request", async () => {
    const s = scripted([
      { template: "gf" },
      { input: "  My Adder " },
      { input: "Octo Cat" },
      { select: "2x2" },
      { input: "" }, // take the suggested top module
      { input: "" }, // take the suggested directory
      { select: LOCAL_CHOICE },
      { confirm: true },
    ]);
    const req = await runWizard(s.ui, templates, none, tmp.path);
    expect(s.remaining).toEqual([]);
    expect(req?.template.id).toBe("gf");
    expect(req?.fields).toEqual({
      title: "My Adder",
      author: "Octo Cat",
      tiles: "2x2",
      topModule: "tt_um_my_adder",
    });
    expect(req?.targetDir).toBe(join(tmp.path, "my-adder"));
    expect(req?.github).toBeUndefined();
    expect(s.asked[3]).toContain("1x1 (template default)");
  });

  it("offers only the chosen template's tile sizes", async () => {
    const s = scripted([
      { template: "sky-analog" },
      { input: "T" },
      { input: "A" },
      { select: undefined },
    ]);
    await runWizard(s.ui, templates, none, tmp.path);
    expect(s.asked.at(-1)).toBe("select: Tile size [1x2 (template default) | 2x2]");
    expect(s.notes.join(" ")).toMatch(/does not yet run local analog stages/);
  });

  it("re-asks until the top module is valid", async () => {
    const s = scripted([
      { template: "sky" },
      { input: "T" },
      { input: "A" },
      { select: "1x1" },
      { input: "my_adder" },
      { input: "tt_um_example" },
      { input: "tt_um_octo_adder" },
      { input: "x" },
      { select: LOCAL_CHOICE },
      { confirm: true },
    ]);
    const req = await runWizard(s.ui, templates, none, tmp.path);
    expect(req?.fields.topModule).toBe("tt_um_octo_adder");
    expect(s.notes[0]).toMatch(/start with "tt_um_"/);
    expect(s.notes[1]).toMatch(/unique on the shuttle/);
  });

  it("re-asks for a directory that is not empty", async () => {
    mkdirSync(join(tmp.path, "taken"));
    writeFileSync(join(tmp.path, "taken", "f"), "");
    const s = scripted([
      { template: "sky" },
      { input: "T" },
      { input: "A" },
      { select: "1x1" },
      { input: "tt_um_t" },
      { input: "taken" },
      { input: "free" },
      { select: LOCAL_CHOICE },
      { confirm: true },
    ]);
    const req = await runWizard(s.ui, templates, none, tmp.path);
    expect(req?.targetDir).toBe(join(tmp.path, "free"));
    expect(s.notes[0]).toMatch(/not empty/);
  });

  it("asks for a GitHub repository name and visibility", async () => {
    const s = scripted([
      { template: "ihp" },
      { input: "T" },
      { input: "A" },
      { select: "8x4" },
      { input: "tt_um_t" },
      { input: "chip" },
      { select: GITHUB_CHOICE },
      { input: "" },
      { select: "public" },
      { confirm: true },
    ]);
    const req = await runWizard(s.ui, templates, none, tmp.path);
    expect(req?.github).toEqual({ repo: "chip", visibility: "public" });
  });

  it("skips questions answered by valid flags and re-asks invalid ones", async () => {
    const preset = parseNewArgs([
      "pre",
      "--template",
      "sky",
      "--title",
      "T",
      "--author",
      "A",
      "--tiles",
      "8x4",
      "--top-module",
      "bad",
      "--github",
      "pre-repo",
    ]).args;
    const s = scripted([
      { select: "2x2" },
      { input: "tt_um_good" },
      { select: "private" },
      { confirm: true },
    ]);
    const req = await runWizard(s.ui, templates, preset, tmp.path);
    expect(s.asked.map((a) => a.split(":")[0])).toEqual(["select", "input", "select", "confirm"]);
    expect(req?.fields).toEqual({ title: "T", author: "A", tiles: "2x2", topModule: "tt_um_good" });
    expect(req?.github).toEqual({ repo: "pre-repo", visibility: "private" });
    expect(s.notes).toHaveLength(2);
  });

  it("returns undefined when the user cancels at any step or declines the summary", async () => {
    expect(
      await runWizard(scripted([{ template: undefined }]).ui, templates, none, tmp.path),
    ).toBeUndefined();
    expect(
      await runWizard(
        scripted([{ template: "sky" }, { input: undefined }]).ui,
        templates,
        none,
        tmp.path,
      ),
    ).toBeUndefined();
    const declined = scripted([
      { template: "sky" },
      { input: "T" },
      { input: "A" },
      { select: "1x1" },
      { input: "tt_um_t" },
      { input: "d" },
      { select: LOCAL_CHOICE },
      { confirm: false },
    ]);
    expect(await runWizard(declined.ui, templates, none, tmp.path)).toBeUndefined();
  });
});
