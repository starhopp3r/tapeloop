// biome-ignore-all lint/suspicious/noControlCharactersInRegex: these patterns match terminal escape sequences.

import { type IPty, spawn } from "@lydell/node-pty";
import { FAUX_ARGS, LAUNCHER, type Sandbox, sandboxEnv } from "./helpers.ts";
import { frames } from "./screen.ts";

const OSC = /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g;
const CSI = /\x1b\[[0-9;?<>=]*[A-Za-z~]/g;
const ESC = /\x1b[=>78]/g;
const TITLE = /\x1b\]0;([^\x07\x1b]*)(?:\x07|\x1b\\)/g;
const SYNC_BEGIN = "\x1b[?2026h";
const SYNC_END = "\x1b[?2026l";

/** Runs the launcher's interactive TUI in a pseudo-terminal. */
export class PtySession {
  raw = "";
  private readonly pty: IPty;
  private exited: Promise<number>;
  private exitCodeValue?: number;
  private cols: number;
  private rows: number;

  /**
   * By default the TUI starts in regular mode with the offline test model. With `raw`, the
   * launcher gets exactly `args`, for TapeLoop subcommands such as `new`.
   */
  constructor(
    sb: Sandbox,
    args: string[] = [],
    extraEnv: Record<string, string> = {},
    options: { raw?: boolean; cols?: number; rows?: number } = {},
  ) {
    const argv = options.raw ? args : ["--tui-mode", "regular", ...FAUX_ARGS, ...args];
    this.cols = options.cols ?? 100;
    this.rows = options.rows ?? 30;
    this.pty = spawn(process.execPath, [LAUNCHER, ...argv], {
      name: "xterm-256color",
      cols: this.cols,
      rows: this.rows,
      cwd: sb.cwd,
      env: sandboxEnv(sb, extraEnv),
    });
    this.pty.onData((d) => {
      this.raw += d;
    });
    this.exited = new Promise((resolve) =>
      this.pty.onExit(({ exitCode }) => {
        this.exitCodeValue = exitCode;
        resolve(exitCode);
      }),
    );
  }

  /** The launcher's process id. */
  get pid(): number {
    return this.pty.pid;
  }

  /**
   * Screen output with escape sequences removed; from `from` (a `mark()`), only what came after it.
   */
  text(from = 0): string {
    return (from > 0 ? this.raw.slice(from) : this.raw)
      .replace(OSC, "")
      .replace(CSI, "")
      .replace(ESC, "");
  }

  /**
   * The output so far, as a mark for `waitForText(…, from)`: text already on screen before the mark
   * (a step the form shows again on the way back) does not satisfy a wait after it.
   */
  mark(): number {
    return this.raw.length;
  }

  /** Terminal titles set through OSC 0. */
  titles(): string[] {
    return [...this.raw.matchAll(TITLE)].map((m) => m[1] ?? "");
  }

  write(data: string): void {
    this.pty.write(data);
  }

  /** Resizes the terminal, as dragging the window's edge would. */
  resize(cols: number, rows: number): void {
    this.cols = cols;
    this.rows = rows;
    this.pty.resize(cols, rows);
  }

