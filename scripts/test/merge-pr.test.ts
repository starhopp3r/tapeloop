// Merging a pull request only through scripts/merge-pr.ts (AGENTS.md, "Rules for every session";
// owner's rule, 2026-12-05): it refuses when any check failed, is still pending when the time runs
// out, or is missing; it waits for checks still running, reading them again instead of once; and it
// merges only the head commit whose checks passed. gh is a fake: nothing here reaches GitHub.
import { describe, expect, it } from "vitest";
import {
  type Check,
  ciJobNames,
  type Deps,
  type MergeOptions,
  mergePr,
  REQUIRED_CHECKS,
  readChecks,
  readCiJobNames,
  verdict,
} from "../merge-pr.ts";

const HEAD = "a".repeat(40);
const OTHER = "b".repeat(40);
const ci = (bucket: string, event = "pull_request", name = "check-and-test"): Check => ({
  name,
  bucket,
  workflow: "CI",
  event,
});
const allCi = (bucket: string, event = "pull_request"): Check[] =>
  REQUIRED_CHECKS.map((name) => ci(bucket, event, name));

/**
 * A fake gh: each `pr checks` read takes the next answer in `reads` (the last one repeats), `pr
 * view` gives `heads` in turn (the last repeats), and `pr merge` is recorded. The clock moves only
 * when the script sleeps.
 */
function fake(opts: {
  reads: { status?: number; stdout?: string; stderr?: string; checks?: Check[] }[];
  heads?: string[];
  state?: string;
  mergeStatus?: number;
}) {
  let t = 0;
  let r = 0;
  let h = 0;
  const calls: string[][] = [];
  const merges: string[][] = [];
  const sleeps: number[] = [];
  const deps: Deps = {
    gh(args) {
      calls.push(args);
      if (args[1] === "view") {
        const heads = opts.heads ?? [HEAD];
        const head = heads[Math.min(h++, heads.length - 1)];
        return {
          status: 0,
          stdout: JSON.stringify({ headRefOid: head, state: opts.state ?? "OPEN" }),
          stderr: "",
        };
      }
      if (args[1] === "checks") {
        const a = opts.reads[Math.min(r++, opts.reads.length - 1)] ?? {};
        const pending = a.checks?.some((c) => c.bucket === "pending");
        const failed = a.checks?.some((c) => c.bucket === "fail");
        return {
          // gh exits 8 while checks are pending and 1 when one failed, JSON on stdout either way.
          status: a.status ?? (pending ? 8 : failed ? 1 : 0),
          stdout: a.stdout ?? (a.checks ? JSON.stringify(a.checks) : ""),
          stderr: a.stderr ?? "",
        };
      }
      if (args[1] === "merge") {
        merges.push(args);
        return { status: opts.mergeStatus ?? 0, stdout: "", stderr: "" };
      }
      throw new Error(`unexpected gh ${args.join(" ")}`);
    },
    now: () => t,
    async sleep(ms) {
      sleeps.push(ms);
      t += ms;
    },
    log() {},
  };
  return {
    deps,
    calls,
    merges,
    sleeps,
    checkReads: () => calls.filter((c) => c[1] === "checks").length,
  };
}

const opts = (o: Partial<MergeOptions> = {}): MergeOptions => ({
  pr: 7,
  body: "Merge.\n\nClaude-Session: x",
  timeoutMs: 10 * 60_000,
  intervalMs: 30_000,
  ...o,
});

