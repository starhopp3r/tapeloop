// Network tests that reach a real site (ADR 0011, Amendments, 2026-11-30). A site that is down or slow
// says nothing about TapeLoop, and must not fail a test or block a release; a site that answers with
// something TapeLoop does not understand must. So each request gets a test's patience (30 s, not the
// startup's 4 s, and three tries), and only when the site still cannot be reached does the test skip,
// saying which address and why. An assertion on what the site answered still fails as before.
import type { TestContext } from "vitest";
import { HttpError, httpFetch, type LiveFetch } from "../../src/live/sources.ts";

/** The site, not TapeLoop: a timeout, a connection that failed, a 5xx or a 429. */
export function siteTrouble(err: unknown): boolean {
  if (err instanceof SiteUnreachable) return true;
  if (err instanceof HttpError) return err.status >= 500 || err.status === 429;
  if (!(err instanceof Error)) return false;
  if (err.name === "TimeoutError" || err.name === "AbortError") return true;
  const code =
    (err as { cause?: { code?: string } }).cause?.code ?? (err as { code?: string }).code ?? "";
  if (/^(ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|EPIPE|UND_ERR_\w+)$/.test(code))
    return true;
  return err instanceof TypeError && /fetch failed/.test(err.message);
}

export class SiteUnreachable extends Error {
  readonly url: string;
  readonly why: string;
  constructor(url: string, why: string) {
    super(`${url} could not be reached after 3 tries: ${why}`);
    this.url = url;
    this.why = why;
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A fetch with a test's patience; site trouble after three tries throws SiteUnreachable. */
export function patientFetch(
  inner: LiveFetch = httpFetch,
  o: { tries?: number; timeoutMs?: number; waits?: number[] } = {},
): LiveFetch & { troubles: SiteUnreachable[] } {
  const troubles: SiteUnreachable[] = [];
  const tries = o.tries ?? 3;
  const waits = o.waits ?? [2_000, 5_000];
  const f = (async (url, options = {}) => {
    let last: unknown;
    for (let i = 0; i < tries; i++) {
      try {
        return await inner(url, { ...options, timeoutMs: o.timeoutMs ?? 30_000 });
      } catch (err) {
        if (!siteTrouble(err)) throw err;
        last = err;
        if (i < tries - 1) await sleep(waits[i] ?? waits.at(-1) ?? 0);
      }
    }
    const e = new SiteUnreachable(url, last instanceof Error ? last.message : String(last));
    troubles.push(e);
    throw e;
  }) as LiveFetch & { troubles: SiteUnreachable[] };
  f.troubles = troubles;
  return f;
}

/** Runs `fn`; when a site could not be reached, the test is skipped with the reason instead. */
export async function orSkip<T>(ctx: TestContext, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (siteTrouble(err))
      ctx.skip(
        `skipped, the site did not answer: ${err instanceof Error ? err.message : String(err)}`,
      );
    throw err;
  }
}

/** After a call that swallows failures (refreshSources): skip when every failure was the site's. */
export function skipIfOnlySiteTrouble(
  ctx: TestContext,
  f: { troubles: SiteUnreachable[] },
  failed: readonly unknown[],
): void {
  if (failed.length > 0 && failed.length <= f.troubles.length)
    ctx.skip(`skipped, a site did not answer: ${f.troubles.map((t) => t.message).join("; ")}`);
}
