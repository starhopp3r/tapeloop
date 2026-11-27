// The new-project form in the TUI: one overlay panel that opens once and stays until the project
// is created or the form is cancelled (ADR 0006, Amendments, 2026-11-26). Each step changes the
// panel's contents in place; its width, height and position never change, so moving between steps
// redraws only the lines that differ. The steps and their validation are ProjectForm's
// (packages/shared/src/project/form.ts); RPC mode keeps the dialog wizard.
//
//   New project · step 3 of 10
//
//   ╭─ Project configuration ──────────────╮
//   │ Template          SkyWater 130, …    │   the answers given, dimmed
//   │ Project title     Adder              │
//   ╰──────────────────────────────────────╯
//
//   Author                                     the field, a one-line hint
//   Your name, as info.yaml and the datasheet show it.
//
//   > Octo Cat▌                                the input or the choices; an error or a
//                                              question under it, in the same panel
//   enter next · shift+tab back · esc cancel
//
// A step with information (Step.info: the shuttle, tile and pins steps) opens it with i while its
// field is empty, or F1 at any time: the view replaces the step's contents in the same panel
// (info-view.ts) and esc, i or F1 returns to the step with its text as it was. On a choice step, i
// opens it at any time.
//
// A choice may carry a note, one dim line under it: the Pins step's "Plan pins later", the default,
// says how the pins get planned (ADR 0002, Amendments, 2026-11-27); "Name pins now" goes on to the
// pin names step.
//
// The shuttle step lists the shuttles open for the template's PDK, most useful first, then
// "Decide later", with a box of the highlighted one's details under the list; the tile step says
// what its highlighted answer means for that shuttle (ADR 0002, Amendments, 2026-11-27).
import type { KeybindingsManager } from "@earendil-works/pi-coding-agent";
import { Input, Key, matchesKey, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import type { GithubUser, ProjectForm, ProjectRequest } from "@tapeloop/shared";
import { card, type Frame } from "./box.ts";
import { detectCaps, type UiCaps } from "./caps.ts";
import { type InfoState, infoInput, infoKeyHint, infoView, opensInfo } from "./info-view.ts";
import { finish, ink, type ThemeLike } from "./ink.ts";
import { BLOCK_GAP, layout, panel } from "./panel.ts";
import { boxPlace, type PanelSizing, panelBox, type Size, shortenHint } from "./panel-host.ts";
import { type CardTheme, cardNeed, renderCard } from "./template-card.ts";

/**
 * Rows of answers the "Project configuration" box holds at full height: at most ten answers come before a step
 * (the summary, the eleventh step after them, shows its own box).
 */
export const ANSWER_ROWS = 10;
/** The title of the box that lists the answers given. */
export const ANSWERS_TITLE = "Project configuration";
/** Rows under a field's hint for its input or choices, an error or a question: a template card fits. */
export const BODY_ROWS = 12;
/**
 * Every row of the panel at full height: padding (2), header and blank (2), the answers box (its
 * rows and 2 borders), blank, label, two hint rows, blank, the body, blank and the keys (2).
 */
export const FORM_ROWS = 2 + 2 + ANSWER_ROWS + 2 + 1 + 1 + 2 + 1 + BODY_ROWS + 2;

/** The panel's height for a terminal: the full height, or nine tenths of the screen. */
export function formHeight(terminalRows: number): number {
  return Math.min(FORM_ROWS, Math.floor(terminalRows * 0.9));
}

/** The smallest box the form is drawn in; below it the host says it needs more room. */
export const FORM_MIN = { width: 40, height: 16 };

/**
 * The form's size (panel-host.ts): wide enough for a template card and most of the screen, the
 * full height or nine tenths of the screen. The creation cover uses the same, so it sits exactly
 * where the form was.
 */
export function formSizing(form: ProjectForm): PanelSizing {
  return {
    want: (screen) => ({
      width: Math.max(formNeed(form) + 4, Math.floor(screen.width * 0.8)),
      height: formHeight(screen.height),
    }),
    min: FORM_MIN,
  };
}

/** Columns the form's content needs uncut: the widest template card. */
export function formNeed(form: ProjectForm): number {
  return cardNeed(form.templates);
}

type Keys = Pick<KeybindingsManager, "matches">;

/** What the form ends with: the request to create, or undefined when cancelled. */
export type FormDone = (request: ProjectRequest | undefined) => void;

export interface FormOptions {
  /** The terminal's rows, read on every render. */
  rows: () => number;
  caps?: UiCaps;
  frame?: Frame;
  /**
   * The GitHub username lookup. The form opens without waiting for it; when it answers, the top
   * module suggestion includes the username, unless the user has already edited the field.
   */
  githubUser?: Promise<GithubUser | undefined>;
}

/** The component ctx.ui.custom shows as the overlay. */
export function projectFormComponent(
  form: ProjectForm,
  theme: ThemeLike & CardTheme,
  keys: Keys,
  done: FormDone,
  requestRender: () => void,
  options: FormOptions,
) {
  const caps = options.caps ?? detectCaps();
  const k = ink(theme, caps);
  let input = new Input();
  let choice = 0;
  let discard = false;
  /** The height the form was last drawn at, for scrolling its information view by a page. */
  let lastHeight = formHeight(options.rows());
  /** The step's information view, while open. */
  let info: InfoState | undefined;
  let focused = false;
  let cache: { key: string; lines: string[] } | undefined;

  /**
   * Puts `value` in a fresh input with the cursor at its end, so editing a suggestion appends to
   * it. Input.setValue keeps the previous cursor column; a paste is its public way to place text
   * and move the cursor after it.
   */
  const setText = (value: string) => {
    input = new Input();
    input.focused = focused;
    if (value !== "") input.handleInput(`\x1b[200~${value}\x1b[201~`);
  };

  /** Loads the current step's starting value into the input or the choice list. */
  const load = () => {
    const step = form.step();
    form.entered();
    if (step.kind === "text") setText(form.draft());
    else
      choice = Math.max(
        0,
        (step.choices ?? []).findIndex((c) => c.value === form.initial()),
      );
  };
  load();

  const changed = () => {
    cache = undefined;
    requestRender();
  };

  let closed = false;
  const close: FormDone = (request) => {
    closed = true;
    done(request);
  };
  void options.githubUser
    ?.then((user) => {
      if (closed || !user) return;
      // On the top module step, text still showing the old suggestion is not an edit: replace it.
      const showing = form.current() === "topModule" ? form.draft() : undefined;
      form.setGithubUser(user);
      if (showing !== undefined && input.getValue() === showing) setText(form.draft());
      changed();
    })
    .catch(() => {});

  /** Something would be lost: an answer given in this form, or text typed into this step. */
  const wouldLose = () =>
    form.hasUserValues() ||
    (form.step().kind === "text" && input.getValue().trim() !== form.draft().trim());

  const cancel = () => {
    if (wouldLose()) {
      discard = true;
      changed();
    } else close(undefined);
  };

  const after = (r: ReturnType<ProjectForm["submit"]>) => {
    if (r === "create") {
      const request = form.request();
      if (request) close(request);
      return;
    }
    if (r === "cancel") {
      cancel();
      return;
    }
    if (r === "next") load();
    changed();
  };

  function keysLine(): string {
    if (discard) return "enter discard · esc keep editing";
    if (form.asks.length > 0) return "enter yes · esc no, change it";
    const back = form.index > 0 ? " · shift+tab back" : "";
    const step = form.step();
    const text = step.kind === "text";
    const more = step.info ? ` · ${infoKeyHint(text, input.getValue() === "")}` : "";
    // Shortened from the right when narrow (shortenHint), so the information key goes before back.
    if (step.id === "create") return `↑↓ choose · enter confirm${more}${back} · esc cancel`;
    if (step.kind === "choice") return `↑↓ choose · enter next${more}${back} · esc cancel`;
    return `enter next${more}${back} · esc cancel`;
  }

  /**
   * The step's body as blocks, which layout() puts one gap apart: the input or the choices, then
   * the template's card, the error, the open question or the discard ask. `rows` is the room.
   */
  function body(w: number, rows: number, theme: CardTheme): string[][] {
    const step = form.step();
    const after: string[] = [];
    if (discard) after.push(...discardNote(w));
    else if (form.asks[0]) {
      after.push(k.bold(k.fg("accent", form.asks[0].title)));
      for (const l of wrapTextWithAnsi(form.asks[0].message, w)) after.push(k.fg("text", l));
    } else if (form.error) {
      for (const l of wrapTextWithAnsi(form.error, w)) after.push(k.fg("warning", l));
    }
    if (step.kind === "text") return [input.render(w), after];
    const choices = step.choices ?? [];
    if (step.id === "template") {
      const list = choices.map((c, i) =>
        i === choice ? k.fg("accent", `› ${i + 1}  ${c.label}`) : `  ${i + 1}  ${c.label}`,
      );
      const t = form.templates[choice];
      // The highlighted template's card when nothing else follows: whole, else without its
      // summary, then without the next shuttle and the moved line, then without page addresses
      // and notes, then without release times (the open shuttles are never left out), else not at
      // all.
      if (!t || after.length > 0) return [list, after];
      for (const compact of [0, 1, 2, 3, 4] as const) {
        const card = renderCard(t, choice, true, w, theme, options.frame, compact);
        if (list.length + BLOCK_GAP + card.length <= rows) return [list, card];
      }
      return [list, after];
    }
    if ((step.id === "shuttle" || step.id === "tile") && after.length === 0) {
      const value = choices[choice]?.value ?? "";
      const list = choices.map((c, i) =>
        i === choice ? k.fg("accent", `› ${c.label}`) : `  ${c.label}`,
      );
      const detail = step.id === "shuttle" ? form.shuttleDetail(value) : form.tileNote(value);
      if (detail.length === 0) return [list];
      const inner = Math.max(1, w - 4);
      const rowsOf = detail.flatMap((l) => wrapTextWithAnsi(k.fg("text", l), inner));
      const title =
        step.id === "shuttle" ? (value === "later" ? "Decide later" : value) : "What this means";
      const boxed = card(k, w, title, "", rowsOf);
      if (list.length + BLOCK_GAP + boxed.length <= rows) return [list, boxed];
      // Short rows: the details unboxed, cut to the room left.
      const room = Math.max(0, rows - list.length - BLOCK_GAP);
      return [list, detail.flatMap((l) => wrapTextWithAnsi(k.fg("text", l), w)).slice(0, room)];
    }
    const room = Math.max(1, rows - (after.length > 0 ? after.length + BLOCK_GAP : 0));
    if (choices.some((c) => c.note)) {
      // Choices with notes: each note under its choice, when they all fit.
      const list = choices.flatMap((c, i) => [
        i === choice ? k.fg("accent", `› ${c.label}`) : `  ${c.label}`,
        ...(c.note
          ? wrapTextWithAnsi(c.note, Math.max(1, w - 4)).map((l) => k.fg("muted", `    ${l}`))
          : []),
      ]);
      if (list.length <= room) return [list, after];
    }
    const visible = choices.length > room ? Math.max(1, room - 1) : choices.length;
    const start = Math.max(0, Math.min(choice - Math.floor(visible / 2), choices.length - visible));
    const list: string[] = [];
    for (let i = start; i < Math.min(choices.length, start + visible); i++) {
      const c = choices[i] as { label: string };
      list.push(i === choice ? k.fg("accent", `› ${c.label}`) : `  ${c.label}`);
    }
    if (choices.length > visible) list.push(k.fg("muted", `  (${choice + 1}/${choices.length})`));
    return [list, after];
  }

  /**
   * The rows of the panel's content. Every step has the same blocks, one gap apart (layout()):
   * the header, a box (the answers so far, or the summary), the label with its hint, the body; the
   * keys at the bottom. The box keeps one height for every step of its kind, sized for the longest
   * hint (two rows), so the label never moves while answering; spare rows go above the keys.
   */
  function content(w: number, rows: number): string[] {
    const { step, total } = form.progress();
    const header = k.bold(k.fg("accent", `New project · step ${step} of ${total}`));
    const s = form.step();
    if (info && s.info) return finish(infoView(s.info, info, w, rows, k, [header]), k);
    const hint = wrapTextWithAnsi(k.fg("muted", s.hint), w).slice(0, 2);
    const fieldBlock = [k.bold(k.fg("text", s.label)), ...hint];
    const keys = [k.fg("dim", shortenHint(keysLine(), w))];
    // Rows every step spends outside its box and body: header, the gaps, the box's borders, the
    // label, two hint rows, and the keys with their gap.
    const around = 1 + BLOCK_GAP + 2 + BLOCK_GAP + 1 + 2 + BLOCK_GAP + BLOCK_GAP + 1;
    let box: string[];
    let bodyBlocks: string[][];
    if (s.id === "create") {
      // The summary box keeps room below Create and Cancel for the discard question.
      const choices = (s.choices ?? []).map((c, i) =>
        i === choice ? k.fg("accent", `› ${c.label}`) : `  ${c.label}`,
      );
      const reserve = BLOCK_GAP + 3;
      const boxRows = Math.max(1, rows - around - BLOCK_GAP - choices.length - reserve);
      const summary = form
        .summary()
        .flatMap((l) => wrapTextWithAnsi(k.fg("text", l), Math.max(1, w - 4)));
      const shown =
        summary.length <= boxRows
          ? summary
          : [
              ...summary.slice(0, boxRows - 1),
              k.fg("muted", `… ${summary.length - boxRows + 1} more lines`),
            ];
      box = card(k, w, "Summary", "", pad(shown, boxRows));
      bodyBlocks = [choices, discard ? discardNote(w) : []];
    } else {
      const answerRows = Math.max(1, Math.min(ANSWER_ROWS, rows - around - BODY_ROWS));
      const answers = form
        .shown()
        .map((a) => `${k.fg("muted", a.label.padEnd(18))}${k.fg("dim", a.value)}`);
      const shownAnswers =
        answers.length === 0
          ? [k.fg("dim", "Nothing yet")]
          : answers.length <= answerRows
            ? answers
            : [
                k.fg("dim", `… ${answers.length - answerRows + 1} earlier`),
                ...answers.slice(-(answerRows - 1)),
              ];
      box = card(k, w, ANSWERS_TITLE, "", pad(shownAnswers, answerRows));
      const room =
        rows -
        (1 + BLOCK_GAP + box.length + BLOCK_GAP + fieldBlock.length + BLOCK_GAP) -
        (BLOCK_GAP + 1);
      bodyBlocks = body(w, room, theme);
    }
    return finish(layout([[header], box, fieldBlock, ...bodyBlocks], { rows, footer: keys }), k);
  }

  /** The question shown when cancelling would lose what was entered. */
  function discardNote(w: number): string[] {
    return [
      k.bold(k.fg("warning", "Discard what you entered?")),
      ...wrapTextWithAnsi(k.fg("text", "The form closes and nothing is created."), w),
    ];
  }

  return {
    get focused() {
      return focused;
    },
    set focused(value: boolean) {
      focused = value;
      input.focused = value;
    },
    /** The form, for tests. */
    form,
    render(b: number | Size): string[] {
      const width = typeof b === "number" ? b : b.width;
      const height = typeof b === "number" ? formHeight(options.rows()) : b.height;
      lastHeight = height;
      const key = `${width}x${height}:${input.getValue()}:${form.index}:${choice}:${discard}:${form.error}:${form.asks.length}:${focused}:${info ? info.scroll : "-"}`;
      if (cache?.key === key) return cache.lines;
      const lines = panel({ width, need: formNeed(form), maxRows: height, fill: k.fill }, (inner) =>
        content(inner, height - 2),
      );
      cache = { key, lines };
      return lines;
    },
    handleInput(data: string): void {
      if (discard) {
        if (keys.matches(data, "tui.select.confirm")) close(undefined);
        else if (keys.matches(data, "tui.select.cancel")) {
          discard = false;
          changed();
        }
        return;
      }
      if (form.asks.length > 0) {
        if (keys.matches(data, "tui.select.confirm")) after(form.answerAsk(true));
        else if (keys.matches(data, "tui.select.cancel") || matchesKey(data, Key.shift("tab"))) {
          form.answerAsk(false);
          changed();
        }
        return;
      }
      const current = form.step();
      if (info) {
        if (infoInput(info, data, keys, lastHeight) === "close") info = undefined;
        changed();
        return;
      }
      if (current.info && opensInfo(data, current.kind === "text", input.getValue() === "")) {
        info = { scroll: 0 };
        changed();
        return;
      }
      if (keys.matches(data, "tui.select.cancel")) {
        cancel();
        return;
      }
      if (matchesKey(data, Key.shift("tab"))) {
        // What was typed here is kept for when the user comes back.
        if (form.back(form.step().kind === "text" ? input.getValue() : undefined)) load();
        changed();
        return;
      }
      const step = form.step();
      if (step.kind === "text") {
        if (keys.matches(data, "tui.select.confirm")) after(form.submit(input.getValue()));
        else {
          input.handleInput(data);
          changed();
        }
        return;
      }
      const choices = step.choices ?? [];
      if (keys.matches(data, "tui.select.up")) choice = Math.max(0, choice - 1);
      else if (keys.matches(data, "tui.select.down"))
        choice = Math.min(choices.length - 1, choice + 1);
      else if (/^[1-9]$/.test(data) && Number(data) <= choices.length) choice = Number(data) - 1;
      else if (keys.matches(data, "tui.select.confirm")) {
        const c = choices[choice];
        if (c) after(form.submit(c.value));
        return;
      } else return;
      changed();
    },
    invalidate(): void {
      cache = undefined;
    },
  };
}

/** Exactly `n` rows: cut, or padded with blank rows. */
function pad(rows: readonly string[], n: number): string[] {
  const out = rows.slice(0, Math.max(0, n));
  while (out.length < n) out.push("");
  return out;
}

/**
 * Where the host puts the form's panel on a terminal of `cols` by `rows` (panel-host.ts: the box
 * from formSizing, centred inside the margins).
 */
export function formRect(form: ProjectForm, cols: number, rows: number) {
  const screen = { width: cols, height: rows };
  const box = panelBox(screen, formSizing(form)) ?? { width: cols, height: rows };
  return { ...boxPlace(screen, box), ...box };
}

/**
 * The screen while a project is created and opened (ADR 0006, Amendments, 2026-11-26): the form's
 * panel where it was, saying what is happening, and nothing else, so neither the old session's
 * screen nor what Pi shows while it loads the new one is seen. A full-screen overlay put on the TUI
 * itself (not through ctx.ui.custom, whose overlays a session switch removes); `hide()` ends it.
 */
export function creationCover(
  form: ProjectForm,
  theme: ThemeLike,
  options: { rows: () => number; caps?: UiCaps },
) {
  const caps = options.caps ?? detectCaps();
  const k = ink(theme, caps);
  let lines: string[] = [];
  const title = "New project · creating";
  return {
    /** The progress shown under the heading; the last line is the newest. */
    setLines(next: string[]): void {
      lines = next;
    },
    /** The cover's panel in its box; the host centres it on a blank screen (hostedOverlay). */
    render(box: Size): string[] {
      return panel(
        { width: box.width, need: formNeed(form), maxRows: box.height, fill: k.fill },
        (inner) =>
          finish(
            layout(
              [
                [k.bold(k.fg("accent", title))],
                lines.flatMap((l, i) =>
                  wrapTextWithAnsi(k.fg(i === lines.length - 1 ? "text" : "muted", l), inner),
                ),
              ],
              { rows: box.height - 2 },
            ),
            k,
          ),
      );
    },
    handleInput(): void {},
    invalidate(): void {},
  };
}
