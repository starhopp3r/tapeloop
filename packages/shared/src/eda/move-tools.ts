/**
 * The move of TapeLoop's managed directory from ~/.tapeloop/tools to ~/.tapeloop/toolchain (ADR 0004,
 * Amendments, 2026-11-26), and the repair of Python environments that recorded the old path.
 *
 * Why: Pi treats `<cwd>/<config dir>/tools/` as a legacy custom-tools folder. Under TapeLoop's
 * branding the config directory is `.tapeloop`, so started from the home directory Pi read
 * ~/.tapeloop/tools (PDKs, Python environments, image recipes) as old custom tools, printed a
 * migration warning with links to its own repository and waited for a key
 * (dist/migrations.js, checkDeprecatedExtensionDirs and showDeprecationWarnings, Pi 1.6.0).
 *
 * The move is one rename inside ~/.tapeloop: it either happens whole or not at all, nothing is
 * copied and nothing is downloaded again. It happens only when the old directory holds nothing but
 * what TapeLoop puts there, no running process names it and no other TapeLoop session is open.
 */
import { execFileSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
} from "node:fs";
import { homedir } from "node:os";
import { join, relative, sep } from "node:path";
import { TOOL_DIR_NAME, type ToolDirs, toolDirs } from "./toolenv.js";

/** The managed directory's name before 2026-11-26. */
export const LEGACY_TOOL_DIR_NAME = "tools";

/** What TapeLoop keeps in its managed directory (toolenv.ts, sim.ts, analog-container.ts). */
export const TOOL_DIR_ENTRIES: readonly string[] = ["venvs", "pdk", "sim", "analog", "research"];

/**
 * What TapeLoop keeps directly in ~/.tapeloop: Pi's agent directory, the identity directory the
 * launcher brands Pi with, TapeLoop's settings, the managed tool directory, and the scratch
 * directory the integration tests make projects in (Docker VMs share the home directory).
 */
export const TAPELOOP_HOME_ENTRIES: readonly string[] = [
  "agent",
  "pi-identity",
  "tapeloop.json",
  // The startup check's cache of upstream answers (live/live.ts, ADR 0011).
  "live-info.json",
  // The Firecrawl key's directory, 0700, holding firecrawl-api-key (research/settings.ts, ADR 0014).
  "secrets",
  TOOL_DIR_NAME,
  "tmp",
];

/**
 * What TapeLoop keeps in a project's `.tapeloop/` (ADR 0003, ADR 0004, ADR 0005, ADR 0009).
 */
export const TAPELOOP_PROJECT_ENTRIES: readonly string[] = [
  ".gitignore",
  "project.json",
  "state.json",
  "state.lock",
  "runs",
  "ci",
  "pdk",
  "worktrees",
];

/**
 * Names Pi 1.6.1 (as 1.6.0) reads in a project's config directory, `<cwd>/.tapeloop`, which is ~/.tapeloop
 * itself when TapeLoop starts in the home directory. Resources and settings
 * (core/settings-manager.js, resource-loader.js, extensions/loader.js, skills.js,
 * prompt-templates.js, package-manager.js, trust-manager.js) and legacy names its startup
 * migrations act on (migrations.js: `commands` is renamed to `prompts`; `hooks` and `tools` stop
 * startup with a warning). The pi-upgrade-gate suite reads these from Pi's source.
 */
export const PI_PROJECT_CONFIG_NAMES: readonly string[] = [
  "settings.json",
  "mcp.json",
  "extensions",
  "skills",
  "prompts",
  "themes",
  "SYSTEM.md",
  "APPEND_SYSTEM.md",
  "npm",
  "git",
  "commands",
  "hooks",
  "tools",
];

/** True when `entries` hold only what TapeLoop keeps in its tool directory (hidden files aside). */
export function onlyToolEntries(entries: readonly string[]): boolean {
  const shown = entries.filter((e) => !e.startsWith("."));
  return shown.length > 0 && shown.every((e) => TOOL_DIR_ENTRIES.includes(e));
}

export type MoveResult =
  | { status: "none" }
  | { status: "moved"; from: string; to: string }
  | { status: "kept"; from: string; to: string; reason: string };

export interface MoveDeps {
  home?: string;
  /** Command lines of other running processes; default `ps`. Undefined when they cannot be read. */
  processes?: () => string[] | undefined;
  rename?: (from: string, to: string) => void;
  remove?: (path: string) => void;
}

