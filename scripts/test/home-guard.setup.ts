// Vitest's per-file setup (home-guard.ts): refuses, in this test process, every write under the real
// home outside the toolchain and the throwaway homes. The global setup has already made HOME a
// throwaway home; this checks it did.
import { homedir } from "node:os";
import { join } from "node:path";
import { installGuard, REAL_HOME_ENV, realHome } from "./home-guard.ts";

if (!process.env[REAL_HOME_ENV] || homedir() === realHome())
  throw new Error(
    "Tests must run with the throwaway home from scripts/test/home-guard.global.ts (vitest.config.ts globalSetup).",
  );
installGuard();

// Pi turns on Node's compile cache, by default <tmp>/node-compile-cache, kept across runs on purpose.
// For the programs a test starts it goes into the throwaway home, removed with it
// (scripts/test/temp-guard.ts). Set here, in the test process after it started, so the test
// processes themselves do not turn the cache on and write it as they exit.
process.env.NODE_COMPILE_CACHE = join(homedir(), ".cache", "node-compile-cache");
