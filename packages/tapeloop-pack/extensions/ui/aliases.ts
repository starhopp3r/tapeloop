// Short commands for skills. Pi invokes a skill as /skill:<name>; TapeLoop registers /<command> for
// each entry in skill-aliases.json, so later sessions add a skill and one line of data. A command
// that Pi or TapeLoop already owns is never shadowed: Pi's built-in commands (its
// docs/slash-commands.md, checked by a test) and TapeLoop's own commands. Pi refuses
// pi.getCommands() while extensions load, so other extensions' commands cannot be checked then;
// when two extensions register one name, Pi keeps both as /name:1 and /name:2, so neither is lost.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export interface SkillAlias {
  command: string;
  skill: string;
  description: string;
}

export const ALIASES_FILE = join(dirname(fileURLToPath(import.meta.url)), "skill-aliases.json");

/** Pi 1.6.1's built-in slash commands (unchanged from 1.6.0): its docs/slash-commands.md and core/slash-commands.js. */
export const PI_COMMANDS: readonly string[] = [
  "settings",
  "model",
  "thinking",
  "scoped-models",
  "login",
  "logout",
  "llama",
  "new",
  "resume",
  "name",
  "session",
  "tree",
  "fork",
  "clone",
  "compact",
  "import",
  "copy",
  "export",
  "share",
  "bug",
  "trust",
  "mcp",
  "reload",
  "hotkeys",
  "changelog",
  "quit",
];

/** Commands TapeLoop's own extensions register. */
export const TAPELOOP_COMMANDS: readonly string[] = [
  "tapeloop",
  "new-project",
  "doctor",
  "ship",
  "ci-setup",
  "dash",
  "pins",
  "shuttle",
  "view-chip",
  "chip-art",
  "stop-research",
  "harden-prior",
  "agents",
  "open-activity",
  "close-activity",
];

const NAME = /^[a-z][a-z0-9-]{0,39}$/;

/** Parses the alias file; problems name the entry. */
export function parseAliases(json: unknown): { aliases: SkillAlias[]; problems: string[] } {
  const problems: string[] = [];
  const list = (json as { aliases?: unknown })?.aliases;
  if (!Array.isArray(list))
    return { aliases: [], problems: ['skill-aliases.json needs an "aliases" array'] };
  const aliases: SkillAlias[] = [];
  list.forEach((raw, i) => {
    const a = raw as Partial<SkillAlias>;
    if (typeof a?.command !== "string" || !NAME.test(a.command))
      problems.push(`aliases[${i}].command must be a lowercase name`);
    else if (typeof a.skill !== "string" || !NAME.test(a.skill))
      problems.push(`aliases[${i}].skill must be a skill name`);
    else if (typeof a.description !== "string" || a.description === "")
      problems.push(`aliases[${i}].description is required`);
    else aliases.push({ command: a.command, skill: a.skill, description: a.description });
  });
  return { aliases, problems };
}

export function readAliases(file: string = ALIASES_FILE): {
  aliases: SkillAlias[];
  problems: string[];
} {
  try {
    return parseAliases(JSON.parse(readFileSync(file, "utf8")));
  } catch (err) {
    return {
      aliases: [],
      problems: [`${file}: ${err instanceof Error ? err.message : String(err)}`],
    };
  }
}

/** Why an alias cannot be registered, or undefined when it can. */
export function aliasConflict(alias: SkillAlias, taken: ReadonlySet<string>): string | undefined {
  if (PI_COMMANDS.includes(alias.command)) return `/${alias.command} is a Pi command`;
  if (TAPELOOP_COMMANDS.includes(alias.command)) return `/${alias.command} is a TapeLoop command`;
  if (alias.command.startsWith("skill")) return `/${alias.command} looks like Pi's skill: prefix`;
  if (taken.has(alias.command)) return `/${alias.command} is already registered`;
  return undefined;
}

/** Registers each alias that conflicts with nothing. Returns what was skipped, and why. */
export function registerSkillAliases(
  pi: Pick<ExtensionAPI, "registerCommand" | "getCommands" | "sendUserMessage">,
  aliases: readonly SkillAlias[] = readAliases().aliases,
): string[] {
  const taken = new Set<string>();
  const skipped: string[] = [];
  for (const alias of aliases) {
    const why = aliasConflict(alias, taken);
    if (why) {
      skipped.push(`${alias.command}: ${why}`);
      continue;
    }
    taken.add(alias.command);
    pi.registerCommand(alias.command, {
      description: `${alias.description} (skill:${alias.skill})`,
      handler: async (args, ctx) => {
        const exists = pi.getCommands().some((c) => c.name === `skill:${alias.skill}`);
        if (!exists) {
          const msg = `The ${alias.skill} skill is not installed, so /${alias.command} cannot run it.`;
          if (ctx.hasUI) ctx.ui.notify(msg, "warning");
          else process.stderr.write(`${msg}\n`);
          return;
        }
        const text = `/skill:${alias.skill}${args.trim() ? ` ${args.trim()}` : ""}`;
        pi.sendUserMessage(text, {
          expandPromptTemplates: true,
          ...(ctx.isIdle() ? {} : { deliverAs: "followUp" as const }),
        });
      },
    });
  }
  return skipped;
}
