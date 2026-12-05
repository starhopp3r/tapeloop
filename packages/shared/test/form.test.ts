// The new-project form's steps (ADR 0006, Amendments, 2026-11-26): the same questions and
// validation as the dialog wizard, as one form with going back.
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  describeRequest,
  LOCAL_CHOICE,
  type NewArgs,
  ProjectForm,
  parseNewArgs,
  runWizard,
  type WizardUI,
} from "../src/index.ts";
import { emptySources, setLiveSources } from "../src/live/live.ts";
import { parseChipsSource, parseShuttleApi } from "../src/live/sources.ts";
import { loadTemplates } from "../src/templates.ts";
import { tempDir } from "./helpers.ts";
import { LIVE_TEST_NOW } from "./live-clock.setup.ts";

const templates = loadTemplates();
let tmp: ReturnType<typeof tempDir>;
let home: string;
let cwd: string;
beforeAll(() => {
  tmp = tempDir("tapeloop-form-");
  home = join(tmp.path, "home");
  cwd = join(home, "work");
  mkdirSync(cwd, { recursive: true });
});
afterAll(() => tmp.cleanup());

const none: NewArgs = parseNewArgs([]).args;
const formWith = (preset: NewArgs = none) => new ProjectForm(templates, preset, { cwd, home });

/** Answers every step from the current one with the values given, in order. */
function fill(form: ProjectForm, values: string[]): void {
  for (const v of values) {
    const r = form.submit(v);
    if (r === "error") throw new Error(`${form.current()}: ${form.error}`);
  }
}

const LOCAL = [
  "sky",
  "later",
  "none",
  "Adder",
  "Octo Cat",
  "Adds numbers",
  "1x2",
  "tt_um_octo_adder",
  "now",
  "ui[0]=a, uo[0]=sum",
  "adder",
  "local",
];

