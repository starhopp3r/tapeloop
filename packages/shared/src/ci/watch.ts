/**
 * Waiting for a commit's runs to finish: poll GitHub, report progress when it changes, stop on
 * cancel. Polling every 20 s costs two or three API calls per round, far inside gh's hourly limit;
 * a rate-limit answer makes the wait back off instead of failing.
 */
import type { CiContext } from "./check.js";
import { CiError } from "./gh.js";
import { type RecoveryRecord, readRecoveries } from "./recoveries.js";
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

export type WatchEnd = "done" | "cancelled" | "timeout" | "no-runs" | "recovery-not-seen";

/**
 * The newest recovery the user agreed to for this commit whose run has not appeared yet. A fresh
 * run is a new run of the workflow and a re-run is a new attempt of the same run; until GitHub
 * lists it, the newest run is still the one the recovery answered, and reading it as the result
 * would report the old failure again (found in the 2026-11-25 end-to-end test).
 */
export function awaitedRecovery(
  ctx: Pick<CiContext, "root" | "gh">,
  sha: string,
  snapshot: CiSnapshot,
): RecoveryRecord | undefined {
  const mine = readRecoveries(ctx.root).filter((r) => r.repo === ctx.gh.repo && r.commit === sha);
  const last = mine.sort((a, b) => a.at.localeCompare(b.at)).at(-1);
  if (!last) return undefined;
  const answered = snapshot.runs.find((r) => r.id === last.fromRun);
  // A newer run of that workflow replaced it: the recovery's run is there.
  if (!answered) return undefined;
  // A re-run creates a new attempt on the same run id.
  if (
    last.action === "rerun-failed" &&
    last.fromAttempt !== undefined &&
    typeof answered.run_attempt === "number"
  ) {
    return answered.run_attempt > last.fromAttempt ? undefined : last;
  }
  const started = Date.parse(answered.run_started_at ?? answered.created_at);
  const at = Date.parse(last.at);
  if (Number.isNaN(started) || Number.isNaN(at)) return undefined;
  // Never treat a run that started before the recovery as the recovery's own run.
  return started > at ? undefined : last;
}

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
): Promise<{ end: WatchEnd; snapshot?: CiSnapshot; awaited?: RecoveryRecord }> {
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
      if (now() - start >= (options.timeoutMs ?? 90 * 60_000)) {
        return { end: "timeout", ...(snapshot ? { snapshot } : {}) };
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
    const awaited = awaitedRecovery(ctx, sha, snapshot);
    if (snapshot.runs.length > 0 && snapshot.done && !awaited) return { end: "done", snapshot };
    const waited = now() - start;
    if (awaited && waited >= (options.appearMs ?? 180_000)) {
      return { end: "recovery-not-seen", snapshot, awaited };
    }
    if (snapshot.runs.length === 0 && waited >= (options.appearMs ?? 180_000)) {
      return { end: "no-runs", snapshot };
    }
    if (waited >= (options.timeoutMs ?? 90 * 60_000)) return { end: "timeout", snapshot };
    await sleep(backoff, options.signal);
  }
}
