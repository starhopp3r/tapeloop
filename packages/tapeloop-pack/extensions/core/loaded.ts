// What /tapeloop reports: the pack version, the loaded extensions and the skills. TapeLoop hides
// Pi's startup listing by default (ADR 0006, Amendments, 2026-11-25), so this is where a user, or a
// test, sees what loaded.
import { basename, dirname, join, sep } from "node:path";

/** The parts of Pi's command and tool records this reads (`pi.getCommands()`, `pi.getAllTools()`). */
export interface Sourced {
  name: string;
  source?: string;
  sourceInfo: { path: string };
}

export interface Loaded {
  extensions: string[];
  skills: string[];
}

/**
 * The extensions that registered a command or a tool, and every skill. Pi gives extensions no list
 * of loaded extensions, so one that registers neither does not appear. Labels follow Pi's listing:
 * a pack extension by its directory (`core`), another by its file name, or its directory for an
 * `index.ts`. Pi's built-in tools and extensions (`builtin:…`) and SDK tools (`<sdk:…>`) are left out.
 */
export function loadedResources(
  commands: readonly Sourced[],
  tools: readonly Sourced[],
  packRoot: string,
): Loaded {
  const packExtensions = join(packRoot, "extensions") + sep;
  const label = (path: string): string | undefined => {
    if (path.startsWith("builtin:") || path.startsWith("<")) return undefined;
    if (path.startsWith(packExtensions)) return path.slice(packExtensions.length).split(sep)[0];
    const file = basename(path);
    return /^index\.[cm]?[jt]s$/.test(file) ? basename(dirname(path)) : file;
  };
  const extensions = new Set<string>();
  for (const item of [...commands.filter((c) => c.source === "extension"), ...tools]) {
    const name = label(item.sourceInfo.path);
    if (name) extensions.add(name);
  }
  const skills = commands
    .filter((c) => c.source === "skill")
    .map((c) => c.name.replace(/^skill:/, ""));
  const byName = (a: string, b: string) => a.localeCompare(b);
  return { extensions: [...extensions].sort(byName), skills: [...new Set(skills)].sort(byName) };
}

/** The /tapeloop report: version, extensions and the skill count, with the names when asked. */
export function formatLoaded(version: string, loaded: Loaded, showSkills: boolean): string {
  const lines = [
    `TapeLoop pack ${version}`,
    `Extensions: ${loaded.extensions.length > 0 ? loaded.extensions.join(", ") : "none"}`,
  ];
  const count = loaded.skills.length;
  if (showSkills) lines.push(`Skills (${count}): ${loaded.skills.join(", ") || "none"}`);
  else lines.push(`Skills: ${count} (/tapeloop skills lists them)`);
  return lines.join("\n");
}
