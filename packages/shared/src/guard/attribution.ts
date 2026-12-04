/**
 * Pi's provider attribution headers (ADR 0001, Amendments, 2026-12-04).
 *
 * Until Pi 1.6.1 the headers that attribute a request to Pi (OpenRouter's app headers, NVIDIA's
 * billing origin, OpenCode's client) were sent only with install telemetry on, which the launcher
 * kept off. Pi 1.7.0 removed telemetry and sends them always (`dist/core/client-identity.js`,
 * `attribution: PI_ATTRIBUTION`). TapeLoop keeps them off unless the user opts in with
 * `"telemetry": true` in `~/.tapeloop/tapeloop.json`, through Pi's documented
 * `before_provider_headers` hook: a header set to null there removes the one Pi would add
 * (Pi `docs/extensions.md`, "before_provider_headers"; pi-ai `dist/utils/identity.js`,
 * `getIdentityHeaders`, "null request headers remove them").
 *
 * The launcher records the choice in the process, as it records the user's environment
 * (guard/env.ts); the pack reads it here.
 */

/** The header names pi-ai's `getAttributionHeaders` can add, at Pi 1.7.0. */
export const PI_ATTRIBUTION_HEADERS = [
  "HTTP-Referer",
  "X-OpenRouter-Title",
  "X-OpenRouter-Categories",
  "X-BILLING-INVOKE-ORIGIN",
  "x-opencode-client",
] as const;

const KEY = Symbol.for("tapeloop.pi-attribution");

function store(): { optedIn?: boolean } {
  const g = globalThis as unknown as Record<symbol, { optedIn?: boolean } | undefined>;
  g[KEY] ??= {};
  return g[KEY] as { optedIn?: boolean };
}

/** Records whether the user opted in to Pi's attribution headers. The launcher calls it once. */
export function recordAttributionChoice(optedIn: boolean): void {
  store().optedIn = optedIn;
}

/** Whether Pi may send its attribution headers: only when the user opted in. */
export function attributionAllowed(): boolean {
  return store().optedIn === true;
}

/**
 * Removes Pi's attribution headers from a request's headers, in place, unless the user opted in.
 * A header the user configured (a value already present, in any letter case) is left alone: only
 * the ones Pi itself would add are removed.
 */
export function withoutPiAttribution(headers: Record<string, string | null | undefined>): void {
  if (attributionAllowed()) return;
  const present = new Set(
    Object.entries(headers)
      .filter(([, v]) => typeof v === "string")
      .map(([k]) => k.toLowerCase()),
  );
  for (const name of PI_ATTRIBUTION_HEADERS)
    if (!present.has(name.toLowerCase())) headers[name] = null;
}
