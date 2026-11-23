// biome-ignore-all lint/suspicious/noControlCharactersInRegex: these patterns match terminal escape sequences.

import { type IPty, spawn } from "@lydell/node-pty";
import { FAUX_ARGS, LAUNCHER, type Sandbox, sandboxEnv } from "./helpers.ts";

const OSC = /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g;
const CSI = /\x1b\[[0-9;?<>=]*[A-Za-z~]/g;
const ESC = /\x1b[=>78]/g;
const TITLE = /\x1b\]0;([^\x07\x1b]*)(?:\x07|\x1b\\)/g;

/** Runs the launcher's interactive TUI in a pseudo-terminal. */
export class PtySession {
  raw = "";
  private readonly pty: IPty;
  private exited: Promise<number>;

  constructor(sb: Sandbox, args: string[] = [], extraEnv: Record<string, string> = {}) {
    this.pty = spawn(process.execPath, [LAUNCHER, "--tui-mode", "regular", ...FAUX_ARGS, ...args], {
      name: "xterm-256color",
      cols: 100,
      rows: 30,
      cwd: sb.cwd,
      env: sandboxEnv(sb, extraEnv),
    });
    this.pty.onData((d) => {
      this.raw += d;
    });
    this.exited = new Promise((resolve) => this.pty.onExit(({ exitCode }) => resolve(exitCode)));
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

  async waitForText(needle: string, timeoutMs = 20_000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (!this.text().includes(needle)) {
      if (Date.now() > deadline) {
        throw new Error(`timed out waiting for ${JSON.stringify(needle)}; screen:\n${this.text()}`);
      }
      await new Promise((r) => setTimeout(r, 100));
    }
  }

  /** Runs a slash command: type it, let autocomplete settle, then submit. */
  async command(name: string): Promise<void> {
    this.write(name);
    await new Promise((r) => setTimeout(r, 300));
    this.write("\r");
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
