/**
 * Shape of data/versions.json, the single source of version pins.
 * Template entries are added in the session that fills the pins file.
 */
export interface PiPin {
  package: string;
  version: string;
  tag: string;
  commit: string;
  integrity: string;
  verified: string;
}

export interface Pins {
  pi: PiPin;
  mattpocockSkills: { repository: string; commit: string; verified: string } | null;
  templates: Record<string, unknown>;
}

const EXACT_VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const COMMIT = /^[0-9a-f]{40}$/;
const INTEGRITY = /^sha512-[A-Za-z0-9+/]+={0,2}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requireString(obj: Record<string, unknown>, key: string, where: string, re?: RegExp) {
  const value = obj[key];
  if (typeof value !== "string" || value === "") {
    throw new Error(`${where}.${key} must be a non-empty string`);
  }
  if (re && !re.test(value)) {
    throw new Error(`${where}.${key} has an invalid format: ${value}`);
  }
  return value;
}

export function parsePins(json: unknown): Pins {
  if (!isRecord(json)) throw new Error("pins must be a JSON object");
  const pi = json.pi;
  if (!isRecord(pi)) throw new Error("pins.pi must be an object");
  const piPin: PiPin = {
    package: requireString(pi, "package", "pins.pi"),
    version: requireString(pi, "version", "pins.pi", EXACT_VERSION),
    tag: requireString(pi, "tag", "pins.pi"),
    commit: requireString(pi, "commit", "pins.pi", COMMIT),
    integrity: requireString(pi, "integrity", "pins.pi", INTEGRITY),
    verified: requireString(pi, "verified", "pins.pi", DATE),
  };

  let skills: Pins["mattpocockSkills"] = null;
  if (json.mattpocockSkills !== null) {
    const s = json.mattpocockSkills;
    if (!isRecord(s)) throw new Error("pins.mattpocockSkills must be an object or null");
    skills = {
      repository: requireString(s, "repository", "pins.mattpocockSkills"),
      commit: requireString(s, "commit", "pins.mattpocockSkills", COMMIT),
      verified: requireString(s, "verified", "pins.mattpocockSkills", DATE),
    };
  }

  if (!isRecord(json.templates)) throw new Error("pins.templates must be an object");
  return { pi: piPin, mattpocockSkills: skills, templates: json.templates };
}
