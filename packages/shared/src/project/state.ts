/**
 * Stage status and evidence (docs/adr/0003-project-model.md).
 *
 * `.tapeloop/state.json` holds the latest recorded result of each "run" stage: who produced it (a
 * local run or the template's CI), the evidence (command, exit code, log, CI run URL, commit), and
 * a fingerprint of the stage's inputs when the result was produced. Status is derived on every
 * read:
 *
 * - "check" stages are evaluated from the files by TapeLoop's built-in check;
 * - "run" stages show their recorded result, or "stale" once an input or an `after` stage has
 *   changed since;
 * - "submit" is never passed: TapeLoop reports readiness and the user submits on the website.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Template, TemplateStage } from "../templates.js";
import { type CheckResult, runCheck } from "./checks.js";
import type { ProjectIdentity } from "./detect.js";
import { digest, Fingerprinter, fingerprintChanges, type InputFingerprint } from "./fingerprint.js";
import { type InfoProject, parseInfoYaml } from "./info.js";
import { ensureTapeloopDir, STATE_FILE, writeFileAtomic } from "./manifest.js";

export const STAGE_STATUSES = ["not-started", "in-progress", "passed", "failed", "stale"] as const;
export type StageStatus = (typeof STAGE_STATUSES)[number];

/** A stage's inputs when a result was produced. */
export interface RecordedInputs extends InputFingerprint {
  /** For each `after` stage, its identity then (see stageIdentity). */
  after: Record<string, string>;
}

/** The evidence behind a recorded result: the run or file that proves it. */
export interface Evidence {
  /** Local runs: the command line, as the user could run it again. */
  command?: string;
  exitCode?: number;
  /** Project-relative path of the run's log, usually under .tapeloop/runs/. */
  log?: string;
  /** A one-line outcome, such as "12 tests passed" or "3 DRC errors". */
  summary?: string;
  /** Local runs in progress: the process doing the work. */
  pid?: number;
  /** CI results: the workflow file, job id, run URL and the commit it ran on. */
  workflow?: string;
  job?: string;
  runUrl?: string;
  commit?: string;
  /** CI results: GitHub's run id, run attempt and job id, which identify the result exactly. */
  runId?: number;
  attempt?: number;
  jobId?: number;
}

export interface StageRecord {
  /** Unique per result; dependants remember it. */
  id: string;
  stage: string;
  source: "local" | "ci";
  result: "running" | "passed" | "failed";
  startedAt: string;
  finishedAt?: string;
  inputs: RecordedInputs;
  evidence: Evidence;
}

export interface ProjectState {
  schemaVersion: 1;
  /** Latest result per stage id. */
  stages: Record<string, StageRecord>;
}

export interface StageView {
  id: string;
  label: string;
  mode: TemplateStage["mode"];
  role: TemplateStage["role"];
  /** Reported, but never blocks readiness. */
  advisory: boolean;
  /** For setup stages: what the user does to pass it. */
  action?: string;
  local: boolean;
  ci: TemplateStage["ci"];
  status: StageStatus;
  /** For "stale": what the result was before its inputs changed. */
  was?: "passed" | "failed";
  /** "check": the built-in check's evidence; "run": the recorded result. */
  evidence?: { kind: "check"; what: string } | ({ kind: "local" | "ci" } & StageRecord);
  /** Why the stage is stale, failed or not passed: short phrases. */
  reasons: string[];
  /** Advice from the stage's built-in check that does not set its status. */
  hints: string[];
}

/** A stage holding submission back. */
export interface Blocker {
  stage: string;
  status: StageStatus;
  /** "docs (not started)", or for a setup stage what to do: "viewer (not started): Enable …". */
  message: string;
}

export interface Readiness {
  /**
   * True when every stage before submit has passed, advisory stages aside. TapeLoop still does
   * not submit.
   */
  ready: boolean;
  blockers: Blocker[];
  url: string;
}

