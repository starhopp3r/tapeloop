// The design invariants (project/design.ts): what the guard reports after an edit to src/ or
// info.yaml, and what the rtl stage's check now also enforces.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
  detectProject,
  editInfoYaml,
  loadTemplates,
  modulePorts,
  projectInvariants,
  projectStatus,
} from "../src/index.ts";
import { createdFixture, tempDir } from "./helpers.ts";

const tmp = tempDir("tapeloop-design-");
afterAll(() => tmp.cleanup());
const templates = loadTemplates();
const tpl = (id: string) => templates.find((t) => t.id === id) as (typeof templates)[number];
let n = 0;
const project = (id: string, fields = {}) =>
  createdFixture(id, join(tmp.path, String(++n)), fields);
const errors = (dir: string, id: string) =>
  projectInvariants(dir, tpl(id))
    .problems.filter((p) => p.severity === "error")
    .map((p) => p.message);

describe("projectInvariants", () => {
  it.each(["ihp", "sky", "gf", "sky-analog"])("holds for a new %s project", (id) => {
    const dir = project(id);
    const inv = projectInvariants(dir, tpl(id));
    expect(inv.problems).toEqual([]);
    expect(inv.topModule).toBe("tt_um_octocat_adder");
  });

  it("reports a top module name without tt_um_ in info.yaml", () => {
    const dir = project("sky");
    const path = join(dir, "info.yaml");
    writeFileSync(
      path,
      editInfoYaml(readFileSync(path, "utf8"), { project: { top_module: "adder" } }),
    );
    expect(errors(dir, "sky").join("\n")).toMatch(/tt_um_/);
  });

  it("reports a top module that no listed source declares", () => {
    const dir = project("sky");
    const v = join(dir, "src", "project.v");
    writeFileSync(
      v,
      readFileSync(v, "utf8").replace("module tt_um_octocat_adder", "module tt_um_octocat_other"),
    );
    expect(errors(dir, "sky")).toContain(
      "No file in source_files declares module tt_um_octocat_adder.",
    );
  });

  it("reports ports that differ from the template's", () => {
    const dir = project("gf");
    const v = join(dir, "src", "project.v");
    writeFileSync(
      v,
      readFileSync(v, "utf8")
        .replace("output wire [7:0] uo_out", "output wire [3:0] uo_out")
        .replace("input  wire       rst_n", "input  wire       reset"),
    );
    expect(errors(dir, "gf")).toEqual([
      "Port uo_out of tt_um_octocat_adder is 4 bits wide; the template's is 8.",
      "Module tt_um_octocat_adder has no port rst_n.",
      "Module tt_um_octocat_adder has port reset, which is not in Tiny Tapeout's fixed port list.",
    ]);
  });

  it("reports a used module in a file source_files does not list, and warns about unused ones", () => {
    const dir = project("sky");
    const v = join(dir, "src", "project.v");
    writeFileSync(
      v,
      readFileSync(v, "utf8").replace(
        "endmodule",
        "  adder u_add (.a(ui_in), .b(uio_in));\nendmodule",
      ),
    );
    writeFileSync(
      join(dir, "src", "adder.v"),
      "module adder(input [7:0] a, input [7:0] b);\nendmodule\n",
    );
    writeFileSync(join(dir, "src", "old.v"), "module old_thing(input a);\nendmodule\n");
    const problems = projectInvariants(dir, tpl("sky")).problems;
    expect(problems).toContainEqual({
      severity: "error",
      message:
        "src/adder.v declares adder, which the listed sources use, but info.yaml source_files does not list it.",
    });
    expect(problems).toContainEqual({
      severity: "warning",
      message: "src/old.v is not in info.yaml source_files, so tt-support-tools ignores it.",
    });
  });

  it("on the analog template, reports GDS and LEF files not named after the top module", () => {
    const dir = project("sky-analog");
    mkdirSync(join(dir, "gds"));
    writeFileSync(join(dir, "gds", "bandgap.gds"), "");
    expect(errors(dir, "sky-analog")).toEqual([
      "gds/ has bandgap.gds but no tt_um_octocat_adder.gds: the file names must match top_module (tinytapeout.com/specs/analog).",
    ]);
  });

  it("is what the rtl stage checks: a port problem keeps rtl in progress", () => {
    const dir = project("sky");
    const v = join(dir, "src", "project.v");
    writeFileSync(
      v,
      readFileSync(v, "utf8").replace("input  wire       ena", "input  wire       enable"),
    );
    const rtl = projectStatus(detectProject(dir, templates)).stages.find((s) => s.id === "rtl");
    expect(rtl?.status).toBe("in-progress");
    expect(rtl?.reasons.join(" ")).toMatch(/has no port ena/);
  });
});

describe("modulePorts", () => {
  it("reads old-style port lists with directions in the body", () => {
    const text = "module m (a, b, c);\n  input [7:0] a;\n  output reg b;\n  inout c;\nendmodule\n";
    expect(modulePorts(text, "m")).toEqual([
      { name: "a", direction: "input", width: 8 },
      { name: "b", direction: "output", width: 1 },
      { name: "c", direction: "inout", width: 1 },
    ]);
  });

  it("skips parameters and comments, and leaves parameterised widths open", () => {
    const text =
      "module m #(parameter W = 8) (\n  input wire [W-1:0] a, // x\n  /* y */ output wire b\n);\nendmodule";
    expect(modulePorts(text, "m")).toEqual([
      { name: "a", direction: "input" },
      { name: "b", direction: "output", width: 1 },
    ]);
  });
});
