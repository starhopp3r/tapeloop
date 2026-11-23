/**
 * Pin labels for info.yaml's `pinout:` section. tt-support-tools' docs check
 * (`project_checks.py`, `check_info_yaml`, with `require_pinout=True`) fails unless at least one pin
 * has a non-empty label, so a new project names at least one. The labels are for the datasheet
 * ("Use descriptive names (e.g., RX, TX, MOSI, SCL, SEG_A, etc.)", every template's info.yaml).
 *
 * As text, pins are written `ui[0]=start, uo[0]=done`: comma-separated `pin=label` pairs.
 */
import { textFieldProblems } from "./naming.js";

export type PinLabels = Record<string, string>;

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

/** Problems with pin labels for a template. An empty list means they are valid. */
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
