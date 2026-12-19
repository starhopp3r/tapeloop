/**
 * Where a write or delete lands, and what the guard makes of it (docs/security.md):
 *
 * - inside the project: allowed, unless a protected rule covers the path (the template's rules in
 *   data/templates.json, plus TapeLoop's evidence files) or it is git's own data in `.git/`;
 * - in TapeLoop's tool directory (~/.tapeloop/toolchain), a temporary directory or a device such as
 *   /dev/null: allowed;
 * - anywhere else, or somewhere the guard cannot work out: confirmation.
 */
import { existsSync, lstatSync, readlinkSync, realpathSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { globRegex } from "../project/glob.js";
import { absolutePath } from "../project/location.js";
import type { GuardAction, ProtectedRule, TemplateEntry } from "../templates.js";
import type { SecretPaths } from "./secret.js";
import type { Word } from "./shell.js";

export type Decision = "block" | "ask";

/** Something the guard stops or asks about. */
export interface Finding {
  /** The rule or action id; ask findings can be named in the allow-list. */
  id: string;
  decision: Decision;
  /** Why, in a sentence or two. */
  reason: string;
  /** What exactly: a path or a command. */
  detail: string;
}

/** TapeLoop's evidence files. Only TapeLoop's own tools write them (ADR 0003). */
export const EVIDENCE_RULE: ProtectedRule = {
  id: "evidence",
  paths: [".tapeloop/state.json", ".tapeloop/runs/**", ".tapeloop/ci/**"],
  write: "block",
  delete: "block",
  reason:
    "Only TapeLoop's tools write .tapeloop/state.json, .tapeloop/runs/ and .tapeloop/ci/: they hold the evidence that a stage passed, so the agent may not write or delete them. Run the stage's tt_ tool to record a result; to clear them yourself, use a ! command.",
};

export interface CompiledRule extends ProtectedRule {
  regexes: RegExp[];
  /** Each path's directory part before the first wildcard, for recursive deletes. */
  prefixes: string[];
}

/**
 * The rules for a project: evidence first, then the template's. `{top_module}` is filled in; a
 * rule that needs it is left out while the top module is unknown.
 */
export function compileRules(
  template: Pick<TemplateEntry, "protected"> | undefined,
  topModule?: string,
): CompiledRule[] {
  const rules = [EVIDENCE_RULE, ...(template?.protected ?? [])];
  const out: CompiledRule[] = [];
  for (const rule of rules) {
    if (rule.paths.some((p) => p.includes("{top_module}")) && !topModule) continue;
    const paths = rule.paths.map((p) => p.replaceAll("{top_module}", topModule ?? ""));
    out.push({
      ...rule,
      paths,
      regexes: paths.map((p) => globRegex(p)),
      prefixes: paths.map((p) => {
        const segs = p.split("/");
        const i = segs.findIndex((s) => /[*?[]/.test(s));
        return (i < 0 ? segs : segs.slice(0, i)).join("/");
      }),
    });
  }
  return out;
}

export interface GuardContext {
  /** The project root, or the working directory outside a project. */
  projectRoot: string;
  home: string;
  /** TapeLoop-managed directories where writing is allowed: ~/.tapeloop/toolchain. */
  managedDirs: string[];
  /** Temporary directories where writing is allowed. */
  scratchDirs: string[];
  rules: CompiledRule[];
  /**
   * A sub-agent's working copy (ADR 0009): the main project it was made from, and that project's
   * rules. A sub-agent changes nothing there.
   */
  mainProject?: { root: string; rules: CompiledRule[] };
  /** A read-only sub-agent role (ADR 0009): every write or delete in the project is blocked. */
  readOnly?: boolean;
  /**
   * A researcher (ADR 0014): it fetches only through tt_web_read, which counts its budget, labels
   * what it read as information and caches documents; curl, wget and the like are blocked.
   */
  noFetch?: boolean;
  /**
   * The Firecrawl key file's places (ADR 0014, Amendments, 2026-11-29): any command that names
   * them, or reads a tree that holds them, is blocked (secret.ts).
   */
  secret?: SecretPaths;
}

/** Why a read-only sub-agent may not change project files. */
export const READ_ONLY_REASON =
  "This sub-agent's role is read-only: it reports, and the parent session makes the changes (ADR 0009).";

function real(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

/** The usual temporary directories, resolved (on macOS /tmp is /private/tmp). */
export function defaultScratchDirs(): string[] {
  return [...new Set([tmpdir(), "/tmp", "/var/tmp"].map(real))];
}

/** Resolves symbolic links along the longest part of the path that exists (including dangling links). */
export function resolveReal(path: string, depth = 0): string {
  let dir = path;
  const rest: string[] = [];
  while (!existsSync(dir) && dirname(dir) !== dir) {
    if (depth < 40) {
      try {
        if (lstatSync(dir).isSymbolicLink()) {
          const target = resolve(dirname(dir), readlinkSync(dir));
          return resolveReal(join(target, ...rest), depth + 1);
        }
      } catch {
        // Not a link on disk.
      }
    }
    rest.unshift(basename(dir));
    dir = dirname(dir);
  }
  return join(real(dir), ...rest);
}

/**
 * The path the kernel opens for a path a shell command names: each component in turn, a link
 * followed where it stands, so `link/..` is the parent of the link's target, not the directory that
 * holds the link. With `keepLast`, the last name is left unresolved (what `rm` removes). Pi's own
 * edit and write tools resolve `..` as text, so their paths do not come here.
 */
export function physicalPath(raw: string, keepLast = false): string {
  const winDrive = /^[A-Za-z]:[\\/]?/.exec(raw);
  const unc = !winDrive ? /^(?:\\\\|\/\/)[^\\/]+[\\/][^\\/]+[\\/]?/.exec(raw) : null;
  let cur: string;
  let restRaw: string;
  if (winDrive) {
    cur = `${raw.slice(0, 2)}${sep}`;
    restRaw = raw.slice(winDrive[0].length);
  } else if (unc) {
    cur = unc[0].replace(/[\\/]+$/, "") + sep;
    restRaw = raw.slice(unc[0].length);
  } else {
    cur = sep;
    restRaw = raw;
  }
  const parts = restRaw
    .split(sep === "\\" || winDrive || unc ? /[\\/]+/ : "/")
    .filter((p) => p !== "" && p !== ".");
  parts.forEach((p, i) => {
    if (p === "..") cur = dirname(cur);
    else if (keepLast && i === parts.length - 1) cur = join(cur, p);
    else cur = resolveReal(join(cur, p));
  });
  return cur;
}

const CASE_INSENSITIVE_FS = process.platform === "darwin" || process.platform === "win32";

function within(path: string, dir: string): boolean {
  const a = CASE_INSENSITIVE_FS ? path.toLowerCase() : path;
  const b = CASE_INSENSITIVE_FS ? dir.toLowerCase() : dir;
  return a === b || a.startsWith(b.endsWith(sep) ? b : b + sep);
}

export type Place =
  | { kind: "device" | "scratch" | "managed" }
  | { kind: "project"; rel: string }
  | { kind: "main"; rel: string }
  | { kind: "outside"; path: string; why?: string }
  | { kind: "unknown"; text: string };

const DEVICES = /^\/dev\/(null|zero|stdout|stderr|stdin|tty|fd\/\d+|random|urandom)$/;

/** A symbolic link's own path, its directory resolved; undefined when `abs` is not a link. */
function linkItself(abs: string): string | undefined {
  try {
    if (!lstatSync(abs).isSymbolicLink()) return undefined;
  } catch {
    return undefined;
  }
  return join(resolveReal(dirname(abs)), basename(abs));
}

/** Where an absolute path is, after resolving symbolic links. */
export function placeOf(
  ctx: GuardContext,
  path: string,
  op: "write" | "delete",
  location = false,
  physical = false,
): Place {
  if (DEVICES.test(path)) return { kind: "device" };
  // A shell command's path: links followed before each `..` (physicalPath); the last name is
  // resolved below, as for any path.
  const given = physical ? physicalPath(path, true) : absolutePath(path);
  // Deleting a symbolic link removes the link where it is, not what it points to: a link outside
  // the project is judged there even when it points into the project. What it points to is still
  // judged below, so this only ever asks more (audit review, 2026-12-03).
  if (op === "delete") {
    const own = linkItself(given);
    if (own !== undefined) {
      const p = placeOfResolved(ctx, own, op, location);
      if (p.kind === "outside" || p.kind === "unknown" || p.kind === "main") return p;
    }
  }
  return placeOfResolved(ctx, resolveReal(given), op, location);
}

function placeOfResolved(
  ctx: GuardContext,
  abs: string,
  op: "write" | "delete",
  location: boolean,
): Place {
  const root = real(ctx.projectRoot);
  // Deleting the project, or a directory that holds it or TapeLoop's tools, is never "inside".
  if (op === "delete" && !location) {
    for (const d of [root, ...ctx.managedDirs.map(real)]) {
      if (within(d, abs)) {
        return {
          kind: "outside",
          path: abs,
          why: abs === root ? "the project directory itself" : `a directory that contains ${d}`,
        };
      }
    }
  }
  if (within(abs, root)) {
    const rel = relative(root, abs).split(sep).join("/");
    return { kind: "project", rel };
  }
  // A sub-agent's working copy sits inside the main project, and links such as tt/ point there:
  // symbolic links are resolved above, so a path through the link lands here.
  if (ctx.mainProject) {
    const main = real(ctx.mainProject.root);
    if (within(abs, main)) return { kind: "main", rel: relative(main, abs).split(sep).join("/") };
  }
  if (ctx.managedDirs.map(real).some((d) => within(abs, d))) return { kind: "managed" };
  if (ctx.scratchDirs.map(real).some((d) => within(abs, d))) return { kind: "scratch" };
  return { kind: "outside", path: abs };
}

/**
 * Resolves a shell word to a path. A word with an unknown expansion is unknown; a glob becomes
 * its directory part (the directory it can reach into).
 */
export function wordPlace(
  ctx: GuardContext,
  word: Word,
  cwd: string | undefined,
  op: "write" | "delete",
  location = false,
): { place: Place; glob?: { dir: string; rest: string[] } } {
  if (word.dynamic) return { place: { kind: "unknown", text: word.text } };
  let text = word.text;
  let glob: { dir: string; rest: string[] } | undefined;
  if (word.glob) {
    const segs = text.split(sep === "\\" ? /[\\/]/ : "/");
    const i = segs.findIndex((s) => /[*?[]/.test(s));
    const prefix = segs.slice(0, i);
    const hasWinDrive = /^[A-Za-z]:$/.test(prefix[0] ?? "");
    const dir =
      prefix.length === 0
        ? "."
        : prefix.length === 1 && prefix[0] === ""
          ? sep
          : hasWinDrive && prefix.length === 1
            ? `${prefix[0]}${sep}`
            : prefix.join(sep);
    glob = {
      dir: dir || (text.startsWith("/") || text.startsWith("\\") ? sep : "."),
      rest: segs.slice(i),
    };
    text = glob.dir;
  }
  if (!isAbsolute(text)) {
    if (cwd === undefined) return { place: { kind: "unknown", text: word.text } };
    // Joined as text, without resolving `..`: the kernel follows links first (physicalPath).
    text = cwd.endsWith("/") || cwd.endsWith("\\") ? `${cwd}${text}` : `${cwd}${sep}${text}`;
  }
  // A glob with `..` after a wildcard can traverse out of the project or back into protected paths.
  if (glob?.rest.includes("..")) {
    return { place: { kind: "unknown", text: word.text }, glob };
  }
  // A glob's directory is where files go, not what goes: it is judged as a place.
  return {
    place: placeOf(ctx, text, op, location || Boolean(glob), true),
    ...(glob ? { glob } : {}),
  };
}

function matches(rule: CompiledRule, rel: string): boolean {
  return rule.regexes.some((re) => re.test(rel));
}

/** The rules a recursive delete of a project directory reaches: those with a path under it. */
function reached(rule: CompiledRule, dirRel: string): boolean {
  return rule.prefixes.some((prefix, i) => {
    const path = rule.paths[i] as string;
    return (
      dirRel === "" || path.startsWith("**") || prefix === dirRel || prefix.startsWith(`${dirRel}/`)
    );
  });
}

function shellSegment(pattern: string): RegExp {
  let out = "";
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i] as string;
    if (ch === "*") out += "[^/]*";
    else if (ch === "?") out += "[^/]";
    else if (ch === "[") {
      // POSIX bracket expression: `[!...]` / `[^...]`, with `]` allowed as the first class char.
      let j = i + 1;
      if (pattern[j] === "!" || pattern[j] === "^") j++;
      if (pattern[j] === "]") j++;
      const end = pattern.indexOf("]", j);
      if (end < 0) out += "\\[";
      else {
        const body = pattern.slice(i + 1, end).replace(/^!/, "^");
        out += `[${body.replace(/\\/g, "\\\\")}]`;
        i = end;
      }
    } else out += ch.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  // As in the shell, `*` and `?` do not match a leading dot, while a literal dot or bracket
  // expression (under dotglob or explicit `[.]`) may match one.
  const dotPrefix = pattern.startsWith(".") || pattern.startsWith("[") ? "" : "(?!\\.)";
  try {
    return new RegExp(`^${dotPrefix}${out}$`);
  } catch {
    return /^[^/]+$/;
  }
}

/**
 * The rules a shell glob such as `.tapeloop/*` or `*.o` reaches, under the project directory
 * `dirRel`: those with a path whose segments the glob's segments match. Without `recursive`, only
 * paths the glob names exactly; with it, everything below them as well.
 */
function globbed(rule: CompiledRule, dirRel: string, rest: string[], recursive: boolean): boolean {
  const res = rest.map(shellSegment);
  return rule.prefixes.some((prefix, i) => {
    const path = rule.paths[i] as string;
    if (path.startsWith("**")) return true;
    if (dirRel !== "" && !(prefix === dirRel || prefix.startsWith(`${dirRel}/`))) return false;
    const static_ = prefix === path ? path : prefix;
    const segs = (dirRel === "" ? static_ : static_.slice(dirRel.length + 1))
      .split("/")
      .filter(Boolean);
    const n = Math.min(segs.length, res.length);
    for (let k = 0; k < n; k++) if (!(res[k] as RegExp).test(segs[k] as string)) return false;
    if (segs.length < res.length) return true;
    return segs.length === res.length || recursive;
  });
}

/** What the rules say about a change to a project path. */
export function ruleFindings(
  ctx: GuardContext,
  rel: string,
  op: "write" | "delete",
  options: { recursive?: boolean; glob?: string[]; shell?: boolean } = {},
): Finding[] {
  if (
    rel === ".git" ||
    rel.startsWith(".git/") ||
    (rel === "" &&
      ((options.glob?.length && shellSegment(options.glob[0] as string).test(".git")) ||
        (op === "delete" && options.recursive && !options.glob)))
  ) {
    return [
      {
        id: "git-history",
        decision: "ask",
        reason: "This changes git's own data in .git/, which can rewrite or lose history.",
        detail: rel || (options.glob ? options.glob.join("/") : ".git"),
      },
    ];
  }
  const out: Finding[] = [];
  for (const rule of ctx.rules) {
    const below = options.glob
      ? globbed(rule, rel, options.glob, Boolean(options.recursive))
      : op === "delete" && options.recursive && reached(rule, rel);
    const hit = matches(rule, rel) || below;
    if (!hit) continue;
    // A shell write's new content is unknown, so a rule that judges content uses its `shell` action.
    const action: GuardAction =
      op === "delete"
        ? rule.delete
        : options.shell && (rule.keys || rule.check)
          ? (rule.shell ?? rule.write)
          : rule.write;
    if (action === "allow") continue;
    out.push({ id: rule.id, decision: action, reason: rule.reason, detail: rel || "." });
  }
  return out;
}

/**
 * Findings for a write or delete of a shell word. With `location`, the word is a directory some
 * files under it are changed in (find with a name filter): it is judged as a place, and only rules
 * that cover the directory itself apply.
 */
export function targetFindings(
  ctx: GuardContext,
  word: Word,
  cwd: string | undefined,
  op: "write" | "delete",
  recursive = false,
  location = false,
): Finding[] {
  const { place, glob } = wordPlace(ctx, word, cwd, op, location);
  const verb = op === "delete" ? "deletes or moves away" : "writes";
  switch (place.kind) {
    case "device":
    case "scratch":
    case "managed":
      return [];
    case "main":
      return mainProjectFindings(ctx, place.rel, op, word.text);
    case "project":
      if (ctx.readOnly) {
        return [
          { id: "read-only", decision: "block", reason: READ_ONLY_REASON, detail: word.text },
        ];
      }
      return ruleFindings(ctx, place.rel, op, {
        recursive: !location && recursive,
        ...(glob ? { glob: glob.rest } : {}),
        shell: true,
      });
    case "outside":
      return [
        {
          id: op === "delete" ? "delete-outside" : "write-outside",
          decision: "ask",
          reason: `This ${verb} ${place.why ?? "files"} outside the project and TapeLoop's tool directory.`,
          detail: word.text,
        },
      ];
    case "unknown": {
      const out: Finding[] = [];
      if (glob?.rest.includes("..")) {
        // Also check any blocking rule (such as evidence) that the tail after the last `..` could hit.
        const tail = glob.rest.slice(glob.rest.lastIndexOf("..") + 1);
        if (tail.length > 0) {
          for (const f of ruleFindings(ctx, "", op, {
            recursive: !location && recursive,
            glob: tail,
            shell: true,
          })) {
            if (f.decision === "block") out.push(f);
          }
        }
        if (ctx.readOnly) {
          out.push({
            id: "read-only",
            decision: "block",
            reason: READ_ONLY_REASON,
            detail: word.text,
          });
        }
      }
      out.push({
        id: op === "delete" ? "delete-outside" : "write-outside",
        decision: "ask",
        reason: `This ${verb} files at ${place.text}, and TapeLoop cannot tell where that points, so it treats it as outside the project.`,
        detail: word.text,
      });
      return out;
    }
  }
}

/**
 * A sub-agent's change to the main project, outside its own working copy: always blocked, naming
 * the main project's rules that protect the path as well (tt/ is the tt-support-tools checkout).
 */
export function mainProjectFindings(
  ctx: GuardContext,
  rel: string,
  op: "write" | "delete",
  detail: string,
): Finding[] {
  const main = ctx.mainProject;
  const also = main
    ? ruleFindings({ ...ctx, rules: main.rules }, rel, op, { shell: true }).map(
        (f) => ` It is also protected there [${f.id}]: ${f.reason}`,
      )
    : [];
  return [
    {
      id: "working-copy",
      decision: "block",
      reason: `A sub-agent changes files only in its own working copy; ${rel} is in the main project, through a link or a path outside the copy (ADR 0009).${also.join("")}`,
      detail,
    },
  ];
}

/** Whether a path is an existing directory. */
export function isDir(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}
