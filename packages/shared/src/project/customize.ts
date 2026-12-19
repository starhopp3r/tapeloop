import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import type { TemplateEntry } from "../templates.js";
import { isNoPinsProblem, validateInfoYaml } from "./info.js";
import { readField, readProjectField, setFields, setProjectFields } from "./info-yaml.js";
import { textFieldProblems, topModuleProblems } from "./naming.js";
import { type PinLabels, pinoutProblems } from "./pinout.js";

/** What the user chose for a new project. */
export interface ProjectFields {
  title: string;
  author: string;
  /** One line on what the project does. tt-support-tools rejects an empty description. */
  description: string;
  tiles: string;
  topModule: string;
  /**
   * Labels for info.yaml's pinout (see pinout.ts): at least one, or none when the user plans the
   * pins later, which writes no label at all (ADR 0002, Amendments, 2026-11-27).
   */
  pins: PinLabels;
}

/** A user-facing failure: the message is shown as is, with no stack trace. */
export class ProjectError extends Error {
  override name = "ProjectError";
}

/** Directories whose files are renamed. info.yaml is edited separately. */
export const RENAME_DIRS = ["src", "test"] as const;

/**
 * Documentation keeps the template's own wording. test/README.md, for example, tells the reader to
 * replace the template's module name, and rewriting that sentence would make it wrong.
 */
const SKIP_EXTENSIONS = [".md"];

/** Every problem with the fields for this template. An empty list means they are valid. */
export function fieldProblems(
  template: Pick<TemplateEntry, "tiles" | "placeholderTopModule" | "pinout">,
  fields: ProjectFields,
): string[] {
  const problems = [
    ...textFieldProblems("Title", fields.title),
    ...textFieldProblems("Author", fields.author),
    ...textFieldProblems("Description", fields.description),
    ...topModuleProblems(fields.topModule, template.placeholderTopModule),
    // No pins: planned later. Named ones follow the usual rules.
    ...(Object.keys(fields.pins).length === 0 ? [] : pinoutProblems(fields.pins, template.pinout)),
  ];
  if (!template.tiles.allowed.includes(fields.tiles)) {
    problems.push(`Tile size must be one of ${template.tiles.allowed.join(", ")}.`);
  }
  return problems;
}

function identifierPattern(name: string): RegExp {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // Verilog identifiers may contain $; Python and Make identifiers are a subset.
  return new RegExp(`(?<![A-Za-z0-9_$])${escaped}(?![A-Za-z0-9_$])`, "g");
}

function textFiles(root: string): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir).sort()) {
      const path = join(dir, name);
      const st = statSync(path);
      if (st.isDirectory()) walk(path);
      else if (st.isFile() && !SKIP_EXTENSIONS.some((ext) => name.endsWith(ext))) out.push(path);
    }
  };
  try {
    walk(root);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
  }
  return out;
}

function readText(path: string): string | undefined {
  const buf = readFileSync(path);
  return buf.includes(0) ? undefined : buf.toString("utf8");
}

/** Files under src/ that declare `module <name>`, matched the way tt-support-tools matches. */
export function filesDeclaringModule(projectDir: string, name: string): string[] {
  const re = /(?:^|\s)module\s+(\w+)/g;
  return textFiles(join(projectDir, "src")).filter((path) => {
    const text = readText(path);
    return text !== undefined && [...text.matchAll(re)].some((m) => m[1] === name);
  });
}

export interface CustomizeResult {
  previousTopModule: string;
  /** Paths relative to the project directory, sorted. */
  changedFiles: string[];
}

/**
 * Fills in info.yaml and renames the template's top module to fields.topModule across src/, test/
 * and info.yaml, then checks the result. It edits files in place, so callers run it on a scratch
 * copy (createProject does).
 */
export function customizeProject(
  projectDir: string,
  template: Pick<TemplateEntry, "id" | "tiles" | "placeholderTopModule" | "pinout">,
  fields: ProjectFields,
): CustomizeResult {
  const infoPath = join(projectDir, "info.yaml");
  const info = readFileSync(infoPath, "utf8");
  const previous = readProjectField(info, "top_module");

  const problems = fieldProblems({ ...template, placeholderTopModule: previous }, fields);
  if (problems.length > 0) throw new ProjectError(problems.join(" "));

  const changed = new Set<string>();
  const updated = setFields(setProjectFields(info, projectValues(fields)), "pinout", fields.pins);
  if (updated !== info) {
    writeFileSync(infoPath, updated);
    changed.add("info.yaml");
  }

  const pattern = identifierPattern(previous);
  for (const dir of RENAME_DIRS) {
    for (const path of textFiles(join(projectDir, dir))) {
      const text = readText(path);
      if (text === undefined) continue;
      const renamed = text.replace(pattern, fields.topModule);
      if (renamed !== text) {
        writeFileSync(path, renamed);
        changed.add(relative(projectDir, path).replace(/\\/g, "/"));
      }
    }
  }

  verifyCustomized(projectDir, { ...template, placeholderTopModule: previous }, fields);
  return { previousTopModule: previous, changedFiles: [...changed].sort() };
}

function projectValues(fields: ProjectFields): Record<string, string> {
  return {
    title: fields.title,
    author: fields.author,
    description: fields.description,
    tiles: fields.tiles,
    top_module: fields.topModule,
  };
}

/**
 * Throws if info.yaml or the sources do not reflect fields, info.yaml has any error the info.yaml
 * validator reports (info.ts: tt-support-tools' rules plus the template's), or the old name is
 * still used.
 */
export function verifyCustomized(
  projectDir: string,
  template: Pick<TemplateEntry, "id" | "tiles" | "placeholderTopModule" | "pinout">,
  fields: ProjectFields,
): void {
  const previous = template.placeholderTopModule;
  const info = readFileSync(join(projectDir, "info.yaml"), "utf8");
  const expected: [string, Record<string, string>][] = [
    ["project", projectValues(fields)],
    ["pinout", fields.pins],
  ];
  for (const [section, values] of expected) {
    for (const [key, value] of Object.entries(values)) {
      const actual = readField(info, section, key);
      if (actual !== value) {
        throw new ProjectError(
          `info.yaml ${section}.${key} is ${JSON.stringify(actual)}, expected ${JSON.stringify(value)}.`,
        );
      }
    }
  }
  // With the pins planned later, the one error allowed is Tiny Tapeout's "no pin named": the
  // pinout stays as the template ships it, and the info stage says so until a pin is named.
  const later = Object.keys(fields.pins).length === 0;
  const errors = validateInfoYaml(info, template)
    .problems.filter((p) => p.severity === "error" && !(later && isNoPinsProblem(p)))
    .map((p) => p.message);
  if (errors.length > 0) throw new ProjectError(`info.yaml: ${errors.join("; ")}.`);

  const declaring = filesDeclaringModule(projectDir, fields.topModule);
  if (declaring.length !== 1) {
    throw new ProjectError(
      `Expected exactly one file in src/ to declare module ${fields.topModule}, found ${declaring.length}.`,
    );
  }

  const pattern = identifierPattern(previous);
  for (const dir of RENAME_DIRS) {
    for (const path of textFiles(join(projectDir, dir))) {
      const text = readText(path);
      if (text !== undefined && pattern.test(text)) {
        throw new ProjectError(`${relative(projectDir, path)} still uses ${previous}.`);
      }
      pattern.lastIndex = 0;
    }
  }
}
