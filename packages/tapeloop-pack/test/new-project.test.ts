// /new-project after the project exists: the push confirmation and its outcomes. Real git against
// local bare repositories stands in for GitHub; gh itself is faked (see fakeGh).
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import {
  emptySources,
  liveSources,
  PINS_LATER_NOTE,
  PINS_PUSH_WARNING,
  setLiveSources,
  type Template,
} from "@tapeloop/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  fakeGh,
  git,
  isolateGit,
  localTemplate,
  makeTemplateRepo,
  tempDir,
} from "../../shared/test/helpers.ts";
import { handleNewProject } from "../extensions/core/new-project.ts";
import { loadTheme } from "../extensions/ui/themes.ts";

interface Recorded {
  ctx: ExtensionCommandContext;
  notes: { message: string; level: string }[];
  confirms: { title: string; message: string }[];
}

/** An RPC-mode context: plain dialogs, every confirm answered with the next scripted answer. */
function fakeCtx(cwd: string, answers: boolean[]): Recorded {
  const notes: Recorded["notes"] = [];
  const confirms: Recorded["confirms"] = [];
  const ui = {
    notify: (message: string, level: string) => notes.push({ message, level }),
    confirm: async (title: string, message: string) => {
      confirms.push({ title, message });
      const answer = answers.shift();
      if (answer === undefined) throw new Error(`unexpected confirm "${title}"`);
      return answer;
    },
    setStatus: () => {},
    select: async () => {
      throw new Error("unexpected select");
    },
    input: async () => {
      throw new Error("unexpected input");
    },
  };
  const ctx = { mode: "rpc", hasUI: true, cwd, ui, shutdown: () => {} };
  return { ctx: ctx as unknown as ExtensionCommandContext, notes, confirms };
}

const FLAGS =
  'adder --template sky --shuttle later --tile none --tiles 1x2 --title Adder --author "Octo Cat" --description "Adds numbers" --top-module tt_um_octo_adder --pins "ui[0]=a, uo[0]=sum" --github adder --private --github-template';

let tmp: ReturnType<typeof tempDir>;
let restoreGit: () => void;
let upstream: { dir: string; commit: string };
let template: Template;
let n = 0;
let work: string;
let remote: string;

beforeAll(() => {
  tmp = tempDir("tapeloop-pack-");
  restoreGit = isolateGit(tmp.path);
  upstream = makeTemplateRepo("sky", tmp.path);
  template = localTemplate("sky", upstream);
});
afterAll(() => {
  restoreGit();
  tmp.cleanup();
});
beforeEach(() => {
  work = join(tmp.path, `case-${n++}`);
  remote = join(tmp.path, `remote-${n++}`);
  mkdirSync(work);
  mkdirSync(remote);
});

