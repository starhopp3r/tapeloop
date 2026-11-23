import { readFileSync } from "node:fs";
import { join } from "node:path";

/** TapeLoop's own settings, in `~/.tapeloop/tapeloop.json`. Pi's settings live in `~/.tapeloop/agent/`. */
export interface TapeloopSettings {
  /** Opt in to Pi's install telemetry and provider attribution headers. Off unless set to true. */
  telemetry: boolean;
}

export const DEFAULT_SETTINGS: TapeloopSettings = { telemetry: false };

export function settingsFile(tapeloopHome: string): string {
  return join(tapeloopHome, "tapeloop.json");
}

export function readSettings(
  tapeloopHome: string,
  warn: (message: string) => void = (m) => process.stderr.write(`${m}\n`),
): TapeloopSettings {
  const file = settingsFile(tapeloopHome);
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    warn(`tapeloop: ignoring ${file}: not valid JSON`);
    return { ...DEFAULT_SETTINGS };
  }
  if (typeof json !== "object" || json === null || Array.isArray(json)) {
    warn(`tapeloop: ignoring ${file}: expected a JSON object`);
    return { ...DEFAULT_SETTINGS };
  }
  // Only the literal value true opts in.
  return { telemetry: (json as Record<string, unknown>).telemetry === true };
}
