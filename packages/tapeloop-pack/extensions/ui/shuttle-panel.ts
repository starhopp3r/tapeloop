// The /shuttle panel (ADR 0011, Amendments, 2026-11-27): an existing project's shuttle and tile,
// asked as the new-project form's Shuttle and Tile steps ask them, in one overlay panel. The first
// step lists the shuttles open for the template's PDK, most useful first, then "Decide later", under
// a line for a newcomer when none has a tile for the public, with a box of the highlighted one's
// details; the second asks whether the user already holds a tile and
// says what the answer means for that shuttle. i (or F1) opens the shuttle information view in the
// same panel (data/shuttle-help.json, place "shuttle"); esc, i or F1 returns. Where the step leaves
// something out at its size, the keys say "i more" and the view opens with it in full (ADR 0006,
// Amendments, 2026-12-05, the third). The answers are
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
import {
  choiceForms,
  choiceLevels,
  firstFitting,
  formAt,
  hanging,
  sentenceForms,
  wholeSentences,
  windowChoices,
} from "./fit-text.ts";
import { type InfoState, infoInput, infoView } from "./info-view.ts";
import { finish, type Ink } from "./ink.ts";
import {
  choicesPart,
  leftOut,
  linesPart,
  type StepPart,
  textPart,
  withLeftOut,
} from "./left-out.ts";
import { BLOCK_GAP, blockRows, layout, panel } from "./panel.ts";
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

/** The step's choices, each with its shorter whole forms. */
export function panelChoices(
  input: ShuttlePanelInput,
  state: ShuttlePanelState,
): { value: string; label: string; forms?: readonly string[] }[] {
  return state.step === "shuttle"
    ? shuttleChoicesFor(input.template)
    : TILE_CHOICES.map((c) => ({ value: c.value as string, label: c.label, forms: c.forms }));
}

/** A fresh state at the recorded shuttle, else the first (most useful) one. */
export function startState(input: ShuttlePanelInput): ShuttlePanelState {
  const choices = shuttleChoicesFor(input.template);
  const at = choices.findIndex((c) => c.value === input.current?.shuttle);
  return { step: "shuttle", choice: Math.max(0, at) };
}

/** The key hints, with the pointer ("i more") in place of "i info" when the step left something out. */
function panelKeys(shuttleStep: boolean, more: boolean): string {
  const info = more ? "i more" : "i info";
  return shuttleStep
    ? `↑↓ choose · enter next · ${info} · esc cancel`
    : `↑↓ choose · enter save · ${info} · shift+tab back · esc cancel`;
}

/** The step's hint, as the new-project form's Shuttle and Tile steps say it. */
export function shuttlePanelHint(t: Template, step: ShuttlePanelState["step"]): string {
  return step === "shuttle"
    ? `The shuttle you aim for, among those open on ${t.pin.pdk}; recorded as your intention only.`
    : `Do you already have a tile, through a workshop or a prepurchase? Tiles can be prepurchased at ${shuttleHelpLink("prepurchase").replace(/^https:\/\//, "")}.`;
}

/** The panel's content rows at `width` by `rows`. */
export function shuttlePanelRows(
  input: ShuttlePanelInput,
  state: ShuttlePanelState,
  width: number,
  rows: number,
  k: Ink,
): string[] {
  return shuttleView(input, state, width, rows, k).rows;
}

/**
 * The information view's content for the panel drawn in `width` by `height` (as shuttlePanel): the
 * shuttle information, after what the step leaves out at that size. For the tests.
 */
export function shuttlePanelInfo(
  input: ShuttlePanelInput,
  state: ShuttlePanelState,
  width: number,
  height: number,
  k: Ink,
): InfoDoc {
  let doc = input.info;
  panel({ width, need: 60, maxRows: height, fill: k.fill }, (inner) => {
    doc = shuttleView(input, state, inner, height - 2, k).doc;
    return [];
  });
  return doc;
}

