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

  describe("template pins", () => {
    const pin = {
      commit: "0123456789abcdef0123456789abcdef01234567",
      shuttle: "ttsky26d",
      pdk: "sky130A",
      librelane: "3.0.14",
      verified: "2026-01-01",
    };
    const withPin = (p: Record<string, unknown>) => ({ ...valid, templates: { sky: p } });

    it("pins every template in data/versions.json with a full commit", () => {
      const json = JSON.parse(
        readFileSync(new URL("../../../data/versions.json", import.meta.url), "utf8"),
      );
      const pins = parsePins(json);
      expect(Object.keys(pins.templates).sort()).toEqual(["gf", "ihp", "sky", "sky-analog"]);
    });

    it("accepts a development LibreLane release", () => {
      expect(parsePins(withPin({ ...pin, librelane: "3.1.0.dev4" })).templates.sky?.librelane).toBe(
        "3.1.0.dev4",
      );
    });

    it("accepts null LibreLane for a template whose action installs none", () => {
      expect(parsePins(withPin({ ...pin, librelane: null })).templates.sky?.librelane).toBeNull();
    });

    it("rejects a LibreLane range", () => {
      expect(() => parsePins(withPin({ ...pin, librelane: "^3.0" }))).toThrow(/librelane/);
    });

    it("rejects a short template commit", () => {
      expect(() => parsePins(withPin({ ...pin, commit: "4b1204a" }))).toThrow(
        /pins\.templates\.sky\.commit/,
      );
    });

    it("requires the shuttle and PDK", () => {
      const { shuttle: _s, ...noShuttle } = pin;
      expect(() => parsePins(withPin(noShuttle))).toThrow(/shuttle/);
      expect(() => parsePins(withPin({ ...pin, pdk: "" }))).toThrow(/pdk/);
    });
  });
});
