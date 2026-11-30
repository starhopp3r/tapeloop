// biome-ignore-all lint/suspicious/noControlCharactersInRegex: these patterns match terminal escape sequences.

import { type IPty, spawn } from "@lydell/node-pty";
import { FAUX_ARGS, LAUNCHER, type Sandbox, sandboxEnv } from "./helpers.ts";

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
    this.pty = spawn(process.execPath, [LAUNCHER, ...argv], {
      name: "xterm-256color",
      cols: options.cols ?? 100,
      rows: options.rows ?? 30,
      cwd: sb.cwd,
      env: sandboxEnv(sb, extraEnv),
    });
    this.pty.onData((d) => {
      this.raw += d;
    });
    this.exited = new Promise((resolve) => this.pty.onExit(({ exitCode }) => resolve(exitCode)));
  }

  /** The launcher's process id. */
  get pid(): number {
    return this.pty.pid;
  }

  /** Screen output with escape sequences removed. */
  text(): string {
    return this.raw.replace(OSC, "").replace(CSI, "").replace(ESC, "");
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
    this.pty.resize(cols, rows);
  }

  /**
   * Waits until `needle` is on screen and the frame that drew it has ended. pi-tui draws a frame
   * between synchronized-output marks (CSI ?2026h … CSI ?2026l) and the terminal can receive it in
   * several chunks; under load the rest of a frame arrived after the first chunk matched, and an
   * assertion on the same frame read a half-drawn screen (the /chip-art test, 2026-11-30).
   */
  async waitForText(needle: string, timeoutMs = 45_000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (!this.text().includes(needle) || !this.frameComplete()) {
      if (Date.now() > deadline) {
        throw new Error(
          `timed out waiting for ${JSON.stringify(needle)}${this.text().includes(needle) ? " (seen, but its frame never ended)" : ""}; screen:\n${this.text()}`,
        );
      }
      await new Promise((r) => setTimeout(r, 100));
    }
  }

  /** As waitForText, for a pattern. */
  async waitForMatch(pattern: RegExp, timeoutMs = 45_000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (!pattern.test(this.text()) || !this.frameComplete()) {
      if (Date.now() > deadline)
        throw new Error(`timed out waiting for ${pattern}; screen:\n${this.text()}`);
      await new Promise((r) => setTimeout(r, 100));
    }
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
    this.write("/quit\r");
    const timeout = new Promise<"timeout">((r) => setTimeout(() => r("timeout"), 5_000));
    if ((await Promise.race([this.exited, timeout])) === "timeout") {
      this.pty.kill();
      await this.exited;
    }
  }
}
