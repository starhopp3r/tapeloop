/**
 * What CI needs from the project's git repository: which GitHub repository its remote names, the
 * commit CI ran on, whether the working tree is clean, and exactly what a push would send. Nothing
 * here pushes; /ship calls `push` only after the user confirms (CLAUDE.md: never push without an
 * explicit confirmation, every time).
 */
import type { Runner } from "../project/run.js";
import { CiError } from "./gh.js";

/** The project's GitHub repository, as its git remote names it. */
export interface RepoTarget {
  /** "owner/repo". */
  repo: string;
  /** The git remote's name, e.g. "origin". */
  remote: string;
  /** The remote's URL as git has it. */
  url: string;
  /** The current branch, or undefined on a detached HEAD. */
  branch?: string;
  /** The branch's upstream ("origin/main"), when one is set. */
  upstream?: string;
}

const GITHUB_URL = [
  /^https:\/\/(?:[^@/]+@)?github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/,
  /^(?:ssh:\/\/)?git@github\.com[:/]([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/,
];

/** "owner/repo" from a GitHub remote URL, or undefined for any other host. */
export function githubRepoFromUrl(url: string): string | undefined {
  for (const re of GITHUB_URL) {
    const m = re.exec(url.trim());
    if (m) return `${m[1]}/${m[2]}`;
  }
  return undefined;
}

async function git(run: Runner, root: string, args: string[]) {
  return run("git", args, { cwd: root });
}

async function gitOut(run: Runner, root: string, args: string[]): Promise<string | undefined> {
  const res = await git(run, root, args);
  return res.code === 0 ? res.stdout.trim() : undefined;
}

/** Fails unless `root` is inside a git work tree. */
export async function requireGit(run: Runner, root: string): Promise<void> {
  const res = await git(run, root, ["rev-parse", "--is-inside-work-tree"]);
  if (res.code === 127) {
    throw new CiError("not-git", "git is not installed, and CI needs the project's git history.");
  }
  if (res.code !== 0 || res.stdout.trim() !== "true") {
    throw new CiError(
      "not-git",
      "This project is not a git repository, so it has no GitHub Actions yet. Create one with git init and a first commit (tapeloop doctor offers this), then add a GitHub remote.",
    );
  }
}

/**
 * The GitHub repository the project pushes to: the current branch's upstream remote, else
 * `origin`, else the only remote. Fails with "no-remote" or "not-github" when there is none.
 */
export async function resolveRepo(run: Runner, root: string): Promise<RepoTarget> {
  await requireGit(run, root);
  const branch = await gitOut(run, root, ["symbolic-ref", "--short", "-q", "HEAD"]);
  const remotes = ((await gitOut(run, root, ["remote"])) ?? "").split("\n").filter(Boolean);
  if (remotes.length === 0) {
    throw new CiError(
      "no-remote",
      "This repository has no git remote, so there are no GitHub Actions to read. Create a GitHub repository and add it, for example: git remote add origin https://github.com/<you>/<repo>.git. Then /ship pushes after you confirm.",
    );
  }
  const configured = branch
    ? await gitOut(run, root, ["config", "--get", `branch.${branch}.remote`])
    : undefined;
  const remote =
    configured && remotes.includes(configured)
      ? configured
      : remotes.includes("origin")
        ? "origin"
        : remotes.length === 1
          ? (remotes[0] as string)
          : undefined;
  if (!remote) {
    throw new CiError(
      "no-remote",
      `This repository has several remotes (${remotes.join(", ")}) and the current branch tracks none of them. Set one, for example: git branch --set-upstream-to=<remote>/<branch>`,
    );
  }
  // The URL as configured: `git remote get-url` would apply url.<base>.insteadOf rewrites.
  const url =
    (await gitOut(run, root, ["config", "--get", `remote.${remote}.url`])) ??
    (await gitOut(run, root, ["remote", "get-url", remote])) ??
    "";
  const repo = githubRepoFromUrl(url);
  if (!repo) {
    throw new CiError(
      "not-github",
      `The remote ${remote} (${url}) is not on github.com. Tiny Tapeout's checks run in GitHub Actions, so the project needs a GitHub repository.`,
    );
  }
  const upstream = branch
    ? await gitOut(run, root, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}"])
    : undefined;
  return {
    repo,
    remote,
    url,
    ...(branch ? { branch } : {}),
    ...(upstream ? { upstream } : {}),
  };
}

/** The full SHA of a revision (HEAD by default). */
export async function revParse(run: Runner, root: string, rev = "HEAD"): Promise<string> {
  const sha = await gitOut(run, root, ["rev-parse", "--verify", "--quiet", `${rev}^{commit}`]);
  if (!sha) {
    throw new CiError(
      "no-commit",
      rev === "HEAD"
        ? "This repository has no commits yet, so CI has nothing to have run on."
        : `${rev} is not a commit in this repository. Fetch it first (git fetch) if it exists on GitHub.`,
    );
  }
  return sha;
}

/** Uncommitted changes, as `git status --porcelain` lines (untracked files included). */
export async function uncommitted(run: Runner, root: string): Promise<string[]> {
  // Not trimmed: the first column of each porcelain line may be a space.
  const res = await git(run, root, ["status", "--porcelain", "--untracked-files=normal"]);
  if (res.code !== 0) throw new CiError("not-git", `git status failed: ${res.stderr.trim()}`);
  return res.stdout.split("\n").filter((l) => l.trim() !== "");
}

/** Whether some remote-tracking branch already contains the commit. */
export async function isPushed(run: Runner, root: string, sha: string): Promise<boolean> {
  const out = await gitOut(run, root, ["branch", "-r", "--contains", sha]);
  return Boolean(out);
}

/** What `git push` would send, worked out without contacting the remote. */
export interface PushPlan {
  target: RepoTarget;
  branch: string;
  /** The remote branch it lands on. */
  remoteBranch: string;
  /** True when the branch has no upstream yet; the push then sets it. */
  setUpstream: boolean;
  /** Commits that would be sent, newest first, as "abc1234 message". */
  commits: string[];
  /** `git diff --stat` of what they change. */
  stat: string;
  /** The distinct author emails of those commits: what a public repository will show. */
  authors: string[];
  /** The exact command /ship runs after confirmation. */
  argv: string[];
  head: string;
}

/**
 * Plans the push of the current branch to its remote. The remote-tracking refs are as of the last
 * fetch, which is what git push compares against too.
 */
export async function planPush(run: Runner, root: string, target: RepoTarget): Promise<PushPlan> {
  if (!target.branch) {
    throw new CiError(
      "other",
      "HEAD is detached, so there is no branch to push. Check out a branch first (git switch <branch>).",
    );
  }
  const head = await revParse(run, root);
  const remoteBranch = target.upstream
    ? target.upstream.slice(target.upstream.indexOf("/") + 1)
    : target.branch;
  const base = target.upstream ?? `${target.remote}/${remoteBranch}`;
  const baseExists = Boolean(
    await gitOut(run, root, ["rev-parse", "--verify", "--quiet", `${base}^{commit}`]),
  );
  const range = baseExists ? [`${base}..HEAD`] : ["HEAD", "--not", `--remotes=${target.remote}`];
  const log = (await gitOut(run, root, ["log", "--format=%h %s", ...range])) ?? "";
  const commits = log.split("\n").filter(Boolean);
  const authors = [
    ...new Set(
      ((await gitOut(run, root, ["log", "--format=%ae", ...range])) ?? "")
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean),
    ),
  ];
  let stat = "";
  if (commits.length > 0) {
    const oldest = (await gitOut(run, root, ["rev-list", "--reverse", ...range]))?.split("\n")[0];
    const from = baseExists ? base : oldest ? `${oldest}^` : undefined;
    const hasParent = from
      ? Boolean(await gitOut(run, root, ["rev-parse", "--verify", "--quiet", from]))
      : false;
    stat =
      (from && hasParent
        ? await gitOut(run, root, ["diff", "--stat", from, "HEAD"])
        : await gitOut(run, root, ["show", "--stat", "--format=", "HEAD"])) ?? "";
  }
  const setUpstream = !target.upstream;
  return {
    target,
    branch: target.branch,
    remoteBranch,
    setUpstream,
    commits,
    stat,
    authors,
    argv: [
      "push",
      ...(setUpstream ? ["--set-upstream"] : []),
      target.remote,
      `${target.branch}:${remoteBranch}`,
    ],
    head,
  };
}

/** Runs the planned push. Only /ship calls this, after the user confirmed this exact plan. */
/**
 * Git's own words when it has no credentials for an https remote and may not prompt (TapeLoop runs
 * git without a terminal): seen in the 2026-11-25 end-to-end test as "could not read Username for
 * 'https://github.com': terminal prompts disabled".
 */
const NO_CREDENTIALS = /could not read (Username|Password) for|terminal prompts disabled/i;

/**
 * The plain explanation for a push that failed for want of a login, or undefined (O4 of the
 * end-to-end test). gh's own login does not reach git unless the user links them.
 */
export function noGitLoginHint(gitOutput: string, host = "github.com"): string | undefined {
  if (!NO_CREDENTIALS.test(gitOutput)) return undefined;
  return `git has no login for ${host} on this machine, so it could not push (TapeLoop's CI tools use gh's login, which git does not share). One way, your choice to run: gh auth setup-git, which lets git use gh's login.`;
}

export async function push(run: Runner, root: string, plan: PushPlan): Promise<void> {
  const res = await run("git", plan.argv, { cwd: root, timeoutMs: 300_000 });
  if (res.code !== 0) {
    const out = (res.stderr || res.stdout).trim();
    const why = out.split("\n").slice(-3).join(" ");
    const hint = noGitLoginHint(out);
    throw new CiError(
      /denied|403|permission/i.test(why) ? "no-permission" : "other",
      hint ?? `git ${plan.argv.join(" ")} failed: ${why}`,
    );
  }
}
