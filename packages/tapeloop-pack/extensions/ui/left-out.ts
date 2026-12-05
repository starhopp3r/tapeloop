// What a step of the new-project form or /shuttle leaves out at its size, said in its information
// view (ADR 0006, Amendments, 2026-12-05, the third). Nothing is dropped silently: where a sentence,
// a choice's longer form, a detail line, a notice or a card's fact does not fit, the step shows the
// pointer ("i more" or "F1 more") and the view opens with a section that says it in full.
//
// A step lists its parts: each the texts it must show whole to count as shown (`check`), and what
// the view says when it does not (`blocks`). What was left out is found from the rows drawn, so a
// part is listed whatever shortened it: a shorter form, a window of choices, a row past the bottom.
import { stripTerminalSequences } from "@earendil-works/pi-tui";
import type { InfoBlock, InfoDoc } from "@tapeloop/shared";

/** One part of what a step says. */
export interface StepPart {
  /** The texts that must each be on the step, whole, for the part to count as shown. */
  check: readonly string[];
  /** What the information view says for the part when it is not. */
  blocks: readonly InfoBlock[];
}

/** The heading of the view's section that says what the step left out. */
export const LEFT_OUT_HEADING = "Not shown on the step at this size";

/**
 * Text as it is compared: without colours, spaces, line breaks and box lines (Unicode and ASCII),
 * so a sentence wrapped over rows, or inside a box, still reads as itself.
 */
export function squashed(text: string): string {
  return stripTerminalSequences(text).replace(/[\s│┃|╭╮╰╯┌┐└┘─━+-]/gu, "");
}

/** The parts not shown whole in `rows` (the step as drawn, its key hints aside). */
export function leftOut(parts: readonly StepPart[], rows: readonly string[]): StepPart[] {
  const shown = squashed(rows.join("\n"));
  return parts.filter((p) => p.check.some((c) => c !== "" && !shown.includes(squashed(c))));
}

/**
 * The step's information view with what it left out first, under LEFT_OUT_HEADING; the view as it
 * is when nothing was. A step without a view of its own gets one titled with its label.
 */
export function withLeftOut(
  doc: InfoDoc | undefined,
  title: string,
  left: readonly StepPart[],
): InfoDoc | undefined {
  if (left.length === 0) return doc;
  return {
    title: doc?.title ?? title,
    blocks: [
      { kind: "heading", text: LEFT_OUT_HEADING },
      ...left.flatMap((p) => p.blocks),
      ...(doc?.blocks ?? []),
    ],
  };
}

/** A part that is one paragraph. */
export function textPart(text: string | undefined): StepPart[] {
  return text ? [{ check: [text], blocks: [{ kind: "text", text }] }] : [];
}

/** A part that is lines, said as a list under an optional lead paragraph. */
export function linesPart(lines: readonly string[], lead?: string): StepPart[] {
  const shown = lines.filter((l) => l !== "");
  if (shown.length === 0) return [];
  return [
    {
      check: shown,
      blocks: [
        ...(lead ? [{ kind: "text" as const, text: lead }] : []),
        ...shown.map((text) => ({ kind: "bullet" as const, text })),
      ],
    },
  ];
}

/** The choices, each its whole label and its note, as a list. */
export function choicesPart(
  choices: readonly { label: string; note?: string | undefined }[],
): StepPart[] {
  if (choices.length === 0) return [];
  return [
    {
      check: choices.flatMap((c) => [c.label, ...(c.note ? [c.note] : [])]),
      blocks: [
        { kind: "text", text: "The choices:" },
        ...choices.map((c) => ({
          kind: "bullet" as const,
          text: c.note ? `${c.label}: ${c.note}` : c.label,
        })),
      ],
    },
  ];
}
