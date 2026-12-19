// No test leaves files in the system's temporary folder (scripts/test/temp-guard.ts, owner's rule
// 2026-12-03). The run's own temporary folder is never written here beyond what each test removes:
// the leftovers are proven on a folder made for the purpose.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { makeSandbox, sandboxEnv } from "../../packages/cli/test/helpers.ts";
import { testDir } from "../../packages/shared/test/helpers.ts";
import { homesDir } from "./home-guard.ts";
import {
  homesLeftovers,
  LAUNCHED,
  LAUNCHED_CACHES,
  launchedLeftovers,
  leftoversMessage,
  REAL_TEMP_ENV,
  TEMP_ENV,
  THROWAWAY_CACHE,
  tempLeftovers,
} from "./temp-guard.ts";

describe("the test run's temporary folder", () => {
  it("is a folder of the run's own inside the system's, for this process and every program it starts", () => {
    const system = process.env[REAL_TEMP_ENV];
    expect(system).toBeDefined();
    expect(dirname(tmpdir())).toBe(system);
    expect(basename(tmpdir())).toMatch(/^t-/);
    for (const k of TEMP_ENV) expect(process.env[k]).toBe(tmpdir());
    const seen = execFileSync(
      process.execPath,
      ["-e", "process.stdout.write(require('os').tmpdir())"],
      { encoding: "utf8" },
    );
    expect(seen).toBe(tmpdir());
  });

  it("keeps Node's compile cache, which Pi turns on, in the throwaway home for the programs tests start", () => {
    expect(process.env.NODE_COMPILE_CACHE?.startsWith(process.env.HOME ?? "/nowhere")).toBe(true);
  });

  it("names what a run left, with a few files of each folder, and says nothing when it is empty", () => {
    const dir = testDir("temp-guard-");
    expect(tempLeftovers(dir)).toEqual([]);
    expect(leftoversMessage([])).toBeUndefined();
    mkdirSync(join(dir, "art-timing-abc", "deep"), { recursive: true });
    writeFileSync(join(dir, "art-timing-abc", "t.tsv"), "");
    writeFileSync(join(dir, "art-timing-abc", "deep", "u.tsv"), "");
    mkdirSync(join(dir, "empty-folder"));
    writeFileSync(join(dir, "a-file"), "");
    const left = tempLeftovers(dir);
    expect(left).toEqual([
      join(dir, "a-file"),
      `${join(dir, "art-timing-abc")} (deep/u.tsv, t.tsv)`,
      join(dir, "empty-folder"),
    ]);
    const why = leftoversMessage(left);
    expect(why).toMatch(/^Tests left 3 entries in the temporary folder/);
    expect(why).toContain(`${join(dir, "art-timing-abc")} (deep/u.tsv, t.tsv)`);
    expect(leftoversMessage(left.slice(0, 1))).toMatch(/^Tests left 1 entry /);
    expect(tempLeftovers(join(dir, "missing"))).toEqual([]);
  });
});

describe("~/.cache/tapeloop-tests", () => {
  it("is, for a test, a folder in the run's throwaway home, under the real one", () => {
    const home = process.env.HOME ?? "";
    expect(home.startsWith(`${homesDir()}/h-`)).toBe(true);
    expect(join(home, ...THROWAWAY_CACHE)).toBe(join(home, ".cache", "tapeloop-tests"));
  });

  it("in the real home: names what a run added, and its own home if something wrote it again, never another run's home", () => {
    const homes = testDir("temp-guard-homes-");
    for (const n of ["h-OLD123", "art-int-old", "h-OWN456", "h-RUN789", "art-int-new", "stray"])
      mkdirSync(join(homes, n));
    writeFileSync(join(homes, "art-int-new", "report.txt"), "");
    const before = new Set(["h-OLD123", "art-int-old"]);
    expect(homesLeftovers(homes, before, "h-OWN456")).toEqual([
      `${join(homes, "art-int-new")} (report.txt)`,
      join(homes, "h-OWN456"),
      join(homes, "stray"),
    ]);
    rmSync(join(homes, "h-OWN456"), { recursive: true });
    rmSync(join(homes, "art-int-new"), { recursive: true });
    rmSync(join(homes, "stray"), { recursive: true });
    expect(homesLeftovers(homes, before, "h-OWN456")).toEqual([]);
    expect(leftoversMessage([join(homes, "stray")], `the real ${homes}`)).toMatch(
      new RegExp(`^Tests left 1 entry in the real ${homes} `),
    );
  });
});

