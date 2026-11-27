/**
 * How live information is said (ADR 0011, amended 2026-11-27): plain words for people in their own
 * time zone, named, with UTC beside it where there is room ("closes in 4 days, Tuesday 1 December,
 * 04:00 SGT (30 November, 20:00 UTC)"); what matters first ("Shuttle ttsky26d is full (closes 1
 * December)"); days left counted from the user's local date; "as of 27 November" whenever a value
 * is not fresh. The model gets both times, labelled (shuttleFacts).
 */
import type { Template } from "../templates.js";
import { closingMs, type Dated, type LiveShuttle, liveZone, type TemplateLive } from "./live.js";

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

/** True when the shuttle is open but Tiny Tapeout counts no tiles left. */
export function isFull(s: LiveShuttle): boolean {
  return s.state === "open" && s.tilesLeft === 0;
}

/** True when the shuttle is open (readiness: a project may already hold a tile on it). */
export function canSubmit(s: LiveShuttle): boolean {
  return s.state === "open";
}

/** True when TapeLoop warns before a project is created from the template: closed or full. */
export function warnAtCreation(s: LiveShuttle): boolean {
  return s.state === "closed" || isFull(s);
}

export interface WordsOptions {
  /** Leave out the UTC time, where there is no room for both. */
  short?: boolean;
  zone?: string;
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
 * The shuttle's state in a few words, without its id, what matters first: "is full (closes 1
 * December)", "closes in 4 days, Tuesday 1 December, 04:00 SGT (30 November, 20:00 UTC)", "closes
 * today, 04:00 SGT (20:00 UTC)", "closed on 1 December", "not open yet, expected March 2027".
 */
export function shuttleWords(s: LiveShuttle, now: Date, options: WordsOptions = {}): string {
  const zone = options.zone ?? liveZone();
  switch (s.state) {
    case "open": {
      if (!s.closesAt) return isFull(s) ? "is full" : "open";
      if (isFull(s)) return `is full (closes ${dayMonth(s.closesAt, now, zone)})`;
      const n = daysLeft(s.closesAt, now, zone);
      const reserved = s.reserved && !options.short ? ", reserved for now" : "";
      if (n <= 0) {
        if (!hasTime(s.closesAt)) return `closes today${reserved}`;
        const ms = Date.parse(s.closesAt);
        const name = zoneName(ms, zone);
        const utc = name === "UTC" || options.short ? "" : ` (${parts(ms, "UTC").time} UTC)`;
        return `closes today, ${parts(ms, zone).time} ${name}${utc}${reserved}`;
      }
      const lead = n === 1 ? "closes tomorrow" : `closes in ${n} days`;
      return `${lead}, ${when(s.closesAt, now, { ...options, zone })}${reserved}`;
    }
    case "closed":
      return s.closesAt ? `closed on ${dayMonth(s.closesAt, now, zone)}` : "closed";
    case "future":
      return `not open yet, expected ${s.deadline ?? "at a date not given yet"}`;
    default:
      return "not listed by Tiny Tapeout";
  }
}

/** "as of 27 November" for a value that is not fresh; "" for a fresh one. */
export function asOfWords(d: Dated<unknown>, now: Date, zone: string = liveZone()): string {
  return d.fresh ? "" : `as of ${dayMonth(d.asOf, now, zone)}`;
}

/** "Shuttle ttsky26d closes in 4 days, …", with "as of" when not fresh. */
export function shuttleLine(
  id: string,
  d: Dated<LiveShuttle>,
  now: Date,
  options: WordsOptions = {},
): string {
  const asOf = asOfWords(d, now, options.zone);
  return `Shuttle ${id} ${shuttleWords(d.value, now, options)}${asOf ? ` · ${asOf}` : ""}`;
}

/**
 * Later shuttles on the same PDK, said as facts and nothing more: "ttsky26e, 89 tiles left, closes
 * in 4 days, Tuesday 1 December, 04:00 SGT". Tiny Tapeout's documentation does not say a project
 * from the tested template may go to another shuttle, so nothing here suggests it.
 */
export function newerWords(
  newer: readonly LiveShuttle[],
  now: Date,
  options: WordsOptions = {},
): string {
  return newer
    .map((s) => {
      if (s.state !== "open") return `${s.id}, ${shuttleWords(s, now, options)}`;
      const tiles = s.tilesLeft === undefined ? "" : `, ${s.tilesLeft} tiles left`;
      return `${s.id}${tiles}, ${shuttleWords(s, now, { short: true, ...options })}`;
    })
    .join("; ");
}

/** The line under a shuttle about later ones on the same PDK, or undefined. */
export function newerLine(
  pdk: string,
  newer: readonly LiveShuttle[],
  now: Date,
  options: WordsOptions = {},
): string | undefined {
  if (newer.length === 0) return undefined;
  const open = newer.every((s) => s.state === "open");
  return `${open ? "Also open" : "Next"} on ${pdk}: ${newerWords(newer, now, options)}`;
}

/** The one sentence about a moved template (ADR 0011). */
export function movedTemplateWords(t: Template, live: TemplateLive): string | undefined {
  const head = live.head;
  if (!head?.value.moved) return undefined;
  return `The ${t.id} template has a newer version upstream (${head.value.sha.slice(0, 7)}; this TapeLoop was tested with ${t.pin.commit.slice(0, 7)}). New projects still use the tested version; update TapeLoop to get the new one.`;
}

/** "2026-12-01 04:00" in a zone. */
function stamp(ms: number, zone: string): string {
  const p = parts(ms, zone);
  return `${p.date} ${p.time}`;
}

/**
 * For the model: exact, with the user's local time and UTC both given and labelled, so they are
 * never mixed up, and where the values came from.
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
    let time: string;
    if (hasTime(s.closesAt)) {
      const ms = Date.parse(s.closesAt);
      time = `${verb} ${stamp(ms, zone)} ${zoneName(ms, zone)} user's local time (${zone}, UTC${offsetOf(ms, zone)}) = ${stamp(ms, "UTC")} UTC`;
    } else {
      time = `${verb} ${s.closesAt} (Tiny Tapeout's date, no time given)`;
    }
    const tiles = isFull(s)
      ? ", full (0 tiles left)"
      : s.tilesLeft === undefined
        ? ""
        : ` (${s.tilesLeft} tiles left)`;
    state =
      s.state === "open"
        ? `open${tiles}${s.reserved ? ", reserved" : ""}; ${time}; ${daysLeft(s.closesAt, now, zone)} days left by the user's local date`
        : `closed; ${time}`;
  } else if (s.state === "future") {
    state = `not open yet, estimated ${s.deadline ?? "(no estimate)"}`;
  } else if (s.state === "closed") {
    state = "closed";
  } else {
    state = s.state === "open" ? "open" : "not listed by Tiny Tapeout";
  }
  const from =
    d.source === "recorded"
      ? `as recorded on ${d.asOf.slice(0, 10)} (upstream not read)`
      : `read ${d.asOf.slice(0, 10)}${d.fresh ? "" : " (not read since)"}`;
  return `${id} ${state}; ${from}`;
}
