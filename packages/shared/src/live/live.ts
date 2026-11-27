/**
 * Live information (ADR 0011): what TapeLoop only displays is read from upstream when it starts,
 * never pinned. For each template: its shuttle (open, closed or not yet open, the closing date and
 * the days left), whether Tiny Tapeout has a newer shuttle in the same series, and whether the
 * template repository has moved past the commit this TapeLoop was tested with; and whether a newer
 * TapeLoop is published.
 *
 * What TapeLoop's behaviour or tests depend on stays pinned in data/versions.json and is never
 * changed here: projects are still created from the pinned commit.
 *
 * Each source's last good answer is cached with the time it was read (`LiveSources`, in
 * ~/.tapeloop/live-info.json). Values are derived from the sources when shown, so "closes in 3
 * days" is right on any day. A value falls back from a fresh read to the cache to the value
 * recorded in data/versions.json, and says how old it is when it is not fresh.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { ShuttleStatus } from "../shuttle.js";
import type { Template } from "../templates.js";
import {
  type ApiShuttle,
  type ChipsShuttle,
  compareRelease,
  type LiveFetch,
  type NpmPackage,
  readChips,
  readNpmPackage,
  readRepoHead,
  readShuttleApi,
} from "./sources.js";

/** How long a source's answer counts as fresh: no request is made for it before then. */
export const LIVE_TTL_MS = 6 * 60 * 60 * 1000;
/** The cache's name in ~/.tapeloop: one Pi does not read (PI_PROJECT_CONFIG_NAMES). */
export const LIVE_CACHE_NAME = "live-info.json";

/** A source's last good answer and when it was read (an ISO instant). */
export interface Read<T> {
  at: string;
  data: T;
}

/** Every source's last good answer. This is what the cache holds. */
export interface LiveSources {
  shuttles?: Read<ApiShuttle[]>;
  chips?: Read<ChipsShuttle[]>;
  /** By GitHub repository ("TinyTapeout/ttsky-verilog-template"): HEAD's commit. */
  heads: Record<string, Read<string>>;
  /** By npm package name. */
  npm: Record<string, Read<NpmPackage>>;
}

export const emptySources = (): LiveSources => ({ heads: {}, npm: {} });

export type LiveSource = "live" | "recorded";

export interface LiveShuttle {
  id: string;
  state: "open" | "closed" | "future" | "unlisted";
  /** open or closed: when it closes or closed, an ISO instant, or YYYY-MM-DD without a time. */
  closesAt?: string;
  /** future: Tiny Tapeout's estimate as written ("March 2027"). */
  deadline?: string;
  /** Tiles not used or reserved, from the API. */
  tilesLeft?: number;
  /** The chips page marks the run reserved. */
  reserved?: boolean;
}

export interface Dated<T> {
  value: T;
  /** When it was read: an ISO instant, or the recorded YYYY-MM-DD. */
  asOf: string;
  /** "live": read from upstream (now or from the cache); "recorded": data/versions.json. */
  source: LiveSource;
  /** Read within LIVE_TTL_MS. */
  fresh: boolean;
}

export interface TemplateLive {
  shuttle: Dated<LiveShuttle>;
  /**
   * Later shuttles in the same series, so on the same PDK ("ttsky26e" after "ttsky26d"): those open
   * with tiles left, or, when the template's own shuttle is closed or full and none is, the next one
   * Tiny Tapeout lists as coming.
   */
  newer: LiveShuttle[];
  /** The template's HEAD when known; `moved` when it is not the pinned commit. */
  head?: Dated<{ sha: string; moved: boolean }>;
}

export interface TapeloopLive {
  current: string;
  /** A published release newer than the running one. */
  newer?: string;
  asOf: string;
}

export interface LiveInfo {
  templates: Record<string, TemplateLive>;
  tapeloop?: TapeloopLive;
}

const isFresh = (at: string, now: Date) => now.getTime() - Date.parse(at) < LIVE_TTL_MS;

/** A closing time: an instant, or the end of a recorded day (UTC). */
export function closingMs(closesAt: string): number {
  return /T/.test(closesAt) ? Date.parse(closesAt) : Date.parse(`${closesAt}T23:59:59Z`);
}