describe("ProjectForm", () => {
  it("has twelve steps for a local project, one more naming the pins now and two more for GitHub, ending with the summary", () => {
    const f = formWith();
    expect(f.steps()).toEqual([
      "template",
      "shuttle",
      "tile",
      "title",
      "author",
      "description",
      "tiles",
      "topModule",
      "pinPlan",
      "dir",
      "where",
      "create",
    ]);
    fill(f, LOCAL.slice(0, 9));
    expect(f.steps()).toHaveLength(13);
    expect(f.current()).toBe("pins");
    fill(f, LOCAL.slice(9, 11));
    f.submit("github");
    expect(f.steps()).toHaveLength(15);
    expect(f.progress()).toEqual({ step: 13, total: 15 });
    expect(f.current()).toBe("repo");
  });

  it("refuses an invalid value with the wizard's own reason, staying on the step", () => {
    const f = formWith();
    fill(f, ["sky", "later", "none"]);
    expect(f.submit("   ")).toBe("error");
    expect(f.current()).toBe("title");
    expect(f.error).toMatch(/Title/);
    fill(f, ["Adder", "Octo Cat", "Adds numbers", "1x2"]);
    expect(f.submit("adder")).toBe("error");
    expect(f.error).toMatch(/tt_um_/);
    expect(f.submit("tt_um_octo_adder")).toBe("next");
    expect(f.error).toBeUndefined();
    expect(f.submit("maybe")).toBe("error");
    expect(f.submit("now")).toBe("next");
    expect(f.submit("ui[0]")).toBe("error");
    expect(f.error).toMatch(/pin=label/);
  });

  it("uses the path rules: refusing $HOME and asking before creating parents", () => {
    const f = formWith();
    fill(f, LOCAL.slice(0, 10));
    expect(f.submit("$HOME/x")).toBe("error");
    expect(f.error).toMatch(/only a shell expands/);
    expect(f.submit("~/a/b/chip")).toBe("ask");
    expect(f.asks[0]?.title).toBe("Create these directories?");
    expect(f.answerAsk(false)).toBe("error");
    expect(f.current()).toBe("dir");
    expect(f.submit("~/a/b/chip")).toBe("ask");
    expect(f.answerAsk(true)).toBe("next");
    expect(f.current()).toBe("where");
    expect(f.display("dir", "~/a/b/chip")).toBe(`~/a/b/chip → ${join(home, "a", "b", "chip")}`);
  });

  it("goes back without losing later answers, and asks again only what no longer fits", () => {
    const f = formWith();
    fill(f, LOCAL.slice(0, 8));
    expect(f.current()).toBe("pinPlan");
    while (f.current() !== "template") f.back();
    expect(f.initial("title")).toBe("Adder");
    // sky-analog also allows 1x2, so that answer stays.
    expect(f.submit("sky-analog")).toBe("next");
    expect(f.initial("tiles")).toBe("1x2");
    while (f.current() !== "template") f.back();
    fill(f, ["ihp"]);
    expect(f.initial("author")).toBe("Octo Cat");
    // A size the new template does not offer is cleared and asked again.
    const g = formWith();
    fill(g, ["ihp", "later", "none", "A", "B", "C", "8x4"]);
    while (g.current() !== "template") g.back();
    g.submit("sky");
    expect(g.initial("tiles")).toBe("1x1");
  });

  it("knows whether cancelling would lose anything", () => {
    const f = formWith();
    expect(f.hasUserValues()).toBe(false);
    fill(f, ["sky"]);
    expect(f.hasUserValues()).toBe(true);
  });

  it("starts at the first step without a valid flag value, and shows a refused one there", () => {
    const f = formWith(
      parseNewArgs([
        "adder",
        "--template",
        "sky",
        "--shuttle",
        "later",
        "--tile",
        "none",
        "--title",
        "Adder",
      ]).args,
    );
    expect(f.current()).toBe("author");
    expect(f.hasUserValues()).toBe(false);
    const g = formWith(
      parseNewArgs([
        "--template",
        "sky",
        "--shuttle",
        "later",
        "--tile",
        "none",
        "--title",
        "Adder",
        "--author",
        "A",
        "--description",
        "D",
        "--top-module",
        "nope",
      ]).args,
    );
    g.submit("1x1");
    g.entered();
    expect(g.current()).toBe("topModule");
    expect(g.draft()).toBe("nope");
    expect(g.error).toMatch(/tt_um_/);
  });

  it("shows the answers so far, and the wizard's own summary at the end", () => {
    const f = formWith();
    fill(f, LOCAL);
    expect(f.current()).toBe("create");
    expect(f.shown().map((a) => a.label)).toEqual([
      "Template",
      "Shuttle",
      "Your tile",
      "Project title",
      "Author",
      "Description",
      "Tile size",
      "Top module",
      "Pins",
      "Directory",
      "Where it lives",
    ]);
    const req = f.request();
    if (!req) throw new Error("no request");
    expect(f.summary()).toEqual(describeRequest(req).split("\n"));
    expect(f.submit("cancel")).toBe("cancel");
    expect(f.submit("create")).toBe("create");
  });

  describe("the top module suggestion", () => {
    const user = { login: "Star-Hopp3r", source: "gh" as const };
    const toTopModule = (f: ProjectForm, title = "Smol GPU") =>
      fill(f, ["sky", "later", "none", title, "Octo Cat", "A GPU", "1x1"]);

    it("is tt_um_<title> with a hint to add a username, until a username is found", () => {
      const f = formWith();
      toTopModule(f);
      expect(f.initial()).toBe("tt_um_smol_gpu");
      expect(f.step().hint).toBe(
        "Starts with tt_um_; adding your GitHub username keeps the name unique.",
      );
      f.setGithubUser(user);
      expect(f.draft()).toBe("tt_um_star_hopp3r_smol_gpu");
      expect(f.step().hint).toBe(
        "Built from your GitHub username (gh login) and the project title.",
      );
    });

    it("follows a changed title while the user has not edited it", () => {
      const f = formWith();
      f.setGithubUser(user);
      toTopModule(f);
      expect(f.submit(f.draft())).toBe("next"); // accepted as suggested
      while (f.current() !== "title") f.back();
      fill(f, ["Big GPU"]);
      expect(f.initial("topModule")).toBe("tt_um_star_hopp3r_big_gpu");
      // Text left unchanged on the step and then left with back is not an edit either.
      while (f.current() !== "topModule") f.submit(f.draft());
      f.back(f.draft());
      while (f.current() !== "title") f.back();
      fill(f, ["Huge GPU"]);
      expect(f.draft("topModule")).toBe("tt_um_star_hopp3r_huge_gpu");
    });

    it("never replaces a name the user typed, accepted or left half-done", () => {
      const f = formWith();
      f.setGithubUser(user);
      toTopModule(f);
      fill(f, ["tt_um_mine"]);
      while (f.current() !== "title") f.back();
      fill(f, ["Other GPU"]);
      expect(f.initial("topModule")).toBe("tt_um_mine");
      f.setGithubUser({ login: "someone-else", source: "git-config" });
      expect(f.initial("topModule")).toBe("tt_um_mine");

      const g = formWith();
      toTopModule(g);
      g.back("tt_um_half"); // typed, not submitted
      while (g.current() !== "title") g.back();
      fill(g, ["Changed"]);
      while (g.current() !== "topModule") g.submit(g.draft());
      expect(g.draft()).toBe("tt_um_half");
    });

    it("never replaces a name given as a flag", () => {
      const f = formWith(parseNewArgs(["--top-module", "tt_um_flag"]).args);
      f.setGithubUser(user);
      toTopModule(f);
      expect(f.request()).toBeUndefined();
      expect(f.initial("topModule")).toBe("tt_um_flag");
    });

    it("leaves an answer already accepted when the username comes late", () => {
      const f = formWith();
      toTopModule(f);
      fill(f, [f.draft()]);
      f.setGithubUser(user);
      expect(f.initial("topModule")).toBe("tt_um_smol_gpu");
      // A later title change makes the suggestion again, now with the username.
      while (f.current() !== "title") f.back();
      fill(f, ["Smol GPU 2"]);
      expect(f.initial("topModule")).toBe("tt_um_star_hopp3r_smol_gpu_2");
    });

    it("validates the suggestion and the user's edits alike", () => {
      const f = formWith();
      f.setGithubUser(user);
      toTopModule(f);
      expect(f.submit("star_hopp3r_smol_gpu")).toBe("error");
      expect(f.error).toMatch(/tt_um_/);
      expect(f.submit("tt_um_star-hopp3r")).toBe("error");
      expect(f.submit(f.initial())).toBe("next");
    });
  });

  it("makes the same request as the dialog wizard from the same answers", async () => {
    const f = formWith();
    fill(f, [...LOCAL.slice(0, 11), "github", "octocat/adder", "public"]);
    const answers = [
      ...LOCAL.slice(3, 6),
      "tt_um_octo_adder",
      "ui[0]=a, uo[0]=sum",
      "adder",
      "octocat/adder",
    ];
    const ui: WizardUI = {
      chooseTemplate: async (ts) => ts.find((t) => t.id === "sky"),
      input: async () => answers.shift(),
      select: async (title, options) =>
        title.startsWith("Shuttle you are aiming")
          ? "Decide later"
          : title.startsWith("Do you already have a tile")
            ? "Not yet"
            : title === "Tile size"
              ? options.find((o) => o.startsWith("1x2"))
              : title.startsWith("Pins")
                ? "Name pins now"
                : title.startsWith("Where")
                  ? options.find((o) => o !== LOCAL_CHOICE)
                  : options.find((o) => o === "public"),
      confirm: async () => true,
      notify: () => {},
    };
    const fromWizard = await runWizard(ui, templates, none, cwd, home);
    expect(f.request()).toEqual(fromWizard);
  });
});

