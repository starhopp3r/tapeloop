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
import { Input, Key, matchesKey, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import {
  type GithubUser,
  liveInfo,
  liveNow,
  movedTemplatesParts,
  noticeForms,
  type ProjectForm,
  type ProjectRequest,
  shuttleSummaryWarns,
} from "@tapeloop/shared";
import { card, type Frame } from "./box.ts";
import { detectCaps, type UiCaps } from "./caps.ts";
import { firstFitting, fitForms, hanging, wholeSentences, windowChoices } from "./fit-text.ts";
import { type InfoState, infoInput, infoKeyHint, infoView, opensInfo } from "./info-view.ts";
import { finish, type Ink, ink, type ThemeLike } from "./ink.ts";
import { BLOCK_GAP, layout, panel } from "./panel.ts";
import {
  boxPlace,
  fitBlocks,
  type PanelSizing,
  panelBox,
  type Size,
  shortenHint,
} from "./panel-host.ts";
import { choiceBody } from "./shuttle-panel.ts";
import { CARD_LEVELS, type CardTheme, cardNeed, renderCard } from "./template-card.ts";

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
 * Rows a tall screen adds to the body beyond BODY_ROWS, so a template card lists each open shuttle
 * on a screen of 46 rows or more (ADR 0006, Amendments, 2026-12-05). The answers box keeps its ten
 * rows on a 40-row screen.
 */
export const BODY_EXTRA_ROWS = 6;
/**
 * Every row of the panel at full height: padding (2), header and blank (2), the answers box (its
 * rows and 2 borders), blank, label, two hint rows, blank, the body, blank and the keys (2).
 */
export const FORM_ROWS = 2 + 2 + ANSWER_ROWS + 2 + 1 + 1 + 2 + 1 + BODY_ROWS + BODY_EXTRA_ROWS + 2;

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
  /** The first summary row shown on the last step, and whether rows are hidden (pgup, pgdn). */
  let summaryScroll = 0;
  let summaryMore = false;
  /** The summary box's rows when last drawn, for scrolling by a page. */
  let summaryPage = 1;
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
    summaryScroll = 0;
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
    if (step.id === "create")
      return `↑↓ choose · enter confirm${summaryMore ? " · pgup/pgdn summary" : ""}${more}${back} · esc cancel`;
    if (step.kind === "choice") return `↑↓ choose · enter next${more}${back} · esc cancel`;
    return `enter next${more}${back} · esc cancel`;
  }

  /**
   * The step's body as blocks, which layout() puts one gap apart: the input or the choices, then
   * the template's card, the error, the open question or the discard ask. `rows` is the room.
   */
  /** What is asked or said under the field: the discard question, the open question or the error. */
  function question(w: number): string[] {
    const out: string[] = [];
    if (discard) out.push(...discardNote(w));
    else if (form.asks[0]) {
      out.push(k.bold(k.fg("accent", form.asks[0].title)));
      for (const l of wrapTextWithAnsi(form.asks[0].message, w)) out.push(k.fg("text", l));
    } else if (form.error) {
      for (const l of wrapTextWithAnsi(form.error, w)) out.push(k.fg("warning", l));
    }
    return out;
  }

  function body(w: number, rows: number, theme: CardTheme): string[][] {
    const step = form.step();
    const after = question(w);
    if (step.kind === "text") return [input.render(w), after];
    const choices = step.choices ?? [];
    // A choice too long for a row wraps under its label, never cut (ADR 0006, Amendments,
    // 2026-12-05, the second).
    const accent = (l: string) => k.fg("accent", l);
    if (step.id === "template") {
      const groups = choices.map((c, i) =>
        i === choice
          ? hanging(`› ${i + 1}  `, c.label, w, accent)
          : hanging(`  ${i + 1}  `, c.label, w),
      );
      const list = groups.flat();
      const t = form.templates[choice];
      // The highlighted template's card when nothing else follows, always (ADR 0006, Amendments,
      // 2026-12-05): whole, else shortened in steps (renderCard) under the whole list; where even
      // one line per state does not fit, under the highlighted template alone; one line at least.
      if (!t || after.length > 0)
        return [
          windowChoices(
            groups,
            choice,
            Math.max(1, rows - (after.length > 0 ? after.length + BLOCK_GAP : 0)),
            (l) => k.fg("muted", l),
          ),
          after,
        ];
      const label = choices[choice]?.label ?? "";
      const lead = `› ${choice + 1}  `;
      const of = `  (${choice + 1} of ${choices.length})`;
      const one =
        visibleWidth(`${lead}${label}${of}`) <= w
          ? [`${k.fg("accent", `${lead}${label}`)}${k.fg("muted", of)}`]
          : hanging(lead, label, w, accent);
      const cardAt = (level: (typeof CARD_LEVELS)[number]) =>
        renderCard(t, choice, true, w, theme, options.frame, level);
      const tries: [string[], (typeof CARD_LEVELS)[number][]][] = [
        [list, CARD_LEVELS.filter((l) => l < 7)],
        [one, CARD_LEVELS.filter((l) => l < 7)],
        [list, [7]],
      ];
      for (const [shown, levels] of tries)
        for (const level of levels) {
          const c = cardAt(level);
          if (shown.length + BLOCK_GAP + c.length <= rows) return [shown, c];
        }
      return [one, cardAt(7)];
    }
    if ((step.id === "shuttle" || step.id === "tile") && after.length === 0) {
      const value = choices[choice]?.value ?? "";
      return choiceBody({
        // Above the shuttles, when none has a tile for the public: a line saying so (ADR 0011,
        // Amendments, 2026-12-05), in the heading colour.
        heading: step.id === "shuttle" ? form.shuttleHeading() : undefined,
        labels: choices.map((c) => c.label),
        selected: choice,
        detail: step.id === "shuttle" ? form.shuttleDetail(value) : form.tileNote(value),
        title:
          step.id === "shuttle" ? (value === "later" ? "Decide later" : value) : "What this means",
        width: w,
        rows,
        k,
      });
    }
    const room = Math.max(1, rows - (after.length > 0 ? after.length + BLOCK_GAP : 0));
    const groups = choices.map((c, i) =>
      i === choice ? hanging("› ", c.label, w, accent) : hanging("  ", c.label, w),
    );
    // Choices with notes: each note under its choice, when they all fit.
    if (choices.some((c) => c.note)) {
      const noted = choices.flatMap((c, i) => [
        ...(groups[i] ?? []),
        ...(c.note
          ? wrapTextWithAnsi(c.note, Math.max(1, w - 4)).map((l) => k.fg("muted", `    ${l}`))
          : []),
      ]);
      if (noted.length <= room) return [noted, after];
    }
    return [windowChoices(groups, choice, room, (l) => k.fg("muted", l)), after];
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
    // Whole sentences from the hint's start, as many as two rows hold; never cut mid-sentence.
    const hint = wholeSentences(s.hint, w, 2, (l) => k.fg("muted", l));
    let fieldBlock = [k.bold(k.fg("text", s.label)), ...hint];
    const keys = [k.fg("dim", shortenHint(keysLine(), w))];
    // Rows every step spends outside its box and body: header, the gaps, the box's borders, the
    // label, two hint rows, and the keys with their gap.
    const around = 1 + BLOCK_GAP + 2 + BLOCK_GAP + 1 + 2 + BLOCK_GAP + BLOCK_GAP + 1;
    let box: string[];
    let bodyBlocks: string[][];
    if (s.id === "create") {
      // The summary scrolls (pgup, pgdn) with "↑/↓ N more", the shuttle line first, so its
      // warning is seen before Create on any screen (ADR 0006, Amendments, 2026-12-05). The
      // discard question takes the place of Create and Cancel (its keys answer it), so the box
      // keeps its height and the label stays.
      const choices = (s.choices ?? []).map((c, i) =>
        i === choice ? k.fg("accent", `› ${c.label}`) : `  ${c.label}`,
      );
      // Rows outside the box: those of every step, with this step's label and hint in place of
      // the three rows they allow for, and Create and Cancel or the discard question.
      const below = Math.max(choices.length, discardNote(w).length);
      const boxRows = Math.max(1, rows - (around - 3 + fieldBlock.length) - below);
      const inner = Math.max(1, w - 4);
      const request = form.request();
      const warns = request ? shuttleSummaryWarns(request.template, request.shuttleChoice) : false;
      const lines = form.summary();
      const at = lines.findIndex((l) => l.startsWith("Shuttle:"));
      const ordered = at > 0 ? [lines[at] as string, ...lines.filter((_, i) => i !== at)] : lines;
      const summary = ordered.flatMap((l) =>
        wrapTextWithAnsi(k.fg(warns && l.startsWith("Shuttle:") ? "warning" : "text", l), inner),
      );
      summaryPage = boxRows;
      const fitted = fitBlocks({
        body: summary,
        height: boxRows,
        width: inner,
        ink: k,
        scroll: summaryScroll,
      }) ?? { rows: summary.slice(0, boxRows), scroll: 0 };
      summaryScroll = fitted.scroll;
      const more = summary.length > boxRows;
      if (more !== summaryMore) {
        summaryMore = more;
        keys[0] = k.fg("dim", shortenHint(keysLine(), w));
      }
      box = card(k, w, "Summary", "", pad(fitted.rows, boxRows));
      bodyBlocks = [discard ? discardNote(w) : choices];
    } else {
      const answerRows = Math.max(1, Math.min(ANSWER_ROWS, rows - around - BODY_ROWS));
      const iw = Math.max(1, w - 4);
      const answers = form.shown().map((a) => answerRowsOf(k, a.label, a.forms, iw));
      let shownAnswers =
        answers.length === 0 ? [k.fg("dim", "Nothing yet")] : lastAnswers(k, answers, answerRows);
      // On the template step, the templates that moved upstream, in one notice, inside the panel
      // where it can be read (ADR 0011, Amendments, 2026-12-05): under the answers when it fits
      // whole; else, with nothing answered yet, in place of "Nothing yet", shortened by rule to
      // the longest of its whole-sentence forms that fits (noticeForms), never cut with "…"
      // (ADR 0006, Amendments, 2026-12-05, the second). A template that waits for newer tools is
      // a part of its own (ADR 0004, Amendments, 2026-12-05, "templates that need newer tools
      // wait"), shortened by the same rule.
      const now = liveNow();
      const parts =
        s.id === "template"
          ? movedTemplatesParts(form.templates, liveInfo(form.templates, now).templates, now)
          : [];
      if (parts.length > 0) {
        const forms = noticeForms(parts);
        const dim = (l: string) => k.fg("dim", l);
        const whole = wrapTextWithAnsi(forms[0] as string, iw).map(dim);
        if (shownAnswers.length + 1 + whole.length <= answerRows)
          shownAnswers = [...shownAnswers, "", ...whole];
        else if (answers.length === 0) shownAnswers = fitForms(forms, iw, answerRows, dim);
      }
      box = card(k, w, ANSWERS_TITLE, "", pad(shownAnswers, answerRows));
      let room =
        rows -
        (1 + BLOCK_GAP + box.length + BLOCK_GAP + fieldBlock.length + BLOCK_GAP) -
        (BLOCK_GAP + 1);
      // On a screen too short for the template's card at its smallest (one row for the
      // highlighted template and a one-line card), the answers box gives way: nothing is answered
      // before this step, and the card is never left out (ADR 0006, Amendments, 2026-12-05).
      const t = form.templates[choice];
      if (s.id === "template" && t && !discard && !form.asks[0] && !form.error) {
        const least =
          1 + BLOCK_GAP + renderCard(t, choice, true, w, theme, options.frame, 7).length;
        if (room < least) {
          room += box.length + BLOCK_GAP;
          box = [];
        }
      }
      // A question or an error under the field is always in view with the field's own row (the
      // input, or the selected choice) and the keys that answer it: where rows are short the
      // answers box gives way, then the hint (ADR 0006, Amendments, 2026-12-05, the second).
      const asked = question(w);
      if (asked.length > 0) {
        // The field's own rows: the input, or the selected choice (wrapped) and where it is.
        const c = s.choices?.[choice];
        const lead = s.id === "template" ? `› ${choice + 1}  ` : "› ";
        const own = s.kind === "text" || !c ? 1 : hanging(lead, c.label, w).length + 1;
        const least = own + BLOCK_GAP + asked.length;
        if (room < least && box.length > 0) {
          room += box.length + BLOCK_GAP;
          box = [];
        }
        if (room < least && fieldBlock.length > 1) {
          room += fieldBlock.length - 1;
          fieldBlock = fieldBlock.slice(0, 1);
        }
      }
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
      const key = `${width}x${height}:${input.getValue()}:${form.index}:${choice}:${discard}:${form.error}:${form.asks.length}:${focused}:${info ? info.scroll : "-"}:${summaryScroll}`;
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
      if (step.id === "create" && keys.matches(data, "tui.select.pageUp")) {
        summaryScroll = Math.max(0, summaryScroll - Math.max(1, summaryPage - 2));
        changed();
        return;
      }
      if (step.id === "create" && keys.matches(data, "tui.select.pageDown")) {
        summaryScroll += Math.max(1, summaryPage - 2);
        changed();
        return;
      }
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

/** The width of the answers box's label column. */
const LABEL_COLUMN = 18;

/**
 * An answer's rows in the answers box, `width` columns: the label in its column and the value
 * beside it (its longest whole form that fits, else its shortest), wrapped under itself when long; where that leaves the value fewer than 16 columns,
 * the label on its own row and the value under it. Never cut (ADR 0006, Amendments, 2026-12-05,
 * the second).
 */
function answerRowsOf(
  k: Pick<Ink, "fg">,
  label: string,
  forms: readonly string[],
  width: number,
): string[] {
  const col = LABEL_COLUMN;
  // The answer's longest whole form that fits beside the label, else its shortest, wrapped.
  const value = firstFitting(forms, width - col);
  if (width - col >= 16)
    return wrapTextWithAnsi(value, width - col).map((r, i) =>
      i === 0
        ? `${k.fg("muted", label.padEnd(col))}${k.fg("dim", r)}`
        : `${" ".repeat(col)}${k.fg("dim", r)}`,
    );
  return [
    k.fg("muted", label),
    ...wrapTextWithAnsi(value, Math.max(1, width - 2)).map((r) => `  ${k.fg("dim", r)}`),
  ];
}

/** The last answers that fit in `rows`, each whole, under "… N earlier" when any are left out. */
function lastAnswers(
  k: Pick<Ink, "fg">,
  answers: readonly (readonly string[])[],
  rows: number,
): string[] {
  const all = answers.flat();
  if (all.length <= rows) return all;
  const kept: (readonly string[])[] = [];
  let used = 0;
  for (let i = answers.length - 1; i >= 0; i--) {
    const a = answers[i] ?? [];
    if (used + a.length > rows - 1) break;
    kept.unshift(a);
    used += a.length;
  }
  return [k.fg("dim", `… ${answers.length - kept.length} earlier`), ...kept.flat()];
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
