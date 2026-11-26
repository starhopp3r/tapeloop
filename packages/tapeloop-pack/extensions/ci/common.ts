// What the CI tools and commands share: finding the project's GitHub repository, reading a
// commit's CI and recording it as stage evidence through the project model, and the flows that
// change something on GitHub. Those flows always show the exact command and ask first; without a
// UI they only say what would be run. Visibility has its own confirmation, never bundled.
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
  applyFix,
  type CiContext,
  CiError,
  type CiReading,
  checkSetup,
  defaultRunner,
  evidenceOf,
  formatCiReport,
  formatSetup,
  formatViewerFindings,
  isPlanRefusal,
  isPushed,
  openCi,
  PAGES_ARE_PUBLIC,
  type ProjectIdentity,
  PUBLIC_CONSEQUENCES,
  planEvidence,
  planRecovery,
  privatePagesWaysOut,
  type RecordDecision,
  type RecoveryAction,
  type RepoFacts,
  type Runner,
  readCommit,
  repoFacts,
  revParse,
  type SetupCheck,
  type SetupFix,
  StageError,
  startRecovery,
  type Template,
  type ViewerFinding,
  viewerFindings,
} from "@tapeloop/shared";
import type { ProjectModel } from "../core/project.ts";
import { confirmDialog, selectDialog, typedConfirmDialog } from "../ui/dialogs.ts";

export interface CiDeps {
  model: ProjectModel;
  /** Runs gh and git. Replaced in tests. */
  run?: Runner;
  /** Between polls while watching. */
  intervalMs?: number;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  now?: () => Date;
  /**
   * Hands a request to the agent as a user message (pi.sendUserMessage): /ship uses it to have the
   * runs watched by tt_ci_watch, which can be cancelled, as a command cannot. `idle` says whether
   * Pi is between runs; otherwise the message waits as a follow-up.
   */
  handOff?: (message: string, idle: boolean) => void;
}

/** A CI-capable project: its identity, template and GitHub repository. */
export interface CiProject {
  identity: ProjectIdentity & { template: Template };
  ci: CiContext;
}

/** Finds the project and its repository, or explains why there is none. */
export async function openProject(deps: CiDeps, cwd: string): Promise<CiProject> {
  const identity = deps.model.status(cwd).identity;
  if (!identity.isTinyTapeout || !identity.template) {
    throw new CiError(
      "other",
      `No TapeLoop project here, so there is no template CI to read. ${identity.notes.join(" ")}`.trim(),
    );
  }
  const ci = await openCi(identity.root, identity.template, deps.run ?? defaultRunner);
  return { identity: { ...identity, template: identity.template }, ci };
}

/** The commit to read: HEAD, or the revision the caller named. */
export async function resolveCommit(p: CiProject, commit?: string): Promise<string> {
  return revParse(p.ci.run, p.identity.root, commit?.trim() || "HEAD");
}

export interface CiResult {
  text: string;
  reading: CiReading;
  decisions: RecordDecision[];
  findings: ViewerFinding[];
  recorded: string[];
}

/**
 * Reads the commit's CI, records what the evidence rules allow through the project model, works
 * out viewer advice, and returns the report by stage.
 */
export async function readAndRecord(
  deps: CiDeps,
  cwd: string,
  p: CiProject,
  sha: string,
): Promise<CiResult> {
  const reading = await readCommit(p.ci, sha);
  const { decisions, note } = planEvidence(p.identity, reading);
  const recorded: string[] = [];
  const problems: string[] = [];
  for (const d of decisions) {
    if (!d.record) continue;
    const { outcome, options } = evidenceOf(d, sha);
    try {
      deps.model.recordStage(cwd, d.outcome.stage, "ci", outcome, options);
      recorded.push(d.outcome.stage);
    } catch (err) {
      if (!(err instanceof StageError)) throw err;
      problems.push(`${d.outcome.stage}: not recorded: ${err.message}`);
    }
  }
  const fallbackRef = p.identity.shuttle ?? p.identity.template.pin.shuttle;
  const findings = await viewerFindings(p.ci, reading, fallbackRef);
  let repoPrivate: boolean | undefined;
  if (findings.some((f) => f.advice.cause === "pages-not-enabled")) {
    repoPrivate = await repoFacts(p.ci.gh)
      .then((f) => f.private)
      .catch(() => undefined);
  }
  const pushed =
    reading.snapshot.runs.length === 0 ? await isPushed(p.ci.run, p.identity.root, sha) : undefined;
  const views = deps.model.status(cwd).stages;
  const text = [
    formatCiReport(reading, {
      decisions,
      views,
      viewer: formatViewerFindings(findings, repoPrivate),
      ...(pushed === undefined ? {} : { pushed }),
      logPaths: reading.logPaths,
      logProblems: reading.logProblems,
    }),
    ...(note ? [note] : []),
    ...problems,
  ].join("\n");
  return { text, reading, decisions, findings, recorded };
}

