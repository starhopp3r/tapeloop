// How every chip tool runs inside Pi: find the project, make sure the tools it needs are there
// (showing any setup command before it runs), open a run directory, record the stage through the
// project model, stream progress through the tool's update callback, honour cancellation, and give
// the model a short structured summary. The raw logs stay in .tapeloop/runs/.
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { AgentToolResult, ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
  ANALOG_TOOL_COMMANDS,
  type AnalogRunner,
  blockingChecks,
  type ContainerTool,
  childEnv,
  chooseAnalogRunners,
  chooseSimulator,
  createRunDir,
  type DoctorCheck,
  type DoctorDeps,
  defaultRunner,
  doctorChecks,
  type Fix,
  formatFixCommand,
  loadPins,
  type ProjectIdentity,
  type Runner,
  runIn,
  runStep,
  runtimeLostLine,
  type Simulator,
  StageError,
  type StepRunner,
  type Template,
  type ToolContext,
  type ToolEnv,
  type ToolResult,
  throttle,
  toolEnv,
  type VoidReason,
  writeRunRecord,
} from "@tapeloop/shared";
import type { ProjectModel } from "../core/project.ts";
import { confirmDialog } from "../ui/dialogs.ts";

/** The line near the end of a run's main log that says the container runtime went away. */
function logTail(root: string, log: string): { line: number; text: string } | undefined {
  const path = join(root, log);
  if (!log || !existsSync(path) || !statSync(path).isFile()) return undefined;
  return runtimeLostLine(readFileSync(path, "utf8"));
}

/** What tools put in `details`: JSON only, so the session can store it. */
export interface ChipToolDetails {
  tool: string;
  status: "running" | "passed" | "failed" | "unjudged" | "cancelled" | "blocked";
  stage?: string;
  run?: string;
  progress?: string;
  headline?: string;
  summary?: unknown;
}

export type ToolUpdate = (partial: AgentToolResult<ChipToolDetails>) => void;

export interface ChipToolDeps {
  model: ProjectModel;
  /** Runs doctor checks and fix commands. Replaced in tests. */
  run?: Runner;
  /** Runs tool steps. Replaced in tests. */
  exec?: StepRunner;
  /** The managed tool environment for a template. Replaced in tests. */
  env?: (template: Template) => ToolEnv;
  /** Skip the doctor checks (tests that fake the tools). */
  skipPreflight?: boolean;
  /** Where tests run. Chosen from the machine (eda/sim.ts) when omitted. */
  simulator?: Simulator;
  /** Platform, home and file checks for the doctor checks. Replaced in tests. */
  doctor?: Omit<DoctorDeps, "run">;
  /** Where Magic, netgen and ngspice run. Chosen from the machine (eda/analog-container.ts) when omitted. */
  analogRunners?: Partial<Record<ContainerTool, AnalogRunner>>;
}

export interface ChipToolSpec<S> {
  name: string;
  /** The stage whose evidence this run is, if any. */
  stage?: string;
  /** The templates it runs on: one kind, or "any" for a check every template's CI runs (docs). */
  kind: "digital" | "analog" | "any";
  run: (tctx: ToolContext, identity: ProjectIdentity) => Promise<ToolResult<S>>;
  /** Extra content for the model, such as the rendered PNG. */
  extraContent?: (
    result: ToolResult<S>,
    tctx: ToolContext,
  ) => AgentToolResult<ChipToolDetails>["content"];
  /** Runs cocotb tests: needs a simulator, local or the simulation container. */
  simulation?: boolean;
  /** After a cancel: clean up, such as stopping a LibreLane container. */
  onCancel?: (tctx: ToolContext) => Promise<void>;
}

function text(t: string): { type: "text"; text: string } {
  return { type: "text", text: t };
}

function blocked(tool: string, message: string): AgentToolResult<ChipToolDetails> {
  return {
    content: [text(message)],
    details: { tool, status: "blocked", headline: message.split("\n")[0] ?? message },
    isError: true,
  };
}

