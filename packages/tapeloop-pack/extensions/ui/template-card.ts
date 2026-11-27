// A template's card: the box the new-project form (project-form.ts) shows for the highlighted
// template, with its PDK, kind, shuttle, the shuttle's status as last read from Tiny Tapeout
// (ADR 0011: "closes in 3 days", "as of 27 November" when not fresh), a newer shuttle in the
// series, a template that moved upstream, and its summary. RPC mode lists the templates with
// ctx.ui.select instead (extensions/core/new-project.ts).

import { truncateToWidth, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import {
  asOfWords,
  isFull,
  liveNow,
  newerLine,
  shuttleWords,
  type Template,
  templateLive,
  warnAtCreation,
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

/**
 * A card's fact lines. Whether the shuttle is open never makes a template unchoosable, but a closed
 * or full one is said first, in the warning colour, before the user commits to it (ADR 0011).
 */
export function cardFacts(t: Template, now: Date = liveNow()) {
  const live = templateLive(t, now);
  const s = live.shuttle;
  const asOf = asOfWords(s, now);
  const dated = (text: string) => (asOf ? `${text} · ${asOf}` : text);
  const said = (short: boolean) => {
    const words = shuttleWords(s.value, now, { short });
    if (s.value.state === "closed")
      return `Shuttle ${words}: a project made now cannot be submitted to it`;
    if (isFull(s.value))
      return `Shuttle ${t.pin.shuttle} ${words}: no tiles are left for a new project`;
    return `Shuttle ${words}`;
  };
  return {
    facts: `PDK ${t.pin.pdk} · ${t.kind} · shuttle ${t.pin.shuttle}`,
    /** In the user's time with UTC beside it. */
    shuttleLine: dated(said(false)),
    /** The user's time alone, where there is no room for both. */
    shuttleShort: dated(said(true)),
    tone: (warnAtCreation(s.value) ? "warning" : s.value.state === "open" ? "muted" : "text") as
      | "warning"
      | "muted"
      | "text",
    newer: newerLine(t.pin.pdk, live.newer, now),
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
 * One card: a box with the label, PDK, kind and shuttle, the shuttle's status, and the one-line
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
  /** Where rows are short: leave out the summary (1), then the newer shuttle (2), then the moved line (3). */
  compact: 0 | 1 | 2 | 3 = 0,
): string[] {
  const border = (s: string) => (selected ? theme.fg("accent", s) : theme.fg("dim", s));
  const inner = Math.max(1, width - 4);
  const { facts, shuttleLine, shuttleShort, tone, newer, moved } = cardFacts(t);
  const wrap = (text: string, color: "muted" | "text" | "warning" | "dim") =>
    wrapTextWithAnsi(text, inner).map((l) => theme.fg(color, pad(l, inner)));
  // UTC beside the user's time when both fit in two rows; else the user's time alone.
  const shuttle = wrapTextWithAnsi(shuttleLine, inner).length <= 2 ? shuttleLine : shuttleShort;
  const body = [
    theme.fg("muted", pad(facts, inner)),
    ...wrap(shuttle, tone),
    ...(newer && compact < 2 ? wrap(newer, tone === "warning" ? "text" : "dim") : []),
    ...(moved && compact < 3 ? wrap(moved, "dim") : []),
    ...(compact < 1 ? wrapTextWithAnsi(t.summary, inner).map((l) => pad(l, inner)) : []),
  ];
  return box({
    frame,
    width: Math.max(MIN_BOX_WIDTH, width),
    title: `${index + 1}  ${t.label}`,
    rows: body,
    border,
    titleStyle: (s) => (selected ? theme.bold(theme.fg("accent", s)) : theme.fg("accent", s)),
  });
}
