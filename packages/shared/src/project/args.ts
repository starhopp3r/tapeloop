import { liveNow, templateLive } from "../live/live.js";
import { openShuttlesBrief } from "../live/words.js";
import type { Template } from "../templates.js";
import { type ProjectRequest, targetProblems } from "./create.js";
import { resolveLocation } from "./location.js";
import { suggestDirName, suggestTopModule } from "./naming.js";
import { parsePinList, pinoutProblems } from "./pinout.js";
import { choiceFromAnswers } from "./shuttle-choice.js";

/** Options of `tapeloop new` and the in-session `/new-project` command. */
export interface NewArgs {
  dir?: string;
  template?: string;
  title?: string;
  author?: string;
  description?: string;
  tiles?: string;
  topModule?: string;
  /**
   * Pin labels as text, e.g. "ui[0]=start, uo[0]=done" (see pinout.ts). Left out, the pins are
   * planned later: no label is written (ADR 0002, Amendments, 2026-11-27).
   */
  pins?: string;
  /** The shuttle the user aims for, or "later" (recorded in project.json; ADR 0002, Amendments). */
  shuttle?: string;
  /** Whether the user already holds a tile: none, workshop or prepurchase. */
  tile?: string;
  github?: string;
  visibility?: "private" | "public";
  /** Create the GitHub repository from the template (template mode) instead of empty. */
  githubTemplate?: boolean;
  /** Create directories above [dir] that do not exist yet, without asking. */
  parents?: boolean;
  /** Create the project inside an existing git repository, without asking. */
  insideRepo?: boolean;
  /** In the TUI, create the project but stay where TapeLoop is instead of opening it. */
  noOpen?: boolean;
  /** Internal: shut the session down when the wizard ends (used by `tapeloop new`). */
  exitWhenDone: boolean;
  help: boolean;
}

/** Help text. Template ids come from the registry, so a new template needs no code change. */
export function newUsage(
  templateIds: readonly string[],
  templates: readonly Template[] = [],
): string {
  const list =
    templates.length === 0
      ? ""
      : `\n\nTemplates (tile sizes from each template's info.yaml; shuttles as last read from Tiny Tapeout):\n${templates
          .map((t) => {
            const now = liveNow();
            const shuttle = openShuttlesBrief(t, templateLive(t, now), now);
            return `  ${t.id.padEnd(11)} ${t.label}, PDK ${t.pin.pdk}, tiles ${t.tiles.allowed.join(" ")}; ${shuttle}`;
          })
          .join("\n")}`;
  return `Usage: tapeloop new [dir] [options]

Creates a Tiny Tapeout project from a template. Prompts for anything missing when run in a
terminal, then opens the new project there (--no-open to stay); otherwise --template, --title,
--author, --description and --top-module are required, and it creates the project, prints
where and exits.

Options:
  --template <id>       Template: ${templateIds.join(", ")}
  --title <text>        Project title for info.yaml
  --author <text>       Author for info.yaml
  --description <text>  One line on what the project does, for info.yaml
  --tiles <WxH>         Tile size; must be one the template allows (default: the template's)
  --top-module <name>   Top module name; must start with tt_um_
  --pins <list>         Labels for info.yaml's pinout, at least one, as pin=label pairs
                        separated by commas: "ui[0]=start, uo[0]=done". Optional: without
                        it the pins are planned later, with TapeLoop's help when the spec is
                        written or by hand in /pins; no label is written until then, and
                        Tiny Tapeout's info check fails until a pin is named.
  --shuttle <id|later>  The shuttle you aim for: one tinytapeout.com/chips shows as open for
                        the template's PDK, or "later". Recorded in .tapeloop/project.json as
                        your intention; no template file changes. Optional.
  --tile <answer>       Whether you already hold a tile: none, workshop (a workshop's coupon)
                        or prepurchase. With a tile, TapeLoop leaves out warnings about tiles
                        left. Optional; defaults to none when --shuttle is given.
  --github <repo>       Also create a GitHub repository ("name" or "owner/name"), empty;
                        the project's first commit is pushed to it only after you confirm.
  --public, --private   Visibility of the GitHub repository (default: private)
  --github-template     Create the repository from the template instead (gh repo create
                        --template; falls back to empty if the template has changed since
                        TapeLoop pinned it). GitHub's own first commit then runs the
                        template's checks on the bare template, which fail gds and docs, and
                        carries your account's primary email unless GitHub's email privacy
                        setting is on.
  --parents             Create directories above [dir] that do not exist yet (asked in a
                        terminal; refused without this flag otherwise)
  --inside-repo         Create the project inside an existing git repository (asked in a
                        terminal; refused without this flag otherwise)
  --no-open             In a terminal, create the project without opening it (by default
                        TapeLoop opens the new project once it is created)
  -h, --help            Show this help

[dir] is where the project is created; it defaults to a name derived from the title. A leading
~ or ~/ means your home directory, even when quoted; a relative path is taken from the current
directory. Other shell syntax ($HOME, \${...}, backticks, a ~ later in the path) is refused, never
used as a directory name. The project is created only in a new or empty directory, never in your
home directory itself, the file system root or ~/.tapeloop.${list}`;
}

