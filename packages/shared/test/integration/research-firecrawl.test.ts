// Firecrawl with the real key (ADR 0014): TAPELOOP_INTEGRATION=firecrawl, never part of `all`. It
// spends at most 10 credits (4 as written): one search (2), one page (1) and one raw PDF (1), and
// reads the balance before and after, which is free. Tests run in a throwaway home, so the key comes
// from FIRECRAWL_API_KEY or the real home's key file (firecrawl-key.ts); it stays in this process's
// memory and is never printed. Asked for and unable to run, the test fails with the reason: it never
// skips quietly.
import { describe, expect, it } from "vitest";
import {
  CREDIT_COST,
  Firecrawl,
  integrationEnabled,
  loadPins,
  SEARCH_LIMIT,
} from "../../src/index.ts";
import { cannotRun, firecrawlTestKey } from "./firecrawl-key.ts";

const on = integrationEnabled("firecrawl");
const found = on ? firecrawlTestKey(process.env) : undefined;

describe.skipIf(!on)("Firecrawl, for real, at most 10 credits", () => {
  const spent: number[] = [];

  it("searches, reads a page, fetches a PDF unparsed, and costs what TapeLoop expects", async () => {
    if (!found || "why" in found) throw cannotRun(found?.why ?? "no key was looked for.");
    const fc = new Firecrawl({ key: found.key, baseUrl: loadPins().research.firecrawl.baseUrl });
    const before = await fc.credits();
    expect(before.remaining, "the account needs more than 10 credits left").toBeGreaterThan(10);
    const s = await fc.search("UART transmitter Tiny Tapeout");
    expect(s.hits.length).toBeGreaterThan(0);
    expect(s.hits.length).toBeLessThanOrEqual(SEARCH_LIMIT);
    expect(s.credits).toBe(CREDIT_COST.search(SEARCH_LIMIT));
    spent.push(s.credits);
    const p = await fc.page("https://example.com/");
    expect(p.markdown).toContain("for use in documentation examples");
    spent.push(p.credits);
    const r = await fc.raw(
      "https://www.w3.org/WAI/ER/tests/xhtml/testfiles/resources/pdf/dummy.pdf",
    );
    expect(r.bytes.subarray(0, 4).toString("latin1")).toBe("%PDF");
    spent.push(r.credits);
    const total = spent.reduce((a, b) => a + b, 0);
    expect(total).toBeLessThanOrEqual(10);
    const after = await fc.credits();
    // Firecrawl may settle a little later; never more than this test spent.
    expect(before.remaining - after.remaining).toBeLessThanOrEqual(10);
    console.log(
      `Firecrawl integration: ${total} credits by TapeLoop's count (search ${spent[0]}, page ${spent[1]}, raw PDF ${spent[2]}); balance ${before.remaining} -> ${after.remaining}.`,
    );
  }, 180_000);
});
