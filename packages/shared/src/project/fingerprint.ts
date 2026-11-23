/**
 * Fingerprints of a stage's inputs (`stages[].inputs` in data/templates.json): a hash per matching
 * file and the value of each `info.yaml#<section>.<key>` field. Comparing a stored fingerprint with
 * the current one says what changed, file by file.
 */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseDocument } from "yaml";
import { globSet } from "./glob.js";

/**
 * Directories never walked: version control, TapeLoop's own state, and tool output the templates'
 * .gitignore lists (`runs`, `tt_submission`) or the devcontainer creates (`tt`, the copy of
 * tt-support-tools made by .devcontainer/copy_tt_support_tools.sh).
 */
const SKIP_DIRS = new Set([".git", ".tapeloop", "node_modules", "runs", "tt_submission", "tt"]);
const FIELD = "info.yaml#";

export interface InputFingerprint {
  /** Project-relative path to a short content hash. */
  files: Record<string, string>;
  /** "project.tiles" to its value (null when absent). */
  fields: Record<string, unknown>;
}

function hash(data: string | Buffer): string {
  return createHash("sha256").update(data).digest("hex").slice(0, 16);
}

/** Every file in the project, project-relative, sorted, outside SKIP_DIRS. */
export function projectFiles(root: string): string[] {
  const out: string[] = [];
  const walk = (dir: string, prefix: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) walk(join(dir, entry.name), `${prefix}${entry.name}/`);
      } else if (entry.isFile()) {
        out.push(`${prefix}${entry.name}`);
      }
    }
  };
  walk(root, "");
  return out.sort();
}

/**
 * Computes fingerprints for one project. Files are listed once and hashed at most once, so
 * evaluating every stage costs one walk.
 */
export class Fingerprinter {
  private files?: string[];
  private hashes = new Map<string, string>();
  private info?: Record<string, unknown> | null;

  readonly root: string;

  constructor(root: string) {
    this.root = root;
  }

  allFiles(): string[] {
    this.files ??= projectFiles(this.root);
    return this.files;
  }

  /** Files matching the stage's glob inputs. */
  matching(inputs: readonly string[]): string[] {
    const globs = inputs.filter((i) => !i.startsWith(FIELD));
    if (globs.length === 0) return [];
    const set = globSet(globs);
    return this.allFiles().filter((f) => set.matches(f));
  }

  fileHash(path: string): string {
    let h = this.hashes.get(path);
    if (h === undefined) {
      h = hash(readFileSync(join(this.root, path)));
      this.hashes.set(path, h);
    }
    return h;
  }

  private infoData(): Record<string, unknown> | null {
    if (this.info === undefined) {
      const path = join(this.root, "info.yaml");
      try {
        const data = existsSync(path)
          ? parseDocument(readFileSync(path, "utf8"), { version: "1.1" }).toJS()
          : null;
        this.info =
          typeof data === "object" && data !== null ? (data as Record<string, unknown>) : null;
      } catch {
        this.info = null;
      }
    }
    return this.info;
  }

  field(path: string): unknown {
    const [section, key] = path.split(".", 2) as [string, string];
    const sec = this.infoData()?.[section];
    if (typeof sec !== "object" || sec === null) return null;
    return (sec as Record<string, unknown>)[key] ?? null;
  }

  fingerprint(inputs: readonly string[]): InputFingerprint {
    const files: Record<string, string> = {};
    for (const f of this.matching(inputs)) files[f] = this.fileHash(f);
    const fields: Record<string, unknown> = {};
    for (const i of inputs) {
      if (i.startsWith(FIELD)) fields[i.slice(FIELD.length)] = this.field(i.slice(FIELD.length));
    }
    return { files, fields };
  }
}

/** One hash for a whole fingerprint, for identities and baselines. */
export function digest(fp: InputFingerprint): string {
  return hash(JSON.stringify([Object.entries(fp.files), Object.entries(fp.fields)]));
}

/** What changed between two fingerprints, as short phrases: "src/project.v changed". */
export function fingerprintChanges(before: InputFingerprint, after: InputFingerprint): string[] {
  const changes: string[] = [];
  for (const [path, h] of Object.entries(after.files)) {
    if (!(path in before.files)) changes.push(`${path} added`);
    else if (before.files[path] !== h) changes.push(`${path} changed`);
  }
  for (const path of Object.keys(before.files)) {
    if (!(path in after.files)) changes.push(`${path} removed`);
  }
  const keys = new Set([...Object.keys(before.fields), ...Object.keys(after.fields)]);
  for (const key of keys) {
    if (JSON.stringify(before.fields[key] ?? null) !== JSON.stringify(after.fields[key] ?? null)) {
      changes.push(`info.yaml ${key} changed`);
    }
  }
  return changes;
}
