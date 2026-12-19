// The question tool: the model asks the user one or more multiple-choice questions. Based on Pi's
// examples/extensions/question.ts and questionnaire.ts. In the TUI it is a custom component in the
// shared panel (panel.ts), with a tab per question when there are several; in RPC mode it uses plain select and input dialogs; in
// print and JSON modes there is nobody to ask, so it says so.
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
  Editor,
  type EditorTheme,
  Key,
  matchesKey,
  Text,
  visibleWidth,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import { Type } from "typebox";
import { detectCaps, type UiCaps } from "./caps.ts";
import { type ThemeLike as InkTheme, ink } from "./ink.ts";
import { PANEL_PAD_Y, type PanelTheme, panel, themeFill } from "./panel.ts";
import { fitBlocks, openPanel, type PanelSizing, type Size, shortenHint } from "./panel-host.ts";

/** The question panel: up to 100 columns, as tall as its content, at least 8 rows. */
export const QUESTION_SIZING: PanelSizing = {
  want: () => ({ width: 100 }),
  min: { width: 30, height: 8 },
};

export const QUESTION_TOOL = "question";
export const OTHER_LABEL = "Type something else";

export interface QuestionOption {
  label: string;
  description?: string;
}

export interface Question {
  id: string;
  /** Short name for the tab bar. */
  label: string;
  prompt: string;
  options: QuestionOption[];
  allowOther: boolean;
}

export interface Answer {
  id: string;
  label: string;
  wasCustom: boolean;
  /** 1-based option number, for a chosen option. */
  index?: number;
}

export interface QuestionDetails {
  questions: Question[];
  answers: Answer[];
  cancelled: boolean;
  /** Set when the questions could not be asked at all. */
  error?: string;
}

const OptionSchema = Type.Object({
  label: Type.String({ description: "What the user picks" }),
  description: Type.Optional(Type.String({ description: "One line shown under the option" })),
});

const QuestionSchema = Type.Object({
  id: Type.String({ description: "Identifier for this question, used in the answer" }),
  label: Type.Optional(
    Type.String({ description: "A word or two for the tab bar, e.g. 'Clock' or 'Tiles'" }),
  ),
  prompt: Type.String({ description: "The full question" }),
  options: Type.Array(OptionSchema, { description: "Two to six choices", minItems: 1 }),
  allowOther: Type.Optional(
    Type.Boolean({ description: "Offer a free-text answer too (default true)" }),
  ),
});

export const QuestionParams = Type.Object({
  questions: Type.Array(QuestionSchema, { description: "One or more questions", minItems: 1 }),
});

type Params = {
  questions: {
    id: string;
    label?: string;
    prompt: string;
    options: QuestionOption[];
    allowOther?: boolean;
  }[];
};

export function normalize(params: Params): Question[] {
  return params.questions.map((q, i) => ({
    id: q.id,
    label: q.label || `Q${i + 1}`,
    prompt: q.prompt,
    options: q.options,
    allowOther: q.allowOther !== false,
  }));
}

/** What the model reads back. */
export function answerText(details: QuestionDetails): string {
  if (details.error) return details.error;
  if (details.cancelled) return "The user cancelled the question without answering.";
  return details.answers
    .map((a) => {
      const q = details.questions.find((x) => x.id === a.id);
      const name = q?.label ?? a.id;
      return a.wasCustom
        ? `${name}: the user wrote: ${a.label}`
        : `${name}: the user chose ${a.index}. ${a.label}`;
    })
    .join("\n");
}

