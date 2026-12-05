// A test that passed only on a retry is flaky, not passing (owner's rule, 2026-12-05): the reporter
// names it and fails the run. Checked on its own and in a child Vitest running a test that fails the
// first time and passes after (fixtures/flaky/).
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { flakyReport } from "./flaky-reporter.ts";

const ROOT = join(import.meta.dirname, "..", "..");
const FIXTURE = join(import.meta.dirname, "fixtures", "flaky");

describe("the report", () => {
  it("names each flaky test with its file and retries, and says nothing when there is none", () => {
    expect(flakyReport([])).toEqual([]);
    const lines = flakyReport([
      { module: "packages/cli/test/launcher/chip-art-live.test.ts", name: "a > b", retries: 1 },
      { module: "scripts/test/x.test.ts", name: "c", retries: 2 },
    ]);
    expect(lines[0]).toMatch(
      /^2 flaky tests: failed, then passed on a retry\. A flaky test is not a pass/,
    );
    expect(lines.slice(1)).toEqual([
      "  FLAKY packages/cli/test/launcher/chip-art-live.test.ts > a > b (passed after 1 retry)",
      "  FLAKY scripts/test/x.test.ts > c (passed after 2 retries)",
    ]);
  });
});

describe("in a real run", () => {
  let mark = "";
  afterEach(() => rmSync(mark, { recursive: true, force: true }));

  /** Runs the fixture in a child Vitest; its output and exit status. */
  function run(retry: number, env: Record<string, string> = {}): { out: string; code: number } {
    mark = mkdtempSync(join(tmpdir(), "flaky-"));
    try {
      const out = execFileSync(
        process.execPath,
        [join(ROOT, "node_modules", "vitest", "vitest.mjs"), "run", "--root", FIXTURE],
        {
          cwd: ROOT,
          encoding: "utf8",
          env: { ...process.env, FLAKY_MARK: mark, FLAKY_RETRY: String(retry), ...env },
          stdio: ["ignore", "pipe", "pipe"],
          timeout: 120_000,
        },
      );
      return { out, code: 0 };
    } catch (e) {
      const err = e as { stdout?: string; status?: number };
      return { out: err.stdout ?? "", code: err.status ?? -1 };
    }
  }

  it("a test that passed only on a retry is named and fails the run, in GitHub's summary too", {
    timeout: 240_000,
  }, () => {
    const summary = join(mkdtempSync(join(tmpdir(), "flaky-summary-")), "summary.md");
    try {
      const r = run(1, { GITHUB_STEP_SUMMARY: summary, GITHUB_ACTIONS: "true" });
      expect(r.code).toBe(1);
      expect(r.out).toContain(
        "FLAKY once.fixture.ts > a group > fails the first time only (passed after 1 retry)",
      );
      expect(r.out).toContain(
        "::error title=Flaky test::FLAKY once.fixture.ts > a group > fails the first time only",
      );
      expect(r.out).not.toContain("always passes (passed after");
      expect(readFileSync(summary, "utf8")).toContain("### Flaky tests");
    } finally {
      rmSync(join(summary, ".."), { recursive: true, force: true });
    }
  });

  it("without retries the failure shows as a failure; a clean run passes and names nothing", {
    timeout: 240_000,
  }, () => {
    const failed = run(0);
    expect(failed.code).toBe(1);
    expect(failed.out).not.toContain("FLAKY");
    // The second run in the same folder passes the first time: nothing flaky, exit 0.
    writeFileSync(join(mark, "tried"), "x");
    expect(existsSync(join(mark, "tried"))).toBe(true);
    const r = execFileSync(
      process.execPath,
      [join(ROOT, "node_modules", "vitest", "vitest.mjs"), "run", "--root", FIXTURE],
      {
        cwd: ROOT,
        encoding: "utf8",
        env: { ...process.env, FLAKY_MARK: mark, FLAKY_RETRY: "1" },
        timeout: 120_000,
      },
    );
    expect(r).not.toContain("FLAKY");
  });
});
