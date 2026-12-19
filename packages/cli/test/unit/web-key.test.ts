// `tapeloop web-key` (ADR 0014, Amendments, 2026-11-29): the key is read without echo, saved in its
// own file (0600 in a 0700 directory), never printed; a key in tapeloop.json moves there first.
// Every test runs in a throwaway home directory: never the user's.
import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { route } from "../../src/args.ts";
import { readHiddenLine, runWebKey } from "../../src/commands/web-key.ts";

const KEY = "fc-TESTKEY0000aaaabbbbccccdddd";

describe("tapeloop web-key", () => {
  let home: string;
  let keyFile: string;
  let settings: string;
  let lines: string[];
  const fetchFn = (async () =>
    new Response(JSON.stringify({ success: true, data: { remainingCredits: 990 } }), {
      status: 200,
    })) as unknown as typeof fetch;
  const io = (over: Record<string, unknown> = {}) => ({
    out: (l: string) => lines.push(l),
    home,
    env: {},
    fetchFn,
    ...over,
  });
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "tapeloop-webkey-"));
    expect(home).not.toBe(homedir());
    mkdirSync(join(home, ".tapeloop"));
    keyFile = join(home, ".tapeloop", "secrets", "firecrawl-api-key");
    settings = join(home, ".tapeloop", "tapeloop.json");
    lines = [];
  });
  afterEach(() => rmSync(home, { recursive: true, force: true }));

  it("is TapeLoop's own command, not Pi's", () => {
    expect(route(["web-key", "--status"])).toEqual({ kind: "web-key", args: ["--status"] });
  });

  it("saves the key from the hidden prompt in its own file, owner-only, and never prints it", async () => {
    writeFileSync(settings, JSON.stringify({ subagents: { maxConcurrent: 3 } }), { mode: 0o644 });
    expect(await runWebKey([], io({ readHidden: async () => `  ${KEY}  ` }))).toBe(0);
    expect(readFileSync(keyFile, "utf8")).toBe(`${KEY}\n`);
    if (process.platform !== "win32") {
      expect(statSync(keyFile).mode & 0o777).toBe(0o600);
      expect(statSync(join(home, ".tapeloop", "secrets")).mode & 0o777).toBe(0o700);
    }
    // The settings file is not touched.
    expect(JSON.parse(readFileSync(settings, "utf8"))).toEqual({ subagents: { maxConcurrent: 3 } });
    if (process.platform !== "win32") expect(statSync(settings).mode & 0o777).toBe(0o644);
    expect(lines.join("\n")).not.toContain(KEY);
    expect(lines.join("\n")).toContain(`Saved in ${keyFile}`);
    expect(lines.join("\n")).toContain("990 credits left");
  });

  it("moves a key found in tapeloop.json to the key file first, keeping every other setting", async () => {
    writeFileSync(settings, JSON.stringify({ ui: { exit: "keep" }, firecrawl: { apiKey: KEY } }), {
      mode: 0o600,
    });
    expect(await runWebKey(["--status"], io())).toBe(0);
    expect(readFileSync(keyFile, "utf8")).toBe(`${KEY}\n`);
    expect(JSON.parse(readFileSync(settings, "utf8"))).toEqual({ ui: { exit: "keep" } });
    if (process.platform !== "win32") expect(statSync(settings).mode & 0o777).toBe(0o600);
    const text = lines.join("\n");
    expect(text).toContain("moved the Firecrawl key");
    expect(text).toMatch(
      /A Firecrawl key is set in .*secrets[\\/]firecrawl-api-key \(fc-…[0-9a-f]{8}\)/,
    );
    expect(text).not.toContain(KEY);
  });

  it("refuses something that is not a Firecrawl key, and a missing terminal", async () => {
    expect(await runWebKey([], io({ readHidden: async () => "sk-other" }))).toBe(1);
    expect(await runWebKey([], io({ readHidden: async () => undefined }))).toBe(1);
    expect(lines.join("\n")).toContain("Nothing saved");
  });

  it("says whether a key is set, where, and the balance; warns when the file is readable by others; removes it", async () => {
    await runWebKey(["--status"], io());
    expect(lines.at(-1)).toContain("No Firecrawl key");
    await runWebKey([], io({ readHidden: async () => KEY }));
    lines = [];
    await runWebKey(["--status"], io());
    expect(lines[0]).toMatch(/A Firecrawl key is set in .*firecrawl-api-key \(fc-…[0-9a-f]{8}\)/);
    expect(lines.join("\n")).not.toContain(KEY);
    if (process.platform !== "win32") {
      const { chmodSync } = await import("node:fs");
      chmodSync(keyFile, 0o644);
      lines = [];
      await runWebKey(["--status"], io());
      expect(lines.join("\n")).toContain(`chmod 600 ${keyFile}`);
    }
    await runWebKey(["--remove"], io());
    expect(() => statSync(keyFile)).toThrow();
  });

  it("says a key from FIRECRAWL_API_KEY is used, and that removing the file leaves it", async () => {
    await runWebKey(["--status"], io({ env: { FIRECRAWL_API_KEY: KEY } }));
    expect(lines[0]).toContain("set in FIRECRAWL_API_KEY");
    await runWebKey(["--remove"], io({ env: { FIRECRAWL_API_KEY: KEY } }));
    expect(lines.join("\n")).toContain("FIRECRAWL_API_KEY is still set");
    expect(lines.join("\n")).not.toContain(KEY);
  });

  it("ignores bracketed paste and arrow-key escape sequences in hidden input", async () => {
    const fakeIn = Object.assign(new EventEmitter(), {
      isTTY: true,
      setRawMode: () => fakeIn,
      resume: () => fakeIn,
      pause: () => fakeIn,
      setEncoding: () => fakeIn,
    });
    const origStdin = Object.getOwnPropertyDescriptor(process, "stdin");
    const writeSpy = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    Object.defineProperty(process, "stdin", { value: fakeIn, configurable: true });
    try {
      const p = readHiddenLine("Key: ");
      fakeIn.emit("data", `\x1b[200~${KEY}\x1b[D\x1b[201~\r`);
      expect(await p).toBe(KEY);
    } finally {
      if (origStdin) Object.defineProperty(process, "stdin", origStdin);
      writeSpy.mockRestore();
    }
  });
});
