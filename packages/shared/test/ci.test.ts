// The CI library against real gh output recorded from the scratch repository
// (fixtures/ci/scratch/README.md) and hand-built precheck failures (fixtures/ci/synthetic/).
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  addRecovery,
  buildSnapshot,
  CiError,
  type CiJob,
  checkSetup,
  classifyViewerFailure,
  commitSource,
  decideRecords,
  defaultRunner,
  detectProject,
  downloadArtifacts,
  Fingerprinter,
  failedRecoveries,
  formatCiReport,
  Gh,
  type GhJob,
  type GhRun,
  ghFailure,
  githubRepoFromUrl,
  latestRuns,
  loadTemplates,
  MAX_RECOVERIES,
  noGitLoginHint,
  openCi,
  outcomeOf,
  planEvidence,
  planPush,
  precheckFromLog,
  precheckFromXml,
  progressLine,
  push,
  pushProject,
  type Runner,
  readCommit,
  readViewerFindings,
  recordStage,
  rerunSupportFromAction,
  resolveRepo,
  type SavedViewerFinding,
  type StageEvidence,
  type StageOutcome,
  type StageRecord,
  saveViewerFindings,
  summarizeFailedLog,
  type Template,
  uncommitted,
  verdicts,
  viewerAdvice,
  viewerDeployed,
  viewerRefFromLog,
  wantedArtifacts,
  watchCommit,
} from "../src/index.ts";
import {
  CI_FIXTURE,
  ciFixture,
  ciJson,
  FIXTURE_DIR,
  FIXTURE_REPO,
  FIXTURE_SHA,
  recordedError,
  requireFixture,
  SCRATCH,
  SHA_INIT,
  SHA_PASS,
  scratchGh,
} from "./ci-helpers.ts";
import { createdFixture, git, isolateGit, tempDir } from "./helpers.ts";

const templates = loadTemplates();
const sky = templates.find((t) => t.id === "sky") as Template;
const analog = templates.find((t) => t.id === "sky-analog") as Template;

const runsOf = (file: string) => ciJson<{ workflow_runs: GhRun[] }>(file).workflow_runs;
const jobsOf = (file: string) => ciJson<{ jobs: GhJob[] }>(file).jobs;

const VIEWER = {
  pages: ciFixture("scratch/logs/viewer-45268172601-1-pages-not-enabled.failed.log"),
  duplicate: ciFixture("scratch/logs/viewer-45268172601-2-duplicate-artifact.failed.log"),
  missing: ciFixture("scratch/logs/viewer-45302743508-1-missing-artifact.failed.log"),
  passed: ciFixture("scratch/logs/viewer-45304198237-1-passed.log"),
};

/** The snapshot of 4528a85 as GitHub reports it now: the latest gds run passed everything. */
function passSnapshot() {
  const runs = runsOf("scratch/runs/4528a85.json");
  const jobs = new Map<number, GhJob[]>([
    [45304198237, jobsOf("scratch/jobs/45304198237-1.json")],
    [45268172920, jobsOf("scratch/jobs/45268172920-1.json")],
    [45268172721, jobsOf("scratch/jobs/45268172721-1.json")],
  ]);
  return buildSnapshot(sky, SCRATCH, SHA_PASS, runs, jobs);
}

/** A snapshot holding only one gds run attempt, as it was when that attempt finished. */
function attemptSnapshot(runId: number, attempt: number) {
  const run = runsOf("scratch/runs/4528a85.json").find((r) => r.id === runId) as GhRun;
  return buildSnapshot(
    sky,
    SCRATCH,
    SHA_PASS,
    [{ ...run, run_attempt: attempt }],
    new Map([[runId, jobsOf(`scratch/jobs/${runId}-${attempt}.json`)]]),
  );
}

describe("viewer failure classifier", () => {
  it("recognises Pages not enabled (run 45268172601, attempt 1)", () => {
    const d = classifyViewerFailure(VIEWER.pages);
    expect(d.cause).toBe("pages-not-enabled");
    expect(d.text).toMatch(/Failed to create deployment \(status: 404\)/);
    expect(VIEWER.pages.split("\n")[(d.line as number) - 1]).toContain("Ensure GitHub Pages");
  });

  it("recognises the duplicate artifact of a re-run (run 45268172601, attempt 2)", () => {
    const d = classifyViewerFailure(VIEWER.duplicate);
    expect(d.cause).toBe("duplicate-artifact");
    expect(d.text).toMatch(/Multiple artifacts named "github-pages"/);
  });

  it("recognises the missing artifact right after a successful upload (run 45302743508)", () => {
    const d = classifyViewerFailure(VIEWER.missing);
    expect(d.cause).toBe("missing-artifact");
    expect(d.text).toMatch(/No artifacts named "github-pages" were found/);
  });

  it("finds no failure in the passing run (45304198237), which deployed", () => {
    expect(classifyViewerFailure(VIEWER.passed).cause).toBe("unknown");
    expect(viewerDeployed(VIEWER.passed)).toBe(true);
    for (const log of [VIEWER.pages, VIEWER.duplicate, VIEWER.missing]) {
      expect(viewerDeployed(log)).toBe(false);
    }
  });

  it("does not call a missing artifact the race when nothing was uploaded first", () => {
    const noUpload = VIEWER.missing
      .split("\n")
      .filter((l) => !/Artifact github-pages/.test(l))
      .join("\n");
    const d = classifyViewerFailure(noUpload);
    expect(d.cause).toBe("unknown");
    expect(d.note).toMatch(/no successful upload/);
    expect(classifyViewerFailure("viewer\tRun x\t2026-01-01T00:00:00Z ##[error]boom\n").cause).toBe(
      "unknown",
    );
  });

  it("reads the tt-gds-action ref the viewer ran from its step name", () => {
    expect(viewerRefFromLog(VIEWER.pages)).toBe("ttsky26d");
  });
});

describe("saved viewer findings (.tapeloop/ci/viewer.json)", () => {
  it("keeps the last read's findings per repository, and clears them on an empty list", () => {
    const dir = tempDir("tapeloop-viewer-saved-");
    const finding = (repo: string, jobId: number): SavedViewerFinding => ({
      repo,
      commit: SHA_PASS,
      runId: 1,
      attempt: 1,
      jobId,
      cause: "pages-not-enabled",
      notYourDesign: true,
      explanation: "This is not a problem with your design.",
      offers: ["enable-pages", "fresh-run"],
      failedRecoveries: 0,
      savedAt: "2026-11-24T10:00:00.000Z",
    });
    expect(readViewerFindings(dir.path)).toEqual([]);
    saveViewerFindings(dir.path, "a/b", [finding("a/b", 7)]);
    saveViewerFindings(dir.path, "c/d", [finding("c/d", 8)]);
    expect(readViewerFindings(dir.path, "a/b").map((f) => f.jobId)).toEqual([7]);
    saveViewerFindings(dir.path, "a/b", []);
    expect(readViewerFindings(dir.path).map((f) => f.jobId)).toEqual([8]);
    expect(readFileSync(join(dir.path, ".tapeloop/ci/.gitignore"), "utf8")).toContain("*");
    writeFileSync(join(dir.path, ".tapeloop/ci/viewer.json"), "not json");
    expect(readViewerFindings(dir.path)).toEqual([]);
    dir.cleanup();
  });
});

