// The CI agent tools: tt_ci_status, tt_ci_watch, tt_ci_logs, tt_ci_artifacts, and the two that can
// change something on GitHub only after the user agrees in a dialog: tt_ci_recover and
// tt_ci_setup. All read GitHub Actions through gh, for the commit at HEAD unless told otherwise.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type {
  AgentToolResult,
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import {
  type ArtifactKind,
  abortableSleep,
  downloadArtifacts,
  failedLog,
  fetchSnapshot,
  progressLine,
  type RecoveryAction,
  summarizeFailedLog,
  wantedArtifacts,
  watchCommit,
} from "@tapeloop/shared";
import { Type } from "typebox";
import {
  type CiDeps,
  type CiResult,
  errorText,
  offerRecovery,
  openProject,
  readAndRecord,
  resolveCommit,
  runSetup,
} from "./common.ts";

/** What CI tools put in `details`: JSON only, so the session can store it. */
export interface CiToolDetails {
  tool: string;
  status: "ok" | "running" | "blocked" | "cancelled" | "timeout";
  commit?: string;
  jobs?: { workflow: string; job: string; outcome: string }[];
  recorded?: string[];
  viewer?: { cause: string; offers: string[]; upstream?: string }[];
  files?: string[];
}

type Result = AgentToolResult<CiToolDetails>;

const text = (t: string) => ({ type: "text" as const, text: t });

function blocked(tool: string, err: unknown): Result {
  return { content: [text(errorText(err))], details: { tool, status: "blocked" }, isError: true };
}

function details(tool: string, sha: string, r: CiResult): CiToolDetails {
  return {
    tool,
    status: "ok",
    commit: sha,
    jobs: [...r.reading.snapshot.jobs, ...r.reading.snapshot.unknownJobs].map((j) => ({
      workflow: j.workflow,
      job: j.job.name,
      outcome: j.outcome,
    })),
    recorded: r.recorded,
    viewer: r.findings.map((f) => ({
      cause: f.diagnosis.cause,
      offers: f.advice.offers,
      ...(f.advice.upstream ? { upstream: f.advice.upstream.url } : {}),
    })),
  };
}

const COMMIT = Type.Optional(
  Type.String({ description: "A commit or revision; defaults to HEAD, the current commit." }),
);

