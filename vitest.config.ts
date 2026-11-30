import { defineConfig } from "vitest/config";

const PROCESS_TIMEOUT = 60_000;

// Every test runs in a throwaway home, and no test may write the real one (scripts/test/home-guard.ts).
const HOME_GUARD = "scripts/test/home-guard.setup.ts";

export default defineConfig({
  test: {
    globalSetup: ["scripts/test/home-guard.global.ts"],
    projects: [
      {
        test: {
          name: "unit",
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
          include: ["packages/cli/test/pi-upgrade-gate/**/*.test.ts"],
          setupFiles: [HOME_GUARD],
          testTimeout: PROCESS_TIMEOUT,
          hookTimeout: PROCESS_TIMEOUT,
        },
      },
    ],
  },
});
