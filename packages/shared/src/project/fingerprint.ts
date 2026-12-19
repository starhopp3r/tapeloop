/**
 * Fingerprints of a stage's inputs (`stages[].inputs` in data/templates.json): a hash per matching
 * file, the value of each `info.yaml#<section>.<key>` field, and a hash of each Markdown section
 * named as `<file>.md#<Heading>` (the simulation stages' limits in `docs/spec.md#Verification`, so
 * editing the rest of the spec leaves them current). Comparing a stored fingerprint with the current
 * one says what changed, file by file.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseDocument } from "yaml";
import { globSet } from "./glob.js";
import { markdownSections } from "./markdown.js";

/**
 * Directories never walked: version control, TapeLoop's own state, and tool output the templates'
 * .gitignore lists (`runs`, `tt_submission`) or the devcontainer creates (`tt`, the copy of
 * tt-support-tools made by .devcontainer/copy_tt_support_tools.sh).
 */
const SKIP_DIRS = new Set([".git", ".tapeloop", "node_modules", "runs", "tt_submission", "tt"]);
const FIELD = "info.yaml#";
/** `<path>.md#<Heading>`: one Markdown section of a file. */
const SECTION = /^((?:[A-Za-z0-9_.-]+\/)*[A-Za-z0-9_.-]+\.md)#(.+)$/;

/** Splits a section input into its file and heading, or undefined for any other input. */
export function sectionInput(input: string): { path: string; heading: string } | undefined {
  const m = SECTION.exec(input);
  return m ? { path: m[1] as string, heading: m[2] as string } : undefined;
}

export interface InputFingerprint {
  /** Project-relative path to a short content hash. */
  files: Record<string, string>;
  /**
   * "project.tiles" to its value (null when absent); "docs/spec.md#Verification" to a hash of that
   * section's text (null when the file or the section is absent).
   */
  fields: Record<string, unknown>;
}

function normalizeLineEndings(data: string | Buffer): string | Buffer {
  if (typeof data === "string") return data.includes("\r\n") ? data.replace(/\r\n/g, "\n") : data;
  // Binary files (containing NUL in the opening chunk) keep exact raw bytes; text files normalize
  // CRLF to LF so Windows working trees match Git's LF commit blobs.
  const probeLen = Math.min(data.length, 8192);
  for (let i = 0; i < probeLen; i++) {
    if (data[i] === 0) return data;
  }
  if (!data.includes(0x0d)) return data;
  return Buffer.from(data.toString("latin1").replace(/\r\n/g, "\n"), "latin1");
}

function hash(data: string | Buffer): string {
  return createHash("sha256").update(normalizeLineEndings(data)).digest("hex").slice(0, 16);
}

/** True when a project-relative file path lies in a directory the walk skips. */
export function inSkippedDir(path: string): boolean {
  return path
    .split("/")
    .slice(0, -1)
    .some((seg) => SKIP_DIRS.has(seg));
}

/**
 * Where a Fingerprinter reads files: the working tree by default, or a commit (commitSource), so
 * a CI result can carry the inputs of the commit it ran on.
 */
export interface FileSource {
  /** Every file, project-relative, sorted, outside SKIP_DIRS. */
  list(): string[];
  /** A file's bytes, or undefined when it is not there. */
  read(path: string): Buffer | undefined;
}

/**
 * The files of a commit, under the project root (which may be a subdirectory of the repository).
 * Throws when git cannot read the commit, for example when it was never fetched.
 */
export function commitSource(root: string, sha: string): FileSource {
  const git = (args: string[]) =>
    execFileSync("git", args, { cwd: root, maxBuffer: 256 * 1024 * 1024 });
  git(["cat-file", "-e", `${sha}^{commit}`]);
  let files: string[] | undefined;
  return {
    list() {
      files ??= git(["ls-tree", "-r", "-z", "--name-only", sha])
        .toString("utf8")
        .split("\0")
        .filter((f) => f !== "" && !inSkippedDir(f))
        .sort();
      return files;
    },
    read(path) {
      if (!this.list().includes(path)) return undefined;
      return git(["cat-file", "blob", `${sha}:./${path}`]);
    },
  };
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
  private readonly source: FileSource | undefined;

  /** Reads the working tree under `root`, or `source` (a commit) when given. */
  constructor(root: string, source?: FileSource) {
    this.root = root;
    this.source = source;
  }

  allFiles(): string[] {
    this.files ??= this.source ? this.source.list() : projectFiles(this.root);
    return this.files;
  }

  private read(path: string): Buffer | undefined {
    if (this.source) return this.source.read(path);
    const abs = join(this.root, path);
    return existsSync(abs) ? readFileSync(abs) : undefined;
  }

  /** Files matching the stage's glob inputs. */
  matching(inputs: readonly string[]): string[] {
    const globs = inputs.filter((i) => !i.startsWith(FIELD) && !sectionInput(i));
    if (globs.length === 0) return [];
    const set = globSet(globs);
    return this.allFiles().filter((f) => set.matches(f));
  }

  fileHash(path: string): string {
    let h = this.hashes.get(path);
    if (h === undefined) {
      h = hash(this.read(path) ?? "");
      this.hashes.set(path, h);
    }
    return h;
  }

  private infoData(): Record<string, unknown> | null {
    if (this.info === undefined) {
      try {
        const text = this.read("info.yaml")?.toString("utf8");
        const data = text !== undefined ? parseDocument(text, { version: "1.1" }).toJS() : null;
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

  /** A hash of every section of `path` whose heading starts with `heading`; null when none. */
  section(path: string, heading: string): string | null {
    const text = this.read(path)?.toString("utf8");
    if (text === undefined) return null;
    const found = markdownSections(text, heading);
    if (found.length === 0) return null;
    return hash(JSON.stringify(found.map((s) => [s.title, s.lines.map((l) => l.trimEnd())])));
  }

  fingerprint(inputs: readonly string[]): InputFingerprint {
    const files: Record<string, string> = {};
    for (const f of this.matching(inputs)) files[f] = this.fileHash(f);
    const fields: Record<string, unknown> = {};
    for (const i of inputs) {
      if (i.startsWith(FIELD)) fields[i.slice(FIELD.length)] = this.field(i.slice(FIELD.length));
      const sec = sectionInput(i);
      if (sec) fields[i] = this.section(sec.path, sec.heading);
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
      const sec = sectionInput(key);
      changes.push(sec ? `${sec.path} ${sec.heading} section changed` : `info.yaml ${key} changed`);
    }
  }
  return changes;
}
