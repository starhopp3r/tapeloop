/**
 * The Firecrawl key file and the guard (ADR 0014, Amendments, 2026-11-29; docs/security.md). The key
 * lives in ~/.tapeloop/secrets/firecrawl-api-key; the agent may not read, copy, change or name it,
 * or its directory, by any tool. These checks are blocks, never asks, so no dialog or allow-list
 * can let one through.
 *
 * What is checked, for a path, a shell word or a tool's input:
 *
 * - a mention, in the text as written or after quotes, backslashes, `//` and `/./` are taken out,
 *   case-insensitively: `.tapeloop/secrets` or `firecrawl-api-key`;
 * - a path that resolves (after `~`, `$HOME`, `file://`, the working directory, `..` and symbolic
 *   links) to the key file, its directory or anything in it, compared case-insensitively (macOS's
 *   file system usually ignores case), or that is the key file itself by device and inode (a hard
 *   link);
 * - a glob that could match the directory or something in it (`~/.t*` + `/s*` + `/*`, `~/.tapeloop/**`),
 *   with braces expanded;
 * - a directory that holds the key directory (~/.tapeloop, the home directory, /) given to a
 *   command that reads, copies or mounts a whole tree: grep -r, rg, tar, zip, cp -r, rsync, scp -r,
 *   docker -v, find with -exec or a pipe to xargs, and the like; and ~/.tapeloop itself named in
 *   code given to an interpreter (python -c, node -e, …).
 *
 * What cannot be checked is listed in docs/security.md: a path built at run time from pieces, a
 * script file's contents, a directory the guard cannot follow, an encoding the output check does
 * not know. The file's own mode (0600 in a 0700 directory) protects it from other users, not from
 * the agent, which runs as you.
 */
