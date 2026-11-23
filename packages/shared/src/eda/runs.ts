/**
 * Run directories: every tool run writes its full logs to `.tapeloop/runs/<timestamp>-<tool>/`.
 * The model gets a short summary that points into these files by path and line number; the raw
 * log never goes into the conversation.
 *
 * Runs are machine-local, like state.json. `.tapeloop/runs/.gitignore` keeps them out of git even
 * in projects whose `.tapeloop/.gitignore` predates the runs directory.
 */
import { cpSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { writeFileAtomic } from "../project/manifest.js";

export const RUNS_DIR = ".tapeloop/runs";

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
  let name = `${stamp}-${tool}`;
  for (let i = 2; existsSync(join(runs, name)); i++) name = `${stamp}-${tool}-${i}`;
  const dir = join(runs, name);
  mkdirSync(dir);
  return { dir, rel: `${RUNS_DIR}/${name}`, stamp };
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
): Map<string, string> {
  const kept = new Map<string, string>();
  for (const file of files) {
    const src = join(from, file);
    if (!existsSync(src)) continue;
    const dest = join(run.dir, "reports", file);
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
