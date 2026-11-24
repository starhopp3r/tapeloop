/**
 * CI results as stage evidence (docs/adr/0005-ci-checks.md).
 *
 * Each completed job proves the stages the registry maps it to. A result is recorded for the
 * commit the job ran on, with that commit's input fingerprint, so it goes stale exactly when the
 * stage's inputs in the working tree differ from the commit's. state.json holds one result per
 * stage, so a CI result never displaces a newer one for the working tree:
 *
 * | CI result's inputs        | Existing result                         | Recorded? |
 * |---------------------------|-----------------------------------------|-----------|
 * | any                       | a local run still in progress           | no        |
 * | any                       | this same CI job and attempt            | no (already there) |
 * | same as the working tree  | current local result, same outcome      | no (kept; CI agrees) |
 * | same as the working tree  | anything else                           | yes: CI is the final check |
 * | differ from working tree  | none                                    | yes (shows as stale) |
 * | differ from working tree  | stale, and older than the CI job        | yes |
 * | differ from working tree  | current, or newer                       | no |
 *
 * A local result whose inputs equal the commit's ran on the same content as CI. When the two
 * disagree TapeLoop says so (compare), whatever is recorded.
 */
import type { InputFingerprint } from "../project/fingerprint.js";
import type { StageRecord, StageView } from "../project/state.js";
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
    ? `${head} CI is the final check, so the stage now counts as failed. CI runs tt-support-tools' main branch and the pinned tool versions on GitHub's runner, so a difference in tool versions or environment is the likely cause; read CI's failed lines with tt_ci_logs.`
    : `${head} The stage now counts as passed on CI's evidence, but the local failure may point at the local tool environment; /doctor checks it.`;
}

export interface DecideContext {
  template: Template;
  commit: string;
  /** Current stage views (projectStatus), before anything is recorded. */
  views: readonly StageView[];
  /** state.json's records, before anything is recorded. */
  records: Readonly<Record<string, StageRecord>>;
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
    const existing = ctx.records[outcome.stage];
    const view = ctx.views.find((v) => v.id === outcome.stage);
    const ciResult = outcome.passed ? "passed" : "failed";
    const job = outcome.job.job;
    let disagreement: Disagreement | undefined;
    if (
      existing?.source === "local" &&
      existing.result !== "running" &&
      existing.result !== ciResult &&
      sameInputs(existing.inputs, inputs)
    ) {
      disagreement = {
        stage: outcome.stage,
        local: existing.result,
        ci: ciResult,
        job: job.name,
        message: disagreementText(outcome.stage, existing.result, ciResult, job.name, ctx.commit),
      };
    }
    const decide = (record: boolean, reason: string): RecordDecision => ({
      outcome,
      inputs,
      record,
      reason,
      ...(disagreement ? { disagreement } : {}),
    });
    if (existing?.result === "running" && view?.status === "in-progress") {
      return decide(false, "a local run of it is in progress");
    }
    if (
      existing?.source === "ci" &&
      existing.evidence.jobId === job.id &&
      existing.result === ciResult
    ) {
      return decide(false, "already recorded");
    }
    const current = view !== undefined && view.status !== "stale" && existing !== undefined;
    if (sameInputs(inputs, ctx.workingInputs(outcome.stage))) {
      if (current && existing?.source === "local" && existing.result === ciResult) {
        return decide(false, `kept the local result; CI agrees (${ciResult})`);
      }
      return decide(true, "recorded: CI ran on the working tree's inputs");
    }
    if (!existing)
      return decide(true, "recorded; it is stale, because the inputs changed since the commit");
    const ciTime = job.completed_at ?? outcome.job.run.updated_at;
    const existingTime = existing.finishedAt ?? existing.startedAt;
    if (view?.status === "stale" && ciTime > existingTime) {
      return decide(
        true,
        "recorded over an older stale result; it is stale too, because the inputs changed since the commit",
      );
    }
    return decide(
      false,
      "kept the newer result for the working tree; this commit's inputs differ from it",
    );
  });
}
