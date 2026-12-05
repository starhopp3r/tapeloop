/**
 * How live information is said (ADR 0011, amended 2026-11-27): plain words for people in their own
 * time zone, named, with UTC beside it where there is room ("closes in 4 days, Tuesday 1 December,
 * 04:00 SGT (30 November, 20:00 UTC)"); what matters first ("Shuttle ttsky26d is full (closes 1
 * December)"); days left counted from the user's local date; "as of 27 November" whenever a value
 * is not fresh. The model gets both times, labelled (shuttleFacts).
 */
import { shuttleHelpLink } from "../project/pin-help.js";
import type { Template } from "../templates.js";
import {
  type CiTools,
  closingMs,
  type Dated,
  type LiveShuttle,
  liveZone,
  type ProjectShuttle,
  type TemplateLive,
  type TemplateWait,
  usefulness,
} from "./live.js";
import { compareToolVersions } from "./sources.js";

/** Locales tried, after the user's own, for a zone's abbreviation (ICU gives SGT only in en-SG). */
const ZONE_LOCALES = ["en-US", "en-GB", "en-SG", "en-AU", "en-IN", "en-HK", "en-NZ", "en-CA"];

const hasTime = (closesAt: string) => /T/.test(closesAt);

/** The zone's short name at an instant: "SGT", "PST", "CET", else the offset ("GMT+9"). */
export function zoneName(ms: number, zone: string = liveZone()): string {
  if (zone === "UTC" || zone === "Etc/UTC") return "UTC";
  const own = Intl.DateTimeFormat().resolvedOptions().locale;
  let offset = "";
  for (const locale of [own, ...ZONE_LOCALES]) {
    const name = new Intl.DateTimeFormat(locale, { timeZone: zone, timeZoneName: "short" })
      .formatToParts(ms)
      .find((p) => p.type === "timeZoneName")?.value;
    if (!name) continue;
    if (!/^(GMT|UTC)([+-]|$)/.test(name)) return name;
    offset ||= name;
  }
  return offset || zone;
}

/** The offset from UTC at an instant, "+08:00", for the model. */
function offsetOf(ms: number, zone: string): string {
  const p = new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "longOffset" })
    .formatToParts(ms)
    .find((x) => x.type === "timeZoneName")?.value;
  return p === "GMT" || !p ? "+00:00" : p.replace(/^GMT/, "");
}

interface Parts {
  weekday: string;
  day: string;
  month: string;
  year: string;
  time: string;
  /** YYYY-MM-DD in that zone. */
  date: string;
}

