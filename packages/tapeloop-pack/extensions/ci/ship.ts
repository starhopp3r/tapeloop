// /ship: push the current branch so the template's GitHub Actions check it, then watch and report
// by stage. It refuses a dirty working tree, shows exactly what will be pushed and where, and
// pushes only after the user confirms that exact push in a dialog (CLAUDE.md: never push without
// an explicit confirmation, every time). Without a UI it shows the plan and pushes nothing.
//
// /ci-setup: the first-time repository checks (Actions, Pages), offering each fix with its command.
import type { ExtensionAPI, ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import {
  abortableSleep,
  type PushPlan,
  planPush,
  progressLine,
  push,
  uncommitted,
  watchCommit,
} from "@tapeloop/shared";
import {
  type CiDeps,
  type CiProject,
  errorText,
  offerRecovery,
  openProject,
  readAndRecord,
  runSetup,
  say,
} from "./common.ts";

const STATUS_KEY = "tapeloop-ci";

export function describePush(plan: PushPlan): string {
  const where = `${plan.target.remote} (${plan.target.url}), branch ${plan.remoteBranch}`;
  return [
    `Push ${plan.commits.length} commit${plan.commits.length === 1 ? "" : "s"} from ${plan.branch} to ${where}:`,
    ...plan.commits.slice(0, 20).map((c) => `  ${c}`),
    ...(plan.commits.length > 20 ? [`  and ${plan.commits.length - 20} more`] : []),
    ...(plan.stat ? ["", plan.stat] : []),
    "",
    `Command: git ${plan.argv.join(" ")}`,
    ...(plan.setUpstream ? [`(${plan.branch} has no upstream yet; this push sets it.)`] : []),
    `GitHub repository: https://github.com/${plan.target.repo}`,
  ].join("\n");
}

async function watchAndReport(
  ctx: ExtensionCommandContext,
  deps: CiDeps,
  p: CiProject,
  sha: string,
): Promise<void> {
  const watched = await watchCommit(p.ci, sha, {
    describe: progressLine,
    intervalMs: deps.intervalMs ?? 20_000,
    sleep: deps.sleep ?? abortableSleep,
    ...(ctx.signal ? { signal: ctx.signal } : {}),
    onProgress: (line) => {
      if (ctx.hasUI) ctx.ui.setStatus(STATUS_KEY, `CI ${sha.slice(0, 7)}: ${line}`);
    },
  });
  if (ctx.hasUI) ctx.ui.setStatus(STATUS_KEY, undefined);
  if (watched.end === "cancelled") {
    await say(
      ctx,
      `Stopped watching ${sha.slice(0, 7)}; the runs on GitHub carry on. tt_ci_status reads them later.`,
    );
    return;
  }
  const r = await readAndRecord(deps, ctx.cwd, p, sha);
  const head =
    watched.end === "no-runs"
      ? "No GitHub Actions runs appeared within 3 minutes of the push.\n"
      : watched.end === "timeout"
        ? "Stopped waiting; the runs are still going.\n"
        : "";
  const failed = r.reading.snapshot.jobs.some((j) => j.outcome === "failed");
  await say(ctx, head + r.text, failed ? "warning" : "info");
  for (const f of r.findings) {
    if (f.advice.offers.length === 0 && !f.advice.upstream) continue;
    await say(ctx, await offerRecovery(ctx, p, f, deps));
  }
}

export async function handleShip(ctx: ExtensionCommandContext, deps: CiDeps): Promise<void> {
  let p: CiProject;
  try {
    p = await openProject(deps, ctx.cwd);
  } catch (err) {
    await say(ctx, errorText(err), "error");
    return;
  }
  try {
    const dirty = await uncommitted(p.ci.run, p.identity.root);
    if (dirty.length > 0) {
      await say(
        ctx,
        [
          "The working tree is not clean, so /ship stops here: CI checks commits, and these changes would not be in it.",
          ...dirty.slice(0, 15).map((l) => `  ${l}`),
          ...(dirty.length > 15 ? [`  and ${dirty.length - 15} more`] : []),
          "Commit or stash them, then run /ship again.",
        ].join("\n"),
        "warning",
      );
      return;
    }
    const plan = await planPush(p.ci.run, p.identity.root, p.ci.target);
    const setup = await runSetup(ctx, p);
    if (!setup.ok) await say(ctx, setup.text, "warning");
    if (plan.commits.length === 0) {
      await say(
        ctx,
        `Nothing to push: ${plan.branch} is already on ${p.ci.target.remote}/${plan.remoteBranch}. Watching CI for ${plan.head.slice(0, 7)}.`,
      );
      await watchAndReport(ctx, deps, p, plan.head);
      return;
    }
    const text = describePush(plan);
    if (!ctx.hasUI) {
      await say(
        ctx,
        `${text}\n\nNot pushed: /ship pushes only after an explicit confirmation, which needs an interactive session.`,
        "warning",
      );
      return;
    }
    const ok = await ctx.ui.confirm(`Push to ${p.ci.target.repo}?`, text);
    if (!ok) {
      await say(ctx, "Not pushed.");
      return;
    }
    await push(p.ci.run, p.identity.root, plan);
    await say(
      ctx,
      `Pushed ${plan.head.slice(0, 7)} to ${p.ci.target.remote}/${plan.remoteBranch}. Watching CI.`,
    );
    await watchAndReport(ctx, deps, p, plan.head);
  } catch (err) {
    if (ctx.hasUI) ctx.ui.setStatus(STATUS_KEY, undefined);
    await say(ctx, errorText(err), "error");
  }
}

export async function handleCiSetup(ctx: ExtensionCommandContext, deps: CiDeps): Promise<void> {
  try {
    const p = await openProject(deps, ctx.cwd);
    const { text, ok } = await runSetup(ctx, p);
    await say(ctx, text, ok ? "info" : "warning");
  } catch (err) {
    await say(ctx, errorText(err), "error");
  }
}

export function registerShip(pi: ExtensionAPI, deps: CiDeps): void {
  pi.registerCommand("ship", {
    description:
      "Push the current branch for the template's GitHub Actions (asks first), then watch the runs and report by stage",
    handler: async (_args, ctx) => handleShip(ctx, deps),
  });
  pi.registerCommand("ci-setup", {
    description:
      "Check that GitHub Actions and Pages are set up for the template's CI, offering each fix",
    handler: async (_args, ctx) => handleCiSetup(ctx, deps),
  });
}
