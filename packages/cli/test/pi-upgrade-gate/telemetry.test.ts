// Telemetry is off by default: the launcher sets PI_TELEMETRY=0 unless ~/.tapeloop/tapeloop.json
// has "telemetry": true. Pi reports installs from interactive mode on first launch
// (docs/adr/0001-pi-wrapper.md, fact 7), so these runs use the TUI in a fresh HOME.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { makeSandbox, readLines, type Sandbox } from "../helpers.ts";
import { PtySession } from "../pty.ts";

const REPORT = "https://pi.dev/api/report-install";

async function firstLaunch(sb: Sandbox, extraEnv: Record<string, string> = {}): Promise<string[]> {
  const tui = new PtySession(sb, [], extraEnv);
  try {
    await tui.waitForText("TapeLoop  chip design for Tiny Tapeout");
    await new Promise((r) => setTimeout(r, 1_000));
  } finally {
    await tui.quit();
  }
  // Pi records the version at the same point it would report the install.
  const settings = JSON.parse(
    readFileSync(join(sb.home, ".tapeloop/agent/settings.json"), "utf8"),
  ) as { lastChangelogVersion?: string };
  expect(settings.lastChangelogVersion).toBeDefined();
  return readLines(sb.fetchLog);
}

function optIn(sb: Sandbox): void {
  mkdirSync(join(sb.home, ".tapeloop"), { recursive: true });
  writeFileSync(join(sb.home, ".tapeloop/tapeloop.json"), '{ "telemetry": true }\n');
}

describe("telemetry", () => {
  it("a default run attempts no telemetry request", async () => {
    const sb = makeSandbox();
    try {
      const requests = await firstLaunch(sb);
      expect(requests.filter((u) => u.startsWith(REPORT))).toEqual([]);
    } finally {
      sb.cleanup();
    }
  });

  it("PI_TELEMETRY=1 inherited from the user's shell does not turn it on", async () => {
    const sb = makeSandbox();
    try {
      const requests = await firstLaunch(sb, { PI_TELEMETRY: "1" });
      expect(requests.filter((u) => u.startsWith(REPORT))).toEqual([]);
    } finally {
      sb.cleanup();
    }
  });

  it("control: opting in through tapeloop.json lets Pi report the install", async () => {
    const sb = makeSandbox();
    try {
      optIn(sb);
      const requests = await firstLaunch(sb);
      expect(requests.filter((u) => u.startsWith(REPORT)).length).toBe(1);
    } finally {
      sb.cleanup();
    }
  });
});
