/**
 * Deep research's settings and the Firecrawl key (ADR 0014).
 *
 * Settings live under "research" in ~/.tapeloop/tapeloop.json, TapeLoop's own settings file. The key
 * comes from FIRECRAWL_API_KEY, or from its own file, ~/.tapeloop/secrets/firecrawl-api-key (0600 in a
 * 0700 directory), which `tapeloop web-key` writes with hidden input (ADR 0014, Amendments,
 * 2026-11-29). Until then it was "firecrawl.apiKey" in tapeloop.json; the launcher moves a key found
 * there (migrateLegacyKey). The key is never printed, logged, passed to the model, placed in a child
 * process's environment or written into a project; `keyFingerprint` is what may be shown.
 *
 * Research's own files (the parsed-document cache, the staging folder documents are copied to before
 * the parser container reads them, the run ledgers and the parser image's recipe) live in
 * ~/.tapeloop/toolchain/research/, inside the one managed directory TapeLoop may write outside a
 * project (AGENTS.md). The home directory is shared with Docker's VM by both Docker Desktop and
 * colima, which the read-only bind mount of a staged document needs.
 */
import { createHash, randomBytes } from "node:crypto";
import {
  chmodSync,
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { toolDirs } from "../eda/toolenv.js";

export const KEY_ENV = "FIRECRAWL_API_KEY";

export interface ResearchSettings {
  /** The most Firecrawl credits a Standard research run may spend (ADR 0014; the cap before depths). */
  creditCap: number;
  /** The most a Quick run may spend (ADR 0014, Amendments, 2026-11-30). */
  quickCreditCap: number;
  /** The most a Deep run may spend. */
  deepCreditCap: number;
  /** Tesseract's language for OCR, in Tesseract's form ("eng", "eng+deu"). English is in the image. */
  ocrLanguage: string;
  /** The largest document TapeLoop downloads or parses, in MB. */
  maxDownloadMB: number;
  /** How long one parse may run before the container is stopped, in seconds. */
  parseTimeoutSeconds: number;
  /** The parser container's memory limit, in MB. */
  parseMemoryMB: number;
  /** The parsed-document cache's size limit, in MB; the least recently read go first. */
  cacheMB: number;
  /** Parsed documents not read for this many days are removed. */
  cacheDays: number;
  /** Searches and reads each researcher's track may make (ADR 0014; 12 since 2026-11-29). */
  trackSteps: number;
  /** Searches and reads the follow-up pass may make in all, across the lead and its researcher. */
  followupSteps: number;
  /** A deep run's first-round track (ADR 0014, Amendments, 2026-11-30). */
  deepTrackSteps: number;
  /** A track in a deep run's second or third round. */
  deepRoundSteps: number;
  /** The check pass that re-reads the figures the spec will depend on, in all. */
  checkSteps: number;
  /** Distinct sources a deep run reads before it counts as complete. */
  deepMinSources: number;
}

export const DEFAULT_RESEARCH_SETTINGS: ResearchSettings = {
  creditCap: 150,
  quickCreditCap: 75,
  deepCreditCap: 300,
  ocrLanguage: "eng",
  maxDownloadMB: 50,
  parseTimeoutSeconds: 300,
  parseMemoryMB: 2048,
  cacheMB: 500,
  cacheDays: 90,
  trackSteps: 12,
  followupSteps: 6,
  deepTrackSteps: 20,
  deepRoundSteps: 10,
  checkSteps: 12,
  deepMinSources: 30,
};

/** Bounds for each number; a value outside them falls back to the default. */
const BOUNDS: Record<Exclude<keyof ResearchSettings, "ocrLanguage">, [number, number]> = {
  creditCap: [1, 1000],
  quickCreditCap: [1, 1000],
  deepCreditCap: [1, 2000],
  maxDownloadMB: [1, 500],
  parseTimeoutSeconds: [30, 3600],
  parseMemoryMB: [512, 16384],
  cacheMB: [50, 20000],
  cacheDays: [1, 3650],
  trackSteps: [4, 30],
  followupSteps: [1, 20],
  deepTrackSteps: [8, 40],
  deepRoundSteps: [4, 30],
  checkSteps: [4, 30],
  deepMinSources: [5, 200],
};

/** ~/.tapeloop/tapeloop.json. */
export function tapeloopSettingsPath(home: string = homedir()): string {
  return join(home, ".tapeloop", "tapeloop.json");
}

export interface ResearchDirs {
  root: string;
  /** Parsed documents, one JSON file per document's sha256. */
  cache: string;
  /** Documents copied here, one folder per parse, removed after it. */
  staging: string;
  /** One ledger per research run, and the shared Firecrawl limiter state. */
  runs: string;
  /** Tiny Tapeout's shuttle indexes, kept a day. */
  index: string;
  /** The parser image's recipe, by its hash. */
  parser: string;
}

export function researchDirs(home: string = homedir()): ResearchDirs {
  const root = join(toolDirs(home).tools, "research");
  return {
    root,
    cache: join(root, "docs"),
    staging: join(root, "staging"),
    runs: join(root, "runs"),
    index: join(root, "index"),
    parser: join(root, "parser"),
  };
}

function readJson(path: string): Record<string, unknown> {
  try {
    const v = JSON.parse(readFileSync(path, "utf8")) as unknown;
    return typeof v === "object" && v !== null && !Array.isArray(v)
      ? (v as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

export function readResearchSettings(path: string = tapeloopSettingsPath()): ResearchSettings {
  const raw = readJson(path).research;
  const r =
    typeof raw === "object" && raw !== null && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  const out: ResearchSettings = { ...DEFAULT_RESEARCH_SETTINGS };
  for (const [k, [lo, hi]] of Object.entries(BOUNDS) as [keyof typeof BOUNDS, [number, number]][]) {
    const v = r[k];
    if (typeof v === "number" && Number.isInteger(v) && v >= lo && v <= hi) out[k] = v;
  }
  const lang = r.ocrLanguage;
  if (typeof lang === "string" && /^[a-z_]{3,16}(\+[a-z_]{3,16}){0,3}$/.test(lang))
    out.ocrLanguage = lang;
  return out;
}

/** The languages the OCR setting names, English first and always present. */
export function ocrLanguages(setting: string): string[] {
  const langs = setting.split("+").filter(Boolean);
  return ["eng", ...langs.filter((l) => l !== "eng")];
}

export type KeySource = "env" | "file" | "settings";

export interface ResolvedKey {
  key: string;
  /** env: FIRECRAWL_API_KEY; file: the key file; settings: still in tapeloop.json (not moved yet). */
  source: KeySource;
}

/** Firecrawl keys start with "fc-"; anything else is refused before a request carries it. */
export function plausibleKey(key: string): boolean {
  return /^fc-[A-Za-z0-9_-]{8,200}$/.test(key);
}

/**
 * The directory that holds the key file, ~/.tapeloop/secrets, kept 0700 (ADR 0014, Amendments,
 * 2026-11-29). `secrets` is not a name Pi reads in a project config directory, which ~/.tapeloop is
 * when TapeLoop starts in the home directory (TAPELOOP_HOME_ENTRIES, PI_PROJECT_CONFIG_NAMES).
 */
export const SECRETS_DIR_NAME = "secrets";
/** The key file's name: no extension, so nothing takes it for a document type. */
export const KEY_FILE_NAME = "firecrawl-api-key";

/** ~/.tapeloop/secrets. */
export function secretsDir(home: string = homedir()): string {
  return join(home, ".tapeloop", SECRETS_DIR_NAME);
}

/** ~/.tapeloop/secrets/firecrawl-api-key: the key alone, readable by its owner only (0600). */
export function keyFilePath(home: string = homedir()): string {
  return join(secretsDir(home), KEY_FILE_NAME);
}

// FIRECRAWL_API_KEY from the environment is taken out of the process's environment when the
// launcher starts and kept here, in memory, so no program TapeLoop starts inherits it.
const ENV_STORE = Symbol.for("tapeloop.firecrawl-env-key");

function envStore(): { key?: string } {
  const g = globalThis as unknown as Record<symbol, { key?: string } | undefined>;
  g[ENV_STORE] ??= {};
  return g[ENV_STORE] as { key?: string };
}

/**
 * Moves FIRECRAWL_API_KEY out of `env` (the launcher passes process.env) into memory. The process's
 * initial environment block, which the operating system keeps, still holds it (docs/security.md).
 */
export function takeEnvKey(env: Record<string, string | undefined>): void {
  const v = env[KEY_ENV]?.trim();
  if (v) envStore().key = v;
  delete env[KEY_ENV];
}

/** The key the launcher took from the environment, if any. */
export function envKey(): string | undefined {
  return envStore().key;
}

/** Forgets the key taken from the environment. For tests. */
export function resetEnvKey(): void {
  delete envStore().key;
}

/** The key file's first line, or undefined when there is none. */
export function readKeyFile(home: string = homedir()): string | undefined {
  try {
    const k = readFileSync(keyFilePath(home), "utf8").split("\n")[0]?.trim();
    return k ? k : undefined;
  } catch {
    return undefined;
  }
}

/** firecrawl.apiKey in tapeloop.json, where TapeLoop kept the key before 2026-11-29. */
function legacyKey(settingsPath: string): string | undefined {
  const fc = readJson(settingsPath).firecrawl;
  const k =
    typeof fc === "object" && fc !== null ? (fc as Record<string, unknown>).apiKey : undefined;
  return typeof k === "string" && k.trim() ? k.trim() : undefined;
}

/**
 * The key: FIRECRAWL_API_KEY first (in `env`, or taken from it by the launcher), then the key file,
 * then tapeloop.json when the move to the key file has not happened (migrateLegacyKey).
 */
export function resolveKey(
  env: Record<string, string | undefined> = process.env,
  home: string = homedir(),
): ResolvedKey | undefined {
  const fromEnv = env[KEY_ENV]?.trim() || envKey();
  if (fromEnv) return { key: fromEnv, source: "env" };
  const fromFile = readKeyFile(home);
  if (fromFile) return { key: fromFile, source: "file" };
  const legacy = legacyKey(tapeloopSettingsPath(home));
  return legacy ? { key: legacy, source: "settings" } : undefined;
}

/** What may be shown about a key: its first characters and a short hash, never the key. */
export function keyFingerprint(key: string): string {
  return `${key.slice(0, 3)}…${createHash("sha256").update(key).digest("hex").slice(0, 8)}`;
}

/** Whether a path's mode gives nothing to group or others; undefined when it does not exist. */
function ownerOnly(path: string): boolean | undefined {
  if (!existsSync(path)) return undefined;
  return (statSync(path).mode & 0o077) === 0;
}

/**
 * What is wrong with the key file's protection: a sentence with the command that fixes it, or
 * undefined when the file is 0600-like and its directory 0700-like (or there is no key file).
 */
export function keyFileExposure(home: string = homedir()): string | undefined {
  // Windows uses NTFS ACLs rather than POSIX mode bits; statSync().mode is synthetic 0666/0777.
  if (process.platform === "win32") return undefined;
  const file = keyFilePath(home);
  const dir = secretsDir(home);
  const problems: string[] = [];
  if (ownerOnly(dir) === false) problems.push(`chmod 700 ${dir}`);
  if (ownerOnly(file) === false) problems.push(`chmod 600 ${file}`);
  return problems.length > 0
    ? `the key file or its directory is readable by others: ${problems.join(" && ")}`
    : undefined;
}

/** Writes `text` to `path` through a new file in the same directory and a rename, with `mode`. */
function replaceFile(path: string, text: string, mode: number): void {
  const tmp = join(
    dirname(path),
    `.${basename(path)}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`,
  );
  const fd = openSync(tmp, "wx", mode);
  try {
    writeSync(fd, text);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  try {
    // The umask may have narrowed the mode given to open.
    chmodSync(tmp, mode);
    renameSync(tmp, path);
  } catch (err) {
    rmSync(tmp, { force: true });
    throw err;
  }
}

function ensureSecretsDir(home: string): void {
  const dir = secretsDir(home);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
}

/**
 * Writes the key into the key file (0600, in a 0700 directory), or removes the file when `key` is
 * undefined. The settings file is never written here.
 */
export function writeKey(key: string | undefined, home: string = homedir()): void {
  if (key === undefined) {
    rmSync(keyFilePath(home), { force: true });
    return;
  }
  ensureSecretsDir(home);
  replaceFile(keyFilePath(home), `${key}\n`, 0o600);
}

export type KeyMigration =
  | { status: "none" }
  | { status: "moved"; from: string; to: string }
  /** The key file already held a key: the copy in tapeloop.json was removed and the file kept. */
  | { status: "removed"; from: string; to: string }
  | { status: "failed"; from: string; to: string; reason: string };

/**
 * Moves firecrawl.apiKey from tapeloop.json to the key file (ADR 0014, Amendments, 2026-11-29). The
 * key file is written first, then tapeloop.json is replaced in one rename by a copy without the key
 * (and without an emptied "firecrawl" object), every other setting kept, with the file's own mode;
 * through a symbolic link the link's target is replaced, so the link stays. A failure between the
 * two steps leaves the key in both places, and the next start finishes the move.
 */
export function migrateLegacyKey(home: string = homedir()): KeyMigration {
  const from = tapeloopSettingsPath(home);
  const to = keyFilePath(home);
  let text: string;
  try {
    text = readFileSync(from, "utf8");
  } catch {
    return { status: "none" };
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { status: "none" };
  }
  if (typeof json !== "object" || json === null || Array.isArray(json)) return { status: "none" };
  const settings = json as Record<string, unknown>;
  const fc = settings.firecrawl;
  if (typeof fc !== "object" || fc === null || Array.isArray(fc) || !("apiKey" in fc))
    return { status: "none" };
  const firecrawl = { ...(fc as Record<string, unknown>) };
  const key = typeof firecrawl.apiKey === "string" ? firecrawl.apiKey.trim() : "";
  try {
    const existing = readKeyFile(home);
    if (key && !existing) writeKey(key, home);
    delete firecrawl.apiKey;
    if (Object.keys(firecrawl).length === 0) delete settings.firecrawl;
    else settings.firecrawl = firecrawl;
    const real = realpathSync(from);
    replaceFile(real, `${JSON.stringify(settings, null, 2)}\n`, statSync(real).mode & 0o7777);
    return key && !existing ? { status: "moved", from, to } : { status: "removed", from, to };
  } catch (err) {
    // The message names a path and an error code, never the key.
    return {
      status: "failed",
      from,
      to,
      reason: err instanceof Error ? err.message : String(err),
    };
  }
}

/** One line about a migration for the terminal, or undefined when nothing happened. */
export function keyMigrationMessage(m: KeyMigration): string | undefined {
  switch (m.status) {
    case "none":
      return undefined;
    case "moved":
      return `tapeloop: moved the Firecrawl key from ${m.from} to ${m.to}, readable by you only.`;
    case "removed":
      return `tapeloop: removed a second copy of the Firecrawl key from ${m.from}; the key in ${m.to} is kept.`;
    case "failed":
      return `tapeloop: could not move the Firecrawl key from ${m.from} to ${m.to} (${m.reason}). It still works from ${m.from}; run \`tapeloop web-key\` to set it again.`;
  }
}
