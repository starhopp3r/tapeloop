/**
 * Decides who handles a command line: TapeLoop itself or Pi.
 * See docs/adr/0001-pi-wrapper.md for why --version and self-update stay in the launcher.
 */
export type Route =
  | { kind: "version" }
  | { kind: "self-update" }
  | { kind: "new"; args: string[] }
  | { kind: "doctor"; args: string[] }
  | { kind: "web-key"; args: string[] }
  | { kind: "pi"; args: string[]; loadPack: boolean; help: boolean };

/** Pi subcommands that start no session, so the bundled pack is not passed to them. */
export const PI_NO_SESSION_SUBCOMMANDS: ReadonlySet<string> = new Set([
  "install",
  "remove",
  "uninstall",
  "update",
  "list",
  "config",
  "auth",
  "mcp",
]);

/** Pi flags that take the next argument as a value, so a value like `-v` or `-h` is not a flag. */
const VALUE_OPTIONS: ReadonlySet<string> = new Set([
  "--agent-dir",
  "--append-system-prompt",
  "--export",
  "--extension",
  "--extensions",
  "--fork",
  "--list-models",
  "--mode",
  "--model",
  "--models",
  "--name",
  "--prompt-template",
  "--provider",
  "--session",
  "--session-dir",
  "--skill",
  "--skills",
  "--system-prompt",
  "--theme",
  "--thinking",
  "--tools",
  "-e",
  "-m",
]);

/** Flag tokens before a literal `--`, skipping values of known value-taking flags. */
function optionArgs(args: readonly string[]): readonly string[] {
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i] as string;
    if (a === "--") break;
    out.push(a);
    if (VALUE_OPTIONS.has(a)) i++;
  }
  return out;
}

/**
 * True when Pi's `update` would include Pi itself (target "self" or "all").
 * Mirrors parsePackageCommand in Pi's package-manager-cli.js and errs towards intercepting:
 * any form that names Pi, or names nothing else, is treated as a self-update.
 */
export function updateIncludesSelf(rest: readonly string[]): boolean {
  let self = false;
  let all = false;
  let extensions = false;
  let models = false;
  let extensionSource = false;
  let source: string | undefined;
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i] as string;
    if (arg === "-h" || arg === "--help") return false; // help only, nothing runs
    if (arg === "--self") self = true;
    else if (arg === "--all") all = true;
    else if (arg === "--extensions") extensions = true;
    else if (arg === "--models") models = true;
    else if (arg === "--extension") {
      extensionSource = true;
      i++;
    } else if (!arg.startsWith("-") && source === undefined) source = arg;
  }
  if (self || all) return true;
  if (source === "self" || source === "pi") return true;
  if (source !== undefined || extensions || models || extensionSource) return false;
  return true; // bare `update` updates Pi
}

/**
 * Takes `--agent-dir <dir>` out of a command line, as Pi's own main() does from 1.7.0
 * (`dist/cli/agent-dir-arg.js`): anywhere before a literal `--`, the last one winning. The launcher
 * applies it by setting TAPELOOP_CODING_AGENT_DIR before it routes, so `tapeloop --agent-dir X
 * update` is still recognised as a self-update, and the bundled pack and theme read the same
 * directory Pi does.
 */
export function takeAgentDir(
  args: readonly string[],
): { args: string[]; agentDir?: string } | { error: string } {
  const rest: string[] = [];
  let agentDir: string | undefined;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] as string;
    if (arg === "--") {
      rest.push(...args.slice(i));
      break;
    }
    if (arg !== "--agent-dir") {
      rest.push(arg);
      continue;
    }
    agentDir = args[++i];
    if (!agentDir) return { error: "--agent-dir requires a directory" };
  }
  return agentDir === undefined ? { args: rest } : { args: rest, agentDir };
}

export function route(args: readonly string[]): Route {
  const first = args[0];
  if (first === "new") return { kind: "new", args: args.slice(1) };
  if (first === "doctor") return { kind: "doctor", args: args.slice(1) };
  if (first === "web-key") return { kind: "web-key", args: args.slice(1) };
  if (first === "update" && updateIncludesSelf(args.slice(1))) return { kind: "self-update" };
  if (first !== undefined && PI_NO_SESSION_SUBCOMMANDS.has(first)) {
    return { kind: "pi", args: [...args], loadPack: false, help: false };
  }
  const options = optionArgs(args);
  if (options.includes("-v") || options.includes("--version")) return { kind: "version" };
  const help = options.includes("-h") || options.includes("--help");
  return { kind: "pi", args: [...args], loadPack: true, help };
}
