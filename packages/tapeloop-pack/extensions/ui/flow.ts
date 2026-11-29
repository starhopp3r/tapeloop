// The flow view model: what the header, rail, footer and dashboard show, derived from the project
// model's status (extensions/core/project.ts) plus the run records it points at. Nothing here reads
// GitHub or runs a tool; it reads .tapeloop/ files only.
//
// FlowStore keeps the latest view and the chip tool that is running, and announces every change
// on pi.events as FLOW_CHANGED. Components subscribe to that event and invalidate; they never poll.
import { join } from "node:path";
import type { EventBus } from "@earendil-works/pi-coding-agent";
import {
  artStateOf,
  type DrcSummary,
  type HardenSummary,
  type LvsSummary,
  listRunDirs,
  liveNow,
  type ProjectStatus,
  projectShuttle,
  projectShuttleFacts,
  projectShuttleLine,
  projectShuttleWarns,
  type RunListing,
  type RunRecordFile,
  readRunRecord,
  readViewerFindings,
  researchState,
  runDirOf,
  type SavedViewerFinding,
  type ShuttleChoice,
  type SimSummary,
  type StageRecord,
  type StageStatus,
  type StageView,
  type Template,
  type TestSummary,
} from "@tapeloop/shared";
import { LIVE_CHANGED } from "../core/live-info.ts";
import { PROJECT_CHANGED, type ProjectChangedEvent } from "../core/project.ts";

/** Channel on pi.events: the flow view changed. Payload: FlowView. */
export const FLOW_CHANGED = "tapeloop:flow-changed";

/** A stage as the rail draws it. */
export interface FlowStage {
  id: string;
  short: string;
  label: string;
  status: StageStatus;
  role: "design" | "setup";
  advisory: boolean;
  /** Local and CI results on the same inputs disagree. */
  disagreement: boolean;
  /** For setup stages: what the user does. */
  action?: string;
  view: StageView;
}

export interface CiSummary {
  /** Stages with a CI job in this template. */
  stages: number;
  /** Stages with a CI result at all. */
  seen: number;
  passed: number;
  failed: number;
  stale: number;
  /** A tt_ci_watch call is running. */
  watching: boolean;
}

/** The chip tool that is running now, from Pi's tool events. */
export interface RunningTool {
  tool: string;
  stage?: string;
  progress?: string;
  startedAt: number;
}

export interface FlowView {
  root: string;
  inProject: boolean;
  /** Set when there is a project but TapeLoop cannot place it (no template fits). */
  note?: string;
  title?: string;
  topModule?: string;
  tiles?: string;
  templateId?: string;
  pdk?: string;
  kind?: "digital" | "analog";
  /** "sky130A · 1x1", "sky130A analog · 1x2". */
  tag?: string;
  /** Every stage before submit, in order. */
  stages: FlowStage[];
  ready: boolean;
  blockers: { stage: string; message: string }[];
  submitUrl?: string;
  passed: number;
  total: number;
  /** The first blocking stage that has not passed; undefined when ready. */
  next?: FlowStage;
  /**
   * No pin is named in info.yaml yet (planned later; ADR 0003, Amendments, 2026-11-27); `only` when
   * that is all the info stage is missing.
   */
  pinsUnnamed?: { only: boolean };
  harden?: HardenSummary & { failedRun?: boolean };
  drc?: DrcSummary;
  lvs?: LvsSummary;
  tests: { rtl?: TestSummary; gl?: TestSummary };
  sims: { simulation?: SimSummary; postLayout?: SimSummary };
  ci: CiSummary;
  viewerFinding?: SavedViewerFinding;
  runs: RunListing[];
  running?: RunningTool;
  /** The project's shuttle as last read from Tiny Tapeout (ADR 0011), for the project card. */
  shuttle?: ShuttleView;
  /** Silicon art (ADR 0013): whether there is any and whether it has been hardened (or exported) since. */
  art?: { line: string; done: boolean };
  /** Deep research (ADR 0014), advisory: done, none, or older than the spec. */
  research?: { status: "none" | "done" | "older"; line: string };
}

/** The shuttle on the project card: a long and a short line, and how loudly to show it. */
export interface ShuttleView {
  /**
   * In the user's time, with UTC beside it: "Shuttle ttgf26d · workshop tile · closes in 11 days,
   * Tuesday 8 December, 04:00 SGT (7 December, 20:00 UTC)"; "· as of …" when not fresh.
   */
  line: string;
  /** The user's time only, where there is no room for both. */
  short: string;
  /**
   * closed; full or nothing for the public without a tile; or a week or less left: warning.
   * Otherwise dim: a reserved shuttle's release is said calmly (projectShuttleWarns).
   */
  tone: "dim" | "warning";
  /** For the model's per-turn prompt: the choice, the tile, exact dates and their source. */
  facts: string;
}