function parts(ms: number, zone: string): Parts {
  const get = (o: Intl.DateTimeFormatOptions) =>
    Object.fromEntries(
      new Intl.DateTimeFormat("en-GB", { timeZone: zone, ...o })
        .formatToParts(ms)
        .map((p) => [p.type, p.value]),
    ) as Record<string, string>;
  const w = get({ weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const n = get({
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  return {
    weekday: w.weekday ?? "",
    day: w.day ?? "",
    month: w.month ?? "",
    year: w.year ?? "",
    time: `${n.hour}:${n.minute}`,
    date: `${n.year}-${n.month}-${n.day}`,
  };
}

const dayNumber = (ymd: string) => Math.floor(Date.parse(`${ymd}T12:00:00Z`) / 86_400_000);

/** "30 November", with the year when it is not this year's; in the user's zone for an instant. */
export function dayMonth(isoOrDay: string, now: Date, zone: string = liveZone()): string {
  const timed = hasTime(isoOrDay);
  const ms = timed ? Date.parse(isoOrDay) : Date.parse(`${isoOrDay}T12:00:00Z`);
  const p = parts(ms, timed ? zone : "UTC");
  const year = p.year === parts(now.getTime(), zone).year ? "" : ` ${p.year}`;
  return `${p.day} ${p.month}${year}`;
}

/**
 * Whole days until a shuttle closes, from the user's local date to the local date it closes on
 * (0 on that day). A recorded or page date without a time is Tiny Tapeout's date, taken as is.
 */
export function daysLeft(closesAt: string, now: Date, zone: string = liveZone()): number {
  const closing = hasTime(closesAt) ? parts(closingMs(closesAt), zone).date : closesAt.slice(0, 10);
  return dayNumber(closing) - dayNumber(parts(now.getTime(), zone).date);
}

/**
 * True when every tile is taken (ADR 0011, Amendments, 2026-11-27): open, none for the public, none
 * held, and the API's counts say taken reaches the total. "Taken" counts tiles in submitted designs
 * and tiles already paid for. Only then is a shuttle called full. The counts win over the chips
 * page: a shuttle the page still marks reserved is full when none is held and every tile is taken
 * (ttgf26d on 2026-12-04; ADR 0011, Amendments, 2026-12-05).
 */
export function isFull(s: LiveShuttle): boolean {
  return (
    s.state === "open" &&
    s.tilesLeft === 0 &&
    (s.tilesHeld ?? 0) === 0 &&
    s.tilesTotal !== undefined &&
    s.tilesTaken !== undefined &&
    s.tilesTaken >= s.tilesTotal
  );
}

/** True when the shuttle is open and the public can get no tile on it now, for whatever reason. */
export function noPublicTiles(s: LiveShuttle): boolean {
  return s.state === "open" && (s.tilesLeft === 0 || (s.tilesLeft === undefined && !!s.reserved));
}

/** True when the shuttle is open, none of its tiles are for the public now, and some are held. */
export function isReservedNow(s: LiveShuttle): boolean {
  return s.state === "open" && usefulness(s) === 2;
}

/** True when the shuttle is open (readiness: a project may already hold a tile on it). */
export function canSubmit(s: LiveShuttle): boolean {
  return s.state === "open";
}

/** True when TapeLoop warns before a project is created for the shuttle: it has closed. */
export function warnAtCreation(s: LiveShuttle): boolean {
  return s.state === "closed";
}

/** Every name the chips page reserves the shuttle for, as written, joined: "A and B". */
export function reservedFor(s: LiveShuttle): string | undefined {
  const names = [
    ...new Set((s.notes ?? []).flatMap((n) => (n.reservedFor ? [n.reservedFor] : []))),
  ];
  if (names.length === 0) return undefined;
  return names.length === 1
    ? names[0]
    : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** A release rule applied to a deadline: an ISO instant, or a YYYY-MM-DD without a time. */
function releaseFrom(
  rule: { amount: number; unit: "day" | "hour" },
  closesAt: string,
): string | undefined {
  const ms = rule.amount * (rule.unit === "day" ? 86_400_000 : 3_600_000);
  if (hasTime(closesAt)) return new Date(Date.parse(closesAt) - ms).toISOString();
  if (rule.unit !== "day") return undefined;
  return new Date(Date.parse(`${closesAt}T12:00:00Z`) - ms).toISOString().slice(0, 10);
}

/**
 * When unused reserved tiles are released, from the chips page's rule ("two days before the
 * deadline") and the deadline: an ISO instant, or a YYYY-MM-DD when the deadline has no time.
 * With several reservations, the earliest release. Undefined when Tiny Tapeout has published no
 * rule for this shuttle: TapeLoop never guesses one.
 */
export function releaseAt(s: LiveShuttle): string | undefined {
  if (!s.closesAt) return undefined;
  const closesAt = s.closesAt;
  const times = (s.notes ?? [])
    .flatMap((n) => (n.releaseBefore ? [releaseFrom(n.releaseBefore, closesAt)] : []))
    .filter((x): x is string => !!x)
    .sort();
  return times[0];
}

/**
 * Who the tiles are held for, each with its own release when the page gives one: "ArtScience
 * Museum Singapore; unused tiles released Sunday 6 December, 04:00 SGT", or with two, "A (unused
 * tiles released …) and B (unused tiles released …)". Without a name, "reservations", with the
 * release when one is published. Undefined when the page names nobody and `named` is asked.
 */
function heldFor(s: LiveShuttle, now: Date, o: WordsOptions, named = false): string | undefined {
  const notes = (s.notes ?? []).filter((n) => n.reservedFor);
  if (notes.length === 0) {
    if (named) return undefined;
    const r = releaseAt(s);
    // A reserving note that names nobody is still said, as Tiny Tapeout's, in quotes.
    const text = s.reserved ? s.notes?.find((n) => n.text)?.text : undefined;
    return `reservations${text ? ` (Tiny Tapeout: "${text}")` : ""}${r ? `; unused tiles released ${releaseWords(r, now, o)}` : ""}`;
  }
  const at = (n: (typeof notes)[number]) =>
    n.releaseBefore && s.closesAt ? releaseFrom(n.releaseBefore, s.closesAt) : undefined;
  if (notes.length === 1) {
    const r = at(notes[0] as (typeof notes)[number]);
    return `${notes[0]?.reservedFor}${r ? `; unused tiles released ${releaseWords(r, now, o)}` : ""}`;
  }
  const parts = notes.map((n) => {
    const r = at(n);
    return `${n.reservedFor}${r ? ` (unused tiles released ${releaseWords(r, now, o)})` : ""}`;
  });
  return `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

/**
 * The reservations in words when the API's counts are not known: "reserved for ArtScience Museum
 * Singapore; unused tiles released Sunday 6 December, 04:00 SGT", or with two, "reserved for A
 * (unused tiles released …) and B (unused tiles released …)".
 */
function reservationWords(s: LiveShuttle, now: Date, o: WordsOptions): string | undefined {
  const who = heldFor(s, now, o, true);
  return who ? `reserved for ${who}` : undefined;
}

/** The shuttle's own page on app.tinytapeout.com, where its reservations are listed. */
export function shuttlePageUrl(id: string): string {
  return shuttleHelpLink("shuttlePage", id);
}

/** The page as shown in a line: without the scheme. */
export function shuttlePageWords(id: string): string {
  return shuttlePageUrl(id).replace(/^https:\/\//, "");
}

const tiles = (n: number) => `${n} tile${n === 1 ? "" : "s"}`;

/** "Sunday 6 December, 04:00 SGT", for a release time. */
function releaseWords(at: string, now: Date, o: WordsOptions): string {
  return when(at, now, { ...o, short: true });
}

/**
 * The shuttle's tiles in a few words, what matters first, no closing time: "89 tiles available, 65
 * more held for reservations", "no tiles for the public; 90 held for workshops", "no tiles for the
 * public; 65 held for ArtScience Museum Singapore; unused tiles released Sunday 6 December, 04:00
 * SGT", "full: all 512 tiles taken", "no tiles available to the public; tiles may be held for
 * workshops". The held count is said whenever the API gives it, a reservation's name with it
 * (ADR 0011, Amendments, 2026-12-05); "reserved for …" only when the counts are not known. "" when
 * nothing is known about its tiles.
 */
export function tilesWords(s: LiveShuttle, now: Date, options: WordsOptions = {}): string {
  if (s.state !== "open") return "";
  const name = reservedFor(s);
  const release = releaseAt(s);
  const released = release ? `; unused tiles released ${releaseWords(release, now, options)}` : "";
  const held = s.tilesHeld ?? 0;
  if (s.tilesLeft !== undefined && s.tilesLeft > 0) {
    const more = held > 0 ? `, ${held} more held for ${name ? name : "reservations"}` : "";
    return `${tiles(s.tilesLeft)} available${more}`;
  }
  if (isFull(s)) return `full: all ${s.tilesTotal} tiles taken`;
  if (s.tilesLeft === 0 && held > 0)
    return `no tiles for the public; ${held} held for ${heldFor(s, now, options)}`;
  const reserved = reservationWords(s, now, options);
  if (reserved) return reserved;
  if (s.reserved) {
    const text = s.notes?.find((n) => n.text)?.text;
    return `reserved${text ? ` (Tiny Tapeout: "${text}")` : ""}${released}`;
  }
  if (s.tilesLeft === 0) return "no tiles available to the public; tiles may be held for workshops";
  return "";
}

/**
 * Open shuttles that say the same in a few words, together: "ttgf26e, ttgf26f: 200 held for
 * workshops", "ttgf26c, ttgf26d: full". For a card where rows are fewest (ADR 0006, Amendments,
 * 2026-12-05): one line per state instead of one per shuttle. `long` says "no tiles for the
 * public" before a held count.
 */
export function shuttleGroups(
  open: readonly LiveShuttle[],
  long = false,
): { ids: string[]; text: string; rank: number }[] {
  interface Group {
    ids: string[];
    rank: number;
    who: string;
    /** The tiles available (rank 0) or held (rank 2), while every one's count is known. */
    sum: number | undefined;
  }
  const groups = new Map<string, Group>();
  for (const s of open) {
    const rank = usefulness(s);
    const who = rank === 2 ? (reservedFor(s) ?? "reservations") : "";
    const key = rank === 3 ? (isFull(s) ? "3:full" : "3") : `${rank}:${who}`;
    const g = groups.get(key) ?? { ids: [], rank, who, sum: 0 };
    g.ids.push(s.id);
    const n = rank === 0 ? s.tilesLeft : rank === 2 ? s.tilesHeld : undefined;
    g.sum = g.sum === undefined || n === undefined ? undefined : g.sum + n;
    groups.set(key, g);
  }
  return [...groups.entries()].map(([key, g]) => {
    let text: string;
    if (g.rank === 0) text = g.sum ? `${tiles(g.sum)} available` : "tiles available";
    else if (g.rank === 1) text = "open";
    else if (g.rank === 2) {
      const counted = g.sum ? `${g.sum} held for ${g.who}` : `held for ${g.who}`;
      text = long ? `no tiles for the public; ${counted}` : counted;
    } else text = key === "3:full" ? "full" : "no tiles available to the public";
    return { ids: g.ids, text, rank: g.rank };
  });
}

/**
 * Notes of the chips page the words above do not already carry, as written: a new mark, or a note
 * TapeLoop cannot read, is shown and never dropped. "Tiny Tapeout notes (‡): …".
 */
export function otherNotes(s: LiveShuttle): string[] {
  return (s.notes ?? [])
    .filter((n) => !n.reservedFor && !(s.reserved && /\breserved\b/i.test(n.text)))
    .map((n) =>
      n.text
        ? `Tiny Tapeout notes (${n.mark}): ${n.text}`
        : `marked ${n.mark} on tinytapeout.com/chips`,
    );
}

/**
 * Whether the shuttle's own page is worth pointing to: tiles are held but the chips page names
 * nobody, or gives no release rule, so the details are only there (ttsky26e on 2026-11-27).
 */
export function pointToPage(s: LiveShuttle): boolean {
  // A full shuttle holds nothing to point to, whatever the chips page still marks.
  if (s.state !== "open" || isFull(s)) return false;
  const held = (s.tilesHeld ?? 0) > 0 || !!s.reserved;
  return held && (!reservedFor(s) || !releaseAt(s));
}

/** When it closes, in a few words: "closes in 4 days, Tuesday 1 December, 04:00 SGT (…)". */
export function closingWords(s: LiveShuttle, now: Date, options: WordsOptions = {}): string {
  const zone = options.zone ?? liveZone();
  if (s.state !== "open") return shuttleWords(s, now, options);
  if (!s.closesAt) return "open";
  const n = daysLeft(s.closesAt, now, zone);
  if (n <= 0) {
    if (!hasTime(s.closesAt)) return "closes today";
    const ms = Date.parse(s.closesAt);
    const name = zoneName(ms, zone);
    const utc = name === "UTC" || options.short ? "" : ` (${parts(ms, "UTC").time} UTC)`;
    return `closes today, ${parts(ms, zone).time} ${name}${utc}`;
  }
  const lead = n === 1 ? "closes tomorrow" : `closes in ${n} days`;
  return `${lead}, ${when(s.closesAt, now, { ...options, zone })}`;
}

export interface WordsOptions {
  /** Leave out the UTC time, where there is no room for both. */
  short?: boolean;
  /**
   * Where rows are fewest (a card beside the template list at 60 columns): no release times and
   * the closing time as days only ("closing in 11 days"). The Shuttle step still says them all.
   */
  brief?: boolean;
  zone?: string;
}

/**
 * A closing day where no weekday is wanted: "1 December, 04:00 SGT (30 November, 20:00 UTC)", or
 * without the UTC part when short. The zone is always named, so the day never seems to disagree
 * with Tiny Tapeout's (ADR 0011, Amendments, 2026-12-05). A date without a time is Tiny Tapeout's,
 * shown as it is.
 */
export function closingDay(closesAt: string, now: Date, o: WordsOptions = {}): string {
  const zone = o.zone ?? liveZone();
  if (!hasTime(closesAt)) return dayMonth(closesAt, now, zone);
  const ms = Date.parse(closesAt);
  const local = parts(ms, zone);
  const name = zoneName(ms, zone);
  const year = local.year === parts(now.getTime(), zone).year ? "" : ` ${local.year}`;
  const localText = `${local.day} ${local.month}${year}, ${local.time} ${name}`;
  if (o.short || name === "UTC") return localText;
  const utc = parts(ms, "UTC");
  const utcYear = utc.year === local.year ? "" : ` ${utc.year}`;
  return `${localText} (${utc.day} ${utc.month}${utcYear}, ${utc.time} UTC)`;
}

/** "Tuesday 1 December, 04:00 SGT (30 November, 20:00 UTC)", or without the UTC part. */
function when(closesAt: string, now: Date, o: WordsOptions): string {
  const zone = o.zone ?? liveZone();
  if (!hasTime(closesAt)) return dayMonth(closesAt, now, zone);
  const ms = Date.parse(closesAt);
  const local = parts(ms, zone);
  const name = zoneName(ms, zone);
  const year = local.year === parts(now.getTime(), zone).year ? "" : ` ${local.year}`;
  const localText = `${local.weekday} ${local.day} ${local.month}${year}, ${local.time} ${name}`;
  if (o.short || name === "UTC") return localText;
  const utc = parts(ms, "UTC");
  const utcYear = utc.year === local.year ? "" : ` ${utc.year}`;
  return `${localText} (${utc.day} ${utc.month}${utcYear}, ${utc.time} UTC)`;
}

/**
 * The shuttle's state in a few words, without its id, what matters first: "is full: all 512 tiles
 * taken (closes 1 December, 04:00 SGT)", "has no tiles for the public; 90 held for workshops;
 * closes in 3 days, …", "closes in 4 days, Tuesday 1 December, 04:00 SGT (30 November, 20:00 UTC);
 * 89 tiles available, 65 more held for reservations", "closed on 1 December, 04:00 SGT (30
 * November, 20:00 UTC)", "not open yet, expected March 2027". Never "full" unless every tile is
 * taken.
 */
export function shuttleWords(s: LiveShuttle, now: Date, options: WordsOptions = {}): string {
  const zone = options.zone ?? liveZone();
  switch (s.state) {
    case "open": {
      if (isFull(s))
        return `is full: all ${s.tilesTotal} tiles taken${s.closesAt ? ` (closes ${closingDay(s.closesAt, now, { ...options, zone, short: true })})` : ""}`;
      const closing = closingWords(s, now, options);
      const t = tilesWords(s, now, options);
      if (!t) return closing;
      if (usefulness(s) === 0) return `${closing}; ${t}`;
      // What matters first: "is reserved for …; closes …", "has no tiles available …; closes …".
      const verb = t.startsWith("reserved") ? "is " : t.startsWith("no tiles") ? "has " : "";
      return `${verb}${t}; ${closing}`;
    }
    case "closed":
      return s.closesAt
        ? `closed on ${closingDay(s.closesAt, now, { ...options, zone })}`
        : "closed";
    case "future":
      return `not open yet, expected ${s.deadline ?? "at a date not given yet"}`;
    default:
      return "not listed by Tiny Tapeout";
  }
}

/** "as of 27 November" for a value that is not fresh; "" for a fresh one or one not known. */
export function asOfWords(
  d: Pick<Dated<unknown>, "asOf" | "source" | "fresh">,
  now: Date,
  zone: string = liveZone(),
): string {
  return d.fresh || d.source === "none" ? "" : `as of ${dayMonth(d.asOf, now, zone)}`;
}

/** "Shuttle ttsky26d closes in 4 days, …", with "as of" when not fresh. */
export function shuttleLine(
  id: string,
  d: Dated<LiveShuttle>,
  now: Date,
  options: WordsOptions = {},
): string {
  const asOf = asOfWords(d, now, options.zone);
  const words = d.source === "none" ? "(status not read yet)" : shuttleWords(d.value, now, options);
  return `Shuttle ${id} ${words}${asOf ? ` · ${asOf}` : ""}`;
}

/** One open shuttle as the template card and the Shuttle step list it. */
export interface OpenEntry {
  id: string;
  /** Its tiles, what matters first (tilesWords), and its closing time when the shuttles differ. */
  text: string;
  /** The shuttle's own page, when the details are only there (pointToPage). */
  page?: string;
  /** Notes of the chips page not said in `text`, as written. */
  notes: string[];
  /** 0 public tiles, 1 not known, 2 reserved, 3 none available (usefulness). */
  rank: number;
}

/**
 * The open shuttles for a PDK, as the template card and the Shuttle step say them: one heading
 * with the closing time when they all close together ("Open on gf180mcuD, closing in 11 days,
 * Tuesday 8 December, 04:00 SGT:"), then one entry each, most useful first. With none open, the
 * heading says so and names the next one coming.
 */
export function openShuttleWords(
  pdk: string,
  live: TemplateLive,
  now: Date,
  options: WordsOptions = {},
): { heading: string; entries: OpenEntry[]; newcomer?: string } {
  const open = live.open;
  const asOf = asOfWords(live.openAsOf, now, options.zone);
  // "Open on sky130A, closing in 3 days, 30 November (as of 25 November):".
  const dated = (text: string) =>
    !asOf ? text : text.endsWith(":") ? `${text.slice(0, -1)} (${asOf}):` : `${text} · ${asOf}`;
  if (open.length === 0) {
    const next = live.next
      ? `. Next: ${live.next.id}, ${shuttleWords(live.next, now, options)}`
      : "";
    return { heading: dated(`No shuttle is open on ${pdk}${next}`), entries: [] };
  }
  const closes = new Set(open.map((s) => s.closesAt ?? ""));
  const together = closes.size === 1 && open[0]?.closesAt;
  const closing = together
    ? closingWords(open[0] as LiveShuttle, now, options).replace(/^closes/, "closing")
    : "";
  const heading = together
    ? `Open on ${pdk}, ${options.brief ? closing.replace(/, .*$/, "") : closing}:`
    : `Open on ${pdk}:`;
  const entries = open.map((s) => {
    const t = options.brief
      ? tilesWords(s, now, options)
          .replace(/; unused tiles released [^;]*$/, "")
          .replace(/ \(unused tiles released [^)]*\)/g, "")
      : tilesWords(s, now, options);
    const closing = together ? "" : closingWords(s, now, { ...options, short: true });
    return {
      id: s.id,
      text: [t, closing].filter(Boolean).join("; ") || "open",
      ...(pointToPage(s) ? { page: shuttlePageWords(s.id) } : {}),
      notes: otherNotes(s),
      rank: usefulness(s),
    };
  });
  const newcomer = newcomerWords(pdk, live, now, options);
  return { heading: dated(heading), entries, ...(newcomer ? { newcomer } : {}) };
}

/** When the next shuttle is expected: "expected April 2027", else its state in words. */
function nextWords(next: LiveShuttle, now: Date, options: WordsOptions): string {
  return next.state === "future"
    ? `expected ${next.deadline ?? "at a date not given yet"}`
    : shuttleWords(next, now, options);
}

/** "A", "A and B", "A, B and C". */
function andList(items: readonly string[]): string {
  return items.length <= 1
    ? (items[0] ?? "")
    : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/**
 * The line for a newcomer when shuttles are open on the PDK but none has a tile for the public
 * (ADR 0011, Amendments, 2026-12-05): plainly so, what the person can do, and the next shuttle:
 * "No tile is available to the public on gf180mcuD now: you need a workshop coupon. Next: ttgf27a,
 * expected April 2027." Only what the sources say: a release time only when the chips page gives
 * one; no prepurchase, since the API counts paid-for tiles as taken and none is left to buy.
 * Undefined when none is open (the heading says so), or when one has public tiles or counts not
 * known. `compact` leaves out the PDK, a release time and the next shuttle, for a card where rows
 * are fewest.
 */
export function newcomerWords(
  pdk: string,
  live: TemplateLive,
  now: Date,
  options: WordsOptions & { compact?: boolean; release?: boolean } = {},
): string | undefined {
  const open = live.open;
  if (open.length === 0 || open.some((s) => usefulness(s) <= 1)) return undefined;
  const held = open.filter((s) => usefulness(s) === 2);
  let what: string;
  if (held.length === 0) {
    what = open.length === 1 ? "its open shuttle is full" : "every open shuttle is full";
  } else {
    const names = [...new Set(held.map((s) => reservedFor(s) ?? "reservations"))];
    what = names.every((n) => /^workshops?$/i.test(n))
      ? "you need a workshop coupon"
      : `only tiles held for ${andList(names)} are left`;
    const release = held
      .map(releaseAt)
      .filter((x): x is string => !!x)
      .sort()[0];
    if (release && !options.compact && options.release !== false)
      what += `; unused tiles are released ${releaseWords(release, now, options)}`;
  }
  if (options.compact) return `No tile for the public now: ${what}.`;
  const next = live.next ? ` Next: ${live.next.id}, ${nextWords(live.next, now, options)}.` : "";
  return `No tile is available to the public on ${pdk} now: ${what}.${next}`;
}

/**
 * What a person without a tile can aim for on the PDK, for a notice or a printed note: the newcomer
 * line, or that none is open and the next one, or the open shuttles with public tiles (said as a
 * fact, never as a suggestion to move: ADR 0011, Amendments, 2026-11-27). "" when nothing is known.
 */
export function pdkOutlook(
  pdk: string,
  live: TemplateLive,
  now: Date,
  options: WordsOptions & { release?: boolean } = {},
): string {
  if (live.open.length === 0)
    return live.next
      ? `No shuttle is open on ${pdk}. Next: ${live.next.id}, ${nextWords(live.next, now, options)}.`
      : `No shuttle is open on ${pdk}.`;
  const newcomer = newcomerWords(pdk, live, now, options);
  if (newcomer) return newcomer;
  const pub = live.open.filter((s) => usefulness(s) === 0);
  return pub.length
    ? `Open on ${pdk} with tiles for the public: ${pub.map((s) => `${s.id} (${tilesWords(s, now, { ...options, short: true })})`).join(", ")}.`
    : "";
}

/**
 * The one notice about templates that moved upstream, all of them together (ADR 0011, Amendments,
 * 2026-12-05): first one whole sentence for each template that waits (waitingWords; ADR 0004,
 * Amendments, 2026-12-05, "templates that need newer tools wait"), then the others: "Newer versions
 * of the ihp, sky and sky-analog templates are upstream (this TapeLoop was tested with older
 * ones). New projects still use the tested versions; update TapeLoop to get the new ones." With one
 * other template, its sentence (movedTemplateWords). Undefined when none moved.
 */
export function movedTemplatesWords(
  templates: readonly Template[],
  live: Record<string, TemplateLive | undefined>,
  now: Date,
  zone: string = liveZone(),
): string | undefined {
  const parts = movedTemplatesParts(templates, live, now, zone);
  return parts.length > 0 ? parts.map((p) => p[0]).join(" ") : undefined;
}

/**
 * The combined notice as parts, most important first, each part its forms longest first and every
 * form whole sentences (ADR 0006, Amendments, 2026-12-05, the second): what the new-project form
 * shortens by rule (`noticeForms`) instead of cutting a sentence with "…". The first form of each
 * part, joined, is movedTemplatesWords. Another sentence about the templates belongs here as one
 * more part, with its own shorter forms. Empty when no template moved.
 */
export function movedTemplatesParts(
  templates: readonly Template[],
  live: Record<string, TemplateLive | undefined>,
  now: Date,
  zone: string = liveZone(),
): string[][] {
  const moved = templates.filter((t) => live[t.id]?.head?.value.moved);
  if (moved.length === 0) return [];
  // A sentence for each template that waits for newer tools, first; then the other moved templates
  // in one sentence (ADR 0004, Amendments, 2026-12-05, "templates that need newer tools wait").
  const waiting = moved.filter((t) => live[t.id]?.waiting);
  const rest = moved.filter((t) => !live[t.id]?.waiting);
  const parts = waiting.map((t) =>
    waitingForms(t, live[t.id]?.waiting as Dated<TemplateWait>, now, zone),
  );
  if (rest.length === 1) {
    const t = rest[0] as Template;
    parts.push([
      movedTemplateWords(t, live[t.id] as TemplateLive, now, zone) as string,
      `The ${t.id} template has a newer version upstream. New projects still use the tested version; update TapeLoop to get the new one.`,
      `The ${t.id} template has a newer version upstream; new projects use the tested one.`,
      `A newer ${t.id} template is upstream.`,
      "A newer template is upstream.",
    ]);
  } else if (rest.length > 1) {
    const ids = andList(rest.map((t) => t.id));
    parts.push([
      `Newer versions of the ${ids} templates are upstream (this TapeLoop was tested with older ones). New projects still use the tested versions; update TapeLoop to get the new ones.`,
      `Newer versions of the ${ids} templates are upstream. New projects still use the tested versions; update TapeLoop to get the new ones.`,
      `Newer versions of the ${ids} templates are upstream; new projects use the tested ones.`,
      `Newer ${ids} templates are upstream.`,
      "Newer templates are upstream.",
    ]);
  }
  return parts;
}

/**
 * A waiting template's sentence and its shorter whole forms, longest first: waitingWords, then
 * "The sky template upstream targets ttsky27a, which needs newer tools.", then "The sky template
 * waits for newer tools." and "sky waits for newer tools." ("other tools" when LibreLane is not
 * newer). Each keeps "(as of 3 December)" when the tags were not read within the cache's 6 hours.
 */
function waitingForms(
  t: Template,
  d: Dated<TemplateWait>,
  now: Date,
  zone: string = liveZone(),
): string[] {
  const w = d.value;
  const cmp = w.librelane ? compareToolVersions(w.librelane.ci, w.librelane.here) : undefined;
  const kind = cmp === 1 ? "newer" : "other";
  const asOf = asOfWords(d, now, zone);
  const tail = asOf ? ` (${asOf}).` : ".";
  return [
    waitingWords(t, d, now, zone),
    `The ${t.id} template upstream targets ${w.shuttle}, which needs ${kind} tools${tail}`,
    `The ${t.id} template waits for ${kind} tools${tail}`,
    `${t.id} waits for ${kind} tools${tail}`,
  ];
}

/**
 * Every way to say a notice made of parts (movedTemplatesParts), longest first, each one whole
 * sentences: all the parts at their longest forms, then each shorter form in step, down to every
 * part at its shortest; then the same without the last part, and so on down to the first part
 * alone at its shortest. The first that fits the room is the one to show, so a notice is shortened
 * to whole sentences and never cut.
 */
export function noticeForms(parts: readonly (readonly string[])[]): string[] {
  const out: string[] = [];
  for (let n = parts.length; n >= 1; n--) {
    const kept = parts.slice(0, n).filter((p) => p.length > 0);
    const levels = Math.max(0, ...kept.map((p) => p.length));
    for (let level = 0; level < levels; level++) {
      const text = kept.map((p) => p[Math.min(level, p.length - 1)]).join(" ");
      if (text !== "" && !out.includes(text)) out.push(text);
    }
  }
  return out;
}

/** The one sentence about a moved template (ADR 0011); its waiting sentence when it waits. */
export function movedTemplateWords(
  t: Template,
  live: TemplateLive,
  now: Date,
  zone: string = liveZone(),
): string | undefined {
  const head = live.head;
  if (!head?.value.moved) return undefined;
  if (live.waiting) return waitingWords(t, live.waiting, now, zone);
  return `The ${t.id} template has a newer version upstream (${head.value.sha.slice(0, 7)}; this TapeLoop was tested with ${t.pin.commit.slice(0, 7)}). New projects still use the tested version; update TapeLoop to get the new one.`;
}

/** Each tool that differs, with the pinned one beside it: "LibreLane 3.0.17 (here 3.0.14)". */
function toolsWords(ci: CiTools, pinned: string): string {
  const parts: string[] = [];
  if (ci.librelane) parts.push(`LibreLane ${ci.librelane.ci} (${pinned} ${ci.librelane.here})`);
  if (ci.precheckPdk)
    parts.push(
      `the ${ci.precheckPdk.pdk} PDK ${ci.precheckPdk.ci.slice(0, 8)} for precheck (${pinned} ${ci.precheckPdk.here.slice(0, 8)})`,
    );
  return parts.join(" and ");
}

/**
 * The one sentence for a template that waits (ADR 0004, Amendments, 2026-12-05, "templates that
 * need newer tools wait"), with both versions of each tool that differs: "The sky template upstream
 * now targets ttsky27a, whose CI runs LibreLane 3.0.17 (TapeLoop's pin is 3.0.14); new projects
 * keep the tested template a42e6662 until TapeLoop is updated." When HEAD names the pinned tag,
 * which moved: "The ihp template upstream targets ttihp27a, whose CI now runs …". "(as of 3
 * December)" when not read within the cache's 6 hours.
 */
export function waitingWords(
  t: Template,
  d: Dated<TemplateWait>,
  now: Date,
  zone: string = liveZone(),
): string {
  const w = d.value;
  const tools = toolsWords(w, "TapeLoop's pin is");
  const target =
    w.shuttle === t.pin.shuttle
      ? `targets ${w.shuttle}, whose CI now runs ${tools}`
      : `now targets ${w.shuttle}, whose CI runs ${tools}`;
  const asOf = asOfWords(d, now, zone);
  return `The ${t.id} template upstream ${target}; new projects keep the tested template ${t.pin.commit.slice(0, 8)} until TapeLoop is updated${asOf ? ` (${asOf})` : ""}.`;
}

/**
 * The one plain line saying CI runs other tools than TapeLoop does locally, with both versions of
 * each tool that differs (ADR 0004, Amendments, 2026-12-05): "CI runs newer tools than TapeLoop
 * does here: LibreLane 3.1.0.dev8 (here 3.1.0.dev4) and the ihp-sg13cmos5l PDK e73adb40 for
 * precheck (here 89d42ee6), because tt-gds-action's ttihp27a tag moved; local and CI results can
 * differ." "Newer" or "older" only when LibreLane is compared as such; a PDK commit alone is
 * "other". "(as of 3 December)" when the tags were not read within the cache's 6 hours.
 */
export function ciToolsWords(d: Dated<CiTools>, now: Date, zone: string = liveZone()): string {
  const ci = d.value;
  const cmp = ci.librelane ? compareToolVersions(ci.librelane.ci, ci.librelane.here) : undefined;
  const kind = cmp === 1 ? "newer" : cmp === -1 ? "older" : "other";
  const asOf = asOfWords(d, now, zone);
  return `CI runs ${kind} tools than TapeLoop does here: ${toolsWords(ci, "here")}, because tt-gds-action's ${ci.shuttle} tag moved; local and CI results can differ${asOf ? ` (${asOf})` : ""}.`;
}

/**
 * The line for a project of template `t`, or undefined when CI runs what TapeLoop's pins say (or
 * nothing is known), or when the project's workflows name another tag than the template's pinned
 * shuttle, whose tools the pins say nothing about.
 */
export function ciToolsLine(
  t: Template,
  live: TemplateLive,
  now: Date,
  workflowShuttle?: string,
  zone: string = liveZone(),
): string | undefined {
  if (!live.ci) return undefined;
  if (workflowShuttle && workflowShuttle !== t.pin.shuttle) return undefined;
  return ciToolsWords(live.ci, now, zone);
}

/** "2026-12-01 04:00" in a zone. */
function stamp(ms: number, zone: string): string {
  const p = parts(ms, zone);
  return `${p.date} ${p.time}`;
}

/** "2026-12-01 04:00 SGT user's local time (Asia/Singapore, UTC+08:00) = 2026-11-30 20:00 UTC". */
function exactTime(iso: string, zone: string): string {
  const ms = Date.parse(iso);
  return `${stamp(ms, zone)} ${zoneName(ms, zone)} user's local time (${zone}, UTC${offsetOf(ms, zone)}) = ${stamp(ms, "UTC")} UTC`;
}

/**
 * For the model: exact, with the user's local time and UTC both given and labelled, so they are
 * never mixed up, and where the values came from. Text fetched from Tiny Tapeout's pages (a
 * reservation's name, a note) is given only as a labelled, quoted field marked as data.
 */
export function shuttleFacts(
  id: string,
  d: Dated<LiveShuttle>,
  now: Date,
  zone: string = liveZone(),
): string {
  const s = d.value;
  let state: string;
  if ((s.state === "open" || s.state === "closed") && s.closesAt) {
    const verb = s.state === "open" ? "closes" : "closed";
    const time = hasTime(s.closesAt)
      ? `${verb} ${exactTime(s.closesAt, zone)}`
      : `${verb} ${s.closesAt} (Tiny Tapeout's date, no time given)`;
    if (s.state === "open") {
      const parts: string[] = [];
      if (isFull(s))
        parts.push(
          "full: every tile taken (taken counts tiles in submitted designs and tiles already paid for)",
        );
      else if (isReservedNow(s)) parts.push("reserved: no tiles for the public now");
      else if (s.tilesLeft === 0)
        parts.push("no tiles available to the public (some may be held for workshops)");
      if (s.tilesTotal !== undefined)
        parts.push(
          `tiles: ${s.tilesLeft ?? "?"} available to the public, ${s.tilesHeld ?? 0} held for reservations, ${s.tilesTaken ?? "?"} taken, of ${s.tilesTotal}`,
        );
      else if (s.tilesLeft !== undefined)
        parts.push(`${s.tilesLeft} tiles available to the public`);
      for (const n of s.notes ?? []) {
        const fields = [
          `mark ${JSON.stringify(n.mark)}`,
          `text (data, as written) ${JSON.stringify(n.text)}`,
        ];
        if (n.reservedFor) fields.push(`reserved_for (data) ${JSON.stringify(n.reservedFor)}`);
        parts.push(`chips page note: ${fields.join(", ")}`);
      }
      const release = releaseAt(s);
      if (release)
        parts.push(
          `unused reserved tiles released ${hasTime(release) ? exactTime(release, zone) : `${release} (Tiny Tapeout's date)`}, by the chips page's rule`,
        );
      else if ((s.tilesHeld ?? 0) > 0 || s.reserved)
        parts.push(`no release time published; details on ${shuttlePageUrl(s.id)}`);
      state = `open${parts.length ? `, ${parts.join("; ")}` : ""}; ${time}; ${daysLeft(s.closesAt, now, zone)} days left by the user's local date`;
    } else {
      state = `closed; ${time}`;
    }
  } else if (s.state === "future") {
    state = `not open yet, estimated ${s.deadline ?? "(no estimate)"}`;
  } else if (s.state === "closed") {
    state = "closed";
  } else if (d.source === "none") {
    state = "status not read yet";
  } else {
    state = s.state === "open" ? "open" : "not listed by Tiny Tapeout";
  }
  const from =
    d.source === "none"
      ? "no source read yet"
      : d.source === "recorded"
        ? `as recorded on ${d.asOf.slice(0, 10)} (upstream not read)`
        : `read ${d.asOf.slice(0, 10)}${d.fresh ? "" : " (not read since)"}`;
  return `${id} ${state}; ${from}`;
}

const TILE_WORDS = { workshop: "workshop tile", prepurchase: "prepurchased tile" } as const;

/** "workshop tile", "prepurchased tile", or undefined without one. */
export function tileWords(ps: ProjectShuttle): string | undefined {
  const t = ps.choice?.tile;
  return t && t !== "none" ? TILE_WORDS[t] : undefined;
}

/**
 * The project card's shuttle line (ADR 0011, Amendments, 2026-11-27). With a tile held, only the
 * shuttle, the tile and when it closes: "Shuttle ttgf26d · workshop tile · closes in 11 days, …";
 * no "no tiles left" or "cannot be submitted". Without a choice, the template's shuttle as before.
 */
export function projectShuttleLine(
  ps: ProjectShuttle,
  now: Date,
  options: WordsOptions = {},
): string {
  const tile = tileWords(ps);
  if (!tile) return shuttleLine(ps.id, ps.live, now, options);
  const asOf = asOfWords(ps.live, now, options.zone);
  const s = ps.live.value;
  const status =
    ps.live.source === "none"
      ? ""
      : s.state === "open"
        ? closingWords(s, now, options)
        : shuttleWords(s, now, options);
  return [`Shuttle ${ps.id}`, tile, status, asOf].filter(Boolean).join(" · ");
}

/** Days left from which an open shuttle is said in the warning colour. */
export const SHUTTLE_SOON_DAYS = 7;

/**
 * Whether the project's shuttle needs the warning colour: closed; or, without a tile, full or with
 * nothing for the public and nothing held; or a week or less left. A reserved shuttle is not a
 * warning: its release is said calmly.
 */
export function projectShuttleWarns(ps: ProjectShuttle, now: Date): boolean {
  const s = ps.live.value;
  if (s.state === "closed") return true;
  if (s.state !== "open") return false;
  if (!ps.tileHeld && noPublicTiles(s) && !isReservedNow(s)) return true;
  return s.closesAt ? daysLeft(s.closesAt, now) <= SHUTTLE_SOON_DAYS : false;
}

/** For the model: whose shuttle it is, the tile, then the exact facts (shuttleFacts). */
export function projectShuttleFacts(
  ps: ProjectShuttle,
  now: Date,
  zone: string = liveZone(),
): string {
  const whose = ps.chosen
    ? `the user's chosen shuttle${ps.choice?.chosen ? ` (chosen ${ps.choice.chosen})` : ""}`
    : ps.choice?.shuttle === "later"
      ? `the template's shuttle (the user chose "decide later")`
      : "the template's shuttle (the user has not recorded a choice)";
  const tile = ps.choice
    ? ps.tileHeld
      ? `the user says they hold a ${tileWords(ps)}, so no-tiles warnings do not apply to them`
      : "the user holds no tile yet"
    : "tile not recorded";
  return `${whose}; ${tile}; ${shuttleFacts(ps.id, ps.live, now, zone)}`;
}

/**
 * Readiness's sentence about the shuttle once every stage has passed, or undefined when there is
 * nothing to add to "Ready". Calm for a reserved shuttle; never a no-tiles warning with a tile held.
 */
export function readinessShuttleWords(ps: ProjectShuttle, now: Date): string | undefined {
  const s = ps.live.value;
  if (ps.live.source === "none") return undefined;
  if (s.state !== "open")
    return `${ps.id} ${shuttleWords(s, now)}: a project cannot be submitted to it now`;
  if (ps.tileHeld) return undefined;
  if (isFull(s))
    return `${ps.id} is full (all ${s.tilesTotal} tiles taken); a project without a tile on it cannot be added. If you hold one (a prepurchase or a workshop coupon), record it with /shuttle`;
  if (isReservedNow(s)) {
    const name = reservedFor(s);
    const release = releaseAt(s);
    const held = s.tilesHeld ?? 0;
    const what =
      s.tilesLeft === 0 && held > 0
        ? `has no tiles for the public; ${held} are held for ${name ?? "reservations"}`
        : `is reserved${name ? ` for ${name}` : ""}`;
    return `${ps.id} ${what}${release ? `; unused tiles are released ${when(release, now, { short: true })}` : `; see ${shuttlePageWords(ps.id)} for its reservations`}`;
  }
  if (s.tilesLeft === 0)
    return `${ps.id} has no tiles available to the public now; tiles may be held for workshops`;
  return undefined;
}

/**
 * For the model, outside a project: a template's open shuttles with exact facts, most useful first
 * (shuttleFacts each), or that none is open and the next one coming.
 */
export function templateShuttleFacts(t: Template, live: TemplateLive, now: Date): string {
  const dated = { ...live.openAsOf };
  const open = live.open.map((s) => shuttleFacts(s.id, { value: s, ...dated }, now));
  const next = live.next
    ? `; next: ${shuttleFacts(live.next.id, { value: live.next, ...dated }, now)}`
    : "";
  const none = newcomerWords(t.pin.pdk, live, now)
    ? "; none has a tile available to the public: a person without a tile cannot submit to any of them now"
    : "";
  const list = open.length
    ? `open on ${t.pin.pdk} (most useful for a newcomer first): ${open.join(" | ")}${none}`
    : `no shuttle open on ${t.pin.pdk}`;
  return `workflows name ${t.pin.shuttle}; ${list}${next}`;
}

/**
 * A template's open shuttles in one line, the user's time alone, for lists without room for a card
 * (`tapeloop new --help`, RPC's template list): "open on sky130A, closing in 4 days, Tuesday 1
 * December, 04:00 SGT: ttsky26e 89 tiles available, 65 more held for reservations; ttsky26d full:
 * all 512 tiles taken".
 */
export function openShuttlesBrief(t: Template, live: TemplateLive, now: Date): string {
  const w = openShuttleWords(t.pin.pdk, live, now, { short: true });
  const lead = w.heading.replace(/^Open/, "open").replace(/^No shuttle is open/, "no shuttle open");
  if (w.entries.length === 0) return lead;
  const list = `${lead} ${w.entries.map((e) => `${e.id} ${e.text}`).join("; ")}`;
  return w.newcomer ? `${list}. ${w.newcomer}` : list;
}
