/**
 * Waiting for a commit's runs to finish: poll GitHub, report progress when it changes, stop on
 * cancel. Polling every 20 s costs two or three API calls per round, far inside gh's hourly limit;
 * a rate-limit answer makes the wait back off instead of failing.
 */
import type { CiContext } from "./check.js";
import { CiError } from "./gh.js";
import { type CiSnapshot, fetchSnapshot } from "./runs.js";

export interface WatchOptions {
  signal?: AbortSignal;
  /** Between polls. Default 20 s. */
  intervalMs?: number;
  /** Give up waiting for the runs to finish after this long. Default 90 min. */
  timeoutMs?: number;
  /** Give up waiting for the first run to appear after this long. Default 3 min. */
  appearMs?: number;
  /** Called with a status line whenever it changes. */
  onProgress?: (line: string, snapshot?: CiSnapshot) => void;
  /** Replaced in tests. */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  now?: () => number;
  /** The status line for a snapshot. */
  describe: (snapshot: CiSnapshot) => string;
}

export type WatchEnd = "done" | "cancelled" | "timeout" | "no-runs";

export function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    }
    signal?.addEventListener("abort", done, { once: true });
  });
}

/** Polls until every run on the commit has completed, or it is cancelled or times out. */
export async function watchCommit(
  ctx: CiContext,
  sha: string,
  options: WatchOptions,
): Promise<{ end: WatchEnd; snapshot?: CiSnapshot }> {
  const sleep = options.sleep ?? abortableSleep;
  const now = options.now ?? Date.now;
  const interval = options.intervalMs ?? 20_000;
  const start = now();
  let last = "";
  let snapshot: CiSnapshot | undefined;
  let backoff = interval;
  for (;;) {
    if (options.signal?.aborted) return { end: "cancelled", ...(snapshot ? { snapshot } : {}) };
    try {
      snapshot = await fetchSnapshot(ctx.gh, ctx.template, sha);
      backoff = interval;
    } catch (err) {
      if (!(err instanceof CiError) || (err.kind !== "rate-limited" && err.kind !== "network")) {
        throw err;
      }
      backoff = Math.min(backoff * 2, 300_000);
      options.onProgress?.(`${err.message} Waiting ${Math.round(backoff / 1000)} s.`, snapshot);
      await sleep(backoff, options.signal);
      continue;
    }
    const line = options.describe(snapshot);
    if (line !== last) {
      options.onProgress?.(line, snapshot);
      last = line;
    }
    if (snapshot.runs.length > 0 && snapshot.done) return { end: "done", snapshot };
    const waited = now() - start;
    if (snapshot.runs.length === 0 && waited >= (options.appearMs ?? 180_000)) {
      return { end: "no-runs", snapshot };
    }
    if (waited >= (options.timeoutMs ?? 90 * 60_000)) return { end: "timeout", snapshot };
    await sleep(backoff, options.signal);
  }
}
