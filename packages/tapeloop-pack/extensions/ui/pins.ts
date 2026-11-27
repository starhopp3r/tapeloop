// The pin planner (/pins): the project's pins as an editable table, written back to info.yaml
// through the project model's comment-preserving edits (ProjectModel.editInfo). Which pins exist is
// registry data (the template's `pinout`); analog pins count up to the project's analog_pins.
// i (or F1, also while typing a label) opens the pins information view in the planner's panel
// (info-view.ts): the same facts as the new-project form's Pins step, with the sentences about the
// place itself written for /pins (data/pin-help.json, place "pins"). Opened on a project with no
// pin named (planned later; ADR 0002, Amendments, 2026-11-27), its status line says so and points to
// the view; saving the first name passes the info stage, and the save message says so.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Key, matchesKey } from "@earendil-works/pi-tui";
import {
  formatInfoProblem,
  type InfoDoc,
  MAX_ANALOG_PINS,
  parseInfoYaml,
  pinHelp,
  pinNames,
  pinProblems,
  type Template,
} from "@tapeloop/shared";
import { boxNeed, card, clip, fit } from "./box.ts";
import { type InfoState, infoInput, infoView } from "./info-view.ts";
import { finish, type Ink } from "./ink.ts";
import { panel } from "./panel.ts";
import { fitBlocks, type PanelSizing, shortenHint } from "./panel-host.ts";

export const GROUP_NAMES: Record<string, string> = {
  ui: "Inputs",
  uo: "Outputs",
  uio: "Bidirectional",
  ua: "Analog",
};

export interface PinGroup {
  id: string;
  name: string;
  pins: string[];
}

/** The pins a project can label: the template's groups, with ua up to the project's analog_pins. */
export function pinGroups(template: Template, analogPins: number | undefined): PinGroup[] {
  return Object.entries(template.pinout).flatMap(([id, count]) => {
    const n = id === "ua" ? Math.max(0, Math.min(MAX_ANALOG_PINS, analogPins ?? count)) : count;
    if (n === 0) return [];
    return [{ id, name: GROUP_NAMES[id] ?? id, pins: pinNames({ [id]: n }) }];
  });
}

export interface PinPlan {
  groups: PinGroup[];
  /** Labels as info.yaml has them. */
  original: Record<string, string>;
  /** Labels as edited. */
  labels: Record<string, string>;
  /** The connected pin counts, for validation. */
  connected: Record<string, number>;
  /** The information view: what the pins are, for this template (data/pin-help.json). */
  info?: InfoDoc;
}

export function readPinPlan(root: string, template: Template): PinPlan {
  const parsed = parseInfoYaml(readFileSync(join(root, "info.yaml"), "utf8"));
  const pinout = parsed.info?.pinout ?? {};
  const groups = pinGroups(template, parsed.info?.project.analogPins);
  const original: Record<string, string> = {};
  for (const g of groups) for (const p of g.pins) original[p] = String(pinout[p] ?? "");
  const connected = Object.fromEntries(groups.map((g) => [g.id, g.pins.length]));
  return { groups, original, labels: { ...original }, connected, info: pinHelp(template, "pins") };
}

/** The changed labels, ready for editInfo. */
export function pinEdits(plan: PinPlan): Record<string, string> {
  return Object.fromEntries(
    Object.entries(plan.labels).filter(([pin, label]) => plan.original[pin] !== label),
  );
}

/** Problems with one label; an empty label is allowed (the pin is unused). */
export function labelProblems(plan: PinPlan, pin: string, label: string): string[] {
  return label === "" ? [] : pinProblems(pin, label, plan.connected);
}

export interface PinCursor {
  group: number;
  index: number;
  /** The label being typed, while editing. */
  editing?: string;
  message?: { text: string; level: "info" | "warning" | "error" };
  confirmDiscard?: boolean;
  /** The information view, while open. */
  info?: InfoState;
}

const COL_W = 24;
/** The status line while no pin is named, in info.yaml or in the table. */
export const NO_NAMES_LINE = "No pins named yet. Name at least one; i says what they are for.";
const PINS_TITLE = "Pin planner · info.yaml";
const PINS_KEYS = "arrows move · enter edit · del clear · s save · i info · esc close";

/**
 * The content width the planner needs to show its title, key hint and every pin in one column
 * without cutting. Wider, the groups sit side by side.
 */
