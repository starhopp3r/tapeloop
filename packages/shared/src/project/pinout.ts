/**
 * Pin labels for info.yaml's `pinout:` section. tt-support-tools' docs check
 * (`project_checks.py`, `check_info_yaml`, with `require_pinout=True`) fails unless at least one pin
 * has a non-empty label. The labels are for the datasheet ("Use descriptive names (e.g., RX, TX,
 * MOSI, SCL, SEG_A, etc.)", every template's info.yaml).
 *
 * A new project either names at least one pin, or plans them later (ADR 0002, Amendments,
 * 2026-11-27): then no label is written, info.yaml's pinout stays as the template ships it, and the
 * info stage stays in progress with PINS_NOT_NAMED until a pin is named.
 *
 * As text, pins are written `ui[0]=start, uo[0]=done`: comma-separated `pin=label` pairs.
 */
import { textFieldProblems } from "./naming.js";

export type PinLabels = Record<string, string>;

/** What the user does about unnamed pins, in plain words. */
export const PINS_TODO = "ask TapeLoop to plan them, or name them in /pins";
/** The info stage's reason while no pin is named (ADR 0003, Amendments, 2026-11-27). */
export const PINS_NOT_NAMED = `Pins not named yet: ${PINS_TODO}.`;

/** The new-project form's Pins choices, first the default. */
export const PIN_PLAN_CHOICES = [
  {
    value: "later",
    label: "Plan pins later",
    note: "TapeLoop helps work them out when the spec is written, or set them in /pins at any time.",
  },
  { value: "now", label: "Name pins now" },
] as const;
export type PinPlanChoice = (typeof PIN_PLAN_CHOICES)[number]["value"];

/** True when at least one pin has a label. */
export function hasNamedPin(pins: Record<string, unknown>): boolean {
  return Object.values(pins).some((l) => l !== "" && l !== null && l !== undefined);
}

/** Every pin a template lets a new project label, e.g. ui[0] .. ui[7], in registry order. */
export function pinNames(pinout: Record<string, number>): string[] {
  return Object.entries(pinout).flatMap(([group, count]) =>
    Array.from({ length: count }, (_, i) => `${group}[${i}]`),
  );
}

/** Parses `ui[0]=start, uo[0]=done`. Pins are checked by pinoutProblems, not here. */
export function parsePinList(text: string): { pins: PinLabels; problems: string[] } {
  const pins: PinLabels = {};
  const problems: string[] = [];
  for (const item of text.split(",")) {
    if (item.trim() === "") continue;
    const eq = item.indexOf("=");
    if (eq === -1) {
      problems.push(`"${item.trim()}" needs the form pin=label, for example ui[0]=start.`);
      continue;
    }
    const pin = item.slice(0, eq).trim();
    const label = item.slice(eq + 1).trim();
    if (pin in pins) problems.push(`${pin} is named more than once.`);
    pins[pin] = label;
  }
  return { pins, problems };
}

/** The inverse of parsePinList. */
export function formatPinList(pins: PinLabels): string {
  return Object.entries(pins)
    .map(([pin, label]) => `${pin}=${label}`)
    .join(", ");
}

/**
 * Problems with one labelled pin: it must be a pin the template connects (for `ua`, one of the first
 * `analog_pins`), and its label a single line. Shared by the wizard (pinoutProblems) and the
 * info.yaml validator (info.ts).
 */
export function pinProblems(pin: string, label: string, pinout: Record<string, number>): string[] {
  if (!pinNames(pinout).includes(pin)) {
    const groups = Object.entries(pinout)
      .map(([g, n]) => `${g}[0] to ${g}[${n - 1}]`)
      .join(", ");
    return [`${pin} is not a pin of this template. Use ${groups}.`];
  }
  return textFieldProblems(`The label of ${pin}`, label);
}

/**
 * Problems with pin labels for a template, when the user names them: at least one. An empty list
 * means they are valid. (Planning them later is a choice of its own, never an empty list here.)
 */
export function pinoutProblems(pins: PinLabels, pinout: Record<string, number>): string[] {
  const entries = Object.entries(pins);
  if (entries.length === 0) {
    return ["Name at least one pin, for example ui[0]=start, uo[0]=done."];
  }
  const problems: string[] = [];
  for (const [pin, label] of entries) {
    // The comma rule belongs to the `pin=label, ...` list syntax, not to info.yaml.
    if (pinNames(pinout).includes(pin) && label.includes(",")) {
      problems.push(`The label of ${pin} cannot contain a comma.`);
    }
    problems.push(...pinProblems(pin, label, pinout));
  }
  return problems;
}
