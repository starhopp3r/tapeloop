// Checks TapeLoop's skills (packages/tapeloop-pack/skills/) before they ship. Run by
// `npm run check` through check-skills.ts, and by test/skills.test.ts.
//
// - Frontmatter: Pi's validation rules (Pi docs/skills.md and dist/core/skills.js at the pinned
//   version), only the Agent Skills spec's fields, the name equal to the directory, the licence,
//   and metadata of one of three kinds. A ported skill names its upstream repository, skill and the
//   pinned mattpocock/skills commit. A chip skill, which has no upstream, says
//   `origin: tapeloop` and `upstream-skill: (none)` and names no upstream repository or commit. An
//   adapted skill (ADR 0014) comes from another repository pinned in data/versions.json
//   (adaptedSkills): it names that repository, skill and commit, keeps that repository's licence,
//   and carries the licence's text beside it as LICENSE, byte for byte (its sha256 is pinned).
// - The skill map (docs/skill-map.md): every ported skill is a "ported" row with the same upstream
//   skill and invocation, outside the chip section; every chip skill is a "written" row
//   `(none)` -> `<name>` in the "Chip-specific skills" section; every such row has a skill.
// - Aliases: every user-invoked skill has a short command in skill-aliases.json, and every alias
//   names an installed skill.
// - Tools: every tt_ tool a skill mentions is registered by an extension, and every "`x` tool" is
//   a TapeLoop or Pi tool.
// - References: `skill:x` (load) names an installed model-invoked skill; `/skill:x` an installed
//   skill; a backticked `/command` a Pi command, TapeLoop command or alias; a skill named in the
//   map but not installed is never mentioned; relative links resolve.
// - Template code: no line of a template's code files is copied into a skill, and no code block
//   holds Verilog, cocotb, test Makefile or info.yaml code. Skills tell the agent to read the
//   project's own files instead (CLAUDE.md, "Skills never quote template code").
// - Voice (docs/skill-voice.md): no software term from the guide's Vocabulary table; every
//   user-invoked skill links the shared settings file (setup-tapeloop/SETTINGS.md), and only
//   setup-tapeloop names the settings file's path; a SKILL.md body is at most MAX_BODY_WORDS.
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, extname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { loadPins } from "@tapeloop/shared";
import { parse } from "yaml";
import {
  aliasConflict,
  PI_COMMANDS,
  readAliases,
  type SkillAlias,
  TAPELOOP_COMMANDS,
} from "../extensions/ui/aliases.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
export const PACK_DIR = join(HERE, "..");
export const REPO_DIR = join(PACK_DIR, "..", "..");

export interface SkillsCheckPaths {
  skillsDir: string;
  extensionsDir: string;
  skillMap: string;
  aliasesFile: string;
  templateFixtures: string;
  piDir: string;
  skillVoice: string;
}

export const DEFAULT_PATHS: SkillsCheckPaths = {
  skillsDir: join(PACK_DIR, "skills"),
  extensionsDir: join(PACK_DIR, "extensions"),
  skillMap: join(REPO_DIR, "docs", "skill-map.md"),
  aliasesFile: join(PACK_DIR, "extensions", "ui", "skill-aliases.json"),
  templateFixtures: join(REPO_DIR, "packages", "shared", "test", "fixtures", "templates"),
  piDir: join(REPO_DIR, "node_modules", "@earendil-works", "pi-coding-agent"),
  skillVoice: join(REPO_DIR, "docs", "skill-voice.md"),
};

/** The shared settings file every user-invoked skill links (docs/skill-voice.md). */
export const SETTINGS_SKILL = "setup-tapeloop";
export const SETTINGS_FILE = "SETTINGS.md";
/** The per-project settings file's path; only SETTINGS_SKILL names it. */
export const PROJECT_SETTINGS_PATH = "docs/agents/tapeloop.md";
/** The most words a SKILL.md body may have (docs/skill-voice.md, "Length and shape"). */
export const MAX_BODY_WORDS = 1500;

