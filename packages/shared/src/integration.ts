/**
 * Integration tests need Docker, a PDK, the network or GitHub and are skipped by default.
 * `TAPELOOP_INTEGRATION` holds a comma-separated list of kinds, or `all`. `firecrawl` spends real
 * Firecrawl credits with FIRECRAWL_API_KEY (at most 10 per run, ADR 0014), so `all` leaves it out:
 * it runs only when named.
 */
export const INTEGRATION_KINDS = ["docker", "pdk", "network", "github", "firecrawl"] as const;
export type IntegrationKind = (typeof INTEGRATION_KINDS)[number];

export function integrationEnabled(
  kind: IntegrationKind,
  env: Record<string, string | undefined> = process.env,
): boolean {
  const raw = env.TAPELOOP_INTEGRATION;
  if (raw === undefined || raw.trim() === "") return false;
  const tokens = raw
    .split(",")
    .map((token) => token.trim())
    .filter((token) => token !== "");
  for (const token of tokens) {
    if (token !== "all" && !(INTEGRATION_KINDS as readonly string[]).includes(token)) {
      throw new Error(
        `TAPELOOP_INTEGRATION: unknown kind "${token}". Use ${INTEGRATION_KINDS.join(", ")} or all.`,
      );
    }
  }
  // Credits cost the user money on a paid plan and a month's allowance on the free one.
  if (kind === "firecrawl") return tokens.includes("firecrawl");
  return tokens.includes("all") || tokens.includes(kind);
}
