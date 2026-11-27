/**
 * How live information is said (ADR 0011): plain words for people ("closes in 3 days", "closed on
 * 30 November", "not open yet, expected March 2027"), exact dates for the model, and "as of 27
 * November" whenever a value is not fresh. Dates are UTC, as Tiny Tapeout gives its deadlines.
 */
import type { Template } from "../templates.js";
import { closingMs, type Dated, type LiveShuttle, type TemplateLive } from "./live.js";

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

const utcDay = (ms: number) => Math.floor(ms / 86_400_000);

/** "30 November", with the year when it is not this year's. */
export function dayMonth(isoOrDay: string, now: Date): string {
  const d = new Date(/T/.test(isoOrDay) ? isoOrDay : `${isoOrDay}T12:00:00Z`);
  const year = d.getUTCFullYear() === now.getUTCFullYear() ? "" : ` ${d.getUTCFullYear()}`;
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}${year}`;
}

/** "20:00 UTC" for an instant; nothing for a day without a time. */
function timeOf(closesAt: string): string {
  if (!/T/.test(closesAt)) return "";
  const d = new Date(closesAt);
  return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")} UTC`;
}

/** Whole days until a shuttle closes, by UTC calendar day (0 on its last day). */
export function daysLeft(closesAt: string, now: Date): number {
  return utcDay(closingMs(closesAt)) - utcDay(now.getTime());
}

export interface WordsOptions {
  /** Leave out the time and the tiles, for narrow places. */
  short?: boolean;
}

/**
 * The shuttle's state in a few words, without its id: "closes in 3 days (30 November, 20:00 UTC)",
 * "closes today (20:00 UTC)", "closed on 30 November", "not open yet, expected March 2027".
 */
export function shuttleWords(s: LiveShuttle, now: Date, options: WordsOptions = {}): string {
  switch (s.state) {
    case "open": {
      if (!s.closesAt) return "open";
      const n = daysLeft(s.closesAt, now);
      const time = options.short ? "" : timeOf(s.closesAt);
      const when =
        n <= 0
          ? `closes today${time ? ` (${time})` : ""}`
          : `${n === 1 ? "closes tomorrow" : `closes in ${n} days`} (${dayMonth(s.closesAt, now)}${time ? `, ${time}` : ""})`;
      const extra = options.short
        ? []
        : [s.tilesLeft === 0 ? "no tiles left" : "", s.reserved ? "reserved for now" : ""].filter(
            Boolean,
          );
      return [when, ...extra].join(", ");
    }
    case "closed":
      return s.closesAt ? `closed on ${dayMonth(s.closesAt, now)}` : "closed";
    case "future":
      return `not open yet, expected ${s.deadline ?? "at a date not given yet"}`;
    default:
      return "not listed by Tiny Tapeout";
  }
}

/** "as of 27 November" for a value that is not fresh; "" for a fresh one. */
export function asOfWords(d: Dated<unknown>, now: Date): string {
  return d.fresh ? "" : `as of ${dayMonth(d.asOf, now)}`;
}

/** True when a project made now can still be submitted to the shuttle. */
export function canSubmit(s: LiveShuttle): boolean {
  return s.state === "open";
}

/** "Shuttle ttsky26d closes in 3 days (30 November, 20:00 UTC)", with "as of" when not fresh. */
export function shuttleLine(
  id: string,
  d: Dated<LiveShuttle>,
  now: Date,
  options: WordsOptions = {},
): string {
  const asOf = asOfWords(d, now);
  return `Shuttle ${id} ${shuttleWords(d.value, now, options)}${asOf ? ` · ${asOf}` : ""}`;
}

/** Later shuttles in the series: "ttsky26e, closes in 3 days (30 November), 89 tiles left". */
export function newerWords(newer: readonly LiveShuttle[], now: Date): string {
  return newer
    .map((s) => {
      const tiles = s.tilesLeft === undefined ? "" : `, ${s.tilesLeft} tiles left`;
      return `${s.id}, ${shuttleWords(s, now, { short: true })}${tiles}`;
    })
    .join("; ");
}

/** The one sentence about a moved template (ADR 0011). */
export function movedTemplateWords(t: Template, live: TemplateLive): string | undefined {
  const head = live.head;
  if (!head?.value.moved) return undefined;
  return `The ${t.id} template has a newer version upstream (${head.value.sha.slice(0, 7)}; this TapeLoop was tested with ${t.pin.commit.slice(0, 7)}). New projects still use the tested version; update TapeLoop to get the new one.`;
}

/** For the model: exact and dated, with no words a person would have to interpret. */
export function shuttleFacts(id: string, d: Dated<LiveShuttle>, now: Date): string {
  const s = d.value;
  const when =
    s.state === "open" && s.closesAt
      ? `open, closes ${/T/.test(s.closesAt) ? `${s.closesAt.slice(0, 16).replace("T", " ")} UTC` : s.closesAt} (${daysLeft(s.closesAt, now)} days left)${s.tilesLeft === undefined ? "" : `, ${s.tilesLeft} tiles left`}${s.reserved ? ", reserved" : ""}`
      : s.state === "closed"
        ? `closed${s.closesAt ? ` on ${s.closesAt.slice(0, 10)}` : ""}`
        : s.state === "future"
          ? `not open yet, estimated ${s.deadline ?? "(no estimate)"}`
          : "not listed by Tiny Tapeout";
  const from =
    d.source === "recorded"
      ? `as recorded on ${d.asOf.slice(0, 10)} (upstream not read)`
      : `read ${d.asOf.slice(0, 10)}${d.fresh ? "" : " (not read since)"}`;
  return `${id} ${when}; ${from}`;
}
