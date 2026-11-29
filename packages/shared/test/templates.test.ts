import { readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  declaredModules,
  Fingerprinter,
  globSet,
  joinPins,
  loadPins,
  loadTemplates,
  modulePorts,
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
  ports: [{ name: "clk", direction: "input", width: 1 }],
  protected: [],
  workflows: [
    {
      file: ".github/workflows/gds.yaml",
      name: "gds",
      runsOnPush: true,
      jobs: [
        { id: "gds", stages: ["harden"], artifacts: [{ name: "gds_render", kind: "render" }] },
        { id: "precheck", stages: ["precheck"], artifacts: [] },
      ],
    },
  ],
  stages: [
    {
      id: "harden",
      label: "Harden",
      short: "harden",
      mode: "run",
      local: true,
      check: null,
      inputs: ["src/**", "info.yaml#project.tiles"],
      after: [],
    },
    {
      id: "precheck",
      label: "Precheck",
      short: "check",
      mode: "run",
      local: false,
      check: null,
      inputs: ["src/**"],
      after: ["harden"],
    },
    {
      id: "submit",
      label: "Submit",
      short: "submit",
      mode: "submit",
      local: false,
      check: null,
      inputs: [],
      after: [],
      url: "https://app.tinytapeout.com/",
    },
  ],
};

/** The gds workflow with its jobs replaced. */
function withJobs(jobs: unknown[]) {
  return { ...entry, workflows: [{ ...entry.workflows[0], jobs }] };
}

/**
 * entry with its first stage replaced by `stage`, keeping the submit stage. The gds job proves
 * that stage only when `ciJob` is true.
 */
function withStage(stage: Record<string, unknown>, ciJob = true) {
  const job = ciJob
    ? { id: "gds", stages: ["harden"], artifacts: [] }
    : { id: "gds", stages: [], unmapped: "Proves nothing.", artifacts: [] };
  return {
    ...entry,
    workflows: [{ ...entry.workflows[0], runsOnPush: ciJob, jobs: [job] }],
    stages: [{ ...entry.stages[0], ...stage }, entry.stages[2]],
  };
}

/** Directories the fingerprint walk skips (fingerprint.ts), which inputs can never reach. */
function projectFilesSkip(path: string): boolean {
  return ["runs", "tt_submission"].includes(path.split("/")[0] as string);
}

const pin = {
  commit: "0123456789abcdef0123456789abcdef01234567",
  shuttle: "ttsky26d",
  shuttleCommit: "df73a1e7b52e940423ff55f9354b2b8140d38cb7",
  shuttleStatus: { state: "open" as const, closes: "2026-11-30", checked: "2026-01-01" },
  pdk: "sky130A",
  librelane: "3.0.14",
  precheckPdk: "0536d02d875c8f67dd7cca3902ac457e62f20005",
  verified: "2026-01-01",
};

