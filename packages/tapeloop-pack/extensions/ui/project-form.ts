// The new-project form in the TUI: one overlay panel that opens once and stays until the project
// is created or the form is cancelled (ADR 0006, Amendments, 2026-11-26). Each step changes the
// panel's contents in place; its width, height and position never change, so moving between steps
// redraws only the lines that differ. The steps and their validation are ProjectForm's
// (packages/shared/src/project/form.ts); RPC mode keeps the dialog wizard.
//
//   New project · step 3 of 10
//
//   ╭─ So far ─────────────────────────────╮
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
import type { KeybindingsManager } from "@earendil-works/pi-coding-agent";
import { Input, Key, matchesKey, truncateToWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import type { ProjectForm, ProjectRequest } from "@tapeloop/shared";
import { card, type Frame } from "./box.ts";
import { detectCaps, type UiCaps } from "./caps.ts";
import { finish, ink, type ThemeLike } from "./ink.ts";
import { panel } from "./panel.ts";
import { type CardTheme, chooserNeed, renderCard } from "./template-chooser.ts";

/**
 * Rows of answers the "So far" box holds at full height: at most ten answers come before a step
 * (the summary, the eleventh step after them, shows its own box).
 */
export const ANSWER_ROWS = 10;
/** Rows under a field's hint for its input or choices, an error or a question: a template card fits. */
export const BODY_ROWS = 12;
/**
 * Every row of the panel at full height: padding (2), header and blank (2), the answers box (its
 * rows and 2 borders), blank, label, two hint rows, blank, the body, blank and the keys (2).
 */
export const FORM_ROWS = 2 + 2 + ANSWER_ROWS + 2 + 1 + 1 + 2 + 1 + BODY_ROWS + 2;

/** The panel's height for a terminal: the full height, or the most the overlay may take. */
export function formHeight(terminalRows: number): number {
  return Math.max(16, Math.min(FORM_ROWS, Math.floor(terminalRows * 0.9)));
}

/** Columns the form's content needs uncut: the widest template card. */
export function formNeed(form: ProjectForm): number {
  return chooserNeed(form.templates);
}

type Keys = Pick<KeybindingsManager, "matches">;

/** What the form ends with: the request to create, or undefined when cancelled. */
export type FormDone = (request: ProjectRequest | undefined) => void;

export interface FormOptions {
  /** The terminal's rows, read on every render. */
  rows: () => number;
  caps?: UiCaps;
  frame?: Frame;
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
  const input = new Input();
  let choice = 0;
  let discard = false;
  let focused = false;
  let cache: { key: string; lines: string[] } | undefined;

  /** Loads the current step's starting value into the input or the choice list. */
  const load = () => {
    const step = form.step();
    form.entered();
    if (step.kind === "text") input.setValue(form.draft());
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

  /** Something would be lost: an answer given in this form, or text typed into this step. */
  const wouldLose = () =>
    form.hasUserValues() ||
    (form.step().kind === "text" && input.getValue().trim() !== form.draft().trim());

  const cancel = () => {
    if (wouldLose()) {
      discard = true;
      changed();
    } else done(undefined);
  };

  const after = (r: ReturnType<ProjectForm["submit"]>) => {
    if (r === "create") {
      const request = form.request();
      if (request) done(request);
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
    if (step.id === "create") return `↑↓ choose · enter confirm${back} · esc cancel`;
    if (step.kind === "choice") return `↑↓ choose · enter next${back} · esc cancel`;
    return `enter next${back} · esc cancel`;
  }

  /** The body: the input or the choices, then the error, the open question or the discard ask. */
  function body(w: number, rows: number, theme: CardTheme): string[] {
    const step = form.step();
    const out: string[] = [];
    if (step.kind === "text") {
      out.push(...input.render(w));
    } else if (step.id === "template") {
      const choices = step.choices ?? [];
      choices.forEach((c, i) => {
        out.push(
          i === choice ? k.fg("accent", `› ${i + 1}  ${c.label}`) : `  ${i + 1}  ${c.label}`,
        );
      });
      const t = form.templates[choice];
      const room = rows - out.length - 1;
      if (t) {
        // The highlighted template's card, whole or not at all.
        const shown = renderCard(t, choice, true, w, theme, options.frame);
        if (shown.length <= room) out.push("", ...shown);
      }
    } else {
      const choices = step.choices ?? [];
      const visible = Math.max(1, rows - (choices.length > rows ? 1 : 0) - 2);
      const start = Math.max(
        0,
        Math.min(choice - Math.floor(visible / 2), choices.length - visible),
      );
      for (let i = start; i < Math.min(choices.length, start + visible); i++) {
        const c = choices[i] as { label: string };
        out.push(i === choice ? k.fg("accent", `› ${c.label}`) : `  ${c.label}`);
      }
      if (choices.length > visible) out.push(k.fg("muted", `  (${choice + 1}/${choices.length})`));
    }
    const note = (title: string, message: string, color: "warning" | "accent") => {
      out.push("", k.bold(k.fg(color, title)));
      for (const l of wrapTextWithAnsi(message, w)) out.push(k.fg("text", l));
    };
    if (discard) out.push("", ...discardNote(w));
    else if (form.asks[0]) note(form.asks[0].title, form.asks[0].message, "accent");
    else if (form.error) {
      out.push("");
      for (const l of wrapTextWithAnsi(form.error, w)) out.push(k.fg("warning", l));
    }
    return out;
  }

  function content(w: number, rows: number): string[] {
    const { step, total } = form.progress();
    const header = k.bold(k.fg("accent", `New project · step ${step} of ${total}`));
    // Rows between the header block and the keys: the same for every step.
    const middle = rows - 4;
    const s = form.step();
    let mid: string[];
    if (s.id === "create") {
      // The summary box, then Create and Cancel, then room for the discard question.
      const choices = (s.choices ?? []).map((c, i) =>
        i === choice ? k.fg("accent", `› ${c.label}`) : `  ${c.label}`,
      );
      const reserve = 4;
      const boxRows = Math.max(1, middle - 2 - 1 - choices.length - reserve);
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
      mid = [
        ...card(k, w, "Summary", "", pad(shown, boxRows)),
        "",
        ...choices,
        ...pad(discard ? ["", ...discardNote(w)] : [], reserve),
      ];
    } else {
      // At full height: answers box, blank, label, hint (2), blank, body.
      const fixed = 2 + 1 + 1 + 2 + 1;
      const space = middle - fixed;
      const bodyRows = Math.max(3, Math.min(BODY_ROWS, space - 1));
      const answerRows = Math.max(1, space - bodyRows);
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
      const hint = wrapTextWithAnsi(k.fg("muted", s.hint), w).slice(0, 2);
      mid = [
        ...card(k, w, "So far", "", pad(shownAnswers, answerRows)),
        "",
        k.bold(k.fg("text", s.label)),
        ...pad(hint, 2),
        "",
        ...pad(body(w, bodyRows, theme).slice(0, bodyRows), bodyRows),
      ];
    }
    return finish(
      [
        header,
        "",
        ...pad(mid, middle).slice(0, middle),
        "",
        k.fg("dim", truncateToWidth(keysLine(), w, "…")),
      ],
      k,
    );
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
    render(width: number): string[] {
      const height = formHeight(options.rows());
      const key = `${width}x${height}:${input.getValue()}:${form.index}:${choice}:${discard}:${form.error}:${form.asks.length}:${focused}`;
      if (cache?.key === key) return cache.lines;
      const lines = panel({ width, need: formNeed(form), maxRows: height, fill: k.fill }, (inner) =>
        content(inner, height - 2),
      );
      cache = { key, lines };
      return lines;
    },
    handleInput(data: string): void {
      if (discard) {
        if (keys.matches(data, "tui.select.confirm")) done(undefined);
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