export function pinsNeed(plan: PinPlan): number {
  const rows = [
    PINS_KEYS,
    ...plan.groups.map((g) => `${g.name} ${g.id}`),
    ...plan.groups.flatMap((g) => g.pins.map((p) => ` ${p.padEnd(7)}${plan.labels[p] || "·"}`)),
  ];
  return boxNeed(PINS_TITLE, "", rows);
}

/**
 * The planner's size: as wide as its columns need and most of the screen's width, as tall as the
 * room (panel-host.ts). Below 30 by 10 it says it needs more room.
 */
export function pinsSizing(plan: PinPlan): PanelSizing {
  return {
    want: (screen) => ({ width: Math.max(pinsNeed(plan) + 4, Math.floor(screen.width * 0.9)) }),
    min: { width: 30, height: 10 },
  };
}

/** The planner in its panel: `width` columns, at most `height` rows, padding included. */
export function pinsPanel(
  plan: PinPlan,
  cursor: PinCursor,
  width: number,
  height: number,
  ink: Ink,
): string[] {
  const opts = { width, need: pinsNeed(plan), maxRows: height, fill: ink.fill };
  const planner = panel(opts, (inner) => renderPins(plan, cursor, inner, height - 2, ink));
  if (!cursor.info || !plan.info) return planner;
  // The view in the planner's place, in exactly as many rows: the panel keeps its size.
  const doc = plan.info;
  const state = cursor.info;
  return panel({ ...opts, maxRows: planner.length }, (inner) =>
    finish(infoView(doc, state, inner, planner.length - 2, ink), ink),
  );
}

/** pinInput's keys as the information view reads them. */
const VIEW_KEYS = {
  matches: (data: string, action: string) =>
    action === "tui.select.cancel"
      ? matchesKey(data, "escape")
      : action === "tui.select.up"
        ? matchesKey(data, "up")
        : action === "tui.select.down"
          ? matchesKey(data, "down")
          : false,
};

/** The planner card. Columns side by side when they fit, else one column around the cursor. */
export function renderPins(
  plan: PinPlan,
  cursor: PinCursor,
  width: number,
  height: number,
  ink: Ink,
): string[] {
  const w = Math.max(1, width);
  const inner = Math.max(1, w - 4);
  const caret = ink.caps.glyphs === "ascii" ? "_" : "▌";
  const cell = (g: number, i: number, cw: number) => {
    const pin = plan.groups[g]?.pins[i];
    if (!pin) return " ".repeat(cw);
    const here = cursor.group === g && cursor.index === i;
    const changed = plan.original[pin] !== plan.labels[pin];
    const value =
      here && cursor.editing !== undefined
        ? `${cursor.editing}${caret}`
        : plan.labels[pin] || (here ? "" : "·");
    const mark = here ? ink.fg("accent", ink.caps.glyphs === "ascii" ? ">" : "›") : " ";
    const name = ink.fg(here ? "accent" : "dim", pin.padEnd(7));
    const text = ink.fg(
      here ? "accent" : changed ? "warning" : plan.labels[pin] ? "text" : "dim",
      value,
    );
    return fit(`${mark}${name}${text}`, cw);
  };
  const cols = Math.max(1, Math.min(plan.groups.length, Math.floor(inner / COL_W)));
  const body: string[] = [];
  let focus = 0;
  if (cols >= plan.groups.length) {
    const cw = Math.floor(inner / plan.groups.length);
    body.push(plan.groups.map((g) => fit(ink.fg("dim", `${g.name} ${g.id}`), cw)).join(""));
    const rows = Math.max(...plan.groups.map((g) => g.pins.length));
    for (let i = 0; i < rows; i++) body.push(plan.groups.map((_, g) => cell(g, i, cw)).join(""));
    focus = 1 + cursor.index;
  } else {
    plan.groups.forEach((g, gi) => {
      body.push(ink.fg("dim", `${g.name} ${g.id}`));
      g.pins.forEach((_, i) => {
        if (gi === cursor.group && i === cursor.index) focus = body.length;
        body.push(cell(gi, i, inner));
      });
    });
  }
  const changed = Object.keys(pinEdits(plan)).length;
  const foot: string[] = [""];
  if (cursor.message) {
    const color =
      cursor.message.level === "error"
        ? "error"
        : cursor.message.level === "warning"
          ? "warning"
          : "success";
    foot.push(clip(ink.fg(color, cursor.message.text), inner));
  } else if (!changed && !Object.values(plan.labels).some((l) => l !== "")) {
    foot.push(clip(ink.fg("warning", NO_NAMES_LINE), inner));
  } else {
    foot.push(
      ink.fg(
        "dim",
        changed
          ? `${changed} label${changed === 1 ? "" : "s"} changed, not saved`
          : "info.yaml is up to date",
      ),
    );
  }
  const keys =
    cursor.editing !== undefined
      ? "enter keep · esc undo · F1 info"
      : cursor.confirmDiscard
        ? "s save · esc discard and close"
        : PINS_KEYS;
  foot.push(ink.fg("dim", shortenHint(keys, inner)));
  // The keys and the pin being edited stay in view; the pins scroll with "↑/↓ N more".
  const room = Math.max(1, height - 2);
  const shown =
    fitBlocks({ body, foot, focus: [focus, focus], height: room, width: inner, ink })?.rows ??
    foot.slice(-room);
  return finish(card(ink, w, PINS_TITLE, "", shown), ink);
}