describe("re-run support, derived from the ref's viewer/action.yml", () => {
  // Shapes of tt-gds-action's viewer/action.yml at ttsky26d (fixed name) and ttihp27a/ttgf26c
  // (per attempt, commit 16c727e), written for the test; the integration test reads the real files.
  const fixed = `runs:\n  steps:\n    - name: Upload artifact\n      uses: actions/upload-pages-artifact@v5\n      with:\n        path: 'html/'\n    - name: Deploy to GitHub Pages\n      uses: actions/deploy-pages@v5\n`;
  const perAttempt = `runs:\n  steps:\n    - name: Upload artifact\n      uses: actions/upload-pages-artifact@v5\n      with:\n        path: 'html/'\n        name: github-pages-\${{ github.run_attempt }}\n    - name: Deploy to GitHub Pages\n      uses: actions/deploy-pages@v5\n      with:\n        artifact_name: github-pages-\${{ github.run_attempt }}\n`;

  it("says a re-run cannot pass when every attempt uploads under one name", () => {
    const r = rerunSupportFromAction("ttsky26d", fixed);
    expect(r.supported).toBe(false);
    expect(r.why).toMatch(/only a fresh run/);
  });

  it("says a re-run can pass when the artifact is named per attempt", () => {
    expect(rerunSupportFromAction("ttihp27a", perAttempt).supported).toBe(true);
  });
});

