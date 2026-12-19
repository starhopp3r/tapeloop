// Vitest's global setup (home-guard.ts): one throwaway HOME for the whole run, with the integration
// tests' tools linked in; after the run, the real home's TapeLoop files compared by metadata. It also
// gives the run a temporary folder of its own and fails the run when a test left anything in it
// (temp-guard.ts).
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { homesDir, LINKED, REAL_HOME_ENV, realHomeChanges, snapshot } from "./home-guard.ts";
import {
  homesLeftovers,
  LAUNCHED,
  launchedLeftovers,
  leftoversMessage,
  REAL_TEMP_ENV,
  removeRunTemp,
  runTempDir,
  TEMP_ENV,
  THROWAWAY_CACHE,
  tempLeftovers,
} from "./temp-guard.ts";

export default function setup(): () => void {
  const real = process.env[REAL_HOME_ENV] ?? homedir();
  mkdirSync(homesDir(real), { recursive: true });
  const homesBefore = new Set(readdirSync(homesDir(real)));
  // Short, so paths under it stay readable in dialogs.
  const home = mkdtempSync(join(homesDir(real), "h-"));
  for (const parts of LINKED) {
    const target = join(real, ...parts);
    if (!existsSync(target)) continue;
    const link = join(home, ...parts);
    mkdirSync(dirname(link), { recursive: true });
    if (process.platform === "win32") {
      let isDir = false;
      try {
        isDir = statSync(target).isDirectory();
      } catch {
        // Default to file link if stat fails.
      }
      if (isDir) {
        symlinkSync(target, link, "junction");
      } else {
        try {
          symlinkSync(target, link, "file");
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code === "EPERM") copyFileSync(target, link);
          else throw err;
        }
      }
    } else {
      symlinkSync(target, link);
    }
  }
  const before = snapshot(real);
  const prevUserProfile = process.env.USERPROFILE;
  process.env[REAL_HOME_ENV] = real;
  process.env.HOME = home;
  process.env.USERPROFILE = home;
  const systemTemp = process.env[REAL_TEMP_ENV] ?? tmpdir();
  const temp = runTempDir(systemTemp);
  const tempBefore = Object.fromEntries(TEMP_ENV.map((k) => [k, process.env[k]]));
  process.env[REAL_TEMP_ENV] = systemTemp;
  for (const k of TEMP_ENV) process.env[k] = temp;
  return () => {
    for (const k of TEMP_ENV) {
      const v = tempBefore[k];
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    const left = tempLeftovers(temp, (n) => n !== LAUNCHED);
    const leftByLaunched = launchedLeftovers(temp);
    removeRunTemp(temp);
    const leftInCache = tempLeftovers(join(home, ...THROWAWAY_CACHE));
    process.env.HOME = real;
    if (prevUserProfile === undefined) delete process.env.USERPROFILE;
    else process.env.USERPROFILE = prevUserProfile;
    // The links go first, one by one, so removing the throwaway home can never reach what they
    // point to (the toolchain, Docker's and gh's settings).
    for (const parts of LINKED) {
      const link = join(home, ...parts);
      try {
        if (lstatSync(link).isSymbolicLink()) rmSync(link, { force: true });
      } catch {
        // not linked
      }
    }
    rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    const leftInHomes = homesLeftovers(homesDir(real), homesBefore, basename(home));
    const changes = realHomeChanges(before, snapshot(real));
    if (changes.length > 0)
      throw new Error(
        `The test run changed the real home directory's TapeLoop files (compared by metadata only; scripts/test/home-guard.ts):\n${changes.join("\n")}`,
      );
    const why = [
      leftoversMessage(left),
      leftoversMessage(
        leftByLaunched,
        "the temporary folder of the TapeLoop processes tests start",
      ),
      leftoversMessage(leftInCache, "~/.cache/tapeloop-tests in the throwaway home"),
      leftoversMessage(leftInHomes, `the real ${homesDir(real)}`),
    ].filter(Boolean);
    if (why.length > 0) throw new Error(why.join("\n\n"));
  };
}
