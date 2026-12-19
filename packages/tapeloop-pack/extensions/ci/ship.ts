// /ship: push the current branch so the template's GitHub Actions check it, then have the runs
// watched and reported by stage. It refuses a dirty working tree, shows exactly what will be pushed
// and where, and pushes only after the user confirms that exact push in a dialog (AGENTS.md: never
// push without an explicit confirmation, every time). Without a UI it shows the plan and pushes
// nothing.
//
// /ship does not watch inside the command. Pi gives extension commands no abort signal ("usually
// undefined in … extension commands", Pi docs/extensions.md, ctx.signal), so a watch there could
// not be stopped. It hands the watch to the agent instead, which runs tt_ci_watch, a tool Esc
// cancels; without a way to hand off, it says how to watch.
//
// Before the push, a project with no pin named (planned later) is warned that the template's docs
// job will fail on it, in the same confirmation: push anyway, or stop (ADR 0002, Amendments,
// 2026-11-27).
//
// /ci-setup: the first-time repository checks (Actions, Pages), offering each fix with its command.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { ExtensionAPI, ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import {
  hasNamedPin,
  PINS_PUSH_WARNING,
  type PushPlan,
  parseInfoYaml,
  planPush,
  push,
  uncommitted,
} from "@tapeloop/shared";
import { confirmDialog } from "../ui/dialogs.ts";
import { type CiDeps, type CiProject, errorText, openProject, runSetup, say } from "./common.ts";

/**
 * The push confirmation. For a public repository it adds the commits' author emails, which the
 * repository will show (ADR 0002, Amendments, 2026-11-25).
 */
export function describePush(plan: PushPlan, isPublic = false): string {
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
    ...(isPublic && plan.authors.length > 0
      ? [
          `Author email on these commits, which the public repository will show: ${plan.authors.join(", ")}.`,
        ]
      : []),
  ].join("\n");
}

/**
 * True when the project's info.yaml names no pin: Tiny Tapeout's docs check then fails. The working
 * tree is clean when /ship asks, so this is the commit being pushed.
 */
export function pinsUnnamed(root: string): boolean {
  const path = join(root, "info.yaml");
  if (!existsSync(path)) return false;
  const info = parseInfoYaml(readFileSync(path, "utf8")).info;
  return info !== undefined && !hasNamedPin(info.pinout);
}

/** The message that hands the watch to the agent, which runs the cancellable tt_ci_watch. */
export function watchRequest(sha: string): string {
  return `Watch the GitHub Actions runs for commit ${sha} with tt_ci_watch (commit "${sha}") and report the result by stage. If the viewer job failed with a known cause, explain it and offer the recovery with tt_ci_recover.`;
}

async function handOffWatch(ctx: ExtensionCommandContext, deps: CiDeps, sha: string, head: string) {
  const short = sha.slice(0, 7);
  if (deps.handOff && ctx.hasUI) {
    deps.handOff(watchRequest(sha), ctx.isIdle());
    await say(
      ctx,
      `${head}The agent now watches the runs for ${short} with tt_ci_watch and reports by stage. Press Esc to stop watching; the runs on GitHub carry on, and tt_ci_status reads them later.`,
    );
    return;
  }
  await say(
    ctx,
    `${head}To watch the runs for ${short}, ask the agent to run tt_ci_watch (Esc stops it), or read them later with tt_ci_status.`,
  );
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
      await handOffWatch(
        ctx,
        deps,
        plan.head,
        `Nothing to push: ${plan.branch} is already on ${p.ci.target.remote}/${plan.remoteBranch}. `,
      );
      return;
    }
    const pushText = describePush(plan, setup.facts ? !setup.facts.private : false);
    const text = pinsUnnamed(p.identity.root) ? `${PINS_PUSH_WARNING}\n\n${pushText}` : pushText;
    if (!ctx.hasUI) {
      await say(
        ctx,
        `${text}\n\nNot pushed: /ship pushes only after an explicit confirmation, which needs an interactive session.`,
        "warning",
      );
      return;
    }
    const ok = await confirmDialog(ctx, `Push to ${p.ci.target.repo}?`, text);
    if (!ok) {
      await say(ctx, "Not pushed.");
      return;
    }
    await push(p.ci.run, p.identity.root, plan);
    await handOffWatch(
      ctx,
      deps,
      plan.head,
      `Pushed ${plan.head.slice(0, 7)} to ${p.ci.target.remote}/${plan.remoteBranch}. `,
    );
  } catch (err) {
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
