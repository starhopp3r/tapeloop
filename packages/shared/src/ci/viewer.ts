/**
 * Viewer job failures that are not the user's design (CLAUDE.md, "CI session: viewer failures").
 *
 * The viewer job publishes the layout viewer to GitHub Pages: it uploads a `github-pages` artifact
 * with actions/upload-pages-artifact and deploys it with actions/deploy-pages in the same job.
 * Three known causes fail it, all seen in the scratch repository on 2026-11-23 and 24:
 *
 * - Pages is not enabled: "Failed to create deployment (status: 404) … Ensure GitHub Pages has
 *   been enabled".
 * - A re-run on a tt-gds-action ref whose viewer uploads every attempt under the same name:
 *   "Multiple artifacts named "github-pages" were unexpectedly found for this workflow run".
 * - The upstream race (actions/deploy-pages#451): the upload succeeded, and deploy-pages looked a
 *   moment later and found nothing: "No artifacts named "github-pages" were found".
 *
 * Whether re-running a failed viewer job can work is a property of the tt-gds-action ref, derived
 * from that ref's `viewer/action.yml` (rerunSupport), never from a list of templates.
 */
import { CiError, type Gh } from "./gh.js";
import { parseLog } from "./logs.js";

export type ViewerCause =
  | "pages-not-enabled"
  | "duplicate-artifact"
  | "missing-artifact"
  | "unknown";

export interface ViewerDiagnosis {
  cause: ViewerCause;
  /** The log line that decided it. */
  line?: number;
  text?: string;
  /** For "unknown": why none of the known causes fits. */
  note?: string;
}

export const DEPLOY_PAGES_RACE_ISSUE = "https://github.com/actions/deploy-pages/issues/451";
export const PAGES_FAQ =
  "https://tinytapeout.com/faq/#my-github-action-is-failing-on-the-pages-part";
export const PAGES_PLANS_URL =
  "https://docs.github.com/en/get-started/learning-about-github/githubs-plans";

const PAGES_404 =
  /Failed to create deployment \(status: 404\).*Ensure GitHub Pages has been enabled/;
const DUPLICATE = /Multiple artifacts named "github-pages[^"]*" were unexpectedly found/;
const MISSING = /No artifacts named "github-pages[^"]*" were found for this workflow run/;
const UPLOADED =
  /^Artifact github-pages\S* (?:successfully finalized|has been successfully uploaded)/;

/**
 * Classifies a failed viewer job from its failed-step log. A log with none of the three known
 * messages, or a missing artifact without a successful upload before it, is "unknown".
 */
