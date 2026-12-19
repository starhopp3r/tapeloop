import { execFileSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { onTestFinished } from "vitest";
import {
  customizeProject,
  defaultRunner,
  loadTemplates,
  type ProjectFields,
  projectManifest,
  type Runner,
  type Template,
  writeManifest,
} from "../src/index.ts";

export const FIXTURES = fileURLToPath(new URL("./fixtures/templates/", import.meta.url));

export const TEMPLATE_IDS = ["ihp", "sky", "sky-analog", "gf"] as const;

export function fixtureDir(id: string): string {
  return join(FIXTURES, id);
}

export function fixtureFile(id: string, path: string): string {
  return readFileSync(join(fixtureDir(id), path), "utf8");
}

export function fixtureManifest(): Record<string, { repository: string; commit: string }> {
  return JSON.parse(readFileSync(join(FIXTURES, "manifest.json"), "utf8"));
}

/**
 * A temporary folder for the running test, removed when the test ends, passed or failed. Call it
 * inside a test; for a folder a whole file shares, use tempDir with afterAll. A run fails when a test
 * leaves anything in the temporary folder (scripts/test/temp-guard.ts).
 */
export function testDir(prefix = "tapeloop-test-"): string {
  const path = mkdtempSync(join(tmpdir(), prefix));
  onTestFinished(() => rmSync(path, { recursive: true, force: true }));
  return path;
}

export function tempDir(prefix = "tapeloop-shared-"): { path: string; cleanup(): void } {
  const path = mkdtempSync(join(tmpdir(), prefix));
  return { path, cleanup: () => rmSync(path, { recursive: true, force: true }) };
}

/** A scratch copy of a template fixture, safe to edit. */
export function copyFixture(id: string, into: string): string {
  const dest = join(into, id);
  cpSync(fixtureDir(id), dest, { recursive: true });
  return dest;
}

/**
 * A copy of a template fixture made into a project the way createProject does it offline:
 * info.yaml filled in, the top module renamed and .tapeloop/project.json written.
 */
export function createdFixture(
  id: string,
  into: string,
  fields: Partial<ProjectFields> = {},
): string {
  const template = loadTemplates().find((t) => t.id === id);
  if (!template) throw new Error(`no template ${id}`);
  const dir = copyFixture(id, into);
  customizeProject(dir, template, {
    title: "Adder",
    author: "Octo Cat",
    description: "Adds two numbers",
    tiles: template.tiles.default,
    topModule: "tt_um_octocat_adder",
    pins: { "ui[0]": "a0" },
    ...fields,
  });
  writeManifest(dir, projectManifest(template, dir, new Date("2026-11-24T10:00:00Z")));
  return dir;
}

/**
 * Git with a fixed identity and no user or system config, so tests never depend on (or write to)
 * the developer's git setup. Applied to process.env because createProject's runner inherits it.
 */
export function isolateGit(home: string): () => void {
  const keys = [
    "GIT_CONFIG_GLOBAL",
    "GIT_CONFIG_NOSYSTEM",
    "GIT_AUTHOR_NAME",
    "GIT_AUTHOR_EMAIL",
    "GIT_COMMITTER_NAME",
    "GIT_COMMITTER_EMAIL",
  ];
  const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  const config = join(home, "gitconfig");
  writeFileSync(config, "[init]\n\tdefaultBranch = main\n");
  Object.assign(process.env, {
    GIT_CONFIG_GLOBAL: config,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "TapeLoop Test",
    GIT_AUTHOR_EMAIL: "test@tapeloop.invalid",
    GIT_COMMITTER_NAME: "TapeLoop Test",
    GIT_COMMITTER_EMAIL: "test@tapeloop.invalid",
  });
  return () => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  };
}

export function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

/** A local git repository holding one template fixture as a single commit. */
export function makeTemplateRepo(id: string, into: string): { dir: string; commit: string } {
  const dir = join(into, `${id}-upstream`);
  cpSync(fixtureDir(id), dir, { recursive: true });
  git(dir, "init", "-q", "-b", "main");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", `fixture ${id}`);
  return { dir, commit: git(dir, "rev-parse", "HEAD") };
}

/** The registry entry for id, pointed at a local repository instead of GitHub. */
export function localTemplate(id: string, repo: { dir: string; commit: string }): Template {
  const t = loadTemplates().find((x) => x.id === id);
  if (!t) throw new Error(`no template ${id}`);
  return { ...t, repository: repo.dir, pin: { ...t.pin, commit: repo.commit } };
}

/**
 * A fake gh for tests, backed by local repositories:
 * - `repo create --template` makes a bare repository holding filesFrom's files as one new commit,
 *   as GitHub does, and `repo clone` clones it;
 * - `repo create --source` makes an empty bare repository and adds it as the source's remote.
 * With rejectPushes, the bare repository's pre-receive hook refuses every push.
 * Everything that is not gh is real git.
 */
export function fakeGh(
  root: string,
  filesFrom: string,
  options: { emptyClones?: number; rejectPushes?: boolean } = {},
) {
  const calls: string[][] = [];
  let emptyClones = options.emptyClones ?? 0;
  const bare = join(root, "remote.git");
  const guard = () => {
    if (!options.rejectPushes) return;
    const hook = join(bare, "hooks", "pre-receive");
    writeFileSync(hook, "#!/bin/sh\necho 'push rejected by the test remote' >&2\nexit 1\n");
    chmodSync(hook, 0o755);
  };
  const run: Runner = async (c, a, o) => {
    if (c !== "gh") return defaultRunner(c, a, o);
    calls.push(a);
    if (a[0] === "auth") return { code: 0, stdout: "", stderr: "" };
    if (a[0] === "repo" && a[1] === "create" && a.includes("--source")) {
      const source = a[a.indexOf("--source") + 1] as string;
      git(root, "init", "-q", "--bare", bare);
      guard();
      git(source, "remote", "add", a[a.indexOf("--remote") + 1] as string, bare);
      return { code: 0, stdout: `https://github.com/octocat/${a[2]}\n`, stderr: "" };
    }
    if (a[0] === "repo" && a[1] === "create") {
      const seed = join(root, "seed");
      git(root, "clone", "-q", filesFrom, seed);
      git(seed, "checkout", "-q", "--orphan", "generated");
      git(seed, "commit", "-q", "-m", "Initial commit");
      git(root, "clone", "-q", "--bare", "--branch", "generated", seed, bare);
      git(bare, "symbolic-ref", "HEAD", "refs/heads/generated");
      guard();
      return { code: 0, stdout: `https://github.com/octocat/${a[2]}\n`, stderr: "" };
    }
    if (a[0] === "repo" && a[1] === "clone") {
      const dest = a[3] as string;
      if (emptyClones > 0) {
        emptyClones--;
        mkdirSync(dest, { recursive: true });
        git(dest, "init", "-q", "-b", "main");
        return {
          code: 0,
          stdout: "",
          stderr: "warning: You appear to have cloned an empty repository.",
        };
      }
      return defaultRunner("git", ["clone", "-q", bare, dest], { cwd: root });
    }
    return { code: 1, stdout: "", stderr: `unexpected gh ${a.join(" ")}` };
  };
  return { run, calls, bare };
}