/** Writes a message: a notification with a UI, stderr without (stdout belongs to Pi). */
export async function say(
  ctx: ExtensionContext,
  message: string,
  level: "info" | "warning" | "error" = "info",
): Promise<void> {
  if (ctx.hasUI) {
    ctx.ui.notify(message, level);
    return;
  }
  await new Promise<void>((resolve) => process.stderr.write(`${message}\n`, () => resolve()));
}

export function errorText(err: unknown): string {
  if (err instanceof CiError || err instanceof StageError) return err.message;
  return `TapeLoop error: ${err instanceof Error ? err.message : String(err)}`;
}

const cmdText = (fix: SetupFix) => `gh ${fix.argv.join(" ")}`;

/**
 * Makes a repository public, only after its own confirmation and the repository's name typed
 * back. Returns what happened, for the report.
 */
export async function offerMakePublic(
  ctx: ExtensionContext,
  p: CiProject,
  fix: SetupFix,
): Promise<string> {
  if (!ctx.hasUI)
    return `Not changed: making ${p.ci.gh.repo} public needs your explicit confirmation in an interactive session. The command is: ${cmdText(fix)}`;
  // One panel in the TUI: the consequences, then the name typed back (ui/dialogs.ts).
  const answer = await typedConfirmDialog(
    ctx,
    `Make ${p.ci.gh.repo} public?`,
    `${PUBLIC_CONSEQUENCES}\n\n${PAGES_ARE_PUBLIC}\n\nTapeLoop will run:\n\n$ ${cmdText(fix)}`,
    p.ci.gh.repo,
  );
  if (answer === "declined") return `Left ${p.ci.gh.repo} private.`;
  if (answer === "mismatch") return `Left ${p.ci.gh.repo} private: the name typed did not match.`;
  await applyFix(p.ci.run, p.identity.root, fix);
  return `${p.ci.gh.repo} is now public.`;
}

/** Offers the two ways out when a private repository's plan cannot have Pages. */
export async function offerWaysOut(ctx: ExtensionContext, p: CiProject): Promise<string> {
  const ways = privatePagesWaysOut(p.ci.gh.repo);
  const lines = [
    `GitHub Pages cannot be enabled: ${p.ci.gh.repo} is private, and its plan does not support Pages for private repositories. ${PAGES_ARE_PUBLIC}`,
    `Way out 1: make the repository public. ${PUBLIC_CONSEQUENCES}`,
    `Way out 2: ${ways.upgrade.summary} ${ways.upgrade.url}`,
  ];
  if (!ctx.hasUI) return lines.join("\n");
  const pub = "Make the repository public (asks again before changing it)";
  const upgrade = "I will upgrade the plan myself";
  const choice = await selectDialog(ctx, lines.join("\n"), [pub, upgrade, "Leave it for now"]);
  if (choice === pub) return offerMakePublic(ctx, p, ways.makePublic);
  if (choice === upgrade)
    return `After upgrading, run /ci-setup again to enable Pages. Plans: ${ways.upgrade.url}`;
  return lines.join("\n");
}

/** Asks before one settings fix and runs it. A plan refusal for Pages turns into the ways out. */
async function offerFix(ctx: ExtensionContext, p: CiProject, check: SetupCheck): Promise<string> {
  const fix = check.fix as SetupFix;
  const ok = await confirmDialog(
    ctx,
    `${fix.summary}?`,
    `${check.name}: ${check.detail}\n\nTapeLoop will run:\n\n$ ${cmdText(fix)}\n\nOr by hand: ${check.manual ?? ""}`,
  );
  if (!ok) return `${check.name}: left as it is.`;
  try {
    await applyFix(p.ci.run, p.identity.root, fix);
    return `${check.name}: done (${fix.summary.toLowerCase()}).`;
  } catch (err) {
    if (check.id === "pages" && isPlanRefusal(err)) return offerWaysOut(ctx, p);
    return `${check.name}: ${errorText(err)}`;
  }
}

