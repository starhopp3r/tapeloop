// Tools run only through the project's npm scripts or with `npx --no` (CLAUDE.md, owner's rule,
// 2026-12-06; ADR 0010, Amendments). Without `--no`, npx downloads and runs whatever package on
// npm has the name when the tool is not installed: on 2026-12-05, run in a git worktree that had no
// node_modules yet, it fetched an unrelated package called "biome" and ran it twice. With `--no` it
// runs only what `npm ci` installed and refuses anything else. `npm exec` and `npm x` are npx under
// other names and are held to the same.
//
// This fails on a bare npx, npm exec or npm x in any file git tracks: scripts, workflows, code and
// the strings it shows, and documents. A use counts when the command is followed by whitespace and
// something other than `--no`, so `npx --no vitest run`, `npx --no -- vitest --version` and the name
// alone in backticks (`npx`) pass. Prose that names the command before a word puts it in backticks.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "..", "..");
/** This file, whose examples below are bare on purpose, and npm's own lock file. */
const SKIP = new Set(["scripts/test/no-bare-npx.test.ts", "package-lock.json"]);
const BARE = /(?<![\w-])(?:npx|npm\s+(?:exec|x))\s+(?!--no(?![\w-]))\S/g;

/** Each bare npx, npm exec or npm x in `text`, as "<line>: <the line>". */
function bareNpx(text: string): string[] {
  return text.split("\n").flatMap((line, i) => {
    BARE.lastIndex = 0;
    return BARE.test(line) ? [`${i + 1}: ${line.trim().slice(0, 160)}`] : [];
  });
}

function trackedFiles(): string[] {
  const out = execFileSync("git", ["ls-files", "-z"], { cwd: ROOT, encoding: "utf8" });
  return out.split("\0").filter((f) => f && !SKIP.has(f));
}

describe("tools run only through npm scripts or npx --no", () => {
  it("finds a bare npx, npm exec or npm x, and passes --no and the name alone", () => {
    expect(bareNpx("npx biome check .")).toEqual(["1: npx biome check ."]);
    expect(bareNpx("ok\n  TAPELOOP_INTEGRATION=pdk npx vitest run x.test.ts")).toHaveLength(1);
    expect(bareNpx("run `npx vitest run -u`")).toHaveLength(1);
    expect(bareNpx("npx -y cowsay")).toHaveLength(1);
    expect(bareNpx("npx --yes cowsay")).toHaveLength(1);
    expect(bareNpx("npx --no-install cowsay")).toHaveLength(1);
    expect(bareNpx("npx -- vitest")).toHaveLength(1);
    expect(bareNpx("npm exec vitest")).toHaveLength(1);
    expect(bareNpx("npm  x biome")).toHaveLength(1);
    expect(bareNpx("npx --no vitest run x.test.ts")).toEqual([]);
    expect(bareNpx("npx --no -- vitest --version")).toEqual([]);
    expect(bareNpx("npm exec --no vitest")).toEqual([]);
    expect(bareNpx("tools run with `npx --no`, never a bare one")).toEqual([]);
    expect(bareNpx("never a bare `npx`, and npx's cache")).toEqual([]);
    expect(bareNpx("pnpx foo, my-npx foo, npm run lint")).toEqual([]);
    expect(bareNpx("npx")).toEqual([]);
  });

  it("no file git tracks runs a tool with a bare npx", () => {
    const files = trackedFiles();
    expect(files.length).toBeGreaterThan(100);
    const found: string[] = [];
    for (const f of files) {
      let text: string;
      try {
        text = readFileSync(join(ROOT, f), "utf8");
      } catch {
        continue; // listed by git but not in this checkout (deleted, not yet committed)
      }
      if (text.includes("\0")) continue; // binary
      for (const hit of bareNpx(text)) found.push(`${f}:${hit}`);
    }
    expect(
      found,
      "Run the tool through an npm script, or with `npx --no <tool>`, which runs only what npm ci installed (CLAUDE.md, Rules for every session).",
    ).toEqual([]);
  });
});