describe("viewer advice", () => {
  const rerunNo = { ref: "ttsky26d", supported: false, why: "fixed name" };
  const rerunYes = { ref: "ttgf26c", supported: true, why: "per attempt" };

  it("says plainly that a known cause is not the design, and offers the right recovery", () => {
    // O1 of the 2026-11-25 end-to-end test: once Pages is on, only a fresh run is offered.
    const nowOn = viewerAdvice(
      { cause: "pages-not-enabled" },
      { failedRecoveries: 0, pagesOn: true },
    );
    expect(nowOn.offers).toEqual(["fresh-run"]);
    expect(nowOn.explanation).toMatch(/It is enabled now, so a fresh run/);
    expect(nowOn.explanation).not.toMatch(/Enable Pages/);
    const pages = viewerAdvice({ cause: "pages-not-enabled" }, { failedRecoveries: 0 });
    expect(pages.notYourDesign).toBe(true);
    expect(pages.explanation).toMatch(/^This is not a problem with your design/);
    expect(pages.offers).toEqual(["enable-pages", "fresh-run"]);

    const dup = viewerAdvice(
      { cause: "duplicate-artifact" },
      { failedRecoveries: 0, rerun: rerunNo },
    );
    expect(dup.offers).toEqual(["fresh-run"]);
    expect(dup.explanation).toMatch(/Another re-run cannot pass/);
  });

  it("offers re-running the failed job for the race only where the ref supports it", () => {
    const sky = viewerAdvice(
      { cause: "missing-artifact" },
      { failedRecoveries: 0, rerun: rerunNo },
    );
    expect(sky.offers).toEqual(["fresh-run"]);
    const gf = viewerAdvice(
      { cause: "missing-artifact" },
      { failedRecoveries: 0, rerun: rerunYes },
    );
    expect(gf.offers).toEqual(["rerun-failed", "fresh-run"]);
    expect(gf.explanation).toContain("https://github.com/actions/deploy-pages/issues/451");
    const unknownRef = viewerAdvice({ cause: "missing-artifact" }, { failedRecoveries: 0 });
    expect(unknownRef.offers).toEqual(["fresh-run"]);
  });

  it("stops offering after two failed recoveries and says the issue is upstream, with the link", () => {
    for (const cause of ["pages-not-enabled", "duplicate-artifact", "missing-artifact"] as const) {
      expect(
        viewerAdvice({ cause }, { failedRecoveries: 1, rerun: rerunYes }).offers.length,
      ).toBeGreaterThan(0);
      const a = viewerAdvice({ cause }, { failedRecoveries: MAX_RECOVERIES, rerun: rerunYes });
      expect(a.offers).toEqual([]);
      expect(a.upstream?.url).toMatch(/^https:\/\//);
      expect(a.upstream?.message).toMatch(/stopped offering/);
    }
  });

  it("offers nothing for an unknown failure and does not claim it is not the design", () => {
    const a = viewerAdvice({ cause: "unknown" }, { failedRecoveries: 0 });
    expect(a.notYourDesign).toBe(false);
    expect(a.offers).toEqual([]);
  });

  it("counts only recoveries started before the viewer failed again with the same cause", () => {
    const rec = (cause: "missing-artifact" | "pages-not-enabled", at: string) => ({
      repo: SCRATCH,
      cause,
      action: "fresh-run" as const,
      at,
      fromRun: 1,
      commit: SHA_PASS,
    });
    const records = [
      rec("missing-artifact", "2026-11-24T01:00:00Z"),
      rec("missing-artifact", "2026-11-24T02:00:00Z"),
      rec("pages-not-enabled", "2026-11-24T00:30:00Z"),
    ];
    expect(failedRecoveries(records, SCRATCH, "missing-artifact", "2026-11-24T01:30:00Z")).toBe(1);
    expect(failedRecoveries(records, SCRATCH, "missing-artifact", "2026-11-24T03:00:00Z")).toBe(2);
    expect(
      failedRecoveries(records, "other/repo", "missing-artifact", "2026-11-24T03:00:00Z"),
    ).toBe(0);
    // Millisecond ISO timestamps (Date.toISOString) must compare chronologically against whole-second GitHub timestamps.
    expect(
      failedRecoveries(
        [rec("missing-artifact", "2026-11-24T01:00:00.500Z")],
        SCRATCH,
        "missing-artifact",
        "2026-11-24T01:00:00Z",
      ),
    ).toBe(0);
  });
});

describe("failed-step logs", () => {
  it("names the failed sub-step and the docs check's problems", () => {
    const s = summarizeFailedLog(ciFixture("scratch/logs/docs-45268172920-1.failed.log"));
    expect(s.steps).toEqual(["Build docs"]);
    expect(s.failedParts).toEqual(["Check info.yaml and docs/info.md"]);
    expect(s.items.map((i) => i.text).slice(0, 3)).toEqual([
      "Errors in docs/info.md",
      "Missing 'How it works' section in docs/info.md",
      "Missing 'How to test' section in docs/info.md",
    ]);
  });

  it("finds tt-support-tools' error in the failed gds job", () => {
    const log = ciFixture("scratch/logs/gds-45268169723-1-info-yaml.failed.log");
    const s = summarizeFailedLog(log);
    expect(s.failedParts).toContain("Fetch verilog and build config");
    expect(s.items[0]?.text).toMatch(/info\.yaml: Project title cannot be empty/);
    expect(log.split("\n")[(s.items[0]?.line as number) - 1]).toContain("ERROR");
  });

  it("puts the viewer's error before the generic exit code", () => {
    const s = summarizeFailedLog(VIEWER.duplicate);
    expect(s.failedParts).toContain("Deploy to GitHub Pages");
    expect(s.items.some((i) => /Multiple artifacts/.test(i.text))).toBe(true);
    expect(s.items.at(-1)?.text).toMatch(/exit code 1/);
  });
});

describe("precheck results", () => {
  it("reads the failure table precheck.py prints", () => {
    const rows = precheckFromLog(ciFixture("synthetic/precheck-drc-failed.failed.log"));
    expect(rows?.filter((r) => !r.passed)).toEqual([
      { name: "Magic DRC", passed: false, message: "Magic DRC failed" },
      { name: "KLayout FEOL", passed: false, message: "Klayout feol failed with 3 DRC violations" },
    ]);
    expect(rows).toHaveLength(17);
    expect(
      precheckFromLog(ciFixture("synthetic/precheck-before-checks.failed.log")),
    ).toBeUndefined();
  });

  it("reads results.xml from the precheck_reports artifact", () => {
    const real = precheckFromXml(ciFixture("scratch/artifacts/precheck_reports/results.xml"));
    expect(real).toHaveLength(17);
    expect(real.every((c) => c.passed)).toBe(true);
    expect(real[0]?.name).toBe("Magic DRC");
    const failed = precheckFromXml(ciFixture("synthetic/precheck-results-drc-failed.xml"));
    expect(failed[0]).toEqual({ name: "Magic DRC", passed: false, message: "Magic DRC failed" });
    expect(failed[1]?.passed).toBe(true);
  });
});

describe("snapshots of a commit's runs", () => {
  it("takes the newest run of each workflow and maps every job", () => {
    const s = passSnapshot();
    expect(s.runs.map((r) => [r.path, r.id])).toEqual([
      [".github/workflows/docs.yaml", 45268172920],
      [".github/workflows/gds.yaml", 45304198237],
      [".github/workflows/test.yaml", 45268172721],
    ]);
    expect(s.done).toBe(true);
    expect(s.missing).toEqual([]);
    expect(s.unknownJobs).toEqual([]);
    expect(
      s.jobs.map((j) => `${j.job.name}:${j.outcome}:${j.mapped?.stages.map((x) => x.stage)}`),
    ).toEqual([
      "docs:failed:docs",
      "gds:passed:harden",
      "viewer:passed:viewer",
      "gl_test:passed:gl-test",
      "precheck:passed:precheck",
      "test:passed:rtl-test",
    ]);
    expect(progressLine(s)).toBe(
      "docs: docs FAILED | gds: gds passed, viewer passed, gl_test passed, precheck passed | test: test passed",
    );
  });

  it("knows the latest attempt of a re-run run", () => {
    const runs = runsOf("scratch/runs/4528a85.json");
    expect(latestRuns(runs).find((r) => r.path.endsWith("gds.yaml"))?.id).toBe(45304198237);
    const a2 = attemptSnapshot(45268172601, 2);
    expect(a2.jobs.every((j) => j.job.run_attempt === 2)).toBe(true);
  });

  it("reports workflows the template does not ship and jobs the registry lacks", () => {
    const runs = runsOf("scratch/runs/4528a85.json");
    const extra: GhRun = {
      ...(runs[0] as GhRun),
      id: 1,
      path: ".github/workflows/lint.yaml",
      name: "lint",
    };
    const gdsJobs = jobsOf("scratch/jobs/45304198237-1.json");
    const s = buildSnapshot(
      sky,
      SCRATCH,
      SHA_PASS,
      [runs[0] as GhRun, extra],
      new Map([[45304198237, [...gdsJobs, { ...(gdsJobs[0] as GhJob), id: 9, name: "sign" }]]]),
    );
    expect(s.foreignRuns.map((r) => r.name)).toEqual(["lint"]);
    expect(s.unknownJobs.map((j) => j.job.name)).toEqual(["sign"]);
    expect(s.missing.map((w) => w.name)).toEqual(["docs", "test"]);
    const text = formatCiReport({
      snapshot: s,
      verdicts: [],
      logPaths: new Map(),
      logProblems: [],
    });
    expect(text).toMatch(/Not a template check: lint .* does not block readiness/);
    expect(text).toMatch(/Job sign in .* is not in TapeLoop's registry/);
    expect(text).toMatch(/No run of docs/);
  });

  it("maps GitHub's status and conclusion to one outcome", () => {
    expect(outcomeOf({ status: "queued", conclusion: null })).toBe("queued");
    expect(outcomeOf({ status: "in_progress", conclusion: null })).toBe("running");
    expect(outcomeOf({ status: "completed", conclusion: "timed_out" })).toBe("failed");
    expect(outcomeOf({ status: "completed", conclusion: "skipped" })).toBe("skipped");
  });

  it("says a commit with no runs has none", () => {
    const s = buildSnapshot(sky, SCRATCH, "0".repeat(40), [], new Map());
    const text = formatCiReport(
      { snapshot: s, verdicts: [], logPaths: new Map(), logProblems: [] },
      { pushed: false },
    );
    expect(text).toMatch(/No GitHub Actions runs for 0000000/);
    expect(text).toMatch(/not on GitHub yet: push it/);
  });
});

describe("verdicts: CI results as stage outcomes", () => {
  it("passes and fails stages per job, with the failed line as the summary", () => {
    const s = passSnapshot();
    const docs = s.jobs.find((j) => j.job.name === "docs") as CiJob;
    const v = verdicts(
      s,
      new Map([[docs.job.id, ciFixture("scratch/logs/docs-45268172920-1.failed.log")]]),
    );
    const by = Object.fromEntries(v.flatMap((x) => x.outcomes.map((o) => [o.stage, o])));
    expect(by.docs?.passed).toBe(false);
    expect(by.docs?.summary).toBe("docs.yaml docs failed in CI: Errors in docs/info.md");
    expect(by.harden?.passed).toBe(true);
    expect(by.viewer?.passed).toBe(true);
    expect(by["rtl-test"]?.summary).toBe("test.yaml test passed in CI");
  });

  it("classifies each failed viewer job", () => {
    for (const [run, attempt, cause] of [
      [45268172601, 1, "pages-not-enabled"],
      [45268172601, 2, "duplicate-artifact"],
      [45302743508, 1, "missing-artifact"],
    ] as const) {
      const s = attemptSnapshot(run, attempt);
      const viewer = s.jobs.find((j) => j.job.name === "viewer") as CiJob;
      const log = { pages: VIEWER.pages, duplicate: VIEWER.duplicate, missing: VIEWER.missing }[
        cause === "pages-not-enabled"
          ? "pages"
          : cause === "duplicate-artifact"
            ? "duplicate"
            : "missing"
      ];
      const v = verdicts(s, new Map([[viewer.job.id, log]])).find((x) => x.job === viewer);
      expect(v?.viewer?.cause).toBe(cause);
      expect(v?.outcomes).toEqual([expect.objectContaining({ stage: "viewer", passed: false })]);
    }
  });

  describe("analog DRC from precheck", () => {
    /** The pass snapshot's gds run, re-labelled as the analog template's, with precheck failed. */
    function analogSnapshot() {
      const run = runsOf("scratch/runs/4528a85.json")[0] as GhRun;
      const jobs = jobsOf("scratch/jobs/45304198237-1.json")
        .filter((j) => j.name !== "gl_test")
        .map((j) => (j.name === "precheck" ? { ...j, conclusion: "failure" } : j));
      return buildSnapshot(analog, SCRATCH, SHA_PASS, [run], new Map([[run.id, jobs]]));
    }
    const precheckOf = (s: ReturnType<typeof analogSnapshot>) =>
      s.jobs.find((j) => j.job.name === "precheck") as CiJob;

    it("fails drc when the failed precheck check is a DRC check", () => {
      const s = analogSnapshot();
      const v = verdicts(
        s,
        new Map([[precheckOf(s).job.id, ciFixture("synthetic/precheck-drc-failed.failed.log")]]),
      );
      const outcomes = v.flatMap((x) => x.outcomes);
      expect(outcomes.find((o) => o.stage === "precheck")?.passed).toBe(false);
      const drc = outcomes.find((o) => o.stage === "drc");
      expect(drc?.passed).toBe(false);
      expect(drc?.summary).toMatch(/Magic DRC \(Magic DRC failed\), KLayout FEOL/);
    });

    // Recorded from precheck.py at tt-support-tools 53ac72e (fixtures/ci/precheck-53ac72e/README.md):
    // the checks it added fail the analog drc stage too (ADR 0013, Amendments, 2026-12-05).
    it("fails drc when precheck failed only on Magic LEF read, or only on Special CL check", () => {
      expect(
        analog.workflows.flatMap((w) => w.jobs).find((j) => j.id === "precheck"),
      ).toBeDefined();
      for (const [file, name, message] of [
        [
          "precheck-53ac72e/lef-read-failed.failed.log",
          "Magic LEF read",
          "Magic could not read the LEF: LEF read, Line 432 (Error): Bad port geometry: RECT requires 4 values.",
        ],
        [
          "precheck-53ac72e/special-cl-failed.failed.log",
          "Special CL check",
          "Klayout special_cl failed with 1 DRC violations",
        ],
      ] as const) {
        const rows = precheckFromLog(ciFixture(file));
        expect(rows?.length).toBe(19);
        expect(rows?.filter((r) => !r.passed)).toEqual([{ name, passed: false, message }]);
        const xml = precheckFromXml(ciFixture(file.replace(".failed.log", ".results.xml")));
        expect(xml.filter((r) => !r.passed)).toEqual([{ name, passed: false, message }]);
        const s = analogSnapshot();
        const v = verdicts(s, new Map([[precheckOf(s).job.id, ciFixture(file)]]));
        const outcomes = v.flatMap((x) => x.outcomes);
        expect(outcomes.find((o) => o.stage === "precheck")?.passed).toBe(false);
        const drc = outcomes.find((o) => o.stage === "drc");
        expect(drc?.passed, file).toBe(false);
        expect(drc?.summary).toBe(`gds.yaml precheck failed in CI: ${name} (${message})`);
      }
    });

    // Recorded from precheck.py at 53ac72e with a shape Magic cannot read (fixtures/ci/precheck-53ac72e/
    // README.md): "Magic DRC" fails on it (precheck.py:93-97), and so does the analog drc stage
    // (ADR 0013, Amendments, 2026-12-05, GDS read errors).
    it("fails drc when precheck's Magic DRC failed because Magic could not read the GDS", () => {
      const file = "precheck-53ac72e/magic-read-failed.failed.log";
      const message =
        'Magic could not read the GDS: Error while reading cell "tt_um_tapeloop_analog" (byte position 694804): Unknown layer/datatype in boundary, layer=71 type=10';
      const rows = precheckFromLog(ciFixture(file));
      expect(rows?.length).toBe(19);
      expect(rows?.filter((r) => !r.passed)).toEqual([
        { name: "Magic DRC", passed: false, message },
      ]);
      const xml = precheckFromXml(ciFixture(file.replace(".failed.log", ".results.xml")));
      expect(xml.filter((r) => !r.passed)).toEqual([{ name: "Magic DRC", passed: false, message }]);
      const s = analogSnapshot();
      const v = verdicts(s, new Map([[precheckOf(s).job.id, ciFixture(file)]]));
      const outcomes = v.flatMap((x) => x.outcomes);
      expect(outcomes.find((o) => o.stage === "precheck")?.passed).toBe(false);
      const drc = outcomes.find((o) => o.stage === "drc");
      expect(drc?.passed).toBe(false);
      expect(drc?.summary).toBe(`gds.yaml precheck failed in CI: Magic DRC (${message})`);
    });

    it("leaves drc alone when precheck failed on something else, or before its checks", () => {
      for (const [file, why] of [
        ["synthetic/precheck-pin-failed.failed.log", /failed on Pin check, not on Magic DRC/],
        ["synthetic/precheck-before-checks.failed.log", /before its checks ran/],
      ] as const) {
        const s = analogSnapshot();
        const v = verdicts(s, new Map([[precheckOf(s).job.id, ciFixture(file)]]));
        const outcomes = v.flatMap((x) => x.outcomes);
        expect(outcomes.find((o) => o.stage === "precheck")?.passed).toBe(false);
        expect(outcomes.find((o) => o.stage === "drc")).toBeUndefined();
        expect(v.flatMap((x) => x.silent).find((x) => x.stage === "drc")?.why).toMatch(why);
      }
    });

    it("passes drc when precheck passed", () => {
      const run = runsOf("scratch/runs/4528a85.json")[0] as GhRun;
      const jobs = jobsOf("scratch/jobs/45304198237-1.json").filter((j) => j.name !== "gl_test");
      const s = buildSnapshot(analog, SCRATCH, SHA_PASS, [run], new Map([[run.id, jobs]]));
      const drc = verdicts(s, new Map())
        .flatMap((x) => x.outcomes)
        .find((o) => o.stage === "drc");
      expect(drc?.passed).toBe(true);
      expect(drc?.job.job.name).toBe("precheck");
    });
  });
});

describe("deciding what to record", () => {
  const fp = (h: string) => ({ files: { "src/project.v": h }, fields: {} });
  const job = () => passSnapshot().jobs.find((j) => j.job.name === "gds") as CiJob;
  const outcome = (passed: boolean): StageOutcome => ({
    stage: "harden",
    job: job(),
    passed,
    summary: `gds ${passed ? "passed" : "failed"}`,
  });
  const rec = (over: Partial<StageRecord>): StageRecord => ({
    id: "r1",
    stage: "harden",
    source: "local",
    result: "passed",
    startedAt: "2026-11-24T00:00:00Z",
    finishedAt: "2026-11-24T00:00:00Z",
    inputs: { ...fp("A"), after: {} },
    evidence: {},
    ...over,
  });
  const ctx = (harden: StageEvidence, working: string, commit: string) => ({
    template: sky,
    commit: SHA_PASS,
    records: { harden },
    workingInputs: () => fp(working),
    commitInputs: () => fp(commit),
  });
  const decide = (passed: boolean, harden: StageEvidence, working: string, commit: string) =>
    decideRecords([outcome(passed)], ctx(harden, working, commit))[0];

  it("records CI on the working tree's inputs into its own slot, whatever the local result", () => {
    expect(decide(true, {}, "A", "A")?.record).toBe(true);
    expect(decide(true, { local: rec({}) }, "A", "A")?.record).toBe(true);
    expect(decide(true, { local: rec({ result: "running" }) }, "A", "A")?.record).toBe(true);
  });

  it("explains a local result and CI that disagree on the same inputs", () => {
    const d = decide(false, { local: rec({}) }, "A", "A");
    expect(d?.record).toBe(true);
    expect(d?.disagreement).toMatchObject({ stage: "harden", local: "passed", ci: "failed" });
    expect(d?.disagreement?.message).toMatch(
      /local run passed but CI's gds job failed on the same inputs/,
    );
    // The same content, though the working tree has moved on since.
    expect(decide(false, { local: rec({}) }, "B", "A")?.disagreement?.local).toBe("passed");
    expect(decide(true, { local: rec({}) }, "A", "A")?.disagreement).toBeUndefined();
  });

  it("never lets an older commit's CI result displace one for the working tree", () => {
    const none = decide(true, {}, "B", "A");
    expect(none?.record).toBe(true);
    expect(none?.reason).toMatch(/stale/);
    const current = decide(
      true,
      { ci: rec({ source: "ci", inputs: { ...fp("B"), after: {} } }) },
      "B",
      "A",
    );
    expect(current?.record).toBe(false);
    expect(current?.reason).toMatch(/kept the CI result on the working tree's inputs/);
    const older = decide(
      true,
      { ci: rec({ source: "ci", inputs: { ...fp("C"), after: {} } }) },
      "B",
      "A",
    );
    expect(older?.record).toBe(true);
    const newer = decide(
      true,
      {
        ci: rec({
          source: "ci",
          inputs: { ...fp("C"), after: {} },
          finishedAt: "2030-01-01T00:00:00Z",
        }),
      },
      "B",
      "A",
    );
    expect(newer?.reason).toBe("kept a newer CI result");
  });

  it("does not re-record the same CI job", () => {
    const same = decide(
      true,
      { ci: rec({ source: "ci", evidence: { jobId: job().job.id } }) },
      "A",
      "A",
    );
    expect(same?.record).toBe(false);
    expect(same?.reason).toBe("already recorded");
  });
});

describe("gh failures", () => {
  it("explains each recorded gh error", () => {
    const cases: [string, string, RegExp][] = [
      ["not-logged-in-api", "not-logged-in", /gh auth login/],
      ["no-permission", "no-permission", /HTTP 403: You must have repository read permissions/],
      ["repo-not-found", "not-found", /private and gh is logged in as an account without access/],
    ];
    for (const [file, kind, msg] of cases) {
      const err = ghFailure(recordedError(file), "list runs");
      expect(err.kind).toBe(kind);
      expect(err.message).toMatch(msg);
    }
  });

  it("explains gh missing, rate limits and the network", () => {
    expect(
      ghFailure({ code: 127, stdout: "", stderr: "gh: command not found" }, "x").message,
    ).toMatch(/cli\.github\.com/);
    // GitHub's documented primary rate-limit answer (no real one was provoked).
    const limited = ghFailure(
      {
        code: 1,
        stdout: '{"message":"API rate limit exceeded for user ID 1."}',
        stderr: "gh: API rate limit exceeded for user ID 1. (HTTP 403)\n",
      },
      "list runs",
    );
    expect(limited.kind).toBe("rate-limited");
    expect(limited.message).toMatch(/Wait a few minutes/);
    expect(
      ghFailure({ code: 1, stdout: "", stderr: "error connecting to api.github.com\n" }, "x").kind,
    ).toBe("network");
  });
});

describe("repository setup", () => {
  it("passes the scratch repository: Actions on, Pages from GitHub Actions, admin access", async () => {
    const { run } = scratchGh();
    const { facts, checks } = await checkSetup(new Gh(SCRATCH, run, "."));
    expect(facts.private).toBe(false);
    expect(checks.map((c) => [c.id, c.status])).toEqual([
      ["access", "ok"],
      ["actions", "ok"],
      ["pages", "ok"],
    ]);
  });

  it("offers enabling Pages when it is off, and the two ways out on a free private repository", async () => {
    const off = await checkSetup(new Gh(SCRATCH, scratchGh({ pagesMissing: true }).run, "."));
    const pages = off.checks.find((c) => c.id === "pages");
    expect(pages?.fix?.argv).toEqual([
      "api",
      "-X",
      "POST",
      `repos/${SCRATCH}/pages`,
      "-f",
      "build_type=workflow",
    ]);

    const privateRepo = (args: string[]) =>
      args[1] === `repos/${SCRATCH}`
        ? {
            code: 0,
            stdout: ciFixture("scratch/repo/repo.json").replace(
              '"private":false',
              '"private":true',
            ),
            stderr: "",
          }
        : undefined;
    const free = await checkSetup(
      new Gh(SCRATCH, scratchGh({ pagesMissing: true, override: privateRepo }).run, "."),
      { userPlan: async () => "free" },
    );
    const p = free.checks.find((c) => c.id === "pages");
    expect(p?.fix).toBeUndefined();
    expect(p?.waysOut?.makePublic.visibility).toBe(true);
    expect(p?.waysOut?.makePublic.argv).toContain("--visibility");
    expect(p?.detail).toMatch(/Pages site itself is public/);
    const pro = await checkSetup(
      new Gh(SCRATCH, scratchGh({ pagesMissing: true, override: privateRepo }).run, "."),
      { userPlan: async () => "pro" },
    );
    expect(pro.checks.find((c) => c.id === "pages")?.fix?.summary).toMatch(/Enable GitHub Pages/);
  });

  it("offers switching a branch-published site and enabling Actions, and says when it cannot read Actions", async () => {
    const legacy = await checkSetup(
      new Gh(
        SCRATCH,
        scratchGh({
          override: (a) =>
            a[1] === `repos/${SCRATCH}/pages`
              ? { code: 0, stdout: '{"build_type":"legacy"}', stderr: "" }
              : a[1] === `repos/${SCRATCH}/actions/permissions`
                ? { code: 0, stdout: '{"enabled":false}', stderr: "" }
                : undefined,
        }).run,
        ".",
      ),
    );
    expect(legacy.checks.find((c) => c.id === "pages")?.fix?.argv).toContain("PUT");
    expect(legacy.checks.find((c) => c.id === "actions")?.fix?.argv).toContain("enabled=true");
    const noAdmin = await checkSetup(
      new Gh(
        SCRATCH,
        scratchGh({
          override: (a) =>
            a[1] === `repos/${SCRATCH}/actions/permissions`
              ? recordedError("no-permission")
              : undefined,
        }).run,
        ".",
      ),
    );
    expect(noAdmin.checks.find((c) => c.id === "actions")?.status).toBe("unknown");
  });
});

describe("git: the remote, the commit and what a push sends", () => {
  const tmp = tempDir("tapeloop-ci-git-");
  let restore: () => void;
  beforeAll(() => {
    restore = isolateGit(tmp.path);
  });
  afterAll(() => {
    restore();
    tmp.cleanup();
  });

  it("parses GitHub remote URLs and nothing else", () => {
    expect(githubRepoFromUrl("https://github.com/starhopp3r/x.git")).toBe("starhopp3r/x");
    expect(githubRepoFromUrl("git@github.com:starhopp3r/x.git")).toBe("starhopp3r/x");
    expect(githubRepoFromUrl("ssh://git@github.com/starhopp3r/x")).toBe("starhopp3r/x");
    expect(githubRepoFromUrl("https://gitlab.com/a/b.git")).toBeUndefined();
  });

  it("fails clearly without git, without a remote, or with a non-GitHub remote", async () => {
    const plain = join(tmp.path, "plain");
    mkdirSync(plain);
    await expect(resolveRepo(defaultRunner, plain)).rejects.toMatchObject({ kind: "not-git" });
    git(plain, "init", "-q");
    await expect(resolveRepo(defaultRunner, plain)).rejects.toMatchObject({ kind: "no-remote" });
    git(plain, "remote", "add", "origin", "https://gitlab.com/a/b.git");
    await expect(resolveRepo(defaultRunner, plain)).rejects.toMatchObject({ kind: "not-github" });
  });

  it("plans a push: the branch, the remote, the commits and the exact command", async () => {
    const bare = join(tmp.path, "remote.git");
    git(tmp.path, "init", "-q", "--bare", bare);
    const dir = join(tmp.path, "proj");
    mkdirSync(dir);
    git(dir, "init", "-q");
    writeFileSync(join(dir, "a.txt"), "one\n");
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "first");
    git(dir, "remote", "add", "origin", bare);
    // The URL git reports must look like GitHub's for resolveRepo; a pushInsteadOf-free rewrite.
    git(dir, "config", `url.${bare}.insteadOf`, "https://github.com/octo/proj.git");
    git(dir, "remote", "set-url", "origin", "https://github.com/octo/proj.git");
    const target = await resolveRepo(defaultRunner, dir);
    expect(target).toMatchObject({ repo: "octo/proj", remote: "origin", branch: "main" });
    expect(target.upstream).toBeUndefined();
    let plan = await planPush(defaultRunner, dir, target);
    expect(plan.commits).toEqual([expect.stringMatching(/^[0-9a-f]{7} first$/)]);
    expect(plan.argv).toEqual(["push", "--set-upstream", "origin", "main:main"]);
    expect(plan.stat).toMatch(/a\.txt/);
    // What a public repository will show (ADR 0002, Amendments, 2026-11-25).
    expect(plan.authors).toEqual([git(dir, "log", "-1", "--format=%ae")]);
    git(dir, "push", "-q", "--set-upstream", "origin", "main");
    writeFileSync(join(dir, "a.txt"), "two\n");
    expect(await uncommitted(defaultRunner, dir)).toEqual([" M a.txt"]);
    git(dir, "commit", "-q", "-am", "second");
    plan = await planPush(defaultRunner, dir, await resolveRepo(defaultRunner, dir));
    expect(plan.commits).toEqual([expect.stringMatching(/ second$/)]);
    expect(plan.argv).toEqual(["push", "origin", "main:main"]);
  });

  it("says plainly when git has no login for github.com, in /ship's push and the first push", async () => {
    // O4 of the 2026-11-25 end-to-end test: git's own words, then what the user can do.
    const out =
      "fatal: could not read Username for 'https://github.com': terminal prompts disabled";
    const noLogin: Runner = async () => ({ code: 128, stdout: "", stderr: out });
    const plan = { argv: ["push", "origin", "main:main"] } as Parameters<typeof push>[2];
    await expect(push(noLogin, tmp.path, plan)).rejects.toThrow(
      /^git has no login for github\.com on this machine.*your choice to run: gh auth setup-git/,
    );
    await expect(pushProject(tmp.path, noLogin)).rejects.toThrow(/gh auth setup-git/);
    // Another failure keeps git's own reason.
    const rejected: Runner = async () => ({ code: 1, stdout: "", stderr: "! [rejected] main" });
    await expect(push(rejected, tmp.path, plan)).rejects.toThrow(/failed: ! \[rejected\] main/);
    expect(noGitLoginHint("! [rejected] main")).toBeUndefined();
  });

  it("fingerprints a commit's files the same as an unchanged working tree", () => {
    const dir = createdFixture("sky", join(tmp.path, "fp"));
    git(dir, "init", "-q");
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "init");
    const sha = git(dir, "rev-parse", "HEAD");
    const inputs = sky.stages.find((s) => s.id === "harden")?.inputs as string[];
    const atCommit = new Fingerprinter(dir, commitSource(dir, sha)).fingerprint(inputs);
    expect(new Fingerprinter(dir).fingerprint(inputs)).toEqual(atCommit);
    expect(Object.keys(atCommit.files)).toContain("src/project.v");
    expect(atCommit.fields["project.top_module"]).toBe("tt_um_octocat_adder");
    writeFileSync(join(dir, "src", "project.v"), "// changed\n");
    expect(new Fingerprinter(dir).fingerprint(inputs)).not.toEqual(atCommit);
    expect(() => commitSource(dir, "0".repeat(40))).toThrow();
  });
});

describe("reading a commit end to end, and recording it", () => {
  const tmp = tempDir("tapeloop-ci-read-");
  let restore: () => void;
  beforeAll(() => {
    restore = isolateGit(tmp.path);
  });
  afterAll(() => {
    restore();
    tmp.cleanup();
  });

  /** A sky project whose origin is the scratch repository and whose HEAD is 4528a85's content. */
  function project(): string {
    const dir = createdFixture("sky", join(tmp.path, `p${Math.random().toString(36).slice(2, 6)}`));
    git(dir, "init", "-q");
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "init");
    git(dir, "remote", "add", "origin", `https://github.com/${SCRATCH}.git`);
    return dir;
  }

  it("reads the runs, saves the failed logs and reports by stage", async () => {
    const dir = project();
    const { run, calls } = scratchGh();
    const ctx = await openCi(dir, sky, run);
    expect(ctx.gh.repo).toBe(SCRATCH);
    const reading = await readCommit(ctx, SHA_PASS);
    expect(reading.logPaths.size).toBe(1);
    const saved = reading.logPaths.get(138020550939) as string;
    expect(saved).toBe(".tapeloop/ci/logs/45268172920-1-docs.failed.log");
    expect(readFileSync(join(dir, ".tapeloop/ci/.gitignore"), "utf8")).toMatch(/^\*$/m);
    const logCalls = calls.filter((c) => c.includes("--log-failed"));
    expect(logCalls).toEqual([
      [
        "run",
        "view",
        "45268172920",
        "--job",
        "138020550939",
        "--attempt",
        "1",
        "--log-failed",
        "-R",
        SCRATCH,
      ],
    ]);
    await readCommit(ctx, SHA_PASS);
    expect(calls.filter((c) => c.includes("--log-failed"))).toHaveLength(1); // read back from disk
  });

  it("records CI evidence for the commit with the commit's inputs, and it goes stale on change", async () => {
    const dir = project();
    const ctx = await openCi(dir, sky, scratchGh().run);
    const reading = await readCommit(ctx, SHA_PASS);
    const identity = detectProject(dir, templates);
    // The commit in the fixture is not this repository's HEAD, so use HEAD's sha in its place.
    const head = git(dir, "rev-parse", "HEAD");
    const local = { ...reading, snapshot: { ...reading.snapshot, commit: head } };
    const { decisions } = planEvidence(identity, local);
    expect(decisions.map((d) => [d.outcome.stage, d.record])).toEqual([
      ["rtl-test", true],
      ["harden", true],
      ["gl-test", true],
      ["docs", true],
      ["precheck", true],
      ["viewer", true],
    ]);
    for (const d of decisions) {
      const job = d.outcome.job;
      recordStage(
        identity,
        d.outcome.stage,
        "ci",
        { passed: d.outcome.passed, jobId: job.job.id, commit: head },
        { inputs: d.inputs },
      );
    }
    const { projectStatus } = await import("../src/index.ts");
    const before = projectStatus(identity).stages;
    expect(before.find((s) => s.id === "harden")?.status).toBe("passed");
    expect(before.find((s) => s.id === "docs")?.status).toBe("failed");
    expect(before.find((s) => s.id === "viewer")?.status).toBe("passed");
    writeFileSync(join(dir, "src", "project.v"), "// edited after the commit\n");
    const after = projectStatus(identity).stages;
    expect(after.find((s) => s.id === "harden")?.status).toBe("stale");
    expect(after.find((s) => s.id === "harden")?.reasons).toEqual(["src/project.v changed"]);
  });

  it("does not record results for a commit it cannot read", async () => {
    const dir = project();
    const ctx = await openCi(dir, sky, scratchGh().run);
    const reading = await readCommit(ctx, SHA_INIT);
    const { decisions, note } = planEvidence(detectProject(dir, templates), reading);
    expect(decisions).toEqual([]);
    expect(note).toMatch(/not in the local repository/);
  });
});

