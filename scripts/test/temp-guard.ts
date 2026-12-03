// No test leaves files in the system's temporary folder (owner's rule, 2026-12-03, after
// art-timing.test.ts was found leaving three folders behind on every run).
//
// The global setup (home-guard.global.ts) gives the whole run a temporary folder of its own inside
// the system's: TMPDIR, TMP and TEMP name it, so `os.tmpdir()` in every test process, and every
// program a test starts, writes there. Nothing else on the machine does, so after the run anything
// still in it was left by a test: the run fails and names each one (tempLeftovers). The folder is
// removed either way.
import { mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";

/** The environment variables that name the temporary folder (Node reads TMPDIR, Windows the others). */
export const TEMP_ENV = ["TMPDIR", "TMP", "TEMP"] as const;

/** The system's temporary folder before the run replaced it. */
export const REAL_TEMP_ENV = "TAPELOOP_TEST_REAL_TMPDIR";

/**
 * Makes the run's temporary folder inside `systemTemp`. Short, as the throwaway homes are: the
 * launcher tests show paths under it in a terminal of fixed width.
 */
export function runTempDir(systemTemp: string): string {
  return mkdtempSync(join(systemTemp, "t-"));
}

/**
 * What a run left in its temporary folder, as lines naming each entry (sorted) and, for a folder, up
 * to three of the files in it, which usually say which test made it.
 */
export function tempLeftovers(dir: string): string[] {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  return names.sort().map((n) => {
    const p = join(dir, n);
    let inside: string[] = [];
    try {
      inside = readdirSync(p, { recursive: true, encoding: "utf8" })
        .filter((f) => !statSync(join(p, f)).isDirectory())
        .sort()
        .slice(0, 3);
    } catch {
      // a file, or gone
    }
    return inside.length > 0 ? `${p} (${inside.join(", ")}${inside.length === 3 ? ", …" : ""})` : p;
  });
}

/** The failure message for leftovers, or undefined when there are none. */
export function leftoversMessage(left: string[]): string | undefined {
  if (left.length === 0) return undefined;
  return `Tests left ${left.length} ${left.length === 1 ? "entry" : "entries"} in the temporary folder (scripts/test/temp-guard.ts). Remove what a test makes there when it ends, also when it fails (onTestFinished, afterEach or afterAll):\n${left.join("\n")}`;
}

/** Removes the run's temporary folder and everything in it. */
export function removeRunTemp(dir: string): void {
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
