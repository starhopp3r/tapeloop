import { readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  Fingerprinter,
  globSet,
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
  gateLevelNetlist: "runs/wokwi/final/pnl/{top_module}.pnl.v",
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
      mode: "run",
      local: true,
      ci: { workflow: ".github/workflows/gds.yaml", job: "gds" },
      check: null,
      inputs: ["src/**", "info.yaml#project.tiles"],
      after: [],
    },
    {
      id: "precheck",
      label: "Precheck",
      mode: "run",
      local: false,
      ci: { workflow: ".github/workflows/gds.yaml", job: "precheck" },
      check: null,
      inputs: ["src/**"],
      after: ["harden"],
    },
    {
      id: "submit",
      label: "Submit",
      mode: "submit",
      local: false,
      ci: null,
      check: null,
      inputs: [],
      after: [],
      url: "https://app.tinytapeout.com/",
    },
  ],
};

/** entry with its first stage replaced by `stage`, keeping the submit stage. */
function withStage(stage: Record<string, unknown>) {
  return { ...entry, stages: [{ ...entry.stages[0], ...stage }, entry.stages[2]] };
}

/** Directories the fingerprint walk skips (fingerprint.ts), which inputs can never reach. */
function projectFilesSkip(path: string): boolean {
  return ["runs", "tt_submission"].includes(path.split("/")[0] as string);
}