const VALUE_FLAGS: Record<string, keyof NewArgs> = {
  "--template": "template",
  "--title": "title",
  "--author": "author",
  "--description": "description",
  "--tiles": "tiles",
  "--top-module": "topModule",
  "--pins": "pins",
  "--shuttle": "shuttle",
  "--tile": "tile",
  "--github": "github",
};

export function parseNewArgs(argv: readonly string[]): { args: NewArgs; errors: string[] } {
  const args: NewArgs = { exitWhenDone: false, help: false };
  const errors: string[] = [];
  const set = (key: keyof NewArgs, value: string) => {
    (args as unknown as Record<string, unknown>)[key] = value;
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] as string;
    const eq = arg.indexOf("=");
    const name = arg.startsWith("--") && eq > 0 ? arg.slice(0, eq) : arg;
    const key = Object.hasOwn(VALUE_FLAGS, name) ? VALUE_FLAGS[name] : undefined;
    if (key) {
      const value = eq > 0 && name !== arg ? arg.slice(eq + 1) : argv[++i];
      if (value === undefined) errors.push(`${name} needs a value.`);
      else set(key, value);
    } else if (arg === "--github-template") {
      args.githubTemplate = true;
    } else if (arg === "--public" || arg === "--private") {
      args.visibility = arg === "--public" ? "public" : "private";
    } else if (arg === "--parents") {
      args.parents = true;
    } else if (arg === "--inside-repo") {
      args.insideRepo = true;
    } else if (arg === "--no-open") {
      args.noOpen = true;
    } else if (arg === "--exit-when-done") {
      args.exitWhenDone = true;
    } else if (arg === "-h" || arg === "--help") {
      args.help = true;
    } else if (arg.startsWith("-")) {
      errors.push(`Unknown option ${arg}.`);
    } else if (args.dir === undefined) {
      args.dir = arg;
    } else {
      errors.push(`Unexpected argument ${arg}.`);
    }
  }
  if (args.visibility !== undefined && args.github === undefined) {
    errors.push(`--${args.visibility} needs --github.`);
  }
  if (args.githubTemplate && args.github === undefined) {
    errors.push("--github-template needs --github.");
  }
  return { args, errors };
}

/** The flags a run without prompts still needs. */
export function missingFlags(args: NewArgs): string[] {
  const missing: string[] = [];
  if (args.template === undefined) missing.push("--template");
  if (args.title === undefined) missing.push("--title");
  if (args.author === undefined) missing.push("--author");
  if (args.description === undefined) missing.push("--description");
  if (args.topModule === undefined) missing.push("--top-module");
  // --pins is optional: left out, the pins are planned later.
  return missing;
}

/**
 * For an error that names a missing --top-module, where nothing can ask for it: the name the
 * form would suggest, as a sentence to append, or "" when it cannot be built (no title).
 */
