/**
 * Reading a commit's CI for a project: the snapshot of its latest runs, the failed-step logs of its
 * failed jobs (saved under `.tapeloop/ci/logs/`, where a finished job's log never changes), each
 * job's verdict, and the report by stage.
 */
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { ProjectIdentity } from "../project/detect.js";
import { commitSource, type FileSource, Fingerprinter } from "../project/fingerprint.js";
import { writeFileAtomic } from "../project/manifest.js";
import type { Runner } from "../project/run.js";
import { readState, type StageView } from "../project/state.js";
import type { Template } from "../templates.js";
import type { Disagreement, JobVerdict, RecordDecision } from "./evidence.js";
import { decideRecords, verdicts } from "./evidence.js";
import { CiError, Gh } from "./gh.js";
import { type RepoTarget, resolveRepo } from "./git.js";
import {
  CI_DIR,
  clearRecoveries,
  ensureCiDir,
  failedRecoveries,
  readRecoveries,
  type SavedViewerFinding,
  savePagesState,
  saveViewerFindings,
} from "./recoveries.js";
import { type CiJob, type CiSnapshot, fetchSnapshot, type JobOutcome } from "./runs.js";
import {
  type RecoveryAction,
  type RerunSupport,
  rerunSupport,
  type ViewerAdvice,
  type ViewerDiagnosis,
  viewerAdvice,
  viewerRefFromLog,
} from "./viewer.js";

export interface CiContext {
  root: string;
  template: Template;
  target: RepoTarget;
  gh: Gh;
  run: Runner;
}

/** Finds the project's GitHub repository and prepares gh for it. */
export async function openCi(root: string, template: Template, run: Runner): Promise<CiContext> {
  const target = await resolveRepo(run, root);
  return { root, template, target, gh: new Gh(target.repo, run, root), run };
}

/** Project-relative path of a job's saved failed-step log. */
export function logPath(job: CiJob): string {
  const name = job.job.name.replace(/[^A-Za-z0-9_.-]+/g, "_");
  return `${CI_DIR}/logs/${job.run.id}-${job.job.run_attempt}-${name}.failed.log`;
}

/**
 * The failed steps of a job's log, from `gh run view <run> --job <id> --attempt <n> --log-failed`,
 * saved once per job and read back afterwards.
 */
export async function failedLog(
  ctx: CiContext,
  job: CiJob,
): Promise<{ text: string; path: string }> {
  const rel = logPath(job);
  const abs = join(ctx.root, rel);
  if (existsSync(abs)) return { text: readFileSync(abs, "utf8"), path: rel };
  const text = await ctx.gh.cmd(
    [
      "run",
      "view",
      String(job.run.id),
      "--job",
      String(job.job.id),
      "--attempt",
      String(job.job.run_attempt),
      "--log-failed",
    ],
    `fetch the failed steps of ${job.job.name} in run ${job.run.id}`,
  );
  if (job.job.status === "completed") {
    ensureCiDir(ctx.root);
    mkdirSync(join(ctx.root, CI_DIR, "logs"), { recursive: true });
    writeFileAtomic(abs, text);
  }
  return { text, path: rel };
}

/** A commit's CI, read and judged. */
export interface CiReading {
  snapshot: CiSnapshot;
  verdicts: JobVerdict[];
  /** Saved failed-step logs, by job id. */
  logPaths: Map<number, string>;
  /** Logs that could not be fetched, with why. */
  logProblems: string[];
}

