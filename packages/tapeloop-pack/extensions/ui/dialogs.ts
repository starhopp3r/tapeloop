// TapeLoop's select, confirm and input dialogs, drawn in the shared panel (panel.ts, ADR 0006,
// Amendments, 2026-11-26). Pi's own ctx.ui.select, confirm and input take no padding or layout
// option and Pi's theme holds colours only, so in the TUI TapeLoop draws its dialogs itself. They
// are hosted panels (panel-host.ts, ADR 0006, Amendments, 2026-11-27): centred, sized from the
// screen on every frame, never taller or wider than it; a long message scrolls (pgup/pgdn) with
// "↑ N more" / "↓ N more", while the choices, the selected one and the keys stay in view. They use
// Pi's keys. Every other mode, and any call with a timeout, goes to Pi's dialog unchanged, so RPC
// clients and print mode see no difference.
//
// The guard, CI (/ship, /ci-setup, recovery), doctor, the chip tools' setup, project creation and
// /agents ask through these functions.
import type { KeybindingsManager } from "@earendil-works/pi-coding-agent";
import { Input, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { detectCaps, type UiCaps } from "./caps.ts";
import { finish, type Ink, ink, type ThemeLike } from "./ink.ts";
import { BLOCK_GAP, PANEL_PAD_Y, panel } from "./panel.ts";
import {
  fitBlocks,
  openPanel,
  type PanelId,
  type PanelSizing,
  type Size,
  shortenHint,
} from "./panel-host.ts";

/** Options Pi's dialogs take. A timeout keeps Pi's dialog, which counts it down. */
export interface DialogOptions {
  signal?: AbortSignal;
  timeout?: number;
}

type Keys = Pick<KeybindingsManager, "matches">;
type Done<T> = (result: T) => void;
type Factory<T> = (
  tui: { requestRender(): void },
  theme: ThemeLike,
  keys: Keys,
  done: Done<T>,
) => { render(box: Size): string[]; handleInput(data: string): void; invalidate(): void };

/** A dialog's box: its own width (up to 100 columns), as tall as its content, at least 8 rows. */
export const DIALOG_SIZING: PanelSizing = {
  want: () => ({ width: 100 }),
  min: { width: 30, height: 8 },
};

/** A size, from a number (a width, any height: the tests' form) or a box. */
function boxOf(b: number | Size): Size {
  return typeof b === "number" ? { width: b, height: Number.MAX_SAFE_INTEGER } : b;
}

const gap = () => Array.from({ length: BLOCK_GAP }, () => "");

/**
 * A dialog's rows in a box: the message (scrolling when it does not fit), then the foot (choices,
 * input, keys), which always stays. `scroll` is the dialog's own, moved by pgup and pgdn.
 */
function dialogPanel(
  box: Size,
  need: number,
  k: Ink,
  build: (w: number) => { message: string[]; foot: (room: number) => string[]; keys: string },
  state: { scroll: number; cut: boolean },
): string[] {
  const rows = Math.max(1, box.height - 2 * PANEL_PAD_Y);
  return panel({ width: box.width, need, maxRows: box.height, fill: k.fill }, (w) => {
    const b = build(w);
    const keys = (more: boolean) =>
      k.fg("dim", shortenHint(more ? `pgup/pgdn more · ${b.keys}` : b.keys, w));
    let foot = [...gap(), ...b.foot(rows - 1 - 2 * BLOCK_GAP - 1), ...gap(), keys(false)];
    let fit = fitBlocks({
      body: b.message,
      foot,
      scroll: state.scroll,
      height: rows,
      width: w,
      ink: k,
    });
    if (fit && fit.rows.length < b.message.length + foot.length) {
      foot = [...foot.slice(0, -1), keys(true)];
      fit = fitBlocks({
        body: b.message,
        foot,
        scroll: state.scroll,
        height: rows,
        width: w,
        ink: k,
      });
    }
    state.cut = (fit?.rows.length ?? 0) < b.message.length + foot.length;
    if (fit) state.scroll = fit.scroll;
    return finish(fit?.rows ?? foot.slice(-rows), k);
  });
}

/** The part of an extension context the dialogs use. */
export interface DialogContext {
  mode?: string;
  ui: {
    select(title: string, options: string[], opts?: DialogOptions): Promise<string | undefined>;
    confirm(title: string, message: string, opts?: DialogOptions): Promise<boolean>;
    input(title: string, placeholder?: string, opts?: DialogOptions): Promise<string | undefined>;
    editor?(title: string, prefill?: string): Promise<string | undefined>;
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

/** A select dialog's component: the title, the choices (ten at a time) and the key hint. */
export function selectComponent(
  title: string,
  options: readonly string[],
  theme: ThemeLike,
  keys: Keys,
  done: Done<string | undefined>,
  caps: UiCaps = detectCaps(),
  /** The choice selected when the dialog opens (the research plan's recommended depth). */
  initial = 0,
) {
  const k = ink(theme, caps);
  let selected = Math.max(0, Math.min(options.length - 1, initial));
  const state = { scroll: 0, cut: false };
  const need = Math.max(visibleWidth(SELECT_HINT), ...options.map((o) => 2 + visibleWidth(o)));
  return {
    get selectedIndex() {
      return selected;
    },
    render(b: number | Size): string[] {
      return dialogPanel(
        boxOf(b),
        need,
        k,
        (w) => ({
          message: titleLines(title, w, k),
          keys: SELECT_HINT,
          foot: (room) => {
            // As many choices as fit, at most ten, around the selected one, and where it is.
            let shown = Math.min(MAX_VISIBLE, options.length);
            while (shown > 1 && shown + (shown < options.length ? 1 : 0) > room) shown--;
            const start = Math.max(
              0,
              Math.min(selected - Math.floor(shown / 2), options.length - shown),
            );
            const list: string[] = [];
            for (let i = start; i < start + shown; i++) {
              const o = options[i] ?? "";
              list.push(i === selected ? k.fg("accent", `› ${o}`) : `  ${k.fg("text", o)}`);
            }
            if (shown < options.length)
              list.push(k.fg("muted", `  (${selected + 1}/${options.length})`));
            return list;
          },
        }),
        state,
      );
    },
    handleInput(data: string): void {
      if (keys.matches(data, "tui.select.up") || data === "k") selected = Math.max(0, selected - 1);
      else if (keys.matches(data, "tui.select.down") || data === "j")
        selected = Math.min(options.length - 1, selected + 1);
      else if (keys.matches(data, "tui.select.pageUp"))
        state.scroll = Math.max(0, state.scroll - 5);
      else if (keys.matches(data, "tui.select.pageDown")) state.scroll += 5;
      else if (keys.matches(data, "tui.select.confirm") || data === "\n") {
        const o = options[selected];
        if (o !== undefined) done(o);
      } else if (keys.matches(data, "tui.select.cancel")) done(undefined);
    },
    invalidate(): void {},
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
  const state = { scroll: 0, cut: false };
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
    render(b: number | Size): string[] {
      return dialogPanel(
        boxOf(b),
        visibleWidth(INPUT_HINT),
        k,
        (w) => ({
          message: titleLines(title, w, k),
          keys: INPUT_HINT,
          foot: () => input.render(w),
        }),
        state,
      );
    },
    handleInput(data: string): void {
      if (keys.matches(data, "tui.select.confirm") || data === "\n") done(input.getValue());
      else if (keys.matches(data, "tui.select.cancel")) done(undefined);
      else if (keys.matches(data, "tui.select.pageUp"))
        state.scroll = Math.max(0, state.scroll - 5);
      else if (keys.matches(data, "tui.select.pageDown")) state.scroll += 5;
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
  const state = { scroll: 0, cut: false };
  const prompt = `Type ${expected} to confirm.`;
  return {
    get focused() {
      return focused;
    },
    set focused(value: boolean) {
      focused = value;
      input.focused = value;
    },
    render(b: number | Size): string[] {
      // The question (scrolling), then what to type, the input, a mismatch and the keys, which stay.
      return dialogPanel(
        boxOf(b),
        visibleWidth(INPUT_HINT),
        k,
        (w) => ({
          message: titleLines(`${title}\n${message}`, w, k),
          keys: INPUT_HINT,
          foot: () => [
            ...wrapTextWithAnsi(k.fg("text", prompt), w),
            ...gap(),
            ...input.render(w),
            ...(wrong ? [...gap(), k.fg("warning", `That is not ${expected}.`)] : []),
          ],
        }),
        state,
      );
    },
    handleInput(data: string): void {
      if (keys.matches(data, "tui.select.confirm") || data === "\n") {
        if (input.getValue().trim() === expected) done(true);
        else wrong = true;
      } else if (keys.matches(data, "tui.select.cancel")) done(false);
      else if (keys.matches(data, "tui.select.pageUp"))
        state.scroll = Math.max(0, state.scroll - 5);
      else if (keys.matches(data, "tui.select.pageDown")) state.scroll += 5;
      else {
        wrong = false;
        input.handleInput(data);
      }
    },
    invalidate(): void {},
  };
}

const LIST_HINT = "↑↓ move · enter edit · a add · d delete · s save · esc keep as it was";
const LIST_EDIT_HINT = "enter keep this line · esc undo the change";

/**
 * A list editor's component (ADR 0014, deep research's plan): the title, the numbered items, and a
 * one-line input for the item being edited. Saving with no items answers an empty list.
 */
export function listEditorComponent(
  title: string,
  items: readonly string[],
  theme: ThemeLike,
  keys: Keys,
  done: Done<string[] | undefined>,
  caps: UiCaps = detectCaps(),
) {
  const k = ink(theme, caps);
  const list = [...items];
  let at = 0;
  let editing: { input: Input; index: number; added: boolean } | undefined;
  const state = { scroll: 0, cut: false };
  let focused = false;
  return {
    get focused() {
      return focused;
    },
    set focused(value: boolean) {
      focused = value;
      if (editing) editing.input.focused = value;
    },
    get items() {
      return [...list];
    },
    render(b: number | Size): string[] {
      const hint = editing ? LIST_EDIT_HINT : LIST_HINT;
      return dialogPanel(
        boxOf(b),
        visibleWidth(hint),
        k,
        (w) => ({
          message: titleLines(title, w, k),
          keys: hint,
          foot: (room: number) => {
            if (list.length === 0)
              return [k.fg("muted", "(no questions: a adds one, s saves an empty list)")];
            const rows = list.map((item, i) => {
              if (editing && editing.index === i) return editing.input.render(w);
              const line = `${i + 1}. ${item}`;
              return wrapTextWithAnsi(
                i === at ? k.bold(k.fg("accent", `> ${line}`)) : k.fg("text", `  ${line}`),
                w,
              );
            });
            // A window of items around the selected one, so it is always in view.
            const fits = (a: number, b: number) =>
              rows.slice(a, b + 1).reduce((n, r) => n + r.length, 0) +
                (a > 0 ? 1 : 0) +
                (b < rows.length - 1 ? 1 : 0) <=
              Math.max(1, room);
            let lo = at;
            let hi = at;
            for (let grew = true; grew; ) {
              grew = false;
              if (hi + 1 < rows.length && fits(lo, hi + 1)) {
                hi++;
                grew = true;
              }
              if (lo > 0 && fits(lo - 1, hi)) {
                lo--;
                grew = true;
              }
            }
            const sel = rows[at] ?? [];
            const maxRows = Math.max(1, room);
            if (fits(lo, hi)) {
              return [
                ...(lo > 0 ? [k.fg("dim", `↑ ${lo} more`)] : []),
                ...rows.slice(lo, hi + 1).flat(),
                ...(hi < rows.length - 1 ? [k.fg("dim", `↓ ${rows.length - 1 - hi} more`)] : []),
              ];
            }
            const up = lo > 0 ? [k.fg("dim", `↑ ${lo} more`)] : [];
            const down =
              hi < rows.length - 1 ? [k.fg("dim", `↓ ${rows.length - 1 - hi} more`)] : [];
            const markers = up.length + down.length;
            if (maxRows <= markers) return sel.slice(0, maxRows);
            return [...up, ...sel.slice(0, maxRows - markers), ...down];
          },
        }),
        state,
      );
    },
    handleInput(data: string): void {
      if (editing) {
        if (keys.matches(data, "tui.select.confirm") || data === "\n") {
          const v = editing.input.getValue().trim();
          if (v) list[editing.index] = v;
          else list.splice(editing.index, 1);
          at = Math.min(at, Math.max(0, list.length - 1));
          editing = undefined;
        } else if (keys.matches(data, "tui.select.cancel")) {
          if (editing.added) list.splice(editing.index, 1);
          at = Math.min(at, Math.max(0, list.length - 1));
          editing = undefined;
        } else editing.input.handleInput(data);
        return;
      }
      if (keys.matches(data, "tui.select.cancel")) done(undefined);
      else if (keys.matches(data, "tui.select.up")) at = Math.max(0, at - 1);
      else if (keys.matches(data, "tui.select.down")) at = Math.min(list.length - 1, at + 1);
      else if (keys.matches(data, "tui.select.confirm") || data === "\n") {
        if (list.length === 0) return;
        const input = new Input();
        input.setValue(list[at] as string);
        input.focused = focused;
        editing = { input, index: at, added: false };
      } else if (data === "a") {
        list.push("");
        at = list.length - 1;
        const input = new Input();
        input.focused = focused;
        editing = { input, index: at, added: true };
      } else if (data === "d" && list.length > 0) {
        list.splice(at, 1);
        at = Math.min(at, Math.max(0, list.length - 1));
      } else if (data === "s") done([...list]);
      else if (keys.matches(data, "tui.select.pageUp"))
        state.scroll = Math.max(0, state.scroll - 5);
      else if (keys.matches(data, "tui.select.pageDown")) state.scroll += 5;
    },
    invalidate(): void {},
  };
}

/**
 * Edits a list of one-line items: TapeLoop's panel in the TUI; elsewhere Pi's editor with one item
 * per line (RPC's `editor`). Undefined when the user keeps the list as it was.
 */
export async function listEditorDialog(
  ctx: DialogContext,
  title: string,
  items: readonly string[],
  opts?: DialogOptions,
): Promise<string[] | undefined> {
  if (!framed(ctx, opts)) {
    if (!ctx.ui.editor) return undefined;
    const text = await ctx.ui.editor(`${title}\nOne item per line.`, items.join("\n"));
    if (text === undefined) return undefined;
    return text
      .split(/\r?\n/)
      .map((l) => l.replace(/^\s*\d+[.)]\s*/, "").trim())
      .filter(Boolean);
  }
  return show<string[]>(
    ctx,
    "list-editor",
    (_tui, theme, keys, done) => listEditorComponent(title, items, theme, keys, done),
    { kind: "question", message: title },
    opts,
  );
}

/** True when the dialog is TapeLoop's: in the TUI, with ctx.ui.custom, and no timeout. */
function framed(ctx: DialogContext, opts: DialogOptions | undefined): boolean {
  return ctx.mode === "tui" && typeof ctx.ui.custom === "function" && !opts?.timeout;
}

/** Shows a dialog as a hosted panel until done; an abort signal answers undefined. */
function show<T>(
  ctx: DialogContext,
  id: PanelId,
  factory: Factory<T | undefined>,
  blocked: { kind: "question" | "permission"; message: string },
  opts: DialogOptions | undefined,
): Promise<T | undefined> {
  if (opts?.signal?.aborted) return Promise.resolve(undefined);
  return openPanel<T | undefined>(
    ctx as { ui: { custom: unknown } },
    id,
    DIALOG_SIZING,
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
      const c = factory(tui, theme, keys as unknown as Keys, once);
      const handleInput = c.handleInput.bind(c);
      return Object.assign(c, {
        handleInput(data: string) {
          handleInput(data);
          tui.requestRender();
        },
        dispose: () => opts?.signal?.removeEventListener("abort", onAbort),
      });
    },
    { blocked, caps: detectCaps() },
  );
}

/** Pi's ctx.ui.select, drawn in TapeLoop's panel in the TUI. */
export function selectDialog(
  ctx: DialogContext,
  title: string,
  options: string[],
  opts?: DialogOptions,
  /** The choice selected when it opens, in the TUI; Pi's own select (RPC) starts at the first. */
  initial = 0,
): Promise<string | undefined> {
  if (!framed(ctx, opts)) return ctx.ui.select(title, options, opts);
  return show<string>(
    ctx,
    "select",
    (_tui, theme, keys, done) =>
      selectComponent(title, options, theme, keys, done, detectCaps(), initial),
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
    "confirm",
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
    "input",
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
    "typed-confirm",
    (_tui, theme, keys, done) => typedConfirmComponent(title, message, expected, theme, keys, done),
    { kind: "permission", message: title },
    opts,
  );
  return answer === true ? "confirmed" : "declined";
}