export function topModuleSuggestion(args: NewArgs, username?: string): string {
  if (args.topModule !== undefined || args.title === undefined || args.title.trim() === "")
    return "";
  return ` Suggested: --top-module ${suggestTopModule(args.title, username)}`;
}

/**
 * Builds a request from complete flags, for runs that ask nothing. The directory is resolved and
 * checked here (location.ts), so a refusal comes before any network step; what a terminal would
 * ask about is refused unless its flag (--parents, --inside-repo) is given. Validation of the
 * other values is left to createProject.
 */
export function requestFromArgs(
  args: NewArgs,
  templates: readonly Template[],
  cwd: string,
  home?: string,
): { request?: ProjectRequest; errors: string[] } {
  const missing = missingFlags(args);
  if (missing.length > 0) return { errors: [`Missing ${missing.join(", ")}.`] };
  const template = templates.find((t) => t.id === args.template);
  if (!template) {
    return {
      errors: [
        `Unknown template "${args.template}". Choose one of ${templates.map((t) => t.id).join(", ")}.`,
      ],
    };
  }
  // Without --pins the pins are planned later; given, it names at least one, as before.
  const pins =
    args.pins === undefined ? { pins: {}, problems: [] } : parsePinList(args.pins as string);
  if (pins.problems.length > 0) return { errors: pins.problems };
  // An empty --pins is not "later": it names nothing. Other problems are createProject's, as before.
  if (args.pins !== undefined && Object.keys(pins.pins).length === 0)
    return {
      errors: [
        ...pinoutProblems(pins.pins, template.pinout),
        "Or leave out --pins to plan them later.",
      ],
    };
  const title = args.title as string;
  const where = resolveLocation(args.dir ?? suggestDirName(title), {
    cwd,
    ...(home === undefined ? {} : { home }),
  });
  if (!where.ok) return { errors: [where.problem] };
  const allow = {
    ...(args.parents ? { parents: true } : {}),
    ...(args.insideRepo ? { insideRepo: true } : {}),
  };
  const located = targetProblems(where.path, allow, home);
  if (located.length > 0) return { errors: located };
  const picked = choiceFromAnswers(template, args.shuttle, args.tile);
  if (picked.problems.length > 0) return { errors: picked.problems };
  const request: ProjectRequest = {
    template,
    fields: {
      title,
      author: args.author as string,
      description: args.description as string,
      tiles: args.tiles ?? template.tiles.default,
      topModule: args.topModule as string,
      pins: pins.pins,
    },
    targetDir: where.path,
    ...(args.dir === undefined ? {} : { typedDir: args.dir }),
    ...(Object.keys(allow).length > 0 ? { allow } : {}),
    ...(picked.choice ? { shuttleChoice: picked.choice } : {}),
  };
  if (args.github !== undefined) {
    request.github = {
      repo: args.github,
      visibility: args.visibility ?? "private",
      ...(args.githubTemplate ? { mode: "template" as const } : {}),
    };
  }
  return { request, errors: [] };
}

/** Splits a slash-command argument string like a shell: whitespace separates, quotes group. */
export function splitArgs(line: string): string[] {
  const out: string[] = [];
  let current = "";
  let quote: '"' | "'" | undefined;
  let started = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i] as string;
    if (quote) {
      if (ch === quote) quote = undefined;
      else if (ch === "\\" && quote === '"' && i + 1 < line.length) current += line[++i];
      else current += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      started = true;
    } else if (/\s/.test(ch)) {
      if (started) out.push(current);
      current = "";
      started = false;
    } else {
      if (ch === "\\" && i + 1 < line.length) current += line[++i];
      else current += ch;
      started = true;
    }
  }
  if (started) out.push(current);
  return out;
}

/** The inverse of splitArgs: each argument quoted only when it needs to be. */
export function joinArgs(argv: readonly string[]): string {
  return argv
    .map((arg) =>
      arg !== "" && /^[A-Za-z0-9_./:=@+-]+$/.test(arg) ? arg : `"${arg.replace(/["\\]/g, "\\$&")}"`,
    )
    .join(" ");
}
