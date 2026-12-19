/**
 * Whether a template's shuttle is open for submission, as https://tinytapeout.com/chips/ lists it.
 *
 * The page has three tables: "Open for Submission" (run, launched, closes, …), "Future Chips" (run,
 * submission deadline as an estimate such as "March 2027", …) and "Past Chips" (run, launched,
 * closed, …). Each template's status is recorded in data/versions.json with the date it was
 * checked (`shuttleStatus`), shown on the template cards of the new-project form, by tt_status and at readiness, and
 * compared with the page by `tapeloop doctor --check-pins`. TapeLoop never blocks creating a project
 * on it.
 */

export const CHIPS_URL = "https://tinytapeout.com/chips/";

export type ShuttleState = "open" | "future" | "closed" | "unlisted";

export interface ShuttleStatus {
  state: ShuttleState;
  /** open: the closing date; closed: the date it closed (YYYY-MM-DD). */
  closes?: string;
  /** future: the page's estimated submission deadline, as written ("March 2027"). */
  deadline?: string;
  /** open: one of the page's notes on the run says it is reserved. */
  reserved?: boolean;
  /** open: the marks after the run's name and the page's footnote for each (ShuttleNote). */
  notes?: ShuttleNote[];
  /** When this status was read from the page (YYYY-MM-DD). */
  checked: string;
}

const strip = (s: string) =>
  s
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .trim();

/**
 * A note the chips page gives on an open run: a mark after the run's name (today "†") and the
 * footnote under the table that starts with the same mark ("† Currently reserved for ArtScience
 * Museum Singapore. Unused tiles will be made available two days before the deadline."). Read
 * generally, so a new mark, a second note or a second reservation needs no code change. Fetched
 * text is data: plain text only, cleaned (cleanText) and cut to NOTE_MAX characters.
 */
export interface ShuttleNote {
  /** The mark after the run's name, as the page writes it. */
  mark: string;
  /** The footnote, plain text as written without its mark; "" when the page gives none. */
  text: string;
  /** The name after "reserved for", as written, when it reads as a name (NAME_MAX characters at most). */
  reservedFor?: string;
  /** "<n> days (or hours) before the deadline": when unused reserved tiles are released. */
  releaseBefore?: { amount: number; unit: "day" | "hour" };
}

/** The longest footnote kept, in characters. */
export const NOTE_MAX = 240;
/** The longest name kept from "reserved for <name>", in characters. */
export const NAME_MAX = 80;

const ENTITY: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  rsquo: "’",
  lsquo: "‘",
  rdquo: "”",
  ldquo: "“",
  ndash: "–",
  mdash: "—",
  dagger: "†",
  Dagger: "‡",
  sect: "§",
  para: "¶",
  hellip: "…",
};

/**
 * Fetched markup as plain text: tags removed, entities decoded, control and format characters
 * (bidirectional overrides among them) removed, whitespace collapsed, at most `max` characters.
 */