/**
 * The project's shuttle (ADR 0011, Amendments, 2026-11-27): the user's choice in project.json with
 * whether they hold a tile, else the template's own shuttle, as before.
 */
export function shuttleView(
  t: Template,
  choice?: ShuttleChoice,
  now: Date = liveNow(),
): ShuttleView {
  const ps = projectShuttle(t, choice, now);
  return {
    line: projectShuttleLine(ps, now),
    short: projectShuttleLine(ps, now, { short: true }),
    tone: projectShuttleWarns(ps, now) ? "warning" : "dim",
    facts: projectShuttleFacts(ps, now),
  };
}

function runRecordOf(root: string, rec: StageRecord | undefined): RunRecordFile | undefined {
  if (rec?.source !== "local" || !rec.evidence.log) return undefined;
  const dir = runDirOf(rec.evidence.log);
  return dir ? readRunRecord(root, dir) : undefined;
}

function summaryOf<S>(root: string, view: StageView | undefined): S | undefined {
  return runRecordOf(root, view?.sources.local?.record)?.summary as S | undefined;
}

/** The tag after the project name: the PDK from the workflow, "analog" where it applies, tiles. */
export function projectTag(pdk?: string, kind?: string, tiles?: string): string | undefined {
  const parts = [pdk ? `${pdk}${kind === "analog" ? " analog" : ""}` : undefined, tiles];
  const tag = parts.filter(Boolean).join(" · ");
  return tag || undefined;
}

export function ciSummary(stages: readonly StageView[], watching: boolean): CiSummary {
  const withCi = stages.filter((s) => s.ci);
  const results = withCi.flatMap((s) => (s.sources.ci ? [s.sources.ci] : []));
  return {
    stages: withCi.length,
    seen: results.length,
    passed: results.filter((r) => r.status === "passed").length,
    failed: results.filter((r) => r.status === "failed").length,
    stale: results.filter((r) => r.status === "stale").length,
    watching,
  };
}

/** Derives the view. `running` comes from the store; everything else from status and files. */
export function flowView(status: ProjectStatus, running?: RunningTool): FlowView {
  const { identity, project } = status;
  const root = identity.root;
  const base = {
    root,
    stages: [],
    ready: false,
    blockers: [],
    passed: 0,
    total: 0,
    tests: {},
    sims: {},
    ci: ciSummary([], running?.tool === "tt_ci_watch"),
    runs: [],
    ...(running ? { running } : {}),
  };
  if (!identity.isTinyTapeout) return { ...base, inProject: false };
  const t = identity.template;
  const shared = {
    ...(project?.title ? { title: project.title } : {}),
    ...(project?.topModule ? { topModule: project.topModule } : {}),
    ...(project?.tiles ? { tiles: project.tiles } : {}),
    ...(identity.pdk ? { pdk: identity.pdk } : {}),
    ...(identity.kind ? { kind: identity.kind } : {}),
  };
  const tag = projectTag(identity.pdk, identity.kind, project?.tiles);
  if (!t) {
    return {
      ...base,
      ...shared,
      ...(tag ? { tag } : {}),
      inProject: true,
      note: identity.notes[0] ?? "TapeLoop cannot tell which template this project came from.",
    };
  }
  const views = status.stages.filter((s) => s.mode !== "submit");
  const stages: FlowStage[] = views.map((v) => {
    const reg = t.stages.find((s) => s.id === v.id);
    return {
      id: v.id,
      short: reg?.short ?? v.id.slice(0, 6),
      label: v.label,
      status: v.status,
      role: v.role,
      advisory: v.advisory,
      disagreement: Boolean(v.disagreement),
      ...(v.action ? { action: v.action } : {}),
      view: v,
    };
  });
  const byId = (id: string) => views.find((v) => v.id === id);
  const readiness = status.readiness;
  const next = stages.find((s) => !s.advisory && s.status !== "passed");
  const pinsUnnamed = views.find((v) => v.pinsUnnamed)?.pinsUnnamed;
  const harden = summaryOf<HardenSummary>(root, byId("harden"));
  const viewer = byId("viewer");
  const jobId = viewer?.sources.ci?.record.evidence.jobId;
  const finding =
    viewer?.status === "failed" && jobId !== undefined
      ? readViewerFindings(root).find((f) => f.jobId === jobId)
      : undefined;
  const rtl = summaryOf<TestSummary>(root, byId("rtl-test"));
  const gl = summaryOf<TestSummary>(root, byId("gl-test"));
  const drc = summaryOf<DrcSummary>(root, byId("drc"));
  const lvs = summaryOf<LvsSummary>(root, byId("lvs"));
  const sim = summaryOf<SimSummary>(root, byId("simulation"));
  const pls = summaryOf<SimSummary>(root, byId("post-layout-sim"));
  return {
    ...base,
    ...shared,
    ...(tag ? { tag } : {}),
    inProject: true,
    templateId: t.id,
    stages,
    ready: readiness?.ready ?? false,
    blockers: (readiness?.blockers ?? []).map((b) => ({ stage: b.stage, message: b.message })),
    ...(readiness ? { submitUrl: readiness.url } : {}),
    passed: stages.filter((s) => s.status === "passed").length,
    total: stages.length,
    ...(next ? { next } : {}),
    ...(pinsUnnamed ? { pinsUnnamed } : {}),
    ...(harden ? { harden } : {}),
    ...(drc ? { drc } : {}),
    ...(lvs ? { lvs } : {}),
    tests: { ...(rtl ? { rtl } : {}), ...(gl ? { gl } : {}) },
    sims: { ...(sim ? { simulation: sim } : {}), ...(pls ? { postLayout: pls } : {}) },
    ci: ciSummary(views, running?.tool === "tt_ci_watch"),
    ...(finding ? { viewerFinding: finding } : {}),
    runs: listRunDirs(root, 6),
    shuttle: shuttleView(t, identity.manifest?.shuttleChoice),
    ...artView(status),
    ...researchView(root, identity.manifest !== undefined),
  };
}

