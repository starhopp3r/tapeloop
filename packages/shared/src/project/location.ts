/**
 * Where a project goes, from what the user typed (ADR 0002, Amendments, 2026-11-26). The one place
 * a user-given location is turned into a path: `tapeloop new [dir]`, `/new-project [dir]` and the
 * wizard's "Project directory" question all go through resolveLocation and checkLocation.
 *
 * A shell expands `~` before a program sees it; inside the TUI, or with `tapeloop new "~/chip"`,
 * nothing does. So a leading `~` or `~/` means the home directory here too, a relative path is
 * taken from the session's directory (where TapeLoop started, or the project it opened since), and the
 * result is one normalised absolute path.
 * Nothing else is expanded: other shell syntax is refused, never turned into a directory name.
 */
import { accessSync, constants, existsSync, readdirSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, normalize, parse, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

export interface LocationContext {
  /**
   * The session's directory: where TapeLoop started, or the project /new-project opened since.
   * Relative paths are taken from it, never from the process's directory.
   */
  cwd: string;
  /** The user's home directory. Default: os.homedir(). */
  home?: string;
}

export type Resolved =
  | { ok: true; typed: string; path: string }
  | { ok: false; typed: string; problem: string };

// biome-ignore lint/suspicious/noControlCharactersInRegex: finding control characters is the point.
const CONTROL = /[\u0000-\u001f\u007f]/;

/** A control character as people can read it: \u0007. */
function shownControl(s: string): string {
  const c = CONTROL.exec(s)?.[0] ?? "";
  return `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`;
}

/** The typed text with shell syntax a shell would have expanded, or undefined. */
function shellSyntax(typed: string): string | undefined {
  if (typed.includes("`")) return "a backtick (`)";
  if (/\$\{/.test(typed)) return "${…}";
  if (/\$\(/.test(typed)) return "$(…)";
  if (/\$[A-Za-z_]/.test(typed)) return `$${/\$([A-Za-z_][A-Za-z0-9_]*)/.exec(typed)?.[1]}`;
  if (typed.includes("$")) return "a dollar sign ($)";
  return undefined;
}

/**
 * The absolute path a typed location means: `~` and `~/…` under the home directory, a relative
 * path from the starting directory, normalised (no `..`, no doubled or trailing slashes). Refuses,
 * saying what to type instead, anything a shell would have expanded differently.
 */
/**
 * `path`, which must already be absolute, normalised and without a trailing separator. It is never
 * resolved against the process's directory, which after /new-project opens a project is not the
 * session's (scripts/test/no-process-cwd.test.ts): a relative path is a mistake, and throws.
 */
export function absolutePath(path: string): string {
  if (!isAbsolute(path)) throw new Error(`Expected an absolute path, got "${path}".`);
  const n = normalize(path);
  const root = parse(n).root;
  return n.length > root.length && (n.endsWith(sep) || n.endsWith("/")) ? n.slice(0, -1) : n;
}

/**
 * True when a path contains a `~` that is not an uppercase Windows 8.3 short parent directory
 * (such as `C:\Users\RUNNER~1\...`).
 */
function hasStrayTilde(s: string, fullPath: string): boolean {
  const isWinAbs = /^[A-Za-z]:[\\/]/.test(fullPath);
  const segs = s.split(/[\\/]/);
  return segs.some(
    (seg, idx) =>
      seg.includes("~") &&
      !(isWinAbs && idx < segs.length - 1 && /^[A-Z0-9_-]{1,6}~\d+$/.test(seg)),
  );
}

export function resolveLocation(typed: string, ctx: LocationContext): Resolved {
  const home = absolutePath(ctx.home ?? homedir());
  const no = (problem: string): Resolved => ({ ok: false, typed, problem });
  if (typed.trim() === "")
    return no("The project directory is empty. Type a path, such as ~/chip.");
  if (CONTROL.test(typed))
    return no(
      `"${typed.replace(CONTROL, "?")}" contains a control character (${shownControl(typed)}). Type the path again without it.`,
    );
  const syntax = shellSyntax(typed);
  if (syntax) {
    const example = typed
      .replace(/^\$\{HOME\}|^\$HOME(?![A-Za-z0-9_])/, home)
      .replace(/^`[^`]*`/, "");
    const instead =
      example !== typed && shellSyntax(example) === undefined
        ? ` Type ${example} instead.`
        : " Type the full path instead, for example ~/chip.";
    return no(
      `"${typed}" contains ${syntax}, which only a shell expands, and TapeLoop does not. It never creates a directory with that name.${instead}`,
    );
  }
  // Only a leading ~, ~/ or ~\ means the home directory; the rest is taken as typed.
  let path = typed;
  let rest = typed;
  if (typed === "~" || typed.startsWith("~/") || typed.startsWith("~\\")) {
    path = typed === "~" ? home : join(home, typed.slice(2));
    rest = typed.slice(1);
  } else if (typed.startsWith("~")) {
    return no(
      `"${typed}" starts with ~ followed by a name. TapeLoop expands only ~ and ~/ (your home directory), not another user's. Type the full path instead.`,
    );
  }
  if (hasStrayTilde(rest, path))
    return no(
      `"${typed}" has a ~ after the start. Only a leading ~ or ~/ means your home directory, so TapeLoop never creates a directory with a ~ in its name. Type ~/… or the full path instead.`,
    );
  return { ok: true, typed, path: isAbsolute(path) ? absolutePath(path) : resolve(ctx.cwd, path) };
}

/**
 * A file the person named by typing its path or dropping it onto the terminal (/chip-art's
 * picture, ADR 0013). Terminals paste a dropped file's path quoted ('…' or "…"), with spaces and
 * other characters escaped by backslashes, or as a file:// URL; each is turned back into the path.
 * Then the same rules as a project directory: a leading ~ or ~/ is the home directory, a relative
 * path is taken from the session's directory, and shell expansions are refused.
 */
export function resolveDroppedFile(typed: string, ctx: LocationContext): Resolved {
  const home = absolutePath(ctx.home ?? homedir());
  const no = (problem: string): Resolved => ({ ok: false, typed, problem });
  let s = typed.trim();
  if (s === "") return no("Type the picture's path, or drop the file onto the terminal.");
  if (CONTROL.test(s))
    return no(
      `The path contains a control character (${shownControl(s)}). Type it again without it.`,
    );
  let quoted = false;
  if (s.length >= 2 && s.startsWith("'") && s.endsWith("'")) {
    s = s.slice(1, -1).replace(/'\\''/g, "'");
    quoted = true;
  } else if (s.length >= 2 && s.startsWith('"') && s.endsWith('"')) {
    s = s.slice(1, -1).replace(/\\(["\\$`])/g, "$1");
    quoted = true;
  } else if (/^file:\/\//i.test(s)) {
    try {
      s = fileURLToPath(s);
    } catch {
      return no(`"${typed}" is not a file URL TapeLoop can read.`);
    }
    quoted = true;
  }
  const looksWindowsPath = /^[A-Za-z]:\\/.test(s) || s.startsWith("\\\\");
  if (!quoted) {
    const syntax = shellSyntax(looksWindowsPath ? s : s.replace(/\\./g, ""));
    if (syntax)
      return no(
        `The path contains ${syntax}, which only a shell expands. Type the full path instead.`,
      );
    if (!looksWindowsPath && process.platform !== "win32") s = s.replace(/\\(.)/g, "$1");
  }
  let path = s;
  if (s === "~" || s.startsWith("~/") || s.startsWith("~\\"))
    path = s === "~" ? home : join(home, s.slice(2));
  else if (s.startsWith("~"))
    return no(
      "TapeLoop expands only ~ and ~/ (your home directory), not another user's. Type the full path instead.",
    );
  return { ok: true, typed, path: isAbsolute(path) ? absolutePath(path) : resolve(ctx.cwd, path) };
}

/** What creating a project at a path would do, and what stands in its way. */
export interface LocationCheck {
  path: string;
  /** Reasons to refuse. Empty when the project can be created there. */
  problems: string[];
  /** Directories that do not exist yet and would be created first, outermost first. */
  parents: string[];
  /** The git repository the project would be created inside, by its top directory. */
  repo?: string;
}

function real(p: string): string {
  try {
    return realpathSync(p);
  } catch {
    return p;
  }
}

function within(p: string, dir: string): boolean {
  return p === dir || p.startsWith(dir.endsWith(sep) ? dir : dir + sep);
}

/** The top directory of the git repository holding `dir`, if any. */
export function enclosingRepo(dir: string): string | undefined {
  for (let d = dir; ; d = dirname(d)) {
    if (existsSync(join(d, ".git"))) return d;
    if (dirname(d) === d) return undefined;
  }
}

/**
 * Checks a resolved path before anything is created: refusals in `problems`, and what to ask about
 * first (directories that would be created, an enclosing git repository).
 */
export function checkLocation(
  path: string,
  ctx: Pick<LocationContext, "home"> = {},
): LocationCheck {
  const home = absolutePath(ctx.home ?? homedir());
  const problems: string[] = [];
  const out: LocationCheck = { path, problems, parents: [] };
  // The directories that would be made: the target and any missing parent.
  const missing: string[] = [];
  let existing = path;
  while (!existsSync(existing) && dirname(existing) !== existing) {
    missing.unshift(existing);
    existing = dirname(existing);
  }
  out.parents = missing.filter((d) => d !== path);

  const candidates = [path, join(real(existing), ...missing.map((d) => basename(d)))];
  if (dirname(path) === path)
    problems.push(
      `${path} is the root of the file system. Choose a directory inside your home directory, such as ~/chip.`,
    );
  else if (candidates.some((p) => p === home || p === real(home)))
    problems.push(
      `${path} is your home directory. Choose a new directory inside it, such as ~/chip.`,
    );
  const tapeloop = join(home, ".tapeloop");
  if (candidates.some((p) => within(p, tapeloop) || within(p, real(tapeloop))))
    problems.push(
      `${path} is inside ${tapeloop}, TapeLoop's own directory (its settings, Pi's sessions and the chip tools). Choose a directory outside it, such as ~/chip.`,
    );
  for (const d of missing) {
    const name = basename(d);
    if (name !== name.trim())
      problems.push(
        `The directory name "${name}" starts or ends with a space, which is easy to miss and hard to type. Remove the space.`,
      );
    if (name === "~")
      problems.push(
        `TapeLoop never creates a directory named ~. Type ~/… for your home directory.`,
      );
  }
  if (existsSync(path)) {
    if (!statSync(path).isDirectory()) problems.push(`${path} exists and is not a directory.`);
    else if (readdirSync(path).length > 0)
      problems.push(
        `${path} already exists and is not empty. Choose a new directory, or an empty one.`,
      );
  }
  if (problems.length === 0) {
    if (!statSync(existing).isDirectory()) {
      problems.push(`${existing} is a file, so no directory can be created under it.`);
    } else {
      try {
        accessSync(existing, constants.W_OK);
      } catch {
        problems.push(`TapeLoop cannot write to ${existing}, so it cannot create ${path} there.`);
      }
    }
  }
  const repo = enclosingRepo(existing);
  if (repo) out.repo = repo;
  return out;
}

/** How a typed location and its absolute path are shown: both when they differ. */
export function shownLocation(typed: string | undefined, path: string): string {
  return typed === undefined || typed === path ? path : `${typed} → ${path}`;
}

/** The ask for directories that would be created, as one sentence. */
export function parentsQuestion(parents: readonly string[]): string {
  return `These directories do not exist yet and would be created: ${parents.join(", ")}.`;
}

/** The ask for an enclosing git repository, as one sentence. */
export function repoQuestion(path: string, repo: string): string {
  return `${path} is inside the git repository ${repo}. The project gets a git repository of its own, nested in that one, whose files the outer repository will list as untracked unless it ignores them.`;
}

/** Quotes a path for a POSIX shell when it needs it. */
export function shellPath(path: string): string {
  return /^[A-Za-z0-9_./:@%+=,-]+$/.test(path) ? path : `'${path.replace(/'/g, `'\\''`)}'`;
}