describe("fixtures recorded from the CI fixture repository", () => {
  // The repository the github integration test reads (fixtures/ci/fixture/README.md).
  const fix = (f: string) => readFileSync(join(FIXTURE_DIR, f), "utf8");
  const R = CI_FIXTURE.runs;
  it("builds the snapshot, classifies both viewer logs and reads precheck's report", () => {
    const runs = (JSON.parse(fix("runs/commit.json")) as { workflow_runs: GhRun[] }).workflow_runs;
    const jobs = new Map<number, GhJob[]>(
      [R.gdsPassed, R.gdsViewerFailed, R.docs, R.test].map((id) => [
        id,
        (JSON.parse(fix(`jobs/${id}-1.json`)) as { jobs: GhJob[] }).jobs,
      ]),
    );
    const snap = buildSnapshot(sky, FIXTURE_REPO, FIXTURE_SHA, runs, jobs);
    expect(snap.runs.map((r) => r.id).sort()).toEqual([R.test, R.docs, R.gdsPassed].sort());
    const byJob = Object.fromEntries(snap.jobs.map((j) => [j.job.name, j.outcome]));
    expect(byJob).toMatchObject({
      gds: "passed",
      precheck: "passed",
      gl_test: "passed",
      viewer: "passed",
      docs: "failed",
      test: "passed",
    });
    expect(
      classifyViewerFailure(fix(`logs/viewer-${R.gdsViewerFailed}-1-pages-not-enabled.failed.log`))
        .cause,
    ).toBe("pages-not-enabled");
    expect(viewerDeployed(fix(`logs/viewer-${R.gdsPassed}-1-passed.log`))).toBe(true);
    expect(fix(`logs/docs-${R.docs}-1.failed.log`)).toMatch(/Errors in docs\/info\.md/);
    expect(
      precheckFromXml(fix("artifacts/precheck_reports/results.xml")).every((c) => c.passed),
    ).toBe(true);
  });
});

