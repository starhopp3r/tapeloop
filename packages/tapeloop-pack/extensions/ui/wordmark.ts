// The TAPELOOP wordmark in the mock's two sizes: six-row block letters with a drop shadow, and a
// three-row compact form. One colour only: near-white on dark themes, near-black on light ones.
import type { UiCaps } from "./caps.ts";
import { hexRgb, MOCK, painter } from "./palette.ts";

type Font = Record<string, readonly string[]>;

/** Six rows, from the mock (docs/design/ui-reference.html, F6). */
const F6: Font = {
  T: ["████████╗", "╚══██╔══╝", "   ██║   ", "   ██║   ", "   ██║   ", "   ╚═╝   "],
  A: [" █████╗ ", "██╔══██╗", "███████║", "██╔══██║", "██║  ██║", "╚═╝  ╚═╝"],
  P: ["██████╗ ", "██╔══██╗", "██████╔╝", "██╔═══╝ ", "██║     ", "╚═╝     "],
  E: ["███████╗", "██╔════╝", "█████╗  ", "██╔══╝  ", "███████╗", "╚══════╝"],
  L: ["██╗     ", "██║     ", "██║     ", "██║     ", "███████╗", "╚══════╝"],
  O: [" ██████╗ ", "██╔═══██╗", "██║   ██║", "██║   ██║", "╚██████╔╝", " ╚═════╝ "],
};

/** Three rows, from the mock (F3), letters one space apart. */
const F3: Font = {
  T: ["▀█▀", " █ ", " ▀ "],
  A: ["█▀█", "█▀█", "▀ ▀"],
  P: ["█▀█", "█▀▀", "▀  "],
  E: ["█▀▀", "█▀▀", "▀▀▀"],
  L: ["█  ", "█  ", "▀▀▀"],
  O: ["█▀█", "█ █", "▀▀▀"],
};

const WORD = "TAPELOOP";

function layout(font: Font, rows: number, spacing: string): string[] {
  return Array.from({ length: rows }, (_, r) =>
    [...WORD].map((ch) => font[ch]?.[r] ?? "").join(spacing),
  );
}

const FULL = layout(F6, 6, "");
const COMPACT = layout(F3, 3, " ");

export const WORDMARK_FULL_WIDTH = FULL[0]?.length ?? 0;
export const WORDMARK_COMPACT_WIDTH = COMPACT[0]?.length ?? 0;

/** The columns a wordmark's letters cover, outlines included: from its first drawn cell to its last. */
export interface Outline {
  /** Columns from the wordmark's start to the T's left edge. */
  left: number;
  /** Columns from the T's left edge to the last P's right edge. */
  width: number;
}

function outline(rows: readonly string[]): Outline {
  const drawn = rows.filter((r) => r.trim() !== "");
  const left = Math.min(...drawn.map((r) => r.length - r.trimStart().length));
  const right = Math.max(...drawn.map((r) => r.trimEnd().length));
  return { left, width: right - left };
}

/** Where each wordmark's letters are, for the box under the banner (ADR 0006, 2026-12-04). */
export const WORDMARK_OUTLINE: Record<"full" | "compact", Outline> = {
  full: outline(FULL),
  compact: outline(COMPACT),
};

/** The wordmark's rows, coloured. ASCII terminals get the name as plain text. */
export function renderWordmark(
  size: "full" | "compact",
  caps: UiCaps,
  appearance: "dark" | "light",
): string[] {
  if (caps.glyphs === "ascii") return ["TAPELOOP"];
  const rows = size === "full" ? FULL : COMPACT;
  const paint = painter(caps.color);
  const logo = hexRgb(MOCK[appearance].logo);
  return rows.map((r) => paint.fg(logo, r));
}
