/**
 * CI results as stage evidence (docs/adr/0005-ci-checks.md).
 *
 * Each completed job proves the stages the registry maps it to. A result is recorded for the
 * commit the job ran on, with that commit's input fingerprint, so it goes stale exactly when the
 * stage's inputs in the working tree differ from the commit's. state.json keeps the latest result
 * per source (ADR 0003), so CI writes only its own slot and never touches a local result. Within
 * that slot a CI result for an older commit never displaces one for the working tree:
 *
 * | This CI result                     | CI result already recorded              | Recorded? |
 * |------------------------------------|-----------------------------------------|-----------|
 * | the same job and outcome           | (it is this one)                        | no        |
 * | on the working tree's inputs       | anything                                | yes       |
 * | on other inputs                    | none                                    | yes (shows as stale) |
 * | on other inputs                    | one on the working tree's inputs        | no        |
 * | on other inputs                    | an older one on other inputs            | yes       |
 *
 * A local result whose inputs equal the commit's ran on the same content as CI; when the outcomes
 * differ the stage shows the disagreement, and the CI report explains it.
 */
import type { InputFingerprint } from "../project/fingerprint.js";
import type { StageEvidence } from "../project/state.js";
import type { Template } from "../templates.js";
import { type FailedLogSummary, precheckFromLog, summarizeFailedLog } from "./logs.js";
import type { CiJob, CiSnapshot } from "./runs.js";
import { classifyViewerFailure, type ViewerDiagnosis } from "./viewer.js";

/** What one CI job says about one stage. */
export interface StageOutcome {
  stage: string;
  job: CiJob;
  passed: boolean;
  /** One line for the stage table and the evidence. */
  summary: string;
}

/** A job's verdict: its stage outcomes, and what it said nothing about and why. */
export interface JobVerdict {
  job: CiJob;
  outcomes: StageOutcome[];
  /** Stages the job maps to but this result proves nothing about, with the reason. */
  silent: { stage: string; why: string }[];
  /** The failed-step summary, for failed jobs whose log was read. */
  log?: FailedLogSummary;
  /** For a failed viewer job: the classified cause. */
  viewer?: ViewerDiagnosis;
}

function jobLabel(j: CiJob): string {
  return `${j.workflow.replace(/^\.github\/workflows\//, "")} ${j.job.name}`;
}

/**
 * The verdict of each completed job. `logs` holds failed-step logs by job id; a failed job without
 * one still fails its plain stages, but a precheck-check stage then stays silent.
 */
export function verdicts(snapshot: CiSnapshot, logs: ReadonlyMap<number, string>): JobVerdict[] {
  const out: JobVerdict[] = [];
  for (const j of snapshot.jobs) {
    if (!j.mapped || (j.outcome !== "passed" && j.outcome !== "failed")) continue;
    const log = logs.get(j.job.id);
    const summary =
      j.outcome === "failed" && log !== undefined ? summarizeFailedLog(log) : undefined;
    const viewer =
      j.outcome === "failed" &&
      log !== undefined &&
      j.mapped.stages.some((s) => s.stage === "viewer")
        ? classifyViewerFailure(log)
        : undefined;
    const why =
      j.outcome === "passed"
        ? `${jobLabel(j)} passed in CI`
        : `${jobLabel(j)} failed in CI${summary?.items[0] ? `: ${summary.items[0].text}` : ""}`;
    const v: JobVerdict = {
      job: j,
      outcomes: [],
      silent: [],
      ...(summary ? { log: summary } : {}),
      ...(viewer ? { viewer } : {}),
    };
    for (const s of j.mapped.stages) {
      if (!s.precheckChecks || j.outcome === "passed") {
        v.outcomes.push({ stage: s.stage, job: j, passed: j.outcome === "passed", summary: why });
        continue;
      }
      const table = log === undefined ? undefined : precheckFromLog(log);
      const hit = table?.filter((c) => !c.passed && s.precheckChecks?.includes(c.name)) ?? [];
      if (hit.length > 0) {
        v.outcomes.push({
          stage: s.stage,
          job: j,
          passed: false,
          summary: `${jobLabel(j)} failed in CI: ${hit.map((c) => `${c.name} (${c.message || "failed"})`).join(", ")}`,
        });
      } else {
        const failed = table?.filter((c) => !c.passed).map((c) => c.name) ?? [];
        v.silent.push({
          stage: s.stage,
          why:
            log === undefined
              ? `precheck failed, and its log was not read, so TapeLoop cannot tell whether ${s.precheckChecks.join(", ")} failed`
              : table === undefined
                ? "precheck failed before its checks ran, so it says nothing about DRC"
                : `precheck failed on ${failed.join(", ")}, not on ${s.precheckChecks.join(", ")}, so DRC is unaffected`,
        });
      }
    }
    out.push(v);
  }
  return out;
}

