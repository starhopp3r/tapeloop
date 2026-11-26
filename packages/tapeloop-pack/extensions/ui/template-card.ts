// A template's card: the box the new-project form (project-form.ts) shows for the highlighted
// template, with its PDK, kind, shuttle, the shuttle's status and its summary. RPC mode lists the
// templates with ctx.ui.select instead (extensions/core/new-project.ts).

import { truncateToWidth, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { shuttleBadge, shuttleOpen, type Template } from "@tapeloop/shared";
import { box, boxNeed, type Frame, frameChars, MIN_BOX_WIDTH } from "./box.ts";
import { detectCaps, type UiCaps } from "./caps.ts";
import type { PanelTheme } from "./panel.ts";
import { readUiSettings } from "./settings.ts";

/** The theme calls a card uses. Pi's Theme satisfies it. */
export interface CardTheme extends PanelTheme {
  fg(color: "accent" | "dim" | "muted" | "text", text: string): string;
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

/** A card's two fact lines. Whether the shuttle is open never makes a template unchoosable. */
function cardFacts(t: Template) {
  const status = t.pin.shuttleStatus;
  return {
    facts: `PDK ${t.pin.pdk} · ${t.kind} · shuttle ${t.pin.shuttle}`,
    shuttleLine: `Shuttle ${shuttleBadge(status)} (checked ${status.checked})`,
    open: shuttleOpen(status),
  };
}

/** The content width the cards need to show their title and fact lines without cutting. */
export function cardNeed(templates: readonly Template[]): number {
  return Math.max(
    ...templates.map((t, i) => {
      const { facts, shuttleLine } = cardFacts(t);
      return boxNeed(`${i + 1}  ${t.label}`, undefined, [facts, shuttleLine]);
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
): string[] {
  const border = (s: string) => (selected ? theme.fg("accent", s) : theme.fg("dim", s));
  const inner = Math.max(1, width - 4);
  const { facts, shuttleLine, open } = cardFacts(t);
  const body = [
    theme.fg("muted", pad(facts, inner)),
    open ? theme.fg("muted", pad(shuttleLine, inner)) : theme.fg("text", pad(shuttleLine, inner)),
    ...wrapTextWithAnsi(t.summary, inner).map((l) => pad(l, inner)),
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
