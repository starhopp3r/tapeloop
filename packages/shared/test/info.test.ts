import { describe, expect, it } from "vitest";
import {
  editInfoYaml,
  formatInfoProblem,
  type InfoProblem,
  infoErrors,
  loadTemplates,
  parseInfoYaml,
  type Template,
  validateInfoYaml,
} from "../src/index.ts";
import { fixtureFile, TEMPLATE_IDS } from "./helpers.ts";

function template(id: string): Template {
  const t = loadTemplates().find((x) => x.id === id);
  if (!t) throw new Error(id);
  return t;
}

/** A template's info.yaml filled in the way /new-project fills it, so it validates cleanly. */
function filled(id: string): string {
  return editInfoYaml(fixtureFile(id, "info.yaml"), {
    project: {
      title: "Adder",
      author: "Octo Cat",
      description: "Adds numbers",
      top_module: "tt_um_octocat_adder",
    },
    pinout: { "ui[0]": "a0" },
  });
}

function replace(text: string, from: RegExp | string, to: string): string {
  const out = text.replace(from, to);
  if (out === text) throw new Error(`test setup: ${String(from)} not found`);
  return out;
}

function errors(problems: InfoProblem[]): string[] {
  return problems.filter((p) => p.severity === "error").map((p) => p.message);
}

function find(problems: InfoProblem[], text: string | RegExp): InfoProblem {
  const hit = problems.find((p) =>
    typeof text === "string" ? p.message === text : text.test(p.message),
  );
  if (!hit) throw new Error(`no problem ${String(text)} in ${JSON.stringify(problems, null, 1)}`);
  return hit;
}

/** The 1-based line of the first line containing `needle`. */
function lineOf(text: string, needle: string): number {
  return text.split("\n").findIndex((l) => l.includes(needle)) + 1;
}

