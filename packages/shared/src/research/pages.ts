/**
 * Pages that are not sources (ADR 0014, Amendments, 2026-11-30, follow-ups). The run of 2026-11-29
 * counted as reads two "page not found" pages that answered 200, two site index pages (a list of
 * links with a line each) and two GitHub checks pages whose logs had expired or needed a sign-in.
 * Such a page is reported as "Not read", never counts towards the source target, and, when the
 * researcher could not have known (an address that no longer exists, logs gone), costs no step.
 */

export type PageVerdict =
  | { kind: "source" }
  | {
      kind: "not-found" | "expired-log" | "index";
      why: string;
      /** The step is given back: nothing in the page was the researcher's to know. */
      refund: boolean;
      /** For an index page, its links as leads. */
      links?: string[];
    };

/** A Markdown link (Firecrawl's pages), or "text [address]" (a page TapeLoop read directly). */
const LINK = /\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)|\[(https?:\/\/[^\]\s]+)\]/g;

function words(s: string): number {
  return s.split(/\s+/).filter((w) => /[A-Za-z0-9]/.test(w)).length;
}

/** What a page read through Firecrawl or directly is: a source, or one of the pages that are not. */
export function pageVerdict(url: string, text: string, title = ""): PageVerdict {
  const t = text.slice(0, 20_000);
  const plain = t.replace(LINK, " ").replace(/!\[[^\]]*\]\([^)]*\)/g, " ");
  const n = words(plain);
  // A page that says it does not exist, answered with 200 (tinytapeout.com: "Woops. Looks like this
  // page doesn't exist"; GitHub: "Page not found").
  if (
    n < 300 &&
    (/\b(page|file|repository)\s+(doesn['’]t|does not)\s+exist\b|\bpage not found\b|\b404\b.{0,40}\bnot found\b|^#\s*(error|not found|404)\s*$/im.test(
      `${title}\n${t}`,
    ) ||
      /^(404|not found|page not found)\b/i.test(title.trim()))
  )
    return {
      kind: "not-found",
      why: "the page says it does not exist (a 'page not found' page)",
      refund: true,
    };
  // A CI page whose logs are gone or hidden behind a sign-in: nothing on it is the run's result.
  if (
    /github\.com\/[^/]+\/[^/]+\/(actions|commit\/[0-9a-f]+\/checks|runs|pull\/\d+\/checks)/.test(
      url,
    ) &&
    (/logs? (for this (run|job) )?(have|has) expired|logs? .{0,40}no longer available/i.test(t) ||
      (/sign in for the full log view/i.test(t) && n < 400))
  )
    return {
      kind: "expired-log",
      why: /expired|no longer available/i.test(t)
        ? "the run's logs have expired: the page holds no result"
        : "the run's logs need a GitHub sign-in: the page holds no result",
      refund: true,
    };
  // A site's index: a list of links with a line each and little else.
  const links = [...t.matchAll(LINK)].map((m) => (m[2] ?? m[3]) as string);
  const distinct = [...new Set(links.map((l) => l.replace(/#.*$/, "")))];
  // GitHub's repository pages list files as links beside a README that is often the source itself
  // (tt-demo-pcb's, read on 2026-11-29), so they are never taken for an index.
  if (
    !/^https:\/\/(www\.)?github\.com\//.test(url) &&
    distinct.length >= 6 &&
    n < 250 &&
    n / distinct.length < 12
  )
    return {
      kind: "index",
      why: `it is a site index (${distinct.length} links with a line each), not a source`,
      refund: false,
      links: distinct.slice(0, 40),
    };
  return { kind: "source" };
}
