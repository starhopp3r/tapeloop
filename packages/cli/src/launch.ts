import { readFileSync, writeSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { rewriteNoModels } from "@tapeloop/shared";
import { applyLaunchEnv, applyProcessMarkers } from "./env.js";
import { writeIdentity } from "./identity.js";
import { cliRoot, packRoot, piRoot, readPackageJson, tapeloopDir } from "./paths.js";
import { readSettings } from "./settings.js";

export const TAPELOOP_HELP = `TapeLoop commands:
  tapeloop              Start the interactive agent
  tapeloop new [dir]    Create a project from a Tiny Tapeout template (--help for options)
  tapeloop doctor       Check Node, Pi and the TapeLoop directory
  tapeloop --version    Show the TapeLoop and Pi versions

Every other command and option is Pi's, listed below.

`;

/** TapeLoop's themes (the pack's themes/), light first as Pi's automatic setting expects. */
export const DEFAULT_THEME = "tapeloop-light/tapeloop-dark";

/**
 * TapeLoop starts with its own themes unless the user chose one: a `theme` in Pi's settings
 * (`<agent-dir>/settings.json`) or `--use-theme` on the command line. `--use-theme` applies to one
 * run and changes no setting (Pi docs/themes.md).
 */
export function themeArgs(args: readonly string[], agentDir: string): string[] {
  if (args.some((a) => a === "--use-theme" || a.startsWith("--use-theme="))) return [];
  try {
    const settings = JSON.parse(readFileSync(join(agentDir, "settings.json"), "utf8")) as {
      theme?: unknown;
    };
    if (typeof settings.theme === "string" && settings.theme !== "") return [];
  } catch {
    // No settings file, or not JSON: Pi itself reports a broken file.
  }
  return ["--use-theme", DEFAULT_THEME];
}

/** TapeLoop's default for Pi's `quietStartup`: Pi's header (TapeLoop's banner) without the listing. */
export const DEFAULT_QUIET_STARTUP = "header";

/**
 * The arguments Pi's main() gets when the pack loads: `-e <pack>`, TapeLoop's theme unless the user
 * chose one, then the user's own. From Pi 1.7.0 a terminal with program resume (OSC 7577) is told to
 * resume with the extension flags Pi was started with, as typed (Pi `docs/terminal-setup.md`,
 * "Program resume"), so a resumed command already loads the pack: it is not added twice
 * (ADR 0001, Amendments, 2026-12-04).
 */
export function packArgs(args: readonly string[], pack: string, agentDir: string): string[] {
  const end = args.indexOf("--");
  const options = end === -1 ? args : args.slice(0, end);
  const loaded = options.some(
    (a, i) => (a === "-e" || a === "--extension") && options[i + 1] === pack,
  );
  return [...(loaded ? [] : ["-e", pack]), ...themeArgs(args, agentDir), ...args];
}

/** The part of Pi's `SettingsManager` that `quietStartup` is read through. */
export interface QuietStartupReader {
  getQuietStartup(): boolean | "header";
  getGlobalSettings(): { quietStartup?: unknown };
  getProjectSettings(): { quietStartup?: unknown };
}

/**
 * Makes `quietStartup: "header"` TapeLoop's default (ADR 0006, Amendments, 2026-11-25). Pi then
 * keeps the header, which the ui extension replaces with TapeLoop's banner, and drops the startup
 * listing ([Context], [Skills], [Prompts], [Extensions]) and the model scope line; it still shows
 * skill, prompt, extension and theme problems (`showLoadedResources` with
 * `showDiagnosticsWhenQuiet`). Pi has no flag for this setting, so the launcher changes how
 * `SettingsManager` reads it, in memory: a value in the user's or the project's Pi settings wins,
 * and nothing is written. `--verbose` still shows everything.
 */
export function defaultQuietStartup(proto: QuietStartupReader): void {
  const piDefault = proto.getQuietStartup;
  proto.getQuietStartup = function (this: QuietStartupReader) {
    const chosen =
      this.getGlobalSettings().quietStartup !== undefined ||
      this.getProjectSettings().quietStartup !== undefined;
    return chosen ? piDefault.call(this) : DEFAULT_QUIET_STARTUP;
  };
}

/** The part of Pi's `SettingsManager` that `fullscreenExitOutput` is read through. */
export interface ExitOutputReader {
  getFullscreenExitOutput(): "transcript" | "resume-hint";
  getGlobalSettings(): { fullscreenExitOutput?: unknown };
  getProjectSettings(): { fullscreenExitOutput?: unknown };
}

/**
 * TapeLoop's default for Pi's `fullscreenExitOutput` (ADR 0006, Amendments, 2026-11-26), from
 * `ui.exit`: "clear" gives "resume-hint" (Pi leaves the alternate screen, so the shell's screen
 * comes back as it was, and prints how to resume the session when there is one); "keep" gives
 * "transcript" (Pi prints the conversation into the terminal). Pi's default is "transcript", which
 * also prints the banner, the rail, the empty input box and the footer. As with quietStartup, a
 * value in the user's or the project's Pi settings wins, and nothing is written.
 */
export function defaultExitOutput(proto: ExitOutputReader, exit: "clear" | "keep"): void {
  const piDefault = proto.getFullscreenExitOutput;
  proto.getFullscreenExitOutput = function (this: ExitOutputReader) {
    const chosen =
      this.getGlobalSettings().fullscreenExitOutput !== undefined ||
      this.getProjectSettings().fullscreenExitOutput !== undefined;
    if (chosen) return piDefault.call(this);
    return exit === "keep" ? "transcript" : "resume-hint";
  };
}

/** The process event the ui extension listens for: the TUI is about to stop. */
export const EXIT_EVENT = "tapeloop:exit";

/**
 * Announces, once, that the TUI is about to stop, before Pi draws anything for the exit: Pi's
 * `InteractiveMode.stop()` starts every graceful exit (quit, Ctrl+C, Ctrl+D, SIGTERM, SIGHUP).
 * The ui extension then empties its live parts (rail, footer, panels, and in "keep" mode or the
 * regular renderer the input box), so whatever Pi leaves on screen has none of them.
 */
export function announceExit(proto: { stop(...args: unknown[]): unknown }): void {
  const piStop = proto.stop;
  let announced = false;
  proto.stop = function (this: unknown, ...args: unknown[]) {
    if (!announced) {
      announced = true;
      (globalThis as Record<symbol, unknown>)[EXITING] = true;
      try {
        process.emit(EXIT_EVENT as "exit", 0);
      } catch {
        // Never stand in the way of Pi's own exit.
      }
    }
    return piStop.apply(this, args);
  };
}

/** Whether the TUI has begun to exit, shared with the ui extension (extensions/ui/exit.ts). */
export const EXITING = Symbol.for("tapeloop.exiting");

/**
 * Pi's input box renders nothing once the TUI is exiting, so whatever Pi draws at exit (the
 * conversation with ui.exit "keep", the regular renderer's last frame, a crash) has no empty
 * input box in it. Pi's default editor and editors built on Pi's CustomEditor go through this
 * render; Pi resets the editor while disposing extensions on a signal, so the ui extension cannot
 * wrap it reliably itself.
 */
export function hideEditorAtExit(proto: { render(width: number): string[] }): void {
  const piRender = proto.render;
  proto.render = function (this: unknown, width: number) {
    return (globalThis as Record<symbol, unknown>)[EXITING] === true
      ? []
      : piRender.call(this, width);
  };
}

/** True when these arguments start Pi's interactive TUI on a terminal (not print, JSON or RPC). */
export function startsTui(args: readonly string[], tty: boolean): boolean {
  if (!tty) return false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i] as string;
    if (a === "--") break;
    if (
      a === "-p" ||
      a === "--print" ||
      a === "-h" ||
      a === "--help" ||
      a === "--export" ||
      a.startsWith("--export=") ||
      a === "--list-models" ||
      a.startsWith("--list-models=")
    )
      return false;
    if (a === "--mode" && args[i + 1] !== "text") return false;
    if (a.startsWith("--mode=") && a !== "--mode=text") return false;
    if (
      ["install", "remove", "uninstall", "update", "list", "config", "auth", "mcp"].includes(a) &&
      i === 0
    )
      return false;
  }
  return true;
}

