/**
 * The latest GitHub Actions results for one commit, matched to the template's registry
 * (docs/templates.md, "CI jobs and stages").
 *
 * For each workflow file TapeLoop takes the newest run on the commit (a push and a later manual
 * dispatch are two runs) and the jobs of that run's latest attempt. GitHub copies the jobs a
 * re-run did not repeat into the new attempt, so the latest attempt holds every job.
 */
import type { Template, TemplateWorkflow, WorkflowJob } from "../templates.js";
import type { Gh } from "./gh.js";

/** The fields TapeLoop reads from GitHub's workflow run object. */
export interface GhRun {
  id: number;
  name: string;
  /** The workflow file, e.g. ".github/workflows/gds.yaml". */
  path: string;
  head_sha: string;
  head_branch: string | null;
  event: string;
  status: string;
  conclusion: string | null;
  run_attempt: number;
  run_number: number;
  html_url: string;
  created_at: string;
  updated_at: string;
  run_started_at?: string;
}

export interface GhStep {
  name: string;
  status: string;
  conclusion: string | null;
  number: number;
  started_at?: string | null;
  completed_at?: string | null;
}

export interface GhJob {
  id: number;
  run_id: number;
  run_attempt: number;
  name: string;
  status: string;
  conclusion: string | null;
  html_url: string;
  head_sha: string;
  started_at?: string | null;
  completed_at?: string | null;
  steps?: GhStep[];
}

export type JobOutcome =
  | "passed"
  | "failed"
  | "running"
  | "queued"
  | "skipped"
  | "cancelled"
  | "other";

/** GitHub's status and conclusion as one word. */
export function outcomeOf(x: { status: string; conclusion: string | null }): JobOutcome {
  if (x.status !== "completed") return x.status === "in_progress" ? "running" : "queued";
  switch (x.conclusion) {
    case "success":
      return "passed";
    case "failure":
    case "timed_out":
    case "startup_failure":
      return "failed";
    case "cancelled":
      return "cancelled";
    case "skipped":
      return "skipped";
    default:
      return "other";
  }
}

/** One job of the commit's latest run of a workflow. */
export interface CiJob {
  /** The workflow file. */
  workflow: string;
  run: GhRun;
  job: GhJob;
  outcome: JobOutcome;
  /** The registry's entry for this job, when the template ships it. */
  mapped?: WorkflowJob;
}

export interface CiSnapshot {
  repo: string;
  commit: string;
  /** The newest run of each workflow on the commit. */
  runs: GhRun[];
  /** Jobs of those runs that the template ships. */
  jobs: CiJob[];
  /** Template workflows that run on push but have no run on this commit. */
  missing: TemplateWorkflow[];
  /** Runs of workflows the template does not ship: shown, never evidence, never blocking. */
  foreignRuns: GhRun[];
  /** Jobs in a template workflow that the registry does not list. */
  unknownJobs: CiJob[];
  /** True when every run on the commit has completed. */
  done: boolean;
}

/** The job's id in the workflow file: GitHub names a matrix job "id (values)". */
function jobMatches(job: GhJob, id: string): boolean {
  return job.name === id || job.name.startsWith(`${id} (`);
}

/** The newest run per workflow file. */
export function latestRuns(runs: readonly GhRun[]): GhRun[] {
  const best = new Map<string, GhRun>();
  for (const r of runs) {
    const prev = best.get(r.path);
    if (
      !prev ||
      r.created_at > prev.created_at ||
      (r.created_at === prev.created_at && r.id > prev.id)
    ) {
      best.set(r.path, r);
    }
  }
  return [...best.values()].sort((a, b) => a.path.localeCompare(b.path));
}

/** Every run on a commit, newest first. */
export async function listRuns(gh: Gh, sha: string): Promise<GhRun[]> {
  const body = await gh.api<{ workflow_runs?: GhRun[] }>(
    `repos/{repo}/actions/runs?head_sha=${sha}&per_page=100`,
    `list the workflow runs for ${sha.slice(0, 7)} in ${gh.repo}`,
  );
  return Array.isArray(body?.workflow_runs) ? body.workflow_runs : [];
}

/** The jobs of a run's latest attempt, or of the given attempt. */
export async function listJobs(gh: Gh, runId: number, attempt?: number): Promise<GhJob[]> {
  const path =
    attempt === undefined
      ? `repos/{repo}/actions/runs/${runId}/jobs?per_page=100`
      : `repos/{repo}/actions/runs/${runId}/attempts/${attempt}/jobs?per_page=100`;
  const body = await gh.api<{ jobs?: GhJob[] }>(path, `list the jobs of run ${runId}`);
  return Array.isArray(body?.jobs) ? body.jobs : [];
}

/** Matches runs and jobs to the template's registry. Pure, for tests. */
export function buildSnapshot(
  template: Template,
  repo: string,
  commit: string,
  allRuns: readonly GhRun[],
  jobsByRun: ReadonlyMap<number, readonly GhJob[]>,
): CiSnapshot {
  const runs = latestRuns(allRuns);
  const jobs: CiJob[] = [];
  const unknownJobs: CiJob[] = [];
  const foreignRuns: GhRun[] = [];
  for (const run of runs) {
    const wf = template.workflows.find((w) => w.file === run.path);
    if (!wf) {
      foreignRuns.push(run);
      continue;
    }
    for (const job of jobsByRun.get(run.id) ?? []) {
      const mapped = wf.jobs.find((j) => jobMatches(job, j.id));
      const entry: CiJob = {
        workflow: wf.file,
        run,
        job,
        outcome: outcomeOf(job),
        ...(mapped ? { mapped } : {}),
      };
      (mapped ? jobs : unknownJobs).push(entry);
    }
  }
  const missing = template.workflows.filter(
    (w) => w.runsOnPush && !runs.some((r) => r.path === w.file),
  );
  return {
    repo,
    commit,
    runs,
    jobs,
    missing,
    foreignRuns,
    unknownJobs,
    done: runs.every((r) => r.status === "completed"),
  };
}

/** Reads the commit's runs and their jobs from GitHub. */
export async function fetchSnapshot(gh: Gh, template: Template, sha: string): Promise<CiSnapshot> {
  const runs = latestRuns(await listRuns(gh, sha));
  const jobsByRun = new Map<number, GhJob[]>();
  for (const run of runs) {
    if (template.workflows.some((w) => w.file === run.path)) {
      jobsByRun.set(run.id, await listJobs(gh, run.id));
    }
  }
  return buildSnapshot(template, gh.repo, sha, runs, jobsByRun);
}