export function classifyViewerFailure(log: string): ViewerDiagnosis {
  let uploaded = false;
  for (const l of parseLog(log)) {
    const text = l.text.replace(/^##\[error\]/, "");
    if (UPLOADED.test(text)) uploaded = true;
    if (PAGES_404.test(text)) return { cause: "pages-not-enabled", line: l.line, text };
    if (DUPLICATE.test(text)) return { cause: "duplicate-artifact", line: l.line, text };
    if (MISSING.test(text)) {
      if (uploaded) return { cause: "missing-artifact", line: l.line, text };
      return {
        cause: "unknown",
        line: l.line,
        text,
        note: "deploy-pages found no artifact, but the log shows no successful upload before it, so this is not the known race.",
      };
    }
  }
  return { cause: "unknown", note: "None of the three known viewer failures appears in the log." };
}

/** True when a viewer log shows a finished deployment ("Reported success!" from deploy-pages). */
export function viewerDeployed(log: string): boolean {
  return parseLog(log).some((l) => l.text === "Reported success!");
}

/** What a recovery does. */
export type RecoveryAction = "enable-pages" | "fresh-run" | "rerun-failed";

export interface RerunSupport {
  /** The tt-gds-action ref that was checked. */
  ref: string;
  /** True when re-running a failed viewer job can succeed on this ref. */
  supported: boolean;
  /** Where the answer came from, for the user. */
  why: string;
}

/**
 * Reads tt-gds-action's `viewer/action.yml` at the ref. The upload names its artifact per run
 * attempt (`github-pages-${{ github.run_attempt }}`, tt-gds-action commit 16c727e) on refs where a
 * re-run can succeed; with a fixed name, every attempt's artifact stays in the run and deploy-pages
 * refuses the second one.
 */
export function rerunSupportFromAction(ref: string, actionYml: string): RerunSupport {
  const upload = actionYml.slice(actionYml.indexOf("upload-pages-artifact"));
  const perAttempt = /name:\s*\S*\$\{\{\s*github\.run_attempt\s*\}\}/.test(
    upload.slice(
      0,
      upload.indexOf("deploy-pages") === -1 ? undefined : upload.indexOf("deploy-pages"),
    ),
  );
  return perAttempt
    ? {
        ref,
        supported: true,
        why: `tt-gds-action@${ref} names the Pages artifact per run attempt, so a re-run uploads its own.`,
      }
    : {
        ref,
        supported: false,
        why: `tt-gds-action@${ref} uploads every attempt's Pages artifact as "github-pages", so a re-run finds two and fails; only a fresh run can pass.`,
      };
}

/** Fetches `viewer/action.yml` at the ref through gh and derives re-run support from it. */
export async function rerunSupport(gh: Gh, ref: string): Promise<RerunSupport> {
  const body = await gh.api<{ content?: string; encoding?: string }>(
    `repos/TinyTapeout/tt-gds-action/contents/viewer/action.yml?ref=${encodeURIComponent(ref)}`,
    `read tt-gds-action's viewer/action.yml at ${ref}`,
  );
  if (body.encoding !== "base64" || typeof body.content !== "string") {
    throw new CiError(
      "other",
      `GitHub returned viewer/action.yml at ${ref} in an unexpected form.`,
    );
  }
  return rerunSupportFromAction(ref, Buffer.from(body.content, "base64").toString("utf8"));
}

/** The tt-gds-action ref a viewer job ran, from its step name ("Run TinyTapeout/tt-gds-action/viewer@ttsky26d"). */
export function viewerRefFromLog(log: string): string | undefined {
  for (const l of parseLog(log)) {
    const m = /TinyTapeout\/tt-gds-action\/viewer@([A-Za-z0-9._-]+)/.exec(`${l.step} ${l.text}`);
    if (m) return m[1];
  }
  return undefined;
}

/** What TapeLoop tells the user about a viewer failure and what it offers. */
export interface ViewerAdvice {
  cause: ViewerCause;
  /** False only for unknown failures, which may be the design or the workflow. */
  notYourDesign: boolean;
  /** One or two sentences. */
  explanation: string;
  /** The recoveries TapeLoop may offer, best first. Empty once it has stopped offering. */
  offers: RecoveryAction[];
  /** Set once two recoveries for this cause have failed: the issue is upstream. */
  upstream?: { message: string; url: string };
}

export interface AdviceContext {
  /** Re-run support of the ref the viewer ran; undefined when it could not be read. */
  rerun?: RerunSupport;
  /** Failed recoveries recorded for this cause since the viewer last passed. */
  failedRecoveries: number;
  /** Pages publishes from GitHub Actions now, as read when advising; undefined when unknown. */
  pagesOn?: boolean;
}

/** The most failed recoveries for one cause before TapeLoop stops offering. */
export const MAX_RECOVERIES = 2;

export function viewerAdvice(diag: ViewerDiagnosis, ctx: AdviceContext): ViewerAdvice {
  const stop = ctx.failedRecoveries >= MAX_RECOVERIES;
  const rerunOk = ctx.rerun?.supported === true;
  switch (diag.cause) {
    case "pages-not-enabled":
      // Enabled since that run (O1 of the 2026-11-25 end-to-end test): only a fresh run is left.
      if (ctx.pagesOn && !stop)
        return {
          cause: diag.cause,
          notYourDesign: true,
          explanation:
            "This is not a problem with your design: GitHub Pages was not enabled when this run's viewer job deployed. It is enabled now, so a fresh run of the gds workflow can publish the layout viewer.",
          offers: ["fresh-run"],
        };
      return {
        cause: diag.cause,
        notYourDesign: true,
        explanation:
          "This is not a problem with your design: GitHub Pages is not enabled for the repository, so the viewer job had nowhere to publish the layout viewer. Enable Pages with GitHub Actions as the source, then start a fresh run.",
        offers: stop ? [] : ["enable-pages", "fresh-run"],
        ...(stop
          ? {
              upstream: {
                message: `Pages still refused the deployment after ${ctx.failedRecoveries} attempts to enable it and run again. TapeLoop has stopped offering; this needs a look at the repository's Pages settings on GitHub (Settings → Pages) and Tiny Tapeout's notes on it.`,
                url: PAGES_FAQ,
              },
            }
          : {}),
      };
    case "duplicate-artifact":
      return {
        cause: diag.cause,
        notYourDesign: true,
        explanation: `This is not a problem with your design: the job was re-run, and ${ctx.rerun ? `tt-gds-action@${ctx.rerun.ref}` : "this tt-gds-action ref"} uploads every attempt's Pages artifact under the same name, so deploy-pages found two and refused. Another re-run cannot pass; a fresh run of the gds workflow can.`,
        offers: stop ? [] : ["fresh-run"],
        ...(stop
          ? {
              upstream: {
                message: `Fresh runs failed ${ctx.failedRecoveries} times for this cause. TapeLoop has stopped offering; the fix is upstream in tt-gds-action (commit 16c727e names the artifact per attempt), which this template's pinned ref does not include.`,
                url: "https://github.com/TinyTapeout/tt-gds-action/commit/16c727e73597913beca6ee6057db05ef44410205",
              },
            }
          : {}),
      };
    case "missing-artifact":
      return {
        cause: diag.cause,
        notYourDesign: true,
        explanation: `This is not a problem with your design: the Pages artifact uploaded, and deploy-pages looked for it a moment later and found none. It is a known intermittent race in actions/deploy-pages (${DEPLOY_PAGES_RACE_ISSUE}).${rerunOk ? " Re-running the failed job is enough on this ref." : " On this ref a re-run would also trip over the first attempt's artifact, so start a fresh run."}`,
        offers: stop ? [] : rerunOk ? ["rerun-failed", "fresh-run"] : ["fresh-run"],
        ...(stop
          ? {
              upstream: {
                message: `Recoveries failed ${ctx.failedRecoveries} times for this cause. TapeLoop has stopped offering; this is the upstream deploy-pages race, which a later run may or may not avoid.`,
                url: DEPLOY_PAGES_RACE_ISSUE,
              },
            }
          : {}),
      };
    default:
      return {
        cause: "unknown",
        notYourDesign: false,
        explanation: `The viewer job failed for a reason TapeLoop does not recognise${diag.note ? ` (${diag.note})` : ""}. Read the failed lines with tt_ci_logs before deciding what to do; TapeLoop offers no automatic recovery for it.`,
        offers: [],
      };
  }
}
