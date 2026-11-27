/**
 * `.tapeloop/project.json`: what TapeLoop knows about a project it created. It is committed with the
 * project, so every clone knows its template. `.tapeloop/` is also Pi's project configuration
 * directory under TapeLoop's brand (ADR 0001, fact 3), so TapeLoop's files sit beside Pi's and never
 * replace them. docs/adr/0003-project-model.md records why project.json is committed and state.json
 * is not.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export const TAPELOOP_DIR = ".tapeloop";
export const PROJECT_FILE = `${TAPELOOP_DIR}/project.json`;
export const STATE_FILE = `${TAPELOOP_DIR}/state.json`;
/** Tool run directories (eda/runs.ts), kept with the machine-local state. */
export const RUNS_DIR = `${TAPELOOP_DIR}/runs`;
const GITIGNORE = `${TAPELOOP_DIR}/.gitignore`;
const GITIGNORE_TEXT = `# Written by TapeLoop. Stage results, run logs, CI downloads, sub-agent working copies and handoffs are machine-local; project.json is shared.
# See docs/adr/0003-project-model.md, 0004-chip-tools.md and 0005-ci-checks.md in TapeLoop's repository.
state.json
state.lock
runs/
ci/
worktrees/
handoffs/
`;

/** Whether the user already holds a tile: none yet, a workshop's coupon, or a prepurchase. */
export type TileHold = "none" | "workshop" | "prepurchase";
export const TILE_HOLDS: readonly TileHold[] = ["none", "workshop", "prepurchase"];

/**
 * The shuttle the user aims for and whether they hold a tile (ADR 0002 and ADR 0011, Amendments,
 * 2026-11-27): an intention, recorded in project.json and committed. It changes no template file or
 * workflow reference; TapeLoop uses it to say only the warnings that apply. "later" is "Decide
 * later": the template's own shuttle stands in.
 */
export interface ShuttleChoice {
  /** A shuttle id ("ttgf26d"), or "later". */
  shuttle: string;
  tile: TileHold;
  /** When it was chosen (YYYY-MM-DD). */
  chosen: string;
}

const CHOICE_SHUTTLE = /^(later|tt[a-z0-9]{1,16})$/;

/** The choice from project.json's value, or why it cannot be used. */
export function parseShuttleChoice(v: unknown): ShuttleChoice | { error: string } {
  const bad = (why: string) => ({ error: `${PROJECT_FILE}: shuttleChoice ${why}; it is ignored` });
  if (!isRecord(v)) return bad("must be an object");
  if (typeof v.shuttle !== "string" || !CHOICE_SHUTTLE.test(v.shuttle))
    return bad('needs a shuttle id or "later"');
  if (typeof v.tile !== "string" || !TILE_HOLDS.includes(v.tile as TileHold))
    return bad(`needs tile ${TILE_HOLDS.join(", ")}`);
  const chosen =
    typeof v.chosen === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v.chosen) ? v.chosen : "";
  return { shuttle: v.shuttle, tile: v.tile as TileHold, chosen };
}