const pins = parsePins({
  precheck: {
    nixImage:
      "nixos/nix:2.19.1@sha256:0000000000000000000000000000000000000000000000000000000000000000",
    nixpkgs: {
      base: "0123456789abcdef0123456789abcdef01234567",
      klayout: "0123456789abcdef0123456789abcdef01234567",
    },
    magic: "8.3.1",
    klayout: "0.30.1",
    ttSupportTools: {
      repository: "https://github.com/TinyTapeout/tt-support-tools",
      commit: "0123456789abcdef0123456789abcdef01234567",
    },
    imageSize: "1 GB",
    buildSpace: "2 GB",
    verified: "2026-01-01",
  },
  art: { pillow: "1.0.0", verified: "2026-01-01" },
  research: {
    firecrawl: {
      api: "v2",
      baseUrl: "https://api.firecrawl.dev/v2",
      openapi: "https://docs.firecrawl.dev/api-reference/v2-openapi.json",
      verified: "2026-11-29",
    },
    parser: {
      image:
        "debian:trixie-slim@sha256:8aa5a7bf5a1955bddbe7d74fcdd0b91ab30e74362a8b73af672b0481b35b44a0",
      snapshot: "20261129T000000Z",
      libreoffice: "4:25.2.3-2+deb13u12",
      liteparse: {
        version: "2.21.4",
        repository: "https://github.com/run-llama/liteparse",
        commit: "ca9eed0bb09a62df9cc7e8aaf7176b27289c780c",
        wheels: {
          aarch64: "c4a5947c6cdfe76847822cebf528e4b5c77964367849491b68ef9e2bc4958a8d",
          x86_64: "23671d8f9daf1feaf97f85a32c79f4dc81baa77526a210f80318b20228bb3fc0",
        },
      },
      tessdata: {
        repository: "https://github.com/tesseract-ocr/tessdata_best",
        commit: "e12c65a915945e4c28e237a9b52bc4a8f39a0cec",
        eng: "8280aed0782fe27257a68ea10fe7ef324ca0f8d85bd2fd145d1c2b560bcb66ba",
      },
      imageSize: "930 MB",
      verified: "2026-11-29",
    },
  },
  adaptedSkills: {
    demolab: {
      repository: "https://github.com/google-gemini/demolab",
      commit: "6a5e364114af46a31afd64f833a41e3d83271da6",
      license: "Apache-2.0",
      licenseSha256: "c95bae1d1ce0235ecccd3560b772ec1efb97f348a79f0fbe0a634f0c2ccefe2c",
      skills: ["deep-research"],
      verified: "2026-11-29",
    },
  },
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
    ciGateLevelIverilog: "13.0",
    gateLevel: {
      repository: "https://github.com/TinyTapeout/iverilog",
      tag: "v13.0",
      commit: "dfeee909ed9f20b4870dd93423156c0170c0e1ff",
    },
    verified: "2026-01-01",
  },
  analog: loadPins().analog,
  viewer: loadPins().viewer,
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

  it("derives each stage's CI job from the workflow jobs that prove it", () => {
    const [t] = parseTemplateRegistry([entry]);
    expect(t?.stages.map((st) => st.ci)).toEqual([
      { workflow: ".github/workflows/gds.yaml", job: "gds" },
      { workflow: ".github/workflows/gds.yaml", job: "precheck" },
      null,
    ]);
    expect(t?.workflows[0]?.jobs[0]).toEqual({
      id: "gds",
      stages: [{ stage: "harden" }],
      artifacts: [{ name: "gds_render", kind: "render" }],
    });
  });

  it("refuses ci on a stage: the workflow jobs state it", () => {
    const bad = withStage({ ci: { workflow: ".github/workflows/gds.yaml", job: "gds" } });
    expect(() => parseTemplateRegistry([bad])).toThrow(/derived/);
  });

  it("rejects a job that names an unknown stage, or a stage two jobs prove", () => {
    expect(() =>
      parseTemplateRegistry([
        withJobs([
          { id: "gds", stages: ["harden", "nope"], artifacts: [] },
          { id: "precheck", stages: ["precheck"], artifacts: [] },
        ]),
      ]),
    ).toThrow(/unknown stage "nope"/);
    expect(() =>
      parseTemplateRegistry([
        withJobs([
          { id: "gds", stages: ["harden"], artifacts: [] },
          { id: "precheck", stages: ["precheck", "harden"], artifacts: [] },
        ]),
      ]),
    ).toThrow(/proved by both/);
  });

  it("requires a job to prove a stage or say why not, and push workflows to prove one", () => {
    expect(() =>
      parseTemplateRegistry([
        withJobs([
          { id: "gds", stages: [], artifacts: [] },
          { id: "precheck", stages: ["precheck", "harden"], artifacts: [] },
        ]),
      ]),
    ).toThrow(/unmapped/);
    expect(() => parseTemplateRegistry([withStage({ local: true }, false)])).not.toThrow();
    const pushed = withStage({ local: true }, false);
    pushed.workflows[0] = { ...(pushed.workflows[0] as object), runsOnPush: true } as never;
    expect(() => parseTemplateRegistry([pushed])).toThrow(/must prove a stage/);
  });

  it("accepts precheckChecks on a job stage and rejects unknown artifact kinds", () => {
    const [t] = parseTemplateRegistry([
      withJobs([
        { id: "gds", stages: ["harden"], artifacts: [] },
        {
          id: "precheck",
          stages: [{ stage: "precheck", precheckChecks: ["Magic DRC"] }],
          artifacts: [{ name: "precheck_reports", kind: "report" }],
        },
      ]),
    ]);
    expect(t?.workflows[0]?.jobs[1]?.stages[0]).toEqual({
      stage: "precheck",
      precheckChecks: ["Magic DRC"],
    });
    expect(() =>
      parseTemplateRegistry([
        withJobs([
          { id: "gds", stages: ["harden"], artifacts: [{ name: "x", kind: "zip" }] },
          { id: "precheck", stages: ["precheck"], artifacts: [] },
        ]),
      ]),
    ).toThrow(/kind/);
  });

  it("rejects a run stage that runs nowhere", () => {
    expect(() => parseTemplateRegistry([withStage({ local: false }, false)])).toThrow(
      /neither locally nor in CI/,
    );
  });

  it("rejects an unknown mode or check", () => {
    expect(() => parseTemplateRegistry([withStage({ mode: "manual" })])).toThrow(/mode/);
    expect(() => parseTemplateRegistry([withStage({ check: "lint" })])).toThrow(/check/);
  });

  it("requires a check stage to have a check, run locally and have no CI job", () => {
    const check = { mode: "check", check: "info-yaml" };
    expect(parseTemplateRegistry([withStage(check, false)])[0]?.stages[0]?.mode).toBe("check");
    for (const bad of [{ check: null }, { local: false }]) {
      expect(() => parseTemplateRegistry([withStage({ ...check, ...bad }, false)])).toThrow(
        /check stage/,
      );
    }
    expect(() => parseTemplateRegistry([withStage(check)])).toThrow(/check stage/);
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

  it("requires a unique short label of at most six lowercase characters", () => {
    expect(parseTemplateRegistry([entry])[0]?.stages.map((s) => s.short)).toEqual([
      "harden",
      "check",
      "submit",
    ]);
    expect(() => parseTemplateRegistry([withStage({ short: undefined })])).toThrow(/short/);
    expect(() => parseTemplateRegistry([withStage({ short: "hardens" })])).toThrow(/short/);
    expect(() => parseTemplateRegistry([withStage({ short: "Harden" })])).toThrow(/short/);
    expect(() => parseTemplateRegistry([withStage({ short: "submit" })])).toThrow(/duplicated/);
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

  it("accepts spec sections only on a spec-doc stage, as a list of trimmed headings", () => {
    // withStage changes the first stage, a run stage: sections there are refused.
    expect(() => parseTemplateRegistry([withStage({ sections: ["Pinout"] })])).toThrow(/sections/);
    const spec = {
      mode: "check",
      check: "spec-doc",
      local: true,
      inputs: ["docs/spec.md"],
      after: [],
    };
    for (const sections of [[], ["Pinout", " Timing"], ["Pinout", 3], "Pinout"]) {
      expect(() => parseTemplateRegistry([withStage({ ...spec, sections }, false)])).toThrow(
        /sections/,
      );
    }
    expect(
      parseTemplateRegistry([withStage({ ...spec, sections: ["Pinout", "Tile budget"] }, false)])[0]
        ?.stages[0]?.sections,
    ).toEqual(["Pinout", "Tile budget"]);
    expect(parseTemplateRegistry([entry])[0]?.stages[0]).not.toHaveProperty("sections");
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
describe("ports and protected rules", () => {
  const parse = (extra: Record<string, unknown>) => () =>
    parseTemplateRegistry([{ ...entry, ...extra }]);

  it("requires a port list with directions and widths", () => {
    expect(parse({ ports: [] })).toThrow("templates[0].ports must be a non-empty array");
    expect(parse({ ports: [{ name: "clk", direction: "in", width: 1 }] })).toThrow(
      "direction must be input, output or inout",
    );
    expect(parse({ ports: [{ name: "clk", direction: "input", width: 0 }] })).toThrow(
      "width must be a positive integer",
    );
  });

  it("checks each protected rule's actions, paths and content check", () => {
    const rule = { id: "x", paths: ["a/**"], write: "block", delete: "allow", reason: "Because." };
    expect(parse({ protected: [rule] })().at(0)?.protected).toEqual([rule]);
    expect(parse({ protected: [{ ...rule, write: "allow" }] })).toThrow(
      "write must be one of block, ask",
    );
    expect(parse({ protected: [{ ...rule, paths: ["../x"] }] })).toThrow(
      "must be project-relative",
    );
    expect(parse({ protected: [{ ...rule, paths: ["{top}.mag"] }] })).toThrow(
      "unknown placeholder",
    );
    expect(parse({ protected: [{ ...rule, check: "nope" }] })).toThrow("check must be one of");
    expect(parse({ protected: [{ ...rule, shell: "ask" }] })).toThrow("shell needs keys or check");
    expect(parse({ protected: [{ ...rule, formerKeys: ["A"] }] })).toThrow("formerKeys needs keys");
    expect(parse({ protected: [{ ...rule, keys: ["A", "B"], formerKeys: ["B"] }] })).toThrow(
      "formerKeys repeats keys: B",
    );
    expect(
      parse({ protected: [{ ...rule, keys: ["A"], formerKeys: ["OLD_A"] }] })().at(0)?.protected,
    ).toEqual([{ ...rule, keys: ["A"], formerKeys: ["OLD_A"] }]);
    expect(parse({ protected: [rule, rule] })).toThrow('"x" is duplicated');
  });
});

describe.each(TEMPLATE_IDS)("registry entry %s against its template fixture", (id) => {
  const t = loadTemplates().find((x) => x.id === id);
  if (!t) throw new Error(`missing ${id}`);

  it("lists the top module's ports as src/project.v declares them", () => {
    const text = fixtureFile(id, "src/project.v");
    expect(declaredModules(text)).toEqual([t.placeholderTopModule]);
    const declared = modulePorts(text, t.placeholderTopModule) ?? [];
    // The analog VAPWR is commented out in the template: optional.
    expect(declared).toEqual(t.ports.filter((p) => !p.optional).map(({ optional: _, ...p }) => p));
    if (id === "sky-analog") expect(text).toMatch(/^\/\/\s+input\s+wire\s+VAPWR,/m);
  });

  it("protects every workflow file the template ships", () => {
    const rule = t.protected.find((r) => r.id === "workflows");
    expect(rule?.write).toBe("ask");
    const set = globSet(rule?.paths ?? []);
    for (const w of t.workflows) expect(set.matches(w.file), w.file).toBe(true);
  });

  it("protects only generated files that the template's .gitignore marks as tool output", () => {
    const ignored = fixtureFile(id, ".gitignore")
      .split("\n")
      .map((l) => l.trim().replace(/\/$/, ""))
      .filter(Boolean);
    for (const rule of t.protected.filter(
      (r) => r.id === "harden-output" || r.id === "test-output",
    )) {
      expect(rule.write).toBe("block");
      expect(rule.delete).toBe("allow");
      for (const p of rule.paths) expect(ignored, p).toContain(p.replace(/\/\*\*$/, ""));
    }
  });

  it("protects exactly the config.json keys below the template's DO NOT CHANGE line", () => {
    const rule = t.protected.find((r) => r.id === "config-json");
    if (t.kind === "analog") {
      expect(rule).toBeUndefined();
      return;
    }
    const lines = fixtureFile(id, "src/config.json").split("\n");
    const marker = lines.findIndex((l) => l.includes("DO NOT CHANGE ANYTHING BELOW THIS POINT"));
    expect(marker).toBeGreaterThan(0);
    const below = lines
      .slice(marker + 1)
      .flatMap((l) => /^\s*"([A-Z0-9_]+)"\s*:/.exec(l)?.[1] ?? []);
    expect(rule?.keys).toEqual(below);
    expect(rule?.reason).toContain("DO NOT CHANGE ANYTHING BELOW THIS POINT");
    // Names an earlier pin used (docs/templates.md says which commit renamed them): none may be
    // in the template now.
    const text = fixtureFile(id, "src/config.json");
    for (const k of rule?.formerKeys ?? []) expect(text).not.toContain(`"${k}"`);
  });

  it("protects the analog pins, metal 5 and the DEF templates only on the analog template", () => {
    const analogRules = ["def-template", "analog-pins", "metal5", "analog-export"];
    const present = t.protected.map((r) => r.id).filter((r) => analogRules.includes(r));
    expect(present).toEqual(t.kind === "analog" ? analogRules : []);
  });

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
      expect(jobs).toEqual(w.jobs.map((j) => j.id));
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
    expect(spec?.sections).toEqual(
      t.kind === "digital"
        ? ["Pinout", "Interface", "Timing", "Tile budget", "Verification"]
        : ["Pinout", "Interface", "Operating conditions", "Tile budget", "Verification"],
    );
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
      for (const job of w.jobs) expect(covered).toContain(`${w.file}#${job.id}`);
    }
  });

  it("names the artifacts the template's own workflows upload", () => {
    for (const w of t.workflows) {
      const text = fixtureFile(id, w.file);
      if (text.includes("TinyTapeout/tt-gds-action")) continue; // names set by tt-gds-action
      const uploaded = [...text.matchAll(/upload-artifact@\S+\s+with:\s+name: (\S+)/g)].map(
        (m) => m[1],
      );
      expect(w.jobs.flatMap((j) => j.artifacts.map((a) => a.name))).toEqual(uploaded);
    }
  });

  it("says why every job that proves no stage proves none", () => {
    for (const w of t.workflows) {
      for (const job of w.jobs) {
        if (job.stages.length === 0) expect(job.unmapped).toMatch(/readiness/);
      }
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
