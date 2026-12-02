// Trying a Pi release against the pi-upgrade-gate suite (scripts/try-pi-upgrade.ts): the pinning
// and the reading of vitest's report, and, with TAPELOOP_INTEGRATION=network, a real try of the
// pinned release in a throwaway worktree.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { integrationEnabled } from "../../packages/shared/src/integration.ts";
import { gateResultFrom, pinPi, tryPiUpgrade } from "../try-pi-upgrade.ts";

const versions = readFileSync(new URL("../../data/versions.json", import.meta.url), "utf8");
const cli = readFileSync(new URL("../../packages/cli/package.json", import.meta.url), "utf8");

describe("trying a Pi release", () => {
  it("pins it as README, 'Updating Pi', says, in the copy's files only", () => {
    const pin = {
      version: "9.9.9",
      commit: "c".repeat(40),
      integrity: "sha512-x",
      date: "2026-11-27",
    };
    const out = pinPi(versions, cli, pin);
    expect(JSON.parse(out.versions).pi).toMatchObject({
      package: "@earendil-works/pi-coding-agent",
      version: "9.9.9",
      tag: "v9.9.9",
      commit: "c".repeat(40),
      integrity: "sha512-x",
    });
    expect(JSON.parse(out.cli).dependencies["@earendil-works/pi-coding-agent"]).toBe("9.9.9");
    // Everything else in the pins file is kept.
    expect(JSON.parse(out.versions).templates).toEqual(JSON.parse(versions).templates);
  });

  it("reads vitest's JSON report: how many tests, which failed", () => {
    const json = {
      numTotalTests: 3,
      numFailedTests: 1,
      testResults: [
        {
          assertionResults: [
            { title: "what a clean exit relies on", status: "failed" },
            { title: "startup listing", status: "passed" },
          ],
        },
        { assertionResults: [{ title: "no-model", status: "passed" }] },
      ],
    };
    expect(gateResultFrom(json, "1.7.0", 90)).toEqual({
      version: "1.7.0",
      passed: false,
      tests: 3,
      failed: ["what a clean exit relies on"],
      seconds: 90,
    });
    expect(gateResultFrom({ ...json, numFailedTests: 0, testResults: [] }, "1.7.0", 1).passed).toBe(
      true,
    );
    expect(
      gateResultFrom({ numTotalTests: 0, numFailedTests: 0, testResults: [] }, "1.7.0", 1).passed,
    ).toBe(false);
    // A suite that crashes on import has numFailedTests === 0 but success === false / failed suite.
    const crashedSuite = gateResultFrom(
      {
        success: false,
        numTotalTests: 50,
        numFailedTests: 0,
        numFailedTestSuites: 1,
        testResults: [
          {
            name: "/repo/packages/cli/test/broken.test.ts",
            status: "failed",
            assertionResults: [],
          },
        ],
      },
      "1.7.0",
      12,
    );
    expect(crashedSuite.passed).toBe(false);
    expect(crashedSuite.failed).toEqual(["/repo/packages/cli/test/broken.test.ts"]);
  });

  it.skipIf(!integrationEnabled("network"))(
    "passes against the pinned release, in a worktree it removes afterwards",
    async () => {
      const pinned = JSON.parse(versions).pi.version as string;
      const r = await tryPiUpgrade(pinned);
      expect(r.error).toBeUndefined();
      expect(r.failed).toEqual([]);
      expect(r.passed).toBe(true);
      expect(r.tests).toBeGreaterThanOrEqual(50);
    },
    900_000,
  );
});
