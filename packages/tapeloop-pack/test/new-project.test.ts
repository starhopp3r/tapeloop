// /new-project after the project exists: the push confirmation and its outcomes. Real git against
// local bare repositories stands in for GitHub; gh itself is faked (see fakeGh).
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import type { Template } from "@tapeloop/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  fakeGh,
  git,
  isolateGit,
  localTemplate,
  makeTemplateRepo,
  tempDir,
} from "../../shared/test/helpers.ts";
import { handleNewProject } from "../extensions/core/new-project.ts";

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
  'adder --template sky --tiles 1x2 --title Adder --author "Octo Cat" --description "Adds numbers" --top-module tt_um_octo_adder --pins "ui[0]=a, uo[0]=sum" --github adder --private';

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
    expect(r.notes.filter((x) => x.level !== "info")).toEqual([]);
  });

  it("does not push when the user declines, and prints the push command", async () => {
    const gh = fakeGh(remote, upstream.dir);
    const r = fakeCtx(work, [true, false]);
    await handleNewProject(FLAGS, r.ctx, { templates: [template], run: gh.run });
    expect(git(gh.bare, "rev-list", "--count", "generated")).toBe("1");
    expect(r.notes.map((x) => x.message).join("\n")).toMatch(
      /not pushed; push it with: cd adder && git push -u origin HEAD/,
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
      all.findIndex((m) => m.startsWith("Created adder")),
    );
    expect(all.join("\n")).toMatch(/not pushed; push it with: cd adder && git push -u origin HEAD/);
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