describe("the shuttle and tile steps (ADR 0002, Amendments, 2026-11-27)", () => {
  const FIX = new URL("./fixtures/live/", import.meta.url);
  const read = (name: string) => readFileSync(new URL(name, FIX), "utf8");
  const at = new Date(LIVE_TEST_NOW.getTime() - 3_600_000).toISOString();
  beforeAll(() =>
    setLiveSources({
      shuttles: { at, data: [...parseShuttleApi(read("submission-stats.json")).values()] },
      chips: { at, data: [...parseChipsSource(read("chips.html")).values()] },
      heads: {},
      npm: {},
    }),
  );
  afterAll(() => setLiveSources(emptySources()));

  it("offers the shuttles open for the PDK, most useful first, then Decide later, with information", () => {
    const f = formWith();
    fill(f, ["gf"]);
    const step = f.step();
    expect(step.id).toBe("shuttle");
    expect(step.choices).toEqual([
      {
        value: "ttgf26d",
        label: "ttgf26d · no tiles for the public; 45 held for ArtScience Museum Singapore",
        // Shorter whole forms, longest first, for a list with little room (ADR 0006, Amendments).
        forms: ["ttgf26d · 45 held", "ttgf26d"],
      },
      { value: "ttgf26c", label: "ttgf26c · full", forms: ["ttgf26c · full", "ttgf26c"] },
      { value: "later", label: "Decide later", forms: [] },
    ]);
    expect(step.info?.title).toBe("Shuttle and tile: what these steps ask");
    expect(f.initial()).toBe("ttgf26d");
    expect(f.shuttleDetail("ttgf26d")).toEqual([
      "ttgf26d: no tiles for the public; 45 held for ArtScience Museum Singapore; unused tiles released Saturday 5 December, 20:00 UTC",
      "Closes in 10 days, Monday 7 December, 20:00 UTC",
    ]);
    // ttgf26e is in the API only: not a choice, and refused.
    expect(f.submit("ttgf26e")).toBe("error");
    expect(f.error).toMatch(/not shown as open on tinytapeout.com\/chips for gf180mcuD/);
  });

  it("asks about a tile, mentions prepurchase, and says what the answer means for the shuttle", () => {
    const f = formWith();
    fill(f, ["gf", "ttgf26d"]);
    const step = f.step();
    expect(step.id).toBe("tile");
    expect(step.hint).toContain("Tiles can be prepurchased at app.tinytapeout.com/prepurchase.");
    expect(step.info?.title).toBe("Shuttle and tile: what these steps ask");
    expect(f.tileNote("none")[1]).toBe(
      "Unused tiles are released Saturday 5 December, 20:00 UTC; if any are left, you can get one then.",
    );
    expect(f.tileNote("workshop")[0]).toBe(
      "With a workshop tile on ttgf26d, TapeLoop shows no warnings about tiles left on it.",
    );
    fill(f, [
      "workshop",
      "Adder",
      "Octo Cat",
      "Adds",
      "1x1",
      "tt_um_octo_adder",
      "later",
      "adder",
      "local",
    ]);
    expect(f.display("shuttle", "ttgf26d")).toBe("ttgf26d");
    expect(f.display("tile", "workshop")).toBe("workshop tile");
    expect(f.request()?.shuttleChoice).toEqual({ shuttle: "ttgf26d", tile: "workshop" });
    // The summary names the shuttle and the tile, and nothing about tiles left.
    const shuttleLine = f.summary().find((l) => l.startsWith("Shuttle:"));
    expect(shuttleLine).toBe("Shuttle: ttgf26d · workshop tile");
  });

  it("without a tile, the summary says a reserved shuttle's release calmly and a full one plainly", () => {
    const f = formWith();
    fill(f, [
      "gf",
      "ttgf26d",
      "none",
      "Adder",
      "Octo Cat",
      "Adds",
      "1x1",
      "tt_um_octo_adder",
      "later",
      "adder",
      "local",
    ]);
    expect(f.summary().find((l) => l.startsWith("Shuttle:"))).toBe(
      "Shuttle: ttgf26d (no tiles for the public; 45 held for ArtScience Museum Singapore; unused tiles released Saturday 5 December, 20:00 UTC)",
    );
    const g = formWith();
    fill(g, [
      "sky",
      "ttsky26d",
      "none",
      "Adder",
      "Octo Cat",
      "Adds",
      "1x1",
      "tt_um_octo_adder",
      "later",
      "adder2",
      "local",
    ]);
    expect(g.summary().find((l) => l.startsWith("Shuttle:"))).toBe(
      "Shuttle: ttsky26d (full: all 512 tiles taken; without a tile, a project cannot be added to it)",
    );
  });
});

