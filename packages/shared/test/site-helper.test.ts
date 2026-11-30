// The network tests' patience (test/integration/site.ts, ADR 0011, Amendments, 2026-11-30): what counts
// as the site's trouble, three tries, and a skip with the reason only for that; nothing here touches
// the network.
import { describe, expect, it } from "vitest";
import { HttpError, type LiveFetch } from "../src/live/sources.ts";
import { orSkip, patientFetch, SiteUnreachable, siteTrouble } from "./integration/site.ts";

const timeout = Object.assign(new Error("The operation was aborted due to timeout"), {
  name: "TimeoutError",
});

describe("a real site's trouble is not TapeLoop's", () => {
  it("counts timeouts, failed connections, 5xx and 429 as the site's, and nothing else", () => {
    expect(siteTrouble(timeout)).toBe(true);
    expect(
      siteTrouble(Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNRESET" } })),
    ).toBe(true);
    expect(siteTrouble(new HttpError(503, "https://tinytapeout.com/chips/"))).toBe(true);
    expect(siteTrouble(new HttpError(429, "https://x"))).toBe(true);
    expect(siteTrouble(new HttpError(404, "https://x"))).toBe(false);
    expect(siteTrouble(new Error("expected 'x' to be 'y'"))).toBe(false);
  });

  it("tries three times with a test's patience, then says which address could not be reached", async () => {
    const seen: number[] = [];
    let calls = 0;
    const flaky: LiveFetch = async (_url, o = {}) => {
      seen.push(o.timeoutMs ?? 0);
      if (++calls < 3) throw timeout;
      return "ok";
    };
    const f = patientFetch(flaky, { waits: [0] });
    expect(await f("https://tinytapeout.com/chips/")).toBe("ok");
    expect(seen).toEqual([30_000, 30_000, 30_000]);
    const down = patientFetch(
      async () => {
        throw timeout;
      },
      { waits: [0] },
    );
    await expect(down("https://app.tinytapeout.com/api/shuttles")).rejects.toBeInstanceOf(
      SiteUnreachable,
    );
    expect(down.troubles[0]?.message).toContain(
      "https://app.tinytapeout.com/api/shuttles could not be reached after 3 tries",
    );
    // A 404 is an answer: no retry, and it fails the test.
    let n = 0;
    const missing = patientFetch(
      async (url) => {
        n++;
        throw new HttpError(404, url);
      },
      { waits: [0] },
    );
    await expect(missing("https://x")).rejects.toBeInstanceOf(HttpError);
    expect(n).toBe(1);
  });

  it("skips only for the site's trouble; an assertion still fails", async () => {
    const notes: string[] = [];
    const ctx = {
      skip: (note?: string) => {
        notes.push(note ?? "");
        throw new Error("skipped");
      },
    } as never;
    await expect(
      orSkip(ctx, async () => {
        throw new SiteUnreachable("https://x", "timeout");
      }),
    ).rejects.toThrow("skipped");
    expect(notes[0]).toContain("skipped, the site did not answer: https://x could not be reached");
    await expect(
      orSkip(ctx, async () => {
        throw new Error("expected 1 to be 2");
      }),
    ).rejects.toThrow("expected 1 to be 2");
    expect(notes).toHaveLength(1);
  });
});
