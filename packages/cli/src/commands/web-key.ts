// `tapeloop web-key` (ADR 0014): sets the Firecrawl key deep research uses, with hidden input, in
// its own file, ~/.tapeloop/secrets/firecrawl-api-key, readable by its owner only (ADR 0014,
// Amendments, 2026-11-29). The key is never printed; only its first characters and a short hash
// are, so the user can tell which key is set.
import {
  Firecrawl,
  keyFileExposure,
  keyFilePath,
  keyFingerprint,
  keyMigrationMessage,
  loadPins,
  migrateLegacyKey,
  plausibleKey,
  resolveKey,
  tapeloopSettingsPath,
  writeKey,
} from "@tapeloop/shared";

export const WEB_KEY_USAGE = `Usage: tapeloop web-key [--status | --remove]

Sets the Firecrawl API key deep research uses for web search and page reads. You type or paste it
at a hidden prompt; it is saved in ~/.tapeloop/secrets/firecrawl-api-key, readable by you only, and
never shown again, written into a project, logged or given to the model. TapeLoop's agent may not
read that file. FIRECRAWL_API_KEY, when set, is used instead. A free Firecrawl account has 1,000 credits a month; TapeLoop never uses an option that
costs extra and stops each research run at its credit cap (research.creditCap, 150 by default).

  --status   Say whether a key is set and where, and Firecrawl's balance.
  --remove   Remove the key file.`;

export interface WebKeyIO {
  out: (line: string) => void;
  /** Reads one line without echoing it. Undefined when there is no terminal. */
  readHidden?: (prompt: string) => Promise<string | undefined>;
  /**
   * The home directory whose ~/.tapeloop holds the key file. Required, with no default, so a caller
   * (a test above all) never writes the user's real key file by leaving it out.
   */
  home: string;
  env?: Record<string, string | undefined>;
  fetchFn?: typeof fetch;
}

/** Reads a line from the terminal with nothing echoed. */
export function readHiddenLine(prompt: string): Promise<string | undefined> {
  const input = process.stdin;
  if (!input.isTTY) return Promise.resolve(undefined);
  process.stdout.write(prompt);
  return new Promise((resolve) => {
    let value = "";
    let esc: "none" | "esc" | "csi" | "ss3" = "none";
    input.setRawMode(true);
    input.resume();
    input.setEncoding("utf8");
    let finished = false;
    const done = (v: string | undefined) => {
      if (finished) return;
      finished = true;
      try {
        input.setRawMode(false);
      } catch {
        // Terminal may already be closed.
      }
      input.pause();
      input.removeListener("data", onData);
      input.removeListener("end", onEnd);
      input.removeListener("close", onEnd);
      input.removeListener("error", onEnd);
      process.stdout.write("\n");
      resolve(v);
    };
    const onEnd = () => done(undefined);
    const onData = (chunk: string) => {
      for (const ch of chunk) {
        if (esc === "esc") {
          if (ch === "[") esc = "csi";
          else if (ch === "O") esc = "ss3";
          else esc = "none";
          continue;
        }
        if (esc === "csi") {
          const code = ch.charCodeAt(0);
          if (code >= 0x40 && code <= 0x7e) esc = "none";
          continue;
        }
        if (esc === "ss3") {
          esc = "none";
          continue;
        }
        if (ch === "\u001b") {
          esc = "esc";
          continue;
        }
        if (ch === "\r" || ch === "\n") return done(value);
        if (ch === "\u0003" || ch === "\u0004") return done(undefined);
        if (ch === "\u007f" || ch === "\b") value = value.slice(0, -1);
        else if (ch >= " ") value += ch;
      }
    };
    input.on("data", onData);
    input.once("end", onEnd);
    input.once("close", onEnd);
    input.once("error", onEnd);
  });
}

async function balance(key: string, io: WebKeyIO): Promise<string> {
  try {
    const fc = new Firecrawl({
      key,
      baseUrl: loadPins().research.firecrawl.baseUrl,
      ...(io.fetchFn ? { fetchFn: io.fetchFn } : {}),
    });
    const u = await fc.credits();
    return `Firecrawl accepted it: ${u.remaining} credits left this period${u.periodEnd ? `, until ${u.periodEnd.slice(0, 10)}` : ""}.`;
  } catch (err) {
    return `Firecrawl did not accept it or did not answer: ${err instanceof Error ? err.message : String(err)}`;
  }
}

export async function runWebKey(args: string[], io: WebKeyIO): Promise<number> {
  const home = io.home;
  const path = keyFilePath(home);
  if (args.includes("-h") || args.includes("--help")) {
    io.out(WEB_KEY_USAGE);
    return 0;
  }
  const unknown = args.filter((a) => a !== "--status" && a !== "--remove");
  if (unknown.length > 0) {
    io.out(`Unknown option: ${unknown.join(" ")}\n\n${WEB_KEY_USAGE}`);
    return 2;
  }
  // A key still in tapeloop.json (before 2026-11-29) moves to the key file first.
  const moved = keyMigrationMessage(migrateLegacyKey(home));
  if (moved) io.out(moved.replace(/^tapeloop: /, ""));
  if (args.includes("--remove")) {
    writeKey(undefined, home);
    io.out(`Removed the Firecrawl key (${path}).`);
    if (resolveKey(io.env ?? process.env, home)?.source === "env")
      io.out("FIRECRAWL_API_KEY is still set in this shell's environment, and TapeLoop uses it.");
    return 0;
  }
  if (args.includes("--status")) {
    const k = resolveKey(io.env ?? process.env, home);
    if (!k) {
      io.out(
        "No Firecrawl key: deep research uses the free sources only. Run `tapeloop web-key` to set one.",
      );
      return 0;
    }
    io.out(
      `A Firecrawl key is set in ${k.source === "env" ? "FIRECRAWL_API_KEY" : k.source === "file" ? path : tapeloopSettingsPath(home)} (${keyFingerprint(k.key)}).`,
    );
    const exposed = k.source === "file" ? keyFileExposure(home) : undefined;
    if (exposed) io.out(`But ${exposed}`);
    io.out(await balance(k.key, io));
    return 0;
  }
  const read = io.readHidden ?? readHiddenLine;
  const key = (await read("Firecrawl API key (hidden; Enter to save, Ctrl-C to cancel): "))?.trim();
  if (key === undefined) {
    io.out("No terminal, or cancelled: nothing saved. Run `tapeloop web-key` in a terminal.");
    return 1;
  }
  if (!plausibleKey(key)) {
    io.out("That does not look like a Firecrawl key (it starts with fc-). Nothing saved.");
    return 1;
  }
  writeKey(key, home);
  io.out(`Saved in ${path}, readable by you only (${keyFingerprint(key)}).`);
  io.out(await balance(key, io));
  return 0;
}
