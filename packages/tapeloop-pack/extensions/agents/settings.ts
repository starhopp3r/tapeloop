// The sub-agent settings, under "subagents" in ~/.tapeloop/tapeloop.json (TapeLoop's own settings
// file, as the ui settings are).
import { readFileSync } from "node:fs";
import { settingsPath } from "../ui/settings.ts";

export interface SubagentSettings {
  /**
   * How many sub-agents run at once. Each may start a simulation container and every one spends
   * model tokens, so the default is 2 (ADR 0009). 1 to 8.
   */
  maxConcurrent: number;
}

export const DEFAULT_SUBAGENT_SETTINGS: SubagentSettings = { maxConcurrent: 2 };
/** Tasks one call may give. */
export const MAX_TASKS = 8;

export function readSubagentSettings(path: string = settingsPath()): SubagentSettings {
  let raw: unknown;
  try {
    raw = (JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>).subagents;
  } catch {
    return { ...DEFAULT_SUBAGENT_SETTINGS };
  }
  const n =
    typeof raw === "object" && raw !== null
      ? (raw as Record<string, unknown>).maxConcurrent
      : undefined;
  return {
    maxConcurrent:
      typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= MAX_TASKS
        ? n
        : DEFAULT_SUBAGENT_SETTINGS.maxConcurrent,
  };
}
