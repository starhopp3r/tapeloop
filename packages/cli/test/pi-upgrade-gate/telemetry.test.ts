// What Pi sends about itself. Until 1.6.1 Pi reported installs to pi.dev from interactive mode on
// first launch unless PI_TELEMETRY was off, and the launcher kept it off unless
// ~/.tapeloop/tapeloop.json had "telemetry": true. Pi 1.7.0 removed install telemetry (CHANGELOG,
// "Removed install telemetry") and now always attributes provider requests to Pi with a few
// headers; TapeLoop removes them unless the user opted in (ADR 0001, Amendments, 2026-12-04).
// These runs use the TUI in a fresh HOME and record every HTTP request.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PI_ATTRIBUTION_HEADERS } from "@tapeloop/shared";
import { describe, expect, it } from "vitest";
import {
  BANNER_DRAWN,
  makeSandbox,
  REPO_ROOT,
  readLines,
  runLauncher,
  type Sandbox,
} from "../helpers.ts";
import { PtySession } from "../pty.ts";

const PI_DEV = "https://pi.dev/";

async function firstLaunch(sb: Sandbox, extraEnv: Record<string, string> = {}): Promise<string[]> {
  const tui = new PtySession(sb, [], extraEnv);
  try {
    await tui.waitForMatch(BANNER_DRAWN);
    await new Promise((r) => setTimeout(r, 1_000));
  } finally {
    await tui.quit();
  }
  // Pi records the version on first launch, where 1.6.1 reported the install.
  const settings = JSON.parse(
    readFileSync(join(sb.home, ".tapeloop/agent/settings.json"), "utf8"),
  ) as { lastChangelogVersion?: string };
  expect(settings.lastChangelogVersion).toBeDefined();
  return readLines(sb.fetchLog);
}

const dist = (pkg: string, file: string) =>
  readFileSync(join(REPO_ROOT, "node_modules/@earendil-works", pkg, "dist", file), "utf8");

describe("telemetry", () => {
  it("a default run sends nothing to pi.dev", async () => {
    const sb = makeSandbox();
    try {
      const requests = await firstLaunch(sb);
      expect(requests.filter((u) => u.startsWith(PI_DEV))).toEqual([]);
    } finally {
      sb.cleanup();
    }
  });

  it("PI_TELEMETRY=1 inherited from the user's shell sends nothing either", async () => {
    const sb = makeSandbox();
    try {
      const requests = await firstLaunch(sb, { PI_TELEMETRY: "1" });
      expect(requests.filter((u) => u.startsWith(PI_DEV))).toEqual([]);
    } finally {
      sb.cleanup();
    }
  });

  it("Pi has no install report left for the old opt-in to turn on", () => {
    expect(dist("pi-coding-agent", "modes/interactive/interactive-mode.js")).not.toContain(
      "report-install",
    );
    expect(dist("pi-coding-agent", "core/settings-manager.js")).not.toContain(
      "enableInstallTelemetry",
    );
  });

  it("Pi's attribution headers are the ones TapeLoop removes", () => {
    // getAttributionHeaders in pi-ai: every header it can add is in PI_ATTRIBUTION_HEADERS, so a
    // new one fails here before it reaches a provider with the user's opt-in unasked.
    const identity = dist("pi-ai", "utils/identity.js");
    const body = identity.slice(
      identity.indexOf("export function getAttributionHeaders"),
      identity.indexOf("\n}\n", identity.indexOf("export function getAttributionHeaders")),
    );
    const names = [...body.matchAll(/"([A-Za-z-]+)":/g)].map((m) => m[1]);
    expect(new Set(names)).toEqual(new Set(PI_ATTRIBUTION_HEADERS));
    // Identity headers sit below request headers, and a null request header removes one.
    expect(identity).toContain("null` request headers remove them");
    // The coding agent always attributes, and runs before_provider_headers on every request.
    expect(dist("pi-coding-agent", "core/client-identity.js")).toContain(
      "attribution: PI_ATTRIBUTION",
    );
    expect(dist("pi-coding-agent", "core/sdk.js")).toContain(
      'headerRunner?.hasHandlers("before_provider_headers")',
    );
  });

  // A real request through Pi's providers, answered by the test's fetch recorder: the header names
  // reach it exactly as they would reach OpenRouter. Both of OpenRouter's request kinds are used.
  const MODELS = [
    ["OpenAI-compatible", "~deepseek/deepseek-flash-latest"],
    ["Anthropic-compatible", "~anthropic/claude-haiku-latest"],
  ] as const;
  const attribution = PI_ATTRIBUTION_HEADERS.map((h) => h.toLowerCase());

  async function headersSent(model: string, optIn: boolean): Promise<string[]> {
    const sb = makeSandbox();
    try {
      if (optIn) {
        mkdirSync(join(sb.home, ".tapeloop"), { recursive: true });
        writeFileSync(join(sb.home, ".tapeloop/tapeloop.json"), '{ "telemetry": true }\n');
      }
      const log = join(sb.root, "headers.log");
      await runLauncher(sb, ["-p", "hello", "--provider", "openrouter", "--model", model], {
        OPENROUTER_API_KEY: "test-key",
        TAPELOOP_TEST_HEADER_LOG: log,
      });
      const lines = readLines(log);
      expect(lines.length, "a request reached openrouter.ai").toBeGreaterThan(0);
      return JSON.parse(lines[0] as string) as string[];
    } finally {
      sb.cleanup();
    }
  }

  it.each(MODELS)("a default run sends no attribution header (%s)", async (_kind, model) => {
    const sent = await headersSent(model, false);
    expect(sent.filter((h) => attribution.includes(h))).toEqual([]);
  });

  it.each(MODELS)(
    "control: opting in through tapeloop.json lets Pi attribute the request (%s)",
    async (_kind, model) => {
      const sent = await headersSent(model, true);
      expect(sent).toEqual(expect.arrayContaining(["http-referer", "x-openrouter-title"]));
    },
  );
});
