import { recordAttributionChoice, recordLaunchEnv } from "@tapeloop/shared";
import type { TapeloopSettings } from "./settings.js";

/**
 * Environment the launcher sets before Pi loads.
 * - PI_SKIP_VERSION_CHECK: pi.dev reports Pi releases, not TapeLoop releases (ADR 0001, fact 6).
 * Pi's provider attribution headers stay off unless the user opted in through TapeLoop's own
 * setting (`"telemetry": true`): the choice is recorded in the process for the pack's
 * before_provider_headers hook (ADR 0001, Amendments, 2026-12-04). Pi 1.7.0 has no install
 * telemetry and no longer reads PI_TELEMETRY.
 * The user's own values are recorded first, so the agent's shell commands and TapeLoop's tools get
 * them back (childEnv in @tapeloop/shared, applied by the guard extension's bash spawn hook).
 */
export function applyLaunchEnv(
  env: Record<string, string | undefined>,
  settings: TapeloopSettings,
): void {
  recordLaunchEnv(env);
  env.PI_SKIP_VERSION_CHECK = "1";
  recordAttributionChoice(settings.telemetry);
}

/**
 * Process markers, as Pi's own cli/setup.js sets them (not exported from Pi), with TapeLoop's name.
 * AI_AGENT keeps Pi's format: a bare lowercase agent name with no version.
 */
export function applyProcessMarkers(env: Record<string, string | undefined>): void {
  env.PI_CODING_AGENT = "true";
  env.AI_AGENT = "tapeloop";
}
