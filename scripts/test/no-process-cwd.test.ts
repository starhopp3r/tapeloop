// TapeLoop's own code never uses the process's working directory (ADR 0002, Amendments,
// 2026-11-26). After /new-project opens a project, the session runs in the project while the
// process stays where TapeLoop started, so anything that reads the process's directory works in the
// wrong place. This fails on:
//   - process.cwd() or process.chdir(), except in the launcher's startup (STARTUP below);
//   - path.resolve() with one argument, which resolves a relative path against the process's
//     directory: give the base (the session's directory, or another absolute path) first, or use
//     absolutePath() for a path that must already be absolute;
//   - a node:child_process call without a `cwd` option, which runs in the process's directory.
// TapeLoop's Runner (packages/shared/src/project/run.ts) is held to the same by its type: `cwd` is
// required in RunOptions, and a BoundRunner comes only from runIn(run, dir); a test below checks
// that the type stays that way.
//
// Scope: everything TapeLoop runs (the launcher, every extension, the shared package, the pack's
// scripts and the skills' files) and the live-run driver. The repository's own scripts/ are
// developer command-line tools that never run inside a session; their paths come from the
// developer's command line, where the shell's directory is the right base.
// It reads the source with a small scanner (strings, template literals and comments skipped,
// brackets matched), which is enough for TapeLoop's own code.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "..", "..");
/** What TapeLoop runs: the launcher, every extension, the shared package, the pack's scripts, the
 * skills' files, and the live-run driver. */
const DIRS = [
  "packages/cli/src",
  "packages/shared/src",
  "packages/tapeloop-pack/extensions",
  "packages/tapeloop-pack/scripts",
  "packages/tapeloop-pack/skills",
  "tools",
];
/** The one place that may read the process's directory: the launcher, once, at startup. */
const STARTUP = "packages/cli/src/startup.ts";
const CODE = /\.(ts|mts|js|mjs|cjs)$/;

function files(dir: string): string[] {
  const abs = join(ROOT, dir);
  let entries: string[];
  try {
    entries = readdirSync(abs);
  } catch {
    return [];
  }
  return entries.flatMap((f) => {
    const p = join(abs, f);
    if (statSync(p).isDirectory())
      return f === "test" || f === "node_modules" || f === "dist"
        ? []
        : files(join(dir, f).replace(/\\/g, "/"));
    return CODE.test(f) && !f.endsWith(".d.ts") ? [join(dir, f).replace(/\\/g, "/")] : [];
  });
}

