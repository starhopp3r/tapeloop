import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  customizeProject,
  infoErrors,
  loadTemplates,
  ProjectError,
  readField,
  readProjectField,
  readSection,
  type Template,
} from "../src/index.ts";
import { copyFixture, fixtureFile, TEMPLATE_IDS, tempDir } from "./helpers.ts";

/** Fields every test project needs beyond the ones a test is about. */
const BASE = { description: "Adds numbers", pins: { "ui[0]": "a0" } };

function allFiles(root: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else out[relative(root, p)] = readFileSync(p, "utf8");
    }
  };
  walk(root);
  return out;
}

function template(id: string): Template {
  const t = loadTemplates().find((x) => x.id === id);
  if (!t) throw new Error(id);
  return t;
}

let tmp: ReturnType<typeof tempDir>;
beforeEach(() => {
  tmp = tempDir();
});
afterEach(() => tmp.cleanup());

describe.each(TEMPLATE_IDS)("customizeProject on the %s template fixture", (id) => {
  const t = template(id);
  const lastPin = `${Object.keys(t.pinout).at(-1)}[0]`;
  const fields = {
    title: 'Octo "Adder"',
    author: "Octo Cat",
    description: "Adds two numbers: a + b, # not a comment",
    tiles: t.tiles.allowed[t.tiles.allowed.length - 1] as string,
    topModule: "tt_um_octocat_adder",
    pins: { "ui[0]": "a0", "uo[7]": "carry out", [lastPin]: "last" },
  };

  it("starts from a template info.yaml that tt-support-tools rejects, as docs/templates.md records", () => {
    // Without a template, only tt-support-tools' rules apply: exactly the four errors its
    // check_info_yaml reports on every template as shipped.
    expect(infoErrors(fixtureFile(id, "info.yaml"))).toEqual([
      "Project title cannot be empty",
      "Project author cannot be empty",
      "Project description cannot be empty",
      "Please fill in the 'pinout' section",
    ]);
  });

  it("leaves no error for the info.yaml validator, with the template's rules", () => {
    const dir = copyFixture(id, tmp.path);
    customizeProject(dir, t, fields);
    expect(infoErrors(readFileSync(join(dir, "info.yaml"), "utf8"), t)).toEqual([]);
  });

  it("writes the pin labels and leaves the other pins empty", () => {
    const dir = copyFixture(id, tmp.path);
    customizeProject(dir, t, fields);
    const pinout = readSection(readFileSync(join(dir, "info.yaml"), "utf8"), "pinout");
    for (const [pin, label] of Object.entries(pinout)) expect(label).toBe(fields.pins[pin] ?? "");
  });

  it("rejects a pin the template does not have, changing nothing", () => {
    const dir = copyFixture(id, tmp.path);
    const before = allFiles(dir);
    expect(() => customizeProject(dir, t, { ...fields, pins: { "ui[8]": "x" } })).toThrow(
      /ui\[8\] is not a pin of this template/,
    );
    expect(() => customizeProject(dir, t, { ...fields, pins: {} })).toThrow(/at least one pin/);
    expect(allFiles(dir)).toEqual(before);
  });

  it("rejects an empty description, changing nothing", () => {
    const dir = copyFixture(id, tmp.path);
    const before = allFiles(dir);
    expect(() => customizeProject(dir, t, { ...fields, description: " " })).toThrow(
      /Description cannot be empty/,
    );
    expect(allFiles(dir)).toEqual(before);
  });

  it("fills info.yaml and renames the top module across src/ and test/", () => {
    const dir = copyFixture(id, tmp.path);
    const before = allFiles(dir);
    const result = customizeProject(dir, t, fields);
    const after = allFiles(dir);

    expect(result.previousTopModule).toBe(t.placeholderTopModule);
    const info = after["info.yaml"] as string;
    expect(readProjectField(info, "title")).toBe(fields.title);
    expect(readProjectField(info, "author")).toBe(fields.author);
    expect(readProjectField(info, "description")).toBe(fields.description);
    expect(readField(info, "pinout", "uo[7]")).toBe("carry out");
    expect(readProjectField(info, "tiles")).toBe(fields.tiles);
    expect(readProjectField(info, "top_module")).toBe(fields.topModule);

    expect(after["src/project.v"]).toMatch(/^module tt_um_octocat_adder \($/m);

    // The old name is gone from every renamed file, and only renamed files changed.
    const old = new RegExp(`\\b${t.placeholderTopModule}\\b`);
    for (const [path, text] of Object.entries(after)) {
      if (/^(src|test)\//.test(path) && !path.endsWith(".md")) expect(text).not.toMatch(old);
      if (!result.changedFiles.includes(path)) expect(text).toBe(before[path]);
    }
    expect(Object.keys(after).sort()).toEqual(Object.keys(before).sort());
  });

  it("renames by whole identifier only, leaving longer names alone", () => {
    const dir = copyFixture(id, tmp.path);
    const extra = join(dir, "src", "extra.v");
    writeFileSync(extra, `// ${t.placeholderTopModule}_helper and x${t.placeholderTopModule}\n`);
    customizeProject(dir, t, fields);
    expect(readFileSync(extra, "utf8")).toBe(
      `// ${t.placeholderTopModule}_helper and x${t.placeholderTopModule}\n`,
    );
  });

  it("leaves Markdown documentation as the template wrote it", () => {
    const dir = copyFixture(id, tmp.path);
    const before = allFiles(dir);
    customizeProject(dir, t, fields);
    const after = allFiles(dir);
    for (const path of Object.keys(before).filter((p) => p.endsWith(".md"))) {
      expect(after[path]).toBe(before[path]);
    }
  });

  it("rejects a tile size the template does not allow, changing nothing", () => {
    const dir = copyFixture(id, tmp.path);
    const before = allFiles(dir);
    expect(() => customizeProject(dir, t, { ...fields, tiles: "9x9" })).toThrow(ProjectError);
    expect(allFiles(dir)).toEqual(before);
  });

  it("rejects keeping the template's name, changing nothing", () => {
    const dir = copyFixture(id, tmp.path);
    const before = allFiles(dir);
    expect(() =>
      customizeProject(dir, t, { ...fields, topModule: t.placeholderTopModule }),
    ).toThrow(/unique/);
    expect(allFiles(dir)).toEqual(before);
  });
});

describe("customizeProject checks", () => {
  it("lists exactly the files it changed in the sky template", () => {
    const dir = copyFixture("sky", tmp.path);
    const result = customizeProject(dir, template("sky"), {
      ...BASE,
      title: "T",
      author: "A",
      tiles: "1x1",
      topModule: "tt_um_t",
    });
    expect(result.changedFiles).toEqual(["info.yaml", "src/project.v", "test/tb.v"]);
  });

  it("uses the module name in info.yaml, not the registry's placeholder", () => {
    const dir = copyFixture("sky", tmp.path);
    const info = join(dir, "info.yaml");
    writeFileSync(info, readFileSync(info, "utf8").replace('"tt_um_example"', '"tt_um_other"'));
    const project = join(dir, "src", "project.v");
    writeFileSync(project, readFileSync(project, "utf8").replace("tt_um_example", "tt_um_other"));
    const result = customizeProject(dir, template("sky"), {
      ...BASE,
      title: "T",
      author: "A",
      tiles: "1x1",
      topModule: "tt_um_t",
    });
    expect(result.previousTopModule).toBe("tt_um_other");
    expect(readFileSync(project, "utf8")).toMatch(/module tt_um_t \(/);
  });

  it("fails when no source declares the top module", () => {
    const dir = copyFixture("sky", tmp.path);
    const project = join(dir, "src", "project.v");
    writeFileSync(
      project,
      readFileSync(project, "utf8").replace("module tt_um_example", "module top"),
    );
    expect(() =>
      customizeProject(dir, template("sky"), {
        ...BASE,
        title: "T",
        author: "A",
        tiles: "1x1",
        topModule: "tt_um_t",
      }),
    ).toThrow(/exactly one file in src\/ to declare module tt_um_t, found 0/);
  });
});
