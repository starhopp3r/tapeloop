/**
 * Firecrawl's REST API, called directly (ADR 0014): /search, /scrape and /team/credit-usage at the
 * version pinned in data/versions.json (research.firecrawl). Not the MCP server, the agent endpoint
 * or the research features.
 *
 * Costs, from docs.firecrawl.dev/billing (read 2026-11-29): a search is "2 credits / 10 results",
 * rounded up, and TapeLoop asks for 5 results without scraping them; a scrape is 1 credit a page, and
 * "When an empty array is passed [to parsers], the PDF file is returned in base64 encoding with a flat
 * rate of 1 credit for the entire PDF". TapeLoop never asks for an option that costs extra: no JSON,
 * summary, question, highlights format, prompt-injection check, PII redaction, zero data retention or
 * lockdown, and never a crawl, map, batch, interact or agent call. Documents are never parsed by
 * Firecrawl: a document's bytes come back raw and LiteParse reads them on this machine.
 *
 * The key goes in the Authorization header and nowhere else: never in a URL, a log, an error or a
 * result.
 */
import {
  acquireSlot,
  clearExhausted,
  type LimiterOptions,
  markExhausted,
  pauseAll,
} from "./budget.js";

export type FetchFn = typeof fetch;

/** Credits each call costs, from Firecrawl's billing page; the ledger reserves these. */
export const CREDIT_COST = {
  /** 2 credits per 10 results, rounded up: 5 results cost 2. */
  search: (limit: number) => 2 * Math.ceil(limit / 10),
  page: 1,
  raw: 1,
} as const;

/** Results per search (the owner's rule, ADR 0014). */
export const SEARCH_LIMIT = 5;

export type FirecrawlErrorKind =
  | "auth"
  | "credits"
  | "rate"
  | "blocked"
  | "timeout"
  | "server"
  | "network"
  | "other";

export class FirecrawlError extends Error {
  readonly kind: FirecrawlErrorKind;
  readonly status: number | undefined;
  constructor(kind: FirecrawlErrorKind, message: string, status?: number) {
    super(message);
    this.kind = kind;
    this.status = status;
  }
}

export interface SearchHit {
  title: string;
  url: string;
  description: string;
}

export interface SearchResult {
  hits: SearchHit[];
  credits: number;
}

export interface PageResult {
  markdown: string;
  title?: string;
  url: string;
  statusCode?: number;
  contentType?: string;
  credits: number;
}

export interface RawResult {
  bytes: Buffer;
  contentType?: string;
  url: string;
  statusCode?: number;
  credits: number;
}

export interface CreditUsage {
  remaining: number;
  plan?: number;
  periodEnd?: string;
}

export interface FirecrawlOptions {
  key: string;
  baseUrl: string;
  fetchFn?: FetchFn;
  /** The shared limiter; omitted in tests that only check requests. */
  limiter?: LimiterOptions;
  timeoutMs?: number;
}

/** Text that must never reach a model or a log: the key, wherever an error echoes it. */
export function scrub(text: string, key: string): string {
  return key ? text.split(key).join("[key]") : text;
}

function retryAfterSeconds(h: Headers): number {
  const v = h.get("retry-after");
  const n = v ? Number(v) : Number.NaN;
  if (Number.isFinite(n)) return Math.min(300, Math.max(1, Math.ceil(n)));
  const d = v ? Date.parse(v) : Number.NaN;
  return Number.isFinite(d) ? Math.min(300, Math.max(1, Math.ceil((d - Date.now()) / 1000))) : 10;
}

