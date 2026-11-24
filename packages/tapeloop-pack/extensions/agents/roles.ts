// The sub-agent roles TapeLoop bundles (packages/tapeloop-pack/agents/*.md, ADR 0009). Only these
// load: a project's own agent files are prompts the repository controls, so TapeLoop never reads them.
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const ROLES_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "agents");

export interface Role {
  name: string;
  description: string;
  /** The tools the role's process declares (`--tools`). */
  tools: string[];
  /** Whether the role changes files: it then runs in its own working copy. */
  edits: boolean;
  /** The role prompt, appended to Pi's system prompt. */
  prompt: string;
}

/** Parses a role file: `key: value` frontmatter between `---` lines, then the prompt. */
export function parseRole(text: string): Role {
  const m = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text.replace(/\r\n/g, "\n"));
  if (!m) throw new Error("a role file starts with --- frontmatter");
  const meta: Record<string, string> = {};
  for (const line of (m[1] as string).split("\n")) {
    const kv = /^([a-z-]+):\s*(.*)$/.exec(line.trim());
    if (kv) meta[kv[1] as string] = (kv[2] as string).trim();
  }
  const name = meta.name ?? "";
  if (!/^[a-z][a-z-]*$/.test(name)) throw new Error(`bad role name "${name}"`);
  const tools = (meta.tools ?? "")
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);
  if (tools.length === 0) throw new Error(`role ${name} names no tools`);
  if (meta.edits !== "true" && meta.edits !== "false")
    throw new Error(`role ${name}: edits must be true or false`);
  return {
    name,
    description: meta.description ?? "",
    tools,
    edits: meta.edits === "true",
    prompt: (m[2] as string).trim(),
  };
}

/** Every bundled role, by name. */
export function loadRoles(dir: string = ROLES_DIR): Map<string, Role> {
  const out = new Map<string, Role>();
  for (const f of readdirSync(dir)
    .filter((f) => f.endsWith(".md"))
    .sort()) {
    const role = parseRole(readFileSync(join(dir, f), "utf8"));
    if (`${role.name}.md` !== f) throw new Error(`${f}: name must match the file (${role.name})`);
    out.set(role.name, role);
  }
  return out;
}