function fixLines(fixes: readonly Fix[], root: string): string[] {
  return fixes.flatMap((f) => [
    `# ${f.summary}`,
    ...(f.preview ?? []).map((p) => `# ${p}`),
    ...f.commands.map((c) => `$ ${formatFixCommand(c, root)}`),
  ]);
}

/**
 * Runs the fix commands the user agreed to, one by one, with output in a setup run directory.
 * Returns the first failure, or undefined when all succeeded.
 */
async function runFixes(
  fixes: readonly Fix[],
  root: string,
  exec: StepRunner,
  signal: AbortSignal | undefined,
  progress: (t: string) => void,
): Promise<string | undefined> {
  const run = createRunDir(root, "setup");
  let n = 0;
  for (const fix of fixes) {
    fix.prepare?.();
    for (const c of fix.commands) {
      n++;
      const shown = formatFixCommand(c, root);
      progress(`Setup: ${shown}`);
      const [command, ...args] = c.argv as [string, ...string[]];
      const res = await exec(
        {
          label: fix.summary,
          command,
          args,
          cwd: c.cwd ?? root,
          env: childEnv(process.env),
          log: `${run.dir}/${String(n).padStart(2, "0")}-setup.log`,
        },
        { ...(signal ? { signal } : {}), onLine: (l) => progress(`Setup: ${l.slice(0, 120)}`) },
      );
      if (res.code !== 0)
        return `${shown} failed (exit ${res.code}); see ${run.rel}${fix.onFailure ? `. ${fix.onFailure}` : ""}`;
    }
  }
  return undefined;
}

/**
 * Checks the tool's requirements; offers the fixes in a dialog when there is a UI. Fixes build on
 * each other (tt-support-tools, then its Python environment, then the PDK), so after each round the
 * checks run again and a new round is offered in its own dialog, each showing its commands. It stops
 * when a fix that ran did not clear its check, or after a few rounds.
 */
async function preflight(
  spec: { name: string },
  identity: ProjectIdentity & { template: Template },
  deps: ChipToolDeps,
  ctx: ExtensionContext,
  signal: AbortSignal | undefined,
  progress: (t: string) => void,
): Promise<string | undefined> {
  const run = deps.run ?? defaultRunner;
  const exec = deps.exec ?? runStep;
  const ran = new Set<string>();
  for (let round = 0; round < 4; round++) {
    progress("Checking the tool environment");
    const checks: DoctorCheck[] = await doctorChecks(identity.root, identity.template, {
      ...deps.doctor,
      run,
    });
    const blockers = blockingChecks(checks, spec.name);
    if (blockers.length === 0) return undefined;
    const fixes = blockers.flatMap((b) => (b.fix && !b.fix.interactive ? [b.fix] : []));
    const unfixable = blockers.filter((b) => !b.fix || b.fix.interactive);
    const stuck = blockers.some((b) => ran.has(b.id));
    const report = blockers.map((b) => `- ${b.name}: ${b.detail}`).join("\n");
    if (unfixable.length > 0 || fixes.length === 0 || !ctx.hasUI || stuck || round === 3) {
      const all = blockers.flatMap((b) => (b.fix ? [b.fix] : []));
      return [
        `${spec.name} cannot run yet:`,
        report,
        ...(all.length > 0
          ? [
              "",
              "These commands would fix it. TapeLoop runs them only after the user agrees (`tapeloop doctor` in a terminal, or /doctor):",
              ...fixLines(all, identity.root),
            ]
          : []),
      ].join("\n");
    }
    const ok = await confirmDialog(
      ctx,
      `TapeLoop needs to set up tools for ${spec.name}`,
      `${report}\n\nIt will run these commands (downloads go to ~/.tapeloop/toolchain or Docker's image store):\n\n${fixLines(fixes, identity.root).join("\n")}`,
      // Closed, and declined, when the run is aborted.
      signal ? { signal } : undefined,
    );
    if (!ok)
      return `${spec.name} did not run: the user declined the setup commands.\n${fixLines(fixes, identity.root).join("\n")}`;
    const failed = await runFixes(fixes, identity.root, exec, signal, progress);
    if (failed) return `Setup failed: ${failed}`;
    for (const b of blockers) if (b.fix && !b.fix.interactive) ran.add(b.id);
  }
  return undefined;
}