/** The Agent Skills specification's frontmatter fields (Pi docs/skills.md). */
const SPEC_FIELDS = [
  "name",
  "description",
  "license",
  "compatibility",
  "metadata",
  "allowed-tools",
  "disable-model-invocation",
];
const MAX_NAME = 64;
const MAX_DESCRIPTION = 1024;

export interface SkillInfo {
  name: string;
  dir: string;
  userInvoked: boolean;
  upstream?: string;
}

export interface MapRow {
  upstream: string;
  tapeloop: string;
  invokedBy: "user" | "model";
  status: string;
  /** The `## ` heading the row sits under (the chip section's heading starts with CHIP_SECTION). */
  section: string;
}

/** The skill map's section for skills with no upstream, and their status there. */
export const CHIP_SECTION = "Chip-specific skills";
/** The skill map's section for skills adapted from repositories other than mattpocock/skills. */
export const ADAPTED_SECTION = "Adapted from other repositories";
const STATUS_ADAPTED = "adapted";
export const NO_UPSTREAM = "(none)";
const STATUS_PORTED = "ported";
const STATUS_WRITTEN = "written";
/** Installed rows: a port of an upstream skill, or a chip skill written for TapeLoop. */
const INSTALLED_STATUSES = [STATUS_PORTED, STATUS_WRITTEN, STATUS_ADAPTED];

/** Pi's frontmatter split (dist/utils/frontmatter.js): `---` first, then up to `\n---`. */
export function splitFrontmatter(text: string): { yaml: string | null; body: string } {
  const t = text.replace(/^﻿/, "").replace(/\r\n?/g, "\n");
  if (!t.startsWith("---")) return { yaml: null, body: t };
  const end = t.indexOf("\n---", 3);
  if (end === -1) return { yaml: null, body: t };
  return { yaml: t.slice(4, end), body: t.slice(end + 4) };
}

/** Pi's name rules (dist/core/skills.js validateName). */
export function nameProblems(name: string): string[] {
  const out: string[] = [];
  if (name.length > MAX_NAME) out.push(`name exceeds ${MAX_NAME} characters`);
  if (!/^[a-z0-9-]+$/.test(name)) out.push("name may hold only a-z, 0-9 and hyphens");
  if (name.startsWith("-") || name.endsWith("-")) out.push("name starts or ends with a hyphen");
  if (name.includes("--")) out.push("name has consecutive hyphens");
  return out;
}

/** Rows of the skill map's tables: `` `upstream` -> `tapeloop` `` | what | invoked by | status. */
export function parseSkillMap(text: string): MapRow[] {
  const rows: MapRow[] = [];
  let section = "";
  for (const line of text.split("\n")) {
    const h = /^## (.+?)\s*$/.exec(line);
    if (h) section = h[1] as string;
    const m =
      /^\|\s*`([a-z0-9-]+|\(none\))`\s*->\s*`([a-z0-9-]+)`\s*\|[^|]*\|\s*(user|model)\s*\|\s*([a-z ]+?)\s*\|\s*$/.exec(
        line,
      );
    if (m) {
      rows.push({
        upstream: m[1] as string,
        tapeloop: m[2] as string,
        invokedBy: m[3] as "user" | "model",
        status: m[4] as string,
        section,
      });
    }
  }
  return rows;
}

