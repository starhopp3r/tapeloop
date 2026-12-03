// The key for the opt-in Firecrawl integration test (TAPELOOP_INTEGRATION=firecrawl). Every test runs
// in a throwaway home (scripts/test/home-guard.ts), where `resolveKey()` finds no key, so when the
// test is asked for, the key is read from the real home the global setup recorded: FIRECRAWL_API_KEY
// first, then the key file `tapeloop web-key` writes, then tapeloop.json's old place, in that order,
// as TapeLoop itself reads it. The key stays in this process's memory: it is never printed, logged,
// written, copied, or put in any program's environment. When there is no usable key, the reason
// says where it was looked for, without the key.
import { REAL_HOME_ENV } from "../../../../scripts/test/home-guard.ts";
import { keyFilePath, plausibleKey, resolveKey } from "../../src/index.ts";

export type TestKey = { key: string } | { why: string };

export function firecrawlTestKey(env: Record<string, string | undefined>): TestKey {
  const real = env[REAL_HOME_ENV];
  if (!real)
    return {
      why: `${REAL_HOME_ENV} is not set: run the test through vitest (vitest.config.ts's global setup records the real home).`,
    };
  const found = resolveKey(env, real);
  if (!found)
    return {
      why: `no Firecrawl key: FIRECRAWL_API_KEY is not set and ${keyFilePath(real)} does not exist. Save one with \`tapeloop web-key\`.`,
    };
  if (!plausibleKey(found.key)) {
    const where =
      found.source === "env"
        ? "FIRECRAWL_API_KEY"
        : found.source === "file"
          ? keyFilePath(real)
          : "tapeloop.json's firecrawl.apiKey";
    return { why: `the key in ${where} does not look like a Firecrawl key (fc-…).` };
  }
  return { key: found.key };
}

/** The failure for a test that was asked for and cannot run. */
export function cannotRun(why: string): Error {
  return new Error(
    `The Firecrawl integration test was asked for (TAPELOOP_INTEGRATION=firecrawl) but cannot run: ${why}`,
  );
}
