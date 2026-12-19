// No test can write the real home directory (scripts/test/home-guard.ts, owner's rule 2026-11-29,
// built 2026-11-30 after a test run overwrote the real Firecrawl key). Nothing here ever aims a
// write at the real home: the refusals are proven in a child process whose "real home" is a
// temporary directory.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { testDir } from "../../packages/shared/test/helpers.ts";
import {
  allowed,
  LINKED,
  REPO,
  realHome,
  realHomeChanges,
  refused,
  snapshot,
} from "./home-guard.ts";

const GUARD = fileURLToPath(new URL("./home-guard.ts", import.meta.url));

describe("the test home guard", () => {
  it("runs every test in a throwaway home, never the real one, with no key file in it", () => {
    const real = realHome();
    expect(homedir()).not.toBe(real);
    expect(homedir().startsWith(join(real, ".cache", "tapeloop-tests"))).toBe(true);
    expect(existsSync(join(homedir(), ".tapeloop", "secrets"))).toBe(false);
    expect(existsSync(join(homedir(), ".tapeloop", "tapeloop.json"))).toBe(false);
    expect(LINKED.map((p) => p.join("/"))).toEqual([
      ".tapeloop/toolchain",
      ".docker",
      ".config/gh",
      ".gitconfig",
    ]);
  });

  it("gives every program a test starts the throwaway home too", () => {
    const seen = execFileSync(
      process.execPath,
      ["-e", "process.stdout.write(require('os').homedir())"],
      { encoding: "utf8" },
    );
    expect(seen).toBe(homedir());
  });

  it("says why a write under the real home is refused, and allows the toolchain and the throwaway homes", () => {
    const fake = "/home/someone";
    expect(refused(join(fake, ".tapeloop", "secrets", "firecrawl-api-key"), fake)).toMatch(
      /A test tried to write .*in the real home directory/,
    );
    expect(refused(join(fake, ".tapeloop", "tapeloop.json"), fake)).toBeDefined();
    expect(refused(join(fake, ".tapeloop", "toolchain", "venvs", "x"), fake)).toBeUndefined();
    expect(refused(join(fake, ".cache", "tapeloop-tests", "home-1", "x"), fake)).toBeUndefined();
    expect(refused("/tmp/x", fake)).toBeUndefined();
    expect(allowed(fake)).toEqual([
      join(fake, ".tapeloop", "toolchain"),
      join(fake, ".cache", "tapeloop-tests"),
      REPO,
    ]);
    expect(existsSync(join(REPO, "vitest.config.ts"))).toBe(true);
  });

  it("refuses every form of write in a guarded process (a temporary directory stands in for the real home)", () => {
    const fake = testDir("realhome-");
    mkdirSync(join(fake, ".tapeloop", "secrets"), { recursive: true });
    mkdirSync(join(fake, ".tapeloop", "toolchain"), { recursive: true });
    const script = `
      import * as fs from "node:fs";
      import { join } from "node:path";
import { fileURLToPath } from "node:url";
      import { installGuard } from ${JSON.stringify(GUARD)};
      const real = process.argv[1];
      installGuard(real);
      const out = {};
      const tryIt = async (name, f) => { try { await f(); out[name] = "wrote"; } catch (e) { out[name] = /real home directory/.test(String(e)) ? "refused" : "other: " + e; } };
      const key = join(real, ".tapeloop", "secrets", "firecrawl-api-key");
      await tryIt("writeFileSync", () => fs.writeFileSync(key, "x"));
      await tryIt("appendFileSync", () => fs.appendFileSync(join(real, ".tapeloop", "tapeloop.json"), "x"));
      await tryIt("mkdirSync", () => fs.mkdirSync(join(real, ".tapeloop", "new")));
      await tryIt("rmSync", () => fs.rmSync(join(real, ".tapeloop", "secrets"), { recursive: true }));
      await tryIt("renameSync", () => fs.renameSync(join(real, ".tapeloop", "secrets"), join(real, "moved")));
      await tryIt("copyFileSync", () => fs.copyFileSync("/etc/hosts", join(real, ".pi")));
      await tryIt("openSync w", () => fs.openSync(key, "w"));
      await tryIt("createWriteStream", () => fs.createWriteStream(key));
      await tryIt("promises.writeFile", () => fs.promises.writeFile(key, "x"));
      await tryIt("promises.rm", () => fs.promises.rm(join(real, ".tapeloop"), { recursive: true }));
      const { writeFileSync } = await import("node:fs");
      await tryIt("named import", () => writeFileSync(key, "x"));
      await tryIt("toolchain", () => fs.writeFileSync(join(real, ".tapeloop", "toolchain", "ok"), "ok"));
      process.stdout.write(JSON.stringify(out));
    `;
    const out = JSON.parse(
      execFileSync(process.execPath, ["--input-type=module", "-e", script, fake], {
        encoding: "utf8",
      }),
    ) as Record<string, string>;
    const { toolchain, ...refusedOnes } = out;
    expect(toolchain).toBe("wrote");
    for (const [name, how] of Object.entries(refusedOnes)) expect(how, name).toBe("refused");
    expect(readdirSync(join(fake, ".tapeloop", "secrets"))).toEqual([]);
    expect(existsSync(join(fake, ".tapeloop", "tapeloop.json"))).toBe(false);
  });

  it("after the run, any change to the real home's TapeLoop files fails it, compared by metadata only", () => {
    const home = testDir("realhome-");
    mkdirSync(join(home, ".tapeloop", "secrets"), { recursive: true });
    mkdirSync(join(home, ".tapeloop", "toolchain"), { recursive: true });
    writeFileSync(join(home, ".tapeloop", "secrets", "firecrawl-api-key"), "fc-test");
    const before = snapshot(home);
    writeFileSync(join(home, ".tapeloop", "toolchain", "new"), "x"); // the toolchain may change
    expect(realHomeChanges(before, snapshot(home))).toEqual([]);
    writeFileSync(join(home, ".tapeloop", "secrets", "firecrawl-api-key"), "fc-other-and-longer");
    writeFileSync(join(home, ".tapeloop", "tapeloop.json"), "{}");
    expect(realHomeChanges(before, snapshot(home)).sort()).toEqual([
      `added: ${join(home, ".tapeloop", "tapeloop.json")}`,
      `changed: ${join(home, ".tapeloop", "secrets", "firecrawl-api-key")}`,
    ]);
  });
});
