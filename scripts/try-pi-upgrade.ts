// Runs the pi-upgrade-gate suite against another Pi release, without touching this checkout: a
// throwaway git worktree gets the release pinned as README "Updating Pi" says (data/versions.json,
// packages/cli/package.json, npm install), is built, and runs `vitest --project pi-upgrade-gate`.
// The weekly report (.github/workflows/upstream.yml) runs it for a new Pi release, so the issue
// says whether the upgrade looks routine before anyone starts (ADR 0011).
//
// Usage: node scripts/try-pi-upgrade.ts <version> [--out <file.json>]
// Needs git, npm and the network. Prints a PiGateResult (scripts/upstream-report.ts) as JSON.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { PiGateResult } from "./upstream-report.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** Vitest's JSON report, as far as the result needs it. */
interface VitestJson {
  success?: boolean;
  numTotalTests: number;
  numFailedTests: number;
  numFailedTestSuites?: number;
  testResults: {
    name?: string;
    status?: string;
    assertionResults: { fullName?: string; title: string; status: string }[];
  }[];
}

/** The result from vitest's JSON report. */
export function gateResultFrom(json: VitestJson, version: string, seconds: number): PiGateResult {
  const failed = json.testResults.flatMap((f) => {
    const bad = f.assertionResults.filter((a) => a.status === "failed").map((a) => a.title);
    if (bad.length > 0) return bad;
    return f.status === "failed" ? [f.name ?? "failed test suite"] : [];
  });
  return {
    version,
    passed:
      json.success !== false &&
      (json.numFailedTestSuites ?? 0) === 0 &&
      json.numFailedTests === 0 &&
      failed.length === 0 &&
      json.numTotalTests > 0,
    tests: json.numTotalTests,
    failed,
    seconds,
  };
}

/** Pins `version` in a checkout's files as README "Updating Pi" does. */
export function pinPi(
  versionsJson: string,
  cliPackageJson: string,
  pin: { version: string; commit: string; integrity: string; date: string },
): { versions: string; cli: string } {
  const v = JSON.parse(versionsJson) as { pi: Record<string, string> };
  v.pi = {
    ...v.pi,
    version: pin.version,
    tag: `v${pin.version}`,
    commit: pin.commit,
    integrity: pin.integrity,
    verified: pin.date,
  };
  const cli = JSON.parse(cliPackageJson) as { dependencies: Record<string, string> };
  cli.dependencies["@earendil-works/pi-coding-agent"] = pin.version;
  return {
    versions: `${JSON.stringify(v, null, 2)}\n`,
    cli: `${JSON.stringify(cli, null, 2)}\n`,
  };
}

function run(cmd: string, args: string[], cwd: string): string {
  return execFileSync(cmd, args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 64 * 1024 * 1024,
    timeout: 600_000,
    shell: process.platform === "win32" && (cmd === "npm" || cmd === "npx"),
  });
}

export async function tryPiUpgrade(version: string): Promise<PiGateResult> {
  const started = Date.now();
  const seconds = () => (Date.now() - started) / 1000;
  const name = "@earendil-works/pi-coding-agent";
  const meta = JSON.parse(
    run("npm", ["view", `${name}@${version}`, "dist.integrity", "--json"], ROOT),
  ) as string;
  const tag = run(
    "git",
    ["ls-remote", "https://github.com/earendil-works/pi", `refs/tags/v${version}`],
    ROOT,
  );
  const commit = /^([0-9a-f]{40})\s/.exec(tag)?.[1];
  if (!commit)
    return {
      version,
      passed: false,
      tests: 0,
      failed: [],
      seconds: seconds(),
      error: `no tag v${version} in earendil-works/pi`,
    };
  const dir = mkdtempSync(join(tmpdir(), "tapeloop-try-pi-"));
  const tree = join(dir, "tree");
  try {
    run("git", ["worktree", "add", "--detach", tree, "HEAD"], ROOT);
    const pinned = pinPi(
      readFileSync(join(tree, "data/versions.json"), "utf8"),
      readFileSync(join(tree, "packages/cli/package.json"), "utf8"),
      { version, commit, integrity: meta, date: new Date().toISOString().slice(0, 10) },
    );
    writeFileSync(join(tree, "data/versions.json"), pinned.versions);
    writeFileSync(join(tree, "packages/cli/package.json"), pinned.cli);
    run("npm", ["install", "--no-audit", "--no-fund"], tree);
    run("npm", ["run", "build"], tree);
    const report = join(dir, "gate.json");
    try {
      run(
        "npx",
        [
          "--no",
          "vitest",
          "run",
          "--project",
          "pi-upgrade-gate",
          "--reporter=json",
          `--outputFile=${report}`,
        ],
        tree,
      );
    } catch {
      // A failing suite exits non-zero; the JSON report says which tests.
    }
    return gateResultFrom(
      JSON.parse(readFileSync(report, "utf8")) as VitestJson,
      version,
      seconds(),
    );
  } catch (e) {
    const message = (e instanceof Error ? e.message.split("\n")[0] : undefined) ?? String(e);
    return { version, passed: false, tests: 0, failed: [], seconds: seconds(), error: message };
  } finally {
    try {
      run("git", ["worktree", "remove", "--force", tree], ROOT);
    } catch {
      // Removed below with the directory; `git worktree prune` tidies the record.
    }
    rmSync(dir, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const version = args[0];
  if (!version || !/^\d+\.\d+\.\d+$/.test(version)) {
    process.stderr.write("Usage: node scripts/try-pi-upgrade.ts <version> [--out <file.json>]\n");
    process.exit(2);
  }
  const result = await tryPiUpgrade(version);
  const text = `${JSON.stringify(result, null, 2)}\n`;
  const out = args.includes("--out") ? args[args.indexOf("--out") + 1] : undefined;
  if (out) writeFileSync(out, text);
  process.stdout.write(text);
}
