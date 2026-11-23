import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parsePins } from "../src/pins.ts";

const valid = {
  pi: {
    package: "@example/agent",
    version: "1.2.3",
    tag: "v1.2.3",
    commit: "0123456789abcdef0123456789abcdef01234567",
    integrity: "sha512-AAAA+/==",
    verified: "2026-01-01",
  },
  mattpocockSkills: null,
  templates: {},
};

describe("parsePins", () => {
  it("accepts the repository's data/versions.json", () => {
    const json = JSON.parse(
      readFileSync(new URL("../../../data/versions.json", import.meta.url), "utf8"),
    );
    expect(() => parsePins(json)).not.toThrow();
  });

  it("accepts a valid pins object", () => {
    expect(parsePins(valid).pi.version).toBe("1.2.3");
  });

  it("rejects a version range for Pi", () => {
    expect(() => parsePins({ ...valid, pi: { ...valid.pi, version: "^1.2.3" } })).toThrow(
      /pins\.pi\.version has an invalid format/,
    );
  });

  it("rejects a short commit", () => {
    expect(() => parsePins({ ...valid, pi: { ...valid.pi, commit: "0123abc" } })).toThrow(
      /pins\.pi\.commit/,
    );
  });

  it("rejects a missing integrity hash", () => {
    const { integrity: _omit, ...pi } = valid.pi;
    expect(() => parsePins({ ...valid, pi })).toThrow(/pins\.pi\.integrity/);
  });

  it("validates a skills pin when present", () => {
    expect(() =>
      parsePins({ ...valid, mattpocockSkills: { repository: "x", commit: "bad", verified: "x" } }),
    ).toThrow(/mattpocockSkills\.commit/);
  });

  it("requires templates to be an object", () => {
    expect(() => parsePins({ ...valid, templates: [] })).toThrow(/pins\.templates/);
  });
});