/** The panel's rows, and its information view's content, at `width` by `rows`. */
function shuttleView(
  input: ShuttlePanelInput,
  state: ShuttlePanelState,
  width: number,
  rows: number,
  k: Ink,
): { rows: string[]; doc: InfoDoc } {
  const t = input.template;
  const names = templateNames(t);
  const header = k.bold(
    k.fg(
      "accent",
      firstFitting(
        names.map((n) => `Shuttle · ${n}`),
        width,
      ),
    ),
  );
  const shuttleStep = state.step === "shuttle";
  const label = shuttleStep ? "Shuttle" : "Your tile";
  const hint = shuttlePanelHint(t, state.step);
  const choices = panelChoices(input, state);
  const value = choices[state.choice]?.value ?? "";
  const detail = shuttleStep ? shuttleDetail(t, value) : tileNote(t, state.shuttle, value);
  const title = shuttleStep ? (value === "later" ? "Decide later" : value) : "What this means";
  const heading = shuttleStep ? shuttleStepHeading(t) : undefined;
  const footer = (more: boolean) => [k.fg("dim", shortenHint(panelKeys(shuttleStep, more), width))];
  // The field's label and hint, and the body under them in the rows left. Where the choices do not
  // all fit even at their shortest forms, the hint gives way to them (ADR 0006, Amendments,
  // 2026-12-05, the third): it is then in the information view.
  const drawn = (withHint: boolean) => {
    const hintRows = withHint ? wholeSentences(hint, width, 3, (l) => k.fg("muted", l)) : [];
    let field = [k.bold(k.fg("text", label)), ...hintRows];
    const room = rows - (1 + BLOCK_GAP + field.length + BLOCK_GAP) - (BLOCK_GAP + 1);
    const body = choiceBody({
      // Above the shuttles, when none has a tile for the public, a line saying so (ADR 0011,
      // Amendments, 2026-12-05).
      heading,
      labels: choices.map((c) => c.label),
      forms: choices.map((c) => c.forms ?? []),
      selected: state.choice,
      detail,
      title,
      width,
      rows: room,
      k,
    });
    // A hint shortened to three rows takes the rows the body leaves spare.
    const spare = room - blockRows(body.blocks);
    if (withHint && body.whole && spare > 0) {
      const longer = wholeSentences(hint, width, hintRows.length + spare, (l) => k.fg("muted", l));
      if (longer.length > hintRows.length && longer.length <= hintRows.length + spare)
        field = [k.bold(k.fg("text", label)), ...longer];
    }
    return { blocks: [[header], field, ...body.blocks], whole: body.whole };
  };
  let step = drawn(true);
  if (!step.whole) step = drawn(false);
  // What the step leaves out at this size, said in full in the information view.
  const parts: StepPart[] = [
    { check: [names[0] ?? ""], blocks: [{ kind: "text", text: `Template: ${names[0] ?? ""}` }] },
    ...textPart(hint),
    ...textPart(heading),
    ...choicesPart(choices),
    ...linesPart(detail),
  ];
  const left = leftOut(parts, layout(step.blocks, { rows: rows - BLOCK_GAP - 1 }));
  const doc = withLeftOut(input.info, input.info.title, left) ?? input.info;
  if (state.info)
    return { rows: finish(infoView(doc, state.info, width, rows, k, [header]), k), doc };
  return {
    rows: finish(layout(step.blocks, { rows, footer: footer(left.length > 0) }), k),
    doc,
  };
}

/**
 * The Shuttle and Tile steps' body, in the new-project form and /shuttle alike: the heading for a
 * newcomer (in the heading colour, ADR 0006, Amendments, 2026-12-05, the second) above the choices,
 * then the highlighted one's details in a box, as blocks one gap apart, in at most `rows` rows.
 * Nothing is cut: a choice too long for a row wraps; where rows are short the choices take their
 * shorter whole forms first (ADR 0006, Amendments, 2026-12-05, the third), then the details keep
 * whole lines from the start, boxed and then unboxed, the heading keeps whole sentences from its
 * start and then gives way, then the details go; a list that does not fit even alone at its
 * shortest forms shows a window of whole choices around the selected one, and `whole` is false.
 */
export function choiceBody(o: {
  heading?: string | undefined;
  labels: readonly string[];
  /** Each label's shorter whole forms, longest first (Choice.forms). */
  forms?: readonly (readonly string[])[];
  selected: number;
  detail: readonly string[];
  title: string;
  width: number;
  rows: number;
  k: Ink;
}): { blocks: string[][]; whole: boolean } {
  const { k, width: w } = o;
  const all = o.labels.map((label, i) => choiceForms(label, o.forms?.[i]));
  const lists = choiceLevels(all).map((level) =>
    all.map((f, i) =>
      i === o.selected
        ? hanging("› ", formAt(f, level), w, (l) => k.fg("accent", l))
        : hanging("  ", formAt(f, level), w),
    ),
  );
  const heads = [
    ...(o.heading
      ? sentenceForms(o.heading).map((f) => wrapTextWithAnsi(f, w).map((l) => headingInk(k, l)))
      : []),
    [],
  ];
  const inner = Math.max(1, w - 4);
  const detailRows = new Map<string, string[]>();
  const boxed = (n: number) => {
    const key = `b${n}`;
    let d = detailRows.get(key);
    if (!d) {
      d = card(
        k,
        w,
        o.title,
        "",
        o.detail.slice(0, n).flatMap((l) => wrapTextWithAnsi(k.fg("text", l), inner)),
      );
      detailRows.set(key, d);
    }
    return d;
  };
  const unboxed = (n: number) => {
    const key = `u${n}`;
    let d = detailRows.get(key);
    if (!d) {
      d = o.detail.slice(0, n).flatMap((l) => wrapTextWithAnsi(k.fg("text", l), w));
      detailRows.set(key, d);
    }
    return d;
  };
  const fits = (blocks: string[][]) =>
    blocks
      .filter((b) => b.length > 0)
      .reduce((n, b, i) => n + b.length + (i > 0 ? BLOCK_GAP : 0), 0) <= o.rows;
  // With details: the heading at its longest, then shorter, then without; the most whole lines;
  // the longest forms of the choices.
  for (const head of heads)
    for (let n = o.detail.length; n >= 1; n--)
      for (const groups of lists) {
        const shown = [...head, ...groups.flat()];
        for (const d of [boxed(n), unboxed(n)])
          if (fits([shown, d])) return { blocks: [shown, d], whole: true };
      }
  for (const head of heads)
    for (const groups of lists) {
      const shown = [...head, ...groups.flat()];
      if (fits([shown])) return { blocks: [shown], whole: true };
    }
  const shortest = lists[lists.length - 1] ?? [];
  return {
    blocks: [windowChoices(shortest, o.selected, Math.max(1, o.rows), (l) => k.fg("muted", l))],
    whole: false,
  };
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
