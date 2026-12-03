// The opt-in Firecrawl integration test's key (integration/firecrawl-key.ts): found in the real home
// the global setup recorded, never in the throwaway one, and a reason without the key when there is
// none. Every home here is a throwaway directory with a made-up key; the real one is never read.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { keyFilePath } from "../src/index.ts";
import { tempDir } from "./helpers.ts";
import { cannotRun, firecrawlTestKey } from "./integration/firecrawl-key.ts";

const tmp = tempDir("tapeloop-fc-key-");
afterAll(() => tmp.cleanup());
const FAKE = "fc-NOTAREALKEY0000aaaabbbb";

function home(name: string, key?: string): string {
  const h = join(tmp.path, name);
  mkdirSync(h, { recursive: true });
  if (key !== undefined) {
    mkdirSync(join(h, ".tapeloop", "secrets"), { recursive: true, mode: 0o700 });
    writeFileSync(keyFilePath(h), `${key}\n`, { mode: 0o600 });
  }
  return h;
}

describe("the Firecrawl integration test's key", () => {
  it("is read from the real home's key file, not the throwaway HOME", () => {
    const real = home("real", FAKE);
    const throwaway = home("throwaway");
    expect(firecrawlTestKey({ HOME: throwaway, TAPELOOP_TEST_REAL_HOME: real })).toEqual({
      key: FAKE,
    });
  });

  it("prefers FIRECRAWL_API_KEY, as TapeLoop does", () => {
    const real = home("real-env", "fc-FILEKEY00000000");
    expect(firecrawlTestKey({ TAPELOOP_TEST_REAL_HOME: real, FIRECRAWL_API_KEY: FAKE })).toEqual({
      key: FAKE,
    });
  });

  it("gives the reason when there is no key, naming where it looked", () => {
    const real = home("empty");
    const r = firecrawlTestKey({ TAPELOOP_TEST_REAL_HOME: real });
    expect(r).toEqual({ why: expect.stringContaining(keyFilePath(real)) });
    expect(firecrawlTestKey({})).toEqual({
      why: expect.stringContaining("TAPELOOP_TEST_REAL_HOME"),
    });
  });

  it("refuses a value that is not a Firecrawl key without repeating it", () => {
    const real = home("bad", "sk-SOMEOTHERSECRET123456");
    const r = firecrawlTestKey({ TAPELOOP_TEST_REAL_HOME: real });
    expect("why" in r && r.why).toMatch(/does not look like a Firecrawl key/);
    expect(JSON.stringify(r)).not.toContain("SOMEOTHERSECRET");
    const e = firecrawlTestKey({ TAPELOOP_TEST_REAL_HOME: real, FIRECRAWL_API_KEY: "oops-123" });
    expect(JSON.stringify(e)).not.toContain("oops-123");
    expect(cannotRun("x").message).toMatch(/asked for \(TAPELOOP_INTEGRATION=firecrawl\)/);
  });

  it("the integration test skips only when it was not asked for: asked for, it fails with the reason", () => {
    const src = readFileSync(
      new URL("./integration/research-firecrawl.test.ts", import.meta.url),
      "utf8",
    );
    const skips = [...src.matchAll(/\w+\.skip(If)?\([^)]*\)/g)].map((m) => m[0]);
    expect(skips).toEqual(["describe.skipIf(!on)"]);
    expect(src).toMatch(/throw cannotRun\(/);
    expect(src).not.toMatch(/console\.\w+\([^)]*key/i);
  });
});