/** RPC mode: one select per question, and an input for a free-text answer. */
export async function askWithDialogs(
  ctx: Pick<ExtensionContext, "ui">,
  questions: Question[],
  signal?: AbortSignal,
): Promise<QuestionDetails> {
  const answers: Answer[] = [];
  for (const q of questions) {
    if (signal?.aborted) return { questions, answers, cancelled: true };
    const labels = q.options.map(
      (o, i) => `${i + 1}. ${o.label}${o.description ? ` (${o.description})` : ""}`,
    );
    const choices = q.allowOther ? [...labels, OTHER_LABEL] : labels;
    const picked = signal
      ? await ctx.ui.select(q.prompt, choices, { signal })
      : await ctx.ui.select(q.prompt, choices);
    if (signal?.aborted || picked === undefined) return { questions, answers, cancelled: true };
    if (picked === OTHER_LABEL) {
      const text = signal
        ? await ctx.ui.input(q.prompt, "Your answer", { signal })
        : await ctx.ui.input(q.prompt, "Your answer");
      if (signal?.aborted || text === undefined || text.trim() === "")
        return { questions, answers, cancelled: true };
      answers.push({ id: q.id, label: text.trim(), wasCustom: true });
      continue;
    }
    const index = choices.indexOf(picked);
    answers.push({
      id: q.id,
      label: q.options[index]?.label ?? picked,
      wasCustom: false,
      index: index + 1,
    });
  }
  return { questions, answers, cancelled: false };
}

interface ThemeLike extends PanelTheme {
  fg(color: "accent" | "text" | "muted" | "dim" | "success" | "warning", text: string): string;
  bg(color: "selectedBg", text: string): string;
  bold(text: string): string;
}

