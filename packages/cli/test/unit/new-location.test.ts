// Where `tapeloop new` and /new-project create a project, from what the user typed, through every
// route (ADR 0002, Amendments, 2026-11-26). HOME points at a scratch home for the whole file.
import { existsSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import type { ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import {
  LOCAL_CHOICE,
  parseNewArgs,
  runWizard,
  type Template,
  type WizardUI,
} from "@tapeloop/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  isolateGit,
  localTemplate,
  makeTemplateRepo,
  tempDir,
} from "../../../shared/test/helpers.ts";
import { handleNewProject } from "../../../tapeloop-pack/extensions/core/new-project.ts";
import { runNew } from "../../src/commands/new.ts";

const FLAGS = [
  "--template",
  "sky",
  "--tiles",
  "1x2",
  "--title",
  "Adder",
  "--author",
  "Octo Cat",
  "--description",
  "Adds numbers",
  "--top-module",
  "tt_um_octo_adder",
  "--pins",
  "ui[0]=a, uo[0]=sum",
];
const FLAG_TEXT =
  '--template sky --tiles 1x2 --title Adder --author "Octo Cat" --description "Adds numbers" --top-module tt_um_octo_adder --pins "ui[0]=a, uo[0]=sum"';

let tmp: ReturnType<typeof tempDir>;
let restoreGit: () => void;
let template: Template;
let home: string;
let cwd: string;
const savedHome = process.env.HOME;

beforeAll(() => {
  tmp = tempDir("tapeloop-new-location-");
  restoreGit = isolateGit(tmp.path);
  template = localTemplate("sky", makeTemplateRepo("sky", tmp.path));
});
afterAll(() => {
  process.env.HOME = savedHome;
  restoreGit();
  tmp.cleanup();
});
let n = 0;
beforeEach(() => {
  home = join(tmp.path, `home-${n}`);
  cwd = join(tmp.path, `started-${n++}`);
  mkdirSync(home, { recursive: true });
  mkdirSync(cwd, { recursive: true });
  process.env.HOME = home;
});

/** Every directory under `dir`, recursively (not into .git). */
function dirsUnder(dir: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (e === ".git" || !statSync(p).isDirectory()) continue;
    out.push(p, ...dirsUnder(p));
  }
  return out;
}

/** A TUI or print-mode context: confirms answered from a list, every message recorded. */
function ctxFor(mode: "tui" | "print", answers: boolean[] = []) {
  const notes: string[] = [];
  const confirms: { title: string; message: string }[] = [];
  const inputs: string[] = [];
  const ui = {
    notify: (m: string) => notes.push(m),
    confirm: async (title: string, message: string) => {
      confirms.push({ title, message });
      return answers.shift() ?? false;
    },
    select: async (_t: string, options: string[]) => options.find((o) => o === LOCAL_CHOICE),
    input: async (title: string) => {
      inputs.push(title);
      return undefined; // Cancel when asked again.
    },
    setStatus: () => {},
  };
  const ctx = { mode, hasUI: mode === "tui", cwd, ui, shutdown: () => {} };
  return { ctx: ctx as unknown as ExtensionCommandContext, notes, confirms, inputs };
}

async function printMode(line: string): Promise<string> {
  const err: string[] = [];
  const spy = vi.spyOn(process.stderr, "write").mockImplementation(((
    s: string,
    cb?: () => void,
  ) => {
    err.push(String(s));
    cb?.();
    return true;
  }) as typeof process.stderr.write);
  try {
    await handleNewProject(line, ctxFor("print").ctx, { templates: [template] });
  } finally {
    spy.mockRestore();
  }
  return err.join("");
}

function cli(argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  return {
    out,
    err,
    run: () =>
      runNew(argv, {
        cwd,
        interactive: false,
        out: (l) => out.push(l),
        err: (l) => err.push(l),
        launch: async () => {},
        templates: [template],
      }),
  };
}

