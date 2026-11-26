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
  /** open: the page marks the run reserved (†). */
  reserved?: boolean;
  /** When this status was read from the page (YYYY-MM-DD). */
  checked: string;
}

const strip = (s: string) =>
  s
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .trim();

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
  for (const cells of tableAfter(html, "open-for-submission")) {
    const first = cells[0] ?? "";
    const run = strip(first).replace(/†/g, "").trim().toLowerCase();
    if (!run) continue;
    out.set(run, {
      state: "open",
      closes: strip(cells[2] ?? ""),
      ...(first.includes("†") ? { reserved: true } : {}),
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
  if (shuttleOpen(status, today)) return `open until ${status.closes}`;
  if (status.state === "future") return `not open yet (${status.deadline})`;
  if (status.state === "open" || status.state === "closed") return "closed";
  return "not listed";
}