/** Every other running process's command line, or undefined when `ps` cannot be run. */
function psCommands(home: string): string[] | undefined {
  // Tests of the launcher run beside other TapeLoop sessions: they give the process list here.
  const fake = process.env.TAPELOOP_TEST_PS;
  if (fake !== undefined) return fake.split("\n").filter(Boolean);
  try {
    return execFileSync("ps", ["-Ao", "pid=,command="], {
      cwd: home,
      encoding: "utf8",
      timeout: 5000,
    })
      .split("\n")
      .map((l) => /^\s*(\d+)\s+(.*)$/.exec(l))
      .filter((m): m is RegExpExecArray => m !== null && Number(m[1]) !== process.pid)
      .map((m) => m[2] as string);
  } catch {
    return undefined;
  }
}

/**
 * A running TapeLoop session: the launcher sets its process title to `tapeloop` (launch.ts). One
 * started by an older TapeLoop still looks in the old directory, whatever it is doing now.
 */
export function isTapeloopSession(command: string): boolean {
  return /^tapeloop(\s|$)/.test(command.trim());
}

export type MovePlan =
  | { status: "none" }
  | {
      status: "ready";
      from: string;
      to: string;
      /** The new directory exists, holding only copies of recipes the old one has. */
      clearTarget?: boolean;
    }
  | { status: "kept"; from: string; to: string; reason: string };

/**
 * Whether ~/.tapeloop/tools can be moved to ~/.tapeloop/toolchain: only when it is clearly
 * TapeLoop's own, the new directory does not exist and no running process names it.
 */
export function planLegacyMove(deps: MoveDeps = {}): MovePlan {
  const home = deps.home ?? homedir();
  const from = join(home, ".tapeloop", LEGACY_TOOL_DIR_NAME);
  const to = toolDirs(home).tools;
  let isLink: boolean;
  try {
    isLink = lstatSync(from).isSymbolicLink();
  } catch {
    return { status: "none" };
  }
  const kept = (reason: string): MovePlan => ({ status: "kept", from, to, reason });
  let entries: string[];
  try {
    if (!statSync(from).isDirectory()) return kept(`${from} is not a directory`);
    entries = readdirSync(from);
  } catch (err) {
    return kept(`${from} cannot be read (${(err as Error).message})`);
  }
  if (!onlyToolEntries(entries)) {
    const other = entries.filter((e) => !e.startsWith(".") && !TOOL_DIR_ENTRIES.includes(e));
    return kept(
      other.length > 0
        ? `it holds ${other.slice(0, 5).join(", ")}${other.length > 5 ? " and more" : ""}, which TapeLoop does not put there`
        : "it holds nothing TapeLoop puts there",
    );
  }
  const clearTarget = existsSync(to);
  if (clearTarget && !onlyDuplicateRecipes(to, from))
    return kept(`${to} already exists and holds more than copies of TapeLoop's image recipes`);
  // A tool run in another terminal would lose its files part way: wait for it to finish.
  const processes = (deps.processes ?? (() => psCommands(home)))();
  if (processes === undefined) return kept("the running processes could not be checked");
  const real = isLink ? safeReal(from) : from;
  const busy = processes.find(
    (p) => p.includes(`${from}/`) || (real !== from && p.includes(`${real}/`)),
  );
  if (busy) return kept(`a running process uses it: ${busy.trim().slice(0, 120)}`);
  const sessions = processes.filter(isTapeloopSession).length;
  if (sessions > 0)
    return kept(
      `${sessions === 1 ? "another TapeLoop session is" : `${sessions} other TapeLoop sessions are`} running and may still use it; it moves when TapeLoop starts with no other session open`,
    );
  return { status: "ready", from, to, ...(clearTarget ? { clearTarget } : {}) };
}

/**
 * True when `dir` holds only image recipes (`sim/<hash>/Dockerfile`, `analog/<hash>/Dockerfile`),
 * each identical to the same file under `old`. TapeLoop writes them on demand from its pins, so a
 * new directory holding nothing else (written before the move could happen) is no reason to keep
 * the old one where it is.
 */
