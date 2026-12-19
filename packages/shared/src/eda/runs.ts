/**
 * Run directories: every tool run writes its full logs to `.tapeloop/runs/<timestamp>-<tool>/`.
 * The model gets a short summary that points into these files by path and line number; the raw
 * log never goes into the conversation.
 *
 * Runs are machine-local, like state.json. `.tapeloop/runs/.gitignore` keeps them out of git even
 * in projects whose `.tapeloop/.gitignore` predates the runs directory.
 */
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { RUNS_DIR, writeFileAtomic } from "../project/manifest.js";

export { RUNS_DIR };

export interface RunDir {
  /** Absolute path. */
  dir: string;
  /** Project-relative path, with forward slashes, as summaries cite it. */
  rel: string;
  /** "20261124T064924Z". */
  stamp: string;
}

/** Compact UTC timestamp that sorts by time: 20261124T064924Z. */
export function runStamp(now: Date): string {
  return now
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d+Z$/, "Z");
}

export function createRunDir(root: string, tool: string, now: Date = new Date()): RunDir {
  const runs = join(root, RUNS_DIR);
  mkdirSync(runs, { recursive: true });
  const ignore = join(runs, ".gitignore");
  if (!existsSync(ignore))
    writeFileSync(ignore, "# Written by TapeLoop: run logs are machine-local.\n*\n");
  const stamp = runStamp(now);
  for (let i = 1; ; i++) {
    const name = i === 1 ? `${stamp}-${tool}` : `${stamp}-${tool}-${i}`;
    const dir = join(runs, name);
    try {
      mkdirSync(dir);
      return { dir, rel: `${RUNS_DIR}/${name}`, stamp };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
    }
  }
}

/** Project-relative path with forward slashes. */
export function projectPath(root: string, abs: string): string {
  return relative(root, abs).split("\\").join("/");
}

/**
 * Copies report files into the run directory, keeping their paths, so the summary's citations
 * survive the next run overwriting `runs/wokwi/`. Returns the copies' project-relative paths,
 * keyed by the source's path relative to `from`.
 */
export function keepReports(
  root: string,
  run: RunDir,
  from: string,
  files: readonly string[],
  keptAs: Readonly<Record<string, string>> = {},
): Map<string, string> {
  const kept = new Map<string, string>();
  for (const file of files) {
    const src = join(from, file);
    if (!existsSync(src)) continue;
    const dest = join(run.dir, "reports", keptAs[file] ?? file);
    mkdirSync(dirname(dest), { recursive: true });
    cpSync(src, dest);
    kept.set(file, projectPath(root, dest));
  }
  return kept;
}

/** Writes run.json: what ran and what came of it, for people and later sessions. */
export function writeRunRecord(run: RunDir, record: unknown): void {
  writeFileAtomic(join(run.dir, "run.json"), `${JSON.stringify(record, null, 2)}\n`);
}

/** What run.json holds (writeRunRecord's callers in the eda extension write this shape). */
export interface RunRecordFile {
  tool: string;
  stage: string | null;
  /** "unjudged": an analog simulation that ran with no declared limits ("ran, not judged"). */
  /** "void": refused for a precondition, or the container runtime went away (not evidence). */
  outcome: "passed" | "failed" | "unjudged" | "cancelled" | "void";
  headline: string;
  command: string;
  steps: { label: string; command: string; exitCode: number; log: string }[];
  summary: unknown;
}

/** One run directory, newest first in listRunDirs. */
export interface RunListing {
  /** Project-relative path of the run directory. */
  rel: string;
  stamp: string;
  /** The directory's tool part: "harden", "gl-test", "setup". */
  tool: string;
  /** run.json, when the run finished and wrote one. */
  record?: RunRecordFile;
}

const RUN_NAME = /^(\d{8}T\d{6}Z)-([a-z0-9-]+?)(?:-\d+)?$/;

/**
 * The run directory a project-relative path points into: a log such as
 * `.tapeloop/runs/<name>/02-harden.log`, or the directory itself.
 */
export function runDirOf(path: string): string | undefined {
  const parts = path.split("/");
  const at = parts.findIndex((p, i) => p === "runs" && parts[i - 1] === ".tapeloop");
  const name = at === -1 ? undefined : parts[at + 1];
  return name ? `${RUNS_DIR}/${name}` : undefined;
}

function isRunRecord(json: unknown): json is RunRecordFile {
  if (typeof json !== "object" || json === null) return false;
  const r = json as Record<string, unknown>;
  return (
    typeof r.tool === "string" &&
    typeof r.headline === "string" &&
    (r.outcome === "passed" ||
      r.outcome === "failed" ||
      r.outcome === "unjudged" ||
      r.outcome === "cancelled" ||
      r.outcome === "void")
  );
}

/** Reads `<run>/run.json`; undefined when the run is still going, or the file is not usable. */
export function readRunRecord(root: string, runRel: string): RunRecordFile | undefined {
  try {
    const json: unknown = JSON.parse(readFileSync(join(root, runRel, "run.json"), "utf8"));
    if (!isRunRecord(json)) return undefined;
    return { ...json, steps: Array.isArray(json.steps) ? json.steps : [] };
  } catch {
    return undefined;
  }
}

/** The project's run directories, newest first. */
export function listRunDirs(root: string, limit = 20): RunListing[] {
  const dir = join(root, RUNS_DIR);
  if (!existsSync(dir)) return [];
  const out: RunListing[] = [];
  for (const name of readdirSync(dir).sort().reverse()) {
    const m = RUN_NAME.exec(name);
    if (!m) continue;
    const rel = `${RUNS_DIR}/${name}`;
    const record = readRunRecord(root, rel);
    out.push({ rel, stamp: m[1] as string, tool: m[2] as string, ...(record ? { record } : {}) });
    if (out.length >= limit) break;
  }
  return out;
}
