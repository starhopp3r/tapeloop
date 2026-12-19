/**
 * Stage status and evidence (docs/adr/0003-project-model.md).
 *
 * `.tapeloop/state.json` holds, for each "run" stage, the latest result from each source: a local
 * run and the template's CI. Each carries its evidence (command, exit code, log, CI run URL,
 * commit) and a fingerprint of the stage's inputs when it was produced. Status is derived on every
 * read:
 *
 * - "check" stages are evaluated from the files by TapeLoop's built-in check;
 * - "run" stages look at the results whose inputs are still current. The stage passes only when
 *   none of them failed, so a pass from one source never hides a failure from the other; when the
 *   two sources disagree on the same inputs the stage says so. With no current result it is
 *   "stale" once an input or an `after` stage has changed;
 * - "submit" is never passed: TapeLoop reports readiness and the user submits on the website.
 */

import {
  closeSync,
  existsSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeSync,
} from "node:fs";
import { join } from "node:path";
import { liveNow, projectShuttle } from "../live/live.js";
import {
  canSubmit,
  projectShuttleFacts,
  projectShuttleLine,
  readinessShuttleWords,
  tileWords,
} from "../live/words.js";
import type { Template, TemplateStage } from "../templates.js";
import { type CheckResult, runCheck } from "./checks.js";
import type { ProjectIdentity } from "./detect.js";
import { digest, Fingerprinter, fingerprintChanges, type InputFingerprint } from "./fingerprint.js";
import { type InfoProject, parseInfoYaml } from "./info.js";
import { ensureTapeloopDir, STATE_FILE, TAPELOOP_DIR, writeFileAtomic } from "./manifest.js";
import { PINS_TODO } from "./pinout.js";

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
  /**
   * "unjudged": the run finished but nothing judged it, such as an analog simulation with no
   * declared limits ("ran, not judged"). It never passes a stage and never counts as a failure.
   */
  result: "running" | "passed" | "failed" | "unjudged";
  startedAt: string;
  finishedAt?: string;
  inputs: RecordedInputs;
  evidence: Evidence;
  /**
   * A local run in progress: the source's result before it started, put back if the run turns out
   * void (it never exercised the design).
   */
  previous?: StageRecord;
}

/**
 * Why a run never exercised the design (ADR 0004 and ADR 0003, Amendments, 2026-11-25): it was
 * cancelled, the container runtime went away under it, or the tool refused because a precondition
 * was not met (a gate-level test with no netlist). A void run is not evidence: it never fails a
 * stage, never creates a disagreement and never changes readiness.
 */
export type VoidReason = "cancelled" | "runtime-lost" | "precondition";

/** The latest void run of a stage, kept only so tt_status can say what happened. */
export interface VoidRun {
  source: "local";
  reason: VoidReason;
  summary: string;
  log?: string;
  at: string;
}

export type EvidenceSource = "local" | "ci";
export const EVIDENCE_SOURCES: readonly EvidenceSource[] = ["local", "ci"];

/** A stage's latest result from each source, and its latest void run (never evidence). */
export type StageEvidence = Partial<Record<EvidenceSource, StageRecord>> & { void?: VoidRun };

export interface ProjectState {
  schemaVersion: 2;
  /** Latest result per stage id and source. */
  stages: Record<string, StageEvidence>;
}

/** One source's latest result, judged against the inputs now. */
export interface SourceView {
  record: StageRecord;
  status: "passed" | "failed" | "stale" | "in-progress" | "unjudged";
  /** Why it is stale or failed. */
  reasons: string[];
}

