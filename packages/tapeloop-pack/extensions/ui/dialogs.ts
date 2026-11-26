// TapeLoop's select, confirm and input dialogs, drawn in the shared panel (panel.ts, ADR 0006,
// Amendments, 2026-11-26). Pi's own ctx.ui.select, confirm and input take no padding or layout
// option and Pi's theme holds colours only, so in the TUI TapeLoop draws its dialogs itself through
// ctx.ui.custom, Pi's supported way for an extension to show a component. They sit where Pi's
// dialogs sit, in place of the editor, and use the same keys. Every other mode, and any call with a
// timeout, goes to Pi's dialog unchanged, so RPC clients and print mode see no difference.
//
// The guard, CI (/ship, /ci-setup, recovery), doctor, the chip tools' setup, project creation and
// /agents ask through these functions.
import type { KeybindingsManager } from "@earendil-works/pi-coding-agent";
import { Input, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { detectCaps, type UiCaps } from "./caps.ts";
import { live } from "./exit.ts";
import { finish, type Ink, ink, type ThemeLike } from "./ink.ts";
import { layout, panel } from "./panel.ts";

/** Options Pi's dialogs take. A timeout keeps Pi's dialog, which counts it down. */
export interface DialogOptions {
  signal?: AbortSignal;
  timeout?: number;
  /**
   * Show the dialog's panel as a centred overlay instead of in the editor's place: for a question
   * asked while a full-screen overlay is up (the new-project cover), which would hide it.
   */
  overlay?: boolean;
}

type Keys = Pick<KeybindingsManager, "matches">;
type Done<T> = (result: T) => void;
type Factory<T> = (
  tui: { requestRender(): void },
  theme: ThemeLike,
  keys: Keys,
  done: Done<T>,
) => { render(width: number): string[]; handleInput(data: string): void; invalidate(): void };

/** The part of an extension context the dialogs use. */
export interface DialogContext {
  mode?: string;
  ui: {
    select(title: string, options: string[], opts?: DialogOptions): Promise<string | undefined>;
    confirm(title: string, message: string, opts?: DialogOptions): Promise<boolean>;
    input(title: string, placeholder?: string, opts?: DialogOptions): Promise<string | undefined>;
    custom?: unknown;
  };
}

/** How many options a select shows at once, as Pi's does. */
export const MAX_VISIBLE = 10;

const SELECT_HINT = "↑↓ move · enter select · esc cancel";
const INPUT_HINT = "enter submit · esc cancel";

/** The title: its first line in the accent colour and bold, the rest as text, all wrapped. */
function titleLines(title: string, width: number, k: Ink): string[] {
  const [head = "", ...rest] = title.split("\n");
  return [
    ...wrapTextWithAnsi(k.bold(k.fg("accent", head)), width),
    ...rest.flatMap((l) => (l === "" ? [""] : wrapTextWithAnsi(k.fg("text", l), width))),
  ];
}

/** A select dialog's component: the title, the options (ten at a time) and the key hint. */
export function selectComponent(
  title: string,
  options: readonly string[],
  theme: ThemeLike,
  keys: Keys,
  done: Done<string | undefined>,
  caps: UiCaps = detectCaps(),
) {
  const k = ink(theme, caps);
  let selected = 0;
  let cache: { width: number; lines: string[] } | undefined;
  const need = Math.max(visibleWidth(SELECT_HINT), ...options.map((o) => 2 + visibleWidth(o)));
  return {
    get selectedIndex() {
      return selected;
    },
    render(width: number): string[] {
      if (cache?.width === width) return cache.lines;
      const lines = panel({ width, need, fill: k.fill }, (w) => {
        const start = Math.max(
          0,
          Math.min(selected - Math.floor(MAX_VISIBLE / 2), options.length - MAX_VISIBLE),
        );
        const end = Math.min(start + MAX_VISIBLE, options.length);
        const list: string[] = [];
        for (let i = start; i < end; i++) {
          const o = options[i] ?? "";
          list.push(i === selected ? k.fg("accent", `› ${o}`) : `  ${k.fg("text", o)}`);
        }
        if (start > 0 || end < options.length)
          list.push(k.fg("muted", `  (${selected + 1}/${options.length})`));
        // The title, the choices and the keys, one gap apart (layout()).
        return finish(
          layout([titleLines(title, w, k), list], { footer: [k.fg("dim", SELECT_HINT)] }),
          k,
        );
      });
      cache = { width, lines };
      return lines;
    },
    handleInput(data: string): void {
      if (keys.matches(data, "tui.select.up") || data === "k") selected = Math.max(0, selected - 1);
      else if (keys.matches(data, "tui.select.down") || data === "j")
        selected = Math.min(options.length - 1, selected + 1);
      else if (keys.matches(data, "tui.select.confirm") || data === "\n") {
        const o = options[selected];
        if (o !== undefined) done(o);
        return;
      } else if (keys.matches(data, "tui.select.cancel")) {
        done(undefined);
        return;
      } else return;
      cache = undefined;
    },
    invalidate(): void {
      cache = undefined;
    },
  };
}

/** An input dialog's component: the title, a one-line text input and the key hint. */
export function inputComponent(
  title: string,
  theme: ThemeLike,
  keys: Keys,
  done: Done<string | undefined>,
  caps: UiCaps = detectCaps(),
) {
  const k = ink(theme, caps);
  const input = new Input();
  let focused = false;
  return {
    get focused() {
      return focused;
    },
    set focused(value: boolean) {
      // Pi focuses the dialog; the input places the terminal's cursor (IME).
      focused = value;
      input.focused = value;
    },
    get value() {
      return input.getValue();
    },
    render(width: number): string[] {
      return panel({ width, need: visibleWidth(INPUT_HINT), fill: k.fill }, (w) =>
        finish(
          layout([titleLines(title, w, k), input.render(w)], {
            footer: [k.fg("dim", INPUT_HINT)],
          }),
          k,
        ),
      );
    },
    handleInput(data: string): void {
      if (keys.matches(data, "tui.select.confirm") || data === "\n") done(input.getValue());
      else if (keys.matches(data, "tui.select.cancel")) done(undefined);
      else input.handleInput(data);
    },
    invalidate(): void {},
  };
}

/**
 * A confirmation that needs the name typed, in one panel: the title and message, then an input.
 * Enter is accepted only when the text matches `expected`; otherwise it says so under the input
 * and the panel stays. Esc answers false.
 */
export function typedConfirmComponent(
  title: string,
  message: string,
  expected: string,
  theme: ThemeLike,
  keys: Keys,
  done: Done<boolean | undefined>,
  caps: UiCaps = detectCaps(),
) {
  const k = ink(theme, caps);
  const input = new Input();
  let focused = false;
  let wrong = false;
  const prompt = `Type ${expected} to confirm.`;
  return {
    get focused() {
      return focused;
    },
    set focused(value: boolean) {
      focused = value;
      input.focused = value;
    },
    render(width: number): string[] {
      // The question, what to type, the input, a mismatch, the keys: one gap apart (layout()).
      return panel({ width, need: visibleWidth(INPUT_HINT), fill: k.fill }, (w) =>
        finish(
          layout(
            [
              titleLines(`${title}\n${message}`, w, k),
              [k.fg("text", prompt)],
              input.render(w),
              wrong ? [k.fg("warning", `That is not ${expected}.`)] : [],
            ],
            { footer: [k.fg("dim", INPUT_HINT)] },
          ),
          k,
        ),
      );
    },
    handleInput(data: string): void {
      if (keys.matches(data, "tui.select.confirm") || data === "\n") {
        if (input.getValue().trim() === expected) done(true);
        else wrong = true;
      } else if (keys.matches(data, "tui.select.cancel")) done(false);
      else {
        wrong = false;
        input.handleInput(data);
      }
    },
    invalidate(): void {},
  };
}

/** True when the dialog is TapeLoop's: in the TUI, with ctx.ui.custom, and no timeout. */
function framed(ctx: DialogContext, opts: DialogOptions | undefined): boolean {
  return ctx.mode === "tui" && typeof ctx.ui.custom === "function" && !opts?.timeout;
}

/** Shows a component in place of the editor until done; an abort signal answers undefined. */
function show<T>(
  ctx: DialogContext,
  factory: Factory<T | undefined>,
  blocked: { kind: "question" | "permission"; message: string },
  opts: DialogOptions | undefined,
): Promise<T | undefined> {
  if (opts?.signal?.aborted) return Promise.resolve(undefined);
  const custom = ctx.ui.custom as (
    f: (tui: never, theme: never, keys: never, done: Done<T | undefined>) => unknown,
    o: {
      blocked: typeof blocked;
      overlay?: boolean;
      overlayOptions?: { anchor: "center"; width: string; maxHeight: string };
    },
  ) => Promise<T | undefined>;
  return custom(
    (tui, theme, keys, done) => {
      let closed = false;
      const once = (v: T | undefined) => {
        if (closed) return;
        closed = true;
        opts?.signal?.removeEventListener("abort", onAbort);
        done(v);
      };
      const onAbort = () => once(undefined);
      opts?.signal?.addEventListener("abort", onAbort, { once: true });
      // Nothing once the TUI is exiting (exit.ts), so no dialog is left on screen.
      const c = live(factory(tui, theme, keys, once));
      const handleInput = c.handleInput.bind(c);
      return Object.assign(c, {
        handleInput(data: string) {
          handleInput(data);
          (tui as { requestRender(): void }).requestRender();
        },
        dispose: () => opts?.signal?.removeEventListener("abort", onAbort),
      });
    },
    opts?.overlay
      ? {
          blocked,
          overlay: true,
          overlayOptions: { anchor: "center", width: "80%", maxHeight: "90%" },
        }
      : { blocked },
  );
}

/** Pi's ctx.ui.select, drawn in TapeLoop's panel in the TUI. */
export function selectDialog(
  ctx: DialogContext,
  title: string,
  options: string[],
  opts?: DialogOptions,
): Promise<string | undefined> {
  if (!framed(ctx, opts)) return ctx.ui.select(title, options, opts);
  return show<string>(
    ctx,
    (_tui, theme, keys, done) => selectComponent(title, options, theme, keys, done),
    { kind: "question", message: title },
    opts,
  );
}

/** Pi's ctx.ui.confirm (Yes and No under the title and message), in TapeLoop's panel in the TUI. */
export async function confirmDialog(
  ctx: DialogContext,
  title: string,
  message: string,
  opts?: DialogOptions,
): Promise<boolean> {
  if (!framed(ctx, opts)) return ctx.ui.confirm(title, message, opts);
  const answer = await show<string>(
    ctx,
    (_tui, theme, keys, done) =>
      selectComponent(`${title}\n${message}`, ["Yes", "No"], theme, keys, done),
    { kind: "permission", message: title },
    opts,
  );
  return answer === "Yes";
}

/** Pi's ctx.ui.input, in TapeLoop's panel in the TUI. Like Pi's, the placeholder is not shown. */
export function inputDialog(
  ctx: DialogContext,
  title: string,
  placeholder?: string,
  opts?: DialogOptions,
): Promise<string | undefined> {
  if (!framed(ctx, opts)) return ctx.ui.input(title, placeholder, opts);
  return show<string>(
    ctx,
    (_tui, theme, keys, done) => inputComponent(title, theme, keys, done),
    { kind: "question", message: title },
    opts,
  );
}

/**
 * A confirmation that needs `expected` typed: one panel in the TUI. Elsewhere Pi's confirm, then
 * its input, as before. "confirmed" only when the user agreed and typed it exactly; "mismatch"
 * when Pi's input got other text (TapeLoop's panel never closes on a mismatch).
 */
export async function typedConfirmDialog(
  ctx: DialogContext,
  title: string,
  message: string,
  expected: string,
  opts?: DialogOptions,
): Promise<"confirmed" | "declined" | "mismatch"> {
  if (!framed(ctx, opts)) {
    if (!(await ctx.ui.confirm(title, message, opts))) return "declined";
    const typed = await ctx.ui.input(`Type ${expected} to confirm`, expected, opts);
    return typed?.trim() === expected ? "confirmed" : "mismatch";
  }
  const answer = await show<boolean>(
    ctx,
    (_tui, theme, keys, done) => typedConfirmComponent(title, message, expected, theme, keys, done),
    { kind: "permission", message: title },
    opts,
  );
  return answer === true ? "confirmed" : "declined";
}