/** Tool names the pack's extensions register: tt_ tools, the question tool, and any tool registered with a literal name (subagent). */
export function registeredTools(extensionsDir: string): Set<string> {
  const tools = new Set<string>();
  for (const file of walk(extensionsDir).filter((f) => f.endsWith(".ts"))) {
    const text = readFileSync(file, "utf8");
    if (!text.includes("registerTool(")) continue;
    for (const m of text.matchAll(/\bname:\s*"([a-z_]+)"/g)) {
      if ((m[1] as string).startsWith("tt_")) tools.add(m[1] as string);
    }
    for (const m of text.matchAll(/registerTool\(\{\s*name:\s*"([a-z_]+)"/g)) {
      tools.add(m[1] as string);
    }
    const q = /export const QUESTION_TOOL = "([a-z_]+)"/.exec(text);
    if (q && text.includes("name: QUESTION_TOOL")) tools.add(q[1] as string);
  }
  return tools;
}

/** Pi's built-in tool names, read from the pinned package (dist/core/tools). */
export function piTools(piDir: string): Set<string> {
  const dir = join(piDir, "dist", "core", "tools");
  const tools = new Set<string>();
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".js"))) {
    const m = /\bname:\s*"([a-z]+)"/.exec(readFileSync(join(dir, f), "utf8"));
    if (m) tools.add(m[1] as string);
  }
  return tools;
}

/**
 * The pinned Pi version's built-in slash commands: the table in its docs/slash-commands.md and the
 * names in dist/core/slash-commands.js. An alias must never take one of these.
 */
export function piCommands(piDir: string): Set<string> {
  const names = new Set<string>();
  const docs = readFileSync(join(piDir, "docs", "slash-commands.md"), "utf8");
  for (const m of docs.matchAll(/^\| `\/([a-z-]+)/gm)) names.add(m[1] as string);
  const js = readFileSync(join(piDir, "dist", "core", "slash-commands.js"), "utf8");
  for (const m of js.matchAll(/name: "([a-z-]+)"/g)) names.add(m[1] as string);
  return names;
}

/**
 * The software terms docs/skill-voice.md replaces: the backticked terms in the first column of the
 * table under its "## Vocabulary" heading.
 */
export function parseVocabulary(text: string): string[] {
  const terms: string[] = [];
  let inSection = false;
  for (const line of text.split("\n")) {
    if (/^## /.test(line)) inSection = /^## Vocabulary\b/.test(line);
    if (!inSection) continue;
    const cell = /^\|([^|]*)\|/.exec(line);
    if (!cell) continue;
    for (const m of (cell[1] as string).matchAll(/`([^`]+)`/g)) terms.push(m[1] as string);
  }
  return terms;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else out.push(p);
  }
  return out;
}

const CODE_FILE = (f: string) => {
  const b = basename(f);
  if (b === "LICENSE" || b === "README.md" || extname(f) === ".md") return false;
  return (
    [".v", ".sv", ".py", ".yaml", ".yml", ".json", ".tcl", ".sh", ".txt", ".gtkw"].includes(
      extname(f),
    ) || ["Makefile", "Dockerfile"].includes(b)
  );
};

/** Non-trivial lines of the templates' code files, trimmed. */
export function templateCodeLines(fixturesDir: string): Set<string> {
  const lines = new Set<string>();
  if (!existsSync(fixturesDir)) return lines;
  for (const file of walk(fixturesDir).filter(CODE_FILE)) {
    for (const raw of readFileSync(file, "utf8").split("\n")) {
      const l = raw.trim();
      if (l.length >= 24 && /[;=(){}:]/.test(l)) lines.add(l);
    }
  }
  return lines;
}

/** Patterns that mark HDL, cocotb, test Makefile or info.yaml code inside a fenced block. */
const CODE_PATTERNS: [RegExp, string][] = [
  [/^\s*module\s+\w+/m, "a Verilog module"],
  [/\bendmodule\b/, "a Verilog module"],
  [/^\s*(assign\s+\w|always\s*@|always_ff|always_comb)/m, "Verilog logic"],
  [/^\s*(import cocotb|from cocotb)|@cocotb\.test/m, "cocotb test code"],
  [
    /^\s*(PROJECT_SOURCES|VERILOG_SOURCES|COCOTB_TEST_MODULES|TOPLEVEL)\s*[+:?]?=/m,
    "test Makefile code",
  ],
  [/^\s*(yaml_version|top_module|source_files)\s*:/m, "info.yaml content"],
];