describe("watching", () => {
  it("streams changes, ends when every run completes, and stops on cancel", async () => {
    const tmp = tempDir("tapeloop-ci-watch-");
    const restore = isolateGit(tmp.path);
    try {
      const dir = createdFixture("sky", tmp.path);
      git(dir, "init", "-q");
      git(dir, "remote", "add", "origin", `https://github.com/${SCRATCH}.git`);
      const runs = runsOf("scratch/runs/4528a85.json");
      let round = 0;
      const inProgress = JSON.stringify({
        workflow_runs: runs.map((r) => ({ ...r, status: "in_progress", conclusion: null })),
      });
      const { run } = scratchGh({
        override: (a) =>
          a[0] === "api" && String(a[1]).includes("head_sha=") && round++ < 2
            ? {
                code: 0,
                stdout: round === 1 ? '{"total_count":0,"workflow_runs":[]}' : inProgress,
                stderr: "",
              }
            : undefined,
      });
      const ctx = await openCi(dir, sky, run);
      const lines: string[] = [];
      const result = await watchCommit(ctx, SHA_PASS, {
        describe: progressLine,
        onProgress: (l) => lines.push(l),
        sleep: async () => {},
        intervalMs: 1,
      });
      expect(result.end).toBe("done");
      expect(lines[0]).toMatch(/No runs yet/);
      expect(lines.at(-1)).toMatch(/gds: gds passed/);

      const ac = new AbortController();
      ac.abort();
      expect(
        (await watchCommit(ctx, SHA_PASS, { describe: progressLine, signal: ac.signal })).end,
      ).toBe("cancelled");

      let t = 0;
      const never = await watchCommit(ctx, "1".repeat(40), {
        describe: progressLine,
        sleep: async () => {},
        now: () => (t += 60_000),
        appearMs: 120_000,
      });
      expect(never.end).toBe("no-runs");
    } finally {
      restore();
      tmp.cleanup();
    }
  });

  it("waits for the run a recovery started instead of reporting the run it answered", async () => {
    const tmp = tempDir("tapeloop-ci-watch-rec-");
    const restore = isolateGit(tmp.path);
    try {
      const dir = createdFixture("sky", tmp.path);
      git(dir, "init", "-q");
      git(dir, "remote", "add", "origin", `https://github.com/${SCRATCH}.git`);
      const { run } = scratchGh();
      const ctx = await openCi(dir, sky, run);
      // The latest gds run on SHA_PASS, 45304198237, started at 2026-11-24T01:19:34Z.
      const recordAt = (at: string) =>
        addRecovery(dir, {
          repo: SCRATCH,
          cause: "pages-not-enabled",
          action: "fresh-run",
          at,
          fromRun: 45304198237,
          commit: SHA_PASS,
        });
      // A fresh run agreed to after that run: GitHub still lists 45304198237 as the newest.
      recordAt("2026-11-24T02:00:00.000Z");
      let t = 0;
      const lines: string[] = [];
      const waited = await watchCommit(ctx, SHA_PASS, {
        describe: progressLine,
        onProgress: (l) => lines.push(l),
        sleep: async () => {},
        now: () => (t += 60_000),
        appearMs: 180_000,
      });
      expect(waited.end).toBe("recovery-not-seen");
      expect(waited.awaited?.fromRun).toBe(45304198237);
      expect(t).toBeGreaterThanOrEqual(180_000);
      // A recovery from before the run started (a re-run's new attempt, or its fresh run) is seen.
      rmSync(join(dir, ".tapeloop", "ci", "recoveries.json"));
      recordAt("2026-11-24T01:19:00.000Z");
      const seen = await watchCommit(ctx, SHA_PASS, {
        describe: progressLine,
        sleep: async () => {},
        intervalMs: 1,
      });
      expect(seen.end).toBe("done");
    } finally {
      restore();
      tmp.cleanup();
    }
  });

  it("times out instead of looping forever on persistent network errors", async () => {
    const tmp = tempDir("tapeloop-ci-watch-net-");
    const restore = isolateGit(tmp.path);
    try {
      const dir = createdFixture("sky", tmp.path);
      git(dir, "init", "-q");
      git(dir, "remote", "add", "origin", `https://github.com/${SCRATCH}.git`);
      const { run } = scratchGh({
        override: (a) =>
          a.some((x) => x.includes("/actions/runs"))
            ? { code: 1, stdout: "", stderr: "error connecting to api.github.com" }
            : undefined,
      });
      const ctx = await openCi(dir, sky, run);
      let t = 0;
      let sleeps = 0;
      const res = await watchCommit(ctx, SHA_PASS, {
        describe: progressLine,
        now: () => (t += 60_000),
        timeoutMs: 120_000,
        sleep: async () => {
          sleeps++;
          if (sleeps > 10) throw new Error("watchCommit looped past timeoutMs");
        },
      });
      expect(res.end).toBe("timeout");
    } finally {
      restore();
      tmp.cleanup();
    }
  });
});

