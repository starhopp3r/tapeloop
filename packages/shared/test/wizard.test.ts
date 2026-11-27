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
  | { template: string | undefined }
  | { shuttle: string | undefined }
  | { tile: string | undefined }
  | { pins: string | undefined };

const SHUTTLE_Q = /^Shuttle you are aiming for/;
const TILE_Q = /^Do you already have a tile/;
const PINS_Q = /^Pins: plan them later, or name them now\?$/;

/**
 * A UI that answers from a script and records every prompt and notification. The shuttle and tile
 * questions (ADR 0002, Amendments, 2026-11-27) answer "Decide later" and "Not yet" without being
 * recorded, unless the script has a `shuttle` or `tile` step for them. The pins question (ADR 0002,
 * Amendments, 2026-11-27) answers "Name pins now", so the scripts below go on to type pins, unless
 * the script has a `pins` step for it.
 */
function scripted(steps: Step[]) {
  const asked: string[] = [];
  const notes: string[] = [];
  const own = (kind: "shuttle" | "tile" | "pins", title: string, options: string[]) => {
    const step = steps[0];
    if (step && kind in step) {
      steps.shift();
      asked.push(`${kind}: ${title} [${options.join(" | ")}]`);
      const answer = (step as Record<string, string | undefined>)[kind];
      return answer === undefined ? undefined : options.find((o) => o.startsWith(answer));
    }
    return kind === "shuttle" ? "Decide later" : kind === "tile" ? "Not yet" : "Name pins now";
  };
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
      if (SHUTTLE_Q.test(title)) return own("shuttle", title, options);
      if (TILE_Q.test(title)) return own("tile", title, options);
      if (PINS_Q.test(title)) return own("pins", title, options);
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
  it("asks for the shuttle and the tile after the template, and records them in the request", async () => {
    const s = scripted([
      { template: "gf" },
      { shuttle: "ttgf26c" },
      { tile: "Yes, a workshop tile" },
      { input: "Adder" },
      { input: "Octo Cat" },
      { input: "Adds" },
      { select: "1x1" },
      { input: "" },
      { input: "ui[0]=a" },
      { input: join(tmp.path, "adder-shuttle") },
      { select: LOCAL_CHOICE },
      { confirm: true },
    ]);
    const req = await runWizard(s.ui, templates, none, tmp.path);
    expect(s.remaining).toEqual([]);
    // Offline in the tests: the template's recorded shuttle stands in for the open list.
    expect(s.asked[1]).toBe(
      "shuttle: Shuttle you are aiming for (open on gf180mcuD) [ttgf26c · open | Decide later]",
    );
    expect(s.asked[2]).toContain("Tiles can be prepurchased at app.tinytapeout.com/prepurchase.");
    expect(req?.shuttleChoice).toEqual({ shuttle: "ttgf26c", tile: "workshop" });
    // Flags answer without asking.
    const f = scripted([
      { input: "Adder" },
      { input: "Octo Cat" },
      { input: "Adds" },
      { select: "1x1" },
      { input: "" },
      { input: "ui[0]=a" },
      { input: join(tmp.path, "adder-flags") },
      { select: LOCAL_CHOICE },
      { confirm: true },
    ]);
    const flags = parseNewArgs([
      "--template",
      "gf",
      "--shuttle",
      "later",
      "--tile",
      "prepurchase",
    ]).args;
    const fromFlags = await runWizard(f.ui, templates, flags, tmp.path);
    expect(fromFlags?.shuttleChoice).toEqual({ shuttle: "later", tile: "prepurchase" });
  });

  it("asks for everything in order and builds a local request", async () => {
    const s = scripted([
      { template: "gf" },
      { input: "  My Adder " },
      { input: "Octo Cat" },
      { input: " Adds two numbers " },
      { select: "2x2" },
      { input: "" }, // take the suggested top module
      { input: "ui[0]=a0, uo[0] = sum0" },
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
      description: "Adds two numbers",
      tiles: "2x2",
      topModule: "tt_um_my_adder",
      pins: { "ui[0]": "a0", "uo[0]": "sum0" },
    });
    expect(req?.targetDir).toBe(join(tmp.path, "my-adder"));
    expect(req?.github).toBeUndefined();
    expect(s.asked[4]).toContain("1x1 (template default)");
  });

  it("suggests a top module with the GitHub username found so far, saying where it came from", async () => {
    const answers = (top: string) =>
      scripted([
        { template: "sky" },
        { input: "Smol GPU" },
        { input: "Octo Cat" },
        { input: "A GPU" },
        { select: "1x1" },
        { input: top },
        { input: "ui[0]=a" },
        { input: join(tmp.path, "gpu-a") },
        { select: LOCAL_CHOICE },
        { confirm: true },
      ]);
    const found = answers("");
    const user = { login: "Star-Hopp3r", source: "git-config" as const };
    const req = await runWizard(found.ui, templates, none, tmp.path, undefined, {
      githubUser: () => user,
    });
    expect(req?.fields.topModule).toBe("tt_um_star_hopp3r_smol_gpu");
    expect(found.asked[5]).toBe(
      "input: Top module name. Built from your GitHub username (git config) and the project title.",
    );
    // None found (yet): the title alone, and how to make it unique.
    const missing = answers("");
    const plain = await runWizard(missing.ui, templates, none, tmp.path, undefined, {
      githubUser: () => undefined,
    });
    expect(plain?.fields.topModule).toBe("tt_um_smol_gpu");
    expect(missing.asked[5]).toContain("adding your GitHub username keeps the name unique");
    // What the user types is taken as typed.
    const typed = answers("tt_um_mine");
    const own = await runWizard(typed.ui, templates, none, tmp.path, undefined, {
      githubUser: () => user,
    });
    expect(own?.fields.topModule).toBe("tt_um_mine");
  });

  it("offers only the chosen template's tile sizes", async () => {
    const s = scripted([
      { template: "sky-analog" },
      { input: "T" },
      { input: "A" },
      { input: "D" },
      { select: undefined },
    ]);
    await runWizard(s.ui, templates, none, tmp.path);
    expect(s.asked.at(-1)).toBe("select: Tile size [1x2 (template default) | 2x2]");
    expect(s.notes).toEqual([]);
  });

  it("re-asks until the top module is valid", async () => {
    const s = scripted([
      { template: "sky" },
      { input: "T" },
      { input: "A" },
      { input: "D" },
      { select: "1x1" },
      { input: "my_adder" },
      { input: "tt_um_example" },
      { input: "tt_um_octo_adder" },
      { input: "ui[0]=a" },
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
      { input: "D" },
      { select: "1x1" },
      { input: "tt_um_t" },
      { input: "ui[0]=a" },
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
      { input: "D" },
      { select: "8x4" },
      { input: "tt_um_t" },
      { input: "ui[0]=a" },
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
      "--description",
      "D",
      "--tiles",
      "8x4",
      "--top-module",
      "bad",
      "--pins",
      "uo[0]=q",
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
    expect(req?.fields).toEqual({
      title: "T",
      author: "A",
      description: "D",
      tiles: "2x2",
      topModule: "tt_um_good",
      pins: { "uo[0]": "q" },
    });
    expect(req?.github).toEqual({ repo: "pre-repo", visibility: "private" });
    expect(s.notes).toHaveLength(2);
  });

  it("re-asks until the description and pins are valid, offering analog pins only for analog", async () => {
    const s = scripted([
      { template: "sky-analog" },
      { input: "T" },
      { input: "A" },
      { input: "   " },
      { input: "An amplifier" },
      { select: "1x2" },
      { input: "tt_um_a_amp" },
      { input: "" },
      { input: "ua[2]=out" },
      { input: "ui[0]" },
      { input: "ua[0]=in, ua[1]=out, ua[0]=again" },
      { input: "ua[0]=in, ua[1]=out" },
      { input: "amp" },
      { select: LOCAL_CHOICE },
      { confirm: true },
    ]);
    const req = await runWizard(s.ui, templates, none, tmp.path);
    expect(req?.fields.description).toBe("An amplifier");
    expect(req?.fields.pins).toEqual({ "ua[0]": "in", "ua[1]": "out" });
    expect(s.notes).toEqual([
      "Description cannot be empty.",
      "Name at least one pin, for example ui[0]=start, uo[0]=done.",
      "ua[2] is not a pin of this template. Use ui[0] to ui[7], uo[0] to uo[7], uio[0] to uio[7], ua[0] to ua[1].",
      '"ui[0]" needs the form pin=label, for example ui[0]=start. Name at least one pin, for example ui[0]=start, uo[0]=done.',
      "ua[0] is named more than once.",
    ]);

    const digital = scripted([
      { template: "sky" },
      { input: "T" },
      { input: "A" },
      { input: "D" },
      { select: "1x1" },
      { input: "tt_um_t" },
      { input: "ua[0]=x" },
      { input: undefined },
    ]);
    expect(await runWizard(digital.ui, templates, none, tmp.path)).toBeUndefined();
    expect(digital.notes[0]).toBe(
      "ua[0] is not a pin of this template. Use ui[0] to ui[7], uo[0] to uo[7], uio[0] to uio[7].",
    );
  });

  it("plans the pins later by default, naming none, and says so in the summary (ADR 0002, Amendments, 2026-11-27)", async () => {
    const s = scripted([
      { template: "sky" },
      { input: "T" },
      { input: "A" },
      { input: "D" },
      { select: "1x1" },
      { input: "tt_um_t" },
      { pins: "Plan pins later" },
      { input: join(tmp.path, "later") },
      { select: LOCAL_CHOICE },
      { confirm: true },
    ]);
    const req = await runWizard(s.ui, templates, none, tmp.path);
    expect(s.remaining).toEqual([]);
    expect(s.asked).toContain(
      "pins: Pins: plan them later, or name them now? [Plan pins later. TapeLoop helps work them out when the spec is written, or set them in /pins at any time. | Name pins now]",
    );
    expect(s.asked.some((a) => a.startsWith("input: Pins for the datasheet"))).toBe(false);
    expect(req?.fields.pins).toEqual({});
    // --pins answers without asking.
    const f = scripted([
      { input: join(tmp.path, "flagged") },
      { select: LOCAL_CHOICE },
      { confirm: true },
    ]);
    const flags = parseNewArgs([
      "--template",
      "sky",
      "--title",
      "T",
      "--author",
      "A",
      "--description",
      "D",
      "--tiles",
      "1x1",
      "--top-module",
      "tt_um_t",
      "--pins",
      "ui[0]=go",
    ]).args;
    expect((await runWizard(f.ui, templates, flags, tmp.path))?.fields.pins).toEqual({
      "ui[0]": "go",
    });
    expect(f.asked.some((a) => a.startsWith("pins:"))).toBe(false);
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
      { input: "D" },
      { select: "1x1" },
      { input: "tt_um_t" },
      { input: "ui[0]=a" },
      { input: "d" },
      { select: LOCAL_CHOICE },
      { confirm: false },
    ]);
    expect(await runWizard(declined.ui, templates, none, tmp.path)).toBeUndefined();
  });
});