/** True when two fingerprints describe the same files and fields. */
export function sameInputs(a: InputFingerprint, b: InputFingerprint): boolean {
  const keys = (o: Record<string, unknown>) => Object.keys(o).sort();
  const fa = keys(a.files);
  const fb = keys(b.files);
  if (fa.length !== fb.length || fa.some((k, i) => k !== fb[i] || a.files[k] !== b.files[k])) {
    return false;
  }
  const xa = keys(a.fields);
  const xb = keys(b.fields);
  return (
    xa.length === xb.length &&
    xa.every((k, i) => k === xb[i] && JSON.stringify(a.fields[k]) === JSON.stringify(b.fields[k]))
  );
}

/** A local result and a CI result on the same content that disagree. */
export interface Disagreement {
  stage: string;
  local: "passed" | "failed";
  ci: "passed" | "failed";
  job: string;
  message: string;
}

export interface RecordDecision {
  outcome: StageOutcome;
  /** The commit's fingerprint of the stage's inputs. */
  inputs: InputFingerprint;
  record: boolean;
  /** Why it is or is not recorded, short. */
  reason: string;
  disagreement?: Disagreement;
}

function disagreementText(
  stage: string,
  local: string,
  ci: string,
  job: string,
  commit: string,
): string {
  const head = `${stage}: the local run ${local} but CI's ${job} job ${ci} on the same inputs (commit ${commit.slice(0, 7)}).`;
  return local === "passed"
    ? `${head} The stage counts as failed while either result failed. CI runs tt-support-tools' main branch and the pinned tool versions on GitHub's runner, so a difference in tool versions or environment is the likely cause; read CI's failed lines with tt_ci_logs.`
    : `${head} The stage counts as failed while either result failed. The local failure may point at the local tool environment (/doctor checks it); a new local run replaces it.`;
}

export interface DecideContext {
  template: Template;
  commit: string;
  /** state.json's results per stage and source, before anything is recorded. */
  records: Readonly<Record<string, StageEvidence>>;
  /** The stage's inputs in the working tree now. */
  workingInputs: (stage: string) => InputFingerprint;
  /** The stage's inputs at the commit. */
  commitInputs: (stage: string) => InputFingerprint;
}

/** Decides, per stage outcome, whether to record it, following the table at the top. */
export function decideRecords(
  outcomes: readonly StageOutcome[],
  ctx: DecideContext,
): RecordDecision[] {
  const order = new Map(ctx.template.stages.map((s, i) => [s.id, i]));
  const sorted = [...outcomes].sort(
    (a, b) => (order.get(a.stage) ?? 0) - (order.get(b.stage) ?? 0),
  );
  return sorted.map((outcome): RecordDecision => {
    const inputs = ctx.commitInputs(outcome.stage);
    const local = ctx.records[outcome.stage]?.local;
    const existing = ctx.records[outcome.stage]?.ci;
    const ciResult = outcome.passed ? "passed" : "failed";
    const job = outcome.job.job;
    let disagreement: Disagreement | undefined;
    if (
      local &&
      local.result !== "running" &&
      local.result !== "unjudged" &&
      local.result !== ciResult &&
      sameInputs(local.inputs, inputs)
    ) {
      disagreement = {
        stage: outcome.stage,
        local: local.result,
        ci: ciResult,
        job: job.name,
        message: disagreementText(outcome.stage, local.result, ciResult, job.name, ctx.commit),
      };
    }
    const decide = (record: boolean, reason: string): RecordDecision => ({
      outcome,
      inputs,
      record,
      reason,
      ...(disagreement ? { disagreement } : {}),
    });
    if (existing?.evidence.jobId === job.id && existing.result === ciResult) {
      return decide(false, "already recorded");
    }
    const working = ctx.workingInputs(outcome.stage);
    if (sameInputs(inputs, working))
      return decide(true, "recorded: CI ran on the working tree's inputs");
    if (!existing) {
      return decide(true, "recorded; it is stale, because the inputs changed since the commit");
    }
    if (sameInputs(existing.inputs, working)) {
      return decide(false, "kept the CI result on the working tree's inputs; this commit's differ");
    }
    const ciTime = job.completed_at ?? outcome.job.run.updated_at;
    const existingTime = existing.finishedAt ?? existing.startedAt;
    const ciMs = Date.parse(ciTime);
    const existingMs = Date.parse(existingTime);
    const newer =
      !Number.isNaN(ciMs) && !Number.isNaN(existingMs) ? ciMs > existingMs : ciTime > existingTime;
    if (newer) {
      return decide(true, "recorded over an older CI result; both are stale for the working tree");
    }
    return decide(false, "kept a newer CI result");
  });
}
