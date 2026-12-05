// The /shuttle panel (ADR 0011, Amendments, 2026-11-27): an existing project's shuttle and tile,
// asked as the new-project form's Shuttle and Tile steps ask them, in one overlay panel. The first
// step lists the shuttles open for the template's PDK, most useful first, then "Decide later", under
// a line for a newcomer when none has a tile for the public, with a box of the highlighted one's
// details; the second asks whether the user already holds a tile and
// says what the answer means for that shuttle. i (or F1) opens the shuttle information view in the
// same panel (data/shuttle-help.json, place "shuttle"); esc, i or F1 returns. The answers are
// written to .tapeloop/project.json by the command (core/shuttle.ts), never by this panel.
import { Key, matchesKey, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import {
  type InfoDoc,
  type ShuttleChoice,
  shuttleChoicesFor,
  shuttleDetail,
  shuttleHelpLink,
  shuttleStepHeading,
  type Template,
  TILE_CHOICES,
  type TileHold,
  templateNames,
  tileNote,
} from "@tapeloop/shared";
import { card } from "./box.ts";
import { firstFitting, hanging, sentenceForms, wholeSentences, windowChoices } from "./fit-text.ts";
import { type InfoState, infoInput, infoView } from "./info-view.ts";
import { finish, type Ink } from "./ink.ts";
import { BLOCK_GAP, layout, panel } from "./panel.ts";
import { type PanelSizing, shortenHint } from "./panel-host.ts";
import { headingInk } from "./template-card.ts";

export interface ShuttlePanelState {
  step: "shuttle" | "tile";
  choice: number;
  shuttle?: string;
  info?: InfoState;
}

export interface ShuttlePanelInput {
  template: Template;
  /** The project's recorded choice, which the panel starts from. */
  current?: ShuttleChoice;
  info: InfoDoc;
}

/** The step's choices. */
export function panelChoices(input: ShuttlePanelInput, state: ShuttlePanelState) {
  return state.step === "shuttle"
    ? shuttleChoicesFor(input.template)
    : TILE_CHOICES.map((c) => ({ value: c.value as string, label: c.label }));
}

/** A fresh state at the recorded shuttle, else the first (most useful) one. */
export function startState(input: ShuttlePanelInput): ShuttlePanelState {
  const choices = shuttleChoicesFor(input.template);
  const at = choices.findIndex((c) => c.value === input.current?.shuttle);
  return { step: "shuttle", choice: Math.max(0, at) };
}

const KEYS = "↑↓ choose · enter next · i info · esc cancel";
const KEYS_TILE = "↑↓ choose · enter save · i info · shift+tab back · esc cancel";

/** The panel's content rows at `width` by `rows`. */
export function shuttlePanelRows(
  input: ShuttlePanelInput,
  state: ShuttlePanelState,
  width: number,
  rows: number,
  k: Ink,
): string[] {
  const t = input.template;
  const header = k.bold(
    k.fg(
      "accent",
      firstFitting(
        templateNames(t).map((n) => `Shuttle · ${n}`),
        width,
      ),
    ),
  );
  if (state.info) return finish(infoView(input.info, state.info, width, rows, k, [header]), k);
  const shuttleStep = state.step === "shuttle";
  const label = shuttleStep ? "Shuttle" : "Your tile";
  const hint = shuttleStep
    ? `The shuttle you aim for, among those open on ${t.pin.pdk}; recorded as your intention only.`
    : `Do you already have a tile, through a workshop or a prepurchase? Tiles can be prepurchased at ${shuttleHelpLink("prepurchase").replace(/^https:\/\//, "")}.`;
  const choices = panelChoices(input, state);
  const value = choices[state.choice]?.value ?? "";
  const detail = shuttleStep ? shuttleDetail(t, value) : tileNote(t, state.shuttle, value);
  const title = shuttleStep ? (value === "later" ? "Decide later" : value) : "What this means";
  const keys = [k.fg("dim", shortenHint(shuttleStep ? KEYS : KEYS_TILE, width))];
  const field = [
    k.bold(k.fg("text", label)),
    ...wholeSentences(hint, width, 3, (l) => k.fg("muted", l)),
  ];
  const room = rows - (1 + BLOCK_GAP + field.length + BLOCK_GAP) - (BLOCK_GAP + keys.length);
  const body = choiceBody({
    // Above the shuttles, when none has a tile for the public, a line saying so (ADR 0011,
    // Amendments, 2026-12-05).
    heading: shuttleStep ? shuttleStepHeading(t) : undefined,
    labels: choices.map((c) => c.label),
    selected: state.choice,
    detail,
    title,
    width,
    rows: room,
    k,
  });
  return finish(layout([[header], field, ...body], { rows, footer: keys }), k);
}

/**
 * The Shuttle and Tile steps' body, in the new-project form and /shuttle alike: the heading for a
 * newcomer (in the heading colour, ADR 0006, Amendments, 2026-12-05, the second) above the choices,
 * then the highlighted one's details in a box, as blocks one gap apart, in at most `rows` rows.
 * Nothing is cut: a choice too long for a row wraps; where rows are short the details keep whole
 * lines from the start, boxed and then unboxed, the heading keeps whole sentences from its start
 * and then gives way, then the details go; a list that does not fit even alone shows a window of
 * whole choices around the selected one.
 */
export function choiceBody(o: {
  heading?: string | undefined;
  labels: readonly string[];
  selected: number;
  detail: readonly string[];
  title: string;
  width: number;
  rows: number;
  k: Ink;
}): string[][] {
  const { k, width: w } = o;
  const groups = o.labels.map((label, i) =>
    i === o.selected ? hanging("› ", label, w, (l) => k.fg("accent", l)) : hanging("  ", label, w),
  );
  const list = groups.flat();
  const heads = [
    ...(o.heading
      ? sentenceForms(o.heading).map((f) => wrapTextWithAnsi(f, w).map((l) => headingInk(k, l)))
      : []),
    [],
  ];
  const inner = Math.max(1, w - 4);
  const boxed = (n: number) =>
    card(
      k,
      w,
      o.title,
      "",
      o.detail.slice(0, n).flatMap((l) => wrapTextWithAnsi(k.fg("text", l), inner)),
    );
  const unboxed = (n: number) =>
    o.detail.slice(0, n).flatMap((l) => wrapTextWithAnsi(k.fg("text", l), w));
  const fits = (blocks: string[][]) =>
    blocks
      .filter((b) => b.length > 0)
      .reduce((n, b, i) => n + b.length + (i > 0 ? BLOCK_GAP : 0), 0) <= o.rows;
  // With details: the heading at its longest, then shorter, then without; the most whole lines.
  for (const head of heads) {
    const shown = [...head, ...list];
    for (let n = o.detail.length; n >= 1; n--)
      for (const d of [boxed(n), unboxed(n)]) if (fits([shown, d])) return [shown, d];
  }
  for (const head of heads) {
    const shown = [...head, ...list];
    if (fits([shown])) return [shown];
  }
  return [windowChoices(groups, o.selected, Math.max(1, o.rows), (l) => k.fg("muted", l))];
}

/** What a key did: nothing more to do, close without saving, or save this choice. */
export type PanelAction =
  | { kind: "none" }
  | { kind: "close" }
  | { kind: "save"; choice: { shuttle: string; tile: TileHold } };

/** The panel's keys, applied to `state`. */
export function shuttlePanelInput(
  input: ShuttlePanelInput,
  state: ShuttlePanelState,
  data: string,
  rows: number,
): PanelAction {
  const viewKeys = {
    matches: (d: string, action: string) =>
      action === "tui.select.cancel"
        ? matchesKey(d, "escape")
        : action === "tui.select.up"
          ? matchesKey(d, "up")
          : action === "tui.select.down"
            ? matchesKey(d, "down")
            : action === "tui.select.confirm"
              ? matchesKey(d, "enter")
              : false,
  };
  if (state.info) {
    if (infoInput(state.info, data, viewKeys, rows) === "close") delete state.info;
    return { kind: "none" };
  }
  if (data === "i" || matchesKey(data, Key.f1)) {
    state.info = { scroll: 0 };
    return { kind: "none" };
  }
  const choices = panelChoices(input, state);
  if (matchesKey(data, "escape")) return { kind: "close" };
  if (matchesKey(data, "up")) state.choice = Math.max(0, state.choice - 1);
  else if (matchesKey(data, "down")) state.choice = Math.min(choices.length - 1, state.choice + 1);
  else if (/^[1-9]$/.test(data) && Number(data) <= choices.length) state.choice = Number(data) - 1;
  else if (matchesKey(data, Key.shift("tab")) && state.step === "tile") {
    const at = shuttleChoicesFor(input.template).findIndex((c) => c.value === state.shuttle);
    state.step = "shuttle";
    state.choice = Math.max(0, at);
  } else if (matchesKey(data, "enter")) {
    const value = choices[state.choice]?.value;
    if (value === undefined) return { kind: "none" };
    if (state.step === "shuttle") {
      state.shuttle = value;
      state.step = "tile";
      const tile = input.current?.tile ?? "none";
      state.choice = Math.max(
        0,
        TILE_CHOICES.findIndex((c) => c.value === tile),
      );
      return { kind: "none" };
    }
    return { kind: "save", choice: { shuttle: state.shuttle ?? "later", tile: value as TileHold } };
  }
  return { kind: "none" };
}

/** The panel in its box: `width` columns, at most `height` rows. */
/**
 * The shuttle panel's size: most of the screen's width, as tall as the room (panel-host.ts). Below
 * 40 by 12 it says it needs more room.
 */
export const SHUTTLE_SIZING: PanelSizing = {
  want: (screen) => ({ width: Math.floor(screen.width * 0.8) }),
  min: { width: 40, height: 12 },
};

export function shuttlePanel(
  input: ShuttlePanelInput,
  state: ShuttlePanelState,
  width: number,
  height: number,
  k: Ink,
): string[] {
  return panel({ width, need: 60, maxRows: height, fill: k.fill }, (inner) =>
    shuttlePanelRows(input, state, inner, height - 2, k),
  );
}
