// Merges a pull request only when every one of its checks has passed (AGENTS.md, "Rules for every
// session": a pull request is merged only through this script). It waits while any check is still
// running or has not been reported yet, re-reading them until they are all done or the time is up;
// it refuses when any check failed, was cancelled or skipped, when a required check never appeared,
// or when the time ran out; and it merges exactly the head commit whose checks it read, with gh's
// --match-head-commit, so a push in between cannot slip through. (Owner's rule, 2026-12-05, after
// #48 was merged with its CI failing because a merge command ran after printing the checks.)
//
// Usage: node scripts/merge-pr.ts <number> --body <text> [--head <sha>] [--timeout <minutes>]
//        [--interval <seconds>]
//   --head      the commit you tested locally; refused when the pull request's head is another
//   --timeout   how long to wait for checks still running (default 60 minutes)
//   --interval  how often to read them again (default 30 seconds)
// Needs gh, logged in. Exits 0 when merged, 1 when refused, 2 on a usage error.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/**
 * The checks that must be present and passed on every pull request: the jobs of the CI workflow
 * (`.github/workflows/ci.yml`), which runs once for the push and once for the pull request. A test
 * keeps this list equal to the workflow's jobs. Branch protection on main requires the same names.
 */
export const REQUIRED_CHECKS = [
  "check-and-test",
  "check-and-test-macos",
  "check-and-test-windows",
] as const;

/** One check as `gh pr checks --json name,bucket,state,workflow,event` gives it. */
export interface Check {
  name: string;
  bucket: string;
  state?: string;
  workflow?: string;
  event?: string;
}

export type Verdict =
  | { kind: "pass" }
  | { kind: "wait"; reason: string }
  | { kind: "refuse"; reason: string };

/**
 * What a set of checks says, read once: refuse at the first check that failed, was cancelled or
 * skipped (only a pass counts); wait while any is pending or a required one has not appeared; pass
 * only when every check passed and every required one is among them.
 */
export function verdict(checks: readonly Check[], required: readonly string[]): Verdict {
  const bad = checks.filter((c) => c.bucket !== "pass" && c.bucket !== "pending");
  if (bad.length > 0)
    return {
      kind: "refuse",
      reason: `a check did not pass: ${bad.map((c) => `${label(c)} (${c.bucket})`).join(", ")}`,
    };
  const pending = checks.filter((c) => c.bucket === "pending");
  if (pending.length > 0)
    return { kind: "wait", reason: `still running: ${pending.map(label).join(", ")}` };
  const missing = required.filter((r) => !checks.some((c) => c.name === r));
  if (missing.length > 0)
    return { kind: "wait", reason: `not reported yet: ${missing.join(", ")}` };
  if (checks.length === 0) return { kind: "wait", reason: "no checks reported yet" };
  return { kind: "pass" };
}

function label(c: Check): string {
  return [c.workflow, c.name].filter(Boolean).join(" / ") + (c.event ? ` [${c.event}]` : "");
}

/** What the script needs from outside: gh, the clock and sleeping. Tests pass fakes. */
export interface Deps {
  gh(args: string[]): { status: number; stdout: string; stderr: string };
  now(): number;
  sleep(ms: number): Promise<void>;
  log(line: string): void;
}

export interface MergeOptions {
  pr: number;
  body: string;
  /** The commit tested locally; refused when the pull request's head is another. */
  head?: string;
  timeoutMs: number;
  intervalMs: number;
  required?: readonly string[];
}

export type MergeResult = { merged: true; head: string } | { merged: false; reason: string };

/** The pull request's head commit and state, from gh. */
function readPr(deps: Deps, pr: number): { head: string; state: string } | string {
  const r = deps.gh(["pr", "view", String(pr), "--json", "headRefOid,state"]);
  if (r.status !== 0) return `gh pr view failed: ${r.stderr.trim() || `exit ${r.status}`}`;
  try {
    const j = JSON.parse(r.stdout) as { headRefOid?: unknown; state?: unknown };
    if (typeof j.headRefOid !== "string" || !/^[0-9a-f]{40}$/.test(j.headRefOid))
      return "gh pr view gave no head commit";
    return { head: j.headRefOid, state: typeof j.state === "string" ? j.state : "" };
  } catch {
    return "gh pr view gave no JSON";
  }
}

/**
 * The checks, from gh. gh exits 8 while checks are pending and 1 when one failed, with the JSON on
 * stdout either way; with no checks at all it says "no checks reported" and gives no JSON, which is
 * an empty list here (the required checks are then missing). Anything else is an error.
 */
export function readChecks(deps: Deps, pr: number): Check[] | string {
  const r = deps.gh(["pr", "checks", String(pr), "--json", "name,bucket,state,workflow,event"]);
  const out = r.stdout.trim();
  if (out.startsWith("[")) {
    try {
      const list = JSON.parse(out) as unknown;
      if (!Array.isArray(list)) return "gh pr checks gave no list";
      return list.flatMap((c) =>
        typeof c === "object" &&
        c !== null &&
        typeof (c as Check).name === "string" &&
        typeof (c as Check).bucket === "string"
          ? [c as Check]
          : [],
      );
    } catch {
      return "gh pr checks gave broken JSON";
    }
  }
  if (/no checks reported/i.test(`${r.stderr}\n${r.stdout}`)) return [];
  return `gh pr checks failed: ${r.stderr.trim() || `exit ${r.status}`}`;
}

