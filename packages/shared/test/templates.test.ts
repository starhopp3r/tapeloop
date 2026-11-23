import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseTemplateRegistry } from "../src/templates.ts";

const entry = {
  id: "sky",
  title: "SkyWater 130, digital Verilog",
  repository: "https://github.com/TinyTapeout/ttsky-verilog-template",
  flow: "digital",
};

describe("parseTemplateRegistry", () => {
  it("accepts the repository's data/templates.json", () => {
    const json = JSON.parse(
      readFileSync(new URL("../../../data/templates.json", import.meta.url), "utf8"),
    );
    const ids = parseTemplateRegistry(json).map((t) => t.id);
    expect(ids).toEqual(["ihp", "sky", "sky-analog", "gf"]);
  });

  it("rejects duplicate ids", () => {
    expect(() => parseTemplateRegistry([entry, entry])).toThrow(/duplicated/);
  });

  it("rejects a non-GitHub repository", () => {
    expect(() =>
      parseTemplateRegistry([{ ...entry, repository: "https://example.com/x/y" }]),
    ).toThrow(/repository/);
  });

  it("rejects an unknown flow", () => {
    expect(() => parseTemplateRegistry([{ ...entry, flow: "mixed" }])).toThrow(/flow/);
  });

  it("rejects a non-array registry", () => {
    expect(() => parseTemplateRegistry({})).toThrow(/array/);
  });
});
