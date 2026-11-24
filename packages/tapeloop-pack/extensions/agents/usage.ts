// Sub-agent usage for the session (ADR 0009): what the footer shows beside the session's own tokens.
// Finished runs are summed from the session's `subagent` tool results, which keep each task's usage
// in their details, so the total survives a resume; runs in progress are announced on pi.events.
import type { Usage } from "./run.ts";

/** Channel on pi.events: the usage of the sub-agents running now. Payload: SubagentTotals. */
export const SUBAGENTS_RUNNING = "tapeloop:subagents-running";

export interface SubagentTotals {
  /** Input tokens not read from the cache, as the session's own figure counts them. */
  input: number;
  output: number;
  cacheRead: number;
  cost: number;
  /** Sub-agents counted. */
  count: number;
}

export function emptyTotals(): SubagentTotals {
  return { input: 0, output: 0, cacheRead: 0, cost: 0, count: 0 };
}

export function addUsage(t: SubagentTotals, u: Partial<Usage>): SubagentTotals {
  return {
    input: t.input + (u.input ?? 0),
    output: t.output + (u.output ?? 0),
    cacheRead: t.cacheRead + (u.cacheRead ?? 0),
    cost: t.cost + (u.cost ?? 0),
    count: t.count + 1,
  };
}

/** The usage of every finished sub-agent in the session's entries (sessionManager.getBranch()). */
export function subagentTotals(entries: readonly unknown[]): SubagentTotals {
  let t = emptyTotals();
  for (const e of entries) {
    const m = (e as { type?: string; message?: Record<string, unknown> }).message;
    if ((e as { type?: string }).type !== "message" || m?.role !== "toolResult") continue;
    if (m.toolName !== "subagent") continue;
    const tasks = (m.details as { tasks?: { usage?: Partial<Usage> }[] } | undefined)?.tasks ?? [];
    for (const task of tasks) if (task.usage) t = addUsage(t, task.usage);
  }
  return t;
}

export function sumTotals(a: SubagentTotals, b: SubagentTotals): SubagentTotals {
  return {
    input: a.input + b.input,
    output: a.output + b.output,
    cacheRead: a.cacheRead + b.cacheRead,
    cost: a.cost + b.cost,
    count: a.count + b.count,
  };
}
