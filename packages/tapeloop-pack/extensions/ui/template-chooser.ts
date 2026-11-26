// Template chooser shown by /new-project in TUI mode: one card per registry template, as an
// overlay in the shared panel (panel.ts). Other modes use ctx.ui.select instead (see
// extensions/core/new-project.ts).

import { truncateToWidth, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { shuttleBadge, shuttleOpen, type Template } from "@tapeloop/shared";
import { box, boxNeed, type Frame, frameChars, MIN_BOX_WIDTH } from "./box.ts";
import { detectCaps } from "./caps.ts";
import { firstThatFits, type PanelTheme, panel, stack, themeFill } from "./panel.ts";
import { readUiSettings } from "./settings.ts";

/** The theme calls the chooser uses. Pi's Theme satisfies it. */
export interface CardTheme extends PanelTheme {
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

/** The key hint, longest first: the first that fits is shown. */
function chooserHints(count: number): string[] {
  return [
    CHOOSER_HINT,
    `up/down · 1-${count} · enter chooses · esc cancels`,
    "enter chooses · esc cancels",
  ];
}

function pad(text: string, width: number): string {
  const cut = truncateToWidth(text, width, "…");
  return cut + " ".repeat(Math.max(0, width - visibleWidth(cut)));
}

/** The chooser's frame: the terminal's glyph set and the `ui.corners` setting. */
export function chooserFrame(): Frame {
  return frameChars({ ...detectCaps(), corners: readUiSettings().corners });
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

/** The content width the chooser needs to show its heading, key hint and cards without cutting. */
export function chooserNeed(templates: readonly Template[]): number {
  return Math.max(
    visibleWidth(CHOOSER_TITLE),
    visibleWidth(CHOOSER_HINT),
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
  frame: Frame = chooserFrame(),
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

/**
 * The chooser's content at a given width: the heading, the cards with the same gap between every
 * pair, and the key hint. Every line fits within width. With maxRows, only the cards around the
 * selected one that fit are shown, and the hint says which.
 */
export function renderChooser(
  templates: readonly Template[],
  selected: number,
  width: number,
  theme: CardTheme,
  frame: Frame = chooserFrame(),
  maxRows?: number,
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
  const cards = templates.map((t, i) => renderCard(t, i, i === selected, width, theme, frame));
  // Heading, blank, the stacked cards, blank, hint.
  const rowsFor = (a: number, b: number) => 4 + stack(cards.slice(a, b + 1)).length;
  let a = 0;
  let b = cards.length - 1;
  if (maxRows !== undefined && rowsFor(a, b) > maxRows) {
    // Grow a window from the selected card, below first, while it fits.
    a = b = Math.max(0, Math.min(cards.length - 1, selected));
    for (let grew = true; grew; ) {
      grew = false;
      if (b + 1 < cards.length && rowsFor(a, b + 1) <= maxRows) {
        b++;
        grew = true;
      }
      if (a > 0 && rowsFor(a - 1, b) <= maxRows) {
        a--;
        grew = true;
      }
    }
  }
  const shown = a > 0 || b < cards.length - 1 ? `${a + 1}-${b + 1} of ${cards.length} · ` : "";
  const hint = firstThatFits(
    chooserHints(templates.length).map((h) => `${shown}${h}`),
    width,
  );
  return [
    truncateToWidth(theme.bold(theme.fg("accent", CHOOSER_TITLE)), width, "…"),
    "",
    ...stack(cards.slice(a, b + 1)),
    "",
    truncateToWidth(theme.fg("dim", hint), width, "…"),
  ];
}

/** The chooser in its panel, `width` columns wide and at most maxRows tall. */
export function renderChooserPanel(
  templates: readonly Template[],
  selected: number,
  width: number,
  theme: CardTheme,
  frame: Frame = chooserFrame(),
  maxRows?: number,
): string[] {
  return panel(
    { width, need: chooserNeed(templates), maxRows, fill: themeFill(theme, detectCaps().color) },
    (inner) =>
      renderChooser(
        templates,
        selected,
        inner,
        theme,
        frame,
        maxRows === undefined ? undefined : maxRows - 2,
      ),
  );
}

/** A ctx.ui.custom() component. done() receives the chosen template, or undefined on cancel. */
export function createTemplateChooser(
  templates: readonly Template[],
  theme: CardTheme,
  keys: CardKeys,
  done: (choice: Template | undefined) => void,
  requestRender: () => void,
  frame: Frame = chooserFrame(),
  maxRows?: () => number | undefined,
) {
  let selected = 0;
  let cache: { width: number; rows: number | undefined; lines: string[] } | undefined;
  const move = (to: number) => {
    selected = (to + templates.length) % templates.length;
    cache = undefined;
    requestRender();
  };
  return {
    render(width: number): string[] {
      const rows = maxRows?.();
      if (cache?.width !== width || cache.rows !== rows)
        cache = {
          width,
          rows,
          lines: renderChooserPanel(templates, selected, width, theme, frame, rows),
        };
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
