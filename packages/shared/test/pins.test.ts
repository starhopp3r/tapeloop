import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { loadPins, parsePins } from "../src/pins.ts";

const valid = {
  pi: {
    package: "@example/agent",
    version: "1.2.3",
    tag: "v1.2.3",
    commit: "0123456789abcdef0123456789abcdef01234567",
    integrity: "sha512-AAAA+/==",
    verified: "2026-01-01",
  },
  simulation: {
    image: "ubuntu:24.04@sha256:9c7f200c07e3d4a03e7249d2c16bf66a51120fb876aa2242cf31451412543289",
    iverilog: "12.0-2build2",
    ciGateLevelIverilog: "13.0",
    gateLevel: {
      repository: "https://github.com/TinyTapeout/iverilog",
      tag: "v13.0",
      commit: "dfeee909ed9f20b4870dd93423156c0170c0e1ff",
    },
    verified: "2026-01-01",
  },
  analog: {
    image: "ubuntu:24.04@sha256:9c7f200c07e3d4a03e7249d2c16bf66a51120fb876aa2242cf31451412543289",
    magic: {
      tag: "8.3.568",
      commit: "0ac4d3a46554884c6e764556b63eb843574b4e14",
      nixpkgs: "cee01fe2c16da2d972b56c595d96b53fdd8ecc3f",
    },
    netgen: { tag: "1.5.316", commit: "b76c9a17121f2b93e49889db7114fc6662657411" },
    ngspice: "42+ds-3build1",
    verified: "2026-01-01",
  },
  viewer: { klayout: "0.30.8", verified: "2026-01-01" },
  precheck: {
    nixImage: `nixos/nix:2.19.1@sha256:${"7".repeat(64)}`,
    nixpkgs: { base: "c".repeat(40), klayout: "f".repeat(40) },
    magic: "8.3.568",
    klayout: "0.30.8",
    ttSupportTools: {
      repository: "https://github.com/TinyTapeout/tt-support-tools",
      commit: "2".repeat(40),
    },
    imageSize: "1.5 GB",
    buildSpace: "3 GB",
    verified: "2026-01-01",
  },
  art: { pillow: "13.0.0", verified: "2026-01-01" },
  mattpocockSkills: null,
  templates: {},
};