describe("one reading of the checks", () => {
  it("passes only when every check passed and every required one is there", () => {
    expect(verdict([...allCi("pass"), ...allCi("pass", "push")], REQUIRED_CHECKS)).toEqual({
      kind: "pass",
    });
  });
  it("refuses a failed, cancelled or skipped check, even beside passes", () => {
    for (const bucket of ["fail", "cancel", "skipping"])
      expect(verdict([...allCi("pass"), ci(bucket, "push")], REQUIRED_CHECKS).kind).toBe("refuse");
  });
  it("refuses a failure even while another check is still pending", () => {
    expect(verdict([ci("pending"), ci("fail", "push")], REQUIRED_CHECKS).kind).toBe("refuse");
  });
  it("waits while a check is pending, or a required one, or any, has not been reported", () => {
    expect(verdict([...allCi("pass"), ci("pending", "push")], REQUIRED_CHECKS).kind).toBe("wait");
    expect(verdict([{ name: "other", bucket: "pass" }], REQUIRED_CHECKS)).toMatchObject({
      kind: "wait",
      reason: `not reported yet: ${REQUIRED_CHECKS.join(", ")}`,
    });
    expect(verdict([], REQUIRED_CHECKS).kind).toBe("wait");
    expect(verdict([], []).kind).toBe("wait");
  });
});

describe("reading gh's answer", () => {
  it("takes the JSON whatever gh's exit status (8 pending, 1 failed)", () => {
    const f = fake({ reads: [{ status: 8, checks: [ci("pending")] }] });
    expect(readChecks(f.deps, 7)).toEqual([ci("pending")]);
  });
  it("reads 'no checks reported' as no checks, and anything else as an error", () => {
    const none = fake({ reads: [{ status: 1, stderr: "no checks reported on the 'x' branch" }] });
    expect(readChecks(none.deps, 7)).toEqual([]);
    const broken = fake({ reads: [{ status: 1, stderr: "HTTP 502" }] });
    expect(readChecks(broken.deps, 7)).toMatch(/gh pr checks failed: HTTP 502/);
  });
});