export function onlyDuplicateRecipes(dir: string, old: string): boolean {
  try {
    for (const top of readdirSync(dir)) {
      if (top.startsWith(".")) continue;
      if (top !== "sim" && top !== "analog") return false;
      for (const hash of readdirSync(join(dir, top))) {
        for (const file of readdirSync(join(dir, top, hash))) {
          if (file !== "Dockerfile") return false;
          const mine = readFileSync(join(dir, top, hash, file));
          const theirs = join(old, top, hash, file);
          if (!existsSync(theirs) || !readFileSync(theirs).equals(mine)) return false;
        }
      }
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Moves ~/.tapeloop/tools to ~/.tapeloop/toolchain when planLegacyMove allows it. Otherwise both
 * stay where they are, and the result says why.
 */
export function moveLegacyToolDir(deps: MoveDeps = {}): MoveResult {
  const plan = planLegacyMove(deps);
  if (plan.status !== "ready") return plan;
  const { from, to } = plan;
  try {
    // Copies of recipes the old directory holds: removed so the rename can take the name.
    if (plan.clearTarget) (deps.remove ?? ((p: string) => rmSync(p, { recursive: true })))(to);
    // One rename on one file system: the directory is moved whole or not at all. A link is moved
    // as a link, so the files stay where the user put them.
    (deps.rename ?? renameSync)(from, to);
  } catch (err) {
    // Another TapeLoop started at the same moment may have moved it first.
    if (!existsSync(from) && existsSync(to)) return { status: "moved", from, to };
    return {
      status: "kept",
      from,
      to,
      reason: `the move failed (${(err as Error).message}); nothing was moved`,
    };
  }
  return { status: "moved", from, to };
}

function safeReal(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

/** What the launcher says about a move, or nothing. Paths are shown under ~. */
export function moveMessage(result: MoveResult, home: string = homedir()): string | undefined {
  if (result.status === "none") return undefined;
  const short = (p: string) =>
    p.startsWith(`${home}${sep}`) || p.startsWith(`${home}/`)
      ? `~/${p.slice(home.length + 1).replace(/\\/g, "/")}`
      : p;
  if (result.status === "moved")
    return `TapeLoop moved its tool directory from ${short(result.from)} to ${short(result.to)}. Run \`tapeloop doctor\` in a project to repair Python environments that recorded the old path.`;
  return `TapeLoop left its tool directory at ${short(result.from)}: ${result.reason}. Started from your home directory, a warning about old custom tools appears until it is moved to ${short(result.to)}; \`tapeloop doctor\` says how.`;
}

/** One Python environment that recorded another directory than the one it is in. */
export interface MovedVenv {
  venv: string;
  /** The directory the environment's scripts name. */
  recorded: string;
  /** Text files that name it: bin/ scripts and pyvenv.cfg. */
  files: string[];
}

/** The environment directory a script's `#!<venv>/bin/python…` line names, if any. */
function shebangVenv(text: string): string | undefined {
  const m = /^#!(\S+)\/bin\/python[0-9.]*\s*$/m.exec(text.split("\n", 1)[0] ?? "");
  return m ? m[1] : undefined;
}

function readSmallText(path: string): string | undefined {
  try {
    const st = lstatSync(path);
    if (!st.isFile() || st.size > 512 * 1024) return undefined;
    const buf = readFileSync(path);
    if (buf.includes(0)) return undefined;
    return buf.toString("utf8");
  } catch {
    return undefined;
  }
}

/**
 * The managed Python environments whose scripts name a directory other than their own, as after a
 * move: their console scripts (cocotb-config, ciel, pip) would fail with "bad interpreter".
 */
/** Whether two paths are the same directory once links are resolved. */
function sameDir(a: string, b: string): boolean {
  try {
    return realpathSync(a) === realpathSync(b);
  } catch {
    return false;
  }
}

export function movedVenvs(dirs: ToolDirs = toolDirs()): MovedVenv[] {
  let names: string[];
  try {
    names = readdirSync(dirs.venvs);
  } catch {
    return [];
  }
  const out: MovedVenv[] = [];
  for (const name of names) {
    const venv = join(dirs.venvs, name);
    const bin = join(venv, "bin");
    let scripts: string[];
    try {
      scripts = readdirSync(bin).map((f) => join(bin, f));
    } catch {
      continue;
    }
    let recorded: string | undefined;
    for (const f of scripts) {
      const text = readSmallText(f);
      const v = text ? shebangVenv(text) : undefined;
      // A toolchain reached through a link (moved to another disk and linked back, or a test's
      // throwaway home) names the same directory by another path: not moved.
      if (v && v !== venv && !sameDir(v, venv)) {
        recorded = v;
        break;
      }
    }
    if (!recorded) continue;
    const files = [...scripts, join(venv, "pyvenv.cfg")].filter((f) =>
      readSmallText(f)?.includes(recorded),
    );
    out.push({ venv, recorded, files });
  }
  return out;
}

/**
 * The command that repairs one moved environment, run in the environment's directory: the recorded
 * directory replaced by the real one in the files that name it (given relative to it), nothing
 * downloaded. Both paths are arguments, never part of the Perl program, so no character in them is
 * read as code.
 */
export function repairVenvCommand(m: MovedVenv): string[] {
  return [
    "perl",
    "-pi",
    "-e",
    "BEGIN { ($old, $new) = splice(@ARGV, 0, 2) } s/\\Q$old\\E/$new/g",
    m.recorded,
    m.venv,
    ...m.files.map((f) => relative(m.venv, f).replace(/\\/g, "/")),
  ];
}
