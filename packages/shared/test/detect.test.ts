import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  customizeProject,
  detectProject,
  editInfoYaml,
  findProjectRoot,
  globSet,
  loadTemplates,
  PROJECT_FILE,
  projectManifest,
  type Template,
  workflowFacts,
  writeManifest,
} from "../src/index.ts";
import { copyFixture, fixtureDir, TEMPLATE_IDS, tempDir } from "./helpers.ts";

const templates = loadTemplates();
function template(id: string): Template {
  const t = templates.find((x) => x.id === id);
  if (!t) throw new Error(id);
  return t;
}

let tmp: ReturnType<typeof tempDir>;
beforeEach(() => {
  tmp = tempDir();
});
afterEach(() => tmp.cleanup());

function edit(path: string, from: string, to: string): void {
  const text = readFileSync(path, "utf8");
  if (!text.includes(from)) throw new Error(`test setup: ${from} not in ${path}`);
  writeFileSync(path, text.replaceAll(from, to));
}

describe("globSet", () => {
  const set = globSet(["src/**", "**/*.mag", "!src/user_config.json", "!**/*.vcd", "info.yaml"]);
  it.each([
    ["src/project.v", true],
    ["src/sub/deep/a.v", true],
    ["src/user_config.json", false],
    ["src/wave.vcd", false],
    ["mag/tt_um_amp.mag", true],
    ["tt_um_amp.mag", true],
    ["info.yaml", true],
    ["docs/info.yaml", false],
    ["test/test.py", false],
    ["srcx/a.v", false],
  ])("%s -> %s", (path, expected) => {
    expect(set.matches(path)).toBe(expected);
  });

  it("matches a directory name with a trailing /**, as .gitignore does", () => {
    expect(globSet(["test/**", "!test/sim_build/**"]).matches("test/sim_build")).toBe(false);
  });

  it("keeps * and ? within one segment", () => {
    expect(globSet(["src/*.v"]).matches("src/a/b.v")).toBe(false);
    expect(globSet(["src/?.v"]).matches("src/a.v")).toBe(true);
  });
});

describe.each(TEMPLATE_IDS)("detecting a %s project TapeLoop did not create", (id) => {
  it("infers the template, PDK and shuttle from the template's own files", () => {
    const d = detectProject(fixtureDir(id), templates);
    const t = template(id);
    expect(d).toMatchObject({
      isTinyTapeout: true,
      source: "inferred",
      pdk: t.pin.pdk,
      shuttle: t.pin.shuttle,
      kind: t.kind,
      candidates: [],
      notes: [],
    });
    expect(d.template?.id).toBe(id);
  });

  it("reads the workflows' tt-gds-action steps", () => {
    const facts = workflowFacts(fixtureDir(id));
    expect(facts.refs).toEqual([template(id).pin.shuttle]);
    expect(facts.pdks).toEqual([template(id).pin.pdk]);
    expect(facts.actions).toContain(id === "sky-analog" ? "custom_gds" : "");
  });

  it("finds the project from a subdirectory", () => {
    const d = detectProject(join(fixtureDir(id), "src"), templates);
    expect(d.root).toBe(fixtureDir(id));
    expect(d.template?.id).toBe(id);
  });
});

