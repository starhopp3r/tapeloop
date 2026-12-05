// An information view: plain-words help for one step of the new-project form, or for /pins, shown
// inside the same panel in place of the step (ADR 0006, Amendments, 2026-11-26). The content is an
// InfoDoc (packages/shared, for the pins step data/pin-help.json); this file only draws it and
// scrolls it. The panel keeps its size and position: the view fills exactly the rows the step had.
//
//   New project · step 7 of 10
//
//   Pins: what this step asks                  the title
//
//   What you are doing                         the text, scrolled when it does not fit
//   Name each pin you use for …
//
//   lines 1–20 of 41 · ↓ more                  only when it scrolls
//   ↑↓ scroll · esc, i or F1 back
import { Key, matchesKey, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import type { InfoDoc } from "@tapeloop/shared";
import type { Ink } from "./ink.ts";
import { BLOCK_GAP, layout } from "./panel.ts";

/** Where the view is scrolled to. */
export interface InfoState {
  scroll: number;
}

type Keys = { matches(data: string, action: string): boolean };

/**
 * The key that opens the view, as the key hints name it: i only while a text field is empty. With
 * `more`, the pointer to what the step leaves out at its size ("i more", MORE_POINTER; ADR 0006,
 * Amendments, 2026-12-05, the third).
 */
export function infoKeyHint(textField: boolean, empty: boolean, more = false): string {
  return `${!textField || empty ? "i" : "F1"} ${more ? "more" : "info"}`;
}

/** True when `data` opens the view: F1 always, i when the step is not a text field with text. */
export function opensInfo(data: string, textField: boolean, empty: boolean): boolean {
  if (matchesKey(data, Key.f1)) return true;
  return data === "i" && (!textField || empty);
}

/**
 * Every row of the text at `width`, styled: headings, paragraphs, bullets, examples, sources.
 * Sections are BLOCK_GAP apart, and so are two paragraphs in a row. `headings` gets the index of
 * each heading row, so a scrolled window never ends on a heading cut from its text.
 */
export function infoRows(doc: InfoDoc, width: number, k: Ink, headings: number[] = []): string[] {
  const w = Math.max(1, width);
  const bullet = k.caps.glyphs === "ascii" ? "- " : "• ";
  const out: string[] = [];
  const gap = () => {
    for (let i = 0; i < BLOCK_GAP; i++) out.push("");
  };
  const wrap = (text: string, cols: number) => wrapTextWithAnsi(text, Math.max(1, cols));
  let previous: string | undefined;
  for (const b of doc.blocks) {
    switch (b.kind) {
      case "heading":
        if (out.length > 0) gap();
        headings.push(out.length);
        out.push(k.bold(k.fg("accent", b.text)));
        break;
      case "text":
        if (previous === "text") gap();
        for (const l of wrap(b.text, w)) out.push(k.fg("text", l));
        break;
      case "bullet":
        wrap(b.text, w - bullet.length).forEach((l, i) => {
          out.push(
            `${i === 0 ? k.fg("muted", bullet) : " ".repeat(bullet.length)}${k.fg("text", l)}`,
          );
        });
        break;
      case "example":
        for (const l of wrap(b.text, w - 2)) out.push(`  ${k.fg("accent", l)}`);
        break;
      case "source":
        for (const l of wrap(b.text, w)) out.push(k.fg("muted", l));
        break;
    }
    previous = b.kind;
  }
  return out;
}

/** The rows the text gets inside `rows`, around the title, the gaps and the footer. */
function textRoom(rows: number, header: readonly string[], scrolls: boolean): number {
  const above = (header.length > 0 ? header.length + BLOCK_GAP : 0) + 1 + BLOCK_GAP;
  const below = BLOCK_GAP + 1 + (scrolls ? 1 : 0);
  return Math.max(1, rows - above - below);
}

/**
 * The view in exactly `rows` rows at `width`: the header (the form's step line, if any), the
 * title, the text from the scroll position, and the keys; when the text does not fit, a line
 * saying which lines show and that there is more.
 */
export function infoView(
  doc: InfoDoc,
  state: InfoState,
  width: number,
  rows: number,
  k: Ink,
  header: readonly string[] = [],
): string[] {
  const headings: number[] = [];
  const text = infoRows(doc, width, k, headings);
  const fits = text.length <= textRoom(rows, header, false);
  const room = textRoom(rows, header, !fits);
  state.scroll = Math.max(0, Math.min(state.scroll, text.length - room));
  const shown = fits ? text : text.slice(state.scroll, state.scroll + room);
  // A heading on the last row, its text below the window, waits for the next scroll.
  const last = state.scroll + shown.length - 1;
  if (!fits && headings.includes(last) && last < text.length - 1) shown[shown.length - 1] = "";
  const arrow = (up: boolean) =>
    k.caps.glyphs === "ascii" ? (up ? "up" : "down") : up ? "↑" : "↓";
  const more = [
    state.scroll > 0 ? `${arrow(true)} more` : "",
    state.scroll + room < text.length ? `${arrow(false)} more` : "",
  ]
    .filter(Boolean)
    .join(" · ");
  const footer = [
    ...(fits
      ? []
      : [
          k.fg(
            "muted",
            `lines ${state.scroll + 1}–${Math.min(text.length, state.scroll + room)} of ${text.length} · ${more}`,
          ),
        ]),
    k.fg(
      "dim",
      fits ? "esc, i or F1 back" : `${arrow(true)}${arrow(false)} scroll · esc, i or F1 back`,
    ),
  ];
  const title = [k.bold(k.fg("text", doc.title))];
  return layout([...(header.length > 0 ? [header] : []), title, shown], { rows, footer });
}

/**
 * A key while the view is open: "close" for esc, i or F1; arrows, page keys, home and end scroll.
 * `room` is the rows the text had at the last render (scrolling is clamped there).
 */
export function infoInput(
  state: InfoState,
  data: string,
  keys: Keys,
  room = 10,
): "close" | undefined {
  if (keys.matches(data, "tui.select.cancel") || data === "i" || matchesKey(data, Key.f1))
    return "close";
  if (keys.matches(data, "tui.select.up") || matchesKey(data, "up")) state.scroll -= 1;
  else if (keys.matches(data, "tui.select.down") || matchesKey(data, "down")) state.scroll += 1;
  else if (matchesKey(data, "pageUp")) state.scroll -= Math.max(1, room - 1);
  else if (matchesKey(data, "pageDown") || data === " ") state.scroll += Math.max(1, room - 1);
  else if (matchesKey(data, "home")) state.scroll = 0;
  else if (matchesKey(data, "end")) state.scroll = Number.MAX_SAFE_INTEGER;
  state.scroll = Math.max(0, state.scroll);
  return undefined;
}
