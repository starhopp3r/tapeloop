// Integration test (github): reads the public scratch repository starhopp3r/tapeloop-scratch-2026-11-24
// for real through gh, the way the ci extension does. Run with TAPELOOP_INTEGRATION=github (or all).
// Needs gh, logged in. It clones the repository into a temporary directory and never writes to
// GitHub: the runner refuses every gh command other than GET `api`, `run view` and `run download`,
// and every git push. Logs and artifacts expire on GitHub after 90 days (2027-02-21 for these runs);
// the parts that need them then skip, saying so and pointing at the follow-up to refresh the runs.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  type CiContext,
  type CiJob,
  checkSetup,
  classifyViewerFailure,
  defaultRunner,
  detectProject,
  downloadArtifacts,
  failedLog,
  fetchSnapshot,
  type GhRun,
  integrationEnabled,
  listJobs,
  listRuns,
  loadTemplates,
  openCi,
  outcomeOf,
  planEvidence,
  type Runner,
  readCommit,
  rerunSupport,
  type Template,
  viewerDeployed,
  wantedArtifacts,
} from "../../src/index.ts";
import { SCRATCH, SHA_INIT, SHA_PASS } from "../ci-helpers.ts";
import { git, isolateGit, tempDir } from "../helpers.ts";

const enabled = integrationEnabled("github");

/** Refuses anything that could change GitHub. */
const readOnly: Runner = async (command, args, options) => {
  if (command === "git" && args[0] === "push")
    throw new Error("the integration test must not push");
  if (command === "gh") {
    const ok =
      (args[0] === "api" &&
        !args.some((a) => ["-X", "--method", "-f", "-F", "--input"].includes(a))) ||
      (args[0] === "run" && (args[1] === "view" || args[1] === "download"));
    if (!ok) throw new Error(`the integration test must not run gh ${args.join(" ")}`);
  }
  return defaultRunner(command, args, options);
};

/** GitHub deletes these runs' logs and artifacts 90 days after the runs (artifacts API, expires_at). */
const EXPIRES = "2027-02-21";
const GONE_NOTE = `GitHub has deleted the scratch repository's run logs or artifacts, which expire 90 days after the runs (${EXPIRES}). Refresh the scratch runs and the fixtures (CLAUDE.md, Open questions: "Scratch runs expire").`;
const gone = (err: unknown) =>
  /expired|not found|log not found|gone|410/i.test(String(err)) ||
  new Date().toISOString().slice(0, 10) >= EXPIRES;
/** Skips the test, saying why both in the report and on the console. */
function skipGone(t: { skip: (note?: string) => never }): never {
  console.warn(`Skipped: ${GONE_NOTE}`);
  return t.skip(GONE_NOTE);
}

