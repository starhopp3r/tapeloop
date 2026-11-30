// A test that fails only under load must not block a release (2026-11-30): the release workflow
// retries tests up to twice; pull requests' CI and local runs do not, so a flaky test still shows.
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
});
