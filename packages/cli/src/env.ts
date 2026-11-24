import { recordLaunchEnv } from "@tapeloop/shared";
import type { TapeloopSettings } from "./settings.js";

/**
 * Environment the launcher sets before Pi loads.
 * - PI_SKIP_VERSION_CHECK: pi.dev reports Pi releases, not TapeLoop releases (ADR 0001, fact 6).
 * - PI_TELEMETRY: off unless the user opted in through TapeLoop's own setting (ADR 0001, fact 7).
 *   Any PI_TELEMETRY inherited from the user's Pi setup is overridden.
 * The user's own values are recorded first, so the agent's shell commands and TapeLoop's tools get
 * them back (childEnv in @tapeloop/shared, applied by the guard extension's bash spawn hook).
 */
export function applyLaunchEnv(
  env: Record<string, string | undefined>,
  settings: TapeloopSettings,
): void {
  recordLaunchEnv(env);
  env.PI_SKIP_VERSION_CHECK = "1";
  env.PI_TELEMETRY = settings.telemetry ? "1" : "0";
}

/**
 * Process markers, as Pi's own cli/setup.js sets them (not exported from Pi), with TapeLoop's name.
 * AI_AGENT keeps Pi's format: a bare lowercase agent name with no version.
 */
export function applyProcessMarkers(env: Record<string, string | undefined>): void {
  env.PI_CODING_AGENT = "true";
  env.AI_AGENT = "tapeloop";
}
