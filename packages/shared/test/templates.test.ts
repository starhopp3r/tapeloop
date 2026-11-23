import { readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  joinPins,
  loadTemplates,
  parsePins,
  parseTemplateRegistry,
  pinNames,
  readProjectField,
  readSection,
} from "../src/index.ts";
import { fixtureDir, fixtureFile, fixtureManifest, TEMPLATE_IDS } from "./helpers.ts";

const entry = {
  id: "sky",
  label: "SkyWater 130, digital Verilog",
  pdkFamily: "sky130",
  kind: "digital",
  repository: "https://github.com/TinyTapeout/ttsky-verilog-template",
  summary: "Digital Verilog.",
  placeholderTopModule: "tt_um_example",
  pinout: { ui: 8, uo: 8, uio: 8 },
  tiles: { allowed: ["1x1", "1x2"], default: "1x1" },
  workflows: [
    {
      file: ".github/workflows/gds.yaml",
      name: "gds",
      runsOnPush: true,
      jobs: ["gds", "precheck"],
    },
  ],
  stages: [
    {
      id: "harden",
      label: "Harden",
      local: true,
      ci: { workflow: ".github/workflows/gds.yaml", job: "gds" },
    },
    {
      id: "precheck",
      label: "Precheck",
      local: false,
      ci: { workflow: ".github/workflows/gds.yaml", job: "precheck" },
    },
  ],
  localStagesPending: false,
};

const pin = {
  commit: "0123456789abcdef0123456789abcdef01234567",
  shuttle: "ttsky26d",
  pdk: "sky130A",
  librelane: "3.0.14",
  verified: "2026-01-01",
};

const pins = parsePins({
  pi: {
    package: "@example/agent",
    version: "1.2.3",
    tag: "v1.2.3",
    commit: "0123456789abcdef0123456789abcdef01234567",
    integrity: "sha512-AAAA",
    verified: "2026-01-01",
  },
  mattpocockSkills: null,
  templates: { sky: pin },
});

describe("parseTemplateRegistry", () => {
  it("accepts the repository's data/templates.json, in display order", () => {
    const ids = loadTemplates().map((t) => t.id);
    expect(ids).toEqual(["ihp", "sky", "sky-analog", "gf"]);
  });

  it("derives owner/repo from the repository URL", () => {
    expect(parseTemplateRegistry([entry])[0]?.githubRepo).toBe(
      "TinyTapeout/ttsky-verilog-template",
    );
  });

  it("rejects duplicate ids", () => {
    expect(() => parseTemplateRegistry([entry, entry])).toThrow(/duplicated/);
  });

  it("rejects a non-GitHub repository", () => {
    expect(() =>
      parseTemplateRegistry([{ ...entry, repository: "https://example.com/x/y" }]),
    ).toThrow(/repository/);
  });

  it("rejects an unknown kind", () => {
    expect(() => parseTemplateRegistry([{ ...entry, kind: "mixed" }])).toThrow(/kind/);
  });

  it("rejects a default tile size the template does not allow", () => {
    expect(() =>
      parseTemplateRegistry([{ ...entry, tiles: { allowed: ["1x1"], default: "2x2" } }]),
    ).toThrow(/tiles.default/);
  });

  it("rejects malformed tile sizes", () => {
    expect(() =>
      parseTemplateRegistry([{ ...entry, tiles: { allowed: ["1x1", "big"], default: "1x1" } }]),
    ).toThrow(/tiles.allowed\[1\]/);
  });

  it("rejects a stage whose CI job is not in its workflow", () => {
    const stages = [
      {
        id: "x",
        label: "X",
        local: false,
        ci: { workflow: ".github/workflows/gds.yaml", job: "nope" },
      },
    ];
    expect(() => parseTemplateRegistry([{ ...entry, stages }])).toThrow(/not a job/);
  });

  it("rejects a stage whose workflow is not declared", () => {
    const stages = [
      { id: "x", label: "X", local: false, ci: { workflow: ".github/workflows/x.yaml", job: "x" } },
    ];
    expect(() => parseTemplateRegistry([{ ...entry, stages }])).toThrow(/not in workflows/);
  });

  it("rejects a stage that runs nowhere", () => {
    const stages = [{ id: "x", label: "X", local: false, ci: null }];
    expect(() => parseTemplateRegistry([{ ...entry, stages }])).toThrow(
      /neither locally nor in CI/,
    );
  });

  it("rejects a placeholder top module without the tt_um_ prefix", () => {
    expect(() => parseTemplateRegistry([{ ...entry, placeholderTopModule: "top" }])).toThrow(
      /placeholderTopModule/,
    );
  });

  it("rejects a malformed pinout", () => {
    for (const pinout of [{}, { ui: 0 }, { ui: 1.5 }, { "u-i": 8 }, null]) {
      expect(() => parseTemplateRegistry([{ ...entry, pinout }])).toThrow(/pinout/);
    }
  });

  it("rejects a non-array registry", () => {
    expect(() => parseTemplateRegistry({})).toThrow(/array/);
  });

  it("accepts a fifth template as data only", () => {
    const ihpAnalog = {
      ...entry,
      id: "ihp-analog",
      kind: "analog",
      repository: "https://github.com/TinyTapeout/ttihp-analog-template",
      localStagesPending: true,
    };
    const fifth = parsePins({ ...pins, templates: { sky: pin, "ihp-analog": pin } });
    const joined = joinPins(parseTemplateRegistry([entry, ihpAnalog]), fifth);
    expect(joined.map((t) => t.id)).toEqual(["sky", "ihp-analog"]);
  });
});

