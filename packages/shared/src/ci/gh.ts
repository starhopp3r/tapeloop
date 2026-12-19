/**
 * The GitHub CLI, as TapeLoop's CI tools use it (docs/adr/0005-ci-checks.md).
 *
 * TapeLoop reads GitHub Actions only through `gh`: REST calls with `gh api`, and `gh run view`,
 * `gh run download`, `gh run rerun` and `gh workflow run` for what the REST API makes awkward
 * (failed-step logs and artifact zips). Every failure becomes a CiError with a kind and a message a
 * user can act on: gh missing, not logged in, no permission, not found, rate limited, offline.
 */
import { shellQuote } from "../eda/process.js";
import type { Runner, RunResult } from "../project/run.js";

export type CiErrorKind =
  | "not-installed"
  | "not-logged-in"
  | "no-permission"
  | "not-found"
  | "rate-limited"
  | "network"
  | "not-git"
  | "no-remote"
  | "not-github"
  | "no-commit"
  | "other";

/** A CI problem with a message for the user and, where there is one, the fix. */
export class CiError extends Error {
  override name = "CiError";
  readonly kind: CiErrorKind;
  constructor(kind: CiErrorKind, message: string) {
    super(message);
    this.kind = kind;
  }
}

export const GH_INSTALL_URL = "https://cli.github.com/";

/** The `message` of a GitHub API error body gh printed on stdout, if any. */
function apiMessage(stdout: string): string | undefined {
  const start = stdout.indexOf("{");
  if (start === -1) return undefined;
  try {
    const body = JSON.parse(stdout.slice(start)) as { message?: unknown };
    return typeof body.message === "string" ? body.message : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Turns a failed gh command into a CiError. `what` says what TapeLoop was doing ("list the
 * workflow runs of owner/repo"), so the message can say what could not be done.
 */
export function ghFailure(res: RunResult, what: string): CiError {
  const err = res.stderr.trim();
  const msg = apiMessage(res.stdout) ?? err.replace(/^gh: /, "").replace(/\s*\(HTTP \d+\)$/, "");
  const status = /\(HTTP (\d{3})\)/.exec(err)?.[1];
  if (res.code === 127 || /command not found|ENOENT/.test(err)) {
    return new CiError(
      "not-installed",
      `The GitHub CLI (gh) is not installed, and TapeLoop reads GitHub Actions through it. Install it from ${GH_INSTALL_URL} (macOS: brew install gh), then log in with: gh auth login`,
    );
  }
  if (
    res.code === 4 ||
    status === "401" ||
    /gh auth login|not logged into any GitHub hosts|Bad credentials/i.test(err)
  ) {
    return new CiError(
      "not-logged-in",
      "gh is not logged in to GitHub, so TapeLoop cannot read the repository's Actions. Log in with: gh auth login (in this session, type: ! gh auth login)",
    );
  }
  if (/rate limit/i.test(`${err} ${msg}`) || status === "429") {
    return new CiError(
      "rate-limited",
      `GitHub's API rate limit is used up, so TapeLoop could not ${what}. Nothing is wrong with the project. Wait a few minutes and ask again; \`gh api rate_limit\` shows when the limit resets.`,
    );
  }
  if (status === "403") {
    return new CiError(
      "no-permission",
      `GitHub refused to let your account ${what} (HTTP 403: ${msg}). Check that \`gh auth status\` shows the account that owns or can administer the repository, and that its token has the repo and workflow scopes (gh auth refresh -s repo,workflow).`,
    );
  }
  if (status === "404") {
    return new CiError(
      "not-found",
      `GitHub says not found when TapeLoop tried to ${what}. Either it does not exist, or the repository is private and gh is logged in as an account without access (check gh auth status).`,
    );
  }
  if (
    /error connecting|could not resolve host|dial tcp|i\/o timeout|network is unreachable|timed out/i.test(
      err,
    )
  ) {
    return new CiError(
      "network",
      `TapeLoop could not reach GitHub to ${what}: ${err.split("\n")[0]}. Check the network connection and try again.`,
    );
  }
  return new CiError(
    "other",
    `gh failed to ${what} (exit ${res.code}): ${(err || msg || "no output").split("\n")[0]}`,
  );
}

/** One repository's GitHub Actions through gh. Tests pass a fake runner. */
export class Gh {
  readonly repo: string;
  private readonly run: Runner;
  private readonly cwd: string;

  constructor(repo: string, run: Runner, cwd: string) {
    this.repo = repo;
    this.run = run;
    this.cwd = cwd;
  }

  /** `gh api <path>` (GET), parsed as JSON. `path` may contain `{repo}`. */
  async api<T>(path: string, what: string): Promise<T> {
    const res = await this.run("gh", ["api", path.replace("{repo}", this.repo)], {
      cwd: this.cwd,
      timeoutMs: 60_000,
    });
    if (res.code !== 0) throw ghFailure(res, what);
    try {
      return JSON.parse(res.stdout) as T;
    } catch {
      throw new CiError("other", `gh returned something that is not JSON when asked to ${what}.`);
    }
  }

  /** Any other gh command, with `-R <repo>` added. Returns stdout. */
  async cmd(args: string[], what: string): Promise<string> {
    const res = await this.run("gh", [...args, "-R", this.repo], {
      cwd: this.cwd,
      timeoutMs: 120_000,
    });
    if (res.code !== 0) throw ghFailure(res, what);
    return res.stdout;
  }

  /** The exact command line `cmd` would run, for showing to the user. */
  commandLine(args: string[]): string {
    return shellQuote(["gh", ...args, "-R", this.repo]);
  }
}
