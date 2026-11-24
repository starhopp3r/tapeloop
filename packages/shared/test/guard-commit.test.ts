// The guard's git-commit dialog: which files a commit in the agent's shell command would take,
// read from a real temporary git repository before the command runs (docs/security.md).
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  analyzeCommandDetailed,
  commitPreview,
  commitPreviewLines,
  compileRules,
  type GuardContext,
  loadTemplates,
} from "../src/index.js";
import { tempDir } from "./helpers.ts";

const tmp = tempDir("tapeloop-guard-commit-");
afterAll(() => tmp.cleanup());

const HOME = join(tmp.path, "home");
let repo = "";
let n = 0;

const git = (...args: string[]) =>
  execFileSync("git", ["-C", repo, ...args], { encoding: "utf8", stdio: "pipe" });

function ctx(): GuardContext {
  return {
    projectRoot: repo,
    home: HOME,
    managedDirs: [],
    scratchDirs: [],
    rules: compileRules(
      loadTemplates().find((t) => t.id === "sky"),
      "tt_um_x",
    ),
  };
}

function preview(command: string, cwd = repo) {
  const { findings, gitOps } = analyzeCommandDetailed(command, ctx(), cwd);
  return { findings, ...commitPreview(gitOps) };
}

beforeEach(() => {
  repo = join(tmp.path, `repo-${++n}`);
  mkdirSync(join(repo, "src"), { recursive: true });
  git("init", "-q", "-b", "main");
  git("config", "user.email", "test@example.invalid");
  git("config", "user.name", "Test");
  writeFileSync(join(repo, "info.yaml"), "a\n");
  writeFileSync(join(repo, "src", "project.v"), "v1\n");
  writeFileSync(join(repo, "README.md"), "r\n");
  git("add", "-A");
  git("commit", "-q", "-m", "init");
});

describe("the git-commit preview", () => {
  it("lists what git add -A would stage: new, changed and deleted files", () => {
    writeFileSync(join(repo, "src", "project.v"), "v2\n");
    writeFileSync(join(repo, "docs.md"), "new\n");
    rmSync(join(repo, "README.md"));
    const p = preview("git add -A && git commit -m 'Build the PWM'");
    expect(p.findings.map((f) => f.id)).toEqual(["git-commit"]);
    expect(p.files).toEqual(["A docs.md", "D README.md", "M src/project.v"]);
    expect(p.message).toBe("Build the PWM");
    expect(p.notes).toEqual([]);
  });

  it("lists files already staged, and only the files git add names", () => {
    writeFileSync(join(repo, "info.yaml"), "b\n");
    git("add", "info.yaml");
    writeFileSync(join(repo, "src", "project.v"), "v2\n");
    writeFileSync(join(repo, "notes.txt"), "scratch\n");
    expect(preview("git add -- src/project.v && git commit -m x").files).toEqual([
      "M info.yaml",
      "M src/project.v",
    ]);
  });

  it("takes tracked changes with -a, but not untracked files", () => {
    writeFileSync(join(repo, "src", "project.v"), "v2\n");
    writeFileSync(join(repo, "untracked.v"), "u\n");
    const p = preview('git commit -qam "Tidy the RTL"');
    expect(p.files).toEqual(["M src/project.v"]);
    expect(p.message).toBe("Tidy the RTL");
  });

  it("takes only the paths a commit names, staged or not", () => {
    writeFileSync(join(repo, "info.yaml"), "b\n");
    git("add", "info.yaml");
    writeFileSync(join(repo, "src", "project.v"), "v2\n");
    expect(preview("git commit -m x -- src/project.v").files).toEqual(["M src/project.v"]);
    expect(preview("git commit -i -m x src/project.v").files).toEqual([
      "M info.yaml",
      "M src/project.v",
    ]);
  });

  it("follows cd and -C to the repository", () => {
    writeFileSync(join(repo, "src", "project.v"), "v2\n");
    expect(preview(`cd ${repo} && git commit -am x`, tmp.path).files).toEqual(["M src/project.v"]);
    expect(preview(`git -C ${repo} commit -am x`, tmp.path).files).toEqual(["M src/project.v"]);
  });

  it("says when the list may be incomplete or empty", () => {
    expect(preview("git commit -m x").notes).toContain("git reports nothing to commit.");
    expect(preview("git commit").notes).toContain(
      "No message is given, so git would open an editor.",
    );
    writeFileSync(join(repo, "src", "project.v"), "v2\n");
    expect(preview('git add "$F" && git commit -m x').notes).toContain(
      "A git add argument is computed when it runs; the list may be incomplete.",
    );
    expect(preview("git add -p && git commit -m x").notes[0]).toMatch(/interactive git add/);
    expect(preview("git commit -am a && git commit -m b").notes[0]).toMatch(/2 commits/);
    expect(preview("git commit -m x", tmp.path).notes).toContain(
      `${tmp.path} is not a git repository the guard can read.`,
    );
  });

  it("does not change the index while it looks", () => {
    writeFileSync(join(repo, "src", "project.v"), "v2\n");
    preview("git add -A && git commit -m x");
    expect(git("diff", "--cached", "--name-only")).toBe("");
  });

  it("formats the dialog lines with the files, the message and the notes", () => {
    expect(
      commitPreviewLines({
        read: true,
        files: ["M a", "A b"],
        message: "One\n\nTwo",
        notes: ["n"],
      }),
    ).toEqual(["Files to be committed (2):", "  M a", "  A b", "Message: One …", "Note: n"]);
    expect(commitPreviewLines({ read: false, files: [], notes: [] })).toEqual([
      "Files to be committed: the guard could not read them from git.",
    ]);
    expect(commitPreviewLines({ read: true, files: ["M a", "M b", "M c"], notes: [] }, 2)).toEqual([
      "Files to be committed (3):",
      "  M a",
      "  M b",
      "  …and 1 more",
    ]);
  });
});