  /**
   * Waits until `needle` is on screen and the frame that drew it has ended. pi-tui draws a frame
   * between synchronized-output marks (CSI ?2026h … CSI ?2026l) and the terminal can receive it in
   * several chunks; under load the rest of a frame arrived after the first chunk matched, and an
   * assertion on the same frame read a half-drawn screen (the /chip-art test, 2026-11-30).
   */
  async waitForText(needle: string, timeoutMs = 45_000, from = 0): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (!this.text(from).includes(needle) || !this.frameComplete()) {
      if (this.exitCodeValue !== undefined) {
        // Give any final buffered chunks one tick to flush before failing fast.
        await new Promise((r) => setTimeout(r, 50));
        if (this.text(from).includes(needle) && this.frameComplete()) return;
        throw new Error(
          `process exited with code ${this.exitCodeValue} while waiting for ${JSON.stringify(needle)}${from > 0 ? " after the mark" : ""}${await this.whereItStopped()}`,
        );
      }
      if (Date.now() > deadline) {
        throw new Error(
          `timed out waiting for ${JSON.stringify(needle)}${from > 0 ? " after the mark" : ""}${this.text(from).includes(needle) ? " (seen, but its frame never ended)" : this.text().includes(needle) ? " (seen only before the mark)" : ""}${await this.whereItStopped()}`,
        );
      }
      await new Promise((r) => setTimeout(r, 100));
    }
  }

  /** As waitForText, for a pattern. */
  async waitForMatch(pattern: RegExp, timeoutMs = 45_000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (!pattern.test(this.text()) || !this.frameComplete()) {
      if (this.exitCodeValue !== undefined) {
        await new Promise((r) => setTimeout(r, 50));
        if (pattern.test(this.text()) && this.frameComplete()) return;
        throw new Error(
          `process exited with code ${this.exitCodeValue} while waiting for ${pattern}${await this.whereItStopped()}`,
        );
      }
      if (Date.now() > deadline)
        throw new Error(`timed out waiting for ${pattern}${await this.whereItStopped()}`);
      await new Promise((r) => setTimeout(r, 100));
    }
  }

  /**
   * For a wait that ran out: the screen as the terminal shows it now (its last frame, drawn at the
   * session's size) and the end of the output, which says where the session stopped. The whole
   * output from the start, which this message used to give, began with the banner and showed nothing
   * of the moment the wait ran out (the regular-renderer test, 2026-12-03).
   */
  async whereItStopped(): Promise<string> {
    let screen = "(no frame drawn)";
    try {
      const last = (await frames(this.raw, this.cols, this.rows)).at(-1);
      if (last) screen = last.rows.map((r) => r.trimEnd()).join("\n");
    } catch (e) {
      screen = `(the screen could not be drawn: ${String(e)})`;
    }
    return `; the screen now:\n${screen}\n--- the last of the output:\n${this.text().slice(-3000)}`;
  }

  /** No synchronized-output frame is open: every frame begun has ended. */
  frameComplete(): boolean {
    const begin = this.raw.lastIndexOf(SYNC_BEGIN);
    return begin < 0 || this.raw.indexOf(SYNC_END, begin) > begin;
  }

  /** Runs a slash command: type it, let autocomplete settle, then submit. */
  async command(name: string): Promise<void> {
    this.write(name);
    await new Promise((r) => setTimeout(r, 300));
    this.write("\r");
  }

  /** Sends a signal to the launcher, as closing the terminal (SIGHUP) or `kill` would. */
  kill(signal: NodeJS.Signals): void {
    this.pty.kill(signal);
  }

  /** Waits for the process to exit by itself and returns its exit code. */
  async waitForExit(timeoutMs = 20_000): Promise<number> {
    const timeout = new Promise<"timeout">((r) => setTimeout(() => r("timeout"), timeoutMs));
    const result = await Promise.race([this.exited, timeout]);
    if (result === "timeout") {
      this.pty.kill();
      throw new Error(`process did not exit; screen:\n${this.text()}`);
    }
    return result;
  }

  /** Resolves with the exit code once the process has exited. */
  exitCode(): Promise<number> {
    return this.exited;
  }

  async quit(): Promise<void> {
    if (this.exitCodeValue !== undefined) return;
    this.write("/quit\r");
    const timeout = new Promise<"timeout">((r) => setTimeout(() => r("timeout"), 5_000));
    if ((await Promise.race([this.exited, timeout])) === "timeout") {
      try {
        this.pty.kill();
      } catch {
        // Already exited.
      }
      await Promise.race([this.exited, new Promise((r) => setTimeout(r, 5_000))]);
    }
  }
}