describe("merging a pull request", () => {
  it("merges when every check passed, with the head it read and the body given", async () => {
    const f = fake({ reads: [{ checks: [...allCi("pass"), ...allCi("pass", "push")] }] });
    expect(await mergePr(opts(), f.deps)).toEqual({ merged: true, head: HEAD });
    expect(f.merges).toEqual([
      [
        "pr",
        "merge",
        "7",
        "--merge",
        "--match-head-commit",
        HEAD,
        "--body",
        "Merge.\n\nClaude-Session: x",
      ],
    ]);
  });

  it("refuses when any check failed, and never calls merge", async () => {
    const f = fake({ reads: [{ checks: [...allCi("pass"), ci("fail", "push")] }] });
    const r = await mergePr(opts(), f.deps);
    expect(r).toMatchObject({ merged: false });
    expect(r.merged === false && r.reason).toMatch(
      /did not pass: CI \/ check-and-test \[push\] \(fail\)/,
    );
    expect(f.merges).toEqual([]);
  });

  it("waits for checks still running, reading them again until they pass", async () => {
    const f = fake({
      reads: [
        { checks: [ci("pending"), ci("pending", "push")] },
        { checks: [...allCi("pass"), ci("pending", "push")] },
        { checks: [...allCi("pass"), ci("pending", "push")] },
        { checks: [...allCi("pass"), ...allCi("pass", "push")] },
      ],
    });
    expect(await mergePr(opts(), f.deps)).toEqual({ merged: true, head: HEAD });
    expect(f.checkReads()).toBe(4);
    expect(f.sleeps).toEqual([30_000, 30_000, 30_000]);
    expect(f.merges).toHaveLength(1);
  });

  it("waits for checks still running, then refuses when one of them fails", async () => {
    const f = fake({
      reads: [
        { checks: [ci("pending"), ...allCi("pass", "push")] },
        { checks: [ci("fail"), ...allCi("pass", "push")] },
      ],
    });
    const r = await mergePr(opts(), f.deps);
    expect(r.merged).toBe(false);
    expect(f.checkReads()).toBe(2);
    expect(f.merges).toEqual([]);
  });

  it("refuses when checks are still pending when the time runs out", async () => {
    const f = fake({ reads: [{ checks: [...allCi("pass"), ci("pending", "push")] }] });
    const r = await mergePr(opts({ timeoutMs: 5 * 60_000 }), f.deps);
    expect(r).toEqual({
      merged: false,
      reason: "timed out waiting: still running: CI / check-and-test [push]",
    });
    // Read at 0 s and every 30 s up to the limit: 0, 30, …, 300 s.
    expect(f.checkReads()).toBe(11);
    expect(f.merges).toEqual([]);
  });

  it("refuses when a required check never appears, or no check at all", async () => {
    const other = fake({ reads: [{ checks: [{ name: "lint", bucket: "pass" }] }] });
    expect(await mergePr(opts({ timeoutMs: 60_000 }), other.deps)).toEqual({
      merged: false,
      reason: `timed out waiting: not reported yet: ${REQUIRED_CHECKS.join(", ")}`,
    });
    const none = fake({ reads: [{ status: 1, stderr: "no checks reported on the 'x' branch" }] });
    expect(await mergePr(opts({ timeoutMs: 60_000 }), none.deps)).toMatchObject({
      merged: false,
      reason: expect.stringMatching(/timed out waiting: not reported yet: check-and-test/),
    });
    expect([...other.merges, ...none.merges]).toEqual([]);
  });

  it("waits for checks that appear late, then merges", async () => {
    const f = fake({
      reads: [
        { status: 1, stderr: "no checks reported on the 'x' branch" },
        { checks: [ci("pending")] },
        { checks: [...allCi("pass"), ...allCi("pass", "push")] },
      ],
    });
    expect(await mergePr(opts(), f.deps)).toMatchObject({ merged: true });
    expect(f.checkReads()).toBe(3);
  });

  it("refuses after three failed reads in a row, never treating an error as a pass", async () => {
    const f = fake({ reads: [{ status: 1, stderr: "HTTP 502" }] });
    expect(await mergePr(opts(), f.deps)).toEqual({
      merged: false,
      reason: "gh pr checks failed: HTTP 502",
    });
    expect(f.checkReads()).toBe(3);
    expect(f.merges).toEqual([]);
  });

  it("refuses when the head is not the commit tested locally", async () => {
    const f = fake({
      reads: [{ checks: [...allCi("pass"), ...allCi("pass", "push")] }],
      heads: [OTHER],
    });
    expect(await mergePr(opts({ head: HEAD }), f.deps)).toMatchObject({
      merged: false,
      reason: expect.stringMatching(/not the tested aaaaaaaaaaaa/),
    });
    expect(f.merges).toEqual([]);
  });

  it("reads the checks again when the head moved after they passed, merging the new head only once its own passed", async () => {
    const f = fake({
      reads: [
        { checks: [...allCi("pass"), ...allCi("pass", "push")] },
        { checks: [ci("pending"), ci("pending", "push")] },
        { checks: [...allCi("pass"), ...allCi("pass", "push")] },
      ],
      // read for the first checks, then (moved) the re-check, then steady on the new head
      heads: [HEAD, OTHER, OTHER],
    });
    expect(await mergePr(opts(), f.deps)).toEqual({ merged: true, head: OTHER });
    expect(f.merges).toHaveLength(1);
    expect(f.merges[0]).toContain(OTHER);
  });

  it("refuses a pull request that is not open, and reports a failed merge", async () => {
    const closed = fake({ reads: [{ checks: allCi("pass") }], state: "MERGED" });
    expect(await mergePr(opts(), closed.deps)).toEqual({
      merged: false,
      reason: "the pull request is MERGED",
    });
    const refused = fake({
      reads: [{ checks: [...allCi("pass"), ...allCi("pass", "push")] }],
      mergeStatus: 1,
    });
    expect((await mergePr(opts(), refused.deps)).merged).toBe(false);
  });
});

describe("the required checks", () => {
  it("are the CI workflow's jobs, by the names GitHub gives their checks", () => {
    expect([...REQUIRED_CHECKS].sort()).toEqual(readCiJobNames().sort());
  });
  it("reads a job's name: when it has one, else its id", () => {
    const wf = [
      "name: CI",
      "jobs:",
      "  build:",
      "    name: Build and test",
      "    runs-on: ubuntu-latest",
      "    steps:",
      "      - name: not a job",
      "  lint:",
      "    runs-on: ubuntu-latest",
    ].join("\n");
    expect(ciJobNames(wf)).toEqual(["Build and test", "lint"]);
  });
});
