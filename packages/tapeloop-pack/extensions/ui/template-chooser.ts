// Template chooser shown by /new-project in TUI mode: one card per registry template, as an
// overlay. Other modes use ctx.ui.select instead (see extensions/core/new-project.ts).

import { truncateToWidth, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { shuttleBadge, shuttleOpen, type Template } from "@tapeloop/shared";
import { box, type Frame, frameChars, MIN_BOX_WIDTH } from "./box.ts";
import { detectCaps } from "./caps.ts";
import { readUiSettings } from "./settings.ts";

/** The theme calls the chooser uses. Pi's Theme satisfies it. */
export interface CardTheme {
  fg(color: "accent" | "dim" | "muted" | "text", text: string): string;
  bold(text: string): string;
}

/** The keybinding check the chooser uses. Pi's KeybindingsManager satisfies it. */
export interface CardKeys {
  matches(
    data: string,
    action: "tui.select.up" | "tui.select.down" | "tui.select.confirm" | "tui.select.cancel",
  ): boolean;
}

export const CHOOSER_TITLE = "Choose a Tiny Tapeout template";
export const CHOOSER_HINT = "up/down move · number jumps · enter chooses · esc cancels";

function pad(text: string, width: number): string {
  const cut = truncateToWidth(text, width, "…");
  return cut + " ".repeat(Math.max(0, width - visibleWidth(cut)));
}

/** The chooser's frame: the terminal's glyph set and the `ui.corners` setting. */
export function chooserFrame(): Frame {
  return frameChars({ ...detectCaps(), corners: readUiSettings().corners });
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
  frame: Frame = chooserFrame(),
): string[] {
  const border = (s: string) => (selected ? theme.fg("accent", s) : theme.fg("dim", s));
  const inner = Math.max(1, width - 4);
  const facts = `PDK ${t.pin.pdk} · ${t.kind} · shuttle ${t.pin.shuttle}`;
  // Whether the shuttle is open, as recorded with its date: never a reason to refuse the template.
  const status = t.pin.shuttleStatus;
  const open = shuttleOpen(status);
  const shuttleLine = `Shuttle ${shuttleBadge(status)} (checked ${status.checked})`;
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

/** The whole chooser at a given width. Every line fits within width. */
export function renderChooser(
  templates: readonly Template[],
  selected: number,
  width: number,
  theme: CardTheme,
  frame: Frame = chooserFrame(),
): string[] {
  if (width < 24) {
    // Too narrow for boxes: a plain numbered list.
    return [
      truncateToWidth(theme.bold(CHOOSER_TITLE), width, "…"),
      ...templates.map((t, i) =>
        truncateToWidth(`${i === selected ? ">" : " "} ${i + 1} ${t.id}`, width, "…"),
      ),
    ];
  }
  const lines = [truncateToWidth(theme.bold(theme.fg("accent", CHOOSER_TITLE)), width, "…"), ""];
  templates.forEach((t, i) => {
    lines.push(...renderCard(t, i, i === selected, width, theme, frame));
  });
  lines.push(truncateToWidth(theme.fg("dim", CHOOSER_HINT), width, "…"));
  return lines;
}

/** A ctx.ui.custom() component. done() receives the chosen template, or undefined on cancel. */
export function createTemplateChooser(
  templates: readonly Template[],
  theme: CardTheme,
  keys: CardKeys,
  done: (choice: Template | undefined) => void,
  requestRender: () => void,
  frame: Frame = chooserFrame(),
) {
  let selected = 0;
  let cache: { width: number; lines: string[] } | undefined;
  const move = (to: number) => {
    selected = (to + templates.length) % templates.length;
    cache = undefined;
    requestRender();
  };
  return {
    render(width: number): string[] {
      if (cache?.width !== width)
        cache = { width, lines: renderChooser(templates, selected, width, theme, frame) };
      return cache.lines;
    },
    handleInput(data: string): void {
      if (keys.matches(data, "tui.select.up")) move(selected - 1);
      else if (keys.matches(data, "tui.select.down")) move(selected + 1);
      else if (keys.matches(data, "tui.select.confirm")) done(templates[selected]);
      else if (keys.matches(data, "tui.select.cancel")) done(undefined);
      else if (/^[1-9]$/.test(data) && Number(data) <= templates.length) move(Number(data) - 1);
    },
    invalidate(): void {
      cache = undefined;
    },
    get selectedIndex(): number {
      return selected;
    },
  };
}