export interface ProjectManifest {
  schemaVersion: 1;
  /** Registry id (data/templates.json). */
  template: string;
  /** The PDK name from the template's gds.yaml at creation. */
  pdk: string;
  /** Where the project's files came from. */
  createdFrom: { repository: string; commit: string; shuttle: string };
  /** ISO 8601 time of creation. */
  createdAt: string;
  /**
   * Fingerprints of the project as created, so TapeLoop can tell the template's placeholder code
   * from the user's (the rtl stage is "not started" while src/ is unchanged).
   */
  baseline: { src: string };
  /** The user's shuttle and tile, when recorded (ShuttleChoice). Absent: as before, the template's shuttle. */
  shuttleChoice?: ShuttleChoice;
  /** Why a recorded shuttleChoice was ignored. Never written. */
  shuttleChoiceProblem?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Validates parsed project.json. Throws with the field at fault. */
export function parseManifest(json: unknown): ProjectManifest {
  const where = PROJECT_FILE;
  if (!isRecord(json)) throw new Error(`${where} must be a JSON object`);
  if (json.schemaVersion !== 1) {
    throw new Error(
      `${where} has schemaVersion ${String(json.schemaVersion)}; this TapeLoop reads 1`,
    );
  }
  const s = (obj: Record<string, unknown>, key: string, path: string) => {
    const v = obj[key];
    if (typeof v !== "string" || v === "")
      throw new Error(`${where}: ${path} must be a non-empty string`);
    return v;
  };
  const from = json.createdFrom;
  const baseline = json.baseline;
  if (!isRecord(from)) throw new Error(`${where}: createdFrom must be an object`);
  if (!isRecord(baseline)) throw new Error(`${where}: baseline must be an object`);
  const choice =
    json.shuttleChoice === undefined ? undefined : parseShuttleChoice(json.shuttleChoice);
  return {
    schemaVersion: 1,
    template: s(json, "template", "template"),
    pdk: s(json, "pdk", "pdk"),
    createdFrom: {
      repository: s(from, "repository", "createdFrom.repository"),
      commit: s(from, "commit", "createdFrom.commit"),
      shuttle: s(from, "shuttle", "createdFrom.shuttle"),
    },
    createdAt: s(json, "createdAt", "createdAt"),
    baseline: { src: s(baseline, "src", "baseline.src") },
    ...(choice && !("error" in choice) ? { shuttleChoice: choice } : {}),
    ...(choice && "error" in choice ? { shuttleChoiceProblem: choice.error } : {}),
  };
}

/**
 * Reads project.json. Undefined when there is none; `{ error }` when it exists but cannot be used,
 * so detection can fall back to the files and say why.
 */
export function readManifest(root: string): ProjectManifest | { error: string } | undefined {
  const path = join(root, PROJECT_FILE);
  if (!existsSync(path)) return undefined;
  try {
    return parseManifest(JSON.parse(readFileSync(path, "utf8")));
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}

/** Writes a file atomically: a reader never sees half a file. */
export function writeFileAtomic(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, text);
  renameSync(tmp, path);
}

/**
 * Creates `.tapeloop/` with its `.gitignore`, which keeps state.json and logs out of git. An
 * existing `.gitignore` there is left alone.
 */
export function ensureTapeloopDir(root: string): void {
  const ignore = join(root, GITIGNORE);
  if (!existsSync(ignore)) writeFileAtomic(ignore, GITIGNORE_TEXT);
}

/**
 * Creates a machine-local directory under `.tapeloop/` that git ignores, whatever the project's
 * `.tapeloop/.gitignore` says: projects created before the directory existed keep their older
 * `.gitignore`, so the directory carries its own `*`. Returns its absolute path.
 */
export function ensureIgnoredDir(root: string, name: string): string {
  ensureTapeloopDir(root);
  const dir = join(root, TAPELOOP_DIR, name);
  mkdirSync(dir, { recursive: true });
  const ignore = join(dir, ".gitignore");
  if (!existsSync(ignore)) writeFileAtomic(ignore, "# Written by TapeLoop: machine-local.\n*\n");
  return dir;
}

export function writeManifest(root: string, manifest: ProjectManifest): void {
  ensureTapeloopDir(root);
  const { shuttleChoiceProblem: _, ...kept } = manifest;
  writeFileAtomic(join(root, PROJECT_FILE), `${JSON.stringify(kept, null, 2)}\n`);
}

/**
 * Records the shuttle choice in an existing project.json, keeping every other key as it is (a
 * newer TapeLoop's included). Throws when project.json is missing or not usable.
 */
export function writeShuttleChoice(root: string, choice: ShuttleChoice): void {
  const path = join(root, PROJECT_FILE);
  const raw = JSON.parse(readFileSync(path, "utf8")) as unknown;
  parseManifest(raw);
  const checked = parseShuttleChoice(choice);
  if ("error" in checked) throw new Error(checked.error);
  writeFileAtomic(
    path,
    `${JSON.stringify({ ...(raw as Record<string, unknown>), shuttleChoice: checked }, null, 2)}\n`,
  );
}