function fromRecorded(id: string, s: ShuttleStatus): LiveShuttle {
  return {
    id,
    state: s.state,
    ...(s.closes ? { closesAt: s.closes } : {}),
    ...(s.deadline ? { deadline: s.deadline } : {}),
    ...(s.reserved ? { reserved: true } : {}),
  };
}

/** One shuttle from the sources: the API first (exact deadline, tiles), then the chips page. */
function shuttleFrom(
  id: string,
  api: Map<string, ApiShuttle> | undefined,
  chips: Map<string, ChipsShuttle> | undefined,
  now: Date,
): LiveShuttle | undefined {
  const a = api?.get(id);
  const c = chips?.get(id);
  if (a) {
    return {
      id,
      state: now.getTime() < Date.parse(a.closesAt) ? "open" : "closed",
      closesAt: a.closesAt,
      ...(a.tilesLeft === undefined ? {} : { tilesLeft: a.tilesLeft }),
      ...(c?.reserved ? { reserved: true } : {}),
    };
  }
  if (c) {
    const s: LiveShuttle = { id, state: c.state, ...(c.reserved ? { reserved: true } : {}) };
    if (c.closes) s.closesAt = c.closes;
    if (c.deadline) s.deadline = c.deadline;
    if (s.state === "open" && s.closesAt && now.getTime() >= closingMs(s.closesAt))
      s.state = "closed";
    return s;
  }
  return undefined;
}

/** The series a shuttle belongs to: "ttsky" for "ttsky26d". */
export function shuttleSeries(id: string): string | undefined {
  return /^([a-z]+?)\d/.exec(id)?.[1];
}

/**
 * Derives what is shown from the sources, at `now`. Without a source for a value, the template's
 * recorded `shuttleStatus` stands in, dated by its `checked` day.
 */
