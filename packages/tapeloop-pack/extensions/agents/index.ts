// Sub-agents (docs/adr/0009-subagents.md): the `subagent` tool starts TapeLoop processes with the
// guard loaded, each in a fresh context; roles that edit work in their own git worktree. The user
// sees one line per sub-agent while they run, cancels them all with Esc, or one with /agents.
// Adapted from Pi's examples/extensions/subagent (MIT; credited in NOTICE).
import { join } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import {
  childEnv,
  detectProject,
  envKey,
  KEY_ENV,
  loadTemplates,
  ROUND_ENV,
  RUN_ENV,
  RUNS_DIR,
  readResearchSettings,
  TRACK_ENV,
} from "@tapeloop/shared";
import { Type } from "typebox";
import { passEnv, researcherEnv, researchState } from "../research/state.ts";
import { selectDialog } from "../ui/dialogs.ts";
import { loadRoles, type Role } from "./roles.ts";
import {
  buildArgs,
  emptyUsage,
  formatTokens,
  mapLimit,
  runTask,
  type TaskState,
  type Usage,
  usageLine,
} from "./run.ts";
import { MAX_TASKS, readSubagentSettings, type SubagentSettings } from "./settings.ts";
import { addUsage, emptyTotals, SUBAGENTS_RUNNING, type SubagentTotals } from "./usage.ts";
import {
  createWorkingCopy,
  type Git,
  removeWorkingCopies,
  runGit,
  runId,
  workingCopyState,
} from "./worktrees.ts";

/** The guard actions a parent may grant: commits in the sub-agent's own working copy (ADR 0009). */
export const GRANTABLE = ["git-commit"] as const;

export interface SubagentDetails {
  run: string;
  maxConcurrent: number;
  tasks: TaskState[];
  /** For a cleanup call. */
  removed?: { rel: string; branch: string; head?: string }[];
  kept?: { rel: string; why: string }[];
  error?: string;
}

interface Running {
  state: TaskState;
  cancel: () => void;
}

/** Sub-agents running now, for /agents. */
export const running: Map<string, Running> = (() => {
  // Shared by every extension in the process (Pi loads each on its own): /stop-research, in the
  // research extension, cancels researchers through this map (ADR 0014).
  const key = Symbol.for("tapeloop.subagents-running");
  const g = globalThis as unknown as Record<symbol, Map<string, Running> | undefined>;
  g[key] ??= new Map<string, Running>();
  return g[key];
})();

export interface AgentsDeps {
  roles?: Map<string, Role>;
  settings?: () => SubagentSettings;
  /** The TapeLoop bin; defaults to TAPELOOP_BIN, which the launcher sets. */
  bin?: () => string | undefined;
  git?: Git;
  spawnFn?: Parameters<typeof runTask>[1]["spawnFn"];
  now?: () => Date;
}

const ICON: Record<TaskState["status"], string> = {
  pending: "·",
  running: "▸",
  done: "✓",
  failed: "✗",
  cancelled: "■",
};

function elapsed(s: TaskState, now = Date.now()): string {
  if (!s.startedAt) return "";
  const sec = Math.round(((s.endedAt ?? now) - s.startedAt) / 1000);
  return sec < 60 ? `${sec}s` : `${Math.floor(sec / 60)}m${String(sec % 60).padStart(2, "0")}s`;
}

/** The one line the user sees per sub-agent. */
export function taskLine(s: TaskState, now = Date.now()): string {
  const parts = [`${ICON[s.status]} ${s.n}. ${s.title} [${s.role}] ${s.status}`];
  if (s.lastTool && s.status === "running") parts.push(s.lastTool);
  const usage = usageLine(s.usage);
  if (usage) parts.push(usage);
  const time = elapsed(s, now);
  if (time) parts.push(time);
  return parts.join(" · ");
}

function totals(tasks: readonly TaskState[]): Usage {
  const t = emptyUsage();
  for (const s of tasks) {
    t.input += s.usage.input;
    t.output += s.usage.output;
    t.cacheRead += s.usage.cacheRead;
    t.cacheWrite += s.usage.cacheWrite;
    t.cost += s.usage.cost;
    t.turns += s.usage.turns;
  }
  return t;
}

const MAX_REPORT = 30_000;

function shortSha(sha: string | undefined): string {
  return sha ? sha.slice(0, 7) : "?";
}