describe("the TapeLoop processes tests start", () => {
  it("get the run's launched/ as their temporary folder, beside the sandboxes, never /tmp", () => {
    const sb = makeSandbox();
    try {
      const env = sandboxEnv(sb);
      const launched = join(tmpdir(), LAUNCHED);
      for (const k of TEMP_ENV) expect(env[k]).toBe(launched);
      expect(existsSync(launched)).toBe(true);
      // The sandbox is not inside it, so the guard (tmpdir(), /tmp, /var/tmp) still asks about it.
      expect(`${sb.root}/`.startsWith(`${launched}/`)).toBe(false);
      const seen = execFileSync(
        process.execPath,
        ["-e", "process.stdout.write(require('os').tmpdir())"],
        { encoding: "utf8", env },
      );
      expect(seen).toBe(launched);
    } finally {
      sb.cleanup();
    }
  });

  it("may leave only TapeLoop's own caches there; anything else is named", () => {
    const run = testDir("temp-guard-launched-");
    expect(launchedLeftovers(run)).toEqual([]);
    for (const n of [...LAUNCHED_CACHES, "stray"])
      mkdirSync(join(run, LAUNCHED, n), { recursive: true });
    writeFileSync(join(run, LAUNCHED, "stray", "x.tmp"), "");
    expect(launchedLeftovers(run)).toEqual([`${join(run, LAUNCHED, "stray")} (x.tmp)`]);
  });
});

describe("a test's own temporary folder (testDir)", () => {
  let afterFailure: string | undefined;
  let afterPass: string | undefined;

  it("is there while the test runs", () => {
    afterPass = testDir("temp-guard-pass-");
    writeFileSync(join(afterPass, "x"), "x");
    expect(existsSync(join(afterPass, "x"))).toBe(true);
  });

  it.fails("goes when the test fails, too (this test fails on purpose)", () => {
    afterFailure = testDir("temp-guard-fail-");
    writeFileSync(join(afterFailure, "x"), "x");
    throw new Error("a failing test");
  });

  it("is removed when its test ends, passed or failed", () => {
    expect(afterPass && existsSync(afterPass)).toBe(false);
    expect(afterFailure && existsSync(afterFailure)).toBe(false);
  });
});

describe("the check after the run", () => {
  // The global setup's check, run in a child process with its own temporary folder, so a failure
  // here can be shown without leaving anything in this run's.
  const outer = mkdtempSync(join(tmpdir(), "temp-guard-run-"));
  afterAll(() => rmSync(outer, { recursive: true, force: true }));

  it("fails the run, naming each leftover, and removes the folder either way", () => {
    const guard = fileURLToPath(new URL("./temp-guard.ts", import.meta.url));
    const script = `
      import { mkdirSync, writeFileSync, existsSync } from "node:fs";
      import { join } from "node:path";
      import { leftoversMessage, removeRunTemp, runTempDir, tempLeftovers } from ${JSON.stringify(guard)};
      const temp = runTempDir(${JSON.stringify(outer)});
      mkdirSync(join(temp, "art-timing-x"));
      writeFileSync(join(temp, "art-timing-x", "t.tsv"), "");
      const left = tempLeftovers(temp);
      removeRunTemp(temp);
      console.log(JSON.stringify({ gone: !existsSync(temp), why: leftoversMessage(left) }));
    `;
    const out = execFileSync(
      process.execPath,
      ["--experimental-strip-types", "--input-type=module", "-e", script],
      { encoding: "utf8" },
    );
    const r = JSON.parse(out.trim().split("\n").at(-1) as string) as { gone: boolean; why: string };
    expect(r.gone).toBe(true);
    expect(r.why).toMatch(/Tests left 1 entry in the temporary folder/);
    expect(r.why).toMatch(/art-timing-x \(t\.tsv\)/);
  });
});
