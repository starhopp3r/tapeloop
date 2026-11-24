/**
 * `.tapeloop/ci/`: what TapeLoop keeps locally about CI. It is machine-local and ignored by git
 * through its own `.gitignore` (projects created before this directory existed have a
 * `.tapeloop/.gitignore` that does not list it, and TapeLoop never rewrites that file).
 *
 * `recoveries.json` records each viewer recovery the user agreed to (a fresh run, a re-run of the
 * failed job, enabling Pages), so TapeLoop can stop offering after two failed recoveries for the
 * same cause and say the issue is upstream. A passing viewer clears the record.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { TAPELOOP_DIR, writeFileAtomic } from "../project/manifest.js";
import type { RecoveryAction, ViewerCause } from "./viewer.js";

export const CI_DIR = `${TAPELOOP_DIR}/ci`;
const RECOVERIES = `${CI_DIR}/recoveries.json`;

/** Creates `.tapeloop/ci/` with a `.gitignore` that ignores everything in it. Returns its path. */
export function ensureCiDir(root: string): string {
  const dir = join(root, CI_DIR);
  const ignore = join(dir, ".gitignore");
  if (!existsSync(ignore)) {
    writeFileAtomic(
      ignore,
      "# Written by TapeLoop: CI logs, artifacts and recovery notes are machine-local.\n*\n",
    );
  }
  return dir;
}

export interface RecoveryRecord {
  repo: string;
  cause: ViewerCause;
  action: RecoveryAction;
  /** When the recovery was started (ISO 8601). */
  at: string;
  /** The run whose viewer failure it answered. */
  fromRun: number;
  commit: string;
}

interface RecoveryFile {
  schemaVersion: 1;
  recoveries: RecoveryRecord[];
}

export function readRecoveries(root: string): RecoveryRecord[] {
  const path = join(root, RECOVERIES);
  if (!existsSync(path)) return [];
  try {
    const json = JSON.parse(readFileSync(path, "utf8")) as Partial<RecoveryFile>;
    return Array.isArray(json.recoveries) ? json.recoveries : [];
  } catch {
    return [];
  }
}

function write(root: string, recoveries: RecoveryRecord[]): void {
  ensureCiDir(root);
  const file: RecoveryFile = { schemaVersion: 1, recoveries };
  writeFileAtomic(join(root, RECOVERIES), `${JSON.stringify(file, null, 2)}\n`);
}

export function addRecovery(root: string, record: RecoveryRecord): void {
  write(root, [...readRecoveries(root), record]);
}

/** Forgets a repository's recoveries: its viewer passed. */
export function clearRecoveries(root: string, repo: string): void {
  const kept = readRecoveries(root).filter((r) => r.repo !== repo);
  if (kept.length !== readRecoveries(root).length) write(root, kept);
}

/**
 * How many recoveries for `cause` have failed: those started before the viewer job that failed
 * again with the same cause. Recoveries started after it have not had their chance yet.
 */
export function failedRecoveries(
  records: readonly RecoveryRecord[],
  repo: string,
  cause: ViewerCause,
  failedJobStartedAt: string,
): number {
  return records.filter((r) => r.repo === repo && r.cause === cause && r.at < failedJobStartedAt)
    .length;
}
