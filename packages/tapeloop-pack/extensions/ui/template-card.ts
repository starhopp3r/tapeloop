// A template's card: the box the new-project form (project-form.ts) shows for the highlighted
// template, with its PDK and kind, then every shuttle the chips page shows as open for that PDK as
// last read from Tiny Tapeout (ADR 0011, amended 2026-11-27): most useful for a newcomer first
// (public tiles, then reserved, then none available), with its tiles, a reservation's name and
// release time in local time, and the closing time said once when they share it; "as of 27
// November" when not fresh. When none has a tile for the public, a line for a newcomer above them
// says so and what to do (ADR 0011, Amendments, 2026-12-05). Then the next shuttle when none open
// has public tiles, a template that moved upstream, and its summary. RPC mode lists the templates with ctx.ui.select instead
// (extensions/core/new-project.ts).

import { truncateToWidth, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import {
  liveNow,
  newcomerWords,
  type OpenEntry,
  openShuttleWords,
  shuttleGroups,
  shuttleWords,
  type Template,
  templateLive,
} from "@tapeloop/shared";
import { box, boxNeed, type Frame, frameChars, MIN_BOX_WIDTH } from "./box.ts";
import { detectCaps, type UiCaps } from "./caps.ts";
import type { PanelTheme } from "./panel.ts";
import { readUiSettings } from "./settings.ts";

/** The theme calls a card uses. Pi's Theme satisfies it. */
export interface CardTheme extends PanelTheme {
  fg(color: "accent" | "dim" | "muted" | "text" | "warning", text: string): string;
  bold(text: string): string;
}

function pad(text: string, width: number): string {
  const cut = truncateToWidth(text, width, "…");
  return cut + " ".repeat(Math.max(0, width - visibleWidth(cut)));
}

/** The terminal's capabilities with the `ui.corners` setting, for boxes drawn outside the ui extension. */
export function settingsCaps(settingsFile?: string): UiCaps {
  return { ...detectCaps(), corners: readUiSettings(settingsFile).corners };
}

/** The cards' frame: the terminal's glyph set and the `ui.corners` setting. */
export function cardFrame(): Frame {
  return frameChars(settingsCaps());
}

/** How far a card is shortened (renderCard): 0 whole, 7 one line. */
export type CardLevel = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7;

/** Every level, whole first. */
export const CARD_LEVELS: readonly CardLevel[] = [0, 1, 2, 3, 4, 5, 6, 7];

/** One open shuttle as a card row: "· ttgf26d reserved for …", its page and notes when kept. */
export function entryLine(e: OpenEntry, withPage = true): string {
  const page = withPage && e.page ? ` (see ${e.page})` : "";
  const notes = withPage && e.notes.length ? `; ${e.notes.join("; ")}` : "";
  return `· ${e.id} ${e.text}${page}${notes}`;
}

/**
 * A card's fact lines. Whether a shuttle is open never makes a template unchoosable. Nothing on
 * the card is a warning unless no shuttle is open for the PDK at all: a full or reserved shuttle
 * is said as what it is (ADR 0011, Amendments, 2026-11-27).
 */
export function cardFacts(t: Template, now: Date = liveNow()) {
  const live = templateLive(t, now);
  const words = openShuttleWords(t.pin.pdk, live, now);
  const short = openShuttleWords(t.pin.pdk, live, now, { short: true });
  const brief = openShuttleWords(t.pin.pdk, live, now, { short: true, brief: true });
  // The newcomer line names the next shuttle itself, so the next line is left out with it.
  const next =
    live.next && words.entries.length > 0 && !words.newcomer
      ? `Next on ${t.pin.pdk}: ${live.next.id}, ${shuttleWords(live.next, now)}`
      : undefined;
  const groups = (long: boolean) =>
    shuttleGroups(live.open, long).map((g) => ({
      text: `· ${g.ids.join(", ")}: ${g.text}`,
      rank: g.rank,
    }));
  const one =
    words.entries.length === 0
      ? words.heading
      : brief.newcomer
        ? `${live.open.length} open on ${t.pin.pdk}, no tile for the public now${live.next ? `; next ${live.next.id}${live.next.deadline ? `, ${live.next.deadline}` : ""}` : ""}`
        : `${live.open.length} open on ${t.pin.pdk}: ${shuttleGroups(live.open)
            .map((g) => `${g.ids.join(", ")} ${g.text}`)
            .join("; ")}`;
  return {
    facts: `PDK ${t.pin.pdk} · ${t.kind} · workflows name ${t.pin.shuttle}`,
    /** In the user's time with UTC beside it. */
    heading: words.heading,
    /** The user's time alone, where there is no room for both. */
    headingShort: short.heading,
    entries: words.entries,
    /** The heading and entries where rows are fewest: no release times, the closing in days. */
    headingBrief: brief.heading,
    entriesBrief: brief.entries,
    tone: (words.entries.length === 0 ? "warning" : "muted") as "warning" | "muted",
    /** The line for a newcomer when no open shuttle has a tile for the public (ADR 0011). */
    newcomer: words.newcomer,
    newcomerCompact: newcomerWords(t.pin.pdk, live, now, { compact: true }),
    /** One line per state, long ("no tiles for the public; 200 held …") or short. */
    groupsLong: groups(true),
    groupsShort: groups(false),
    /** Everything in one line, for the smallest card. */
    oneLine: one,
    next,
    moved: live.head?.value.moved
      ? `A newer ${t.id} template is upstream; new projects use the version this TapeLoop was tested with`
      : undefined,
  };
}

/**
 * Columns kept for a card's shuttle line, whatever it says now: the width the recorded line
 * ("Shuttle not open yet (March 2027) (checked 2026-11-27)") took before shuttle information was
 * live, so the form's panel keeps the size it had. Longer live lines wrap.
 */
export const SHUTTLE_LINE_COLUMNS = 55;

/**
 * The content width the cards need: their title, fact line and the shuttle line's allowance. The
 * live lines wrap, so fresh values never move the panel.
 */
export function cardNeed(templates: readonly Template[]): number {
  return Math.max(
    ...templates.map((t, i) => {
      const { facts } = cardFacts(t);
      return boxNeed(`${i + 1}  ${t.label}`, undefined, [facts, "x".repeat(SHUTTLE_LINE_COLUMNS)]);
    }),
  );
}

/**
 * One card: a box with the label, PDK and kind, the open shuttles for the PDK, and the one-line
 * summary. A selected card has its whole border, corners included, in the accent colour and its
 * title in bold; its shape is the same.
 */
export function renderCard(
  t: Template,
  index: number,
  selected: boolean,
  width: number,
  theme: CardTheme,
  frame: Frame = cardFrame(),
  /**
   * Where rows are short: leave out the summary (1), then the next shuttle and the moved line (2),
   * then the shuttles' page addresses and notes (3), then release times and the closing date (4:
   * the Shuttle step still says them); then one line per state instead of one per shuttle (5),
   * then without the fact line and the closing (6), then everything in one line (7). The open
   * shuttles are never left out, and the card is never dropped (ADR 0006, Amendments, 2026-12-05).
   */
  compact: CardLevel = 0,
): string[] {
  const border = (s: string) => (selected ? theme.fg("accent", s) : theme.fg("dim", s));
  const inner = Math.max(1, width - 4);
  const f = cardFacts(t);
  const { facts, heading, headingShort, tone, next, moved } = f;
  const entries = compact >= 4 ? f.entriesBrief : f.entries;
  const wrap = (text: string, color: "muted" | "text" | "warning" | "dim", indent = "") =>
    wrapTextWithAnsi(text, Math.max(1, inner - indent.length)).map((l, i) =>
      theme.fg(color, pad(`${i === 0 ? "" : indent}${l}`, inner)),
    );
  // UTC beside the user's time when the heading fits in two rows; else the user's time alone.
  const head =
    compact >= 4
      ? f.headingBrief
      : wrapTextWithAnsi(heading, inner).length <= 2
        ? heading
        : headingShort;
  const colour = (rank: number) => (rank <= 1 ? "muted" : rank === 2 ? "text" : "dim");
  const empty = f.entries.length === 0;
  let body: string[];
  if (compact >= 7) {
    body = [theme.fg(empty || f.newcomer ? "warning" : "muted", pad(f.oneLine, inner))];
  } else if (compact >= 5) {
    const newcomer = compact >= 6 ? f.newcomerCompact : f.newcomer;
    const groups = compact >= 6 ? f.groupsShort : f.groupsLong;
    body = [
      ...(compact < 6 ? [theme.fg("muted", pad(facts, inner))] : []),
      ...(newcomer ? wrap(newcomer, "warning") : []),
      ...(compact < 6 || empty ? wrap(head, tone) : []),
      ...groups.flatMap((g) => wrap(g.text, colour(g.rank), "  ")),
    ];
  } else {
    body = [
      theme.fg("muted", pad(facts, inner)),
      ...(f.newcomer ? wrap(f.newcomer, "warning") : []),
      ...wrap(head, tone),
      ...entries.flatMap((e) => wrap(entryLine(e, compact < 3), colour(e.rank), "  ")),
      ...(next && compact < 2 ? wrap(next, "dim") : []),
      ...(moved && compact < 2 ? wrap(moved, "dim") : []),
      ...(compact < 1 ? wrapTextWithAnsi(t.summary, inner).map((l) => pad(l, inner)) : []),
    ];
  }
  return box({
    frame,
    width: Math.max(MIN_BOX_WIDTH, width),
    title: `${index + 1}  ${t.label}`,
    rows: body,
    border,
    titleStyle: (s) => (selected ? theme.bold(theme.fg("accent", s)) : theme.fg("accent", s)),
  });
}