/** The TUI component: options for the current question, a tab bar for several, an editor for free text. */
export function questionComponent(
  questions: Question[],
  theme: ThemeLike,
  tui: { requestRender(): void },
  done: (d: QuestionDetails) => void,
  makeEditor: (t: EditorTheme) => Editor,
  color: UiCaps["color"] = detectCaps().color,
) {
  const multi = questions.length > 1;
  let tab = 0;
  let option = 0;
  let typing = false;
  let cache: { width: number; height: number; lines: string[] } | undefined;
  const answers = new Map<string, Answer>();
  const editor = makeEditor({
    borderColor: (s) => theme.fg("accent", s),
    selectList: {
      selectedPrefix: (t) => theme.fg("accent", t),
      selectedText: (t) => theme.fg("accent", t),
      description: (t) => theme.fg("muted", t),
      scrollInfo: (t) => theme.fg("dim", t),
      noMatch: (t) => theme.fg("warning", t),
    },
  });
  const refresh = () => {
    cache = undefined;
    tui.requestRender();
  };
  const finish = (cancelled: boolean) =>
    done({ questions, answers: [...answers.values()], cancelled });
  const optionsOf = (q: Question) =>
    q.allowOther ? [...q.options, { label: OTHER_LABEL }] : q.options;
  const advance = () => {
    if (!multi) {
      finish(false);
      return;
    }
    tab = Math.min(questions.length, tab + 1);
    option = 0;
    refresh();
  };
  editor.onSubmit = (value) => {
    const q = questions[tab];
    if (!q || value.trim() === "") return;
    answers.set(q.id, { id: q.id, label: value.trim(), wasCustom: true });
    typing = false;
    editor.setText("");
    advance();
  };
  const tabBar = () => {
    const tabs = questions.map((q, i) => {
      const done = answers.has(q.id);
      const t = ` ${done ? "■" : "□"} ${q.label} `;
      return i === tab
        ? theme.bg("selectedBg", theme.fg("text", t))
        : theme.fg(done ? "success" : "muted", t);
    });
    const ready = answers.size === questions.length;
    const submit = " ✓ Submit ";
    tabs.push(
      tab === questions.length
        ? theme.bg("selectedBg", theme.fg("text", submit))
        : theme.fg(ready ? "success" : "dim", submit),
    );
    return tabs.join(" ");
  };
  /** The panel's content at width w: tabs, the question and its options, or the answers. */
  const content = (w: number, tabs: string): { lines: string[]; focus: [number, number] } => {
    const lines: string[] = [];
    let focus: [number, number] = [0, 0];
    const add = (prefix: string, text: string) => {
      const pw = visibleWidth(prefix);
      wrapTextWithAnsi(text, Math.max(1, w - pw)).forEach((l, i) => {
        lines.push(`${i === 0 ? prefix : " ".repeat(pw)}${l}`);
      });
    };
    if (multi) {
      add("", tabs);
      lines.push("");
    }
    const q = questions[tab];
    if (q) {
      add("", theme.bold(theme.fg("text", q.prompt)));
      lines.push("");
      optionsOf(q).forEach((o, i) => {
        const here = i === option;
        const from = lines.length;
        add(
          here ? theme.fg("accent", "› ") : "  ",
          theme.fg(here ? "accent" : "text", `${i + 1}. ${o.label}`),
        );
        if ("description" in o && o.description) add("     ", theme.fg("muted", o.description));
        if (here) focus = [from, lines.length - 1];
      });
      if (typing) {
        lines.push("");
        const from = lines.length;
        lines.push(...editor.render(w));
        focus = [from, lines.length - 1];
      }
    } else {
      add("", theme.bold(theme.fg("accent", "Your answers")));
      for (const x of questions) {
        const a = answers.get(x.id);
        add(
          "  ",
          `${theme.fg("muted", `${x.label}: `)}${a ? theme.fg("text", a.label) : theme.fg("warning", "not answered")}`,
        );
      }
    }
    return { lines, focus };
  };
  return {
    handleInput(data: string): void {
      if (typing) {
        if (matchesKey(data, Key.escape)) {
          typing = false;
          editor.setText("");
        } else editor.handleInput(data);
        refresh();
        return;
      }
      if (multi && (matchesKey(data, Key.tab) || matchesKey(data, Key.right))) {
        tab = (tab + 1) % (questions.length + 1);
        option = 0;
        refresh();
        return;
      }
      if (multi && (matchesKey(data, Key.shift("tab")) || matchesKey(data, Key.left))) {
        tab = (tab + questions.length) % (questions.length + 1);
        option = 0;
        refresh();
        return;
      }
      if (matchesKey(data, Key.escape)) {
        finish(true);
        return;
      }
      const q = questions[tab];
      if (!q) {
        if (matchesKey(data, Key.enter) && answers.size === questions.length) finish(false);
        return;
      }
      const opts = optionsOf(q);
      if (matchesKey(data, Key.up)) option = Math.max(0, option - 1);
      else if (matchesKey(data, Key.down)) option = Math.min(opts.length - 1, option + 1);
      else if (/^[1-9]$/.test(data) && Number(data) <= opts.length) option = Number(data) - 1;
      else if (matchesKey(data, Key.enter)) {
        const o = opts[option];
        if (o?.label === OTHER_LABEL && q.allowOther && option === q.options.length) {
          typing = true;
        } else if (o) {
          answers.set(q.id, { id: q.id, label: o.label, wasCustom: false, index: option + 1 });
          advance();
          return;
        }
      } else return;
      refresh();
    },
    render(b: number | Size): string[] {
      const box = typeof b === "number" ? { width: b, height: Number.MAX_SAFE_INTEGER } : b;
      const width = box.width;
      if (cache?.width === width && cache.height === box.height) return cache.lines;
      const tabs = multi ? tabBar() : "";
      const help = typing
        ? "enter submit · esc back"
        : multi
          ? "tab/←→ question · ↑↓ choose · enter pick · esc cancel"
          : "↑↓ choose · enter pick · esc cancel";
      const q = questions[tab];
      // What must show uncut: the tab bar, each option's label and the key hint. Prompts and
      // descriptions wrap.
      const need = Math.max(
        visibleWidth(tabs),
        visibleWidth(help),
        ...(q ? optionsOf(q).map((o, i) => 2 + visibleWidth(`${i + 1}. ${o.label}`)) : []),
      );
      const k = ink(theme as unknown as InkTheme, { color, glyphs: "unicode" });
      const rows = Math.max(1, box.height - 2 * PANEL_PAD_Y);
      const lines = panel(
        { width, need, maxRows: box.height, fill: themeFill(theme, color) },
        (w) => {
          const c = content(Math.max(1, w), tabs);
          const foot = ["", theme.fg("dim", shortenHint(help, Math.max(1, w)))];
          // The keys and the chosen option stay in view; the rest scrolls with "↑/↓ N more".
          const fit = fitBlocks({
            body: c.lines,
            foot,
            focus: c.focus,
            height: rows,
            width: w,
            ink: k,
          });
          return fit?.rows ?? foot.slice(-rows);
        },
      );
      cache = { width, height: box.height, lines };
      return lines;
    },
    invalidate(): void {
      cache = undefined;
    },
  };
}

