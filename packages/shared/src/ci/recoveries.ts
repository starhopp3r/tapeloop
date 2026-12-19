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
  /** The run attempt whose viewer failure it answered (for rerun-failed). */
  fromAttempt?: number;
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
  const failedMs = Date.parse(failedJobStartedAt);
  return records.filter((r) => {
    if (r.repo !== repo || r.cause !== cause) return false;
    const atMs = Date.parse(r.at);
    return !Number.isNaN(atMs) && !Number.isNaN(failedMs)
      ? atMs < failedMs
      : r.at < failedJobStartedAt;
  }).length;
}

const VIEWER = `${CI_DIR}/viewer.json`;

/**
 * A classified viewer failure as the last CI read saw it, kept in `.tapeloop/ci/viewer.json` so
 * views (the dashboard) can show the cause and the recovery on offer without calling GitHub. The
 * job ids tie it to the viewer stage's CI evidence; a finding for another job is out of date.
 */
export interface SavedViewerFinding {
  repo: string;
  commit: string;
  runId: number;
  attempt: number;
  jobId: number;
  cause: ViewerCause;
  /** The failed-step log line that decided the cause. */
  line?: number;
  text?: string;
  notYourDesign: boolean;
  explanation: string;
  offers: RecoveryAction[];
  /** Set once TapeLoop has stopped offering for this cause. */
  upstream?: { message: string; url: string };
  /** Whether re-running only the failed job can work on the ref the viewer ran, and why. */
  rerun?: { supported: boolean; why: string };
  failedRecoveries: number;
  savedAt: string;
}

/** Saved findings for the repository; empty when there are none or the file is unusable. */
export function readViewerFindings(root: string, repo?: string): SavedViewerFinding[] {
  const path = join(root, VIEWER);
  if (!existsSync(path)) return [];
  try {
    const json = JSON.parse(readFileSync(path, "utf8")) as { findings?: unknown };
    const all = Array.isArray(json.findings) ? (json.findings as SavedViewerFinding[]) : [];
    return all.filter(
      (f) =>
        typeof f?.jobId === "number" &&
        typeof f.explanation === "string" &&
        (repo === undefined || f.repo === repo),
    );
  } catch {
    return [];
  }
}

/**
 * Replaces the repository's saved findings. An empty list clears them, as a passing viewer does.
 * Findings for other repositories (a changed remote) are kept.
 */
export function saveViewerFindings(
  root: string,
  repo: string,
  findings: readonly SavedViewerFinding[],
): void {
  const kept = readViewerFindings(root).filter((f) => f.repo !== repo);
  const all = [...kept, ...findings];
  if (all.length === 0 && !existsSync(join(root, VIEWER))) return;
  ensureCiDir(root);
  writeFileAtomic(
    join(root, VIEWER),
    `${JSON.stringify({ schemaVersion: 1, findings: all }, null, 2)}\n`,
  );
}

/**
 * `.tapeloop/ci/pages.json`: whether the repository's Pages publishes from GitHub Actions, as the
 * last check that read it saw (O1 of the 2026-11-25 end-to-end test). tt_status reads it offline so
 * the viewer stage stops advising to enable Pages once Pages is on.
 */
export const PAGES_STATE = `${CI_DIR}/pages.json`;

export interface PagesState {
  repo: string;
  /** Pages is enabled with GitHub Actions as the source. */
  enabled: boolean;
  checked: string;
}

export function savePagesState(root: string, state: PagesState): void {
  ensureCiDir(root);
  writeFileAtomic(join(root, PAGES_STATE), `${JSON.stringify(state, null, 2)}\n`);
}