export function deriveLive(
  templates: readonly Template[],
  sources: LiveSources,
  now: Date,
  tapeloop?: { name: string; version: string },
): LiveInfo {
  const api = sources.shuttles ? new Map(sources.shuttles.data.map((s) => [s.id, s])) : undefined;
  const chips = sources.chips ? new Map(sources.chips.data.map((s) => [s.id, s])) : undefined;
  // A value from a source is as old as the oldest source it rests on.
  const asOf = [sources.shuttles?.at, sources.chips?.at].filter((x): x is string => !!x).sort()[0];
  const out: LiveInfo = { templates: {} };
  for (const t of templates) {
    const id = t.pin.shuttle;
    const found = shuttleFrom(id, api, chips, now);
    let shuttle: Dated<LiveShuttle>;
    if (found && asOf) {
      shuttle = { value: found, asOf, source: "live", fresh: isFresh(asOf, now) };
    } else if (api && chips && asOf) {
      shuttle = {
        value: { id, state: "unlisted" },
        asOf,
        source: "live",
        fresh: isFresh(asOf, now),
      };
    } else {
      const rec = fromRecorded(id, t.pin.shuttleStatus);
      if (rec.state === "open" && rec.closesAt && now.getTime() >= closingMs(rec.closesAt))
        rec.state = "closed";
      shuttle = { value: rec, asOf: t.pin.shuttleStatus.checked, source: "recorded", fresh: false };
    }
    const series = shuttleSeries(id);
    const ids = new Set([...(api?.keys() ?? []), ...(chips?.keys() ?? [])]);
    const later = [...ids]
      .filter((x) => series && shuttleSeries(x) === series && x.length === id.length && x > id)
      .sort()
      .map((x) => shuttleFrom(x, api, chips, now))
      .filter((s): s is LiveShuttle => !!s);
    // Open with tiles left; else, when the template's own shuttle is closed or full, the next one
    // coming. Facts only: nothing says a project from this template may go there (ADR 0011).
    const open = later.filter((s) => s.state === "open" && (s.tilesLeft ?? 0) > 0);
    const own = shuttle.value;
    const blocked = own.state === "closed" || (own.state === "open" && own.tilesLeft === 0);
    const next = later.find((s) => s.state === "future");
    const newer = open.length > 0 ? open : blocked && next ? [next] : [];
    const head = sources.heads[t.githubRepo];
    out.templates[t.id] = {
      shuttle,
      newer,
      ...(head
        ? {
            head: {
              value: { sha: head.data, moved: head.data !== t.pin.commit },
              asOf: head.at,
              source: "live" as const,
              fresh: isFresh(head.at, now),
            },
          }
        : {}),
    };
  }
  const pkg = tapeloop ? sources.npm[tapeloop.name] : undefined;
  if (tapeloop && pkg) {
    const p = pkg.data;
    // Only a registry package that lists the running version is TapeLoop's own: until TapeLoop is
    // published (or if someone else held the name) this stays silent.
    const ours = p.published && p.versions.includes(tapeloop.version);
    const newer =
      ours && p.latest && compareRelease(p.latest, tapeloop.version) > 0 ? p.latest : undefined;
    out.tapeloop = { current: tapeloop.version, ...(newer ? { newer } : {}), asOf: pkg.at };
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Fetching

/** What a refresh reads: only the sources whose answer is not fresh, unless forced. */
export function staleSources(
  templates: readonly Template[],
  sources: LiveSources,
  now: Date,
  tapeloop?: { name: string },
): { shuttles: boolean; chips: boolean; heads: string[]; npm: string[] } {
  const stale = (r?: Read<unknown>) => !r || !isFresh(r.at, now);
  return {
    shuttles: stale(sources.shuttles),
    chips: stale(sources.chips),
    heads: [...new Set(templates.map((t) => t.githubRepo))].filter((r) => stale(sources.heads[r])),
    npm: tapeloop && stale(sources.npm[tapeloop.name]) ? [tapeloop.name] : [],
  };
}

export interface RefreshResult {
  sources: LiveSources;
  /** The sources that failed this time, and why; their last good answer is kept. */
  failed: { source: string; error: string }[];
}

/**
 * Reads every stale source at once, each with its own timeout, and returns the sources with the
 * new answers in place. A failure keeps the source's last good answer. Never throws.
 */
export async function refreshSources(
  templates: readonly Template[],
  sources: LiveSources,
  fetchText: LiveFetch,
  now: () => Date = () => new Date(),
  tapeloop?: { name: string },
): Promise<RefreshResult> {
  const want = staleSources(templates, sources, now(), tapeloop);
  const next: LiveSources = {
    ...sources,
    heads: { ...sources.heads },
    npm: { ...sources.npm },
  };
  const failed: RefreshResult["failed"] = [];
  const stamp = <T>(data: T): Read<T> => ({ at: now().toISOString(), data });
  const attempt = async (source: string, f: () => Promise<void>) => {
    try {
      await f();
    } catch (e) {
      failed.push({ source, error: e instanceof Error ? e.message : String(e) });
    }
  };
  await Promise.all([
    want.shuttles &&
      attempt("shuttle API", async () => {
        next.shuttles = stamp([...(await readShuttleApi(fetchText)).values()]);
      }),
    want.chips &&
      attempt("chips page", async () => {
        next.chips = stamp([...(await readChips(fetchText)).values()]);
      }),
    ...want.heads.map((repo) =>
      attempt(repo, async () => {
        next.heads[repo] = stamp(await readRepoHead(fetchText, repo));
      }),
    ),
    ...want.npm.map((name) =>
      attempt(`npm ${name}`, async () => {
        const p = await readNpmPackage(fetchText, name);
        next.npm[name] = stamp({ ...p, versions: p.versions.slice(-500) });
      }),
    ),
  ]);
  return { sources: next, failed };
}

// ---------------------------------------------------------------------------------------------
// The cache

export function liveCachePath(tapeloopHome: string): string {
  return join(tapeloopHome, LIVE_CACHE_NAME);
}

const ISO = /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/;
const SHA = /^[0-9a-f]{40}$/;

function readOf<T>(raw: unknown, check: (d: unknown) => d is T): Read<T> | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const r = raw as { at?: unknown; data?: unknown };
  return typeof r.at === "string" && ISO.test(r.at) && check(r.data)
    ? { at: r.at, data: r.data }
    : undefined;
}

const isShuttleList = (d: unknown): d is ApiShuttle[] =>
  Array.isArray(d) &&
  d.every(
    (s) =>
      typeof s?.id === "string" &&
      /^tt[a-z0-9]{1,16}$/.test(s.id) &&
      typeof s.closesAt === "string" &&
      ISO.test(s.closesAt) &&
      (s.tilesLeft === undefined || Number.isInteger(s.tilesLeft)),
  );

const isChipsList = (d: unknown): d is ChipsShuttle[] =>
  Array.isArray(d) &&
  d.every(
    (s) =>
      typeof s?.id === "string" &&
      /^tt[a-z0-9]{1,16}$/.test(s.id) &&
      ["open", "future", "closed"].includes(s.state) &&
      (s.closes === undefined || /^\d{4}-\d{2}-\d{2}$/.test(s.closes)) &&
      (s.deadline === undefined || /^[A-Za-z0-9][A-Za-z0-9 ,.-]{0,39}$/.test(s.deadline)),
  );

const isSha = (d: unknown): d is string => typeof d === "string" && SHA.test(d);

const isNpm = (d: unknown): d is NpmPackage =>
  typeof d === "object" &&
  d !== null &&
  typeof (d as NpmPackage).published === "boolean" &&
  Array.isArray((d as NpmPackage).versions) &&
  (d as NpmPackage).versions.every((v) => typeof v === "string" && /^\d+\.\d+\.\d+$/.test(v)) &&
  ((d as NpmPackage).latest === undefined ||
    /^\d+\.\d+\.\d+$/.test((d as NpmPackage).latest as string));

/** The cached sources; anything missing, unreadable or of the wrong shape is left out. */
export function readLiveCache(path: string): LiveSources {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return emptySources();
  }
  if (typeof raw !== "object" || raw === null || (raw as { version?: unknown }).version !== 1)
    return emptySources();
  const r = raw as Record<string, unknown>;
  const out = emptySources();
  const shuttles = readOf(r.shuttles, isShuttleList);
  if (shuttles) out.shuttles = shuttles;
  const chips = readOf(r.chips, isChipsList);
  if (chips) out.chips = chips;
  for (const [repo, v] of Object.entries((r.heads as Record<string, unknown>) ?? {})) {
    const h = readOf(v, isSha);
    if (h && /^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/.test(repo)) out.heads[repo] = h;
  }
  for (const [name, v] of Object.entries((r.npm as Record<string, unknown>) ?? {})) {
    const n = readOf(v, isNpm);
    if (n && /^(@[a-z0-9-]+\/)?[a-z0-9._-]+$/.test(name)) out.npm[name] = n;
  }
  return out;
}

