// `tapeloop web-key` (ADR 0014): the key is read without echo, saved owner-only, never printed.
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { route } from "../../src/args.ts";
import { runWebKey } from "../../src/commands/web-key.ts";

const KEY = "fc-TESTKEY0000aaaabbbbccccdddd";

describe("tapeloop web-key", () => {
  let dir: string;
  let path: string;
  let lines: string[];
  const fetchFn = (async () =>
    new Response(JSON.stringify({ success: true, data: { remainingCredits: 990 } }), {
      status: 200,
    })) as unknown as typeof fetch;
  const io = (over: Record<string, unknown> = {}) => ({
    out: (l: string) => lines.push(l),
    settingsPath: path,
    env: {},
    fetchFn,
    ...over,
  });
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "tapeloop-webkey-"));
    path = join(dir, "tapeloop.json");
    lines = [];
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("is TapeLoop's own command, not Pi's", () => {
    expect(route(["web-key", "--status"])).toEqual({ kind: "web-key", args: ["--status"] });
  });

  it("saves the key from the hidden prompt, owner-only, keeping other settings, and never prints it", async () => {
    writeFileSync(path, JSON.stringify({ subagents: { maxConcurrent: 3 } }), { mode: 0o644 });
    expect(await runWebKey([], io({ readHidden: async () => `  ${KEY}  ` }))).toBe(0);
    expect(statSync(path).mode & 0o777).toBe(0o600);
    const saved = JSON.parse(readFileSync(path, "utf8"));
    expect(saved).toEqual({ subagents: { maxConcurrent: 3 }, firecrawl: { apiKey: KEY } });
    expect(lines.join("\n")).not.toContain(KEY);
    expect(lines.join("\n")).toContain("990 credits left");
  });

  it("refuses something that is not a Firecrawl key, and a missing terminal", async () => {
    expect(await runWebKey([], io({ readHidden: async () => "sk-other" }))).toBe(1);
    expect(await runWebKey([], io({ readHidden: async () => undefined }))).toBe(1);
    expect(lines.join("\n")).toContain("Nothing saved");
  });

  it("says whether a key is set, where, and the balance; removes it", async () => {
    await runWebKey(["--status"], io());
    expect(lines.at(-1)).toContain("No Firecrawl key");
    await runWebKey([], io({ readHidden: async () => KEY }));
    lines = [];
    await runWebKey(["--status"], io());
    expect(lines[0]).toMatch(/A Firecrawl key is set in .*tapeloop\.json \(fc-…[0-9a-f]{8}\)/);
    expect(lines.join("\n")).not.toContain(KEY);
    await runWebKey(["--remove"], io());
    expect(JSON.parse(readFileSync(path, "utf8")).firecrawl).toBeUndefined();
  });
});
