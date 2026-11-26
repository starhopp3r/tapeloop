// What the TUI leaves in the terminal when TapeLoop exits (ADR 0006, Amendments, 2026-11-26).
//
// Pi decides what it draws at exit: in fullscreen mode (its default) `fullscreenExitOutput`
// "transcript" prints the whole document into the terminal, "resume-hint" only leaves the alternate
// screen and prints how to resume; in regular mode the document is already in the terminal. The
// launcher sets the default from `ui.exit` and, before Pi's InteractiveMode.stop() runs, emits
// EXIT_EVENT. From then on TapeLoop's live parts (the rail and compact header, the footer, every
// panel and dialog, the new-project form; the launcher hides Pi's input box) render nothing, so
// whatever Pi draws at exit has none of them. Pi's own restores (cursor, mouse, bracketed paste,
// keyboard protocols) run as before; the launcher adds the title and a last reset.
import { writeSync } from "node:fs";
import type { TUI } from "@earendil-works/pi-tui";

/** The process event the launcher emits before Pi's InteractiveMode.stop() (launch.ts). */
export const EXIT_EVENT = "tapeloop:exit";

/**
 * Whether the TUI has begun to exit, shared by the launcher (which also hides Pi's input box with
 * it, launch.ts) and this extension, which run in different module instances.
 */
export const EXITING = Symbol.for("tapeloop.exiting");
type ExitFlag = { [EXITING]?: boolean };

/** True once the TUI has begun to exit: live parts render nothing. */
export function isExiting(): boolean {
  return (globalThis as ExitFlag)[EXITING] === true;
}

/** Marks the exit. For tests, `false` resets it. */
export function setExiting(value: boolean): void {
  (globalThis as ExitFlag)[EXITING] = value;
}

/** A component whose render() gives no rows once the TUI is exiting. */
export function live<C extends { render(width: number): string[] }>(component: C): C {
  const render = component.render.bind(component);
  component.render = (width: number) => (isExiting() ? [] : render(width));
  return component;
}

export interface ExitOptions {
  /** `ui.exit`. */
  mode: "clear" | "keep";
  /** The TUI the extension's components were given, read when the exit begins. */
  tui: () => TUI | undefined;
}

/**
 * Listens for the exit, once per process: the launcher's EXIT_EVENT for a graceful exit, and an
 * uncaught exception, which Pi's own handler turns into a crash exit right after (its message is
 * printed after this cleanup, so it stays on screen).
 */
export function watchExit(options: ExitOptions): () => void {
  const begin = () => {
    setExiting(true);
    const tui = options.tui() as (TUI & { mode?: string }) | undefined;
    // The regular renderer draws no more frames at exit: draw one now, without the live parts.
    if (tui && tui.mode === "regular") tui.renderNow();
  };
  const crash = () => {
    try {
      setExiting(true);
      const tui = options.tui() as (TUI & { mode?: string }) | undefined;
      if (!tui) return;
      // Pi's crash handler stops the TUI without keeping the screen, which in fullscreen prints the
      // whole document. With "clear", leave the alternate screen first, so only the error is left.
      if (tui.mode === "fullscreen" && options.mode === "clear") tui.stop({ preserveScreen: true });
      else tui.renderNow();
    } catch {
      // Never stand in the way of Pi's crash handler.
    }
  };
  process.once(EXIT_EVENT as "exit", begin);
  process.prependListener("uncaughtException", crash);
  return () => {
    process.off(EXIT_EVENT as "exit", begin);
    process.off("uncaughtException", crash);
  };
}

/**
 * The regular renderer with "clear", after Pi stopped the TUI on a quit (Pi then emits
 * session_shutdown, then prints how to resume): erases the document TapeLoop drew, from the row it
 * began on, when all of it is still on screen. Pi leaves the cursor on the second row below the
 * document. A document that has scrolled into the terminal's scrollback is left as it is: what
 * has scrolled away cannot be erased, and erasing only the rest would leave half a conversation.
 * Returns whether it erased.
 */
export function eraseDocument(
  tui: (TUI & { mode?: string }) | undefined,
  write: (s: string) => void = (s) => writeSync(1, s),
): boolean {
  if (!tui || tui.mode !== "regular") return false;
  const rows = tui.terminal.rows ?? 0;
  const lines = tui.render(Math.max(1, tui.terminal.columns ?? 80)).length;
  if (lines === 0 || lines + 1 >= rows) return false;
  write(`\x1b[${lines + 1}A\r\x1b[J`);
  return true;
}