/** Handles a key; returns "save", "close" or nothing. */
export function pinInput(
  plan: PinPlan,
  cursor: PinCursor,
  data: string,
): "save" | "close" | undefined {
  const group = plan.groups[cursor.group];
  if (!group) return "close";
  const pin = group.pins[cursor.index] as string;
  if (cursor.info) {
    if (infoInput(cursor.info, data, VIEW_KEYS) === "close") delete cursor.info;
    return undefined;
  }
  // F1 opens the information view at any time; i only when not typing a label, where it is a letter.
  if (plan.info && (matchesKey(data, Key.f1) || (data === "i" && cursor.editing === undefined))) {
    cursor.info = { scroll: 0 };
    return undefined;
  }
  if (cursor.editing !== undefined) {
    if (matchesKey(data, "escape")) {
      delete cursor.editing;
      return undefined;
    }
    if (matchesKey(data, "enter") || matchesKey(data, "return")) {
      const label = cursor.editing.trim();
      const problems = labelProblems(plan, pin, label);
      if (problems.length > 0) {
        cursor.message = { text: problems[0] as string, level: "error" };
        return undefined;
      }
      plan.labels[pin] = label;
      delete cursor.editing;
      delete cursor.message;
      return undefined;
    }
    if (matchesKey(data, "backspace")) {
      cursor.editing = [...cursor.editing].slice(0, -1).join("");
      return undefined;
    }
    // Printable text only: a label is one line (pinProblems rejects control characters anyway).
    // biome-ignore lint/suspicious/noControlCharactersInRegex: filtering control characters is the point.
    if (!/[\u0000-\u001f\u007f]/.test(data)) cursor.editing += data;
    return undefined;
  }
  delete cursor.message;
  if (cursor.confirmDiscard && !matchesKey(data, "escape") && data !== "s")
    cursor.confirmDiscard = false;
  if (matchesKey(data, "up")) cursor.index = Math.max(0, cursor.index - 1);
  else if (matchesKey(data, "down"))
    cursor.index = Math.min(group.pins.length - 1, cursor.index + 1);
  else if (matchesKey(data, "left") || matchesKey(data, "right")) {
    const next = cursor.group + (matchesKey(data, "left") ? -1 : 1);
    cursor.group = (next + plan.groups.length) % plan.groups.length;
    cursor.index = Math.min(cursor.index, (plan.groups[cursor.group]?.pins.length ?? 1) - 1);
  } else if (matchesKey(data, "enter") || matchesKey(data, "return"))
    cursor.editing = plan.labels[pin] ?? "";
  else if (matchesKey(data, "delete") || matchesKey(data, "backspace")) plan.labels[pin] = "";
  else if (data === "s") return "save";
  else if (matchesKey(data, "escape")) {
    if (Object.keys(pinEdits(plan)).length === 0 || cursor.confirmDiscard) return "close";
    cursor.confirmDiscard = true;
    cursor.message = {
      text: "Unsaved labels. s saves them; esc again closes without saving.",
      level: "warning",
    };
  }
  return undefined;
}

/** What saving says, from editInfo's answer. */
export function saveMessage(
  result: {
    written: boolean;
    problems: {
      line?: number;
      message: string;
      path: string;
      severity: "error" | "warning";
      source: "tt-support-tools" | "tapeloop";
    }[];
  },
  count: number,
): string {
  if (result.written) return `Saved ${count} pin label${count === 1 ? "" : "s"} to info.yaml.`;
  return `Not saved: ${result.problems.map(formatInfoProblem).join("; ")}`;
}