/** The text the parent model reads. */
export function resultText(d: SubagentDetails, git: Git = runGit): string {
  const done = d.tasks.filter((t) => t.status === "done").length;
  const total = totals(d.tasks);
  const lines = [
    `Sub-agents: ${done} of ${d.tasks.length} done (run ${d.run}; at most ${d.maxConcurrent} at once). Tokens: ${formatTokens(total.input)} in${total.cacheRead > 0 ? ` + ${formatTokens(total.cacheRead)} cached` : ""}, ${formatTokens(total.output)} out${total.cost > 0 ? `, $${total.cost.toFixed(4)}` : ""}.`,
    "Their tt_ results were not recorded: only this session records stage evidence, so re-run the stage tools after integrating.",
  ];
  for (const s of d.tasks) {
    lines.push("", `### ${s.n}. ${s.title} [${s.role}] ${s.status}`);
    if (s.workingCopy) {
      let where = `Working copy: ${s.workingCopy.rel}, branch ${s.workingCopy.branch}, from ${shortSha(s.workingCopy.base)}`;
      try {
        const st = workingCopyState(s.workingCopy, git);
        where += `: ${st.commits} commit${st.commits === 1 ? "" : "s"}, head ${shortSha(st.head)}, ${st.uncommitted.length === 0 ? "no uncommitted changes" : `${st.uncommitted.length} uncommitted change(s)`}.`;
      } catch {
        where += ": git could not read it.";
      }
      lines.push(where);
    }
    const usage = usageLine(s.usage);
    lines.push(
      `${[
        s.startedAt ? `Ran ${elapsed(s)}` : "Did not start",
        usage,
        s.model ? `model ${s.model}` : "",
        s.log ? `events in ${s.log}` : "",
      ]
        .filter(Boolean)
        .join("; ")}.`,
    );
    if (s.error) lines.push(`Error: ${s.error}`);
    if (s.status !== "done" && s.stderr.trim())
      lines.push(`stderr: ${s.stderr.trim().slice(-1_000)}`);
    // A track that did not finish keeps what it wrote along the way: its verified findings so far.
    const notes = (s.notes ?? []).map((n) => n.trim()).filter(Boolean);
    const report =
      s.status !== "done" && notes.length > 1
        ? `What it reported before it ${s.status === "cancelled" ? "was cancelled" : "stopped"} (every message, in order):\n\n${notes.join("\n\n---\n\n")}`
        : s.output.trim();
    lines.push(
      "",
      report
        ? report.length > MAX_REPORT
          ? `${report.slice(0, MAX_REPORT)}\n…(report cut at ${MAX_REPORT} characters)`
          : report
        : "(no report)",
    );
  }
  if (d.tasks.some((t) => t.workingCopy)) {
    lines.push(
      "",
      `Integrate each working copy with \`git merge --squash <branch>\` and one \`git commit\` (the guard asks once and lists the files), then remove them with subagent { cleanup: "${d.run}" }.`,
    );
  }
  return lines.join("\n");
}

function taskMessage(
  s: TaskState,
  total: number,
  task: string,
  role: Role,
  allowCommit: boolean,
): string {
  const where = s.workingCopy
    ? `Your working copy: ${s.cwd} (branch ${s.workingCopy.branch}, made from ${shortSha(s.workingCopy.base)}). ${allowCommit ? "Commits are allowed in this working copy." : "Commits are not allowed: leave your changes uncommitted."}`
    : `You run in the project at ${s.cwd}, with the ${role.name} role: read-only.`;
  return `TapeLoop sub-agent task ${s.n} of ${total}: ${s.title}\n\n${task}\n\n${where}`;
}

const TaskSchema = Type.Object({
  role: Type.String({
    description:
      "implementer (builds one item test-first in its own working copy), reviewer, designer or researcher (read-only, in the project).",
  }),
  title: Type.String({ description: "A short name the user sees, such as the checklist item." }),
  task: Type.String({
    description:
      "What to do, with pointers (the spec section, checklist item, files, base commit) rather than copied text.",
  }),
  budget: Type.Optional(
    Type.Number({
      description:
        "researcher only: fewer searches and reads than the setting research.trackSteps (12) for this track; never more. At the budget its web tools stop and it reports what it verified and what is missing.",
    }),
  ),
  pass: Type.Optional(
    Type.Union([Type.Literal("track"), Type.Literal("followup"), Type.Literal("check")], {
      description:
        "researcher only: track (default; in a deep run, a track of the round tt_research opened), followup for the one follow-up pass tt_research followup opened, or check for the check pass tt_research check opened; a pass shares its steps with the lead.",
    }),
  ),
});