describe("the pins step: plan later or name now (ADR 0002, Amendments, 2026-11-27)", () => {
  const toPins = (f: ProjectForm) => fill(f, LOCAL.slice(0, 8));

  it("offers Plan pins later first, highlighted, with one line under it, and the information view", () => {
    const f = formWith();
    toPins(f);
    const step = f.step();
    expect(step).toMatchObject({ id: "pinPlan", label: "Pins", kind: "choice" });
    expect(step.choices?.map((c) => c.label)).toEqual(["Plan pins later", "Name pins now"]);
    expect(step.choices?.[0]?.note).toBe(
      "TapeLoop helps work them out when the spec is written, or set them in /pins at any time.",
    );
    expect(step.choices?.[1]?.note).toBeUndefined();
    expect(f.initial()).toBe("later");
    expect(step.info?.title).toBe("Pins: now or later");
  });

  it("planning later asks no pin, writes none in the request and says Pins: plan later", () => {
    const f = formWith();
    toPins(f);
    fill(f, ["later", "adder", "local"]);
    expect(f.current()).toBe("create");
    expect(f.steps()).not.toContain("pins");
    expect(f.shown().find((a) => a.label === "Pins")?.value).toBe("plan later");
    expect(f.request()?.fields.pins).toEqual({});
    expect(f.summary()).toContain("Pins: plan later");
  });

  it("naming now shows the existing field with its existing rules", () => {
    const f = formWith();
    toPins(f);
    fill(f, ["now"]);
    expect(f.step()).toMatchObject({ id: "pins", kind: "text" });
    expect(f.step().hint).toMatch(/^At least one, as pin=label pairs/);
    expect(f.submit("")).toBe("error");
    expect(f.error).toMatch(/Name at least one pin/);
    fill(f, ["ui[0]=a", "adder", "local"]);
    expect(f.request()?.fields.pins).toEqual({ "ui[0]": "a" });
    expect(f.summary()).toContain("Pins: ui[0]=a");
    // Going back to plan later drops the names from the request.
    while (f.current() !== "pinPlan") f.back();
    fill(f, ["later"]);
    while (f.current() !== "create") f.submit(f.draft());
    expect(f.request()?.fields.pins).toEqual({});
  });

  it("takes --pins as naming them now, without asking", () => {
    const f = formWith(
      parseNewArgs([
        "--template",
        "sky",
        "--shuttle",
        "later",
        "--tile",
        "none",
        "--title",
        "Adder",
        "--author",
        "A",
        "--description",
        "D",
        "--tiles",
        "1x1",
        "--top-module",
        "tt_um_adder",
        "--pins",
        "ui[0]=a",
      ]).args,
    );
    expect(f.current()).toBe("dir");
    expect(f.steps()).toContain("pins");
  });
});
