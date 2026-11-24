// TapeLoop's UI settings, under "ui" in ~/.tapeloop/tapeloop.json (TapeLoop's own settings file,
// next to Pi's agent directory). TAPELOOP_MOTION=0 turns movement off for one run.
import { mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { writeFileAtomic } from "@tapeloop/shared";

export interface UiSettings {
  /** The wafer's colour drift and highlight. Off: the wafer is always still. */
  motion: boolean;
  /** Frame-rate cap for the wafer while it moves. */
  maxFps: number;
  /**
   * The key that opens the dashboard, in Pi's key syntax ("f2", "ctrl+alt+d"), or "" for none. F2
   * by default: macOS Terminal and iTerm2 do not send Option as Alt unless set up to, so a default
   * with Alt would not arrive. (On Mac laptop keyboards press fn+F2 unless the F keys are set to
   * act as standard function keys.)
   */
  dashboardKey: string;
}

export const DEFAULT_UI_SETTINGS: UiSettings = { motion: true, maxFps: 12, dashboardKey: "f2" };

/** A key in Pi's syntax: optional modifiers, then one key name. */
const KEY =
  /^(?:(?:ctrl|alt|shift|super)\+)*(?:[a-z0-9]|f(?:[1-9]|1[0-2])|[a-z]+|[-[\]\\;',./`=])$/;

export function settingsPath(home: string = homedir()): string {
  return join(home, ".tapeloop", "tapeloop.json");
}

function readJson(path: string): Record<string, unknown> {
  try {
    const json: unknown = JSON.parse(readFileSync(path, "utf8"));
    return typeof json === "object" && json !== null && !Array.isArray(json)
      ? (json as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

export function readUiSettings(
  path: string = settingsPath(),
  env: Record<string, string | undefined> = process.env,
): UiSettings {
  const raw = readJson(path).ui;
  const ui = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};
  const fps = typeof ui.maxFps === "number" && ui.maxFps > 0 ? Math.min(30, ui.maxFps) : undefined;
  return {
    motion: env.TAPELOOP_MOTION === "0" ? false : ui.motion !== false,
    maxFps: fps ?? DEFAULT_UI_SETTINGS.maxFps,
    dashboardKey:
      typeof ui.dashboardKey === "string" && (ui.dashboardKey === "" || KEY.test(ui.dashboardKey))
        ? ui.dashboardKey
        : DEFAULT_UI_SETTINGS.dashboardKey,
  };
}

/** Changes one UI setting, keeping every other key in the file. */
export function writeUiSetting<K extends keyof UiSettings>(
  key: K,
  value: UiSettings[K],
  path: string = settingsPath(),
): void {
  const json = readJson(path);
  const ui = typeof json.ui === "object" && json.ui !== null ? json.ui : {};
  mkdirSync(dirname(path), { recursive: true });
  writeFileAtomic(path, `${JSON.stringify({ ...json, ui: { ...ui, [key]: value } }, null, 2)}\n`);
}