/** Two sources that disagree on the same, current inputs. */
export interface Disagreement {
  passed: EvidenceSource;
  failed: EvidenceSource;
  message: string;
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
  was?: "passed" | "failed" | "unjudged";
  /**
   * "check": the built-in check's evidence; "run": the result that decides the status (a failed
   * one when any current result failed, else the newest current one, else the newest stale one).
   */
  evidence?: { kind: "check"; what: string } | ({ kind: EvidenceSource } & StageRecord);
  /** "run": each source's latest result and how it stands. */
  sources: Partial<Record<EvidenceSource, SourceView>>;
  /** "run": set when local and CI results on the current inputs disagree; the stage is failed. */
  disagreement?: Disagreement;
  /** "run": the latest run that never exercised the design, newer than the local result. */
  voided?: VoidRun;
  /** Why the stage is stale, failed or not passed: short phrases. */
  reasons: string[];
  /** Advice from the stage's built-in check that does not set its status. */
  hints: string[];
  /**
   * The info stage: no pin is named yet (planned later). Its first reason says so in plain words
   * (PINS_NOT_NAMED); `only` when that is the stage's one error.
   */
  pinsUnnamed?: { only: boolean };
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
  /**
   * The project's shuttle (the user's choice in project.json, else the template's own) as
   * TapeLoop last read it from Tiny Tapeout (ADR 0011), else as data/versions.json records it.
   * Readiness never waits for it, but says plainly when the shuttle is closed, and, for someone
   * without a tile, when it is full or reserved.
   */
  shuttle?: {
    id: string;
    open: boolean;
    /** The user chose it (false: the template's own stands in). */
    chosen: boolean;
    /** "workshop tile" or "prepurchased tile" when the user holds one. */
    tile?: string;
    /** For people: "ttgf26d · workshop tile · closes in 11 days, …", "as of …" when not fresh. */
    text: string;
    /** For the model: the choice, the tile, exact dates and where they came from. */
    facts: string;
    /** What readiness adds about the shuttle, when anything (readinessShuttleWords). */
    note?: string;
  };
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

/**
 * A setup stage's action. The viewer stage's is to enable GitHub Pages; once a CI read has seen
 * Pages on (`.tapeloop/ci/pages.json`, written by the CI library), it says so instead, so nothing
 * advises enabling what is already on (O1 of the 2026-11-25 end-to-end test).
 */
function setupAction(root: string, stage: TemplateStage & { action: string }): string {
  if (stage.id !== "viewer") return stage.action;
  try {
    const pages = JSON.parse(
      readFileSync(join(root, TAPELOOP_DIR, "ci", "pages.json"), "utf8"),
    ) as {
      enabled?: unknown;
      checked?: unknown;
    };
    if (pages.enabled === true && typeof pages.checked === "string") {
      return `GitHub Pages is on (checked ${pages.checked.slice(0, 10)}); the viewer job publishes on the next run of the gds workflow, such as after /ship.`;
    }
  } catch {
    // No CI read yet, or an unreadable file: the registry's action stands.
  }
  return stage.action;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function emptyState(): ProjectState {
  return { schemaVersion: 2, stages: {} };
}

function validVoid(v: unknown): v is VoidRun {
  return (
    isRecord(v) &&
    v.source === "local" &&
    (v.reason === "cancelled" || v.reason === "runtime-lost" || v.reason === "precondition") &&
    typeof v.summary === "string" &&
    typeof v.at === "string"
  );
}

function validRecord(rec: unknown): rec is StageRecord {
  return (
    isRecord(rec) &&
    typeof rec.id === "string" &&
    typeof rec.stage === "string" &&
    typeof rec.startedAt === "string" &&
    (rec.result === "running" ||
      rec.result === "passed" ||
      rec.result === "failed" ||
      rec.result === "unjudged") &&
    (rec.source === "local" || rec.source === "ci") &&
    isRecord(rec.evidence) &&
    isRecord(rec.inputs) &&
    isRecord(rec.inputs.files) &&
    isRecord(rec.inputs.fields) &&
    isRecord(rec.inputs.after)
  );
}

/** Reads state.json. A missing file is an empty state; an unusable one is too, with a note. */
function readStateFile(root: string): { state: ProjectState; note?: string } {
  const path = join(root, STATE_FILE);
  if (!existsSync(path)) return { state: emptyState() };
  try {
    const json: unknown = JSON.parse(readFileSync(path, "utf8"));
    if (
      !isRecord(json) ||
      (json.schemaVersion !== 1 && json.schemaVersion !== 2) ||
      !isRecord(json.stages)
    ) {
      throw new Error("unknown format");
    }
    const stages: Record<string, StageEvidence> = {};
    for (const [id, entry] of Object.entries(json.stages)) {
      // Version 1 held one result per stage; it becomes that result's source slot.
      const records =
        json.schemaVersion === 1
          ? [entry]
          : isRecord(entry)
            ? EVIDENCE_SOURCES.map((s) => entry[s])
            : [];
      for (const rec of records) {
        if (validRecord(rec) && rec.stage === id) stages[id] = { ...stages[id], [rec.source]: rec };
      }
      if (json.schemaVersion === 2 && isRecord(entry) && validVoid(entry.void)) {
        stages[id] = { ...stages[id], void: entry.void };
      }
    }
    return { state: { schemaVersion: 2, stages } };
  } catch (err) {
    return {
      state: emptyState(),
      note: `${STATE_FILE} could not be read (${err instanceof Error ? err.message : String(err)}); stage results start empty.`,
    };
  }
}

function writeStateFile(root: string, state: ProjectState): void {
  ensureTapeloopDir(root);
  writeFileAtomic(join(root, STATE_FILE), `${JSON.stringify(state, null, 2)}\n`);
}

/** The lock that serialises read-modify-write of state.json across processes (ADR 0009). */
export const STATE_LOCK_FILE = `${TAPELOOP_DIR}/state.lock`;

export interface StateLockOptions {
  /** How long to wait for another process's lock before giving up. Default 5 s. */
  timeoutMs?: number;
  /** A lock older than this is taken over even if its process lives. Default 30 s. */
  staleMs?: number;
  /** Pause between attempts. Default 20 ms. */
  retryMs?: number;
}

function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** Whether a lock file's holder is gone or the lock is too old to trust. */
function staleLock(path: string, staleMs: number): boolean {
  try {
    const held = JSON.parse(readFileSync(path, "utf8")) as { pid?: unknown; at?: unknown };
    const at = typeof held.at === "number" ? held.at : statSync(path).mtimeMs;
    if (Date.now() - at > staleMs) return true;
    return typeof held.pid === "number" && !alive(held.pid);
  } catch {
    // Half-written or unreadable: judge by age alone, so a lock being written is not stolen.
    try {
      return Date.now() - statSync(path).mtimeMs > staleMs;
    } catch {
      return true;
    }
  }
}

/**
 * Runs `fn` holding `.tapeloop/state.lock`, created exclusively. Two TapeLoop processes in one
 * project (two sessions, or a tool and a shell) then never interleave a read-modify-write of
 * state.json. A lock whose process has exited, or older than `staleMs`, is taken over.
 */
export function withStateLock<T>(root: string, fn: () => T, options: StateLockOptions = {}): T {
  const { timeoutMs = 5_000, staleMs = 30_000, retryMs = 20 } = options;
  ensureTapeloopDir(root);
  const path = join(root, STATE_LOCK_FILE);
  const deadline = Date.now() + timeoutMs;
  const token = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const release = () => {
    try {
      const held = JSON.parse(readFileSync(path, "utf8")) as { token?: unknown };
      if (held.token === token) rmSync(path, { force: true });
    } catch {
      // Already removed or replaced by another process.
    }
  };
  for (;;) {
    let fd: number | undefined;
    try {
      fd = openSync(path, "wx");
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
    }
    if (fd !== undefined) {
      try {
        try {
          writeSync(fd, JSON.stringify({ pid: process.pid, at: Date.now(), token }));
        } finally {
          closeSync(fd);
        }
        return fn();
      } finally {
        release();
      }
    }
    if (staleLock(path, staleMs)) {
      const dead = `${path}.stale.${process.pid}.${Date.now()}`;
      try {
        renameSync(path, dead);
        rmSync(dead, { force: true });
      } catch {
        // Another contender already moved or removed the stale lock.
      }
      continue;
    }
    if (Date.now() >= deadline) {
      throw new StageError(
        `${STATE_FILE} is locked by another TapeLoop process (${STATE_LOCK_FILE}); try again, or delete the lock if no TapeLoop is running.`,
      );
    }
    sleepSync(retryMs);
  }
}

/**
 * Where stage results are kept. The file store is state.json; a sub-agent's store (ADR 0009) reads
 * the project's file but keeps its own results in memory, so only the parent session records
 * evidence.
 */
export interface StateStore {
  read(root: string): { state: ProjectState; note?: string };
  /** Applies a change to the latest state and keeps the result. */
  update(root: string, change: (state: ProjectState) => void): void;
  /** False when results are not written to the project's state.json. */
  readonly persistent: boolean;
  /** For a store that does not persist: the results it holds that the file does not. */
  unrecorded?(root: string): { stage: string; source: EvidenceSource }[];
}

export const fileStateStore: StateStore = {
  persistent: true,
  read: readStateFile,
  update(root, change) {
    withStateLock(root, () => {
      const { state } = readStateFile(root);
      change(state);
      writeStateFile(root, state);
    });
  },
};

type Overlay = Map<string, Record<string, StageEvidence>>;

/**
 * Overlay results live on globalThis: extensions may load separate copies of this module, and the
 * tool that records a result and tt_status must see the same overlay.
 */
function overlayMemory(): Overlay {
  const key = Symbol.for("tapeloop.state.overlay");
  const g = globalThis as unknown as Record<symbol, Overlay | undefined>;
  g[key] ??= new Map();
  return g[key];
}

/** A store that reads `base` and keeps its own changes in memory, never writing the file. */
export function overlayStateStore(
  base: StateStore = fileStateStore,
  memory: Overlay = overlayMemory(),
): StateStore {
  const read = (root: string) => {
    const got = base.read(root);
    const mine = memory.get(root) ?? {};
    const stages = { ...got.state.stages };
    for (const [id, entry] of Object.entries(mine)) stages[id] = { ...stages[id], ...entry };
    return { ...got, state: { schemaVersion: 2 as const, stages } };
  };
  return {
    persistent: false,
    read,
    update(root, change) {
      const before = base.read(root).state.stages;
      const { state } = read(root);
      change(state);
      const mine: Record<string, StageEvidence> = {};
      for (const [id, entry] of Object.entries(state.stages)) {
        for (const source of EVIDENCE_SOURCES) {
          const rec = entry[source];
          if (rec && JSON.stringify(rec) !== JSON.stringify(before[id]?.[source])) {
            mine[id] = { ...mine[id], [source]: rec };
          }
        }
        if (entry.void && JSON.stringify(entry.void) !== JSON.stringify(before[id]?.void)) {
          mine[id] = { ...mine[id], void: entry.void };
        }
      }
      memory.set(root, mine);
    },
    unrecorded(root) {
      return Object.entries(memory.get(root) ?? {}).flatMap(([stage, entry]) =>
        EVIDENCE_SOURCES.filter((s) => entry[s]).map((source) => ({ stage, source })),
      );
    },
  };
}

let storeOverride: StateStore | undefined;

/** Replaces the store (tests); undefined returns to the default. */
export function setStateStore(store: StateStore | undefined): void {
  storeOverride = store;
}

/**
 * The store in use: a sub-agent process (TAPELOOP_SUBAGENT set by the subagent tool) never writes
 * the project's state.json; every other process uses the file.
 */
export function stateStore(): StateStore {
  if (storeOverride) return storeOverride;
  return process.env.TAPELOOP_SUBAGENT ? overlayStateStore() : fileStateStore;
}

/** Reads the stage results from the store in use. */
export function readState(root: string): { state: ProjectState; note?: string } {
  return stateStore().read(root);
}

/** Replaces state.json outright, under the lock. Tests and repairs only; tools record through the store. */
export function writeState(root: string, state: ProjectState): void {
  withStateLock(root, () => writeStateFile(root, state));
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
  /** The identity a dependant from `source` records (see identityOf). */
  identity: (source: EvidenceSource) => string;
}

/**
 * A stage's identity, which its dependants record: for a "run" stage the id of its latest result
 * from the dependant's own source (a local gate-level test builds on the local harden), else from
 * the other source; for a "check" stage a digest of its inputs.
 */
function identityOf(
  stage: TemplateStage,
  entry: StageEvidence | undefined,
  fp: Fingerprinter,
  source: EvidenceSource,
): string {
  if (stage.mode === "run") {
    const other: EvidenceSource = source === "local" ? "ci" : "local";
    return (entry?.[source] ?? entry?.[other])?.id ?? "none";
  }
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
      ...(stage.action === undefined
        ? {}
        : { action: setupAction(identity.root, { ...stage, action: stage.action }) }),
      local: stage.local,
      ci: stage.ci,
      status: "not-started",
      sources: {},
      reasons: [],
      hints: [],
    };
    if (stage.mode === "submit") {
      const blockers = stages
        .filter((s) => s.status !== "passed" && !s.advisory)
        .map((s) => {
          const message = `${s.id} (${s.status.replace("-", " ")})${s.pinsUnnamed ? `: pins not named yet; ${PINS_TODO}` : ""}`;
          return {
            stage: s.id,
            status: s.status,
            message: s.action ? `${message}: ${s.action}` : message,
          };
        });
      const now = liveNow();
      const ps = projectShuttle(template, identity.manifest?.shuttleChoice, now);
      const tile = tileWords(ps);
      const note = readinessShuttleWords(ps, now);
      readiness = {
        ready: blockers.length === 0,
        blockers,
        url: stage.url as string,
        shuttle: {
          id: ps.id,
          open: canSubmit(ps.live.value),
          chosen: ps.chosen,
          ...(tile ? { tile } : {}),
          text: projectShuttleLine(ps, now).replace(/^Shuttle /, ""),
          facts: projectShuttleFacts(ps, now),
          ...(note ? { note } : {}),
        },
      };
      view.reasons =
        blockers.length === 0
          ? readiness.shuttle && !readiness.shuttle.open
            ? [`Ready, but ${note ?? `${ps.id} is not open`}.`]
            : note
              ? [`Ready. ${note}. Submit on the website; TapeLoop does not.`]
              : ["Ready. Submit on the website; TapeLoop does not."]
          : [];
      stages.push(view);
      continue;
    }
    const check: CheckResult | undefined = stage.check
      ? runCheck(stage.check, {
          ...checkCtx,
          inputs: stage.inputs,
          stage: stage.id,
          ...(stage.sections ? { sections: stage.sections } : {}),
        })
      : undefined;
    const entry = read.state.stages[stage.id];
    if (stage.mode === "check" && check) {
      view.status = check.status;
      view.evidence = { kind: "check", what: check.evidence };
      if (check.status === "passed") view.hints = check.problems;
      else view.reasons = check.problems;
      if (check.pinsUnnamed) view.pinsUnnamed = check.pinsUnnamed;
    } else {
      if (check && check.status !== "passed") view.hints = check.problems;
      evaluateRun(stage, entry, view, fp, done);
    }
    const checkIdentity = stage.mode === "run" ? undefined : identityOf(stage, entry, fp, "local");
    done.set(stage.id, {
      view,
      identity: (source) => checkIdentity ?? identityOf(stage, entry, fp, source),
    });
    stages.push(view);
  }
  return { identity, ...withProject, stages, ...(readiness ? { readiness } : {}), notes };
}

