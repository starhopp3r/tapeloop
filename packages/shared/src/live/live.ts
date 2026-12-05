/**
 * Live information (ADR 0011): what TapeLoop only displays is read from upstream when it starts,
 * never pinned. For each template: its own shuttle and every shuttle the chips page shows as open
 * for its PDK (open, closed or not yet open, the closing date and the days left, the tiles for the
 * public and those held for reservations, the chips page's notes), those the API alone lists, and
 * whether the template repository has moved past the commit this TapeLoop was tested with; and
 * whether a newer TapeLoop is published. A project's shuttle is the user's recorded choice, else
 * the template's own (projectShuttle).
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
import type { ShuttleChoice } from "../project/manifest.js";
import type { ShuttleNote, ShuttleStatus } from "../shuttle.js";
import type { Template } from "../templates.js";
import {
  type ApiShuttle,
  type ChipsShuttle,
  compareRelease,
  isNote,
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

/** "live": read from upstream (now or from the cache); "recorded": data/versions.json; "none": not known. */
export type LiveSource = "live" | "recorded" | "none";

export interface LiveShuttle {
  id: string;
  state: "open" | "closed" | "future" | "unlisted";
  /** open or closed: when it closes or closed, an ISO instant, or YYYY-MM-DD without a time. */
  closesAt?: string;
  /** future: Tiny Tapeout's estimate as written ("March 2027"). */
  deadline?: string;
  /** Tiles a member of the public can still get, from the API. */
  tilesLeft?: number;
  /** From the API: capacity, taken (in submitted designs or paid for) and held for reservations. */
  tilesTotal?: number;
  tilesTaken?: number;
  tilesHeld?: number;
  /** A note of the chips page on the run says it is reserved. */
  reserved?: boolean;
  /** The chips page's notes on the run, as data (ShuttleNote). */
  notes?: ShuttleNote[];
  /** False when only the API lists it: the chips page does not show it as open. */
  listed?: boolean;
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
  /** The template's own shuttle, the one its workflows name (`tt-gds-action@<shuttle>`). */
  shuttle: Dated<LiveShuttle>;
  /**
   * Every shuttle the chips page shows as open for the template's PDK (its series: "ttgf" for
   * gf180mcuD), the template's own among them, most useful for a newcomer first (byUsefulness):
   * open with public tiles, then reserved, then none available. Without the chips page, the
   * template's own shuttle when it is open.
   */
  open: LiveShuttle[];
  /** When the open shuttles are dated (the oldest source they rest on). */
  openAsOf: { asOf: string; source: LiveSource; fresh: boolean };
  /** The next shuttle Tiny Tapeout lists as coming for the PDK, when none open has public tiles. */
  next?: LiveShuttle;
  /**
   * Open by the API's deadline but not shown as open on the chips page (ttgf26e on 2026-11-27).
   * Never offered as a place to submit; `check-pins` and the weekly report name them.
   */
  unlisted: LiveShuttle[];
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
    ...(s.notes?.length ? { notes: s.notes } : {}),
  };
}

const tilesOf = (a: ApiShuttle) => ({
  ...(a.tilesLeft === undefined ? {} : { tilesLeft: a.tilesLeft }),
  ...(a.tilesTotal === undefined ? {} : { tilesTotal: a.tilesTotal }),
  ...(a.tilesTaken === undefined ? {} : { tilesTaken: a.tilesTaken }),
  ...(a.tilesHeld === undefined ? {} : { tilesHeld: a.tilesHeld }),
});

/**
 * How useful an open shuttle is to someone without a tile: 0 public tiles left, 1 not known,
 * 2 reserved (held tiles or a reserving note, none for the public now), 3 none available. The
 * API's counts win over the chips page's note: with none held and every tile taken it is full (3),
 * even while the page still marks it reserved (ttgf26d on 2026-12-04; ADR 0011, Amendments,
 * 2026-12-05).
 */
export function usefulness(s: LiveShuttle): number {
  if (s.tilesLeft !== undefined && s.tilesLeft > 0) return 0;
  if (s.tilesLeft === undefined) return s.reserved ? 2 : 1;
  if ((s.tilesHeld ?? 0) > 0) return 2;
  const allTaken =
    s.tilesTotal !== undefined && s.tilesTaken !== undefined && s.tilesTaken >= s.tilesTotal;
  return s.reserved && !allTaken ? 2 : 3;
}