const Params = Type.Object({
  tasks: Type.Optional(
    Type.Array(TaskSchema, { description: `1 to ${MAX_TASKS} tasks; they run in parallel.` }),
  ),
  base: Type.Optional(
    Type.String({
      description: "The commit or branch implementer working copies start from. Default HEAD.",
    }),
  ),
  allow: Type.Optional(
    Type.Array(Type.String(), {
      description:
        'Guard actions granted to implementer tasks: only "git-commit", for commits in their own working copy.',
    }),
  ),
  cleanup: Type.Optional(
    Type.String({
      description:
        'Instead of tasks: a run id whose working copies and branches to remove, or "all".',
    }),
  ),
  discard: Type.Optional(
    Type.Boolean({ description: "With cleanup: also remove copies with uncommitted changes." }),
  ),
  cancelStragglersAfterSeconds: Type.Optional(
    Type.Number({
      description:
        "Once every other task has finished, cancel any still running after this many seconds; a cancelled task's report keeps what it wrote along the way.",
    }),
  ),
});

function fail(
  message: string,
  run = "",
): { content: { type: "text"; text: string }[]; details: SubagentDetails } {
  return {
    content: [{ type: "text", text: message }],
    details: { run, maxConcurrent: 0, tasks: [], error: message },
  };
}

/**
 * A researcher's environment: the run, its step budget and an environment key. A track gets the
 * setting research.trackSteps (12), or less when the lead asks; the follow-up pass's researcher
 * shares that pass's steps with the lead instead (ADR 0014, Amendments, deep-research tuning).
 */
export function researchEnvFor(
  budget: number | undefined,
  env: Record<string, string | undefined> = process.env,
  pass: "track" | "followup" | "check" = "track",
  trackSteps: number = readResearchSettings().trackSteps,
): Record<string, string> | string {
  // Only a key that came from the environment is passed on: the parent's own environment already
  // holds it. A researcher reads a key file itself; that key is never put in any environment.
  const fromEnv = env[KEY_ENV]?.trim() || envKey();
  const keyEnv = fromEnv ? { [KEY_ENV]: fromEnv } : {};
  if (pass === "followup" || pass === "check") {
    const f = passEnv(pass);
    if (!f)
      return pass === "check"
        ? "No check pass is open: call tt_research check first, with the figures the spec will depend on."
        : "No follow-up pass is open: call tt_research followup first, with the unresolved items a decision depends on.";
    return { ...researcherEnv(trackSteps), ...f, ...keyEnv };
  }
  // A deep run's tracks (ADR 0014, Amendments, 2026-11-30): the first round's are longer, the later
  // rounds' shorter; a gathering that has stopped starts no track.
  const run = researchState.active;
  let perTrack = trackSteps;
  if (run?.depth === "deep") {
    if (run.stop)
      return "This deep run has stopped gathering: write the report (tt_research status gives the method's figures).";
    const s = readResearchSettings();
    perTrack = run.round > 1 ? s.deepRoundSteps : s.deepTrackSteps;
  }
  // Development only: TAPELOOP_TEST_STEPS sets a smaller budget for the live-driver test of a
  // track reaching it (ADR 0014).
  const test = Number(env.TAPELOOP_TEST_STEPS);
  const steps =
    Number.isInteger(test) && test > 0
      ? test
      : typeof budget === "number" && budget >= 1
        ? Math.min(perTrack, Math.max(4, Math.round(budget)))
        : perTrack;
  return { ...researcherEnv(steps), ...keyEnv };
}

/**
 * The research reviewer's environment: the run and the round whose draft it reviews, so its verdict
 * lands where tt_research round reads it (ADR 0014, Amendments, 2026-11-30, follow-ups). It has no
 * web tool and no key.
 */
export function reviewerEnv(): Record<string, string> | string {
  const run = researchState.active;
  if (run?.depth !== "deep")
    return "A research reviewer reviews a Deep run's draft: plan a Deep run first.";
  return { [RUN_ENV]: run.id, [ROUND_ENV]: String(run.round) };
}