export function registerCiTools(pi: ExtensionAPI, deps: CiDeps): void {
  pi.registerTool({
    name: "tt_ci_status",
    label: "CI status",
    description:
      "Reads the template's GitHub Actions for a commit (default HEAD) through gh: the latest run of each workflow and every job in it, mapped to the flow stages. It records what it reads: each finished job is written to .tapeloop/state.json as CI evidence for its stages, for the commit it ran on (stale once the stage's inputs change); asking again writes nothing unless GitHub has new results. A stage fails while any current result, local or CI, failed, and shows where local and CI disagree on the same inputs. A failed viewer job is classified (Pages not enabled, duplicate artifact on a re-run, missing artifact right after upload, or unknown) with the recovery TapeLoop can offer. It never starts or re-runs a workflow.",
    promptSnippet: "Read the template's GitHub Actions results for the current commit, by stage",
    promptGuidelines: [
      "Use tt_ci_status after a push, and before telling the user a design is ready: the template's GitHub Actions are the final check before submission.",
      "When tt_ci_status reports a viewer failure with a known cause, tell the user plainly it is not their design and offer the recovery; start one only through tt_ci_recover, which asks the user first.",
    ],
    parameters: Type.Object({ commit: COMMIT }),
    async execute(_id, params, _signal, _onUpdate, ctx) {
      try {
        const p = await openProject(deps, ctx.cwd);
        const sha = await resolveCommit(p, params.commit);
        const r = await readAndRecord(deps, ctx.cwd, p, sha);
        return { content: [text(r.text)], details: details("tt_ci_status", sha, r) };
      } catch (err) {
        return blocked("tt_ci_status", err);
      }
    },
  });

  pi.registerTool({
    name: "tt_ci_watch",
    label: "Watch CI",
    description:
      "Waits for the template's GitHub Actions runs on a commit (default HEAD) to finish, streaming each job's state as it changes, then records what it read as CI evidence and reports by stage, as tt_ci_status does. Waits up to 3 minutes for runs to appear after a push, or for the run a tt_ci_recover recovery started, and up to timeoutMinutes (default 90) for them to finish. Can be cancelled. Never starts or re-runs a workflow.",
    promptSnippet: "Wait for the commit's GitHub Actions runs to finish, then report by stage",
    parameters: Type.Object({
      commit: COMMIT,
      timeoutMinutes: Type.Optional(Type.Number({ minimum: 1, maximum: 360 })),
    }),
    executionMode: "sequential",
    async execute(_id, params, signal, onUpdate, ctx) {
      try {
        const p = await openProject(deps, ctx.cwd);
        const sha = await resolveCommit(p, params.commit);
        const watched = await watchCommit(p.ci, sha, {
          describe: progressLine,
          ...(signal ? { signal } : {}),
          intervalMs: deps.intervalMs ?? 20_000,
          timeoutMs: (params.timeoutMinutes ?? 90) * 60_000,
          sleep: deps.sleep ?? abortableSleep,
          onProgress: (line) =>
            onUpdate?.({
              content: [text(line)],
              details: { tool: "tt_ci_watch", status: "running", commit: sha },
            }),
        });
        if (watched.end === "cancelled") {
          return {
            content: [text(`Stopped watching ${sha.slice(0, 7)}. The runs on GitHub carry on.`)],
            details: { tool: "tt_ci_watch", status: "cancelled", commit: sha },
          };
        }
        const r = await readAndRecord(deps, ctx.cwd, p, sha);
        const head =
          watched.end === "timeout"
            ? `Stopped waiting after ${params.timeoutMinutes ?? 90} minutes; the runs are still going.\n`
            : watched.end === "no-runs"
              ? "No runs appeared within 3 minutes.\n"
              : watched.end === "recovery-not-seen"
                ? `The run the recovery started (${watched.awaited?.action}, at ${watched.awaited?.at}) did not appear within 3 minutes, so what follows is still the earlier run it answered. Check the repository's Actions page, then watch again.\n`
                : "";
        return {
          content: [text(head + r.text)],
          details: {
            ...details("tt_ci_watch", sha, r),
            ...(watched.end === "timeout" ? { status: "timeout" as const } : {}),
          },
        };
      } catch (err) {
        return blocked("tt_ci_watch", err);
      }
    },
  });

  pi.registerTool({
    name: "tt_ci_logs",
    label: "CI failed-step logs",
    description:
      "Fetches only the failed steps of failed jobs (gh run view --log-failed) for a commit's latest runs (default HEAD), saves each to .tapeloop/ci/logs/, and returns a short summary per job: the failed sub-steps and the lines that say why, each with its line number in the saved log. Read the cited lines with the read tool rather than the whole log. `job` limits it to one job by name, e.g. viewer or precheck.",
    promptSnippet: "Summarise the failed steps of the commit's failed CI jobs, citing log lines",
    parameters: Type.Object({
      commit: COMMIT,
      job: Type.Optional(
        Type.String({ description: "A job name, e.g. gds, precheck, viewer, docs, test" }),
      ),
    }),
    async execute(_id, params, _signal, _onUpdate, ctx) {
      try {
        const p = await openProject(deps, ctx.cwd);
        const sha = await resolveCommit(p, params.commit);
        const snap = await fetchSnapshot(p.ci.gh, p.identity.template, sha);
        const failed = [...snap.jobs, ...snap.unknownJobs].filter(
          (j) => j.outcome === "failed" && (!params.job || j.job.name === params.job),
        );
        if (failed.length === 0) {
          const scope = params.job ? `No failed ${params.job} job` : "No failed jobs";
          return {
            content: [
              text(
                `${scope} in the latest runs for ${sha.slice(0, 7)}. tt_ci_status shows every job.`,
              ),
            ],
            details: { tool: "tt_ci_logs", status: "ok", commit: sha, files: [] },
          };
        }
        const out: string[] = [];
        const files: string[] = [];
        for (const j of failed) {
          const { text: log, path } = await failedLog(p.ci, j);
          files.push(path);
          const s = summarizeFailedLog(log);
          out.push(
            `${j.job.name} (${j.workflow}, run ${j.run.id} attempt ${j.job.run_attempt}) failed. Log: ${path} (${log.split("\n").length - 1} lines). ${j.job.html_url}`,
            ...(s.failedParts.length ? [`  Failed parts: ${s.failedParts.join("; ")}`] : []),
            ...s.items.map((it) => `  line ${it.line}: ${it.text}`),
          );
        }
        return {
          content: [text(out.join("\n"))],
          details: { tool: "tt_ci_logs", status: "ok", commit: sha, files },
        };
      } catch (err) {
        return blocked("tt_ci_logs", err);
      }
    },
  });

  pi.registerTool({
    name: "tt_ci_artifacts",
    label: "CI artifacts",
    description:
      "Downloads a commit's CI artifacts (default HEAD) into .tapeloop/ci/artifacts/<commit>-<run>/<name>/ with gh run download. By default the layout render (gds_render) and the reports (precheck_reports, gatelevel_test_results, GDS_logs, test-results, the docs PDF); `kinds` or `names` choose others, such as the submission files (tt_submission). Returns the files and shows the render.",
    promptSnippet: "Download the layout render and CI reports into .tapeloop/ci/",
    parameters: Type.Object({
      commit: COMMIT,
      kinds: Type.Optional(
        Type.Array(
          Type.Union([Type.Literal("render"), Type.Literal("report"), Type.Literal("submission")]),
        ),
      ),
      names: Type.Optional(Type.Array(Type.String())),
    }),
    async execute(_id, params, _signal, _onUpdate, ctx) {
      try {
        const p = await openProject(deps, ctx.cwd);
        const sha = await resolveCommit(p, params.commit);
        const snap = await fetchSnapshot(p.ci.gh, p.identity.template, sha);
        const wants = wantedArtifacts(snap, {
          ...(params.kinds ? { kinds: params.kinds as ArtifactKind[] } : {}),
          ...(params.names ? { names: params.names } : {}),
        });
        if (wants.length === 0) {
          return {
            content: [
              text(
                `No matching artifacts: the latest runs for ${sha.slice(0, 7)} have no jobs that upload them.`,
              ),
            ],
            details: { tool: "tt_ci_artifacts", status: "ok", commit: sha, files: [] },
          };
        }
        const got = await downloadArtifacts(p.ci, sha, wants);
        const lines = got.map((g) =>
          g.skipped
            ? `${g.want.name}: not downloaded, ${g.skipped}`
            : `${g.want.name} (${g.want.kind}, ${Math.round((g.sizeBytes ?? 0) / 1024)} KB) → ${g.dir}: ${g.files.length <= 6 ? g.files.map((f) => f.slice((g.dir?.length ?? 0) + 1)).join(", ") : `${g.files.length} files`}`,
        );
        const png = got.flatMap((g) => g.files).find((f) => f.endsWith("gds_render.png"));
        const image =
          png && readFileSync(join(p.identity.root, png)).length <= 1_500_000
            ? [
                {
                  type: "image" as const,
                  data: readFileSync(join(p.identity.root, png)).toString("base64"),
                  mimeType: "image/png",
                },
              ]
            : [];
        return {
          content: [text(lines.join("\n")), ...image],
          details: {
            tool: "tt_ci_artifacts",
            status: "ok",
            commit: sha,
            files: got.flatMap((g) => g.files),
          },
        };
      } catch (err) {
        return blocked("tt_ci_artifacts", err);
      }
    },
  });

  pi.registerTool({
    name: "tt_ci_recover",
    label: "Recover a viewer failure",
    description:
      "For a failed viewer job with a known cause (see tt_ci_status), offers the user the recovery: enable Pages and start a fresh run, start a fresh run, or re-run only the failed job where the template's pinned tt-gds-action ref supports it. Always asks the user in a dialog with the exact gh command before anything runs, because runs use their Actions minutes; without a UI it runs nothing and returns the commands. After two failed recoveries for the same cause it stops offering and says the issue is upstream.",
    promptSnippet:
      "Offer the user the recovery for a failed viewer job (asks before running anything)",
    parameters: Type.Object({
      commit: COMMIT,
      action: Type.Optional(
        Type.Union([
          Type.Literal("enable-pages"),
          Type.Literal("fresh-run"),
          Type.Literal("rerun-failed"),
        ]),
      ),
    }),
    executionMode: "sequential",
    async execute(_id, params, _signal, _onUpdate, ctx: ExtensionContext) {
      try {
        const p = await openProject(deps, ctx.cwd);
        const sha = await resolveCommit(p, params.commit);
        const r = await readAndRecord(deps, ctx.cwd, p, sha);
        const finding = r.findings[0];
        if (!finding) {
          return {
            content: [
              text(
                `No failed viewer job in the latest runs for ${sha.slice(0, 7)}; nothing to recover.`,
              ),
            ],
            details: details("tt_ci_recover", sha, r),
          };
        }
        const said = await offerRecovery(
          ctx,
          p,
          finding,
          deps,
          params.action as RecoveryAction | undefined,
        );
        return { content: [text(said)], details: details("tt_ci_recover", sha, r) };
      } catch (err) {
        return blocked("tt_ci_recover", err);
      }
    },
  });

  pi.registerTool({
    name: "tt_ci_setup",
    label: "CI setup",
    description:
      "Checks the repository's first-time setup for the template's CI: GitHub Actions enabled, and GitHub Pages publishing from GitHub Actions as the viewer job needs. Explains how to fix each by hand. With a UI it offers each fix as a gh command and runs it only if the user agrees; a private repository whose plan cannot have Pages gets the two ways out (make it public, with its own confirmation, or upgrade). Without a UI it changes nothing.",
    promptSnippet: "Check that Actions and Pages are set up for the template's CI, offering fixes",
    parameters: Type.Object({}),
    executionMode: "sequential",
    async execute(_id, _params, _signal, _onUpdate, ctx) {
      try {
        const p = await openProject(deps, ctx.cwd);
        const { text: report } = await runSetup(ctx, p);
        return { content: [text(report)], details: { tool: "tt_ci_setup", status: "ok" } };
      } catch (err) {
        return blocked("tt_ci_setup", err);
      }
    },
  });
}