export interface ProjectStatus {
  identity: ProjectIdentity;
  /** info.yaml's project section, as far as it parses. */
  project?: InfoProject;
  stages: StageView[];
  readiness?: Readiness;
  /** Problems reading state.json; the file is then treated as empty. */
  notes: string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function emptyState(): ProjectState {
  return { schemaVersion: 1, stages: {} };
}

/** Reads state.json. A missing file is an empty state; an unusable one is too, with a note. */
export function readState(root: string): { state: ProjectState; note?: string } {
  const path = join(root, STATE_FILE);
  if (!existsSync(path)) return { state: emptyState() };
  try {
    const json: unknown = JSON.parse(readFileSync(path, "utf8"));
    if (!isRecord(json) || json.schemaVersion !== 1 || !isRecord(json.stages)) {
      throw new Error("unknown format");
    }
    const stages: Record<string, StageRecord> = {};
    for (const [id, rec] of Object.entries(json.stages)) {
      if (
        isRecord(rec) &&
        typeof rec.id === "string" &&
        (rec.result === "running" || rec.result === "passed" || rec.result === "failed") &&
        (rec.source === "local" || rec.source === "ci") &&
        isRecord(rec.inputs) &&
        isRecord(rec.inputs.files) &&
        isRecord(rec.inputs.fields) &&
        isRecord(rec.inputs.after)
      ) {
        stages[id] = rec as unknown as StageRecord;
      }
    }
    return { state: { schemaVersion: 1, stages } };
  } catch (err) {
    return {
      state: emptyState(),
      note: `${STATE_FILE} could not be read (${err instanceof Error ? err.message : String(err)}); stage results start empty.`,
    };
  }
}

export function writeState(root: string, state: ProjectState): void {
  ensureTapeloopDir(root);
  writeFileAtomic(join(root, STATE_FILE), `${JSON.stringify(state, null, 2)}\n`);
}

function alive(pid: number | undefined): boolean {
  if (pid === undefined) return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

function limit(items: string[], max = 3): string[] {
  return items.length <= max ? items : [...items.slice(0, max), `and ${items.length - max} more`];
}

interface Evaluated {
  view: StageView;
  identity: string;
}

/**
 * A stage's identity, which its dependants record: the id of its latest result for a "run" stage,
 * a digest of its inputs for a "check" stage.
 */
function identityOf(stage: TemplateStage, rec: StageRecord | undefined, fp: Fingerprinter): string {
  if (stage.mode === "run") return rec?.id ?? "none";
  return digest(fp.fingerprint(stage.inputs));
}

export interface EvaluateOptions {
  /** Defaults to the file on disk. */
  state?: ProjectState;
}

/** Derives every stage's status for a detected project. */
export function projectStatus(
  identity: ProjectIdentity,
  options: EvaluateOptions = {},
): ProjectStatus {
  const infoPath = join(identity.root, "info.yaml");
  const project = existsSync(infoPath)
    ? parseInfoYaml(readFileSync(infoPath, "utf8")).info?.project
    : undefined;
  const withProject = project ? { project } : {};
  const template = identity.template;
  if (!template) return { identity, ...withProject, stages: [], notes: [] };
  const read = options.state ? { state: options.state } : readState(identity.root);
  const notes = read.note ? [read.note] : [];
  const fp = new Fingerprinter(identity.root);
  const done = new Map<string, Evaluated>();
  const checkCtx = {
    root: identity.root,
    template,
    fp,
    ...(identity.manifest ? { manifest: identity.manifest } : {}),
  };

  const stages: StageView[] = [];
  let readiness: Readiness | undefined;
  for (const stage of template.stages) {
    const view: StageView = {
      id: stage.id,
      label: stage.label,
      mode: stage.mode,
      role: stage.role,
      advisory: stage.advisory,
      ...(stage.action === undefined ? {} : { action: stage.action }),
      local: stage.local,
      ci: stage.ci,
      status: "not-started",
      reasons: [],
      hints: [],
    };
    if (stage.mode === "submit") {
      const blockers = stages
        .filter((s) => s.status !== "passed" && !s.advisory)
        .map((s) => {
          const message = `${s.id} (${s.status.replace("-", " ")})`;
          return {
            stage: s.id,
            status: s.status,
            message: s.action ? `${message}: ${s.action}` : message,
          };
        });
      readiness = { ready: blockers.length === 0, blockers, url: stage.url as string };
      view.reasons =
        blockers.length === 0 ? ["Ready. Submit on the website; TapeLoop does not."] : [];
      stages.push(view);
      continue;
    }
    const check: CheckResult | undefined = stage.check
      ? runCheck(stage.check, { ...checkCtx, inputs: stage.inputs })
      : undefined;
    const rec = read.state.stages[stage.id];
    if (stage.mode === "check" && check) {
      view.status = check.status;
      view.evidence = { kind: "check", what: check.evidence };
      if (check.status === "passed") view.hints = check.problems;
      else view.reasons = check.problems;
    } else {
      if (check && check.status !== "passed") view.hints = check.problems;
      evaluateRun(stage, rec, view, fp, done);
    }
    done.set(stage.id, { view, identity: identityOf(stage, rec, fp) });
    stages.push(view);
  }
  return { identity, ...withProject, stages, ...(readiness ? { readiness } : {}), notes };
}

function evaluateRun(
  stage: TemplateStage,
  rec: StageRecord | undefined,
  view: StageView,
  fp: Fingerprinter,
  done: Map<string, Evaluated>,
): void {
  if (!rec) return;
  view.evidence = { kind: rec.source, ...rec };
  if (rec.result === "running") {
    if (alive(rec.evidence.pid)) {
      view.status = "in-progress";
      return;
    }
    view.status = "failed";
    view.reasons = ["The run was interrupted: its process is gone."];
    return;
  }
  const changes = fingerprintChanges(rec.inputs, fp.fingerprint(stage.inputs));
  for (const dep of stage.after) {
    const now = done.get(dep);
    if (!now) continue;
    if (now.identity !== rec.inputs.after[dep]) changes.push(`${dep} has a newer result`);
    else if (now.view.status !== "passed") {
      changes.push(`${dep} is ${now.view.status.replace("-", " ")}`);
    }
  }
  if (changes.length > 0) {
    view.status = "stale";
    view.was = rec.result;
    view.reasons = limit(changes);
    return;
  }
  view.status = rec.result;
  if (rec.result === "failed" && rec.evidence.summary) view.reasons = [rec.evidence.summary];
}

/** Thrown when a result cannot be recorded; the message says why. */
export class StageError extends Error {
  override name = "StageError";
}

function stageOf(template: Template, stageId: string, source: "local" | "ci"): TemplateStage {
  const stage = template.stages.find((s) => s.id === stageId);
  if (!stage) {
    throw new StageError(
      `The ${template.id} template has no stage "${stageId}". Its stages: ${template.stages.map((s) => s.id).join(", ")}.`,
    );
  }
  if (stage.mode === "submit") {
    throw new StageError(
      `TapeLoop never marks ${stage.id} passed. It stops at readiness; you submit at ${stage.url}.`,
    );
  }
  if (stage.mode === "check") {
    throw new StageError(
      `TapeLoop evaluates ${stage.id} itself from the project's files; it has no recorded results.`,
    );
  }
  if (source === "local" && !stage.local) {
    throw new StageError(`${stage.id} runs only in the template's CI.`);
  }
  if (source === "ci" && !stage.ci) {
    throw new StageError(`${stage.id} has no CI job in the ${template.id} template.`);
  }
  return stage;
}

export interface RecordOptions {
  now?: () => Date;
  /** Defaults to the current input fingerprint. CI recorders pass the commit's. */
  inputs?: InputFingerprint;
  /** Run ids; defaults to a time-and-random id. */
  newId?: () => string;
  /** When the result was produced, if not now: a CI job's start and finish (ISO 8601). */
  times?: { startedAt: string; finishedAt: string };
}

function newRecordId(now: Date): string {
  return `${now.toISOString().replace(/[-:.]/g, "")}-${Math.random().toString(36).slice(2, 8)}`;
}

/** The inputs a result is measured against: files and fields, plus the `after` stages' identities. */
function currentInputs(
  identity: ProjectIdentity,
  stage: TemplateStage,
  override?: InputFingerprint,
): RecordedInputs {
  const fp = new Fingerprinter(identity.root);
  const after: Record<string, string> = {};
  const { state } = readState(identity.root);
  for (const dep of stage.after) {
    const depStage = identity.template?.stages.find((s) => s.id === dep);
    if (depStage) after[dep] = identityOf(depStage, state.stages[dep], fp);
  }
  return { ...(override ?? fp.fingerprint(stage.inputs)), after };
}

function requireTemplate(identity: ProjectIdentity): Template {
  if (!identity.template) {
    throw new StageError(`No TapeLoop template for ${identity.root}: ${identity.notes.join(" ")}`);
  }
  return identity.template;
}

function save(identity: ProjectIdentity, record: StageRecord): StageRecord {
  const { state } = readState(identity.root);
  state.stages[record.stage] = record;
  writeState(identity.root, state);
  return record;
}

/** Records that a local run of a stage has started. Its inputs are measured now. */
export function startStage(
  identity: ProjectIdentity,
  stageId: string,
  evidence: Pick<Evidence, "command" | "log" | "pid">,
  options: RecordOptions = {},
): StageRecord {
  const stage = stageOf(requireTemplate(identity), stageId, "local");
  const now = (options.now ?? (() => new Date()))();
  return save(identity, {
    id: options.newId?.() ?? newRecordId(now),
    stage: stage.id,
    source: "local",
    result: "running",
    startedAt: now.toISOString(),
    inputs: currentInputs(identity, stage, options.inputs),
    evidence: { pid: process.pid, ...evidence },
  });
}

/** Records how a started local run ended. */
export function finishStage(
  identity: ProjectIdentity,
  stageId: string,
  runId: string,
  outcome: { passed: boolean } & Pick<Evidence, "exitCode" | "log" | "summary">,
  options: Pick<RecordOptions, "now"> = {},
): StageRecord {
  requireTemplate(identity);
  const { state } = readState(identity.root);
  const rec = state.stages[stageId];
  if (!rec || rec.id !== runId || rec.result !== "running") {
    throw new StageError(`${stageId} has no run ${runId} in progress.`);
  }
  const { passed, ...evidence } = outcome;
  const { pid: _pid, ...kept } = rec.evidence;
  return save(identity, {
    ...rec,
    result: passed ? "passed" : "failed",
    finishedAt: (options.now ?? (() => new Date()))().toISOString(),
    evidence: { ...kept, ...evidence },
  });
}

/** Records a finished result in one step: a CI job's outcome, or a local run TapeLoop did not start. */
export function recordStage(
  identity: ProjectIdentity,
  stageId: string,
  source: "local" | "ci",
  outcome: { passed: boolean } & Omit<Evidence, "pid">,
  options: RecordOptions = {},
): StageRecord {
  const template = requireTemplate(identity);
  const stage = stageOf(template, stageId, source);
  const { passed, ...evidence } = outcome;
  if (source === "ci" && stage.ci) {
    evidence.workflow ??= stage.ci.workflow;
    evidence.job ??= stage.ci.job;
  }
  const now = (options.now ?? (() => new Date()))();
  return save(identity, {
    id: options.newId?.() ?? newRecordId(now),
    stage: stage.id,
    source,
    result: passed ? "passed" : "failed",
    startedAt: options.times?.startedAt ?? now.toISOString(),
    finishedAt: options.times?.finishedAt ?? now.toISOString(),
    inputs: currentInputs(identity, stage, options.inputs),
    evidence,
  });
}
