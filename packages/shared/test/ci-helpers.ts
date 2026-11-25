// A fake gh for CI tests that answers from the recorded scratch-repository fixtures
// (fixtures/ci/scratch/README.md). Anything it does not know fails the test loudly.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { defaultRunner, type Runner, type RunResult } from "../src/index.ts";

export const CI_FIX = fileURLToPath(new URL("./fixtures/ci/", import.meta.url));
export const SCRATCH = "starhopp3r/tapeloop-scratch-2026-11-24";
export const SHA_PASS = "4528a85551123b501b6b12248b18e9f094226ec4";
export const SHA_INIT = "09f94da5b2ea3ab7783b2dfd8faec8c480cdaed0";
/** The repository the github integration test reads (fixtures in fixtures/ci/e2e/). */
export const E2E_REPO = "starhopp3r/tapeloop-e2e-fallback-2026-11-25";
export const SHA_E2E = "ca2d2ab91f1752960cc3470835c93026ea232187";
export const E2E_FIX = fileURLToPath(new URL("./fixtures/ci/e2e/", import.meta.url));

export function ciFixture(path: string): string {
  return readFileSync(join(CI_FIX, path), "utf8");
}

export function ciJson<T>(path: string): T {
  return JSON.parse(ciFixture(path)) as T;
}

/** A recorded failing gh command. */
export function recordedError(name: string): RunResult {
  const r = ciJson<{ code: number; stdout: string; stderr: string }>(`scratch/errors/${name}.json`);
  return { code: r.code, stdout: r.stdout, stderr: r.stderr };
}

const ok = (stdout: string): RunResult => ({ code: 0, stdout, stderr: "" });

/** Log fixture by job id. */
const LOGS: Record<string, string> = {
  "138023432830": "scratch/logs/viewer-45268172601-1-pages-not-enabled.failed.log",
  "138133888846": "scratch/logs/viewer-45268172601-2-duplicate-artifact.failed.log",
  "138140425377": "scratch/logs/viewer-45302743508-1-missing-artifact.failed.log",
  "138020540092": "scratch/logs/gds-45268169723-1-info-yaml.failed.log",
  "138020550939": "scratch/logs/docs-45268172920-1.failed.log",
};

/** Latest attempt per run, as GitHub's `…/runs/<id>/jobs` returns. */
const LATEST: Record<string, string> = {
  "45268172601": "scratch/jobs/45268172601-latest.json",
  "45302743508": "scratch/jobs/45302743508-1.json",
  "45304198237": "scratch/jobs/45304198237-1.json",
  "45268169723": "scratch/jobs/45268169723-1.json",
  "45268172920": "scratch/jobs/45268172920-1.json",
  "45268172721": "scratch/jobs/45268172721-1.json",
  "45268170022": "scratch/jobs/45268170022-1.json",
  "45268169809": "scratch/jobs/45268169809-1.json",
};

export interface FakeGhOptions {
  /** Extra answers, tried first: return undefined to fall through. */
  override?: (args: string[]) => RunResult | undefined;
  /** Answer `repos/<repo>/pages` with 404. */
  pagesMissing?: boolean;
}

/** gh backed by the fixtures; git and everything else run for real. */
export function scratchGh(options: FakeGhOptions = {}) {
  const calls: string[][] = [];
  const run: Runner = async (command, args, opts) => {
    if (command !== "gh") return defaultRunner(command, args, opts);
    calls.push(args);
    const over = options.override?.(args);
    if (over) return over;
    if (args[0] === "api") {
      const path = args[1] as string;
      const prefix = `repos/${SCRATCH}/`;
      const rest = path.startsWith(prefix) ? path.slice(prefix.length) : path;
      let m = /^actions\/runs\?head_sha=([0-9a-f]{40})&per_page=100$/.exec(rest);
      if (m) {
        if (m[1] === SHA_PASS) return ok(ciFixture("scratch/runs/4528a85.json"));
        if (m[1] === SHA_INIT) return ok(ciFixture("scratch/runs/09f94da.json"));
        return ok(ciFixture("scratch/runs/no-runs.json"));
      }
      m = /^actions\/runs\/(\d+)\/jobs\?per_page=100$/.exec(rest);
      if (m && LATEST[m[1] as string]) return ok(ciFixture(LATEST[m[1] as string] as string));
      m = /^actions\/runs\/(\d+)\/attempts\/(\d+)\/jobs\?per_page=100$/.exec(rest);
      if (m) return ok(ciFixture(`scratch/jobs/${m[1]}-${m[2]}.json`));
      m = /^actions\/runs\/(\d+)\/artifacts\?per_page=100$/.exec(rest);
      if (m) return ok(ciFixture(`scratch/artifacts/${m[1]}.json`));
      if (rest === `repos/${SCRATCH}` || path === `repos/${SCRATCH}`) {
        return ok(ciFixture("scratch/repo/repo.json"));
      }
      if (rest === "actions/permissions")
        return ok(ciFixture("scratch/repo/actions-permissions.json"));
      if (rest === "pages") {
        return options.pagesMissing
          ? recordedError("pages-not-found")
          : ok(ciFixture("scratch/repo/pages.json"));
      }
    }
    if (args[0] === "run" && args[1] === "view" && args.includes("--log-failed")) {
      const job = args[args.indexOf("--job") + 1] as string;
      const log = LOGS[job];
      if (log) return ok(ciFixture(log));
      return ok("");
    }
    return { code: 1, stdout: "", stderr: `fake gh: unexpected gh ${args.join(" ")}` };
  };
  return { run, calls };
}