/** Reads the commit's latest runs and the logs of their failed jobs. */
export async function readCommit(ctx: CiContext, sha: string): Promise<CiReading> {
  const snapshot = await fetchSnapshot(ctx.gh, ctx.template, sha);
  const logs = new Map<number, string>();
  const logPaths = new Map<number, string>();
  const logProblems: string[] = [];
  for (const j of snapshot.jobs) {
    if (j.outcome !== "failed") continue;
    try {
      const { text, path } = await failedLog(ctx, j);
      logs.set(j.job.id, text);
      logPaths.set(j.job.id, path);
    } catch (err) {
      logProblems.push(`${j.job.name}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return { snapshot, verdicts: verdicts(snapshot, logs), logPaths, logProblems };
}

const MARK: Record<JobOutcome, string> = {
  passed: "passed",
  failed: "FAILED",
  running: "running",
  queued: "queued",
  skipped: "skipped",
  cancelled: "cancelled",
  other: "other",
};

/** One line of job states per workflow: "gds: gds passed, precheck running, …". */
export function progressLine(snapshot: CiSnapshot): string {
  if (snapshot.runs.length === 0) return `No runs yet for ${snapshot.commit.slice(0, 7)}.`;
  const parts = snapshot.runs.map((r) => {
    const jobs = [...snapshot.jobs, ...snapshot.unknownJobs].filter((j) => j.run.id === r.id);
    const name = r.path.replace(/^\.github\/workflows\//, "").replace(/\.ya?ml$/, "");
    if (jobs.length === 0) return `${name}: ${r.status.replace("_", " ")}`;
    return `${name}: ${jobs.map((j) => `${j.job.name} ${MARK[j.outcome]}`).join(", ")}`;
  });
  return parts.join(" | ");
}

export interface ReportExtras {
  decisions?: readonly RecordDecision[];
  /** Stage statuses after recording, for the table. */
  views?: readonly StageView[];
  /** Lines about viewer failures (viewer advice), placed after the table. */
  viewer?: string[];
  /** Whether the commit is on the remote; explains a commit with no runs. */
  pushed?: boolean;
  logPaths?: ReadonlyMap<number, string>;
  logProblems?: readonly string[];
}

/** The report by stage, as short text for the model and the user. */
export function formatCiReport(reading: CiReading, extras: ReportExtras = {}): string {
  const { snapshot } = reading;
  const sha = snapshot.commit.slice(0, 7);
  const lines: string[] = [];
  if (snapshot.runs.length === 0) {
    lines.push(
      `No GitHub Actions runs for ${sha} in ${snapshot.repo}.`,
      extras.pushed === false
        ? "The commit is not on GitHub yet: push it (/ship shows what would be pushed and asks first)."
        : "If it was pushed just now, the runs may not have started yet; tt_ci_watch waits for them. If they never start, check that Actions is enabled (tt_ci_setup).",
    );
    return lines.join("\n");
  }
  const runText = snapshot.runs
    .map(
      (r) =>
        `${r.name} run ${r.id}${r.run_attempt > 1 ? ` attempt ${r.run_attempt}` : ""} (${r.status === "completed" ? r.conclusion : r.status})`,
    )
    .join(", ");
  lines.push(
    `CI for ${sha} in ${snapshot.repo}: ${runText}${snapshot.done ? "" : ". Still running."}`,
  );
  lines.push("By stage:");
  const stageIds =
    extras.views?.map((v) => v.id) ??
    reading.snapshot.jobs.flatMap((j) => j.mapped?.stages.map((s) => s.stage) ?? []);
  const width = Math.max(8, ...stageIds.map((s) => s.length));
  for (const view of extras.views ?? []) {
    const jobs = snapshot.jobs.filter((j) => j.mapped?.stages.some((s) => s.stage === view.id));
    if (jobs.length === 0) continue;
    const job = jobs[0] as CiJob;
    const verdict = reading.verdicts.find((v) => v.job.job.id === job.job.id);
    const outcome = verdict?.outcomes.find((o) => o.stage === view.id);
    const silent = verdict?.silent.find((s) => s.stage === view.id);
    const decision = extras.decisions?.find((d) => d.outcome.stage === view.id);
    let detail: string;
    if (outcome) detail = outcome.summary;
    else if (silent) detail = silent.why;
    else detail = `${job.job.name} ${MARK[job.outcome]}`;
    const log = extras.logPaths?.get(job.job.id);
    const tail = [
      job.outcome === "failed" && log ? `log ${log}` : undefined,
      decision ? decision.reason : undefined,
      view.status !== "passed" && view.status !== "failed"
        ? `stage now ${view.status.replace("-", " ")}`
        : undefined,
    ].filter(Boolean);
    lines.push(
      `  ${view.id.padEnd(width)}  ${detail}${tail.length ? ` [${tail.join("; ")}]` : ""}`,
    );
  }
  for (const v of reading.verdicts) {
    if (v.log && v.log.items.length > 1) {
      lines.push(
        `Failed lines in ${v.job.job.name} (${extras.logPaths?.get(v.job.job.id) ?? "log"}):`,
        ...v.log.items.slice(0, 4).map((it) => `  line ${it.line}: ${it.text}`),
      );
    }
  }
  if (extras.viewer?.length) lines.push(...extras.viewer);
  const disagreements = (extras.decisions ?? []).flatMap((d) =>
    d.disagreement ? [d.disagreement] : [],
  );
  if (disagreements.length > 0) {
    lines.push(
      "Local and CI disagree:",
      ...disagreements.map((d: Disagreement) => `  ${d.message}`),
    );
  }
  for (const w of snapshot.missing) {
    lines.push(`No run of ${w.name} (${w.file}) on this commit, although it runs on push.`);
  }
  for (const j of snapshot.unknownJobs) {
    lines.push(
      `Job ${j.job.name} in ${j.workflow} is not in TapeLoop's registry (${MARK[j.outcome]}); the registry may be behind the template. It is not evidence for any stage.`,
    );
  }
  for (const r of snapshot.foreignRuns) {
    lines.push(
      `Not a template check: ${r.name} (${r.path}) ${r.status === "completed" ? r.conclusion : r.status}. TapeLoop records nothing from it and it does not block readiness.`,
    );
  }
  for (const j of snapshot.jobs) {
    if (j.mapped && j.mapped.stages.length === 0) {
      lines.push(
        `${j.job.name} (${j.workflow}) ${MARK[j.outcome]}: proves no stage. ${j.mapped.unmapped ?? ""}`,
      );
    }
  }
  for (const p of extras.logProblems ?? []) lines.push(`Could not read a log: ${p}`);
  return lines.join("\n");
}

/** Plans what to record from a reading: the commit's fingerprints against the working tree's. */
export function planEvidence(
  identity: ProjectIdentity,
  reading: CiReading,
): { decisions: RecordDecision[]; note?: string } {
  const template = identity.template;
  if (!template) return { decisions: [] };
  const outcomes = reading.verdicts.flatMap((v) => v.outcomes);
  if (outcomes.length === 0) return { decisions: [] };
  let source: FileSource;
  try {
    source = commitSource(identity.root, reading.snapshot.commit);
  } catch {
    return {
      decisions: [],
      note: `Commit ${reading.snapshot.commit.slice(0, 7)} is not in the local repository, so its CI results are not recorded as evidence. Fetch it (git fetch) and ask again.`,
    };
  }
  const atCommit = new Fingerprinter(identity.root, source);
  const working = new Fingerprinter(identity.root);
  const stage = (id: string) => template.stages.find((s) => s.id === id)?.inputs ?? [];
  return {
    decisions: decideRecords(outcomes, {
      template,
      commit: reading.snapshot.commit,
      records: readState(identity.root).state.stages,
      workingInputs: (id) => working.fingerprint(stage(id)),
      commitInputs: (id) => atCommit.fingerprint(stage(id)),
    }),
  };
}

/** The evidence fields and times a decision records. */
export function evidenceOf(decision: RecordDecision, commit: string) {
  const { job, run, workflow } = decision.outcome.job;
  return {
    outcome: {
      passed: decision.outcome.passed,
      workflow,
      job: job.name,
      runUrl: job.html_url,
      commit,
      runId: run.id,
      attempt: job.run_attempt,
      jobId: job.id,
      summary: decision.outcome.summary,
    },
    options: {
      inputs: decision.inputs,
      times: {
        startedAt: job.started_at ?? run.created_at,
        finishedAt: job.completed_at ?? run.updated_at,
      },
    },
  };
}

/** A failed viewer job, classified, with what TapeLoop says and offers. */
export interface ViewerFinding {
  job: CiJob;
  diagnosis: ViewerDiagnosis;
  advice: ViewerAdvice;
  rerun?: RerunSupport;
  failedRecoveries: number;
}

/**
 * Classifies each failed viewer job and works out the advice. A passing viewer clears the
 * repository's recovery record. The tt-gds-action ref is the one the job ran (its step name), else
 * the project's workflows', else the pin's.
 */
export async function viewerFindings(
  ctx: CiContext,
  reading: CiReading,
  fallbackRef: string,
): Promise<ViewerFinding[]> {
  const out: ViewerFinding[] = [];
  for (const v of reading.verdicts) {
    if (!v.job.mapped?.stages.some((s) => s.stage === "viewer")) continue;
    if (v.job.outcome === "passed") {
      clearRecoveries(ctx.root, ctx.gh.repo);
      continue;
    }
    if (!v.viewer) continue;
    const path = reading.logPaths.get(v.job.job.id);
    const log = path ? readFileSync(join(ctx.root, path), "utf8") : "";
    const ref = viewerRefFromLog(log) ?? fallbackRef;
    let rerun: RerunSupport | undefined;
    try {
      rerun = await rerunSupport(ctx.gh, ref);
    } catch {
      rerun = undefined;
    }
    const failed = failedRecoveries(
      readRecoveries(ctx.root),
      ctx.gh.repo,
      v.viewer.cause,
      v.job.job.started_at ?? v.job.run.created_at,
    );
    let pagesOn: boolean | undefined;
    if (v.viewer.cause === "pages-not-enabled") pagesOn = await pagesEnabled(ctx);
    out.push({
      job: v.job,
      diagnosis: v.viewer,
      advice: viewerAdvice(v.viewer, {
        failedRecoveries: failed,
        ...(rerun ? { rerun } : {}),
        ...(pagesOn === undefined ? {} : { pagesOn }),
      }),
      ...(rerun ? { rerun } : {}),
      failedRecoveries: failed,
    });
  }
  const viewerJobs = reading.verdicts.filter((v) =>
    v.job.mapped?.stages.some((s) => s.stage === "viewer"),
  );
  if (viewerJobs.length > 0) {
    const now = new Date().toISOString();
    saveViewerFindings(
      ctx.root,
      ctx.gh.repo,
      out.map((f) => savedFinding(ctx.gh.repo, f, now)),
    );
  }
  return out;
}

/**
 * Whether Pages publishes from GitHub Actions now (one API call), saved for tt_status; undefined
 * when it cannot be read.
 */
async function pagesEnabled(ctx: CiContext): Promise<boolean | undefined> {
  let enabled: boolean;
  try {
    const pages = await ctx.gh.api<{ build_type?: string }>(
      "repos/{repo}/pages",
      `read ${ctx.gh.repo}'s Pages settings`,
    );
    enabled = pages.build_type === "workflow";
  } catch (err) {
    if (!(err instanceof CiError) || err.kind !== "not-found") return undefined;
    enabled = false;
  }
  savePagesState(ctx.root, { repo: ctx.gh.repo, enabled, checked: new Date().toISOString() });
  return enabled;
}

/** A finding as `.tapeloop/ci/viewer.json` keeps it. */
export function savedFinding(repo: string, f: ViewerFinding, savedAt: string): SavedViewerFinding {
  return {
    repo,
    commit: f.job.run.head_sha,
    runId: f.job.run.id,
    attempt: f.job.job.run_attempt,
    jobId: f.job.job.id,
    cause: f.diagnosis.cause,
    ...(f.diagnosis.line === undefined ? {} : { line: f.diagnosis.line }),
    ...(f.diagnosis.text === undefined ? {} : { text: f.diagnosis.text }),
    notYourDesign: f.advice.notYourDesign,
    explanation: f.advice.explanation,
    offers: [...f.advice.offers],
    ...(f.advice.upstream ? { upstream: f.advice.upstream } : {}),
    ...(f.rerun ? { rerun: { supported: f.rerun.supported, why: f.rerun.why } } : {}),
    failedRecoveries: f.failedRecoveries,
    savedAt,
  };
}

/** What each recovery does, as one phrase ("start a fresh run of the gds workflow"). */
export const OFFER_TEXT: Record<RecoveryAction, string> = {
  "enable-pages": "enable Pages (GitHub Actions as the source), then start a fresh run",
  "fresh-run": "start a fresh run of the gds workflow",
  "rerun-failed": "re-run only the failed viewer job",
};

/** Text lines for viewer findings. */
export function formatViewerFindings(
  findings: readonly ViewerFinding[],
  repoPrivate?: boolean,
): string[] {
  const lines: string[] = [];
  for (const f of findings) {
    lines.push(
      `Viewer: ${f.advice.explanation}`,
      ...(f.diagnosis.line ? [`  (log line ${f.diagnosis.line}: ${f.diagnosis.text})`] : []),
    );
    if (f.rerun) lines.push(`  Re-running: ${f.rerun.why}`);
    if (f.advice.cause === "pages-not-enabled" && repoPrivate) {
      lines.push(
        "  The repository is private: Pages there needs a paid GitHub plan. If enabling fails for that reason, the ways out are making the repository public or upgrading the plan. The Pages site is public even when the repository is private.",
      );
    }
    if (f.advice.upstream) {
      lines.push(`  ${f.advice.upstream.message} ${f.advice.upstream.url}`);
    } else if (f.advice.offers.length > 0) {
      lines.push(
        `  TapeLoop can ${f.advice.offers.map((o) => OFFER_TEXT[o]).join(", or ")}. It asks first, because runs use your Actions minutes (tt_ci_recover or /ship).`,
      );
    }
  }
  return lines;
}