const pin = {
  commit: "0123456789abcdef0123456789abcdef01234567",
  shuttle: "ttsky26d",
  pdk: "sky130A",
  librelane: "3.0.14",
  precheckPdk: "0536d02d875c8f67dd7cca3902ac457e62f20005",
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
  simulation: {
    image: "ubuntu:24.04@sha256:9c7f200c07e3d4a03e7249d2c16bf66a51120fb876aa2242cf31451412543289",
    iverilog: "12.0-2build2",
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
    const bad = withStage({ ci: { workflow: ".github/workflows/gds.yaml", job: "nope" } });
    expect(() => parseTemplateRegistry([bad])).toThrow(/not a job/);
  });

  it("rejects a stage whose workflow is not declared", () => {
    const bad = withStage({ ci: { workflow: ".github/workflows/x.yaml", job: "x" } });
    expect(() => parseTemplateRegistry([bad])).toThrow(/not in workflows/);
  });

  it("rejects a run stage that runs nowhere", () => {
    expect(() => parseTemplateRegistry([withStage({ local: false, ci: null })])).toThrow(
      /neither locally nor in CI/,
    );
  });

  it("rejects an unknown mode or check", () => {
    expect(() => parseTemplateRegistry([withStage({ mode: "manual" })])).toThrow(/mode/);
    expect(() => parseTemplateRegistry([withStage({ check: "lint" })])).toThrow(/check/);
  });

  it("requires a check stage to have a check, run locally and have no CI job", () => {
    const check = { mode: "check", check: "info-yaml", ci: null };
    expect(parseTemplateRegistry([withStage(check)])[0]?.stages[0]?.mode).toBe("check");
    for (const bad of [{ check: null }, { local: false }, { ci: entry.stages[0]?.ci }]) {
      expect(() => parseTemplateRegistry([withStage({ ...check, ...bad })])).toThrow(/check stage/);
    }
  });

  it("requires inputs on every stage but submit, as globs or info.yaml fields", () => {
    expect(() => parseTemplateRegistry([withStage({ inputs: [] })])).toThrow(/inputs/);
    for (const input of ["/abs", "../up", "info.yaml#other.x", 3]) {
      expect(() => parseTemplateRegistry([withStage({ inputs: [input] })])).toThrow(/inputs/);
    }
  });

  it("requires after to name an earlier stage", () => {
    expect(() => parseTemplateRegistry([withStage({ after: ["nope"] })])).toThrow(/unknown stage/);
    expect(() => parseTemplateRegistry([withStage({ after: ["harden"] })])).toThrow(/earlier/);
  });

  it("defaults role to design and advisory to false", () => {
    expect(parseTemplateRegistry([entry])[0]?.stages[0]).toMatchObject({
      role: "design",
      advisory: false,
    });
  });

  it("requires a setup stage to say what to do, and rejects unknown roles", () => {
    expect(() => parseTemplateRegistry([withStage({ role: "setup" })])).toThrow(/needs an action/);
    expect(
      parseTemplateRegistry([withStage({ role: "setup", action: "Enable Pages." })])[0]?.stages[0]
        ?.action,
    ).toBe("Enable Pages.");
    expect(() => parseTemplateRegistry([withStage({ role: "admin" })])).toThrow(/role/);
    expect(() => parseTemplateRegistry([withStage({ advisory: "yes" })])).toThrow(/advisory/);
  });

  it("requires exactly one submit stage, last, with a URL and nothing else", () => {
    const [harden, precheck, submit] = entry.stages;
    expect(() => parseTemplateRegistry([{ ...entry, stages: [harden, precheck] }])).toThrow(
      /submit/,
    );
    expect(() => parseTemplateRegistry([{ ...entry, stages: [harden, submit, precheck] }])).toThrow(
      /submit/,
    );
    for (const bad of [
      { url: undefined },
      { local: true },
      { inputs: ["src/**"] },
      { advisory: true },
    ]) {
      const stages = [harden, precheck, { ...submit, ...bad }];
      expect(() => parseTemplateRegistry([{ ...entry, stages }])).toThrow(/submit|url/);
    }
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
    const { gateLevelNetlist: _gl, ...digitalOnly } = entry;
    const ihpAnalog = {
      ...digitalOnly,
      id: "ihp-analog",
      kind: "analog",
      repository: "https://github.com/TinyTapeout/ttihp-analog-template",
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

  it("orders its stages as ADR 0003 defines them", () => {
    const digital = [
      "info",
      "spec",
      "rtl",
      "rtl-test",
      "harden",
      "gl-test",
      "docs",
      "precheck",
      "viewer",
    ];
    const analog = [
      "info",
      "spec",
      "schematic",
      "simulation",
      "layout",
      "drc",
      "lvs",
      "post-layout-sim",
      "export",
      "docs",
      "precheck",
      "viewer",
    ];
    expect(t.stages.map((s) => s.id)).toEqual([
      ...(t.kind === "analog" ? analog : digital),
      "submit",
    ]);
  });

  it("never lets a stage input match a file the template's .gitignore marks as tool output", () => {
    // Each .gitignore entry becomes a sample path: `*.fst` -> `test/x.fst`, `runs` -> `runs/x`.
    const samples = fixtureFile(id, ".gitignore")
      .split("\n")
      .map((l) => l.trim().replace(/\/$/, ""))
      .filter((l) => l !== "" && !l.startsWith("#"))
      .flatMap((l) => {
        if (l.includes("*")) return [l.replace("*", "x"), `test/${l.replace("*", "x")}`];
        // A name with an extension is a file; anything else may be a directory.
        return /[^/.]\.[A-Za-z0-9]+$/.test(l) ? [l] : [l, `${l}/x`];
      });
    expect(samples.length).toBeGreaterThan(0);
    for (const stage of t.stages) {
      const set = globSet(stage.inputs.filter((i) => !i.startsWith("info.yaml#")));
      const hits = samples.filter((p) => set.matches(p) && !projectFilesSkip(p));
      expect(hits, `${stage.id} inputs`).toEqual([]);
    }
  });

  it("reads only info.yaml fields that exist in the template", () => {
    const project = Object.keys(readSection(fixtureFile(id, "info.yaml"), "project"));
    for (const stage of t.stages) {
      for (const input of stage.inputs.filter((i) => i.startsWith("info.yaml#project."))) {
        expect(project, `${stage.id}: ${input}`).toContain(
          input.slice("info.yaml#project.".length),
        );
      }
    }
  });

  it("gives every run stage with a local run inputs that the template's files match", () => {
    for (const stage of t.stages.filter((s) => s.mode === "run" && s.local)) {
      const globs = stage.inputs.filter((i) => !i.startsWith("info.yaml#"));
      const files = new Fingerprinter(fixtureDir(id)).matching(globs);
      // Analog stages read files the user adds (schematics, layout, gds/, lef/).
      if (t.kind === "digital") expect(files.length, stage.id).toBeGreaterThan(0);
    }
  });

  it("has an advisory spec stage reading docs/spec.md, and a setup viewer stage", () => {
    const spec = t.stages.find((s) => s.id === "spec");
    expect(spec).toMatchObject({
      mode: "check",
      check: "spec-doc",
      advisory: true,
      role: "design",
    });
    expect(spec?.inputs).toEqual(["docs/spec.md"]);
    expect(t.stages.filter((s) => s.advisory).map((s) => s.id)).toEqual(["spec"]);
    const viewer = t.stages.find((s) => s.id === "viewer");
    expect(viewer).toMatchObject({ role: "setup", advisory: false });
    expect(viewer?.action).toMatch(/^Enable GitHub Pages on the repository/);
    expect(t.stages.filter((s) => s.role === "setup").map((s) => s.id)).toEqual(["viewer"]);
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

describe("gateLevelNetlist", () => {
  it("is required for digital templates and names the top module", () => {
    const { gateLevelNetlist: _gl, ...without } = entry;
    expect(() => parseTemplateRegistry([without])).toThrow(/gateLevelNetlist is required/);
    expect(() =>
      parseTemplateRegistry([{ ...entry, gateLevelNetlist: "runs/wokwi/final/pnl/top.v" }]),
    ).toThrow(/gateLevelNetlist is invalid/);
  });

  it("is refused on analog templates", () => {
    expect(() => parseTemplateRegistry([{ ...entry, kind: "analog" }])).toThrow(
      /digital templates only/,
    );
  });

  it("follows the local hardening guide: pnl for SKY and GF, nl for IHP", () => {
    const byId = Object.fromEntries(loadTemplates().map((t) => [t.id, t.gateLevelNetlist]));
    expect(byId).toEqual({
      ihp: "runs/wokwi/final/nl/{top_module}.nl.v",
      sky: "runs/wokwi/final/pnl/{top_module}.pnl.v",
      "sky-analog": undefined,
      gf: "runs/wokwi/final/pnl/{top_module}.pnl.v",
    });
  });
});
