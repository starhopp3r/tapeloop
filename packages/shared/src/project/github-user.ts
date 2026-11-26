/**
 * The user's GitHub username, for the suggested top module name (tt_um_<username>_<title>):
 * https://tinytapeout.com/hdl/important/ and every template's info.yaml ask for a name made
 * unique "by including your github username" (docs/templates.md, "Top module naming").
 *
 * Sources, in order; the first that answers wins:
 *   1. gh: the account it is logged in to. `gh config get user -h github.com` reads gh's own
 *      hosts file without the network; only when that is empty (a token from GH_TOKEN, say) is
 *      `gh api user` asked, at most once per process and with a short timeout.
 *   2. git: `github.user` in git's configuration.
 *   3. The owner of the current repository's GitHub remote (origin first).
 *   4. The username in a GitHub noreply address in git's `user.email` (`<id>+<username>@` or,
 *      the older form, `<username>@` GitHub's noreply domain).
 *
 * Every command has a timeout, and callers never wait on the lookup to show anything: the form
 * fills the name in when the answer comes (ADR 0002, Amendments, 2026-11-26).
 */
import { defaultRunner, type Runner } from "./run.js";

export type GithubUserSource = "gh" | "git-config" | "remote" | "noreply";

export interface GithubUser {
  login: string;
  source: GithubUserSource;
}

/** Where a username came from, in a few words, for the field's hint. */
export const SOURCE_TEXT: Record<GithubUserSource, string> = {
  gh: "gh login",
  "git-config": "git config",
  remote: "git remote",
  noreply: "noreply email",
};

/** A local command: git or a read of gh's own configuration. */
export const LOCAL_TIMEOUT_MS = 1500;
/** The one network request, `gh api user`. */
export const NETWORK_TIMEOUT_MS = 2500;

/** GitHub usernames: letters, digits and single hyphens, at most 39 characters. */
const LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/;

export function isGithubLogin(text: string): boolean {
  return LOGIN.test(text);
}

/** The owner in a GitHub remote URL (https, ssh or scp-like), or undefined for other hosts. */
export function remoteOwner(url: string): string | undefined {
  const m = url
    .trim()
    .match(/^(?:(?:https?|ssh|git):\/\/(?:[^@/]+@)?|[^@/]+@)?github\.com[:/]([^/]+)\/[^/]+?$/i);
  const owner = m?.[1];
  return owner && isGithubLogin(owner) ? owner : undefined;
}

/** The username in a GitHub noreply address, or undefined. */
export function noreplyLogin(email: string): string | undefined {
  const m = email.trim().match(/^(?:\d+\+)?([^@+]+)@users\.noreply\.github\.com$/i);
  const login = m?.[1];
  return login && isGithubLogin(login) ? login : undefined;
}

export interface LookupDeps {
  /** The directory whose repository's remote is read. */
  cwd: string;
  run?: Runner;
  /**
   * gh's logged-in account through the network (`gh api user`). Defaults to one request per
   * process, shared by every lookup (sessionGhApiLogin).
   */
  ghApiLogin?: () => Promise<string | undefined>;
}

async function output(
  run: Runner,
  command: string,
  args: string[],
  cwd: string,
  timeoutMs: number,
): Promise<string | undefined> {
  try {
    const r = await run(command, args, { cwd, timeoutMs });
    const text = r.stdout.trim();
    return r.code === 0 && text !== "" ? text : undefined;
  } catch {
    return undefined;
  }
}

/** Looks the username up from the sources in order. Never throws; undefined when none answers. */
export async function findGithubUser(deps: LookupDeps): Promise<GithubUser | undefined> {
  const run = deps.run ?? defaultRunner;
  const { cwd } = deps;
  const local = (command: string, args: string[]) =>
    output(run, command, args, cwd, LOCAL_TIMEOUT_MS);

  const ghUser = await local("gh", ["config", "get", "user", "-h", "github.com"]);
  if (ghUser && isGithubLogin(ghUser)) return { login: ghUser, source: "gh" };
  const apiLogin = await (deps.ghApiLogin ?? (() => sessionGhApiLogin(run, cwd)))().catch(
    () => undefined,
  );
  if (apiLogin && isGithubLogin(apiLogin)) return { login: apiLogin, source: "gh" };

  const configured = await local("git", ["config", "--get", "github.user"]);
  if (configured && isGithubLogin(configured)) return { login: configured, source: "git-config" };

  const remotes = await local("git", ["config", "--get-regexp", "^remote\\..*\\.url$"]);
  if (remotes) {
    const urls = remotes.split("\n").map((line) => {
      const [key = "", url = ""] = line.split(/\s+/, 2);
      return { origin: key === "remote.origin.url", url };
    });
    urls.sort((a, b) => Number(b.origin) - Number(a.origin));
    for (const { url } of urls) {
      const owner = remoteOwner(url);
      if (owner) return { login: owner, source: "remote" };
    }
  }

  const email = await local("git", ["config", "--get", "user.email"]);
  const fromEmail = email ? noreplyLogin(email) : undefined;
  if (fromEmail) return { login: fromEmail, source: "noreply" };
  return undefined;
}

// One answer per process. A Symbol.for key, because the CLI and the pack load this module as
// separate instances.
const MEMO = Symbol.for("tapeloop.githubUser");
interface Memo {
  api?: Promise<string | undefined>;
  lookups: Map<string, Promise<GithubUser | undefined>>;
}
function memo(): Memo {
  const g = globalThis as { [MEMO]?: Memo };
  g[MEMO] ??= { lookups: new Map() };
  return g[MEMO];
}

/** `gh api user`, asked at most once per process. */
export function sessionGhApiLogin(
  run: Runner = defaultRunner,
  cwd: string = process.cwd(),
): Promise<string | undefined> {
  const m = memo();
  m.api ??= output(run, "gh", ["api", "user", "--jq", ".login"], cwd, NETWORK_TIMEOUT_MS);
  return m.api;
}

/** The lookup for `cwd`, started once per process and shared. */
export function sessionGithubUser(cwd: string): Promise<GithubUser | undefined> {
  const m = memo();
  let p = m.lookups.get(cwd);
  if (!p) {
    p = findGithubUser({ cwd });
    m.lookups.set(cwd, p);
  }
  return p;
}

/** For tests: forgets every answer. */
export function resetGithubUserMemo(): void {
  delete (globalThis as { [MEMO]?: Memo })[MEMO];
}

/**
 * The answer if it comes within `ms`, else undefined: for runs that print and exit, which can
 * afford a short wait but never a hang.
 */
export async function githubUserWithin(
  lookup: Promise<GithubUser | undefined>,
  ms: number,
): Promise<GithubUser | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), ms);
    timer.unref?.();
  });
  try {
    return await Promise.race([lookup.catch(() => undefined), late]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** The top module field's one-line hint: where the suggestion came from, or how to make it unique. */
export function topModuleHint(user?: GithubUser): string {
  return user
    ? `Built from your GitHub username (${SOURCE_TEXT[user.source]}) and the project title.`
    : "Starts with tt_um_; adding your GitHub username keeps the name unique.";
}
