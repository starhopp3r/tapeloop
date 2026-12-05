// The flaky reporter's fixture run: retries from FLAKY_RETRY, the reporter under test.
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["once.fixture.ts"],
    retry: Number(process.env.FLAKY_RETRY) || 0,
    reporters: ["default", "../../flaky-reporter.ts"],
  },
});
