// TapeLoop's UI settings, under "ui" in ~/.tapeloop/tapeloop.json (TapeLoop's own settings file,
// next to Pi's agent directory).
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Corners } from "./caps.ts";

export interface UiSettings {
  /**
   * The key that opens the dashboard, in Pi's key syntax ("f2", "ctrl+alt+d"), or "" for none. F2
   * by default: macOS Terminal and iTerm2 do not send Option as Alt unless set up to, so a default
   * with Alt would not arrive. (On Mac laptop keyboards press fn+F2 unless the F keys are set to
   * act as standard function keys.)
   */
  dashboardKey: string;
  /**
   * Box corners: "round" (the default) or "square", for terminal fonts that draw rounded corners
   * badly. The ASCII glyph set always uses "+".
   */
  corners: Corners;
  /**
   * What stays in the terminal after exit: "clear" (the default) or "keep" (the conversation,
   * without the input box, footer, rail or any open panel). The launcher reads it too.
   */
  exit: "clear" | "keep";
  /**
   * How the agent's activity (shell commands, reads, edits, skill loads and other tool calls) is
   * drawn in the TUI: "summary" (the default) folds each run between the agent's text into one
   * dim line of counts, which a click (or /open-activity) opens; "full" draws every block, as Pi
   * does (ADR 0006, Amendments, 2026-11-26).
   */
  activity: "summary" | "full";
}

export const DEFAULT_UI_SETTINGS: UiSettings = {
  dashboardKey: "f2",
  corners: "round",
  exit: "clear",
  activity: "summary",
};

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

export function readUiSettings(path: string = settingsPath()): UiSettings {
  const raw = readJson(path).ui;
  const ui = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};
  return {
    dashboardKey:
      typeof ui.dashboardKey === "string" && (ui.dashboardKey === "" || KEY.test(ui.dashboardKey))
        ? ui.dashboardKey
        : DEFAULT_UI_SETTINGS.dashboardKey,
    corners: ui.corners === "square" ? "square" : DEFAULT_UI_SETTINGS.corners,
    exit: ui.exit === "keep" ? "keep" : "clear",
    activity: ui.activity === "full" ? "full" : "summary",
  };
}
