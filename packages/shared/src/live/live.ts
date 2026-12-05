/**
 * Live information (ADR 0011): what TapeLoop only displays is read from upstream when it starts,
 * never pinned. For each template: its own shuttle and every shuttle the chips page shows as open
 * for its PDK (open, closed or not yet open, the closing date and the days left, the tiles for the
 * public and those held for reservations, the chips page's notes), those the API alone lists, and
 * whether the template repository has moved past the commit this TapeLoop was tested with; and
 * whether a newer TapeLoop is published; and, when tt-gds-action's tag for a template's shuttle has
 * moved from the pinned `shuttleCommit`, which tools CI runs there that differ from the pins (ADR
 * 0004, Amendments, 2026-12-05); and, when a template moved upstream to a commit whose workflows
 * name a tag that installs other tools than the pins, that it waits (ADR 0004, Amendments,
 * 2026-12-05, "templates that need newer tools wait"). A project's shuttle is the user's recorded
 * choice, else the template's own (projectShuttle).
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
  type GdsActionTools,
  isNote,
  type LiveFetch,
  type NpmPackage,
  PDK_NAME,
  readChips,
  readGdsActionAt,
  readGdsActionTags,
  readNpmPackage,
  readRepoHead,
  readShuttleApi,
  readTemplateWorkflowTag,
  TOOL_VERSION,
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
  /**
   * tt-gds-action's tags in the series of the templates' pinned shuttles ("ttsky", "ttihp",
   * "ttgf"): tag to commit. The pinned tags, and the one a moved template's workflows name now.
   */
  gdsTags?: Read<Record<string, string>>;
  /**
   * The tt-gds-action tag a template commit's `.github/workflows/gds.yaml` names, by commit: read
   * only for a template HEAD that is not the pinned commit, and kept only while a template's HEAD
   * is that commit. A commit's files never change, so an entry never goes stale.
   */
  workflowTags?: Record<string, Read<string>>;
  /**
   * What tt-gds-action installs at a commit, by commit: read only for a tag that no longer points
   * to its `shuttleCommit`, and kept only while a tag points there. A commit's files never change,
   * so an entry never goes stale.
   */
  gdsAction?: Record<string, Read<GdsActionTools>>;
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
  /**
   * The tools CI runs that differ from the pins, when the shuttle's tag moved and what the action
   * installs there is known; dated by the tags' read. Absent otherwise.
   */
  ci?: Dated<CiTools>;
  /**
   * The template moved upstream to a commit whose workflows name a tt-gds-action tag that installs
   * other tools than the pins: new projects keep the pinned commit until TapeLoop is updated (ADR
   * 0004, Amendments, 2026-12-05, "templates that need newer tools wait"). Absent otherwise.
   */
  waiting?: Dated<TemplateWait>;
}

/**
 * A template that waits: its HEAD, the tag HEAD's workflows name and what CI runs there that
 * differs from the pins. `shuttle` is that tag, which may be the pinned one (ihp at ttihp27a, moved)
 * or another (sky at ttsky27a).
 */
export interface TemplateWait extends CiTools {
  /** The template's HEAD commit. */
  head: string;
}

/**
 * What CI runs that TapeLoop's pins do not, because tt-gds-action's tag for the template's shuttle
 * moved: only the tools that differ (ADR 0004, Amendments, 2026-12-05).
 */