describe("artifacts", () => {
  it("picks the render and reports from the registry and downloads what has not expired", async () => {
    const tmp = tempDir("tapeloop-ci-art-");
    const restore = isolateGit(tmp.path);
    try {
      const dir = createdFixture("sky", tmp.path);
      git(dir, "init", "-q");
      git(dir, "remote", "add", "origin", `https://github.com/${SCRATCH}.git`);
      const s = passSnapshot();
      const wants = wantedArtifacts(s, {});
      expect(wants.map((w) => w.name)).toEqual([
        "PDF",
        "GDS_logs",
        "gds_render",
        "gatelevel_test_results",
        "precheck_reports",
        "test-results",
      ]);
      expect(wantedArtifacts(s, { kinds: ["render"] }).map((w) => w.name)).toEqual(["gds_render"]);
      const { run, calls } = scratchGh({
        override: (a) => {
          if (a[0] === "run" && a[1] === "download") {
            const out = a[a.indexOf("--dir") + 1] as string;
            mkdirSync(out, { recursive: true });
            writeFileSync(join(out, "gds_render.png"), "png");
            return { code: 0, stdout: "", stderr: "" };
          }
          if (a[0] === "api" && String(a[1]).endsWith("/artifacts?per_page=100")) {
            const body = ciJson<{ artifacts: { name: string; expired: boolean }[] }>(
              "scratch/artifacts/45304198237.json",
            );
            body.artifacts = body.artifacts.map((x) =>
              x.name === "precheck_reports" ? { ...x, expired: true } : x,
            );
            return { code: 0, stdout: JSON.stringify(body), stderr: "" };
          }
          return undefined;
        },
      });
      const ctx = await openCi(dir, sky, run);
      const got = await downloadArtifacts(
        ctx,
        SHA_PASS,
        wantedArtifacts(s, { names: ["gds_render", "precheck_reports"] }),
      );
      expect(got[0]).toMatchObject({
        dir: ".tapeloop/ci/artifacts/4528a85-45304198237/gds_render",
        files: [".tapeloop/ci/artifacts/4528a85-45304198237/gds_render/gds_render.png"],
      });
      expect(got[1]?.skipped).toMatch(/expired/);
      expect(calls.filter((c) => c[1] === "download")).toHaveLength(1);
    } finally {
      restore();
      tmp.cleanup();
    }
  });
});