/** Terminal modes a TUI may leave set, all turned off, then text styles and the cursor restored. */
export const TERMINAL_RESET =
  "\x1b[?1000l\x1b[?1002l\x1b[?1003l\x1b[?1006l\x1b[?1004l\x1b[?2004l\x1b[?2026l\x1b[0m\x1b[?25h";
/** Saves the terminal's title on its title stack (XTWINOPS 22), so exit can put it back. */
export const SAVE_TITLE = "\x1b[22;0t";
/** Restores the title saved with SAVE_TITLE (XTWINOPS 23). */
export const RESTORE_TITLE = "\x1b[23;0t";

/**
 * For an interactive run: saves the terminal title before Pi changes it, and on every exit the
 * process can still run code for (quit, signals, a crash, process.exit) restores it and turns off
 * any mode left on. A SIGINT from outside (`kill -INT`) becomes Pi's graceful SIGTERM shutdown, so
 * it cleans up like the other signals. SIGKILL cannot be caught.
 */
export function guardTerminal(write: (s: string) => void = (s) => writeSync(1, s)): void {
  write(SAVE_TITLE);
  process.once("exit", () => {
    try {
      write(TERMINAL_RESET + RESTORE_TITLE);
    } catch {
      // The terminal may be gone.
    }
  });
  process.on("SIGINT", () => {
    if (process.platform === "win32") {
      process.exit(130);
    } else {
      process.kill(process.pid, "SIGTERM");
    }
  });
}

