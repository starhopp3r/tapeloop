// The release workflow retries a failed test up to twice (2026-11-30), only to tell a flaky test from
// a failing one: since 2026-12-05 a test that passed only on a retry is named and fails the run
// (scripts/test/flaky-reporter.ts). Pull requests' CI and local runs do not retry.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "..", "..");

describe("retries are for the release workflow only", () => {
  it("the release workflow sets TAPELOOP_TEST_RETRY for the unit and integration runs", () => {
    const wf = readFileSync(join(ROOT, ".github", "workflows", "release.yml"), "utf8");
    expect(wf.match(/TAPELOOP_TEST_RETRY: "2"/g)).toHaveLength(2);
  });

  it("CI does not set it, and the config reads it with 0 as the default", async () => {
    const ci = readFileSync(join(ROOT, ".github", "workflows", "ci.yml"), "utf8");
    expect(ci).not.toContain("TAPELOOP_TEST_RETRY");
    const config = readFileSync(join(ROOT, "vitest.config.ts"), "utf8");
    expect(config).toContain("Number(process.env.TAPELOOP_TEST_RETRY) || 0");
    expect(config.match(/retry: RETRY/g)).toHaveLength(3);
  });

  it("every run names a test that passed only on a retry and fails, through the flaky reporter", () => {
    const config = readFileSync(join(ROOT, "vitest.config.ts"), "utf8");
    expect(config).toContain('reporters: ["default", "./scripts/test/flaky-reporter.ts"]');
  });
});
