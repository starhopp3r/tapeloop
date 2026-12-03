// No test leaves files in the system's temporary folder (owner's rule, 2026-12-03, after
// art-timing.test.ts was found leaving three folders behind on every run).
//
// The global setup (home-guard.global.ts) gives the whole run a temporary folder of its own inside
// the system's: TMPDIR, TMP and TEMP name it, so `os.tmpdir()` in every test process, and every
// program a test starts, writes there. Nothing else on the machine does, so after the run anything
// still in it was left by a test: the run fails and names each one (tempLeftovers). The folder is
// removed either way.
//
// The same holds for ~/.cache/tapeloop-tests (owner's rule, same day), where tests put what Docker
// must be able to mount and the throwaway homes live: in the run's throwaway home, the folder a test
// sees as ~/.cache/tapeloop-tests must be empty at the end (THROWAWAY_CACHE), and in the real home,
// nothing may be added there but the run's own throwaway home (homesLeftovers).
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
export function tempLeftovers(dir: string, only: (name: string) => boolean = () => true): string[] {
  let names: string[];
  try {
    names = readdirSync(dir).filter(only);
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

/** The failure message for leftovers in `where`, or undefined when there are none. */
export function leftoversMessage(
  left: string[],
  where = "the temporary folder",
): string | undefined {
  if (left.length === 0) return undefined;
  return `Tests left ${left.length} ${left.length === 1 ? "entry" : "entries"} in ${where} (scripts/test/temp-guard.ts). Remove what a test makes there when it ends, also when it fails (onTestFinished, afterEach or afterAll):\n${left.join("\n")}`;
}

/** The folder a test sees as ~/.cache/tapeloop-tests, inside the run's throwaway home. */
export const THROWAWAY_CACHE = [".cache", "tapeloop-tests"] as const;

/** A run's throwaway home in the real ~/.cache/tapeloop-tests (home-guard.global.ts makes them). */
export const RUN_HOME = /^h-[A-Za-z0-9]{6}$/;

/**
 * What a run added to the real ~/.cache/tapeloop-tests (`homes`), once its own throwaway home
 * (`own`) has been removed: every entry that was not there before it (`before`), and its own home if
 * something wrote it again; never another run's home, made while this one ran (each run removes and
 * checks its own).
 */
export function homesLeftovers(homes: string, before: ReadonlySet<string>, own: string): string[] {
  return tempLeftovers(homes, (n) => !before.has(n) && (n === own || !RUN_HOME.test(n)));
}

/** Removes the run's temporary folder and everything in it. */
export function removeRunTemp(dir: string): void {
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