describe("joinPins", () => {
  it("attaches each template's pin", () => {
    expect(joinPins(parseTemplateRegistry([entry]), pins)[0]?.pin).toEqual(pin);
  });

  it("requires a pin for every template", () => {
    const noPins = { ...pins, templates: {} };
    expect(() => joinPins(parseTemplateRegistry([entry]), noPins)).toThrow(/no pin/);
  });

  it("rejects a pin for a template that is not in the registry", () => {
    const extra = { ...pins, templates: { sky: pin, gone: pin } };
    expect(() => joinPins(parseTemplateRegistry([entry]), extra)).toThrow(/"gone"/);
  });
});

/**
 * The registry and pins must match the real templates. These checks read the fixture copies,
 * which a test below ties to the pinned commits.
 */
describe.each(TEMPLATE_IDS)("registry entry %s against its template fixture", (id) => {
  const t = loadTemplates().find((x) => x.id === id);
  if (!t) throw new Error(`missing ${id}`);

  it("fixture is the pinned commit of the registry's repository", () => {
    expect(fixtureManifest()[id]).toEqual({ repository: t.repository, commit: t.pin.commit });
  });

  it("lists exactly the template's workflow files", () => {
    const files = readdirSync(join(fixtureDir(id), ".github/workflows"))
      .map((f) => `.github/workflows/${f}`)
      .sort();
    expect(t.workflows.map((w) => w.file).sort()).toEqual(files);
  });

  it("lists each workflow's name, jobs and push trigger as the file does", () => {
    for (const w of t.workflows) {
      const text = fixtureFile(id, w.file);
      expect(text).toMatch(new RegExp(`^name: ${w.name}$`, "m"));
      const jobsBlock = text.slice(text.indexOf("\njobs:\n"));
      const jobs = [...jobsBlock.matchAll(/^ {2}([A-Za-z0-9_-]+):$/gm)].map((m) => m[1]);
      expect(jobs).toEqual(w.jobs);
      const manualOnly = /push:\s*\n\s*#[^\n]*\n\s*branches: none/.test(text);
      expect(w.runsOnPush).toBe(!manualOnly);
    }
  });

  it("pins the PDK named in gds.yaml", () => {
    const pdk = /^\s+pdk: (\S+)/m.exec(fixtureFile(id, ".github/workflows/gds.yaml"))?.[1];
    expect(t.pin.pdk).toBe(pdk);
  });

  it("pins the shuttle as the tt-gds-action ref every workflow uses", () => {
    const refs = t.workflows.flatMap((w) =>
      [...fixtureFile(id, w.file).matchAll(/TinyTapeout\/tt-gds-action[^@\s]*@(\S+)/g)].map(
        (m) => m[1],
      ),
    );
    expect(refs.length).toBeGreaterThan(0);
    for (const ref of refs) expect(ref).toBe(t.pin.shuttle);
  });

  it("allows the tile sizes info.yaml lists, with its default", () => {
    const info = fixtureFile(id, "info.yaml");
    const line = /^\s+tiles: "(\d+x\d+)"\s+# Valid values[^:]*: (.*)$/m.exec(info);
    expect(line).not.toBeNull();
    const listed = (line?.[2] ?? "").split(/,\s*|\s+or\s+/).map((s) => s.trim());
    expect(t.tiles.allowed).toEqual(listed);
    expect(t.tiles.default).toBe(line?.[1]);
  });

  it("names the placeholder top module info.yaml ships with", () => {
    expect(fixtureFile(id, "info.yaml")).toMatch(
      new RegExp(`^\\s+top_module:\\s+"${t.placeholderTopModule}"`, "m"),
    );
  });

  it("lists pins that are keys of info.yaml's pinout, and only the connected analog pins", () => {
    const info = fixtureFile(id, "info.yaml");
    const keys = Object.keys(readSection(info, "pinout"));
    const names = pinNames(t.pinout);
    for (const name of names) expect(keys).toContain(name);
    // Digital templates have no analog_pins field (tt-support-tools defaults it to 0).
    const analog = /analog_pins:/.test(info) ? Number(readProjectField(info, "analog_pins")) : 0;
    expect(names.filter((p) => p.startsWith("ua["))).toHaveLength(analog);
    // Every non-analog pin in info.yaml is offered.
    expect(keys.filter((k) => !k.startsWith("ua[") && !names.includes(k))).toEqual([]);
  });

  it("has a kind that matches info.yaml's language", () => {
    const language = /^\s+language:\s+"([^"]+)"/m.exec(fixtureFile(id, "info.yaml"))?.[1];
    expect(t.kind).toBe(language === "Analog" ? "analog" : "digital");
  });

  it("only digital templates have a gate-level test stage", () => {
    expect(t.stages.some((s) => s.id === "gl-test")).toBe(t.kind === "digital");
  });

  it("has a stage for every CI job that runs on push", () => {
    const covered = new Set(
      t.stages.flatMap((s) => (s.ci ? [`${s.ci.workflow}#${s.ci.job}`] : [])),
    );
    for (const w of t.workflows.filter((x) => x.runsOnPush)) {
      for (const job of w.jobs) expect(covered).toContain(`${w.file}#${job}`);
    }
  });
});