/** Writes the cache whole (a rename), so a reader never sees half a file. Never throws. */
export function writeLiveCache(path: string, sources: LiveSources): void {
  try {
    mkdirSync(dirname(path), { recursive: true });
    const tmp = `${path}.${process.pid}.tmp`;
    writeFileSync(tmp, `${JSON.stringify({ version: 1, ...sources })}\n`);
    renameSync(tmp, path);
  } catch {
    // A cache that cannot be written only means the next start reads upstream again.
  }
}

// ---------------------------------------------------------------------------------------------
// The process's current view

let clock: () => Date = () => new Date();

/** The time live information is shown at. Tests fix it, so "closes in 3 days" does not drift. */
export function liveNow(): Date {
  return clock();
}

let zone: string | undefined;

/** The user's time zone (IANA), in which deadlines and days left are shown. */
export function liveZone(): string {
  return zone ?? (Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC");
}

/** Replaces the time zone (tests); without an argument, the system's again. */
export function setLiveZone(next?: string): void {
  zone = next;
}

/** Replaces the clock (tests); without an argument, the real time again. */
export function setLiveClock(next?: () => Date): void {
  clock = next ?? (() => new Date());
}

let current: { sources: LiveSources; tapeloop?: { name: string; version: string } } = {
  sources: emptySources(),
};

/** Sets the sources the process shows (the pack's startup check does). */
export function setLiveSources(
  sources: LiveSources,
  tapeloop?: { name: string; version: string },
): void {
  current = { sources, ...(tapeloop ? { tapeloop } : {}) };
}

export function liveSources(): LiveSources {
  return current.sources;
}

/** What to show now: from the sources set for this process, else the recorded values. */
export function liveInfo(templates: readonly Template[], now: Date = liveNow()): LiveInfo {
  return deriveLive(templates, current.sources, now, current.tapeloop);
}

/** One template's live information from the given sources. */
export function liveShuttleFor(t: Template, sources: LiveSources, now: Date): TemplateLive {
  return deriveLive([t], sources, now).templates[t.id] as TemplateLive;
}

/** One template's live information now. */
export function templateLive(t: Template, now: Date = liveNow()): TemplateLive {
  return deriveLive([t], current.sources, now).templates[t.id] as TemplateLive;
}