describe("detecting edge cases", () => {
  it("says when a directory is not a Tiny Tapeout project", () => {
    const d = detectProject(tmp.path, templates);
    expect(d).toMatchObject({ isTinyTapeout: false, source: "none" });
    expect(d.notes.join(" ")).toMatch(/No info.yaml/);
    expect(findProjectRoot(tmp.path)).toBeUndefined();
  });

  it("does not take an info.yaml without a project section", () => {
    writeFileSync(join(tmp.path, "info.yaml"), "name: something else\n");
    const d = detectProject(tmp.path, templates);
    expect(d.isTinyTapeout).toBe(false);
    expect(d.notes.join(" ")).toMatch(/no project section/);
  });

  it("notes an IHP project switched to ihp-sg13g2, which TapeLoop does not support yet", () => {
    const dir = copyFixture("ihp", tmp.path);
    for (const wf of ["gds", "docs"]) {
      edit(join(dir, `.github/workflows/${wf}.yaml`), "pdk: ihp-sg13cmos5l", "pdk: ihp-sg13g2");
    }
    const d = detectProject(dir, templates);
    expect(d.template?.id).toBe("ihp");
    expect(d.pdk).toBe("ihp-sg13g2");
    expect(d.notes.join(" ")).toMatch(
      /builds for ihp-sg13g2; TapeLoop supports the ihp template with ihp-sg13cmos5l only/,
    );
  });

  it("notes a project on an older shuttle and does not offer to migrate it", () => {
    const dir = copyFixture("sky", tmp.path);
    for (const wf of ["docs", "fpga", "gds"]) {
      edit(join(dir, `.github/workflows/${wf}.yaml`), "@ttsky27a", "@ttsky25b");
    }
    const d = detectProject(dir, templates);
    expect(d.template?.id).toBe("sky");
    expect(d.shuttle).toBe("ttsky25b");
    expect(d.notes.join(" ")).toMatch(
      /target ttsky25b; TapeLoop's pin for sky is ttsky27a\. TapeLoop does not migrate/,
    );
  });

  it("falls back to the shuttle series when no workflow names a PDK", () => {
    const dir = copyFixture("gf", tmp.path);
    edit(join(dir, ".github/workflows/gds.yaml"), "pdk: gf180mcuD", "flow: default");
    const d = detectProject(dir, templates);
    expect(d.pdk).toBeUndefined();
    expect(d.template?.id).toBe("gf");
  });

  it("lists the candidates when nothing tells the templates apart", () => {
    const dir = copyFixture("sky", tmp.path);
    edit(join(dir, ".github/workflows/gds.yaml"), "pdk: sky130A", "flow: default");
    for (const wf of ["docs", "fpga", "gds"]) {
      edit(join(dir, `.github/workflows/${wf}.yaml`), "@ttsky27a", "@tt99");
    }
    const d = detectProject(dir, templates);
    expect(d.template).toBeUndefined();
    expect(d.candidates.sort()).toEqual(["gf", "ihp", "sky"]);
  });

  it("knows a Wokwi project is Tiny Tapeout but not a TapeLoop template", () => {
    const dir = copyFixture("sky", tmp.path);
    const info = join(dir, "info.yaml");
    writeFileSync(
      info,
      editInfoYaml(readFileSync(info, "utf8"), { project: { language: "Wokwi" } }),
    );
    const d = detectProject(dir, templates);
    expect(d.isTinyTapeout).toBe(true);
    expect(d.template).toBeUndefined();
    expect(d.notes.join(" ")).toMatch(/Wokwi/);
  });
});

describe("detecting a project TapeLoop created", () => {
  function created(id: string): string {
    const dir = copyFixture(id, tmp.path);
    customizeProject(dir, template(id), {
      title: "Amp",
      author: "Octo",
      description: "An amplifier",
      tiles: template(id).tiles.default,
      topModule: "tt_um_octo_amp",
      pins: { "ui[0]": "en" },
    });
    writeManifest(dir, projectManifest(template(id), dir, new Date("2026-11-24T10:00:00Z")));
    return dir;
  }

  it("reads the template and PDK from .tapeloop/project.json", () => {
    const dir = created("sky-analog");
    const d = detectProject(dir, templates);
    expect(d).toMatchObject({ source: "project.json", pdk: "sky130A", notes: [] });
    expect(d.template?.id).toBe("sky-analog");
    expect(d.manifest?.createdFrom.commit).toBe(template("sky-analog").pin.commit);
  });

  it("prefers project.json over inference, even where inference would pick another template", () => {
    // A sky project whose project.json says gf: project.json wins, and the PDK mismatch is noted.
    const dir = created("sky");
    const manifest = JSON.parse(readFileSync(join(dir, PROJECT_FILE), "utf8"));
    writeFileSync(
      join(dir, PROJECT_FILE),
      JSON.stringify({ ...manifest, template: "gf", pdk: "gf180mcuD" }),
    );
    const d = detectProject(dir, templates);
    expect(d.template?.id).toBe("gf");
    expect(d.pdk).toBe("sky130A");
    expect(d.notes.join(" ")).toMatch(
      /gds.yaml builds for sky130A, but the project was created for gf180mcuD/,
    );
  });

  it("falls back to the files when project.json is unreadable, and says so", () => {
    const dir = created("gf");
    writeFileSync(join(dir, PROJECT_FILE), "{ not json");
    const d = detectProject(dir, templates);
    expect(d.source).toBe("inferred");
    expect(d.template?.id).toBe("gf");
    expect(d.notes[0]).toMatch(/Falling back to the project's files/);
  });

  it("notes when TapeLoop has re-pinned the template since the project was created", () => {
    const dir = created("ihp");
    const moved = templates.map((t) =>
      t.id === "ihp" ? { ...t, pin: { ...t.pin, commit: "f".repeat(40) } } : t,
    );
    expect(detectProject(dir, moved).notes.join(" ")).toMatch(/TapeLoop now pins ffffffffffff/);
  });

  it("names an unknown template instead of guessing", () => {
    const dir = created("sky");
    mkdirSync(join(dir, "x"));
    const manifest = JSON.parse(readFileSync(join(dir, PROJECT_FILE), "utf8"));
    writeFileSync(join(dir, PROJECT_FILE), JSON.stringify({ ...manifest, template: "ihp-analog" }));
    const d = detectProject(join(dir, "x"), templates);
    expect(d.template).toBeUndefined();
    expect(d.notes.join(" ")).toMatch(/names template "ihp-analog"/);
  });
});
