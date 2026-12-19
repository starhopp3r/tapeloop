/**
 * Shared limits for Firecrawl across every TapeLoop process (ADR 0014). The lead and each researcher
 * sub-agent are separate processes, so the limits live in files under
 * ~/.tapeloop/toolchain/research/runs/, each changed under its own lock:
 *
 * - **The limiter** (`firecrawl.json`): Firecrawl's free plan allows 2 concurrent browsers and 10
 *   requests a minute on /search and /scrape (docs.firecrawl.dev/billing, "Free plan"). At most
 *   `concurrency` requests run at once and at most `perMinute` start in any 60 seconds; the rest
 *   wait their turn. A 429's Retry-After pauses every process until then. A 402 ("credits are used
 *   up") is remembered until Firecrawl's billing period ends, or for a day when it does not say.
 * - **The run ledger** (`<run>.json`): a research run's credit cap. Each request reserves what it may
 *   cost before it starts and settles to what Firecrawl reports after; a reservation that would pass
 *   the cap is refused, so parallel researchers can never spend past it together.
 */
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { dirname, join } from "node:path";

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** Runs `fn` holding `<path>.lock`, created exclusively; a dead holder's or stale lock is taken over. */
export function withFileLock<T>(
  path: string,
  fn: () => T,
  timeoutMs = 10_000,
  staleMs = 30_000,
): T {
  const lock = `${path}.lock`;
  mkdirSync(dirname(lock), { recursive: true });
  const deadline = Date.now() + timeoutMs;
  const token = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const release = () => {
    try {
      const held = JSON.parse(readFileSync(lock, "utf8")) as { token?: unknown };
      if (held.token === token) rmSync(lock, { force: true });
    } catch {
      // Already removed or replaced by another process.
    }
  };
  for (;;) {
    let fd: number | undefined;
    try {
      fd = openSync(lock, "wx");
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
    let stale = false;
    try {
      const held = JSON.parse(readFileSync(lock, "utf8")) as { pid?: number; at?: number };
      stale =
        Date.now() - (held.at ?? statSync(lock).mtimeMs) > staleMs ||
        (typeof held.pid === "number" && !alive(held.pid));
    } catch {
      try {
        stale = Date.now() - statSync(lock).mtimeMs > staleMs;
      } catch {
        stale = true;
      }
    }
    if (stale) {
      const dead = `${lock}.stale.${process.pid}.${Date.now()}`;
      try {
        renameSync(lock, dead);
        rmSync(dead, { force: true });
      } catch {
        // Another contender already moved or removed the stale lock.
      }
      continue;
    }
    if (Date.now() >= deadline) throw new Error(`${lock} is held by another TapeLoop process`);
    sleepSync(20);
  }
}

function readState<T extends object>(path: string, empty: T): T {
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return { ...empty };
    }
    return { ...empty, ...(parsed as T) };
  } catch {
    return { ...empty };
  }
}