/**
 * Asks the questions in the TUI panel, through RPC dialogs, or not at all (print and JSON): the
 * question tool's asking, shared with tt_decisions (the grilling's decision map).
 */
export async function askUser(
  ctx: ExtensionContext,
  questions: Question[],
  signal: AbortSignal | undefined,
  color: UiCaps["color"] = detectCaps().color,
): Promise<QuestionDetails> {
  if (signal?.aborted) return { questions, answers: [], cancelled: true };
  let details: QuestionDetails;
  if (ctx.mode === "tui") {
    details = await openPanel<QuestionDetails>(
      ctx,
      "question",
      QUESTION_SIZING,
      (tui, theme, _kb, done) => {
        // An aborted run (Esc, or TapeLoop exiting on a signal) cancels the question.
        const onAbort = () => done({ questions, answers: [], cancelled: true });
        signal?.addEventListener("abort", onAbort, { once: true });
        const c = questionComponent(
          questions,
          theme as unknown as ThemeLike,
          tui,
          done,
          (t) => new Editor(tui as never, t),
          color,
        );
        return Object.assign(c, {
          dispose: () => signal?.removeEventListener("abort", onAbort),
        });
      },
      {
        blocked: { kind: "question", message: questions[0]?.prompt ?? "Question" },
        caps: { ...detectCaps(), color },
      },
    );
  } else if (ctx.hasUI) {
    details = await askWithDialogs(ctx, questions, signal);
  } else {
    details = {
      questions,
      answers: [],
      cancelled: true,
      error:
        "No one can answer here: this session has no UI (print or JSON mode). Ask the question in plain text instead.",
    };
  }
  return details;
}

export function registerQuestionTool(pi: ExtensionAPI, caps?: UiCaps): void {
  const color = caps?.color ?? detectCaps().color;
  pi.registerTool({
    name: QUESTION_TOOL,
    label: "Question",
    description:
      "Ask the user one or more multiple-choice questions and wait for the answers, for example to settle a design choice (clock, tile size, pin use) before acting. Each question has two to six options; the user may also type an answer unless allowOther is false. Returns each answer, or that the user cancelled.",
    promptSnippet: "Ask the user multiple-choice questions and wait for the answers",
    promptGuidelines: [
      "Use the question tool when a decision is the user's to make and a few clear options cover it; ask in plain text when the answer is open-ended.",
    ],
    parameters: QuestionParams,
    executionMode: "sequential",
    async execute(_id, params, signal, _onUpdate, ctx) {
      const questions = normalize(params as Params);
      const details = await askUser(ctx, questions, signal, color);
      return { content: [{ type: "text", text: answerText(details) }], details };
    },
    renderCall(args, theme) {
      const qs = ((args as Params).questions ?? []) as Params["questions"];
      const first = qs[0]?.prompt ?? "";
      const more = qs.length > 1 ? theme.fg("dim", ` (+${qs.length - 1} more)`) : "";
      return new Text(
        `${theme.fg("dim", "?")} ${theme.bold(theme.fg("accent", "question"))}  ${theme.fg("text", first)}${more}`,
        0,
        0,
      );
    },
    renderResult(result, _options, theme) {
      const d = result.details as QuestionDetails | undefined;
      if (!d) return new Text("", 0, 0);
      if (d.error) return new Text(theme.fg("warning", d.error), 0, 0);
      if (d.cancelled) return new Text(theme.fg("warning", "cancelled"), 0, 0);
      const lines = d.answers.map((a) => {
        const q = d.questions.find((x) => x.id === a.id);
        return `${theme.fg("success", "✓")} ${theme.fg("muted", `${q?.label ?? a.id}: `)}${theme.fg("text", a.wasCustom ? `“${a.label}”` : a.label)}`;
      });
      return new Text(lines.join("\n"), 0, 0);
    },
  });
}