/** Waits for the checks, then merges the head they ran on, or says why not. */
export async function mergePr(opts: MergeOptions, deps: Deps): Promise<MergeResult> {
  const required = opts.required ?? REQUIRED_CHECKS;
  const deadline = deps.now() + opts.timeoutMs;
  let errors = 0;
  for (;;) {
    const pr = readPr(deps, opts.pr);
    if (typeof pr === "string") return { merged: false, reason: pr };
    if (pr.state !== "OPEN") return { merged: false, reason: `the pull request is ${pr.state}` };
    if (opts.head && pr.head !== opts.head)
      return {
        merged: false,
        reason: `its head is ${pr.head.slice(0, 12)}, not the tested ${opts.head.slice(0, 12)}`,
      };
    const checks = readChecks(deps, opts.pr);
    let why: string;
    if (typeof checks === "string") {
      // A failed read is not a pass; a few in a row end the wait.
      errors += 1;
      if (errors >= 3) return { merged: false, reason: checks };
      why = checks;
    } else {
      errors = 0;
      const v = verdict(checks, required);
      if (v.kind === "refuse") return { merged: false, reason: v.reason };
      if (v.kind === "pass") {
        // The head must still be the one the checks were read for.
        const again = readPr(deps, opts.pr);
        if (typeof again === "string") return { merged: false, reason: again };
        if (again.head !== pr.head) {
          deps.log(`the head moved to ${again.head.slice(0, 12)}; reading its checks`);
          continue;
        }
        for (const c of checks) deps.log(`${label(c)}: ${c.bucket}`);
        const m = deps.gh([
          "pr",
          "merge",
          String(opts.pr),
          "--merge",
          "--match-head-commit",
          pr.head,
          "--body",
          opts.body,
        ]);
        if (m.status !== 0)
          return { merged: false, reason: `gh pr merge failed: ${m.stderr.trim()}` };
        return { merged: true, head: pr.head };
      }
      why = v.reason;
    }
    if (deps.now() + opts.intervalMs > deadline)
      return { merged: false, reason: `timed out waiting: ${why}` };
    deps.log(`waiting: ${why}`);
    await deps.sleep(opts.intervalMs);
  }
}

/** The job names of the CI workflow, for the test that keeps REQUIRED_CHECKS equal to them. */
export function ciJobNames(workflow: string): string[] {
  const jobs = workflow.split(/^jobs:\s*$/m)[1] ?? "";
  return [...jobs.matchAll(/^ {2}([A-Za-z0-9_-]+):\s*$/gm)].map((m) => {
    // A job's checks are named after its `name:`, or its id when it has none.
    const rest = jobs.slice((m.index ?? 0) + m[0].length);
    const block = rest.split(/^ {2}[A-Za-z0-9_-]+:\s*$/m)[0] ?? "";
    const named = /^ {4}name:\s*["']?(.+?)["']?\s*$/m.exec(block);
    return named?.[1] ?? (m[1] as string);
  });
}

export function readCiJobNames(): string[] {
  return ciJobNames(readFileSync(resolve(ROOT, ".github/workflows/ci.yml"), "utf8"));
}

function parseArgs(argv: string[]): MergeOptions | string {
  const [num, ...rest] = argv;
  if (!num || !/^[1-9]\d*$/.test(num)) return "the first argument is the pull request's number";
  const o: MergeOptions = {
    pr: Number(num),
    body: "",
    timeoutMs: 60 * 60_000,
    intervalMs: 30_000,
  };
  for (let i = 0; i < rest.length; i += 2) {
    const [k, v] = [rest[i], rest[i + 1]];
    if (v === undefined) return `${k} needs a value`;
    if (k === "--body") o.body = v;
    else if (k === "--head") {
      if (!/^[0-9a-f]{40}$/.test(v)) return "--head is a full 40-character commit";
      o.head = v;
    } else if (k === "--timeout" && Number(v) > 0) o.timeoutMs = Number(v) * 60_000;
    else if (k === "--interval" && Number(v) > 0) o.intervalMs = Number(v) * 1000;
    else return `unknown or bad option ${k}`;
  }
  if (!o.body) return "--body is required (the merge commit's message)";
  return o;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const opts = parseArgs(process.argv.slice(2));
  if (typeof opts === "string") {
    console.error(`merge-pr: ${opts}`);
    process.exit(2);
  }
  const deps: Deps = {
    gh: (args) => {
      const r = spawnSync("gh", args, { cwd: ROOT, encoding: "utf8" });
      return { status: r.status ?? 1, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
    },
    now: () => Date.now(),
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    log: (line) => console.log(line),
  };
  const result = await mergePr(opts, deps);
  if (result.merged) {
    console.log(`merged #${opts.pr} at ${result.head}`);
  } else {
    console.error(`NOT MERGED: ${result.reason}`);
    process.exit(1);
  }
}
