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
  process.emitWarning = (() => {}) as typeof process.emitWarning;

  if (options.help) process.stdout.write(TAPELOOP_HELP);
  await main(options.loadPack ? ["-e", packRoot(), ...args] : args);
}
