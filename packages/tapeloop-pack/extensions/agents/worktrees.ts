// Working copies for sub-agents that edit (ADR 0009): a git worktree per task under
// .tapeloop/worktrees/<run>-<n>, on branch tapeloop/<run>/<n>, with the project's tt/ linked in.
// TapeLoop runs git here itself, not through the agent's shell, and removes only what it made.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, symlinkSync } from "node:fs";
import { join, relative } from "node:path";
import { ensureIgnoredDir } from "@tapeloop/shared";

export const WORKTREES_DIR = "worktrees";
export const BRANCH_PREFIX = "tapeloop/";

export type Git = (cwd: string, args: string[]) => string;

export const runGit: Git = (cwd, args) =>
  execFileSync("git", ["-C", cwd, ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 60_000,
  }).trim();

/** A run id from the time: 20261124-120000-123. Sorts in time order and is safe in a branch name. */
export function runId(now: Date = new Date()): string {
  const iso = now.toISOString();
  return `${iso.slice(0, 10).replaceAll("-", "")}-${iso.slice(11, 19).replaceAll(":", "")}-${iso.slice(20, 23)}`;
}

export interface WorkingCopy {
  /** Absolute path. */
  dir: string;
  /** Project-relative path, for messages. */
  rel: string;
  branch: string;
  /** The commit it was made from. */
  base: string;
}

/** Makes the working copy for task `n` of run `run`, from `base` (a commit, branch or HEAD). */
export function createWorkingCopy(
  root: string,
  run: string,
  n: number,
  base: string,
  git: Git = runGit,
): WorkingCopy {
  const parent = ensureIgnoredDir(root, WORKTREES_DIR);
  const dir = join(parent, `${run}-${n}`);
  const branch = `${BRANCH_PREFIX}${run}/${n}`;
  const sha = git(root, ["rev-parse", "--verify", `${base}^{commit}`]);
  git(root, ["worktree", "add", "-q", "-b", branch, dir, sha]);
  // tt/ is untracked, so the worktree has none; tt_lint runs LibreLane through it. The guard
  // resolves the link, so tt/ stays the protected checkout.
  if (existsSync(join(root, "tt")) && !existsSync(join(dir, "tt"))) {
    symlinkSync(
      join(root, "tt"),
      join(dir, "tt"),
      process.platform === "win32" ? "junction" : "dir",
    );
  }
  return { dir, rel: relative(root, dir), branch, base: sha };
}

/** What a working copy holds now: its head, commits since its base, and uncommitted files. */
export function workingCopyState(
  wc: WorkingCopy,
  git: Git = runGit,
): { head: string; commits: number; uncommitted: string[] } {
  const head = git(wc.dir, ["rev-parse", "HEAD"]);
  const commits = Number(git(wc.dir, ["rev-list", "--count", `${wc.base}..HEAD`])) || 0;
  const uncommitted = git(wc.dir, ["status", "--porcelain", "--untracked-files=all"])
    .split(/\r?\n/)
    .filter(Boolean)
    // The linked tt/ shows as untracked; it is the project's, not the task's.
    .filter((l) => !/^\?\? tt$/.test(l.trim()));
  return { head, commits, uncommitted };
}

export interface Removed {
  rel: string;
  branch: string;
  /** The branch's last commit, so it can be recovered with `git branch <name> <sha>`. */
  head?: string;
}

/**
 * Removes TapeLoop's working copies and their branches: those of `run`, or all with "all". A copy
 * with uncommitted changes is kept unless `discard` is set; it is listed as kept.
 */
export function removeWorkingCopies(
  root: string,
  run: string,
  options: { discard?: boolean } = {},
  git: Git = runGit,
): { removed: Removed[]; kept: { rel: string; why: string }[] } {
  const parent = join(root, ".tapeloop", WORKTREES_DIR);
  const removed: Removed[] = [];
  const kept: { rel: string; why: string }[] = [];
  if (!existsSync(parent)) return { removed, kept };
  // Every worktree git knows, with its branch.
  const listed = git(root, ["worktree", "list", "--porcelain"]).split(/\r?\n\r?\n/);
  const branches = new Map<string, string>();
  for (const block of listed) {
    const path = /^worktree ([^\r\n]*)$/m.exec(block)?.[1]?.trim();
    const branch = /^branch refs\/heads\/([^\r\n]*)$/m.exec(block)?.[1]?.trim();
    if (path && branch) branches.set(path, branch);
  }
  for (const name of readdirSync(parent).sort()) {
    if (name.startsWith(".")) continue;
    if (run !== "all" && !(name.startsWith(`${run}-`) && /^\d+$/.test(name.slice(run.length + 1))))
      continue;
    const dir = join(parent, name);
    const rel = relative(root, dir);
    const normSuffix = `/.tapeloop/${WORKTREES_DIR}/${name}`;
    const branch =
      [...branches].find(([p]) => p === dir || p.replace(/\\/g, "/").endsWith(normSuffix))?.[1] ??
      "";
    if (!branch.startsWith(BRANCH_PREFIX)) {
      kept.push({ rel, why: "not a working copy TapeLoop made (no tapeloop/ branch)" });
      continue;
    }
    const dirty = git(dir, ["status", "--porcelain"])
      .split(/\r?\n/)
      .filter((l) => l && !/^\?\? tt$/.test(l.trim()));
    if (dirty.length > 0 && !options.discard) {
      kept.push({ rel, why: `${dirty.length} uncommitted change(s); pass discard to remove it` });
      continue;
    }
    const head = git(dir, ["rev-parse", "HEAD"]);
    git(root, ["worktree", "remove", "--force", dir]);
    git(root, ["branch", "-D", branch]);
    removed.push({ rel, branch, head });
  }
  git(root, ["worktree", "prune"]);
  return { removed, kept };
}