function fencedBlocks(text: string): { start: number; body: string }[] {
  const blocks: { start: number; body: string }[] = [];
  const lines = text.split("\n");
  let open: number | null = null;
  let fence = "";
  lines.forEach((line, i) => {
    const m = /^\s*(```+|~~~+)/.exec(line);
    if (!m) return;
    if (open === null) {
      open = i;
      fence = (m[1] as string).slice(0, 3);
    } else if ((m[1] as string).startsWith(fence)) {
      blocks.push({ start: open + 1, body: lines.slice(open + 1, i).join("\n") });
      open = null;
    }
  });
  return blocks;
}

export interface SkillsCheckResult {
  skills: SkillInfo[];
  problems: string[];
}

/** Runs every check. Problems name the file and, where it helps, the line. */
export function checkSkills(paths: SkillsCheckPaths = DEFAULT_PATHS): SkillsCheckResult {
  const problems: string[] = [];
  const rel = (p: string) => relative(REPO_DIR, p);
  const pins = loadPins().mattpocockSkills;
  if (!pins) problems.push("data/versions.json has no mattpocockSkills pin");
  const adaptedPins = Object.values(loadPins().adaptedSkills);

  const map = parseSkillMap(readFileSync(paths.skillMap, "utf8"));
  if (map.length === 0) problems.push(`${rel(paths.skillMap)}: no rows found`);
  const known = new Set(
    map.flatMap((r) => [r.upstream, r.tapeloop]).filter((n) => n !== NO_UPSTREAM),
  );

  // Frontmatter and the map.
  const skills: SkillInfo[] = [];
  const dirs = existsSync(paths.skillsDir)
    ? readdirSync(paths.skillsDir).filter((d) => statSync(join(paths.skillsDir, d)).isDirectory())
    : [];
  for (const d of dirs) {
    const dir = join(paths.skillsDir, d);
    const file = join(dir, "SKILL.md");
    const where = rel(file);
    if (!existsSync(file)) {
      problems.push(`${rel(dir)}: no SKILL.md`);
      continue;
    }
    const { yaml } = splitFrontmatter(readFileSync(file, "utf8"));
    if (yaml === null) {
      problems.push(`${where}: no frontmatter`);
      continue;
    }
    let fm: Record<string, unknown>;
    try {
      fm = (parse(yaml) ?? {}) as Record<string, unknown>;
    } catch (err) {
      problems.push(`${where}: frontmatter does not parse: ${(err as Error).message}`);
      continue;
    }
    for (const key of Object.keys(fm)) {
      if (!SPEC_FIELDS.includes(key)) problems.push(`${where}: unknown frontmatter field "${key}"`);
    }
    const name = typeof fm.name === "string" ? fm.name : "";
    if (name === "") problems.push(`${where}: name is required`);
    for (const p of nameProblems(name)) problems.push(`${where}: ${p}`);
    if (name !== d) problems.push(`${where}: name "${name}" differs from its directory "${d}"`);
    const desc = fm.description;
    if (typeof desc !== "string" || desc.trim() === "")
      problems.push(`${where}: description is required`);
    else if (desc.length > MAX_DESCRIPTION)
      problems.push(`${where}: description exceeds ${MAX_DESCRIPTION} characters`);
    const dmi = fm["disable-model-invocation"];
    if (dmi !== undefined && dmi !== true) {
      problems.push(`${where}: disable-model-invocation must be true or absent`);
    }
    const meta = fm.metadata as Record<string, unknown> | undefined;
    const adaptedPin =
      meta && typeof meta === "object" && !Array.isArray(meta)
        ? adaptedPins.find((a) => a.repository === meta["upstream-repository"])
        : undefined;
    const adapted = adaptedPin !== undefined;
    if (adapted) {
      if (fm.license !== adaptedPin.license)
        problems.push(
          `${where}: license must be ${adaptedPin.license}, as its upstream ${adaptedPin.repository}`,
        );
      if (!adaptedPin.skills.includes(d))
        problems.push(
          `${where}: data/versions.json's adaptedSkills entry for ${adaptedPin.repository} does not list ${d}`,
        );
      if (meta?.["upstream-commit"] !== adaptedPin.commit)
        problems.push(`${where}: metadata.upstream-commit must be the pinned ${adaptedPin.commit}`);
      if (typeof meta?.changes !== "string" || !/modified/i.test(meta.changes as string))
        problems.push(
          `${where}: metadata.changes must say the file was modified and how (Apache-2.0, section 4(b))`,
        );
      const lic = join(dir, "LICENSE");
      if (!existsSync(lic))
        problems.push(
          `${rel(dir)}: no LICENSE: an adapted skill carries its upstream licence's text`,
        );
      else if (
        createHash("sha256")
          .update(readFileSync(lic, "utf8").replace(/\r\n/g, "\n"))
          .digest("hex") !== adaptedPin.licenseSha256
      )
        problems.push(
          `${rel(lic)}: differs from ${adaptedPin.repository}'s LICENSE at the pinned commit`,
        );
    } else if (fm.license !== "MIT") problems.push(`${where}: license must be MIT, as upstream`);
    let chip = false;
    if (!meta || typeof meta !== "object" || Array.isArray(meta)) {
      problems.push(`${where}: metadata must name the upstream skill, or (none) for a chip skill`);
    } else {
      for (const [k, v] of Object.entries(meta)) {
        if (typeof v !== "string") problems.push(`${where}: metadata.${k} must be a string`);
      }
      chip = meta["upstream-skill"] === NO_UPSTREAM;
      if (chip) {
        if (meta.origin !== "tapeloop")
          problems.push(
            `${where}: a chip skill (upstream-skill: ${NO_UPSTREAM}) needs origin: tapeloop`,
          );
        for (const k of ["upstream-repository", "upstream-commit"]) {
          if (k in meta)
            problems.push(`${where}: a chip skill has no upstream, so no metadata.${k}`);
        }
      } else if (adapted) {
        if ("origin" in meta) problems.push(`${where}: metadata.origin is only for chip skills`);
      } else {
        if ("origin" in meta)
          problems.push(
            `${where}: metadata.origin is only for chip skills (upstream-skill: ${NO_UPSTREAM})`,
          );
        if (pins && meta["upstream-repository"] !== pins.repository) {
          problems.push(`${where}: metadata.upstream-repository must be ${pins.repository}`);
        }
        if (pins && meta["upstream-commit"] !== pins.commit) {
          problems.push(`${where}: metadata.upstream-commit must be the pinned ${pins.commit}`);
        }
      }
    }
    const upstream =
      typeof meta?.["upstream-skill"] === "string" ? (meta["upstream-skill"] as string) : undefined;
    const info: SkillInfo = {
      name: d,
      dir,
      userInvoked: dmi === true,
      ...(upstream ? { upstream } : {}),
    };
    skills.push(info);
    const row = map.find((r) => r.tapeloop === d);
    if (!row) {
      problems.push(`${where}: not in ${rel(paths.skillMap)}`);
    } else {
      const want = chip ? STATUS_WRITTEN : adapted ? STATUS_ADAPTED : STATUS_PORTED;
      if (row.status !== want)
        problems.push(`${where}: the skill map says "${row.status}", not "${want}"`);
      if (row.upstream !== (upstream ?? NO_UPSTREAM)) {
        problems.push(
          `${where}: metadata.upstream-skill is "${upstream}", the skill map says "${row.upstream}"`,
        );
      }
      if (adapted !== row.section.startsWith(ADAPTED_SECTION)) {
        problems.push(
          adapted
            ? `${where}: an adapted skill's row belongs in the "${ADAPTED_SECTION}" section`
            : `${where}: only adapted skills' rows belong in the "${ADAPTED_SECTION}" section`,
        );
      }
      if (chip !== row.section.startsWith(CHIP_SECTION)) {
        problems.push(
          chip
            ? `${where}: a chip skill's row belongs in the "${CHIP_SECTION}" section`
            : `${where}: a ported skill's row does not belong in the "${CHIP_SECTION}" section`,
        );
      }
      if ((row.invokedBy === "user") !== info.userInvoked) {
        problems.push(
          `${where}: the skill map says ${row.invokedBy}-invoked, the frontmatter disagrees`,
        );
      }
    }
  }
  for (const row of map.filter((r) => INSTALLED_STATUSES.includes(r.status))) {
    if (!dirs.includes(row.tapeloop))
      problems.push(`${rel(paths.skillMap)}: ${row.tapeloop} is "${row.status}" but not installed`);
  }
  const installed = new Map(skills.map((s) => [s.name, s]));

  // Voice: the shared settings file.
  const settingsDir = join(paths.skillsDir, SETTINGS_SKILL);
  const settingsFile = join(settingsDir, SETTINGS_FILE);
  if (installed.has(SETTINGS_SKILL)) {
    if (!existsSync(settingsFile)) problems.push(`${rel(settingsFile)}: missing`);
    for (const s of skills.filter((x) => x.userInvoked && x.name !== SETTINGS_SKILL)) {
      const text = readFileSync(join(s.dir, "SKILL.md"), "utf8");
      if (!text.includes(`](../${SETTINGS_SKILL}/${SETTINGS_FILE})`)) {
        problems.push(
          `${rel(join(s.dir, "SKILL.md"))}: link the shared settings, [${SETTINGS_FILE}](../${SETTINGS_SKILL}/${SETTINGS_FILE}), instead of repeating them`,
        );
      }
    }
  }
  const vocabulary = existsSync(paths.skillVoice)
    ? parseVocabulary(readFileSync(paths.skillVoice, "utf8"))
    : [];
  if (existsSync(paths.skillVoice) && vocabulary.length === 0)
    problems.push(`${rel(paths.skillVoice)}: no Vocabulary table found`);
  const vocabRes = vocabulary.map((t) => [t, new RegExp(`\\b${escapeRe(t)}`, "i")] as const);

  // Aliases.
  const { aliases, problems: aliasProblems } = readAliases(paths.aliasesFile);
  problems.push(...aliasProblems);
  const aliasOf = (s: string) => aliases.find((a: SkillAlias) => a.skill === s);
  for (const s of skills.filter((x) => x.userInvoked)) {
    if (!aliasOf(s.name))
      problems.push(
        `${rel(paths.aliasesFile)}: no short command for the user-invoked skill ${s.name}`,
      );
  }
  const builtIn = piCommands(paths.piDir);
  const taken = new Set<string>();
  for (const a of aliases) {
    if (builtIn.has(a.command)) {
      problems.push(
        `${rel(paths.aliasesFile)}: /${a.command} is a command built into the pinned Pi version`,
      );
    } else {
      const conflict = aliasConflict(a, taken);
      if (conflict) problems.push(`${rel(paths.aliasesFile)}: ${conflict}`);
      else taken.add(a.command);
    }
    if (!installed.has(a.skill))
      problems.push(
        `${rel(paths.aliasesFile)}: /${a.command} names ${a.skill}, which is not installed`,
      );
  }
  const commands = new Set([
    ...PI_COMMANDS,
    ...TAPELOOP_COMMANDS,
    ...aliases.map((a) => a.command),
  ]);

  // Body checks.
  const tools = registeredTools(paths.extensionsDir);
  const allTools = new Set([...tools, ...piTools(paths.piDir)]);
  const codeLines = templateCodeLines(paths.templateFixtures);
  for (const s of skills) {
    for (const file of walk(s.dir).filter((f) => f.endsWith(".md"))) {
      const text = readFileSync(file, "utf8");
      const where = rel(file);
      const lines = text.split(/\r?\n/);
      const at = (i: number) => `${where}:${i + 1}`;
      const fmEnd = file.endsWith("SKILL.md") ? lines.indexOf("---", 1) : -1;
      if (file.endsWith("SKILL.md")) {
        const words = lines
          .slice(fmEnd + 1)
          .join(" ")
          .split(/\s+/)
          .filter((w) => w !== "").length;
        if (words > MAX_BODY_WORDS)
          problems.push(
            `${where}: the body has ${words} words, more than ${MAX_BODY_WORDS}; move templates or examples into a reference file`,
          );
      }
      lines.forEach((line, i) => {
        // Voice: vocabulary (body and description only, not the upstream metadata) and the
        // settings file's path.
        if (i > fmEnd || line.startsWith("description:")) {
          for (const [term, re] of vocabRes) {
            if (re.test(line))
              problems.push(
                `${at(i)}: "${term}" is a software term; see the Vocabulary in ${rel(paths.skillVoice)}`,
              );
          }
        }
        if (line.includes(PROJECT_SETTINGS_PATH) && dirname(file) !== settingsDir)
          problems.push(
            `${at(i)}: only ${SETTINGS_SKILL} names ${PROJECT_SETTINGS_PATH}; link ../${SETTINGS_SKILL}/${SETTINGS_FILE} instead`,
          );
        // Tools.
        for (const m of line.matchAll(/\btt_[a-z_]+\b(?![./*])/g)) {
          const t = m[0];
          if (t.startsWith("tt_um_") || t === "tt_submission") continue;
          if (!tools.has(t)) problems.push(`${at(i)}: ${t} is not a TapeLoop tool`);
        }
        for (const m of line.matchAll(/`([a-z_]+)` tool\b/g)) {
          if (!allTools.has(m[1] as string)) problems.push(`${at(i)}: \`${m[1]}\` is not a tool`);
        }
        // Skill references.
        for (const m of line.matchAll(/(\/?)skill:([a-z0-9-]+)/g)) {
          const target = installed.get(m[2] as string);
          if (!target) {
            problems.push(`${at(i)}: skill:${m[2]} is not installed`);
          } else if (m[1] === "" && target.userInvoked && i > fmEnd) {
            problems.push(
              `${at(i)}: skill:${m[2]} is user-invoked; only the user can run it (write \`/${aliasOf(m[2] as string)?.command ?? `skill:${m[2]}`}\` as a hint)`,
            );
          }
        }
        for (const m of line.matchAll(/`\/([a-z][a-z0-9-]*)(?=[ `])/g)) {
          const cmd = m[1] as string;
          if (cmd === "skill") continue;
          if (!commands.has(cmd))
            problems.push(`${at(i)}: /${cmd} is not a Pi or TapeLoop command or a skill alias`);
        }
        for (const m of line.matchAll(/`([a-z][a-z0-9-]*)`|\b([a-z][a-z0-9-]*) skill\b/g)) {
          const n = (m[1] ?? m[2]) as string;
          if (known.has(n) && !installed.has(n)) {
            problems.push(
              `${at(i)}: ${n} is not a TapeLoop skill yet (see ${rel(paths.skillMap)})`,
            );
          }
        }
        // Relative links (not inside a code span, where a link is only an example).
        for (const m of line.replace(/`[^`]*`/g, "").matchAll(/\]\(([^)\s]+)\)/g)) {
          const target = m[1] as string;
          if (/^(https?:|mailto:|#)/.test(target)) continue;
          if (!existsSync(join(dirname(file), target.split("#")[0] as string))) {
            problems.push(`${at(i)}: link ${target} does not resolve`);
          }
        }
        // Copied template code.
        const l = line.trim();
        if (codeLines.has(l))
          problems.push(
            `${at(i)}: copies a line of a template's code; tell the agent to read the project's file instead`,
          );
      });
      for (const block of fencedBlocks(text)) {
        for (const [re, what] of CODE_PATTERNS) {
          if (re.test(block.body)) {
            problems.push(
              `${where}:${block.start}: a code block holds ${what}; tell the agent to read the project's file instead`,
            );
            break;
          }
        }
      }
    }
  }
  return { skills, problems };
}