export function createAgents(pi: ExtensionAPI, deps: AgentsDeps = {}) {
  let roles = deps.roles;
  const getRoles = () => {
    roles ??= loadRoles();
    return roles;
  };
  const git = deps.git ?? runGit;
  const settings = deps.settings ?? (() => readSubagentSettings());
  const bin = deps.bin ?? (() => process.env.TAPELOOP_BIN || undefined);

  pi.registerTool({
    name: "subagent",
    label: "Sub-agents",
    description: [
      "Start TapeLoop sub-agents, each a separate TapeLoop process with a fresh context and the guard loaded (ADR 0009).",
      "Roles: implementer builds one item test-first in its own git working copy under .tapeloop/worktrees/ (tt_test, tt_lint; never tt_harden), reviewer reviews code it did not write, designer drafts one alternative interface, researcher answers a question from fetched primary sources; the last three are read-only.",
      `Tasks run in parallel, a few at once (a setting, default 2). Sub-agents cannot ask the user; grant "git-commit" with allow to let implementers commit in their own copies.`,
      "Sub-agents never record stage evidence: re-run the stage tools after integrating their work. Returns each sub-agent's report, working copy and token use. With cleanup, removes a run's working copies and branches instead.",
    ].join(" "),
    promptSnippet:
      "Run sub-agents in fresh contexts: implementers in their own working copies, read-only reviewers, designers and researchers",
    promptGuidelines: [
      "Use subagent only when a skill calls for it (design-review, module-design's alternatives, implement-spec, research, improve-rtl-architecture); pass pointers to files and commits rather than copying their text.",
    ],
    parameters: Params,

    async execute(_id, params, signal, onUpdate, ctx: ExtensionContext) {
      if (process.env.TAPELOOP_SUBAGENT) {
        return fail("A sub-agent cannot start sub-agents (ADR 0009).");
      }
      const identity = detectProject(ctx.cwd, loadTemplates());
      const root = identity.isTinyTapeout ? identity.root : ctx.cwd;

      if (params.cleanup !== undefined) {
        if (params.tasks?.length) return fail("Give tasks or cleanup, not both.");
        try {
          const { removed, kept } = removeWorkingCopies(
            root,
            params.cleanup,
            { discard: params.discard === true },
            git,
          );
          const text = [
            removed.length === 0 && kept.length === 0
              ? `No TapeLoop working copies for ${params.cleanup}.`
              : `Removed ${removed.length} working cop${removed.length === 1 ? "y" : "ies"}.`,
            ...removed.map(
              (r) =>
                `- removed ${r.rel} and branch ${r.branch} (last commit ${shortSha(r.head)}; \`git branch ${r.branch} ${r.head ?? ""}\` brings it back until git prunes it)`,
            ),
            ...kept.map((k) => `- kept ${k.rel}: ${k.why}`),
          ].join("\n");
          return {
            content: [{ type: "text", text }],
            details: { run: params.cleanup, maxConcurrent: 0, tasks: [], removed, kept },
          };
        } catch (err) {
          return fail(`Cleanup failed: ${err instanceof Error ? err.message : String(err)}`);
        }
      }

      const tasks = params.tasks ?? [];
      if (tasks.length === 0) return fail("Give at least one task, or cleanup.");
      if (tasks.length > MAX_TASKS) {
        return fail(`At most ${MAX_TASKS} tasks per call; ${tasks.length} given.`);
      }
      const known = getRoles();
      const unknown = tasks.filter((t) => !known.has(t.role)).map((t) => t.role);
      if (unknown.length > 0) {
        return fail(`Unknown role ${unknown.join(", ")}. Roles: ${[...known.keys()].join(", ")}.`);
      }
      // Each researcher's environment, made before anything starts so a refusal starts nothing.
      const researchEnvs = new Map<number, Record<string, string>>();
      for (const [i, t] of tasks.entries()) {
        if (t.role === "research-reviewer") {
          const e = reviewerEnv();
          if (typeof e === "string") return fail(e);
          researchEnvs.set(i, e);
          continue;
        }
        if (t.role !== "researcher") continue;
        const e = researchEnvFor(t.budget, process.env, t.pass ?? "track");
        if (typeof e === "string") return fail(e);
        // The sub-question it answers, so the report's Sources can be grouped by it.
        researchEnvs.set(i, { ...e, [TRACK_ENV]: t.title.slice(0, 160) });
      }
      const allow = params.allow ?? [];
      const refused = allow.filter((a) => !(GRANTABLE as readonly string[]).includes(a));
      if (refused.length > 0) {
        return fail(
          `A sub-agent can be granted only ${GRANTABLE.join(", ")}; refused: ${refused.join(", ")}.`,
        );
      }
      const editing = tasks.some((t) => known.get(t.role)?.edits);
      if (allow.length > 0 && !editing) {
        return fail(
          "git-commit can be granted only to implementer tasks, in their own working copies.",
        );
      }
      const tapeloop = bin();
      if (!tapeloop) {
        return fail(
          "Sub-agents need the tapeloop command: TAPELOOP_BIN is not set, so this pack is not running under TapeLoop's launcher (ADR 0009).",
        );
      }
      if (editing && !identity.isTinyTapeout) {
        return fail(
          "Implementer sub-agents work in a Tiny Tapeout project's git working copies; this directory is not one.",
        );
      }

      const now = deps.now ?? (() => new Date());
      const run = runId(now());
      const { maxConcurrent } = settings();
      const notes: string[] = [];
      const states: TaskState[] = tasks.map((t, i) => ({
        n: i + 1,
        role: t.role,
        title: t.title,
        status: "pending" as const,
        cwd: root,
        usage: emptyUsage(),
        output: "",
        stderr: "",
      }));
      const details = (): SubagentDetails => ({
        run,
        maxConcurrent,
        tasks: states.map((s) => ({ ...s, usage: { ...s.usage } })),
      });

      // Working copies first, so a git problem stops the call before any model tokens are spent.
      if (editing) {
        try {
          const changed = git(root, ["status", "--porcelain", "--untracked-files=no"]);
          if (changed) {
            notes.push(
              `The project has uncommitted changes to tracked files; working copies start from ${params.base ?? "HEAD"} and do not include them.`,
            );
          }
          for (const [i, t] of tasks.entries()) {
            if (!known.get(t.role)?.edits) continue;
            const wc = createWorkingCopy(root, run, i + 1, params.base ?? "HEAD", git);
            const s = states[i] as TaskState;
            s.workingCopy = wc;
            s.cwd = wc.dir;
          }
        } catch (err) {
          const created = states.flatMap((s) => (s.workingCopy ? [s.workingCopy] : []));
          if (created.length > 0) {
            try {
              removeWorkingCopies(root, run, { discard: true }, git);
            } catch {
              // Best-effort cleanup of partially created worktrees.
            }
          }
          return fail(
            `Could not make the working copies: ${err instanceof Error ? err.message : String(err)}`,
            run,
          );
        }
      }

      const announce = (t: SubagentTotals) => pi.events?.emit(SUBAGENTS_RUNNING, t);
      const update = () => {
        announce(states.reduce((t, s) => addUsage(t, s.usage), emptyTotals()));
        if (!onUpdate) return;
        const now = Date.now();
        onUpdate({
          content: [{ type: "text", text: states.map((s) => taskLine(s, now)).join("\n") }],
          details: details(),
        });
      };
      update();

      // Stragglers: once all but the running ones are finished, give them a last few seconds.
      const stragglerMs =
        typeof params.cancelStragglersAfterSeconds === "number" &&
        params.cancelStragglersAfterSeconds > 0
          ? params.cancelStragglersAfterSeconds * 1000
          : undefined;
      let stragglerTimer: ReturnType<typeof setTimeout> | undefined;
      const watchStragglers = () => {
        if (!stragglerMs || stragglerTimer) return;
        const open = states.filter((s) => s.status === "running" || s.status === "pending");
        if (open.length === 0 || open.some((s) => s.status === "pending")) return;
        if (open.length === states.length) return;
        stragglerTimer = setTimeout(() => {
          for (const s of states) {
            if (s.status !== "running") continue;
            running.get(`${run}#${s.n}`)?.cancel();
            s.error = `Cancelled: still running ${Math.round(stragglerMs / 1000)} s after the other tasks finished.`;
          }
        }, stragglerMs);
      };
      const model = ctx.model ? `${ctx.model.provider}/${ctx.model.id}` : undefined;
      const thinking = (ctx as { thinkingLevel?: string }).thinkingLevel;
      try {
        await mapLimit(tasks, maxConcurrent, async (t, i) => {
          const s = states[i] as TaskState;
          const role = known.get(t.role) as Role;
          const grants = role.edits ? allow : [];
          const logRel = join(RUNS_DIR, `${run}-subagents`, `${s.n}-${role.name}.jsonl`);
          s.log = logRel;
          const key = `${run}#${s.n}`;
          try {
            await runTask(s, {
              args: buildArgs({
                bin: tapeloop,
                role,
                model,
                thinking,
                allow: grants,
                task: taskMessage(s, tasks.length, t.task, role, grants.includes("git-commit")),
              }),
              env: {
                ...childEnv({ ...process.env }),
                TAPELOOP_SUBAGENT: role.name,
                TAPELOOP_SUBAGENT_LOG_DIR: join(root, RUNS_DIR, `${run}-subagents`),
                // A researcher shares the lead's research run, has its own step budget, and gets the
                // key back when it came from the environment (ADR 0014); no other role sees it.
                ...(researchEnvs.get(i) ?? {}),
              },
              signal,
              logPath: join(root, logRel),
              onChange: () => {
                update();
                watchStragglers();
              },
              onStart: (cancel) => running.set(key, { state: s, cancel }),
              ...(deps.spawnFn ? { spawnFn: deps.spawnFn } : {}),
            });
          } finally {
            running.delete(key);
          }
        });
      } finally {
        if (stragglerTimer) clearTimeout(stragglerTimer);
        // From here the session's tool result carries this run's usage (usage.ts).
        announce(emptyTotals());
      }
      const d = details();
      const text = [...notes, resultText(d, git)].join("\n");
      return { content: [{ type: "text", text }], details: d };
    },

    renderCall(args, theme) {
      const tasks = (args as { tasks?: { role: string; title: string }[] }).tasks ?? [];
      const cleanup = (args as { cleanup?: string }).cleanup;
      let text = theme.fg("toolTitle", theme.bold("subagent "));
      if (cleanup !== undefined)
        return new Text(`${text}${theme.fg("muted", `cleanup ${cleanup}`)}`, 0, 0);
      text += theme.fg("muted", `${tasks.length} task${tasks.length === 1 ? "" : "s"}`);
      for (const t of tasks.slice(0, MAX_TASKS)) {
        text += `\n  ${theme.fg("accent", t.role)} ${theme.fg("dim", t.title ?? "")}`;
      }
      return new Text(text, 0, 0);
    },

    renderResult(result, { expanded }, theme) {
      const d = result.details as SubagentDetails | undefined;
      const first = result.content[0];
      if (!d || d.tasks.length === 0) {
        return new Text(first?.type === "text" ? first.text : "", 0, 0);
      }
      const now = Date.now();
      const colour = (s: TaskState) =>
        s.status === "done"
          ? "success"
          : s.status === "failed"
            ? "error"
            : s.status === "cancelled"
              ? "warning"
              : "muted";
      const lines = d.tasks.map((s) => theme.fg(colour(s), taskLine(s, now)));
      if (expanded) {
        for (const s of d.tasks) {
          if (!s.output.trim()) continue;
          lines.push("", theme.fg("toolTitle", `${s.n}. ${s.title}`), s.output.trim());
        }
      }
      return new Text(lines.join("\n"), 0, 0);
    },
  });

  pi.registerCommand("agents", {
    description: "List the running sub-agents and cancel one",
    handler: async (_args, ctx) => {
      const list = [...running.entries()];
      const lines = list.map(([, r]) => taskLine(r.state));
      if (!ctx.hasUI || ctx.mode === "print" || ctx.mode === "json") {
        const text = lines.length > 0 ? lines.join("\n") : "No sub-agents are running.";
        await new Promise<void>((resolve) => process.stderr.write(`${text}\n`, () => resolve()));
        return;
      }
      if (list.length === 0) {
        ctx.ui.notify("No sub-agents are running.", "info");
        return;
      }
      const keep = "Keep them all running";
      const choice = await selectDialog(ctx, "Cancel which sub-agent? (Esc cancels them all)", [
        ...lines,
        keep,
      ]);
      const at = choice === undefined ? -1 : lines.indexOf(choice);
      const picked = at >= 0 ? list[at] : undefined;
      if (!picked) return;
      picked[1].cancel();
      ctx.ui.notify(`Cancelling sub-agent ${picked[1].state.n}. ${picked[1].state.title}.`, "info");
    },
  });

  return { getRoles };
}

export default function agents(pi: ExtensionAPI) {
  createAgents(pi);
}
