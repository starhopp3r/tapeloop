// Text that never ends in "…" (ADR 0006, Amendments, 2026-12-05, the second). Where the room is
// short, a line of the new-project form and /shuttle is shortened by rule, not cut: it has forms,
// longest first, each one whole (whole sentences, or a whole label), and the first that fits the
// room is shown, as the template card's levels are chosen; where no form fits on one row, the
// shortest wraps onto more rows. A paragraph keeps as many whole sentences from its start as fit.
import { visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";

/** The first of `forms` (longest first) that fits `width` on one row, else the last (shortest). */
export function firstFitting(forms: readonly string[], width: number): string {
  return forms.find((f) => visibleWidth(f) <= width) ?? forms[forms.length - 1] ?? "";
}

/**
 * The rows of the first of `forms` whose wrapped rows number at most `rows`, each row styled; the
 * shortest wrapped (more rows than asked) when none does. Never cut.
 */
export function fitForms(
  forms: readonly string[],
  width: number,
  rows: number,
  style: (s: string) => string = (s) => s,
): string[] {
  const w = Math.max(1, width);
  let last: string[] = [];
  for (const f of forms) {
    last = wrapTextWithAnsi(f, w);
    if (last.length <= Math.max(1, rows)) break;
  }
  return last.map(style);
}

/**
 * A paragraph's sentences: split after ".", "!" or "?" followed by a space and a capital letter or
 * an opening bracket, so "app.tinytapeout.com/prepurchase." stays in its sentence.
 */
export function sentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+(?=[A-Z(])/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** A paragraph's forms, longest first: all its sentences, then one fewer from the end, to the first. */
export function sentenceForms(text: string): string[] {
  const all = sentences(text);
  return all.map((_, i) => all.slice(0, all.length - i).join(" "));
}

/**
 * A paragraph in at most `rows` rows at `width`: as many whole sentences from its start as fit;
 * when even the first does not fit, the first sentence whole, on as many rows as it takes.
 */
export function wholeSentences(
  text: string,
  width: number,
  rows: number,
  style: (s: string) => string = (s) => s,
): string[] {
  return fitForms(sentenceForms(text), width, rows, style);
}

/**
 * A choice wrapped with a hanging indent: `lead` ("› " or "  ") before its first row, as many
 * spaces before the rest, each row styled, so a long label takes more rows instead of being cut.
 */
export function hanging(
  lead: string,
  text: string,
  width: number,
  style: (s: string) => string = (s) => s,
  indent = visibleWidth(lead),
): string[] {
  const rows = wrapTextWithAnsi(text, Math.max(1, width - indent));
  return rows.map((r, i) => style(`${i === 0 ? lead : " ".repeat(indent)}${r}`));
}

/**
 * A choice's forms, longest first: its label, then its shorter whole forms (Choice.forms), one per
 * level, so a list's choices shorten together: a form may repeat the one before it (ADR 0006,
 * Amendments, 2026-12-05, the third).
 */
export function choiceForms(label: string, forms: readonly string[] = []): string[] {
  return [label, ...forms];
}

/** The levels a list of choices can be shown at: 0 (every label whole) to its most forms less one. */
export function choiceLevels(forms: readonly (readonly string[])[]): number[] {
  const most = Math.max(1, ...forms.map((f) => f.length));
  return Array.from({ length: most }, (_, i) => i);
}

/** A choice's form at a level: that level's, else its shortest. */
export function formAt(forms: readonly string[], level: number): string {
  return forms[Math.min(level, forms.length - 1)] ?? "";
}

/**
 * Whether a drawn row ends in an ellipsis, as a cut does: each part between the boxes' vertical
 * lines, without trailing spaces and box-drawing characters, ending in "…" or "...". The panel
 * host's scroll markers ("↑ 3 more", "↓ 3 more") and the answers' "… 2 earlier" do not: they end
 * in a word. For the tests.
 */
export function endsInEllipsis(plainRow: string): boolean {
  return plainRow
    .split(/[│┃|]/)
    .some((part) => /(…|\.\.\.)$/.test(part.replace(/[\s─-╿+]+$/u, "")));
}

/**
 * Choices, each its rows (a wrapped label, a note), in at most `rows` rows: all of them when they
 * fit; else a window of whole choices around the selected one and a last row saying where it is
 * ("(3/12)"), as the form's long lists always did.
 */
export function windowChoices(
  choices: readonly (readonly string[])[],
  selected: number,
  rows: number,
  position: (text: string) => string,
): string[] {
  const all = choices.flat();
  if (all.length <= rows) return all;
  const room = Math.max(1, rows - 1);
  let first = Math.max(0, Math.min(selected, choices.length - 1));
  let last = first;
  let used = choices[first]?.length ?? 0;
  // Grow around the selected choice, after it first, while whole choices fit.
  for (let grew = true; grew; ) {
    grew = false;
    const after = choices[last + 1];
    if (after && used + after.length <= room) {
      last++;
      used += after.length;
      grew = true;
    }
    const before = choices[first - 1];
    if (before && used + before.length <= room) {
      first--;
      used += before.length;
      grew = true;
    }
  }
  return [
    ...choices.slice(first, last + 1).flat(),
    position(`  (${selected + 1}/${choices.length})`),
  ];
}
