// The research run this process belongs to (ADR 0014). The lead's run is set by tt_research's plan
// and read by the agents extension, which hands its id, a step budget and the key's source to
// researcher sub-agents. A lone search outside a plan spends against one implicit run per session,
// so every Firecrawl request still has a credit cap.
import { RUN_ENV } from "@tapeloop/shared";

export interface ActiveRun {
  id: string;
  cap: number;
  question: string;
  questions: string[];
  startedAt: string;
}

export interface ResearchProcessState {
  active?: ActiveRun;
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
  };
}

export const SAY_ONCE =
  "Search terms and addresses go to Firecrawl, a third-party service; documents are downloaded and parsed on this machine, and nothing leaves it while they are parsed.";
