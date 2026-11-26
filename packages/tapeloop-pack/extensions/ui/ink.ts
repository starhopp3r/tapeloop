// Theme colours for TapeLoop's components, honouring NO_COLOR. Components use theme tokens, so they
// follow whatever theme the user picked; with tapeloop-dark and tapeloop-light they match the mock.
// Pi itself ignores NO_COLOR, so only TapeLoop's own drawing goes plain.
import { stripTerminalSequences } from "@earendil-works/pi-tui";
import type { UiCaps } from "./caps.ts";
import { type Fill, type PanelTheme, themeFill } from "./panel.ts";

export type InkColor =
  | "accent"
  | "text"
  | "muted"
  | "dim"
  | "success"
  | "error"
  | "warning"
  | "border"
  | "borderMuted";

/** The part of Pi's Theme the components use. */
export interface ThemeLike extends PanelTheme {
  fg(color: InkColor, text: string): string;
  bold(text: string): string;
  italic(text: string): string;
  readonly appearance?: "dark" | "light";
}

export interface Ink {
  fg(color: InkColor, text: string): string;
  bold(text: string): string;
  italic(text: string): string;
  appearance: "dark" | "light";
  caps: UiCaps;
  /** Paints a panel row in the panel background (panel.ts); plain with colour off. */
  fill: Fill;
}

export function ink(theme: ThemeLike, caps: UiCaps): Ink {
  const plain = caps.color === "none";
  return {
    fg: (c, t) => (plain || t === "" ? t : theme.fg(c, t)),
    bold: (t) => (plain ? t : theme.bold(t)),
    italic: (t) => (plain ? t : theme.italic(t)),
    appearance: theme.appearance ?? "dark",
    caps,
    fill: themeFill(theme, caps.color),
  };
}

/** Width-preserving ASCII stand-ins for the characters TapeLoop's components draw. */
const ASCII: Record<string, string> = {
  "·": "-",
  "—": "-",
  "–": "-",
  "…": "~",
  "›": ">",
  "‹": "<",
  "↑": "^",
  "↓": "v",
  "←": "<",
  "→": ">",
  "✓": "v",
  "✗": "x",
  "☐": "o",
  "▌": "_",
};

/**
 * The last step of every component: with colour off, any escape sequence (pi-tui's truncation adds
 * a reset) is removed; with the ASCII glyph set, every other character becomes a one-column ASCII
 * stand-in, so the layout never depends on a glyph the terminal lacks.
 */
export function finish(lines: readonly string[], ink: Pick<Ink, "caps">): string[] {
  let out = [...lines];
  if (ink.caps.color === "none") out = out.map((l) => stripTerminalSequences(l));
  if (ink.caps.glyphs === "ascii") {
    out = out.map((l) =>
      // Escape sequences are ASCII already; only printable non-ASCII characters change.
      [...l].map((ch) => (ch.charCodeAt(0) < 0x80 ? ch : (ASCII[ch] ?? "?"))).join(""),
    );
  }
  return out;
}
