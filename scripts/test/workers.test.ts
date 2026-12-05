// Local runs use at most 4 workers; CI keeps Vitest's default; TAPELOOP_TEST_WORKERS changes it
// (scripts/test/workers.ts, owner's decision 2026-12-06).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { LOCAL_WORKER_CAP, testWorkers } from "./workers.ts";

const ROOT = join(import.meta.dirname, "..", "..");

describe("how many test files run at once", () => {
  it("caps local runs at 4, and never goes above Vitest's own default of one fewer than the cores", () => {
    expect(LOCAL_WORKER_CAP).toBe(4);
    expect(testWorkers({}, 8)).toBe(4);
    expect(testWorkers({}, 16)).toBe(4);
    expect(testWorkers({}, 4)).toBe(3);
    expect(testWorkers({}, 2)).toBe(1);
    expect(testWorkers({}, 1)).toBe(1);
  });

  it("keeps Vitest's default in CI", () => {
    expect(testWorkers({ CI: "true" }, 8)).toBeUndefined();
  });

  it("takes TAPELOOP_TEST_WORKERS as a whole number or a percentage, locally and in CI", () => {
    expect(testWorkers({ TAPELOOP_TEST_WORKERS: "7" }, 8)).toBe(7);
    expect(testWorkers({ TAPELOOP_TEST_WORKERS: " 2 " }, 8)).toBe(2);
    expect(testWorkers({ TAPELOOP_TEST_WORKERS: "50%" }, 8)).toBe("50%");
    expect(testWorkers({ TAPELOOP_TEST_WORKERS: "2", CI: "true" }, 8)).toBe(2);
    expect(testWorkers({ TAPELOOP_TEST_WORKERS: "" }, 8)).toBe(4);
  });

  it("refuses a setting it cannot read, saying what it takes", () => {
    for (const bad of ["0", "-1", "four", "1.5", "0%", "abc%"])
      expect(() => testWorkers({ TAPELOOP_TEST_WORKERS: bad }, 8)).toThrow(
        /TAPELOOP_TEST_WORKERS must be a whole number above 0 or a percentage/,
      );
  });

  it("vitest.config.ts uses it, and CI does not set it", () => {
    const config = readFileSync(join(ROOT, "vitest.config.ts"), "utf8");
    expect(config).toContain("const WORKERS = testWorkers(process.env, availableParallelism());");
    expect(config).toContain("...(WORKERS === undefined ? {} : { maxWorkers: WORKERS }),");
    const ci = readFileSync(join(ROOT, ".github", "workflows", "ci.yml"), "utf8");
    expect(ci).not.toContain("TAPELOOP_TEST_WORKERS");
  });
});