describe.skipIf(!enabled)("CI against the real scratch repository", { timeout: 180_000 }, () => {
  let tmp: ReturnType<typeof tempDir>;
  let restore: () => void;
  let dir: string;
  let ctx: CiContext;
  const templates = loadTemplates();
  const sky = templates.find((t) => t.id === "sky") as Template;

  beforeAll(async () => {
    tmp = tempDir("tapeloop-ci-github-");
    restore = isolateGit(tmp.path);
    dir = join(tmp.path, "scratch");
    git(tmp.path, "clone", "-q", `https://github.com/${SCRATCH}.git`, dir);
    ctx = await openCi(dir, sky, readOnly);
  });

  afterAll(() => {
    restore?.();
    tmp?.cleanup();
  });

  it("finds the repository from the clone's remote and detects the sky template", () => {
    expect(ctx.gh.repo).toBe(SCRATCH);
    expect(detectProject(dir, templates).template?.id).toBe("sky");
  });

  it("reads 4528a85: the newest gds run passed every job, docs failed, test passed", async () => {
    const snap = await fetchSnapshot(ctx.gh, sky, SHA_PASS);
    const gds = snap.runs.find((r) => r.path === ".github/workflows/gds.yaml") as GhRun;
    expect(gds.id).toBeGreaterThanOrEqual(45304198237);
    const byJob = Object.fromEntries(
      snap.jobs.map((j) => [`${j.workflow}#${j.job.name}`, j.outcome]),
    );
    if (gds.id === 45304198237) {
      expect(byJob).toMatchObject({
        ".github/workflows/gds.yaml#gds": "passed",
        ".github/workflows/gds.yaml#precheck": "passed",
        ".github/workflows/gds.yaml#gl_test": "passed",
        ".github/workflows/gds.yaml#viewer": "passed",
      });
    }
    expect(byJob[".github/workflows/docs.yaml#docs"]).toBe("failed");
    expect(byJob[".github/workflows/test.yaml#test"]).toBe("passed");
    expect(snap.foreignRuns).toEqual([]);
    expect(snap.unknownJobs).toEqual([]);
  });

  it("classifies the three viewer failures and the pass from the real logs", async (t) => {
    const cases: [number, number, string][] = [
      [45268172601, 1, "pages-not-enabled"],
      [45268172601, 2, "duplicate-artifact"],
      [45302743508, 1, "missing-artifact"],
    ];
    const runs = await listRuns(ctx.gh, SHA_PASS);
    for (const [runId, attempt, cause] of cases) {
      const run = runs.find((r) => r.id === runId) as GhRun;
      const jobs = await listJobs(ctx.gh, runId, attempt);
      const viewer = jobs.find((j) => j.name === "viewer");
      expect(viewer?.conclusion).toBe("failure");
      const job: CiJob = {
        workflow: run.path,
        run,
        job: viewer as NonNullable<typeof viewer>,
        outcome: "failed",
      };
      let log: string;
      try {
        log = (await failedLog(ctx, job)).text;
      } catch (err) {
        if (gone(err)) skipGone(t);
        throw err;
      }
      expect(classifyViewerFailure(log).cause).toBe(cause);
    }
    const passRun = runs.find((r) => r.id === 45304198237) as GhRun;
    const passViewer = (await listJobs(ctx.gh, passRun.id, 1)).find((j) => j.name === "viewer");
    expect(outcomeOf(passViewer as NonNullable<typeof passViewer>)).toBe("passed");
    const full = await ctx.gh.cmd(
      [
        "run",
        "view",
        String(passRun.id),
        "--job",
        String(passViewer?.id),
        "--attempt",
        "1",
        "--log",
      ],
      "read the passing viewer log",
    );
    expect(viewerDeployed(full)).toBe(true);
  });

  it("derives re-run support from each pinned ref's viewer/action.yml", async () => {
    const byRef = new Map<string, boolean>();
    for (const t of templates) {
      if (!byRef.has(t.pin.shuttle))
        byRef.set(t.pin.shuttle, (await rerunSupport(ctx.gh, t.pin.shuttle)).supported);
    }
    // CLAUDE.md (2026-11-24): ttsky26d lacks tt-gds-action 16c727e; ttihp27a and ttgf26c have it.
    expect(Object.fromEntries(byRef)).toEqual({ ttihp27a: true, ttsky26d: false, ttgf26c: true });
  });

  it("reads the repository's setup without changing it", async () => {
    const { facts, checks } = await checkSetup(ctx.gh);
    expect(facts.repo).toBe(SCRATCH);
    expect(checks.map((c) => c.id)).toEqual(["access", "actions", "pages"]);
  });

  it("plans evidence for 4528a85 against the clone, and records nothing for a commit it lacks", async () => {
    const identity = detectProject(dir, templates);
    const reading = await readCommit(ctx, SHA_PASS);
    const { decisions, note } = planEvidence(identity, reading);
    expect(note).toBeUndefined();
    expect(decisions.map((d) => d.outcome.stage).sort()).toEqual(
      ["docs", "gl-test", "harden", "precheck", "rtl-test", "viewer"].sort(),
    );
    expect(git(dir, "cat-file", "-t", SHA_INIT)).toBe("commit");
  });

  it("downloads the layout render into .tapeloop/ci/", async (t) => {
    const snap = await fetchSnapshot(ctx.gh, sky, SHA_PASS);
    const got = await downloadArtifacts(
      ctx,
      SHA_PASS,
      wantedArtifacts(snap, { kinds: ["render"] }),
    );
    if (got[0]?.skipped?.startsWith("expired")) skipGone(t);
    expect(got[0]?.files.some((f) => f.endsWith("gds_render.png"))).toBe(true);
    const png = readFileSync(join(dir, got[0]?.files[0] as string));
    expect(png.subarray(1, 4).toString()).toBe("PNG");
  });
});