function waitMs(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error("cancelled"));
    const t = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(new Error("cancelled"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function str(v: unknown): string | undefined {
  return typeof v === "string" ? v : undefined;
}

export class Firecrawl {
  private readonly fetchFn: FetchFn;
  private readonly o: FirecrawlOptions;
  constructor(o: FirecrawlOptions) {
    this.o = o;
    this.fetchFn = o.fetchFn ?? fetch;
  }

  /** One request under the shared limits, retried after a 429 or a 5xx at most twice. */
  private async call(
    method: "GET" | "POST",
    path: string,
    body: unknown,
    signal?: AbortSignal,
  ): Promise<Record<string, unknown>> {
    for (let attempt = 0; ; attempt++) {
      const slot = this.o.limiter ? await acquireSlot(this.o.limiter, signal) : undefined;
      let res: Response;
      try {
        const timeout = AbortSignal.timeout(this.o.timeoutMs ?? 90_000);
        res = await this.fetchFn(`${this.o.baseUrl}${path}`, {
          method,
          headers: {
            Authorization: `Bearer ${this.o.key}`,
            ...(body ? { "Content-Type": "application/json" } : {}),
          },
          ...(body ? { body: JSON.stringify(body) } : {}),
          signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        });
      } catch (err) {
        slot?.release();
        if (signal?.aborted) throw new FirecrawlError("other", "cancelled");
        const msg = scrub(err instanceof Error ? err.message : String(err), this.o.key);
        throw new FirecrawlError(/timeout|abort/i.test(msg) ? "timeout" : "network", msg);
      }
      slot?.release();
      let parsed: unknown;
      let validJson = false;
      try {
        parsed = await res.json();
        validJson = typeof parsed === "object" && parsed !== null && !Array.isArray(parsed);
      } catch (readErr) {
        if (signal?.aborted) throw new FirecrawlError("other", "cancelled");
        const rmsg = readErr instanceof Error ? readErr.message : String(readErr);
        if (/timeout|abort/i.test(rmsg))
          throw new FirecrawlError("timeout", scrub(rmsg, this.o.key));
        // Not JSON; the status says what happened.
      }
      const json = validJson ? (parsed as Record<string, unknown>) : {};
      const err = str(json.error) ?? "";
      if (res.ok && validJson && json.success !== false) {
        if (this.o.limiter) clearExhausted(this.o.limiter.path);
        return json;
      }
      const message = scrub(
        err || (res.ok ? "Firecrawl did not return a JSON object" : `HTTP ${res.status}`),
        this.o.key,
      );
      if (res.status === 401) throw new FirecrawlError("auth", message, 401);
      if (res.status === 402) {
        if (this.o.limiter) markExhausted(this.o.limiter.path);
        throw new FirecrawlError("credits", message, 402);
      }
      if (res.status === 429 || res.status >= 500) {
        const wait = res.status === 429 ? retryAfterSeconds(res.headers) : 2 ** attempt * 2;
        if (res.status === 429 && this.o.limiter) pauseAll(this.o.limiter.path, wait);
        if (attempt < 2) {
          try {
            if (res.status >= 500) {
              const delayMs = this.o.limiter ? wait * 1000 : Math.min(wait, 5) * 10;
              await (this.o.limiter?.sleep ?? waitMs)(delayMs, signal);
            } else if (!this.o.limiter) {
              await waitMs(Math.min(wait, 5) * 10, signal);
            }
          } catch {
            throw new FirecrawlError("other", "cancelled");
          }
          continue;
        }
        throw new FirecrawlError(res.status === 429 ? "rate" : "server", message, res.status);
      }
      if (res.status === 403) throw new FirecrawlError("blocked", message, 403);
      if (res.status === 408) throw new FirecrawlError("timeout", message, 408);
      throw new FirecrawlError("other", message, res.status);
    }
  }

  /** A web search: SEARCH_LIMIT results, nothing scraped. */
  async search(
    query: string,
    o: { category?: "pdf" | "research"; signal?: AbortSignal } = {},
  ): Promise<SearchResult> {
    const json = await this.call(
      "POST",
      "/search",
      {
        query,
        limit: SEARCH_LIMIT,
        sources: [{ type: "web" }],
        ignoreInvalidURLs: true,
        ...(o.category ? { categories: [o.category] } : {}),
      },
      o.signal,
    );
    const data = (json.data ?? {}) as Record<string, unknown>;
    const web = Array.isArray(data.web) ? (data.web as Record<string, unknown>[]) : [];
    return {
      hits: web
        .map((h) => ({
          title: str(h.title) ?? "",
          url: str(h.url) ?? "",
          description: str(h.description) ?? str(h.snippet) ?? "",
        }))
        .filter((h) => /^https?:\/\//.test(h.url)),
      credits:
        typeof json.creditsUsed === "number" ? json.creditsUsed : CREDIT_COST.search(SEARCH_LIMIT),
    };
  }

  /**
   * A page as Markdown. `parsers: []` so a PDF is never parsed here; an image URL gets the image
   * parser (OCR as a one-page document), which Firecrawl bills as a page.
   */
  async page(url: string, o: { image?: boolean; signal?: AbortSignal } = {}): Promise<PageResult> {
    const json = await this.call(
      "POST",
      "/scrape",
      {
        url,
        formats: ["markdown"],
        onlyMainContent: true,
        parsers: o.image ? ["image"] : [],
        removeBase64Images: true,
        blockAds: true,
        timeout: 60_000,
      },
      o.signal,
    );
    const data = (json.data ?? {}) as Record<string, unknown>;
    const meta = (data.metadata ?? {}) as Record<string, unknown>;
    const title = str(meta.title);
    const statusCode = typeof meta.statusCode === "number" ? meta.statusCode : undefined;
    const contentType = str(meta.contentType);
    return {
      markdown: str(data.markdown) ?? "",
      ...(title ? { title } : {}),
      url: str(meta.url) ?? str(meta.sourceURL) ?? url,
      ...(statusCode !== undefined ? { statusCode } : {}),
      ...(contentType ? { contentType } : {}),
      credits: typeof meta.creditsUsed === "number" ? meta.creditsUsed : CREDIT_COST.page,
    };
  }

  /** The original response body, unparsed (`rawBase64` alone, `parsers: []`): a flat 1 credit. */
  async raw(url: string, o: { signal?: AbortSignal } = {}): Promise<RawResult> {
    const json = await this.call(
      "POST",
      "/scrape",
      { url, formats: ["rawBase64"], parsers: [], timeout: 60_000 },
      o.signal,
    );
    const data = (json.data ?? {}) as Record<string, unknown>;
    const meta = (data.metadata ?? {}) as Record<string, unknown>;
    const b64 = str(data.rawBase64);
    if (!b64) throw new FirecrawlError("other", "Firecrawl returned no file");
    const contentType = str(meta.contentType);
    const statusCode = typeof meta.statusCode === "number" ? meta.statusCode : undefined;
    return {
      bytes: Buffer.from(b64, "base64"),
      ...(contentType ? { contentType } : {}),
      url: str(meta.url) ?? url,
      ...(statusCode !== undefined ? { statusCode } : {}),
      credits: typeof meta.creditsUsed === "number" ? meta.creditsUsed : CREDIT_COST.raw,
    };
  }

  /** The team's credits left this period; free (a billing endpoint, not a scrape). */
  async credits(signal?: AbortSignal): Promise<CreditUsage> {
    const json = await this.call("GET", "/team/credit-usage", undefined, signal);
    const d = (json.data ?? {}) as Record<string, unknown>;
    const remaining = typeof d.remainingCredits === "number" ? d.remainingCredits : Number.NaN;
    if (!Number.isFinite(remaining))
      throw new FirecrawlError("other", "Firecrawl did not say how many credits are left");
    const periodEnd = str(d.billingPeriodEnd);
    return {
      remaining,
      ...(typeof d.planCredits === "number" ? { plan: d.planCredits } : {}),
      ...(periodEnd ? { periodEnd } : {}),
    };
  }
}