import { statSync } from "node:fs";
import { userInfo } from "node:os";
import { basename, isAbsolute, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { absolutePath } from "../project/location.js";
import type { Word } from "./shell.js";
import { type Finding, resolveReal } from "./targets.js";

export interface SecretPaths {
  home: string;
  /** ~/.tapeloop: holds the key directory; never handed whole to a tree reader. */
  tapeloopHome: string;
  /** ~/.tapeloop/secrets. */
  dir: string;
  /** ~/.tapeloop/secrets/firecrawl-api-key. */
  file: string;
  /** ~/.tapeloop/tapeloop.json, where the key was kept before 2026-11-29: the read tool is refused. */
  settings: string;
  /**
   * Whether the key is in this process's initial environment (FIRECRAWL_API_KEY was set when
   * TapeLoop started): then commands that print other processes' environments are blocked too.
   */
  envKey?: boolean;
}

/** The key file's places under a home directory. Names as in research/settings.ts. */
export function secretPaths(home: string, envKey = false): SecretPaths {
  const tapeloopHome = join(home, ".tapeloop");
  const dir = join(tapeloopHome, "secrets");
  return {
    home,
    tapeloopHome,
    dir,
    file: join(dir, "firecrawl-api-key"),
    settings: join(tapeloopHome, "tapeloop.json"),
    ...(envKey ? { envKey } : {}),
  };
}

export const SECRET_ID = "secret";

export const SECRET_REASON =
  "This names the file that holds the Firecrawl key (~/.tapeloop/secrets/firecrawl-api-key), its directory, or a directory tree that contains it. The key never reaches the model, so the guard blocks this outright; no dialog can allow it. `tapeloop web-key --status`, run by the user in a terminal, says whether a key is set; tt_web_search and tt_web_read use it themselves.";

const ENV_REASON =
  "This reads environment variables in a way that would print the Firecrawl key (FIRECRAWL_API_KEY), or another process's environment, which holds it when it was set before TapeLoop started. The key never reaches the model. `tapeloop web-key --status` says whether a key is set.";

function tidySeparators(text: string): string {
  let t = text.replace(/\/{2,}/g, "/");
  let before: string;
  do {
    before = t;
    t = t.replace(/\/\.(\/|$)/g, "/");
  } while (t !== before);
  return t;
}

/**
 * Both normalized views of text: with backslashes stripped (POSIX shell escapes like `\.tapeloop`)
 * and with backslashes turned into `/` (Windows paths like `C:\Users\u\.tapeloop\secrets`).
 */
function normalizeVariants(text: string): string[] {
  const unquoted = text.toLowerCase().replace(/['"`]/g, "");
  const stripped = tidySeparators(unquoted.replace(/\\/g, ""));
  const slashed = tidySeparators(unquoted.replace(/\\/g, "/"));
  return stripped === slashed ? [stripped] : [stripped, slashed];
}

const LOCATION_MENTIONS = [/\.tapeloop\/secrets(?![a-z0-9_-])/, /firecrawl[-_]api[-_]key/];

/** Whether text names the key file or its directory. Returns what it found. */
export function mentionsKeyLocation(text: string): string | undefined {
  for (const t of normalizeVariants(text)) {
    for (const re of LOCATION_MENTIONS) {
      const m = re.exec(t);
      if (m) return m[0];
    }
  }
  return undefined;
}

/**
 * Whether a shell command's text names the key's location, its environment variable, the old
 * settings file or a process environment file (/proc/<pid>/environ).
 */
export function mentionsSecretInCommand(text: string): string | undefined {
  const loc = mentionsKeyLocation(text);
  if (loc) return loc;
  for (const t of normalizeVariants(text)) {
    for (const re of [/firecrawl_api_key/, /tapeloop\.json/, /\/proc\/[^\s;|&]*environ/]) {
      const m = re.exec(t);
      if (m) return m[0];
    }
  }
  return undefined;
}

function lower(p: string): string {
  return p.toLowerCase();
}

function within(path: string, dir: string): boolean {
  const a = lower(path);
  const b = lower(dir);
  return a === b || a.startsWith(b.endsWith(sep) ? b : b + sep);
}

/** An absolute path with `.` and `..` taken out; anything else as it is. */
function norm(p: string): string {
  return isAbsolute(p) ? absolutePath(p) : p;
}

/** The lexical and the link-resolved forms of a path. */
function forms(path: string): string[] {
  const lexical = norm(path);
  return [...new Set([lexical, resolveReal(lexical)])];
}

function inode(path: string): string | undefined {
  try {
    const s = statSync(path);
    return `${s.dev}:${s.ino}`;
  } catch {
    return undefined;
  }
}

/** Whether an absolute path is the key file, its directory or inside it. */
export function isSecretPath(path: string, s: SecretPaths): boolean {
  const targets = forms(s.dir);
  if (forms(path).some((p) => targets.some((d) => within(p, d)))) return true;
  const key = inode(s.file);
  return key !== undefined && inode(path) === key;
}

/** Whether an absolute path is a directory that holds the key directory (~/.tapeloop, ~, /). */
export function holdsSecret(path: string, s: SecretPaths): boolean {
  const targets = forms(s.dir);
  return forms(path).some((p) => targets.some((d) => within(d, p) && lower(d) !== lower(p)));
}

/** Whether an absolute path is ~/.tapeloop itself. */
function isTapeloopHome(path: string, s: SecretPaths): boolean {
  const homes = forms(s.tapeloopHome).map(lower);
  return forms(path).some((p) => homes.includes(lower(p)));
}

/** `a{b,c}d` → abd, acd; at most 64 results, inner braces left as they are. */
export function expandBraces(text: string): string[] {
  const m = /\{([^{}]*,[^{}]*)\}/.exec(text);
  if (!m) return [text];
  const out: string[] = [];
  for (const alt of (m[1] as string).split(",")) {
    for (const rest of expandBraces(
      text.slice(0, m.index) + alt + text.slice(m.index + m[0].length),
    )) {
      out.push(rest);
      if (out.length >= 64) return out;
    }
  }
  return out;
}

const GLOB = /[*?[]/;

/** A shell glob segment as a regular expression. A leading dot is matched too: dotglob may be on. */
function segment(pattern: string): RegExp {
  let out = "";
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i] as string;
    if (ch === "*") out += ".*";
    else if (ch === "?") out += ".";
    else if (ch === "[") {
      const end = pattern.indexOf("]", i + 2);
      if (end < 0) out += "\\[";
      else {
        const body = pattern.slice(i + 1, end).replace(/^!/, "^");
        out += `[${body.replace(/\\/g, "\\\\")}]`;
        i = end;
      }
    } else out += ch.replace(/[.+^${}()|\\]/g, "\\$&");
  }
  try {
    return new RegExp(`^${out}$`, "i");
  } catch {
    return /^.*$/;
  }
}

/**
 * How far an absolute glob reaches toward the key directory: "inside" when it can match the
 * directory or something in it, "holds" when it can match a directory that holds it.
 */
export function globReach(pattern: string, s: SecretPaths): "inside" | "holds" | undefined {
  const splitRe = sep === "\\" || /^[A-Za-z]:[\\/]/.test(pattern) ? /[\\/]/ : "/";
  const segs = pattern.split(splitRe);
  const g = segs.findIndex((x) => GLOB.test(x));
  if (g < 0) {
    const p = pattern || sep;
    return isSecretPath(p, s) ? "inside" : holdsSecret(p, s) ? "holds" : undefined;
  }
  const prefix = segs.slice(0, g);
  const hasWinDrive = /^[A-Za-z]:$/.test(prefix[0] ?? "");
  const staticPart =
    prefix.length === 0 || (prefix.length === 1 && prefix[0] === "")
      ? sep
      : hasWinDrive && prefix.length === 1
        ? `${prefix[0]}${sep}`
        : prefix.join(sep);
  const rest = segs.slice(g).filter((x) => x !== "");
  let best: "inside" | "holds" | undefined;
  for (const base of forms(staticPart)) {
    if (isSecretPath(base, s)) return "inside";
    for (const dir of forms(s.dir)) {
      if (!within(dir, base)) continue;
      const baseLen = base.endsWith(sep) ? base.length : base.length + 1;
      const remaining = dir.slice(baseLen).split(sep).filter(Boolean);
      let k = 0;
      let matched = true;
      for (; k < rest.length && k < remaining.length; k++) {
        if (rest[k] === "**") return "inside";
        if (!segment(rest[k] as string).test(remaining[k] as string)) {
          matched = false;
          break;
        }
      }
      if (!matched) continue;
      if (rest.length >= remaining.length) return "inside";
      best = "holds";
    }
  }
  return best;
}

/** A path as Pi's read, edit and write tools resolve it: `@`, Unicode spaces, `~`, `file://`. */
export function toolPath(raw: string, cwd: string, home: string): string | undefined {
  if (raw === "") return undefined;
  let p = raw.replace(/[  -   　]/g, " ");
  if (p.startsWith("@")) p = p.slice(1);
  p = expandHome(p, home);
  if (/^file:\/\//i.test(p)) {
    try {
      p = fileURLToPath(p);
    } catch {
      return undefined;
    }
  }
  return isAbsolute(p) ? absolutePath(p) : resolve(cwd, p);
}

function currentUserNames(home: string): Set<string> {
  const names = new Set<string>();
  const base = basename(home);
  if (base) names.add(base.toLowerCase());
  try {
    const u = userInfo().username;
    if (u) names.add(u.toLowerCase());
  } catch {
    // No passwd entry in minimal containers.
  }
  return names;
}

/** A leading `~`, `~user`, `$HOME`, `${HOME}`, `%USERPROFILE%`, or `$env:USERPROFILE` as home. */
function expandHome(p: string, home: string): string {
  if (
    p === "~" ||
    /^\$(HOME|\{HOME\})$/.test(p) ||
    /^%(USERPROFILE|HOME)%$/i.test(p) ||
    /^\$env:(USERPROFILE|HOME)$/i.test(p)
  )
    return home;
  const tildeUser = /^~([A-Za-z0-9_.-]+)(?:([\\/])(.*))?$/.exec(p);
  if (tildeUser && currentUserNames(home).has((tildeUser[1] as string).toLowerCase())) {
    return tildeUser[3] !== undefined ? join(home, tildeUser[3]) : home;
  }
  const m = /^(~|\$HOME|\$\{HOME\}|%USERPROFILE%|%HOME%|\$env:USERPROFILE|\$env:HOME)[\\/]/i.exec(
    p,
  );
  return m ? join(home, p.slice(m[0].length)) : p;
}

/** The paths a word may name: itself, after `name=`, `@`, or `--opt=`, with braces expanded. */
function candidates(text: string): string[] {
  const out = new Set<string>([text]);
  const eq = text.indexOf("=");
  if (eq >= 0) out.add(text.slice(eq + 1));
  for (const t of [...out]) if (t.startsWith("@")) out.add(t.slice(1));
  // Paths inside longer text: code given to an interpreter, a URL, an option value.
  for (const m of text.matchAll(
    /(?:~[A-Za-z0-9_.-]*|\$\{?HOME\}?|%USERPROFILE%|\$env:USERPROFILE)?[\\/][^\s'"`;|&()<>,]*/gi,
  ))
    out.add(m[0]);
  for (const m of text.matchAll(/[A-Za-z]:[\\/][^\s'"`;|&()<>,]*/g)) out.add(m[0]);
  for (const m of text.matchAll(/file:\/\/[^\s'"`;|&()<>,]*/gi)) out.add(m[0]);
  return [...out].flatMap(expandBraces);
}

/** How far a word reaches toward the key directory, resolved in `cwd` (undefined: unknown). */
export function wordReach(
  text: string,
  cwd: string | undefined,
  s: SecretPaths,
): { reach: "inside" | "holds"; tapeloopHome: boolean } | undefined {
  let found: { reach: "inside" | "holds"; tapeloopHome: boolean } | undefined;
  for (const c of candidates(text)) {
    let p = expandHome(c, s.home);
    if (/^file:\/\//i.test(p)) {
      try {
        p = fileURLToPath(p.replace(/[*?[\]{}]/g, encodeURIComponent));
      } catch {
        continue;
      }
    }
    if (p === "") continue;
    if (!isAbsolute(p)) {
      if (cwd === undefined) continue;
      p = join(cwd, p);
    }
    // Lexical `..`, as the shell does for most commands; links are resolved by the checks.
    const abs = GLOB.test(p) ? normalizeGlob(p) : absolutePath(p);
    const reach = GLOB.test(abs)
      ? globReach(abs, s)
      : isSecretPath(abs, s)
        ? "inside"
        : holdsSecret(abs, s)
          ? "holds"
          : undefined;
    if (reach === "inside") return { reach, tapeloopHome: false };
    if (reach === "holds") {
      const home = !GLOB.test(abs) && isTapeloopHome(abs, s);
      found = { reach, tapeloopHome: home || (found?.tapeloopHome ?? false) };
    }
  }
  return found;
}

/** `..` and `.` taken out of a glob, keeping its wildcards. */
function normalizeGlob(p: string): string {
  const winDrive = /^[A-Za-z]:[\\/]?/.exec(p);
  const root = winDrive ? `${p.slice(0, 2)}${sep}` : sep;
  const rest = winDrive ? p.slice(winDrive[0].length) : p;
  const out: string[] = [];
  for (const seg of rest.split(sep === "\\" || winDrive ? /[\\/]/ : "/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") out.pop();
    else out.push(seg);
  }
  return `${root}${out.join(sep)}`;
}

const INTERPRETERS =
  /^(python[0-9.]*|pypy[0-9.]*|node|nodejs|deno|bun|perl[0-9.]*|ruby|php|lua[0-9.]*|luajit|tclsh|wish|osascript|jxa|awk|gawk|mawk|nawk|R|Rscript|julia|swift|groovy|java|jshell|pwsh|powershell)$/;

/** Words a tree reader takes as directories, or undefined when the command reads no tree. */
function treeOperands(
  n: string,
  args: readonly Word[],
  script: string,
): { words: Word[]; implicitCwd: boolean; dirs?: Word[] } | undefined {
  const opts = (w: Word) => w.text.startsWith("-") && w.text !== "-";
  const pos = args.filter((w) => !opts(w));
  const has = (re: RegExp) => args.some((w) => re.test(w.text));
  const shortFlag = (letters: string) =>
    args.some((w) => /^-[A-Za-z]+$/.test(w.text) && [...letters].some((l) => w.text.includes(l)));
  switch (n) {
    case "grep":
    case "egrep":
    case "fgrep":
    case "ggrep":
    case "zgrep":
    case "ugrep":
    case "ug": {
      const recursive =
        shortFlag("rR") ||
        has(/^--(recursive|dereference-recursive|directories=recurse)$/) ||
        n === "ug";
      if (!recursive) return undefined;
      const patternGiven = has(/^(-e|-f|--regexp|--file)/) || shortFlag("ef");
      const paths = patternGiven ? pos : pos.slice(1);
      return { words: paths, implicitCwd: paths.length === 0 };
    }
    case "rg":
    case "ag":
    case "ack":
    case "pt":
    case "sift": {
      const patternGiven = has(/^(-e|-f|--regexp|--file|--files)/);
      const paths = patternGiven ? pos : pos.slice(1);
      return { words: paths, implicitCwd: paths.length === 0 };
    }
    case "find":
    case "gfind":
    case "bfs": {
      const start: Word[] = [];
      for (const w of args) {
        if (w.text.startsWith("-") || w.text === "(" || w.text === "!") break;
        start.push(w);
      }
      const runs = has(/^-(exec|execdir|ok|okdir|fprint|fprint0|fprintf|fls)$/);
      const piped = /\b(xargs|parallel|cpio)\b|\bwhile\s+read\b|\|\s*(ba|z|da|k)?sh\b/.test(script);
      if (!runs && !piped) return undefined;
      return { words: start, implicitCwd: start.length === 0 };
    }
    case "fd":
    case "fdfind": {
      if (!has(/^(-x|-X|--exec|--exec-batch)$/) && !/\bxargs\b/.test(script)) return undefined;
      return { words: pos, implicitCwd: true };
    }
    case "tar":
    case "gtar":
    case "bsdtar":
    case "pax":
    case "zip":
    case "7z":
    case "7za":
    case "7zz":
    case "rar":
    case "jar": {
      const c = args.findIndex((w) => w.text === "-C" || w.text === "--directory");
      const dirs = c >= 0 && args[c + 1] ? [args[c + 1] as Word] : [];
      return { words: pos, implicitCwd: false, dirs };
    }
    case "cp":
    case "gcp":
    case "ditto":
    case "ln":
    case "gln": {
      if ((n === "cp" || n === "gcp") && !shortFlag("rRa") && !has(/^--(recursive|archive)$/))
        return undefined;
      return { words: pos.length > 1 ? pos.slice(0, -1) : pos, implicitCwd: false };
    }
    case "rsync":
    case "scp":
    case "rclone":
    case "diff":
    case "gdiff":
      if ((n === "scp" && !shortFlag("r")) || ((n === "diff" || n === "gdiff") && !shortFlag("r")))
        return undefined;
      return { words: n === "diff" || n === "gdiff" ? pos : pos.slice(0, -1), implicitCwd: false };
    case "docker":
    case "podman":
    case "nerdctl": {
      const words: Word[] = [];
      for (let i = 0; i < args.length; i++) {
        const t = (args[i] as Word).text;
        let v: string | undefined;
        if (t === "-v" || t === "--volume" || t === "--mount") v = args[i + 1]?.text;
        else if (
          /^(--volume|--mount|-v)=?/.test(t) &&
          t.length > 2 &&
          !t.startsWith("--volumes-from")
        )
          v = t.replace(/^(--volume|--mount|-v)=?/, "");
        if (v === undefined) continue;
        const mountSrc = /(?:^|,)(?:source|src)=([^,]+)/.exec(v)?.[1];
        const colon = /^[A-Za-z]:[\\/]/.test(v) ? v.indexOf(":", 2) : v.indexOf(":");
        const src = mountSrc ?? (colon >= 0 ? v.slice(0, colon) : v);
        if (src) words.push({ text: src, dynamic: false, glob: false });
      }
      return words.length > 0 ? { words, implicitCwd: false } : undefined;
    }
    default:
      return undefined;
  }
}

/** Whether a `ps` command line asks for processes' environments (macOS -E, procps `e`). */
function psShowsEnvironment(args: readonly Word[]): boolean {
  return args.some(
    (w) =>
      // macOS: -E. procps and BSD style without a dash: e (ps eww). An output field naming it.
      /^-[A-Za-z]*E/.test(w.text) ||
      (/^[A-Za-z]+$/.test(w.text) && w.text.includes("e")) ||
      /environ/i.test(w.text),
  );
}

/**
 * Findings for one simple command's words, run in `cwd`: every word for a mention or a path that
 * reaches the key directory, and, for the command (after wrappers are taken off by the caller),
 * a tree reader given a directory that holds it.
 */
export function secretWordFindings(
  s: SecretPaths,
  words: readonly Word[],
  cwd: string | undefined,
  source: string,
): Finding[] {
  for (const w of words) {
    const said = mentionsKeyLocation(w.text);
    if (said) return [secretFinding(source)];
    const r = wordReach(w.text, cwd, s);
    if (r?.reach === "inside") return [secretFinding(source)];
  }
  return [];
}

/** Findings for a command (its name first) that reads a tree, or code that names ~/.tapeloop. */
export function secretCommandFindings(
  s: SecretPaths,
  argv: readonly Word[],
  cwd: string | undefined,
  source: string,
  script: string,
): Finding[] {
  const first = argv[0];
  if (!first) return [];
  const n = (first.text.split(/[\\/]/).pop() ?? "").replace(/\.(exe|cmd|bat)$/i, "");
  const args = argv.slice(1);
  if (INTERPRETERS.test(n)) {
    for (const w of args)
      if (wordReach(w.text, cwd, s)?.tapeloopHome) return [secretFinding(source)];
  }
  if (s.envKey) {
    const envPrinters = /^(env|printenv|export|set|declare|typeset|compgen)$/;
    if ((n === "ps" && psShowsEnvironment(args)) || (envPrinters.test(n) && envPrinting(n, args)))
      return [{ id: SECRET_ID, decision: "block", reason: ENV_REASON, detail: source }];
  }
  const tree = treeOperands(n, args, script);
  if (!tree) return [];
  const bases = [
    cwd,
    ...(tree.dirs ?? []).map((d) => (isAbsolute(d.text) ? d.text : cwd && join(cwd, d.text))),
  ];
  if (tree.implicitCwd && cwd !== undefined && (isSecretPath(cwd, s) || holdsSecret(cwd, s)))
    return [secretFinding(source)];
  for (const w of tree.words) {
    for (const base of bases) {
      if (wordReach(w.text, base, s)) return [secretFinding(source)];
    }
  }
  return [];
}

/**
 * Only when the key is in this process's initial environment does a command that prints every
 * variable matter: the agent's shell never inherits FIRECRAWL_API_KEY (guard/env.ts), but a shell
 * started some other way might.
 */
function envPrinting(n: string, args: readonly Word[]): boolean {
  if (n === "env" || n === "printenv")
    return args.every((a) => a.text.startsWith("-") || /=/.test(a.text));
  if (n === "export" || n === "declare" || n === "typeset")
    return args.length === 0 || args.some((a) => a.text === "-p");
  return args.length === 0;
}

function secretFinding(detail: string): Finding {
  return { id: SECRET_ID, decision: "block", reason: SECRET_REASON, detail };
}

/** A finding for a whole script whose text names the key's location, variable or old file. */
export function secretScriptFindings(script: string): Finding[] {
  return mentionsSecretInCommand(script) ? [secretFinding(script)] : [];
}

/**
 * Whether a tool's input (any tool but read, edit, write and bash, which are checked on their own)
 * names the key's location or a path that reaches it: tt_web_read's target, a sub-agent's prompt,
 * Pi's grep, find and ls.
 */
export function secretInToolInput(
  input: unknown,
  cwd: string,
  s: SecretPaths,
  treeKeys: readonly string[] = [],
): boolean {
  const strings: { key: string; value: string }[] = [];
  const walk = (v: unknown, key: string) => {
    if (typeof v === "string") strings.push({ key, value: v });
    else if (Array.isArray(v)) for (const x of v) walk(x, key);
    else if (v && typeof v === "object")
      for (const [k, x] of Object.entries(v as Record<string, unknown>)) walk(x, k);
  };
  walk(input, "");
  for (const { key, value } of strings) {
    if (mentionsKeyLocation(value)) return true;
    const p = toolPath(value.trim(), cwd, s.home);
    const pathLike = !/\s/.test(value.trim()) && value.trim() !== "";
    if (pathLike && p && (isSecretPath(p, s) || (treeKeys.includes(key) && holdsSecret(p, s))))
      return true;
    const r = wordReach(value, cwd, s);
    if (r?.reach === "inside") return true;
  }
  return false;
}