/** Judges one source's result against the inputs now. */
function evaluateRecord(
  stage: TemplateStage,
  rec: StageRecord,
  now: InputFingerprint,
  done: Map<string, Evaluated>,
): SourceView {
  if (rec.result === "running" && alive(rec.evidence.pid)) {
    return { record: rec, status: "in-progress", reasons: [] };
  }
  const changes = fingerprintChanges(rec.inputs, now);
  for (const dep of stage.after) {
    const d = done.get(dep);
    if (!d) continue;
    if (d.identity(rec.source) !== rec.inputs.after[dep]) changes.push(`${dep} has a newer result`);
    else if (d.view.status !== "passed")
      changes.push(`${dep} is ${d.view.status.replace("-", " ")}`);
  }
  if (changes.length > 0) return { record: rec, status: "stale", reasons: limit(changes) };
  if (rec.result === "running") {
    return {
      record: rec,
      status: "failed",
      reasons: ["The run was interrupted: its process is gone."],
    };
  }
  return {
    record: rec,
    status: rec.result,
    reasons:
      (rec.result === "failed" || rec.result === "unjudged") && rec.evidence.summary
        ? [rec.evidence.summary]
        : [],
  };
}

const finished = (r: StageRecord) => r.finishedAt ?? r.startedAt;
const newest = (views: SourceView[]): SourceView =>
  views.reduce((a, b) => (finished(b.record) > finished(a.record) ? b : a));