function researchView(root: string, inProject: boolean): Pick<FlowView, "research"> {
  if (!inProject) return {};
  const r = researchState(root);
  return { research: { status: r.status, line: r.line } };
}

function artView(status: ProjectStatus): Pick<FlowView, "art"> {
  const a = artStateOf(status);
  if (!a?.has) return {};
  return { art: { line: a.line, done: a.hardenedSince === true || a.exported === true } };
}

/** Where a run's main log is: the step log the record names, else the run directory. */
export function runLog(run: RunListing): string {
  const failed = run.record?.steps.find((s) => s.exitCode !== 0);
  const last = run.record?.steps.at(-1);
  return (failed ?? last)?.log ?? join(run.rel);
}

/** Keeps the latest view and announces changes. */
export class FlowStore {
  private current: FlowView | undefined;
  private status: ProjectStatus | undefined;
  private runningTool: RunningTool | undefined;
  private readonly offProject: () => void;
  private readonly offLive: () => void;
  private readonly events: EventBus;
  private readonly read: (cwd: string) => ProjectStatus;

  constructor(events: EventBus, read: (cwd: string) => ProjectStatus) {
    this.events = events;
    this.read = read;
    this.offProject = events.on(PROJECT_CHANGED, (data) => {
      const event = data as ProjectChangedEvent;
      if (this.status && event.root !== this.status.identity.root) return;
      this.status = event.status;
      this.publish();
    });
    // Fresh live information changes the shuttle line and readiness: read the project again.
    this.offLive = events.on(LIVE_CHANGED, () => {
      if (!this.status) return;
      this.status = this.read(this.status.identity.root);
      this.publish();
    });
  }

  get view(): FlowView | undefined {
    return this.current;
  }

  /** Reads the project at cwd and announces it. */
  load(cwd: string): FlowView {
    this.status = this.read(cwd);
    return this.publish();
  }

  /** A chip tool started, streamed progress, or ended (undefined). */
  setRunning(tool: RunningTool | undefined): void {
    const same =
      tool?.tool === this.runningTool?.tool &&
      tool?.progress === this.runningTool?.progress &&
      tool?.stage === this.runningTool?.stage;
    this.runningTool = tool;
    if (!same) this.publish();
  }

  /** Announces the current view again, for changes outside the project (work has started). */
  republish(): void {
    if (this.status) this.publish();
  }

  get running(): RunningTool | undefined {
    return this.runningTool;
  }

  private publish(): FlowView {
    if (!this.status) throw new Error("FlowStore.publish before load");
    this.current = flowView(this.status, this.runningTool);
    this.events.emit(FLOW_CHANGED, this.current);
    return this.current;
  }

  dispose(): void {
    this.offProject();
    this.offLive();
  }
}