/** The short text the model gets: one headline, the structured summary, where the logs are. */
export function modelText<S>(
  result: ToolResult<S>,
  runRel: string,
  stageNote: string | undefined,
): string {
  return [
    result.headline,
    JSON.stringify(result.summary, null, 1),
    `Command: ${result.command}`,
    `Logs: ${runRel} (main log ${result.log})`,
    ...(stageNote ? [stageNote] : []),
  ].join("\n");
}

export async function runChipTool<S>(
  spec: ChipToolSpec<S>,
  deps: ChipToolDeps,
  ctx: ExtensionContext,
  signal: AbortSignal | undefined,
  onUpdate: ToolUpdate | undefined,
): Promise<AgentToolResult<ChipToolDetails>> {
  const status = deps.model.status(ctx.cwd);
  const identity = status.identity;
  if (!identity.isTinyTapeout || !identity.template) {
    return blocked(
      spec.name,
      `${spec.name}: no TapeLoop project here. ${identity.notes.join(" ")}`,
    );
  }
  const template = identity.template;
  if (spec.kind !== "any" && template.kind !== spec.kind) {
    return blocked(
      spec.name,
      `${spec.name} is for ${spec.kind} projects; this is the ${template.id} template (${template.kind}).`,
    );
  }
  if (identity.pdk && identity.pdk !== template.pin.pdk) {
    return blocked(
      spec.name,
      `This project builds for ${identity.pdk}; TapeLoop's tools support the ${template.id} template with ${template.pin.pdk} only.`,
    );
  }
  const update = throttle((t: string) => {
    onUpdate?.({
      content: [text(t)],
      details: {
        tool: spec.name,
        status: "running",
        ...(spec.stage ? { stage: spec.stage } : {}),
        progress: t,
      },
    });
  });

  if (!deps.skipPreflight) {
    const why = await preflight(spec, { ...identity, template }, deps, ctx, signal, update);
    if (why) {
      update.cancel();
      return blocked(spec.name, why);
    }
  }
  if (signal?.aborted) {
    update.cancel();
    return {
      content: [text(`${spec.name} cancelled.`)],
      details: { tool: spec.name, status: "cancelled" },
    };
  }

  // Magic, netgen and ngspice: local when installed, else the analog image (preflight offered its
  // build). Tests that skip the preflight and name no runners run them "locally" (a fake exec).
  let analog: Partial<Record<ContainerTool, AnalogRunner>> | undefined;
  const needs = spec.kind === "analog" ? ANALOG_TOOL_COMMANDS[spec.name] : undefined;
  if (needs) {
    analog =
      deps.analogRunners ??
      (deps.skipPreflight
        ? Object.fromEntries(needs.map((t) => [t, { mode: "local" } as AnalogRunner]))
        : (
            await chooseAnalogRunners(
              runIn(deps.run ?? defaultRunner, identity.root),
              loadPins().analog,
              process.env,
              needs,
            )
          ).runners);
    const none = needs.filter((t) => !analog?.[t]);
    if (none.length > 0)
      return blocked(
        spec.name,
        `${spec.name}: ${none.join(" and ")} cannot run: not installed locally, and TapeLoop's analog image is not built or Docker is not running. Run /doctor or tapeloop doctor.`,
      );
  }

  let simulator: Simulator | undefined;
  if (spec.simulation) {
    simulator =
      deps.simulator ??
      (
        await chooseSimulator(
          runIn(deps.run ?? defaultRunner, identity.root),
          loadPins().simulation,
        )
      ).simulator;
    if (!simulator)
      return blocked(spec.name, `${spec.name}: no simulator. Run /doctor or tapeloop doctor.`);
  }
  const run = createRunDir(identity.root, spec.name.replace(/^tt_/, "").replace(/_/g, "-"));
  const env = deps.env ? deps.env(template) : toolEnv(template.pin);
  const tctx: ToolContext = {
    root: identity.root,
    template,
    env,
    run,
    ...(signal ? { signal } : {}),
    progress: update,
    ...(deps.exec ? { exec: deps.exec } : {}),
    ...(simulator ? { simulator } : {}),
    ...(analog ? { analog } : {}),
  };

  let runId: string | undefined;
  let stageNote: string | undefined;
  if (spec.stage) {
    try {
      runId = deps.model.startStage(ctx.cwd, spec.stage, { command: spec.name, log: run.rel }).id;
    } catch (err) {
      if (!(err instanceof StageError)) throw err;
      stageNote = `Not recorded as ${spec.stage} evidence: ${err.message}`;
    }
  }

  let result: ToolResult<S>;
  try {
    result = await spec.run(tctx, identity);
  } catch (err) {
    if (spec.stage && runId) {
      deps.model.finishStage(ctx.cwd, spec.stage, runId, {
        passed: false,
        log: run.rel,
        summary: `TapeLoop error: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
    throw err;
  } finally {
    update.cancel();
  }
  if (result.cancelled) await spec.onCancel?.(tctx).catch(() => undefined);
  // A run that never exercised the design is void: cancelled, refused for a precondition, or
  // stopped because the container runtime went away. It is not evidence, and the source's previous
  // result stands (ADR 0003 and ADR 0004, Amendments, 2026-11-25).
  let voided: VoidReason | undefined = result.cancelled ? "cancelled" : result.void;
  if (voided === "cancelled") {
    // Said for what it was, not as a failure (the 2026-11-25 end-to-end re-test of D4 saw
    // "harden failed in Magic.WriteLEF: --harden: cancelled").
    const during = /failed in ([\w.]+)/.exec(result.headline)?.[1];
    result = {
      ...result,
      headline: `${spec.name} was cancelled${during ? ` during ${during}` : ""}. This is not a result about the design; the stage's previous results stand.`,
    };
  }
  if (!voided && !result.passed) {
    const lost = logTail(identity.root, result.log);
    if (lost) {
      voided = "runtime-lost";
      result = {
        ...result,
        headline: `${spec.name} stopped because the container runtime went away during the run (${result.log}:${lost.line}: "${lost.text}"). This is not a result about the design. Start the container runtime, check it answers, then run it again.`,
      };
    }
  }
  const outcome = voided
    ? voided === "cancelled"
      ? "cancelled"
      : "void"
    : result.unjudged
      ? "unjudged"
      : result.passed
        ? "passed"
        : "failed";
  if (spec.stage && runId) {
    deps.model.finishStage(ctx.cwd, spec.stage, runId, {
      passed: result.passed && !voided,
      ...(result.unjudged && !voided ? { unjudged: true } : {}),
      ...(voided ? { void: voided } : {}),
      exitCode: result.exitCode,
      log: result.log,
      summary: result.cancelled ? "cancelled" : result.headline,
    });
    stageNote = voided
      ? `Not recorded as ${spec.stage} evidence: this run ${voided === "cancelled" ? "was cancelled" : voided === "runtime-lost" ? "lost its container runtime" : "did not start"}, so it says nothing about the design. The stage's previous results stand.`
      : `Recorded as ${spec.stage} evidence (${outcome === "unjudged" ? "ran, not judged: it does not pass the stage" : outcome}).`;
  }
  writeRunRecord(run, {
    tool: spec.name,
    stage: spec.stage ?? null,
    outcome,
    headline: result.headline,
    command: result.command,
    steps: result.steps,
    summary: result.summary,
  });
  return {
    content: [
      text(modelText(result, run.rel, stageNote)),
      ...(spec.extraContent?.(result, tctx) ?? []),
    ],
    details: {
      tool: spec.name,
      status: outcome === "void" ? "blocked" : outcome,
      ...(spec.stage ? { stage: spec.stage } : {}),
      run: run.rel,
      headline: result.headline,
      summary: JSON.parse(JSON.stringify(result.summary)) as unknown,
    },
  };
}