/** Most useful first, then the earliest closing, then by id. */
export function byUsefulness(a: LiveShuttle, b: LiveShuttle): number {
  const u = usefulness(a) - usefulness(b);
  if (u !== 0) return u;
  const c = (a.closesAt ? closingMs(a.closesAt) : 0) - (b.closesAt ? closingMs(b.closesAt) : 0);
  if (c !== 0) return c;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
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
      ...tilesOf(a),
      ...(c?.reserved ? { reserved: true } : {}),
      ...(c?.notes?.length ? { notes: c.notes } : {}),
      ...(chips ? { listed: c?.state === "open" } : {}),
    };
  }
  if (c) {
    const s: LiveShuttle = {
      id,
      state: c.state,
      ...(c.reserved ? { reserved: true } : {}),
      ...(c.notes?.length ? { notes: c.notes } : {}),
      listed: c.state === "open",
    };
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
    const inSeries = [...ids]
      .filter((x) => series && shuttleSeries(x) === series)
      .sort()
      .map((x) => shuttleFrom(x, api, chips, now))
      .filter((s): s is LiveShuttle => !!s);
    // Shown as open: what the chips page lists as open (and the API does not show as closed).
    // Without the chips page, the template's own shuttle when it is open.
    const own = shuttle.value;
    const open = chips
      ? inSeries.filter((s) => s.state === "open" && s.listed !== false)
      : own.state === "open"
        ? [own]
        : [];
    open.sort(byUsefulness);
    const unlisted = chips ? inSeries.filter((s) => s.state === "open" && s.listed === false) : [];
    const coming = chips
      ? inSeries.filter((s) => s.state === "future").sort((a, b) => (a.id < b.id ? -1 : 1))[0]
      : own.state === "future"
        ? own
        : undefined;
    const next = open.some((s) => usefulness(s) <= 1) ? undefined : coming;
    const openAsOf = chips
      ? { asOf: asOf as string, source: "live" as const, fresh: isFresh(asOf as string, now) }
      : { asOf: shuttle.asOf, source: shuttle.source, fresh: shuttle.fresh };
    const head = sources.heads[t.githubRepo];
    out.templates[t.id] = {
      shuttle,
      open,
      openAsOf,
      ...(next ? { next } : {}),
      unlisted,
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
      [s.tilesLeft, s.tilesTotal, s.tilesTaken, s.tilesHeld].every(
        (n) => n === undefined || (Number.isInteger(n) && n >= 0 && n <= 1_000_000),
      ),
  );

const isChipsList = (d: unknown): d is ChipsShuttle[] =>
  Array.isArray(d) &&
  d.every(
    (s) =>
      typeof s?.id === "string" &&
      /^tt[a-z0-9]{1,16}$/.test(s.id) &&
      ["open", "future", "closed"].includes(s.state) &&
      (s.closes === undefined || /^\d{4}-\d{2}-\d{2}$/.test(s.closes)) &&
      (s.deadline === undefined || /^[A-Za-z0-9][A-Za-z0-9 ,.-]{0,39}$/.test(s.deadline)) &&
      (s.reserved === undefined || typeof s.reserved === "boolean") &&
      (s.notes === undefined ||
        (Array.isArray(s.notes) && s.notes.length <= 8 && s.notes.every(isNote))),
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

/**
 * One shuttle by id from the sources, dated. Without a source for it: the template's recorded
 * status when it is the template's own shuttle, else nothing known (source "none").
 */
export function liveShuttleById(
  id: string,
  t: Template,
  sources: LiveSources,
  now: Date,
): Dated<LiveShuttle> {
  if (id === t.pin.shuttle)
    return deriveLive([t], sources, now).templates[t.id]?.shuttle as Dated<LiveShuttle>;
  const api = sources.shuttles ? new Map(sources.shuttles.data.map((s) => [s.id, s])) : undefined;
  const chips = sources.chips ? new Map(sources.chips.data.map((s) => [s.id, s])) : undefined;
  const asOf = [sources.shuttles?.at, sources.chips?.at].filter((x): x is string => !!x).sort()[0];
  const found = shuttleFrom(id, api, chips, now);
  if (found && asOf) return { value: found, asOf, source: "live", fresh: isFresh(asOf, now) };
  if (api && chips && asOf)
    return { value: { id, state: "unlisted" }, asOf, source: "live", fresh: isFresh(asOf, now) };
  return { value: { id, state: "unlisted" }, asOf: "", source: "none", fresh: false };
}

/** A project's shuttle: the one the user chose, else the template's own (ADR 0011, Amendments). */
export interface ProjectShuttle {
  id: string;
  live: Dated<LiveShuttle>;
  /** True when the user chose this shuttle; false when the template's own stands in. */
  chosen: boolean;
  /** The recorded choice, when there is one ("later" included). */
  choice?: ShuttleChoice;
  /** The user says they hold a tile: a workshop coupon or a prepurchase. */
  tileHeld: boolean;
}

export function projectShuttleFrom(
  t: Template,
  choice: ShuttleChoice | undefined,
  sources: LiveSources,
  now: Date,
): ProjectShuttle {
  const chosen = choice !== undefined && choice.shuttle !== "later";
  const id = chosen ? choice.shuttle : t.pin.shuttle;
  return {
    id,
    live: liveShuttleById(id, t, sources, now),
    chosen,
    ...(choice ? { choice } : {}),
    tileHeld: choice !== undefined && choice.tile !== "none",
  };
}

/** A project's shuttle now, from the process's sources. */
export function projectShuttle(
  t: Template,
  choice: ShuttleChoice | undefined,
  now: Date = liveNow(),
): ProjectShuttle {
  return projectShuttleFrom(t, choice, current.sources, now);
}

/** One template's live information now. */
export function templateLive(t: Template, now: Date = liveNow()): TemplateLive {
  return deriveLive([t], current.sources, now).templates[t.id] as TemplateLive;
}
