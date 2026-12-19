/**
 * Viewer recoveries: the exact gh command for each, shown to the user before it runs. TapeLoop
 * never starts or re-runs a workflow on its own, because runs use the user's Actions minutes; the
 * caller asks first and only then calls startRecovery.
 */
import type { CiContext } from "./check.js";
import { CiError } from "./gh.js";
import { addRecovery } from "./recoveries.js";
import type { CiJob } from "./runs.js";
import { applyFix, enablePagesFix } from "./setup.js";
import type { RecoveryAction, ViewerCause } from "./viewer.js";

export interface RecoveryPlan {
  action: RecoveryAction;
  /** One line: what happens. */
  summary: string;
  /** Arguments to `gh`, run in order. */
  steps: string[][];
  /** The commands as the user would type them. */
  commands: string[];
  /** What it costs or changes, for the confirmation. */
  note: string;
}

function workflowFile(job: CiJob): string {
  return job.workflow.replace(/^\.github\/workflows\//, "");
}

/** Plans a recovery for a failed viewer job. Reads Pages settings for "enable-pages". */
export async function planRecovery(
  ctx: CiContext,
  job: CiJob,
  action: RecoveryAction,
): Promise<RecoveryPlan> {
  const branch = job.run.head_branch ?? ctx.target.branch;
  const fresh = [
    "workflow",
    "run",
    workflowFile(job),
    ...(branch ? ["--ref", branch] : []),
    "-R",
    ctx.gh.repo,
  ];
  const freshNote = `A fresh run of ${workflowFile(job)} runs every job again on the current tip of ${branch ?? "the default branch"}, which uses Actions minutes.`;
  switch (action) {
    case "fresh-run":
      return {
        action,
        summary: `Start a fresh run of ${workflowFile(job)}`,
        steps: [fresh],
        commands: [`gh ${fresh.join(" ")}`],
        note: freshNote,
      };
    case "rerun-failed": {
      const argv = [
        "run",
        "rerun",
        String(job.run.id),
        "--job",
        String(job.job.id),
        "-R",
        ctx.gh.repo,
      ];
      return {
        action,
        summary: `Re-run the failed ${job.job.name} job of run ${job.run.id}`,
        steps: [argv],
        commands: [`gh ${argv.join(" ")}`],
        note: `Only the ${job.job.name} job runs again, as attempt ${job.job.run_attempt + 1} of run ${job.run.id}.`,
      };
    }
    case "enable-pages": {
      let exists = false;
      try {
        await ctx.gh.api("repos/{repo}/pages", `read ${ctx.gh.repo}'s Pages settings`);
        exists = true;
      } catch (err) {
        if (!(err instanceof CiError) || err.kind !== "not-found") throw err;
      }
      const fix = enablePagesFix(ctx.gh.repo, exists);
      return {
        action,
        summary: `${fix.summary}, then start a fresh run of ${workflowFile(job)}`,
        steps: [fix.argv, fresh],
        commands: [`gh ${fix.argv.join(" ")}`, `gh ${fresh.join(" ")}`],
        note: `This changes the repository's Pages settings and creates its github-pages environment. ${freshNote}`,
      };
    }
  }
}

/** Runs a recovery the user agreed to, and records it so failed recoveries can be counted. */
export async function startRecovery(
  ctx: CiContext,
  job: CiJob,
  cause: ViewerCause,
  plan: RecoveryPlan,
  now: () => Date = () => new Date(),
): Promise<void> {
  const at = now().toISOString();
  for (const argv of plan.steps) {
    await applyFix(ctx.run, ctx.root, { summary: plan.summary, argv });
  }
  addRecovery(ctx.root, {
    repo: ctx.gh.repo,
    cause,
    action: plan.action,
    at,
    fromRun: job.run.id,
    fromAttempt: job.job.run_attempt,
    commit: job.run.head_sha,
  });
}