describe("/new-project in the TUI, as first typed: ~/Desktop/test", { timeout: 60_000 }, () => {
  it("asks before creating ~/Desktop, shows both paths, creates exactly there and says how to work there", async () => {
    const r = ctxFor("tui", [true, true]);
    await handleNewProject(`~/Desktop/test ${FLAG_TEXT}`, r.ctx, { templates: [template] });
    const target = join(home, "Desktop", "test");
    expect(r.confirms.map((c) => c.title)).toEqual([
      "Create these directories?",
      "Create this project?",
    ]);
    expect(r.confirms[0]?.message).toContain(`would be created: ${join(home, "Desktop")}.`);
    expect(r.confirms[1]?.message).toContain(`Directory: ~/Desktop/test → ${target}`);
    expect(r.confirms[1]?.message).toContain(`Also creates: ${join(home, "Desktop")}`);
    expect(existsSync(join(target, "info.yaml"))).toBe(true);
    expect(existsSync(join(cwd, "~"))).toBe(false);
    const said = r.notes.join("\n");
    expect(said).toContain(`Created ${target} from sky`);
    expect(said).toContain(
      `This session stays in ${cwd}. To work on the project, run: cd ${target} && tapeloop`,
    );
  });

  it("creates nothing when the directories are declined, and asks for another directory", async () => {
    const r = ctxFor("tui", [false]);
    await handleNewProject(`~/Desktop/test ${FLAG_TEXT}`, r.ctx, { templates: [template] });
    expect(existsSync(join(home, "Desktop"))).toBe(false);
    expect(r.inputs[0]).toMatch(/^Project directory/);
    expect(r.notes).toContain("No project created.");
  });

  it("asks before creating inside a git repository, naming it", async () => {
    const repo = join(cwd, "outer");
    mkdirSync(join(repo, ".git"), { recursive: true });
    const r = ctxFor("tui", [false]);
    await handleNewProject(`outer/chip ${FLAG_TEXT}`, r.ctx, { templates: [template] });
    expect(r.confirms[0]?.title).toBe("Create the project inside a git repository?");
    expect(r.confirms[0]?.message).toContain(`inside the git repository ${repo}`);
    expect(existsSync(join(repo, "chip"))).toBe(false);
  });

  it("refuses the home directory and asks again", async () => {
    const r = ctxFor("tui");
    await handleNewProject(`~ ${FLAG_TEXT}`, r.ctx, { templates: [template] });
    expect(r.notes.join("\n")).toMatch(/is your home directory/);
    expect(r.inputs).toHaveLength(1);
  });
});

describe("tapeloop new with every flag", { timeout: 60_000 }, () => {
  it('takes a quoted "~/chip", which the shell left alone, as the home directory', async () => {
    const c = cli(["~/chip", ...FLAGS]);
    expect(await c.run()).toBe(0);
    expect(existsSync(join(home, "chip", "info.yaml"))).toBe(true);
    expect(c.out).toContain(`Next: cd ${join(home, "chip")} && tapeloop`);
    expect(c.out.some((l) => l.startsWith(`Created ${join(home, "chip")} from sky`))).toBe(true);
  });

  it("takes a relative path from where it started, .. included", async () => {
    const c = cli(["../rel-chip", ...FLAGS]);
    expect(await c.run()).toBe(0);
    expect(existsSync(join(tmp.path, "rel-chip", "info.yaml"))).toBe(true);
  });

  it("refuses what a terminal would ask about, with the flag that allows it", async () => {
    const c = cli(["~/a/b/chip", ...FLAGS]);
    expect(await c.run()).toBe(2);
    expect(c.err[0]).toMatch(/would be created.*--parents/);
    expect(existsSync(join(home, "a"))).toBe(false);
    const ok = cli(["~/a/b/chip", ...FLAGS, "--parents"]);
    expect(await ok.run()).toBe(0);
    expect(existsSync(join(home, "a", "b", "chip", "info.yaml"))).toBe(true);
  });
});

describe("/new-project without a UI", { timeout: 60_000 }, () => {
  it("applies the same refusals", async () => {
    expect(await printMode(`~/Desktop/test ${FLAG_TEXT}`)).toMatch(/would be created.*--parents/);
    expect(await printMode(`$HOME/x ${FLAG_TEXT}`)).toMatch(/only a shell expands/);
    expect(existsSync(join(home, "Desktop"))).toBe(false);
  });
});

describe("no route ever creates a directory named ~, or with $ or a backtick in its name", {
  timeout: 120_000,
}, () => {
  const TYPED = [
    "~",
    "~/",
    "a/~/b",
    "~/x/~",
    "chip~",
    "~bob/x",
    "~~/x",
    "$HOME/x",
    "${HOME}/x",
    "$(pwd)/x",
    "`pwd`/x",
    "~/ok",
  ];

  it("through tapeloop new, /new-project (TUI and print) and the wizard's question", async () => {
    for (const typed of TYPED) {
      await cli([typed, ...FLAGS, "--parents"]).run();
      const quoted = `"${typed.replace(/["\\]/g, "\\$&")}"`;
      await handleNewProject(`${quoted} ${FLAG_TEXT}`, ctxFor("tui", [true, true, true]).ctx, {
        templates: [template],
      });
      await printMode(`${quoted} ${FLAG_TEXT} --parents`);
      const ui: WizardUI = {
        chooseTemplate: async () => template,
        input: (() => {
          let asked = false;
          return async (title: string) => {
            if (!title.startsWith("Project directory")) throw new Error(`unexpected ${title}`);
            if (asked) return undefined;
            asked = true;
            return typed;
          };
        })(),
        select: async (_t, o) => o[0],
        confirm: async () => false,
        notify: () => {},
      };
      const preset = parseNewArgs(FLAGS).args;
      await runWizard(ui, [template], preset, cwd, home);
    }
    const all = [...dirsUnder(cwd), ...dirsUnder(home), ...dirsUnder(tmp.path)];
    expect(all.filter((d) => /[~$`]/.test(d.slice(tmp.path.length)))).toEqual([]);
    // The one valid typed path did create its project, so the routes were really exercised.
    expect(existsSync(join(home, "ok", "info.yaml"))).toBe(true);
  });
});
