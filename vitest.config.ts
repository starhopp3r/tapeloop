import { defineConfig } from "vitest/config";

const PROCESS_TIMEOUT = 60_000;

export default defineConfig({
  test: {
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
          setupFiles: ["packages/shared/test/live-clock.setup.ts"],
        },
      },
      {
        // Runs the built launcher in a throwaway HOME with an offline model.
        test: {
          name: "launcher",
          include: ["packages/cli/test/launcher/**/*.test.ts"],
          testTimeout: PROCESS_TIMEOUT,
          hookTimeout: PROCESS_TIMEOUT,
        },
      },
      {
        // Must pass before any Pi version bump.
        test: {
          name: "pi-upgrade-gate",
          include: ["packages/cli/test/pi-upgrade-gate/**/*.test.ts"],
          testTimeout: PROCESS_TIMEOUT,
          hookTimeout: PROCESS_TIMEOUT,
        },
      },
    ],
  },
});