describe("/new-project push confirmation", { timeout: 30_000 }, () => {
  it("pushes after the user confirms and says so", async () => {
    const gh = fakeGh(remote, upstream.dir);
    const r = fakeCtx(work, [true, true]);
    await handleNewProject(FLAGS, r.ctx, { templates: [template], run: gh.run });

    expect(r.confirms.map((c) => c.title)).toEqual([
      "Create this project?",
      "Push the first commit?",
    ]);
    expect(r.confirms[1]?.message).toMatch(
      /^Push the project's first commit to https:\/\/github\.com\/octocat\/adder now\? This runs git push -u origin HEAD in /,
    );
    expect(git(gh.bare, "rev-list", "--count", "generated")).toBe("2");
    expect(r.notes.map((x) => x.message).join("\n")).toMatch(/first commit pushed/);
    // Template mode's two lines (F1), and nothing else.
    expect(r.notes.filter((x) => x.level !== "info").map((x) => x.message)).toEqual([
      expect.stringMatching(/^Warning: GitHub's own first commit is the template as shipped/),
      expect.stringMatching(
        /^Warning: GitHub authors that first commit with your account's primary email/,
      ),
    ]);
  });

  it("by default creates the repository empty and, when public, names the commit's author email", async () => {
    const gh = fakeGh(remote, upstream.dir);
    const r = fakeCtx(work, [true, true]);
    await handleNewProject(FLAGS.replace(" --private --github-template", " --public"), r.ctx, {
      templates: [template],
      run: gh.run,
    });
    expect(r.confirms[0]?.message).toMatch(
      /GitHub: creates public repository adder, empty; the project's first commit is pushed to it only after you confirm\./,
    );
    expect(r.confirms[1]?.message).toMatch(
      /^https:\/\/github\.com\/octocat\/adder was created empty\. Push the project's first commit to it now\? .*\nAuthor email on the commit, which the public repository will show: .+@.+\.$/s,
    );
    expect(gh.calls.find((c) => c[1] === "create")).not.toContain("--template");
  });

  it("with the pins planned later, the RPC wizard asks, the summary and the push say so (ADR 0002, Amendments, 2026-11-27)", async () => {
    const gh = fakeGh(remote, upstream.dir);
    const r = fakeCtx(work, [true, false]);
    const asked: string[][] = [];
    (r.ctx.ui as unknown as { select: unknown }).select = async (t: string, o: string[]) => {
      asked.push([t, ...o]);
      return o[0];
    };
    await handleNewProject(
      FLAGS.replace(' --pins "ui[0]=a, uo[0]=sum"', "").replace(" --github-template", ""),
      r.ctx,
      { templates: [template], run: gh.run },
    );
    expect(asked).toEqual([
      [
        "Pins: plan them later, or name them now?",
        "Plan pins later. TapeLoop helps work them out when the spec is written, or set them in /pins at any time.",
        "Name pins now",
      ],
    ]);
    expect(r.confirms[0]?.message).toContain("\nPins: plan later\n");
    expect(r.confirms[1]?.message).toContain(PINS_PUSH_WARNING);
    expect(r.notes.map((x) => x.message)).toContain(PINS_LATER_NOTE);
    expect(git(gh.bare, "for-each-ref")).toBe("");
  });

  it("warns before creating in template mode", async () => {
    const gh = fakeGh(remote, upstream.dir);
    const r = fakeCtx(work, [false]);
    await handleNewProject(FLAGS, r.ctx, { templates: [template], run: gh.run });
    const summary = r.confirms[0]?.message ?? "";
    expect(summary).toMatch(/\(template mode\)/);
    expect(summary).toContain("gds and docs fail on the bare template");
    expect(summary).toContain("Keep my email addresses private");
  });

  it("does not push when the user declines, and prints the push command", async () => {
    const gh = fakeGh(remote, upstream.dir);
    const r = fakeCtx(work, [true, false]);
    await handleNewProject(FLAGS, r.ctx, { templates: [template], run: gh.run });
    expect(git(gh.bare, "rev-list", "--count", "generated")).toBe("1");
    expect(r.notes.map((x) => x.message).join("\n")).toMatch(
      /not pushed; push it with: cd \S+\/adder && git push -u origin HEAD/,
    );
  });

  it("warns with git's reason when the remote rejects the push, then still shows the summary", async () => {
    const gh = fakeGh(remote, upstream.dir, { rejectPushes: true });
    const r = fakeCtx(work, [true, true]);
    await handleNewProject(FLAGS, r.ctx, { templates: [template], run: gh.run });

    const warning = r.notes.find((x) => x.level === "warning");
    expect(warning?.message).toMatch(/^git push failed: .*push rejected by the test remote/s);
    expect(git(gh.bare, "rev-list", "--count", "generated")).toBe("1");
    const all = r.notes.map((x) => x.message);
    expect(all.indexOf(warning?.message as string)).toBeLessThan(
      all.findIndex((m) => m.startsWith(`Created ${join(work, "adder")}`)),
    );
    expect(all.join("\n")).toMatch(
      /not pushed; push it with: cd \S+\/adder && git push -u origin HEAD/,
    );
    expect(r.notes.filter((x) => x.level === "error")).toEqual([]);
    expect(git(join(work, "adder"), "status", "--porcelain")).toBe("");
  });

  it("explains the empty repository when the template moved, and pushes the pinned project", async () => {
    const moved = makeTemplateRepo("sky", join(tmp.path, `moved-${n++}`));
    const pinned = localTemplate("sky", moved);
    writeFileSync(join(moved.dir, "NEWS"), "upstream change\n");
    git(moved.dir, "add", "NEWS");
    git(moved.dir, "commit", "-q", "-m", "upstream change");

    const gh = fakeGh(remote, moved.dir);
    const r = fakeCtx(work, [true, true]);
    await handleNewProject(FLAGS, r.ctx, { templates: [pinned], run: gh.run });

    expect(r.confirms[0]?.message).toMatch(/or an empty one if the template has changed/);
    expect(r.confirms[1]?.message).toMatch(
      /^The template has changed since TapeLoop pinned it, so https:\/\/github\.com\/octocat\/adder was created empty\. Push the project, at the pinned commit, to it now\?/,
    );
    expect(git(gh.bare, "rev-list", "--count", "main")).toBe("1");
    expect(git(gh.bare, "ls-tree", "--name-only", "main")).not.toMatch(/NEWS/);
    expect(r.notes.find((x) => x.level === "warning")?.message).toMatch(/created empty/);
  });
});

describe("/new-project in print and JSON modes without --pins", { timeout: 30_000 }, () => {
  it.each(["print", "json"] as const)(
    "creates the project with its pins planned later (%s; ADR 0002, Amendments, 2026-11-27)",
    async (mode) => {
      const lines: string[] = [];
      const spy = vi.spyOn(process.stderr, "write").mockImplementation(((
        chunk: string,
        cb?: () => void,
      ) => {
        lines.push(String(chunk));
        cb?.();
        return true;
      }) as typeof process.stderr.write);
      try {
        const ctx = { mode, hasUI: false, cwd: work, shutdown: () => {} };
        await handleNewProject(
          'adder --template sky --title Adder --author "Octo Cat" --description "Adds" --top-module tt_um_octo_adder',
          ctx as unknown as ExtensionCommandContext,
          { templates: [template] },
        );
      } finally {
        spy.mockRestore();
      }
      expect(lines.join("")).toContain(PINS_LATER_NOTE);
      expect(git(join(work, "adder"), "rev-list", "--count", "HEAD")).toBe("1");
    },
  );
});

describe("/new-project TUI live updates", () => {
  it("invalidates the form render cache when live shuttle information arrives", async () => {
    const prev = liveSources();
    setLiveSources(emptySources());
    try {
      let notifyLive: (() => void) | undefined;
      let beforeText = "";
      let afterText = "";
      const ctx = {
        mode: "tui",
        hasUI: true,
        cwd: work,
        shutdown: () => {},
        ui: {
          notify: () => {},
          custom: async (
            factory: (
              tui: { terminal: { columns: number; rows: number }; requestRender: () => void },
              theme: unknown,
              kb: unknown,
              done: (v: unknown) => void,
            ) => { render: (w: number) => string[] },
          ) => {
            const tui = { terminal: { columns: 100, rows: 40 }, requestRender: vi.fn() };
            let resolved: unknown;
            const comp = factory(tui, loadTheme("tapeloop-dark"), { matches: () => false }, (v) => {
              resolved = v;
            });
            beforeText = comp.render(100).join("\n");
            setLiveSources({
              ...emptySources(),
              shuttles: {
                at: new Date().toISOString(),
                data: [
                  {
                    id: template.pin.shuttle,
                    closesAt: "2099-12-31T20:00:00Z",
                    tilesTotal: 200,
                    tilesTaken: 42,
                    tilesHeld: 0,
                  },
                ],
              },
            });
            notifyLive?.();
            afterText = comp.render(100).join("\n");
            return resolved;
          },
        },
      };
      await handleNewProject("", ctx as unknown as ExtensionCommandContext, {
        templates: [template],
        githubUser: async () => undefined,
        onLiveChanged: (cb) => {
          notifyLive = cb;
          return () => {
            notifyLive = undefined;
          };
        },
      });
      expect(afterText).not.toBe(beforeText);
      expect(afterText).toContain("158");
    } finally {
      setLiveSources(prev);
    }
  });
});