export interface CiTools {
  /** The tag the template's workflows name ("ttihp27a"). */
  shuttle: string;
  /** The commit the tag points to now. */
  commit: string;
  /** The commit the pins record for the template's pinned shuttle tag (`shuttleCommit`). */
  pinned: string;
  /** The LibreLane CI installs, and the pinned one TapeLoop's local harden uses. */
  librelane?: { ci: string; here: string };
  /** The PDK commit CI's precheck installs, and the pinned one. */
  precheckPdk?: { pdk: string; ci: string; here: string };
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
 * What tt-gds-action at `tag` runs for template `t` that differs from its pins: nothing when the
 * tag's commit is not known, is the pinned `shuttleCommit` (whose tools the pins are), or what the
 * action installs there is not known; nothing when every tool agrees. Shared by the CI-tools line
 * (the pinned tag) and a waiting template (the tag its HEAD names).
 */
export function toolsAtTag(t: Template, sources: LiveSources, tag: string): CiTools | undefined {
  const commit = sources.gdsTags?.data[tag];
  if (!commit || commit === t.pin.shuttleCommit) return undefined;
  const at = sources.gdsAction?.[commit]?.data;
  if (!at) return undefined;
  const ci: CiTools = { shuttle: tag, commit, pinned: t.pin.shuttleCommit };
  const l = at.librelane[t.pin.pdk];
  if (t.pin.librelane && l && l !== t.pin.librelane)
    ci.librelane = { ci: l, here: t.pin.librelane };
  const p = at.precheckPdk[t.pin.pdk];
  if (t.pin.precheckPdk && p && p !== t.pin.precheckPdk)
    ci.precheckPdk = { pdk: t.pin.pdk, ci: p, here: t.pin.precheckPdk };
  return ci.librelane || ci.precheckPdk ? ci : undefined;
}

/**
 * The tools CI runs for a template that differ from its pins: nothing when the tag is not known,
 * still points to `shuttleCommit`, or what the action installs there is not known; nothing when
 * every tool agrees.
 */
export function ciToolsFor(
  t: Template,
  sources: LiveSources,
  now: Date,
): Dated<CiTools> | undefined {
  const tags = sources.gdsTags;
  const ci = tags ? toolsAtTag(t, sources, t.pin.shuttle) : undefined;
  if (!tags || !ci) return undefined;
  return { value: ci, asOf: tags.at, source: "live", fresh: isFresh(tags.at, now) };
}

/**
 * Whether a template waits (ADR 0004, Amendments, 2026-12-05, "templates that need newer tools
 * wait"): its HEAD is not the pinned commit, and the tt-gds-action tag HEAD's gds.yaml names, at
 * the commit it points to now, installs other tools for the template's PDK than the pins. Dated by
 * the older of the HEAD's and the tags' reads.
 */
export function waitingFor(
  t: Template,
  sources: LiveSources,
  now: Date,
): Dated<TemplateWait> | undefined {
  const head = sources.heads[t.githubRepo];
  if (!head || head.data === t.pin.commit || !sources.gdsTags) return undefined;
  const tag = sources.workflowTags?.[head.data]?.data;
  const tools = tag ? toolsAtTag(t, sources, tag) : undefined;
  if (!tools) return undefined;
  const asOf = [head.at, sources.gdsTags.at].sort()[0] as string;
  return {
    value: { ...tools, head: head.data },
    asOf,
    source: "live",
    fresh: isFresh(asOf, now),
  };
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
    const ci = ciToolsFor(t, sources, now);
    const waiting = waitingFor(t, sources, now);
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
      ...(ci ? { ci } : {}),
      ...(waiting ? { waiting } : {}),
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
): { shuttles: boolean; chips: boolean; gdsTags: boolean; heads: string[]; npm: string[] } {
  const stale = (r?: Read<unknown>) => !r || !isFresh(r.at, now);
  return {
    shuttles: stale(sources.shuttles),
    chips: stale(sources.chips),
    gdsTags: stale(sources.gdsTags),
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
 * The commits of tt-gds-action whose files are wanted, with the PDKs of the templates on each: each
 * pinned shuttle tag that no longer points to its `shuttleCommit`, and each tag a moved template's
 * workflows name now (`targets`, template id to tag) whose commit is not the template's
 * `shuttleCommit`.
 */
export function movedGdsCommits(
  templates: readonly Template[],
  tags: Record<string, string>,
  targets: Record<string, string> = {},
): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const t of templates) {
    for (const tag of new Set([t.pin.shuttle, targets[t.id] ?? t.pin.shuttle])) {
      const commit = tags[tag];
      if (!commit || commit === t.pin.shuttleCommit) continue;
      const pdks = out.get(commit) ?? [];
      if (!pdks.includes(t.pin.pdk)) pdks.push(t.pin.pdk);
      out.set(commit, pdks);
    }
  }
  return out;
}

/** The series of the templates' pinned shuttles, whose tags are kept ("ttsky", "ttihp", "ttgf"). */
export function gdsTagSeries(templates: readonly Template[]): Set<string> {
  return new Set(
    templates.map((t) => shuttleSeries(t.pin.shuttle)).filter((x): x is string => !!x),
  );
}

/**
 * Reads every stale source at once, each with its own timeout, and returns the sources with the
 * new answers in place. A failure keeps the source's last good answer. Never throws. After the
 * template HEADs, the tag each moved HEAD's gds.yaml names is read once per commit; after the
 * tags, what tt-gds-action installs is read at each wanted commit (movedGdsCommits) not already
 * known.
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
    ...(sources.gdsAction ? { gdsAction: { ...sources.gdsAction } } : {}),
    ...(sources.workflowTags ? { workflowTags: { ...sources.workflowTags } } : {}),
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
    want.gdsTags &&
      attempt("tt-gds-action tags", async () => {
        const all = await readGdsActionTags(fetchText);
        const series = gdsTagSeries(templates);
        next.gdsTags = stamp(
          Object.fromEntries(
            [...all]
              .filter(([tag]) => /^tt[a-z0-9]{1,16}$/.test(tag))
              .filter(([tag]) => series.has(shuttleSeries(tag) ?? ""))
              .sort(([a], [b]) => (a < b ? -1 : 1)),
          ),
        );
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
  // The tag each moved template HEAD's gds.yaml names: read once per commit (a commit's files never
  // change), and entries no template HEAD is at any more are dropped.
  const workflows: Record<string, Read<string>> = {};
  const targets: Record<string, string> = {};
  await Promise.all(
    templates.map(async (t) => {
      const head = next.heads[t.githubRepo]?.data;
      if (!head || head === t.pin.commit) return;
      const known = next.workflowTags?.[head] ?? workflows[head];
      if (known) {
        workflows[head] = known;
        targets[t.id] = known.data;
        return;
      }
      await attempt(`${t.githubRepo} gds.yaml at ${head.slice(0, 12)}`, async () => {
        workflows[head] = stamp(await readTemplateWorkflowTag(fetchText, t.githubRepo, head));
        targets[t.id] = workflows[head].data;
      });
    }),
  );
  if (Object.keys(workflows).length > 0) next.workflowTags = workflows;
  else delete next.workflowTags;
  // What the action installs at each moved tag and each tag a moved template names: a commit's
  // files never change, so only commits not read yet are read, and entries no tag points to any
  // more are dropped.
  const tags = next.gdsTags?.data;
  if (tags) {
    const moved = movedGdsCommits(templates, tags, targets);
    const known: Record<string, Read<GdsActionTools>> = {};
    for (const [commit, r] of Object.entries(next.gdsAction ?? {}))
      if (moved.has(commit)) known[commit] = r;
    await Promise.all(
      [...moved]
        .filter(([commit]) => !known[commit])
        .map(([commit, pdks]) =>
          attempt(`tt-gds-action at ${commit.slice(0, 12)}`, async () => {
            known[commit] = stamp(await readGdsActionAt(fetchText, commit, pdks));
          }),
        ),
    );
    if (Object.keys(known).length > 0) next.gdsAction = known;
    else delete next.gdsAction;
  }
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

const isRecordOf = (d: unknown, key: RegExp, value: RegExp): d is Record<string, string> =>
  typeof d === "object" &&
  d !== null &&
  !Array.isArray(d) &&
  Object.entries(d).every(([k, v]) => key.test(k) && typeof v === "string" && value.test(v));

const isShuttleId = (d: unknown): d is string =>
  typeof d === "string" && /^tt[a-z0-9]{1,16}$/.test(d);

const isTagMap = (d: unknown): d is Record<string, string> =>
  isRecordOf(d, /^tt[a-z0-9]{1,16}$/, SHA);

const isGdsTools = (d: unknown): d is GdsActionTools =>
  typeof d === "object" &&
  d !== null &&
  isRecordOf((d as GdsActionTools).librelane, PDK_NAME, TOOL_VERSION) &&
  isRecordOf((d as GdsActionTools).precheckPdk, PDK_NAME, SHA);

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
  const tags = readOf(r.gdsTags, isTagMap);
  if (tags) out.gdsTags = tags;
  for (const [commit, v] of Object.entries((r.workflowTags as Record<string, unknown>) ?? {})) {
    const w = readOf(v, isShuttleId);
    if (w && SHA.test(commit)) out.workflowTags = { ...out.workflowTags, [commit]: w };
  }
  for (const [commit, v] of Object.entries((r.gdsAction as Record<string, unknown>) ?? {})) {
    const a = readOf(v, isGdsTools);
    if (a && SHA.test(commit)) out.gdsAction = { ...out.gdsAction, [commit]: a };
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