describe.each(TEMPLATE_IDS)("parseInfoYaml on the %s template", (id) => {
  const text = fixtureFile(id, "info.yaml");
  const parsed = parseInfoYaml(text);

  it("reads every field with its type", () => {
    const p = parsed.info?.project;
    expect(parsed.problems).toEqual([]);
    expect(parsed.info?.yamlVersion).toBe(6);
    expect(p).toMatchObject({
      title: "",
      author: "",
      discord: "",
      description: "",
      clockHz: 0,
      topModule: "tt_um_example",
      sourceFiles: ["project.v"],
      tiles: template(id).tiles.default,
    });
    if (id === "sky-analog") {
      expect(p).toMatchObject({ language: "Analog", analogPins: 2, usesVapwr: false });
    } else {
      expect(p?.language).toBe("Verilog");
      expect(p?.analogPins).toBeUndefined();
    }
  });

  it("reads the pinout in file order, with ua only for analog", () => {
    const pins = Object.keys(parsed.info?.pinout ?? {});
    const digital = ["ui", "uo", "uio"].flatMap((g) =>
      [...Array(8).keys()].map((i) => `${g}[${i}]`),
    );
    const analog = [...Array(6).keys()].map((i) => `ua[${i}]`);
    expect(pins).toEqual(id === "sky-analog" ? [...digital, ...analog] : digital);
  });

  it("places keys on their lines", () => {
    expect(parsed.lineOf("project.tiles")).toBe(lineOf(text, "  tiles:"));
    expect(parsed.lineOf("pinout.uo[3]")).toBe(lineOf(text, "uo[3]:"));
    expect(parsed.lineOf("yaml_version")).toBe(lineOf(text, "yaml_version:"));
  });

  it("finds exactly tt-support-tools' four errors as shipped, plus the placeholder name", () => {
    const v = validateInfoYaml(text, template(id));
    expect(errors(v.problems)).toEqual([
      "Project title cannot be empty",
      "Project author cannot be empty",
      "Project description cannot be empty",
      `"tt_um_example" is the template's own name. The name must be unique on the shuttle, so include your GitHub username.`,
      "Please fill in the 'pinout' section",
    ]);
    expect(find(v.problems, "Project title cannot be empty")).toMatchObject({
      line: lineOf(text, "  title:"),
      path: "project.title",
      source: "tt-support-tools",
    });
    expect(find(v.problems, /template's own name/).source).toBe("tapeloop");
  });

  it("accepts the project /new-project would write", () => {
    expect(validateInfoYaml(filled(id), template(id)).problems).toEqual([]);
  });
});

describe("validateInfoYaml on malformed files", () => {
  const sky = template("sky");
  const analog = template("sky-analog");

  it("reports YAML syntax errors with their line and stops", () => {
    const text = replace(filled("sky"), '  tiles: "1x1"', '  tiles: "1x1\n  oops: [');
    const v = validateInfoYaml(text, sky);
    expect(v.info).toBeUndefined();
    expect(v.problems[0]?.message).toMatch(/^Error parsing info.yaml: /);
    expect(v.problems[0]?.line).toBeGreaterThanOrEqual(lineOf(text, "  tiles:"));
  });

  it("reports a key given twice at its second occurrence", () => {
    const text = replace(filled("sky"), "  clock_hz:", '  title: "Again"\n  clock_hz:');
    const v = validateInfoYaml(text, sky);
    expect(v.problems[0]?.message).toMatch(/unique/);
    expect(v.problems[0]?.line).toBe(lineOf(text, 'title: "Again"'));
  });

  it("rejects a file that is not a mapping", () => {
    expect(validateInfoYaml("- a\n- b\n").problems[0]?.message).toMatch(/must be a mapping/);
  });

  it("reports missing sections and keys with tt-support-tools' wording", () => {
    expect(errors(validateInfoYaml("yaml_version: 6\n").problems)).toEqual([
      "Missing 'project' section",
      "Missing 'pinout' section",
    ]);
    const text = replace(filled("sky"), /^ {2}clock_hz:.*\n/m, "");
    const v = validateInfoYaml(replace(text, /^yaml_version: 6\n?/m, ""), sky);
    expect(errors(v.problems)).toEqual([
      "Missing 'yaml_version'",
      "Missing key 'clock_hz' in 'project' section",
    ]);
  });

  it("checks types: clock_hz and analog_pins integers, uses_vapwr a boolean", () => {
    let text = replace(filled("sky-analog"), /clock_hz:\s+0/, 'clock_hz: "50 MHz"');
    text = replace(text, /analog_pins:\s+2/, "analog_pins: 7");
    const v = validateInfoYaml(text, analog);
    expect(find(v.problems, /clock_hz.*must be an integer/).line).toBe(lineOf(text, "clock_hz:"));
    expect(find(v.problems, /analog_pins.*between 0 and 6/).line).toBe(
      lineOf(text, "analog_pins:"),
    );
  });

  it("reads YAML 1.1 as tt-support-tools' PyYAML does: yes is true, 1_000 is 1000", () => {
    let text = replace(filled("sky-analog"), /uses_vapwr:\s+false/, "uses_vapwr: yes");
    text = replace(text, /clock_hz:\s+0/, "clock_hz: 50_000_000");
    const p = parseInfoYaml(text).info?.project;
    expect(p?.usesVapwr).toBe(true);
    expect(p?.clockHz).toBe(50_000_000);
    expect(validateInfoYaml(text, analog).problems).toEqual([]);
  });

  it("rejects VAPWR without analog pins", () => {
    let text = replace(filled("sky-analog"), /uses_vapwr:\s+false/, "uses_vapwr: true");
    text = replace(text, /analog_pins:\s+2/, "analog_pins: 0");
    expect(errors(validateInfoYaml(text, analog).problems)).toEqual([
      "Projects with VAPWR power need at least one analog pin",
    ]);
  });

  it("accepts the legacy uses_3v3 with a warning", () => {
    const text = replace(filled("sky-analog"), "uses_vapwr:", "uses_3v3:");
    const v = validateInfoYaml(text, analog);
    expect(errors(v.problems)).toEqual([]);
    expect(find(v.problems, /legacy name/)).toMatchObject({ severity: "warning" });
    expect(parseInfoYaml(text).info?.project.usesVapwr).toBe(false);
  });

  it("checks tiles against the template's list, not tt-support-tools' longer one", () => {
    // tt-support-tools accepts 3x4 for sky130A; the sky template's info.yaml does not list it.
    const text = editInfoYaml(filled("sky"), { project: { tiles: "3x4" } });
    expect(find(validateInfoYaml(text, sky).problems, /'tiles'.*3x4/)).toMatchObject({
      source: "tapeloop",
      line: lineOf(text, "  tiles:"),
    });
    expect(validateInfoYaml(text).problems).toEqual([]);
  });

  it("reuses the wizard's top module rules", () => {
    const bad = editInfoYaml(filled("sky"), { project: { top_module: "tt_um_my-chip" } });
    expect(errors(validateInfoYaml(bad, sky).problems)).toEqual([
      "Use only letters, digits and underscores (no spaces, hyphens or dots).",
    ]);
    const noPrefix = editInfoYaml(filled("sky"), { project: { top_module: "chip" } });
    expect(errors(validateInfoYaml(noPrefix, sky).problems)).toEqual([
      "Top module must start with 'tt_um_' (e.g. tt_um_my_project)",
    ]);
  });

  it("checks source_files the way the tools do", () => {
    const glob = editInfoYaml(filled("sky"), { project: { source_files: ["*.v"] } });
    expect(errors(validateInfoYaml(glob, sky).problems)).toEqual([
      "* not allowed, please specify each file",
    ]);
    const empty = replace(
      filled("sky"),
      /source_files:[^\n]*\n\s+- "project.v"/,
      "source_files: []",
    );
    expect(errors(validateInfoYaml(empty, sky).problems)).toEqual(["No source files specified"]);
  });

  it("reports missing and extra pins at their lines", () => {
    let text = replace(filled("sky"), /^ {2}uo\[5\]:.*\n/m, "");
    text = replace(text, "  uio[0]:", '  uio[8]: "x"\n  uio[0]:');
    const v = validateInfoYaml(text, sky);
    expect(errors(v.problems)).toEqual([
      "Missing 'uo[5]' in 'pinout' section",
      "Invalid keys ['uio[8]'] in 'pinout' section. Please remove them.",
    ]);
    expect(find(v.problems, /Invalid keys/).line).toBe(lineOf(text, "uio[8]"));
  });

  it("warns about a labelled analog pin beyond analog_pins, and analog pins on a digital template", () => {
    const text = editInfoYaml(filled("sky-analog"), { pinout: { "ua[4]": "vout" } });
    expect(
      find(validateInfoYaml(text, analog).problems, /ua\[4\].*not be connected/),
    ).toMatchObject({
      severity: "warning",
      line: lineOf(text, "ua[4]"),
    });
    const inProject = replace(filled("sky"), "  clock_hz:", "  analog_pins: 1\n  clock_hz:");
    expect(errors(validateInfoYaml(inProject, sky).problems)).toEqual([
      "The sky template has no analog pins; analog_pins must be 0.",
    ]);
  });

  it("warns about unknown keys, which tt-support-tools ignores", () => {
    const text = replace(filled("sky"), "  clock_hz:", '  top_modul: "x"\n  clock_hz:');
    expect(find(validateInfoYaml(text, sky).problems, /Unknown key 'top_modul'/).severity).toBe(
      "warning",
    );
  });

  it("formats a problem as file:line", () => {
    const [p] = validateInfoYaml(fixtureFile("sky", "info.yaml")).problems;
    expect(formatInfoProblem(p as InfoProblem)).toMatch(
      /^info\.yaml:\d+: Project title cannot be empty$/,
    );
  });

  it("infoErrors lists only errors", () => {
    const text = replace(filled("sky"), "  clock_hz:", '  extra: "x"\n  clock_hz:');
    expect(infoErrors(text, sky)).toEqual([]);
  });
});

describe("editInfoYaml", () => {
  it.each(TEMPLATE_IDS)("changes only the edited lines of the %s template", (id) => {
    const before = fixtureFile(id, "info.yaml");
    const after = editInfoYaml(before, {
      project: { title: "T", clock_hz: 50_000_000, tiles: "2x2" },
      pinout: { "uo[1]": "carry" },
    });
    const a = after.split("\n");
    const changed = before.split("\n").filter((line, i) => line !== a[i]);
    expect(a).toHaveLength(before.split("\n").length);
    expect(changed.map((l) => l.trim().split(":")[0])).toEqual([
      "title",
      "clock_hz",
      "tiles",
      "uo[1]",
    ]);
    // Comments survive, at their column when the value fits.
    expect(a[lineOf(after, "clock_hz:") - 1]).toMatch(
      /^ {2}clock_hz:\s+50000000\s+# Clock frequency/,
    );
  });

  it("writes numbers and booleans plain, so they keep their types", () => {
    const out = editInfoYaml(fixtureFile("sky-analog", "info.yaml"), {
      project: { analog_pins: 4, uses_vapwr: true },
    });
    expect(parseInfoYaml(out).info?.project).toMatchObject({ analogPins: 4, usesVapwr: true });
  });

  it("replaces the source_files list, keeping comments around it", () => {
    const before = fixtureFile("sky", "info.yaml");
    const out = editInfoYaml(before, { project: { source_files: ["top.v", "alu.v"] } });
    expect(parseInfoYaml(out).info?.project.sourceFiles).toEqual(["top.v", "alu.v"]);
    expect(out).toContain('    - "top.v"\n    - "alu.v"\n');
    expect(out.split("\n").filter((l) => l.trimStart().startsWith("#"))).toEqual(
      before.split("\n").filter((l) => l.trimStart().startsWith("#")),
    );
  });

  it("handles the analog template's trailing spaces after source_files:", () => {
    const out = editInfoYaml(fixtureFile("sky-analog", "info.yaml"), {
      project: { source_files: ["amp.v"] },
    });
    expect(parseInfoYaml(out).info?.project.sourceFiles).toEqual(["amp.v"]);
  });

  it("rewrites a flow list as a flow list", () => {
    const text = replace(
      fixtureFile("sky", "info.yaml"),
      /source_files:[^\n]*\n\s+- "project.v"/,
      'source_files: ["project.v"]',
    );
    const out = editInfoYaml(text, { project: { source_files: ["a.v", "b.v"] } });
    expect(out).toContain('source_files: ["a.v", "b.v"]');
  });

  it("refuses to add a field that is not there", () => {
    expect(() =>
      editInfoYaml(fixtureFile("sky", "info.yaml"), { project: { analog_pins: 1 } }),
    ).toThrow(/no `project.analog_pins`/);
  });
});
