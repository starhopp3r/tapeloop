// The research run this process belongs to (ADR 0014). The lead's run is set by tt_research's plan
// and read by the agents extension, which hands its id, a step budget and the key's source to
// researcher sub-agents. A lone search outside a plan spends against one implicit run per session,
// so every Firecrawl request still has a credit cap.
import {
  type Depth,
  PASS_FILE_ENV,
  PASS_NAME_ENV,
  PASS_STEPS_ENV,
  ROUND_ENV,
  RUN_ENV,
  type StopReason,
} from "@tapeloop/shared";

export interface ActiveRun {
  id: string;
  cap: number;
  question: string;
  questions: string[];
  startedAt: string;
  /** Angles no sub-question covers, with the reason the lead gave (shown in the plan dialog). */
  anglesLeftOut?: { angle: string; reason: string }[];
  /** Quick, Standard or Deep (ADR 0014, Amendments, 2026-11-30); Standard before depths. */
  depth: Depth;
  /** The round now gathering: 1, then 2 and 3 in a deep run. */
  round: number;
  /** Each round's tracks, as opened. */
  rounds: { round: number; tracks: string[]; steps: number }[];
  /** Why a deep run stopped gathering, once it has. */
  stop?: StopReason;
  /** Each round's review: the gaps that mattered and the reviewer's summary. */
  reviews?: { round: number; gaps: number; summary: string }[];
}

/** The run's one follow-up pass, opened by tt_research followup after the tracks return. */
export interface FollowupPass {
  /** The file counting the pass's steps across the lead and its researcher ("" when skipped). */
  file: string;
  steps: number;
  items: { item: string; decision: string }[];
  skipped: boolean;
}

export interface ResearchProcessState {
  active?: ActiveRun;
  followup?: FollowupPass;
  /** The check pass: every figure the spec will depend on, re-read by a fresh researcher. */
  check?: FollowupPass;
  sessionRun?: string;
  /** The third-party notice has been given this session. */
  noticeGiven: boolean;
  /** The parser image was offered and declined this session: not offered again until restart. */
  imageDeclined: boolean;
}

/**
 * One state per process, shared by every extension: Pi loads each extension on its own, so a
 * module-level object here would be one copy for the research extension and another for the agents
 * extension, which hands the run to researchers (found in live run A, 2026-11-29). Kept on
 * globalThis, as the guard's launch environment is (guard/env.ts).
 */
const STATE_KEY = Symbol.for("tapeloop.research-state");
export const researchState: ResearchProcessState = (() => {
  const g = globalThis as unknown as Record<symbol, ResearchProcessState | undefined>;
  g[STATE_KEY] ??= { noticeGiven: false, imageDeclined: false };
  return g[STATE_KEY];
})();

function stamp(d: Date): string {
  return d.toISOString().replace(/[-:]/g, "").replace(/\..*$/, "").replace("T", "-");
}

export function newRunId(prefix: "research" | "session", now: Date = new Date()): string {
  return `${prefix}-${stamp(now)}-${Math.random().toString(36).slice(2, 6)}`;
}

/** The run this process spends against: a sub-agent's from its environment, else the lead's. */
export function currentRun(env: Record<string, string | undefined> = process.env): string {
  const fromEnv = env[RUN_ENV];
  if (fromEnv && /^[a-z0-9-]{8,80}$/.test(fromEnv)) return fromEnv;
  if (researchState.active) return researchState.active.id;
  researchState.sessionRun ??= newRunId("session");
  return researchState.sessionRun;
}

/** What a researcher sub-agent's environment needs to share the lead's run (agents/index.ts). */
export function researcherEnv(steps: number): Record<string, string> {
  return {
    [RUN_ENV]: currentRun({}),
    TAPELOOP_RESEARCH_STEPS: String(steps),
    [ROUND_ENV]: String(researchState.active?.round ?? 1),
  };
}

/** A pass's shared step count (follow-up or check), for the lead's tools and its researcher. */
export function passEnv(kind: "followup" | "check"): Record<string, string> | undefined {
  const f = kind === "check" ? researchState.check : researchState.followup;
  if (!f || f.skipped || !f.file) return undefined;
  return { [PASS_FILE_ENV]: f.file, [PASS_STEPS_ENV]: String(f.steps), [PASS_NAME_ENV]: kind };
}

/** The follow-up pass's shared step count, for the lead's tools and its researcher; else none. */
export function followupEnv(): Record<string, string> | undefined {
  return passEnv("followup");
}

/** The pass the lead's own searches and reads count against now: the check, else the follow-up. */
export function leadPassEnv(): Record<string, string> | undefined {
  return passEnv("check") ?? passEnv("followup");
}

export const SAY_ONCE =
  "Search terms and addresses go to Firecrawl, a third-party service; documents are downloaded and parsed on this machine, and nothing leaves it while they are parsed.";
