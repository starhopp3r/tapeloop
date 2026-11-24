import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { rewriteNoModels } from "@tapeloop/shared";
import { applyLaunchEnv, applyProcessMarkers } from "./env.js";
import { writeIdentity } from "./identity.js";
import { packRoot, piRoot, readPackageJson, tapeloopDir } from "./paths.js";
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
  applyLaunchEnv(process.env, readSettings(home));

  process.env.PI_PACKAGE_DIR = identityDir;
  const { main } = await import("@earendil-works/pi-coding-agent");
  // Later lookups (themes, docs, assets) must use Pi's real directory, and child processes such as
  // the agent's bash tool or a user's own `pi` must not inherit TapeLoop's identity.
  delete process.env.PI_PACKAGE_DIR;

  process.title = "tapeloop";
  applyProcessMarkers(process.env);
  // The subagent tool starts sub-agents as TapeLoop processes through this bin (ADR 0009).
  process.env.TAPELOOP_BIN = tapeloopBin();
  process.emitWarning = (() => {}) as typeof process.emitWarning;

  // Without a model, print, JSON and RPC modes print Pi's "No models available" message, which
  // names paths inside node_modules, and exit. TapeLoop's wording says how to log in instead. (The
  // TUI shows the message as a warning; the pack's ui extension rewords it there.)
  const error = console.error.bind(console);
  console.error = (...args: unknown[]) =>
    error(...args.map((a) => (typeof a === "string" ? rewriteNoModels(a, "cli") : a)));

  if (options.help) process.stdout.write(TAPELOOP_HELP);
  const agentDir = process.env.TAPELOOP_CODING_AGENT_DIR ?? join(home, "agent");
  await main(options.loadPack ? ["-e", packRoot(), ...themeArgs(args, agentDir), ...args] : args);
}