function evaluateRun(
  stage: TemplateStage,
  entry: StageEvidence | undefined,
  view: StageView,
  fp: Fingerprinter,
  done: Map<string, Evaluated>,
): void {
  if (entry?.void) view.voided = entry.void;
  if (!entry || EVIDENCE_SOURCES.every((s) => !entry[s])) return;
  const now = fp.fingerprint(stage.inputs);
  for (const source of EVIDENCE_SOURCES) {
    const rec = entry[source];
    if (rec) view.sources[source] = evaluateRecord(stage, rec, now, done);
  }
  const all = EVIDENCE_SOURCES.flatMap((s) => (view.sources[s] ? [view.sources[s]] : []));
  const show = (sv: SourceView) => {
    view.evidence = { kind: sv.record.source, ...sv.record };
  };
  const running = all.find((sv) => sv.status === "in-progress");
  if (running) {
    view.status = "in-progress";
    show(running);
    return;
  }
  const current = all.filter((sv) => sv.status === "passed" || sv.status === "failed");
  if (current.length > 0) {
    const failed = current.filter((sv) => sv.status === "failed");
    const passed = current.filter((sv) => sv.status === "passed");
    if (failed.length === 0) {
      view.status = "passed";
      show(newest(passed));
      return;
    }
    view.status = "failed";
    show(failed[0] as SourceView);
    view.reasons = failed.flatMap((sv) => sv.reasons);
    const p = passed[0];
    const f = failed[0] as SourceView;
    if (p) {
      const name = (s: EvidenceSource) => (s === "ci" ? "CI" : "the local run");
      view.disagreement = {
        passed: p.record.source,
        failed: f.record.source,
        message: `${name(p.record.source)} passed but ${name(f.record.source)} failed on the same inputs`,
      };
      view.reasons.unshift(view.disagreement.message);
    }
    return;
  }
  // A current result that ran but was not judged: the stage is under way, not passed, not failed.
  const unjudged = all.filter((sv) => sv.status === "unjudged");
  if (unjudged.length > 0) {
    const u = newest(unjudged);
    view.status = "in-progress";
    show(u);
    view.reasons = u.reasons.length > 0 ? u.reasons : ["ran, not judged"];
    return;
  }
  const latest = newest(all);
  view.status = "stale";
  view.was = latest.record.result === "running" ? "failed" : latest.record.result;
  view.reasons = latest.reasons;
  show(latest);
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
  source: EvidenceSource,
  override?: InputFingerprint,
): RecordedInputs {
  const fp = new Fingerprinter(identity.root);
  const after: Record<string, string> = {};
  const { state } = readState(identity.root);
  for (const dep of stage.after) {
    const depStage = identity.template?.stages.find((s) => s.id === dep);
    if (depStage) after[dep] = identityOf(depStage, state.stages[dep], fp, source);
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
  stateStore().update(identity.root, (state) => {
    const entry: StageEvidence = { ...state.stages[record.stage], [record.source]: record };
    // A new local result is newer than the last void run, which then has nothing left to say.
    if (record.source === "local" && record.result !== "running") delete entry.void;
    state.stages[record.stage] = entry;
  });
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
  const inputs = currentInputs(identity, stage, "local", options.inputs);
  let created!: StageRecord;
  stateStore().update(identity.root, (state) => {
    const before = state.stages[stage.id]?.local;
    // The result a void run puts back. A run left "running" by a process that died is not one.
    let previous: StageRecord | undefined;
    if (before && before.result !== "running") {
      const { previous: _older, ...kept } = before;
      previous = kept;
    }
    created = {
      id: options.newId?.() ?? newRecordId(now),
      stage: stage.id,
      source: "local",
      result: "running",
      startedAt: now.toISOString(),
      inputs,
      evidence: { pid: process.pid, ...evidence },
      ...(previous ? { previous } : {}),
    };
    state.stages[stage.id] = { ...state.stages[stage.id], local: created };
  });
  return created;
}

/**
 * How a run ended: passed or failed, or `unjudged` (it ran, but nothing judged it: an analog
 * simulation with no declared limits). `unjudged` wins over `passed`. `void` wins over both: the
 * run never exercised the design, so the source's previous result is put back.
 */
export type RunOutcome = { passed: boolean; unjudged?: boolean; void?: VoidReason };

function resultOf(o: RunOutcome): StageRecord["result"] {
  return o.unjudged ? "unjudged" : o.passed ? "passed" : "failed";
}

/** Records how a started local run ended. */
export function finishStage(
  identity: ProjectIdentity,
  stageId: string,
  runId: string,
  outcome: RunOutcome & Pick<Evidence, "exitCode" | "log" | "summary">,
  options: Pick<RecordOptions, "now"> = {},
): StageRecord | undefined {
  requireTemplate(identity);
  const { passed: _passed, unjudged: _unjudged, void: reason, ...evidence } = outcome;
  const at = (options.now ?? (() => new Date()))().toISOString();
  let result: StageRecord | undefined;
  stateStore().update(identity.root, (state) => {
    const rec = state.stages[stageId]?.local;
    if (!rec || rec.id !== runId || rec.result !== "running") {
      throw new StageError(`${stageId} has no run ${runId} in progress.`);
    }
    const { pid: _pid, ...kept } = rec.evidence;
    const { previous, ...finished } = rec;
    if (reason) {
      const voided: VoidRun = {
        source: "local",
        reason,
        summary: evidence.summary ?? reason,
        ...(evidence.log ? { log: evidence.log } : {}),
        at,
      };
      const { local: _running, ...rest } = state.stages[stageId] ?? {};
      state.stages[stageId] = { ...rest, ...(previous ? { local: previous } : {}), void: voided };
      result = previous;
      return;
    }
    const next: StageRecord = {
      ...finished,
      result: resultOf(outcome),
      finishedAt: at,
      evidence: { ...kept, ...evidence },
    };
    const entry: StageEvidence = { ...state.stages[stageId], local: next };
    delete entry.void;
    state.stages[stageId] = entry;
    result = next;
  });
  return result;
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
    inputs: currentInputs(identity, stage, source, options.inputs),
    evidence,
  });
}
