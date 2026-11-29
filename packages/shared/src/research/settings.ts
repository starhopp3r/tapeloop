/**
 * Deep research's settings and the Firecrawl key (ADR 0014).
 *
 * Settings live under "research" in ~/.tapeloop/tapeloop.json, TapeLoop's own settings file. The key
 * comes from FIRECRAWL_API_KEY, or from "firecrawl.apiKey" in the same file, which `tapeloop web-key`
 * writes with hidden input and leaves readable by its owner only (0600). The key is never printed,
 * logged, passed to the model or written into a project; `keyFingerprint` is what may be shown.
 *
 * Research's own files (the parsed-document cache, the staging folder documents are copied to before
 * the parser container reads them, the run ledgers and the parser image's recipe) live in
 * ~/.tapeloop/toolchain/research/, inside the one managed directory TapeLoop may write outside a
 * project (CLAUDE.md). The home directory is shared with Docker's VM by both Docker Desktop and
 * colima, which the read-only bind mount of a staged document needs.
 */
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { toolDirs } from "../eda/toolenv.js";

export const KEY_ENV = "FIRECRAWL_API_KEY";

export interface ResearchSettings {
  /** The most Firecrawl credits one research run may spend. */
  creditCap: number;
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
}

export const DEFAULT_RESEARCH_SETTINGS: ResearchSettings = {
  creditCap: 150,
  ocrLanguage: "eng",
  maxDownloadMB: 50,
  parseTimeoutSeconds: 300,
  parseMemoryMB: 2048,
  cacheMB: 500,
  cacheDays: 90,
  trackSteps: 12,
  followupSteps: 6,
};

/** Bounds for each number; a value outside them falls back to the default. */
const BOUNDS: Record<Exclude<keyof ResearchSettings, "ocrLanguage">, [number, number]> = {
  creditCap: [1, 1000],
  maxDownloadMB: [1, 500],
  parseTimeoutSeconds: [30, 3600],
  parseMemoryMB: [512, 16384],
  cacheMB: [50, 20000],
  cacheDays: [1, 3650],
  trackSteps: [4, 30],
  followupSteps: [1, 20],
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

export type KeySource = "env" | "settings";

export interface ResolvedKey {
  key: string;
  source: KeySource;
}

/** Firecrawl keys start with "fc-"; anything else is refused before a request carries it. */
export function plausibleKey(key: string): boolean {
  return /^fc-[A-Za-z0-9_-]{8,200}$/.test(key);
}

/** The key, from the environment first, then the settings file. */
export function resolveKey(
  env: Record<string, string | undefined> = process.env,
  path: string = tapeloopSettingsPath(),
): ResolvedKey | undefined {
  const fromEnv = env[KEY_ENV]?.trim();
  if (fromEnv) return { key: fromEnv, source: "env" };
  const fc = readJson(path).firecrawl;
  const k =
    typeof fc === "object" && fc !== null ? (fc as Record<string, unknown>).apiKey : undefined;
  return typeof k === "string" && k.trim() ? { key: k.trim(), source: "settings" } : undefined;
}

/** What may be shown about a key: its first characters and a short hash, never the key. */
export function keyFingerprint(key: string): string {
  return `${key.slice(0, 3)}…${createHash("sha256").update(key).digest("hex").slice(0, 8)}`;
}

/** Whether the settings file is readable by its owner only, as the key needs. */
export function settingsFilePrivate(path: string = tapeloopSettingsPath()): boolean | undefined {
  if (!existsSync(path)) return undefined;
  return (statSync(path).mode & 0o077) === 0;
}

/**
 * Writes the key into the settings file, keeping every other setting, and makes the file readable
 * by its owner only. Passing undefined removes the key.
 */
export function writeKey(key: string | undefined, path: string = tapeloopSettingsPath()): void {
  const json = readJson(path);
  const fc =
    typeof json.firecrawl === "object" && json.firecrawl !== null
      ? { ...(json.firecrawl as Record<string, unknown>) }
      : {};
  if (key === undefined) delete fc.apiKey;
  else fc.apiKey = key;
  if (Object.keys(fc).length === 0) delete json.firecrawl;
  else json.firecrawl = fc;
  mkdirSync(dirname(path), { recursive: true });
  // Created 0600, and chmod in case it already existed with wider permissions.
  writeFileSync(path, `${JSON.stringify(json, null, 2)}\n`, { mode: 0o600 });
  chmodSync(path, 0o600);
}