describe("CiError", () => {
  it("carries its kind", () => {
    expect(new CiError("no-remote", "x").kind).toBe("no-remote");
  });
});

describe("the github integration test's check of the CI fixture repository", () => {
  const answer =
    (repo: { code: number; stderr?: string }, ids: number[]): Runner =>
    async (_command, args) =>
      args[1] === `repos/${FIXTURE_REPO}`
        ? {
            code: repo.code,
            stdout: repo.code === 0 ? FIXTURE_REPO : "",
            stderr: repo.stderr ?? "",
          }
        : { code: 0, stdout: ids.map((i) => `${i}\n`).join(""), stderr: "" };
  const all = Object.values(CI_FIXTURE.runs);

  it("passes when the repository has every recorded run", async () => {
    await expect(requireFixture(answer({ code: 0 }, [...all, 1]), "/")).resolves.toBeUndefined();
  });

  it("names a missing repository, says it is required and how to recreate it", async () => {
    const run = answer({ code: 1, stderr: "gh: Not Found (HTTP 404)" }, []);
    await expect(requireFixture(run, "/")).rejects.toThrow(
      new RegExp(
        `CI fixture repository ${FIXTURE_REPO} does not exist .* required by the github integration tests and by the release workflow .*"Recreating the repository"`,
      ),
    );
  });

  it("names a repository that came back without its runs", async () => {
    await expect(requireFixture(answer({ code: 0 }, []), "/")).rejects.toThrow(
      /exists but has lost the recorded runs .* restored on GitHub comes back without its Actions runs/,
    );
  });
});
