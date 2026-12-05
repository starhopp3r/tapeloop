import { availableParallelism } from "node:os";
import { defineConfig } from "vitest/config";
import { testWorkers } from "./scripts/test/workers.ts";

const PROCESS_TIMEOUT = 60_000;

/**
 * Retries for the release workflow only (TAPELOOP_TEST_RETRY=2 there): a test that failed only under
 * the runner's load passes on a retry and cannot block a release, while a real failure fails every
 * try. Pull requests' CI and local runs keep 0, so a flaky test still shows there.
 */
const RETRY = Math.max(0, Math.min(3, Number(process.env.TAPELOOP_TEST_RETRY) || 0));

const WORKERS = testWorkers(process.env, availableParallelism());

// Every test runs in a throwaway home, and no test may write the real one (scripts/test/home-guard.ts).
const HOME_GUARD = "scripts/test/home-guard.setup.ts";

export default defineConfig({
  test: {
    globalSetup: ["scripts/test/home-guard.global.ts"],
    // At most 4 test files at once locally, TAPELOOP_TEST_WORKERS to change it; CI keeps Vitest's
    // default (scripts/test/workers.ts).
    ...(WORKERS === undefined ? {} : { maxWorkers: WORKERS }),
    // A test that passed only on a retry is named and fails the run (scripts/test/flaky-reporter.ts).
    reporters: ["default", "./scripts/test/flaky-reporter.ts"],
    projects: [
      {
        test: {
          name: "unit",
          retry: RETRY,
          include: [
            "packages/shared/test/**/*.test.ts",
            "packages/cli/test/unit/**/*.test.ts",
            "packages/tapeloop-pack/test/**/*.test.ts",
            "scripts/test/**/*.test.ts",
          ],
          setupFiles: [HOME_GUARD, "packages/shared/test/live-clock.setup.ts"],
        },
      },
      {
        // Runs the built launcher in a throwaway HOME with an offline model.
        test: {
          name: "launcher",
          retry: RETRY,
          include: ["packages/cli/test/launcher/**/*.test.ts"],
          setupFiles: [HOME_GUARD],
          testTimeout: PROCESS_TIMEOUT,
          hookTimeout: PROCESS_TIMEOUT,
        },
      },
      {
        // Must pass before any Pi version bump.
        test: {
          name: "pi-upgrade-gate",
          retry: RETRY,
          include: ["packages/cli/test/pi-upgrade-gate/**/*.test.ts"],
          setupFiles: [HOME_GUARD],
          testTimeout: PROCESS_TIMEOUT,
          hookTimeout: PROCESS_TIMEOUT,
        },
      },
    ],
  },
});