/**
 * Checks Actions and Pages. With a UI, offers each fix with its command and runs only what the
 * user accepts; without one, only reports.
 */
export async function runSetup(
  ctx: ExtensionContext,
  p: CiProject,
): Promise<{ text: string; ok: boolean; facts?: RepoFacts }> {
  const { facts, checks } = await checkSetup(p.ci.gh, { root: p.identity.root });
  const lines = formatSetup(facts, checks);
  const ok = checks.every(
    (c) => c.status === "ok" || (c.id === "access" && c.status === "unknown"),
  );
  if (!ctx.hasUI) {
    if (!ok)
      lines.push(
        "Nothing was changed. Run /ci-setup in an interactive session to be offered each fix.",
      );
    return { text: lines.join("\n"), ok, facts };
  }
  for (const c of checks) {
    if (c.status !== "fix") continue;
    if (c.fix) lines.push(await offerFix(ctx, p, c));
    else if (c.waysOut) lines.push(await offerWaysOut(ctx, p));
  }
  return { text: lines.join("\n"), ok, facts };
}

const ACTION_LABEL: Record<RecoveryAction, string> = {
  "enable-pages": "Enable Pages, then start a fresh run",
  "fresh-run": "Start a fresh run of the gds workflow",
  "rerun-failed": "Re-run only the failed viewer job",
};

/**
 * Offers the recoveries for a viewer finding, asks before starting one, and starts it. Never
 * starts anything without a UI. `only` limits the offer to one action.
 */
export async function offerRecovery(
  ctx: ExtensionContext,
  p: CiProject,
  finding: ViewerFinding,
  deps: CiDeps,
  only?: RecoveryAction,
): Promise<string> {
  const { advice } = finding;
  if (advice.upstream)
    return `${advice.explanation}\n${advice.upstream.message} ${advice.upstream.url}`;
  const offers = only ? advice.offers.filter((o) => o === only) : advice.offers;
  if (offers.length === 0) {
    return only && advice.offers.length > 0
      ? `${ACTION_LABEL[only]} is not a recovery for this failure. TapeLoop offers: ${advice.offers.map((o) => ACTION_LABEL[o]).join("; ")}.`
      : advice.explanation;
  }
  const plans = await Promise.all(offers.map((o) => planRecovery(p.ci, finding.job, o)));
  if (!ctx.hasUI) {
    return [
      advice.explanation,
      "TapeLoop never starts or re-runs a workflow without asking, because runs use your Actions minutes, and there is no UI to ask in. To recover, run one of:",
      ...plans.map((pl) => `- ${pl.summary}: ${pl.commands.join(" && ")}`),
    ].join("\n");
  }
  let plan = plans[0];
  if (plans.length > 1) {
    const labels = plans.map((pl) => ACTION_LABEL[pl.action]);
    const picked = await selectDialog(
      ctx,
      `${advice.explanation}\n\nHow should TapeLoop recover?`,
      [...labels, "Do nothing"],
    );
    plan = plans[labels.indexOf(picked ?? "")];
    if (!plan) return "No recovery started.";
  }
  if (!plan) return "No recovery started.";
  const ok = await confirmDialog(
    ctx,
    `${plan.summary}?`,
    `${advice.explanation}\n\n${plan.note}\n\nTapeLoop will run:\n\n${plan.commands.map((c) => `$ ${c}`).join("\n")}`,
  );
  if (!ok) return "No recovery started.";
  try {
    await startRecovery(p.ci, finding.job, finding.diagnosis.cause, plan, deps.now);
  } catch (err) {
    if (plan.action === "enable-pages" && isPlanRefusal(err)) return offerWaysOut(ctx, p);
    return `The recovery failed: ${errorText(err)}`;
  }
  return `Started: ${plan.summary}. Follow it with tt_ci_watch (or /ship, which watches when there is nothing to push).`;
}