describe("parsePins", () => {
  it("requires the precheck image's nix image by digest, nixpkgs and tt-support-tools by commit, exact tools, and Pillow", () => {
    expect(parsePins(valid).precheck.magic).toBe("8.3.568");
    expect(parsePins(valid).art.pillow).toBe("13.0.0");
    expect(() =>
      parsePins({ ...valid, precheck: { ...valid.precheck, nixImage: "nixos/nix:2.19.1" } }),
    ).toThrow(/pins\.precheck\.nixImage/);
    expect(() =>
      parsePins({
        ...valid,
        precheck: {
          ...valid.precheck,
          ttSupportTools: { ...valid.precheck.ttSupportTools, commit: "main" },
        },
      }),
    ).toThrow(/ttSupportTools\.commit/);
    expect(() => parsePins({ ...valid, art: { pillow: "13", verified: "2026-01-01" } })).toThrow(
      /pins\.art\.pillow/,
    );
    const { art: _, ...noArt } = valid;
    expect(() => parsePins(noArt)).toThrow(/pins\.art must be an object/);
  });

  it("requires the viewer's KLayout as an exact release", () => {
    expect(parsePins(valid).viewer.klayout).toBe("0.30.8");
    const { viewer: _, ...noViewer } = valid;
    expect(() => parsePins(noViewer)).toThrow(/pins\.viewer must be an object/);
    expect(() =>
      parsePins({ ...valid, viewer: { klayout: "0.30", verified: "2026-01-01" } }),
    ).toThrow(/pins\.viewer\.klayout/);
  });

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

  it("requires the analog image by digest, Magic and netgen by tag and commit, and an exact ngspice", () => {
    const pins = parsePins(valid);
    expect(pins.analog.magic.tag).toBe("8.3.568");
    expect(() =>
      parsePins({ ...valid, analog: { ...valid.analog, image: "ubuntu:24.04" } }),
    ).toThrow(/pins\.analog\.image/);
    expect(() =>
      parsePins({
        ...valid,
        analog: { ...valid.analog, magic: { ...valid.analog.magic, commit: "0ac4d3a" } },
      }),
    ).toThrow(/pins\.analog\.magic\.commit/);
    expect(() =>
      parsePins({
        ...valid,
        analog: { ...valid.analog, netgen: { ...valid.analog.netgen, tag: "1.5" } },
      }),
    ).toThrow(/pins\.analog\.netgen\.tag/);
    const { analog: _a, ...noAnalog } = valid;
    expect(() => parsePins(noAnalog)).toThrow(/pins\.analog must be an object/);
  });

  it("requires the simulation image by digest and an exact Icarus Verilog version", () => {
    expect(parsePins(valid).simulation.iverilog).toBe("12.0-2build2");
    expect(() =>
      parsePins({ ...valid, simulation: { ...valid.simulation, image: "ubuntu:24.04" } }),
    ).toThrow(/pins\.simulation\.image/);
    expect(() => parsePins({ ...valid, simulation: undefined })).toThrow(/pins\.simulation/);
    expect(loadPins().simulation.image).toMatch(/@sha256:[0-9a-f]{64}$/);
  });

  it("requires templates to be an object", () => {
    expect(() => parsePins({ ...valid, templates: [] })).toThrow(/pins\.templates/);
  });

  describe("template pins", () => {
    const pin = {
      commit: "0123456789abcdef0123456789abcdef01234567",
      shuttle: "ttsky26d",
      shuttleCommit: "df73a1e7b52e940423ff55f9354b2b8140d38cb7",
      shuttleStatus: { state: "open", closes: "2026-11-30", checked: "2026-11-25" },
      pdk: "sky130A",
      librelane: "3.0.14",
      verified: "2026-01-01",
    };
    const withPin = (p: Record<string, unknown>) => ({ ...valid, templates: { sky: p } });

    it("reads precheckPdk as a full commit, or null when absent", () => {
      const h = "0536d02d875c8f67dd7cca3902ac457e62f20005";
      expect(parsePins(withPin({ ...pin, precheckPdk: h })).templates.sky?.precheckPdk).toBe(h);
      expect(parsePins(withPin(pin)).templates.sky?.precheckPdk).toBeNull();
      expect(() => parsePins(withPin({ ...pin, precheckPdk: "0536d02" }))).toThrow(/precheckPdk/);
    });

    it("pins precheck's PDK version for every template", () => {
      for (const [id, t] of Object.entries(loadPins().templates)) {
        expect(t.precheckPdk, id).toMatch(/^[0-9a-f]{40}$/);
      }
    });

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

    it("requires the shuttle tag's commit and a shuttle status of a known state", () => {
      const { shuttleCommit: _c, ...noCommit } = pin;
      expect(() => parsePins(withPin(noCommit))).toThrow(/shuttleCommit/);
      expect(() =>
        parsePins(withPin({ ...pin, shuttleStatus: { state: "maybe", checked: "2026-11-25" } })),
      ).toThrow(/state must be one of open, future, closed, unlisted/);
      expect(() =>
        parsePins(withPin({ ...pin, shuttleStatus: { state: "open", checked: "2026-11-25" } })),
      ).toThrow(/closes/);
      expect(() =>
        parsePins(withPin({ ...pin, shuttleStatus: { state: "future", checked: "2026-11-25" } })),
      ).toThrow(/deadline/);
      const future = parsePins(
        withPin({
          ...pin,
          shuttleStatus: { state: "future", deadline: "March 2027", checked: "2026-11-25" },
        }),
      );
      expect(future.templates.sky?.shuttleStatus).toEqual({
        state: "future",
        deadline: "March 2027",
        checked: "2026-11-25",
      });
    });

    it("requires the shuttle and PDK", () => {
      const { shuttle: _s, ...noShuttle } = pin;
      expect(() => parsePins(withPin(noShuttle))).toThrow(/shuttle/);
      expect(() => parsePins(withPin({ ...pin, pdk: "" }))).toThrow(/pdk/);
    });
  });
});
