import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { applyLaunchEnv, applyProcessMarkers } from "../../src/env.ts";
import { readSettings, settingsFile } from "../../src/settings.ts";

describe("readSettings", () => {
  let dir: string;
  const warnings: string[] = [];
  const warn = (m: string) => warnings.push(m);
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "tapeloop-settings-"));
    warnings.length = 0;
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("defaults to telemetry off when the file is missing", () => {
    expect(readSettings(dir, warn)).toEqual({
      telemetry: false,
      startupListing: false,
      exit: "clear",
    });
    expect(warnings).toEqual([]);
  });

  it("opts in only for the literal value true", () => {
    writeFileSync(settingsFile(dir), '{ "telemetry": true }');
    expect(readSettings(dir, warn).telemetry).toBe(true);
    writeFileSync(settingsFile(dir), '{ "telemetry": "yes" }');
    expect(readSettings(dir, warn).telemetry).toBe(false);
  });

  it('reads ui.exit: "keep" only when set to it, "clear" otherwise', () => {
    writeFileSync(settingsFile(dir), '{ "ui": { "exit": "keep" } }');
    expect(readSettings(dir, warn).exit).toBe("keep");
    writeFileSync(settingsFile(dir), '{ "ui": { "exit": "nope" } }');
    expect(readSettings(dir, warn).exit).toBe("clear");
  });

  it("turns the startup listing on only for ui.startupListing set to true", () => {
    writeFileSync(settingsFile(dir), '{ "ui": { "startupListing": true } }');
    expect(readSettings(dir, warn).startupListing).toBe(true);
    writeFileSync(settingsFile(dir), '{ "ui": { "startupListing": "yes" } }');
    expect(readSettings(dir, warn).startupListing).toBe(false);
    writeFileSync(settingsFile(dir), '{ "startupListing": true }');
    expect(readSettings(dir, warn).startupListing).toBe(false);
  });

  it("warns and keeps telemetry off for malformed files", () => {
    writeFileSync(settingsFile(dir), "{ not json");
    expect(readSettings(dir, warn).telemetry).toBe(false);
    writeFileSync(settingsFile(dir), "[true]");
    expect(readSettings(dir, warn).telemetry).toBe(false);
    expect(warnings).toHaveLength(2);
  });
});

describe("launch environment", () => {
  it("turns telemetry and Pi's version check off by default, overriding the user's value", () => {
    const env: Record<string, string | undefined> = { PI_TELEMETRY: "1" };
    applyLaunchEnv(env, { telemetry: false, startupListing: false, exit: "clear" });
    expect(env).toEqual({ PI_TELEMETRY: "0", PI_SKIP_VERSION_CHECK: "1" });
  });

  it("turns telemetry on only when opted in", () => {
    const env: Record<string, string | undefined> = {};
    applyLaunchEnv(env, { telemetry: true, startupListing: false, exit: "clear" });
    expect(env.PI_TELEMETRY).toBe("1");
  });

  it("sets Pi's process markers with TapeLoop's name", () => {
    const env: Record<string, string | undefined> = {};
    applyProcessMarkers(env);
    expect(env).toEqual({ PI_CODING_AGENT: "true", AI_AGENT: "tapeloop" });
  });
});
