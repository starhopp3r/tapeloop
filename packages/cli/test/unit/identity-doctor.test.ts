import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { compareVersions, doctorChecks } from "../../src/commands/doctor.ts";
import { versionLine } from "../../src/commands/version.ts";
import { writeIdentity } from "../../src/identity.ts";

describe("writeIdentity", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "tapeloop-identity-"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("writes Pi's name and version with TapeLoop's piConfig, per Pi version", () => {
    const out = writeIdentity(dir, { name: "@example/pi", version: "9.8.7" });
    expect(out).toBe(join(dir, "pi-identity", "9.8.7"));
    expect(JSON.parse(readFileSync(join(out, "package.json"), "utf8"))).toEqual({
      name: "@example/pi",
      version: "9.8.7",
      piConfig: { name: "tapeloop", configDir: ".tapeloop" },
    });
  });

  it("does not rewrite an identical file", async () => {
    const out = writeIdentity(dir, { name: "p", version: "1.0.0" });
    const first = statSync(join(out, "package.json")).mtimeMs;
    await new Promise((r) => setTimeout(r, 20));
    writeIdentity(dir, { name: "p", version: "1.0.0" });
    expect(statSync(join(out, "package.json")).mtimeMs).toBe(first);
  });
});

describe("doctor", () => {
  it("compares versions numerically", () => {
    expect(compareVersions("v22.19.0", "22.19.0")).toBe(0);
    expect(compareVersions("v22.9.0", "22.19.0")).toBe(-1);
    expect(compareVersions("v26.0.0", "22.19.0")).toBe(1);
    expect(compareVersions("22.19.0-rc.1", "22.19.0")).toBe(0);
  });

  it("fails the Node check below the engines minimum", () => {
    const node = doctorChecks("v20.0.0").find((c) => c.name === "Node");
    expect(node?.ok).toBe(false);
  });

  it("passes the Pi check when the installed Pi matches the pin", () => {
    expect(doctorChecks().find((c) => c.name === "Pi")?.ok).toBe(true);
  });
});

describe("versionLine", () => {
  it("names TapeLoop and Pi", () => {
    expect(versionLine()).toMatch(/^tapeloop \S+ \(pi \S+\)$/);
  });
});