/** The TapeLoop bin this launcher belongs to (dist/bin.js beside dist/launch.js). */
export function tapeloopBin(): string {
  return join(dirname(fileURLToPath(import.meta.url)), "bin.js");
}

/**
 * Starts Pi branded as TapeLoop (docs/adr/0001-pi-wrapper.md, Candidate A):
 * 1. write the identity directory, 2. point PI_PACKAGE_DIR at it while Pi's config module loads,
 * then remove it, 3. set the process markers Pi's bin would set, 4. pass the bundled pack with -e.
 */
export async function launchPi(args: string[], options: { loadPack: boolean; help: boolean }) {
  const home = tapeloopDir();
  const identityDir = writeIdentity(home, readPackageJson(piRoot()));
  const settings = readSettings(home);
  applyLaunchEnv(process.env, settings);

  process.env.PI_PACKAGE_DIR = identityDir;
  const { main, SettingsManager, InteractiveMode, CustomEditor } = await import(
    "@earendil-works/pi-coding-agent"
  );
  if (options.loadPack && !settings.startupListing) defaultQuietStartup(SettingsManager.prototype);
  if (options.loadPack) {
    defaultExitOutput(SettingsManager.prototype, settings.exit);
    announceExit(InteractiveMode.prototype as unknown as { stop(...a: unknown[]): unknown });
    hideEditorAtExit(CustomEditor.prototype as unknown as { render(w: number): string[] });
    if (startsTui(args, process.stdout.isTTY === true && process.stdin.isTTY === true))
      guardTerminal();
  }
  // Later lookups (themes, docs, assets) must use Pi's real directory, and child processes such as
  // the agent's bash tool or a user's own `pi` must not inherit TapeLoop's identity.
  delete process.env.PI_PACKAGE_DIR;

  process.title = "tapeloop";
  applyProcessMarkers(process.env);
  // The subagent tool starts sub-agents as TapeLoop processes through this bin (ADR 0009).
  process.env.TAPELOOP_BIN = tapeloopBin();
  // Which TapeLoop is running, for the startup check's "a newer TapeLoop is available" (ADR 0011).
  const own = readPackageJson(cliRoot());
  process.env.TAPELOOP_PACKAGE = `${own.name}@${own.version}`;
  process.emitWarning = (() => {}) as typeof process.emitWarning;

  // Without a model, print, JSON and RPC modes print Pi's "No models available" message, which
  // names paths inside node_modules, and exit. TapeLoop's wording says how to log in instead. (The
  // TUI shows the message as a warning; the pack's ui extension rewords it there.)
  const error = console.error.bind(console);
  console.error = (...args: unknown[]) =>
    error(...args.map((a) => (typeof a === "string" ? rewriteNoModels(a, "cli") : a)));

  if (options.help) process.stdout.write(TAPELOOP_HELP);
  const agentDir = process.env.TAPELOOP_CODING_AGENT_DIR ?? join(home, "agent");
  await main(options.loadPack ? packArgs(args, packRoot(), agentDir) : args);
}
