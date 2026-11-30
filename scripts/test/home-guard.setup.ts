// Vitest's per-file setup (home-guard.ts): refuses, in this test process, every write under the real
// home outside the toolchain and the throwaway homes. The global setup has already made HOME a
// throwaway home; this checks it did.
import { homedir } from "node:os";
import { installGuard, REAL_HOME_ENV, realHome } from "./home-guard.ts";

if (!process.env[REAL_HOME_ENV] || homedir() === realHome())
  throw new Error(
    "Tests must run with the throwaway home from scripts/test/home-guard.global.ts (vitest.config.ts globalSetup).",
  );
installGuard();