function writeState(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`);
  renameSync(tmp, path);
}

// ---------------------------------------------------------------- the limiter

export interface LimiterState {
  inflight: { pid: number; token: string; at: number }[];
  /** Start times of requests in the last minute (ms). */
  starts: number[];
  /** Every process waits until this time (ms), after a 429. */
  pauseUntil: number;
  /** Set after a 402: Firecrawl's credits for this period are used up. */
  exhausted?: { at: string; until: string };
}

const EMPTY_LIMITER: LimiterState = { inflight: [], starts: [], pauseUntil: 0 };

export interface LimiterOptions {
  /** The state file: ~/.tapeloop/toolchain/research/runs/firecrawl.json. */
  path: string;
  concurrency?: number;
  perMinute?: number;
  now?: () => number;
  /** Waits, so tests need not. */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

export const FREE_PLAN = { concurrency: 2, perMinute: 10 } as const;

function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error("cancelled"));
    const t = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(new Error("cancelled"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export interface Slot {
  release(): void;
  /** How long this request waited for its turn, in ms. */
  waited: number;
}

/** Waits for a turn under the limits, then holds it until `release`. Rejects when cancelled. */
export async function acquireSlot(o: LimiterOptions, signal?: AbortSignal): Promise<Slot> {
  const now = o.now ?? Date.now;
  const sleep = o.sleep ?? abortableSleep;
  const concurrency = o.concurrency ?? FREE_PLAN.concurrency;
  const perMinute = o.perMinute ?? FREE_PLAN.perMinute;
  const token = `${process.pid}-${Math.random().toString(36).slice(2)}`;
  const started = now();
  for (;;) {
    if (signal?.aborted) throw new Error("cancelled");
    let wait = 0;
    const got = withFileLock(o.path, () => {
      const s = readState(o.path, EMPTY_LIMITER);
      const t = now();
      const rawInflight = Array.isArray(s.inflight) ? s.inflight : [];
      const rawStarts = Array.isArray(s.starts) ? s.starts : [];
      s.inflight = rawInflight.filter((i) => alive(i.pid) && t - i.at < 10 * 60_000);
      s.starts = rawStarts.filter((x) => typeof x === "number" && t - x < 60_000);
      if (typeof s.pauseUntil !== "number" || !Number.isFinite(s.pauseUntil)) s.pauseUntil = 0;
      if (s.pauseUntil > t) wait = s.pauseUntil - t;
      else if (s.inflight.length >= concurrency) wait = 500;
      else if (s.starts.length >= perMinute) wait = 60_000 - (t - (s.starts[0] as number)) + 50;
      if (wait > 0) {
        writeState(o.path, s);
        return false;
      }
      s.inflight.push({ pid: process.pid, token, at: t });
      s.starts.push(t);
      writeState(o.path, s);
      return true;
    });
    if (got) {
      return {
        waited: now() - started,
        release: () =>
          withFileLock(o.path, () => {
            const s = readState(o.path, EMPTY_LIMITER);
            s.inflight = s.inflight.filter((i) => i.token !== token);
            writeState(o.path, s);
          }),
      };
    }
    await sleep(Math.min(wait, 60_000), signal);
  }
}

/** After a 429: every process waits `seconds` before its next request. */
export function pauseAll(path: string, seconds: number, now: () => number = Date.now): void {
  const clamped = Math.min(300, Math.max(1, Number.isFinite(seconds) ? seconds : 10));
  withFileLock(path, () => {
    const s = readState(path, EMPTY_LIMITER);
    s.pauseUntil = Math.max(s.pauseUntil, now() + clamped * 1000);
    writeState(path, s);
  });
}

/** After a 402: credits are used up until `until` (Firecrawl's period end), or for a day. */
export function markExhausted(path: string, until?: string, now: () => number = Date.now): void {
  withFileLock(path, () => {
    const s = readState(path, EMPTY_LIMITER);
    const end =
      until && !Number.isNaN(Date.parse(until))
        ? new Date(until).toISOString()
        : new Date(now() + 86_400_000).toISOString();
    s.exhausted = { at: new Date(now()).toISOString(), until: end };
    writeState(path, s);
  });
}

/** Whether Firecrawl's credits are known to be used up now; the end of the period when they are. */
export function exhaustedUntil(path: string, now: () => number = Date.now): string | undefined {
  const s = readState(path, EMPTY_LIMITER);
  return s.exhausted && Date.parse(s.exhausted.until) > now() ? s.exhausted.until : undefined;
}

/** Forgets a 402, after a successful request shows credits are back. */
export function clearExhausted(path: string): void {
  if (!existsSync(path)) return;
  withFileLock(path, () => {
    const s = readState(path, EMPTY_LIMITER);
    if (!s.exhausted) return;
    delete s.exhausted;
    writeState(path, s);
  });
}

// ---------------------------------------------------------------- the run ledger

export interface LedgerReservation {
  pid: number;
  token: string;
  credits: number;
  at: number;
}

export interface RunLedger {
  run: string;
  cap: number;
  /** Credits Firecrawl reported for finished requests. */
  used: number;
  /** Credits held by requests in flight. */
  reserved: number;
  /** Tracked in-flight reservations so crashed processes' credits are reclaimed. */
  reservations?: LedgerReservation[];
  requests: number;
  /** Set by /stop-research: tools then refuse further requests in this run. */
  stopped?: boolean;
  /** Set when a request was refused at the cap. */
  capReached?: boolean;
  startedAt: string;
}

function parseLedger(path: string): RunLedger | undefined {
  try {
    const raw: unknown = JSON.parse(readFileSync(path, "utf8"));
    if (
      typeof raw !== "object" ||
      raw === null ||
      Array.isArray(raw) ||
      typeof (raw as RunLedger).cap !== "number"
    ) {
      return undefined;
    }
    return raw as RunLedger;
  } catch {
    return undefined;
  }
}

function pruneReservations(l: RunLedger, nowMs = Date.now()): void {
  if (!Array.isArray(l.reservations)) return;
  const live = l.reservations.filter((r) => alive(r.pid) && nowMs - r.at < 10 * 60_000);
  l.reservations = live;
  l.reserved = live.reduce((sum, r) => sum + r.credits, 0);
}

export function ledgerPath(runsDir: string, run: string): string {
  return join(runsDir, `${run}.json`);
}

export function createLedger(
  runsDir: string,
  run: string,
  cap: number,
  now = new Date(),
): RunLedger {
  const ledger: RunLedger = {
    run,
    cap,
    used: 0,
    reserved: 0,
    requests: 0,
    startedAt: now.toISOString(),
  };
  writeState(ledgerPath(runsDir, run), ledger);
  return ledger;
}

export function readLedger(runsDir: string, run: string): RunLedger | undefined {
  const path = ledgerPath(runsDir, run);
  if (!existsSync(path)) return undefined;
  return parseLedger(path);
}

export type Reservation =
  | { ok: true; settle: (actual: number) => void; cancel: () => void }
  | { ok: false; why: "cap" | "stopped" | "no-run"; ledger?: RunLedger };

/**
 * Reserves `credits` against the run's cap. A request that would pass the cap is refused; the cap is
 * never exceeded by what was reserved, and what Firecrawl reports replaces the reservation.
 */
export function reserveCredits(runsDir: string, run: string, credits: number): Reservation {
  const path = ledgerPath(runsDir, run);
  if (!existsSync(path)) return { ok: false, why: "no-run" };
  return withFileLock(path, () => {
    const l = parseLedger(path);
    if (!l) return { ok: false as const, why: "no-run" as const };
    pruneReservations(l);
    if (l.stopped) return { ok: false as const, why: "stopped" as const, ledger: l };
    if (l.used + l.reserved + credits > l.cap) {
      l.capReached = true;
      writeState(path, l);
      return { ok: false as const, why: "cap" as const, ledger: l };
    }
    const token = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    l.reservations = [
      ...(Array.isArray(l.reservations) ? l.reservations : []),
      { pid: process.pid, token, credits, at: Date.now() },
    ];
    l.reserved += credits;
    writeState(path, l);
    let done = false;
    const finish = (actual: number | undefined) => {
      if (done) return;
      withFileLock(path, () => {
        if (done) return;
        const m = parseLedger(path);
        if (!m) {
          done = true;
          return;
        }
        if (Array.isArray(m.reservations)) {
          const had = m.reservations.some((r) => r.token === token);
          m.reservations = m.reservations.filter((r) => r.token !== token);
          pruneReservations(m);
          if (!had) m.reserved = Math.max(0, m.reserved - credits);
        } else {
          m.reserved = Math.max(0, m.reserved - credits);
        }
        if (actual !== undefined) {
          m.used += actual;
          m.requests += 1;
        }
        writeState(path, m);
        done = true;
      });
    };
    return {
      ok: true as const,
      settle: (actual: number) => finish(actual),
      cancel: () => finish(undefined),
    };
  });
}

/** /stop-research: no further Firecrawl requests in this run. */
export function stopRun(runsDir: string, run: string): void {
  const path = ledgerPath(runsDir, run);
  if (!existsSync(path)) return;
  withFileLock(path, () => {
    const l = parseLedger(path);
    if (!l) return;
    l.stopped = true;
    writeState(path, l);
  });
}