/** The source with comments, strings and template-literal text blanked (same length, same lines). */
function codeOnly(src: string): string {
  let out = "";
  let i = 0;
  const blank = (s: string) => s.replace(/[^\n]/g, " ");
  while (i < src.length) {
    const c = src[i] as string;
    const next = src[i + 1];
    if (c === "/" && next === "/") {
      const end = src.indexOf("\n", i);
      const stop = end < 0 ? src.length : end;
      out += blank(src.slice(i, stop));
      i = stop;
    } else if (c === "/" && next === "*") {
      const end = src.indexOf("*/", i + 2);
      const stop = end < 0 ? src.length : end + 2;
      out += blank(src.slice(i, stop));
      i = stop;
    } else if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < src.length && src[j] !== c) j += src[j] === "\\" ? 2 : 1;
      out += `${c}${blank(src.slice(i + 1, j))}${c}`;
      i = j + 1;
    } else if (c === "`") {
      // Template literal: blank its text, keep ${ … } expressions as code.
      out += "`";
      let j = i + 1;
      while (j < src.length && src[j] !== "`") {
        if (src[j] === "\\") {
          out += "  ";
          j += 2;
        } else if (src[j] === "$" && src[j + 1] === "{") {
          let depth = 1;
          let k = j + 2;
          while (k < src.length && depth > 0) {
            if (src[k] === "{") depth++;
            else if (src[k] === "}") depth--;
            k++;
          }
          out += `\${${codeOnly(src.slice(j + 2, k - 1))}}`;
          j = k;
        } else {
          out += src[j] === "\n" ? "\n" : " ";
          j++;
        }
      }
      out += "`";
      i = j + 1;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

/** The text of a call's arguments, split at top-level commas, from the "(" at `open`. */
function callArgs(code: string, open: number): string[] {
  const args: string[] = [];
  let depth = 0;
  let start = open + 1;
  for (let i = open; i < code.length; i++) {
    const c = code[i];
    if (c === "(" || c === "[" || c === "{") depth++;
    else if (c === ")" || c === "]" || c === "}") {
      depth--;
      if (depth === 0) {
        const last = code.slice(start, i).trim();
        if (last) args.push(last);
        return args;
      }
    } else if (c === "," && depth === 1) {
      args.push(code.slice(start, i).trim());
      start = i + 1;
    }
  }
  return args;
}

/** Local names bound to `names` by `import { … } from "<module>"` (aliases included). */
function imported(code: string, original: string, module: RegExp, names: string[]): string[] {
  const out: string[] = [];
  for (const m of code.matchAll(/import\s*(?:type\s*)?\{([^}]*)\}\s*from\s*(["'])([^"']*)\2/g)) {
    // The module name sits in a string, which codeOnly blanked: read it from the original.
    const spec = original.slice(m.index ?? 0, (m.index ?? 0) + m[0].length);
    const from = /from\s*["']([^"']*)["']/.exec(spec)?.[1] ?? "";
    if (!module.test(from)) continue;
    for (const part of (m[1] ?? "").split(",")) {
      const [name, alias] = part
        .trim()
        .replace(/^type\s+/, "")
        .split(/\s+as\s+/);
      if (name && names.includes(name)) out.push((alias ?? name).trim());
    }
  }
  return out;
}

interface Finding {
  file: string;
  line: number;
  what: string;
}

/** Everything in one file that uses the process's working directory. */
function scan(file: string, src: string): Finding[] {
  const code = codeOnly(src);
  const found: Finding[] = [];
  const lineOf = (at: number) => code.slice(0, at).split("\n").length;
  const calls = (name: string) =>
    [...code.matchAll(new RegExp(`(?<![\\w$.])${name.replace(/\./g, "\\.")}\\s*\\(`, "g"))].map(
      (m) => ({ at: m.index ?? 0, args: callArgs(code, (m.index ?? 0) + m[0].length - 1) }),
    );
  const hasCwd = (args: string[]) =>
    args.slice(1).some((a) => /(^|[{,\s])cwd\s*[:,}]|^\{[^}]*\bcwd\b|\.\.\./.test(a));

  for (const m of code.matchAll(/\bprocess\s*\.\s*(cwd|chdir)\s*\(/g))
    if (file !== STARTUP)
      found.push({ file, line: lineOf(m.index ?? 0), what: `process.${m[1]}()` });

  for (const name of imported(code, src, /^(node:)?path$/, ["resolve"]))
    for (const c of calls(name))
      if (c.args.length <= 1)
        found.push({ file, line: lineOf(c.at), what: `${name}() with one argument` });
  for (const m of code.matchAll(/\bpath\s*\.\s*resolve\s*\(/g)) {
    const args = callArgs(code, (m.index ?? 0) + m[0].length - 1);
    if (args.length <= 1)
      found.push({ file, line: lineOf(m.index ?? 0), what: "path.resolve() with one argument" });
  }

  const SPAWN = ["spawn", "spawnSync", "execFile", "execFileSync", "exec", "execSync", "fork"];
  for (const name of imported(code, src, /^(node:)?child_process$/, SPAWN))
    for (const c of calls(name))
      if (!hasCwd(c.args)) found.push({ file, line: lineOf(c.at), what: `${name}() without cwd` });

  return found;
}

describe("TapeLoop's own code and the process's working directory", () => {
  it("keeps cwd required for every program TapeLoop runs through its Runner", () => {
    const run = readFileSync(join(ROOT, "packages/shared/src/project/run.ts"), "utf8");
    expect(run).toMatch(/export interface RunOptions \{[\s\S]*?\n {2}cwd: string;/);
    expect(run).toContain(
      "export type Runner = (command: string, args: string[], options: RunOptions) => Promise<RunResult>;",
    );
  });

  it("finds the hazards it is meant to find", () => {
    const f = scan(
      "x.ts",
      [
        'import { join, resolve as r } from "node:path";',
        'import { execFileSync, spawn } from "node:child_process";',
        "const a = process.cwd();",
        "const b = r(p);",
        "const c = r(base, p);",
        'execFileSync("git", ["status"]);',
        'execFileSync("git", ["status"], { cwd: root });',
        'spawn("git", ["status"], { ...options });',
        '// process.cwd() in a comment, "process.cwd()" in a string',
        "new Promise((resolve) => resolve(1));",
      ].join("\n"),
    ).map((x) => `${x.line}: ${x.what}`);
    expect(f).toEqual([
      "3: process.cwd()",
      "4: r() with one argument",
      "6: execFileSync() without cwd",
    ]);
  });

  it("is never used outside the launcher's startup", () => {
    const all = DIRS.flatMap(files);
    expect(all.length).toBeGreaterThan(100);
    expect(all).toContain(STARTUP);
    const found = all.flatMap((f) => scan(f, readFileSync(join(ROOT, f), "utf8")));
    expect(found.map((x) => `${relative(".", x.file)}:${x.line}: ${x.what}`)).toEqual([]);
  });
});
