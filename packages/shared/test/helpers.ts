import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadTemplates, type Template } from "../src/index.ts";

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
  git(dir, "init", "-q");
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
