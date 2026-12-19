// No test writes the owner's real home directory (owner's rule, 2026-11-29; built 2026-11-30 after a
// test run overwrote the real Firecrawl key: a key test passed an option the new code no longer
// read, and `os.homedir()` was the real home because nothing gave the test process another).
//
// - Every test process, and every program a test starts, gets a throwaway HOME
//   (home-guard.global.ts). The integration tests' tools are linked into it: the toolchain, Docker's
//   and gh's settings and git's identity. Never ~/.tapeloop/secrets or ~/.tapeloop/tapeloop.json.
// - Inside the test processes, writes under the real home outside ALLOWED throw (installGuard).
// - After the run, the real ~/.tapeloop (outside the toolchain) and ~/.pi are compared with how they
//   were before by file metadata only, never contents; any change fails the run (realHomeChanges).
import type { Stats } from "node:fs";
import { createRequire, syncBuiltinESMExports } from "node:module";
import { homedir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

/** The owner's real home: set by the global setup before HOME is replaced. */
export const REAL_HOME_ENV = "TAPELOOP_TEST_REAL_HOME";

export function realHome(): string {
  return process.env[REAL_HOME_ENV] ?? homedir();
}

/** Where the throwaway homes go: under the real home, so Docker Desktop can mount them on macOS. */
export function homesDir(real = realHome()): string {
  return join(real, ".cache", "tapeloop-tests");
}

/** This repository (it may itself be under the home directory): snapshots and recorded fixtures. */
export const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

/**
 * Places under the real home a test may write: the managed toolchain, the throwaway homes, and the
 * repository being tested.
 */
export function allowed(real = realHome()): string[] {
  return [join(real, ".tapeloop", "toolchain"), homesDir(real), REPO];
}

/** What the throwaway home links to in the real one (read by the integration tests' tools). */
export const LINKED = [
  [".tapeloop", "toolchain"],
  [".docker"],
  [".config", "gh"],
  [".gitconfig"],
] as const;

// Node's own fs object (a module namespace cannot be changed); its named ESM exports follow it
// through syncBuiltinESMExports.
const fs = createRequire(import.meta.url)("node:fs") as typeof import("node:fs");

const inside = (p: string, dir: string) => p === dir || p.startsWith(dir + sep);

/** Why writing `p` is refused, or undefined when it is allowed. */
export function refused(p: unknown, real = realHome()): string | undefined {
  if (typeof p !== "string" && !(p instanceof URL) && !Buffer.isBuffer(p)) return undefined;
  const path = resolve(p instanceof URL ? fileURLToPath(p) : p.toString());
  if (!inside(path, real)) return undefined;
  if (allowed(real).some((a) => inside(path, a))) return undefined;
  return `A test tried to write ${path}, in the real home directory. Tests run in a throwaway home (scripts/test/home-guard.ts): use homedir(), or pass a home of your own.`;
}

const WRITES_PATH = [
  "writeFileSync",
  "appendFileSync",
  "mkdirSync",
  "rmSync",
  "rmdirSync",
  "unlinkSync",
  "chmodSync",
  "truncateSync",
  "utimesSync",
  "mkdtempSync",
  "createWriteStream",
  "writeFile",
  "appendFile",
  "mkdir",
  "rm",
  "rmdir",
  "unlink",
  "chmod",
  "truncate",
  "mkdtemp",
] as const;
const WRITES_TWO = [
  "renameSync",
  "copyFileSync",
  "cpSync",
  "symlinkSync",
  "linkSync",
  "rename",
  "copyFile",
  "cp",
  "symlink",
  "link",
] as const;
const PROMISES_PATH = [
  "writeFile",
  "appendFile",
  "mkdir",
  "rm",
  "rmdir",
  "unlink",
  "chmod",
  "truncate",
  "mkdtemp",
] as const;
const PROMISES_TWO = ["rename", "copyFile", "cp", "symlink", "link"] as const;

const writing = (flags: unknown) =>
  typeof flags === "string" ? /[wa+]/.test(flags) : typeof flags === "number" && (flags & 3) !== 0;

let installed = false;

/** Makes every fs write under the real home outside `allowed` throw, in this process. */
export function installGuard(real = realHome()): void {
  if (installed) return;
  installed = true;
  const mod = fs as unknown as Record<string, (...a: unknown[]) => unknown>;
  const check = (p: unknown) => {
    const why = refused(p, real);
    if (why) throw new Error(why);
  };
  for (const name of WRITES_PATH) {
    const orig = mod[name];
    if (typeof orig !== "function") continue;
    mod[name] = function guarded(this: unknown, ...a: unknown[]) {
      check(a[0]);
      return orig.apply(this, a);
    };
  }
  for (const name of WRITES_TWO) {
    const orig = mod[name];
    if (typeof orig !== "function") continue;
    // The destination is the second argument (symlinkSync(target, path): the link's own path).
    mod[name] = function guarded(this: unknown, ...a: unknown[]) {
      check(a[1]);
      if (name.startsWith("rename")) check(a[0]);
      return orig.apply(this, a);
    };
  }
  for (const name of ["openSync", "open"] as const) {
    const orig = mod[name];
    if (typeof orig !== "function") continue;
    mod[name] = function guarded(this: unknown, ...a: unknown[]) {
      if (writing(a[1])) check(a[0]);
      return orig.apply(this, a);
    };
  }
  const prom = fs.promises as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>;
  for (const name of PROMISES_PATH) {
    const orig = prom[name];
    if (typeof orig !== "function") continue;
    prom[name] = async function guarded(this: unknown, ...a: unknown[]) {
      check(a[0]);
      return orig.apply(this, a);
    };
  }
  for (const name of PROMISES_TWO) {
    const orig = prom[name];
    if (typeof orig !== "function") continue;
    prom[name] = async function guarded(this: unknown, ...a: unknown[]) {
      check(a[1]);
      if (name === "rename") check(a[0]);
      return orig.apply(this, a);
    };
  }
  const open = prom.open;
  if (typeof open === "function")
    prom.open = async function guarded(this: unknown, ...a: unknown[]) {
      if (writing(a[1])) check(a[0]);
      return open.apply(this, a);
    };
  syncBuiltinESMExports();
}

/** A file's metadata, never its contents: what the after-run comparison looks at. */
type Meta = string;

/**
 * The real ~/.tapeloop (outside the toolchain, which tests may write, and the scratch tmp folder)
 * and ~/.pi, as path → metadata. lstat only: nothing is opened, so the key file is never read.
 */
export function snapshot(real = realHome()): Map<string, Meta> {
  const out = new Map<string, Meta>();
  const skip = [join(real, ".tapeloop", "toolchain"), join(real, ".tapeloop", "tmp")];
  const walk = (dir: string) => {
    let names: string[];
    try {
      names = fs.readdirSync(dir);
    } catch {
      return;
    }
    for (const n of names) {
      const p = join(dir, n);
      if (skip.some((s) => inside(p, s))) continue;
      let st: Stats;
      try {
        st = fs.lstatSync(p);
      } catch {
        continue;
      }
      out.set(p, `${st.isDirectory() ? "dir" : st.size} ${st.mtimeMs} ${st.ino} ${st.mode}`);
      if (st.isDirectory()) walk(p);
    }
  };
  for (const top of [join(real, ".tapeloop"), join(real, ".pi")]) walk(top);
  return out;
}

/** What changed between two snapshots, as lines naming each path. */
export function realHomeChanges(before: Map<string, Meta>, after: Map<string, Meta>): string[] {
  const out: string[] = [];
  for (const [p, m] of after) {
    const b = before.get(p);
    if (b === undefined) out.push(`added: ${p}`);
    else if (b !== m && !b.startsWith("dir")) out.push(`changed: ${p}`);
  }
  for (const p of before.keys()) if (!after.has(p)) out.push(`removed: ${p}`);
  return out;
}