export function cleanText(html: string, max = NOTE_MAX): string {
  const text = html
    .replace(/<[^>]*>/g, " ")
    .replace(/&#x([0-9a-f]{1,6});/gi, (_, h: string) => safeChar(Number.parseInt(h, 16)))
    .replace(/&#(\d{1,7});/g, (_, d: string) => safeChar(Number(d)))
    .replace(/&([a-z]+);/gi, (m, n: string) => ENTITY[n] ?? ENTITY[n.toLowerCase()] ?? m)
    .replace(/[\p{Cc}\p{Cf}\p{Co}\p{Cn}]/gu, " ")
    .replace(/[<>]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > max / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

function safeChar(code: number): string {
  return Number.isInteger(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : " ";
}

/** A mark: one to three characters that are not letters, digits, spaces or plain punctuation. */
const MARK = /^[^\p{L}\p{N}\s<>&"'()[\].,:;!?/\\-]{1,3}$/u;
const NAME = /^[\p{L}\p{N}][\p{L}\p{M}\p{N} .,'’&()/+–-]*$/u;
const NUMBER_WORDS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
};

/** The facts a footnote's words give, when they are there: for whom, and when unused tiles go. */
export function readNote(mark: string, text: string): ShuttleNote {
  const note: ShuttleNote = { mark, text };
  const who = /\breserved for (.+?)(?:\.(?:\s|$)|;|$)/i.exec(text)?.[1]?.trim();
  if (who && who.length <= NAME_MAX && NAME.test(who)) note.reservedFor = who;
  const when =
    /\b(\d{1,3}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen)\s+(days?|hours?)\s+before the (?:submission )?deadline\b/i.exec(
      text,
    );
  if (when && /\b(unused|available|released?)\b/i.test(text)) {
    const word = (when[1] as string).toLowerCase();
    const amount = NUMBER_WORDS[word] ?? Number(word);
    const unit = (when[2] as string).toLowerCase().startsWith("day") ? "day" : "hour";
    if (amount > 0 && amount <= (unit === "day" ? 60 : 72 * 24))
      note.releaseBefore = { amount, unit };
  }
  return note;
}

/** True when a note says the run is reserved. */
export function noteReserves(n: ShuttleNote): boolean {
  return n.reservedFor !== undefined || /\breserved\b/i.test(n.text);
}

/**
 * The footnotes after the open table, before the next heading: each paragraph that starts with a
 * mark, by mark.
 */
function footnotesAfter(html: string, id: string): Map<string, string> {
  const out = new Map<string, string>();
  const at = html.indexOf(`id="${id}"`);
  if (at === -1) return out;
  const end = html.indexOf("</table>", at);
  if (end === -1) return out;
  const rest = html.slice(end);
  const next = rest.search(/<h[1-6][\s>]/i);
  const region = next === -1 ? rest : rest.slice(0, next);
  for (const m of region.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)) {
    const text = cleanText(m[1] as string, NOTE_MAX + 8);
    const lead = /^(\S{1,3})\s+(\S[\s\S]*)$/u.exec(text);
    if (!lead || !MARK.test(lead[1] as string)) continue;
    const mark = lead[1] as string;
    if (!out.has(mark)) out.set(mark, cleanText(lead[2] as string));
  }
  return out;
}

/** The marks after a run's name ("†", "†‡"): known footnote marks first, longest first. */
function marksOf(rest: string, known: readonly string[]): string[] {
  const out: string[] = [];
  let s = rest.replace(/\s+/g, "");
  const byLength = [...known].sort((a, b) => b.length - a.length);
  while (s.length > 0) {
    const k = byLength.find((m) => s.startsWith(m));
    const mark = k ?? ([...s][0] as string);
    if (MARK.test(mark)) out.push(mark);
    s = s.slice(mark.length);
  }
  return [...new Set(out)];
}

/** The rows of the first table after the heading with this id: each row's cells as text. */
function tableAfter(html: string, id: string): string[][] {
  const at = html.indexOf(`id="${id}"`);
  if (at === -1) return [];
  const start = html.indexOf("<tbody>", at);
  const end = html.indexOf("</tbody>", start);
  if (start === -1 || end === -1) return [];
  const body = html.slice(start, end);
  return [...body.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map((row) =>
    [...(row[1] as string).matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((c) => c[1] as string),
  );
}

/** Every run the page lists, by its lower-case id ("ttsky26d"), without the checked date. */
export function parseChipsPage(html: string): Map<string, Omit<ShuttleStatus, "checked">> {
  const out = new Map<string, Omit<ShuttleStatus, "checked">>();
  for (const cells of tableAfter(html, "past-chips")) {
    const run = strip(cells[0] ?? "").toLowerCase();
    if (run) out.set(run, { state: "closed", closes: strip(cells[2] ?? "") });
  }
  for (const cells of tableAfter(html, "future-chips")) {
    const run = strip(cells[0] ?? "").toLowerCase();
    if (run) out.set(run, { state: "future", deadline: strip(cells[1] ?? "") });
  }
  const footnotes = footnotesAfter(html, "open-for-submission");
  for (const cells of tableAfter(html, "open-for-submission")) {
    const first = cleanText(cells[0] ?? "", 80);
    const name = /^[A-Za-z0-9]+/.exec(first)?.[0] ?? "";
    const run = name.toLowerCase();
    if (!run) continue;
    const notes = marksOf(first.slice(name.length), [...footnotes.keys()]).map((mark) =>
      readNote(mark, footnotes.get(mark) ?? ""),
    );
    out.set(run, {
      state: "open",
      closes: strip(cells[2] ?? ""),
      ...(notes.some(noteReserves) ? { reserved: true } : {}),
      ...(notes.length > 0 ? { notes } : {}),
    });
  }
  return out;
}

/** The status of one shuttle on the page; "unlisted" when the page does not name it. */
export function shuttleStatusFrom(html: string, shuttle: string, checked: string): ShuttleStatus {
  const found = parseChipsPage(html).get(shuttle.toLowerCase());
  return found ? { ...found, checked } : { state: "unlisted", checked };
}

const day = (d: Date) => d.toISOString().slice(0, 10);

/** True when the shuttle is open on the given day by its recorded closing date. */
export function shuttleOpen(status: ShuttleStatus, today: Date = new Date()): boolean {
  return status.state === "open" && (!status.closes || status.closes >= day(today));
}

/**
 * One sentence for a person: "ttsky26d is open until 2026-11-30 (checked 2026-11-25)", or plainly
 * that it is not open. A recorded open run whose closing date has passed reads as closed.
 */
export function describeShuttle(
  shuttle: string,
  status: ShuttleStatus,
  today: Date = new Date(),
): string {
  const checked = `checked ${status.checked} on tinytapeout.com/chips`;
  switch (status.state) {
    case "open":
      if (!shuttleOpen(status, today))
        return `${shuttle} closed on ${status.closes} by its recorded closing date (${checked})`;
      return `${shuttle} is open until ${status.closes ?? "a date the page did not give"}${status.reserved ? ", reserved for now (the page marks it)" : ""} (${checked})`;
    case "future":
      return `${shuttle} is not open yet: listed under Future Chips with an estimated deadline of ${status.deadline ?? "no date"} (${checked})`;
    case "closed":
      return `${shuttle} is not open: it closed on ${status.closes} (${checked})`;
    default:
      return `${shuttle} is not listed on tinytapeout.com/chips (${checked})`;
  }
}

/** A short form for a card: "open until 2026-11-30", "not open yet (March 2027)", "closed". */
export function shuttleBadge(status: ShuttleStatus, today: Date = new Date()): string {
  if (shuttleOpen(status, today)) return status.closes ? `open until ${status.closes}` : "open";
  if (status.state === "future")
    return status.deadline ? `not open yet (${status.deadline})` : "not open yet";
  if (status.state === "open" || status.state === "closed") return "closed";
  return "not listed";
}