describe("merges, cherry-picks, reverts, am and pull ask like a commit (ADR 0009)", () => {
  /** A branch `feature` off main with one commit adding src/feature.v and changing README.md. */
  function feature() {
    git("switch", "-q", "-c", "feature");
    writeFileSync(join(repo, "src", "feature.v"), "f\n");
    writeFileSync(join(repo, "README.md"), "r2\n");
    git("add", "-A");
    git("commit", "-q", "-m", "feature");
    git("switch", "-q", "main");
  }
  const asks = (command: string) =>
    analyzeCommandDetailed(command, ctx(), repo).findings.filter((f) => f.id === "git-commit");

  it("git merge lists the files the branch changed since it left HEAD", () => {
    feature();
    writeFileSync(join(repo, "info.yaml"), "main moved\n");
    git("commit", "-q", "-am", "main");
    const p = preview("git merge --no-ff feature -m 'Merge feature'");
    expect(p.findings.map((f) => f.id)).toEqual(["git-commit"]);
    expect(p.files).toEqual(["M README.md", "A src/feature.v"]);
    expect(p.message).toBe("Merge feature");
  });

  it("a squash merge followed by a commit lists the branch's files for that commit", () => {
    feature();
    const p = preview("git merge --squash feature && git commit -m 'Add feature'");
    expect(p.findings.filter((f) => f.id === "git-commit")).toHaveLength(1);
    expect(p.files).toEqual(["M README.md", "A src/feature.v"]);
    expect(p.message).toBe("Add feature");
  });

  it("does not ask for forms that make no commit", () => {
    feature();
    for (const c of [
      "git merge --squash feature",
      "git merge --no-commit feature",
      "git merge --ff-only feature",
      "git merge --abort",
      "git cherry-pick -n feature",
      "git cherry-pick --abort",
      "git revert --no-commit HEAD",
      "git am --abort",
      "git pull --ff-only",
    ]) {
      expect(asks(c), c).toEqual([]);
    }
  });

  it("cherry-pick lists the commit's files; revert swaps added and deleted", () => {
    feature();
    expect(preview("git cherry-pick feature").files).toEqual(["M README.md", "A src/feature.v"]);
    git("merge", "-q", "feature");
    expect(preview("git revert --no-edit HEAD").files).toEqual(["M README.md", "D src/feature.v"]);
  });

  it("--continue lists what is staged", () => {
    writeFileSync(join(repo, "info.yaml"), "resolved\n");
    git("add", "info.yaml");
    const p = preview("git merge --continue");
    expect(p.findings.map((f) => f.id)).toEqual(["git-commit"]);
    expect(p.files).toEqual(["M info.yaml"]);
  });

  it("am and pull ask, and say the files cannot be listed before they run", () => {
    for (const c of ["git pull", "git pull origin main", "git am 0001.patch"]) {
      const p = preview(c);
      expect(
        p.findings.map((f) => f.id),
        c,
      ).toEqual(["git-commit"]);
      expect(p.read).toBe(false);
      expect(commitPreviewLines(p).join("\n")).toMatch(/cannot list|cannot/);
    }
  });
});
