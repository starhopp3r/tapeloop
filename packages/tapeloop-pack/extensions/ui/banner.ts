// The welcome banner (Pi's header): the TAPELOOP wordmark, left-aligned and text only, one blank
// row, then the project card and four command hints, or how to start a project. Under either
// wordmark the card is exactly as wide as the wordmark, from the T's left edge to the P's right edge
// (ADR 0006, Amendments, 2026-12-04). Without a model the card also says how to log in, whether or
// not Pi's own warning was reworded. Three widths, set by what fits: the six-row wordmark, the
// three-row one, plain text.
import { visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { LOGIN_HELP_TUI } from "@tapeloop/shared";
import { card, clip, fit } from "./box.ts";
import type { FlowView } from "./flow.ts";
import { finish, type Ink } from "./ink.ts";
import { hexRgb, MOCK, painter } from "./palette.ts";
import { renderWordmark, WORDMARK_OUTLINE } from "./wordmark.ts";

const MARGIN = 1;

export interface BannerOptions {
  /** No model is set up: the card says how to log in. */
  noModel?: boolean;
}

export type BannerSize = "full" | "compact" | "plain";

/** The columns a wordmark needs: the margin, then the wordmark to the last P's right edge. */
const needs = (size: "full" | "compact") =>
  MARGIN + WORDMARK_OUTLINE[size].left + WORDMARK_OUTLINE[size].width;

/** The full six-row wordmark from here up (68 columns). */
export const FULL_FROM = needs("full");
/** The compact three-row wordmark from here up (32 columns); plain text below. */
export const COMPACT_FROM = needs("compact");

/** The card's widest when the banner is plain text, as it was for every size before 2026-12-04. */
const PLAIN_CARD_MAX = 64;

export function bannerSize(width: number, ink: Ink): BannerSize {
  if (ink.caps.glyphs === "ascii") return "plain";
  if (width >= FULL_FROM) return "full";
  return width >= COMPACT_FROM ? "compact" : "plain";
}

/** The wordmark, left-aligned. */
function logoBlock(width: number, size: BannerSize, ink: Ink): string[] {
  const pad = " ".repeat(MARGIN);
  if (size === "plain") return [clip(`${pad}${ink.bold(nameColor(ink, "TapeLoop"))}`, width)];
  return renderWordmark(size, ink.caps, ink.appearance).map((l) => clip(`${pad}${l}`, width));
}

/**
 * Where the card goes: under a wordmark, from the T's left edge to the last P's right edge; under
 * plain text, from the margin, the width less both margins and at most 64 columns. `left` is the
 * column the card starts in.
 */
export function cardPlace(width: number, size: BannerSize): { left: number; width: number } {
  if (size === "plain")
    return { left: MARGIN, width: Math.min(width - MARGIN * 2, PLAIN_CARD_MAX) };
  const o = WORDMARK_OUTLINE[size];
  return { left: MARGIN + o.left, width: o.width };
}

/**
 * Under a wordmark a row too long for the card wraps at spaces, so the narrow compact card loses
 * no text; under plain text it is cut, as before.
 */
function cardRows(rows: readonly string[], inner: number, size: BannerSize): string[] {
  if (size === "plain") return [...rows];
  return rows.flatMap((r) => (visibleWidth(r) > inner ? wrapTextWithAnsi(r, inner) : [r]));
}

/** Text in the wordmark's colour: near-white on dark themes, near-black on light ones. */
export function nameColor(ink: Ink, text: string): string {
  return painter(ink.caps.color).fg(hexRgb(MOCK[ink.appearance].logo), text);
}

/** How to log in, wrapped to the card. */
function loginRows(inner: number, ink: Ink): string[] {
  return wrapTextWithAnsi(
    `${ink.fg("warning", "No model is set up yet.")} ${LOGIN_HELP_TUI}`,
    Math.max(10, inner),
  );
}

/** A run stage in progress is running; a check stage in progress (info without pins) is not. */
function stageWord(status: string, mode?: string): string {
  if (status === "in-progress") return mode === "check" ? "in progress" : "running";
  return status.replace("-", " ");
}

/**
 * The card's next step when all the info stage is missing is pin names (ADR 0003, Amendments,
 * 2026-11-27).
 */
export const PINS_NEXT = "plan the pins: ask TapeLoop, or name them in /pins";

/**
 * The shuttle row, wrapped in the card: the user's time with UTC beside it when that fits in two
 * rows, else the user's time alone (ADR 0011, amended 2026-11-27).
 */
function shuttleRow(view: FlowView, inner: number, ink: Ink): string[] {
  const s = view.shuttle;
  if (!s) return [];
  const width = Math.max(10, inner);
  const long = wrapTextWithAnsi(s.line, width);
  const rows = long.length <= 2 ? long : wrapTextWithAnsi(s.short, width);
  return rows.map((l) => ink.fg(s.tone, l));
}

/** The project card's rows: top module, progress, the next stage and the shuttle. */
function projectRows(view: FlowView, ink: Ink, inner: number): string[] {
  if (view.note) return [ink.fg("warning", view.note)];
  const rows = [
    view.topModule ? ink.fg("text", view.topModule) : ink.fg("dim", "no top module yet"),
  ];
  const count = `${view.passed} of ${view.total} stages passed`;
  if (view.ready) {
    rows.push(`${ink.fg("dim", `${count} · `)}${ink.fg("success", "ready to submit")}`);
  } else if (view.next?.view.pinsUnnamed?.only) {
    // Wrapped, not cut: what to do is the point of this row.
    rows.push(
      ...wrapTextWithAnsi(
        `${ink.fg("dim", `${count} · next: `)}${ink.fg("text", PINS_NEXT)}`,
        Math.max(10, inner),
      ),
    );
  } else if (view.next) {
    const st =
      view.next.status === "not-started"
        ? ""
        : ` (${stageWord(view.next.status, view.next.view.mode)})`;
    const color =
      view.next.status === "failed"
        ? "error"
        : view.next.status === "in-progress"
          ? "warning"
          : "text";
    rows.push(`${ink.fg("dim", `${count} · next: `)}${ink.fg(color, `${view.next.label}${st}`)}`);
  } else {
    rows.push(ink.fg("dim", count));
  }
  return [...rows, ...shuttleRow(view, inner, ink)];
}

/** The main flow's skills first (docs/skill-map.md), then TapeLoop's own commands. */
export const PROJECT_HINTS: [string, string][] = [
  ["/grill-with-docs", "plan the chip"],
  ["/to-spec", "write the spec"],
  ["/implement", "build test-first"],
  ["/ask-tapeloop", "what next?"],
  ["/dash", "dashboard"],
  ["/pins", "pin planner"],
  ["/doctor", "check the tools"],
  ["/ship", "push and watch CI"],
];

const START_HINTS: [string, string][] = [
  ["/new-project", "create a project"],
  ["/doctor", "check the tools"],
];

/** Command hints in two columns when they fit, else one. */
export function hintLines(hints: readonly [string, string][], width: number, ink: Ink): string[] {
  const cmdW = Math.max(...hints.map(([c]) => c.length));
  const cell = ([c, d]: [string, string]) =>
    `${ink.fg("accent", c.padEnd(cmdW))}  ${ink.fg("dim", d)}`;
  const cellW = Math.max(...hints.map(([, d]) => cmdW + 2 + d.length));
  const two = MARGIN + cellW * 2 + 4 <= width;
  const out: string[] = [];
  if (two) {
    for (let i = 0; i < hints.length; i += 2) {
      const a = hints[i] as [string, string];
      const b = hints[i + 1];
      out.push(clip(`${" ".repeat(MARGIN)}${fit(cell(a), cellW)}    ${b ? cell(b) : ""}`, width));
    }
  } else {
    for (const h of hints) out.push(clip(`${" ".repeat(MARGIN)}${cell(h)}`, width));
  }
  return out;
}

/** The card and hints under the logo. */
function infoBlock(
  view: FlowView | undefined,
  width: number,
  size: BannerSize,
  ink: Ink,
  options: BannerOptions,
): string[] {
  const { left, width: w } = cardPlace(width, size);
  const inner = w - 4;
  const pad = (lines: string[]) => lines.map((l) => `${" ".repeat(left)}${l}`);
  const login = options.noModel ? loginRows(inner, ink) : [];
  if (view?.inProject) {
    const title = view.title || view.topModule || "untitled project";
    const rows = cardRows([...projectRows(view, ink, inner), ...login], inner, size);
    return [
      ...pad(card(ink, w, title, view.tag ?? "", rows)),
      "",
      ...hintLines(PROJECT_HINTS, width, ink),
    ];
  }
  const rows = cardRows(
    [
      `Start one from a template with ${ink.fg("accent", "/new-project")}.`,
      ink.fg("dim", "In a shell: tapeloop new <dir>"),
      ...login,
    ],
    inner,
    size,
  );
  return [
    ...pad(card(ink, w, "No Tiny Tapeout project here", "", rows)),
    "",
    ...hintLines(START_HINTS, width, ink),
  ];
}

/** The whole header. Every line fits within width. */
export function renderBanner(
  view: FlowView | undefined,
  width: number,
  ink: Ink,
  options: BannerOptions,
): string[] {
  const size = bannerSize(width, ink);
  const logo = logoBlock(width, size, ink);
  if (width < 12)
    return finish(
      logo.map((l) => clip(l, width)),
      ink,
    );
  return finish(
    [...logo, "", ...infoBlock(view, width, size, ink, options)].map((l) =>
      visibleWidth(l) > width ? clip(l, width) : l,
    ),
    ink,
  );
}

/** The one-line header kept on screen once work starts. */
export function compactHeader(
  view: FlowView | undefined,
  width: number,
  ink: Ink,
): string | undefined {
  const line = compactLine(view, width, ink);
  return line === undefined ? undefined : (finish([line], ink)[0] as string);
}

/**
 * The project's title, top module, PDK and tile size, from the left margin; nothing outside a
 * project, where the footer already says there is none (ADR 0006, Amendments, 2026-11-24, note of
 * 2026-11-26). Too long for the width: the top module is shortened first, then the line is cut.
 */
function compactLine(view: FlowView | undefined, width: number, ink: Ink): string | undefined {
  if (!view?.inProject) return undefined;
  const title = view.title || "untitled";
  const tag = view.tag ? ` · ${view.tag}` : "";
  const room = width - 1;
  let top = view.topModule ?? "";
  const without = visibleWidth(title) + visibleWidth(tag);
  if (top && without + 3 + visibleWidth(top) > room) {
    // Top module names are ASCII (tt_um_ and letters, digits, underscores): cut by characters.
    const spare = room - without - 3;
    top = spare >= 2 ? `${top.slice(0, spare - 1)}…` : "";
  }
  const parts = [title, top].filter(Boolean).join(" · ");
  return clip(` ${ink.fg("text", parts)}${tag ? ink.fg("dim", tag) : ""}`, width);
}
