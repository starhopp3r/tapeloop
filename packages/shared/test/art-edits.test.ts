// The edits art makes to existing files, and their undoing byte for byte (ADR 0013): each
// template's own config.json, project.v and test/Makefile, awkward variants, and the cases that
// are given to the person instead of guessed. Then a whole apply and remove in a project.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  type AppliedArt,
  addToConfig,
  addToMag,
  addToMakefile,
  addToVerilog,
  applyPlan,
  artTarget,
  convert,
  describePlan,
  digitalSpace,
  loadArtData,
  magUnitNm,
  parseDefLayer,
  planApply,
  planRemove,
  readAppliedArt,
  removeInsertions,
  scanJsonRoot,
  unifiedDiff,
  useBlock,
  writeAppliedArt,
  writtenFiles,
} from "../src/index.js";
import { loadTemplates } from "../src/templates.js";
import { createdFixture, fixtureFile, isolateGit, tempDir } from "./helpers.ts";

const P = {
  cell: "tt_um_example_art",
  instance: "art_0",
  gds: "dir::../macros/tt_um_example_art.gds",
  lef: "dir::../macros/tt_um_example_art.lef",
  x: 24.2,
  y: 30,
};

const undo = (_text: string, r: ReturnType<typeof addToConfig>) => {
  if (!r.ok) throw new Error(r.manual.why);
  const back = removeInsertions(r.after, r.insertions);
  if (!back.ok) throw new Error(back.why);
  return back.after;
};

describe("src/config.json", () => {
  for (const id of ["sky", "ihp", "gf"]) {
    it(`${id}: adds MACROS and IGNORE_DISCONNECTED_MODULES before the template's banner, and removes them exactly`, () => {
      const text = fixtureFile(id, "src/config.json");
      const r = addToConfig(text, "src/config.json", P);
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      const scan = scanJsonRoot(r.after);
      expect(scan.members.filter((m) => m.key === "MACROS")).toHaveLength(1);
      const macros = r.after.indexOf('"MACROS"');
      expect(macros).toBeLessThan(r.after.indexOf("DO NOT CHANGE ANYTHING BELOW"));
      expect(r.after).toMatch(/"location": \[24\.2, 30\],/);
      expect(r.after).toMatch(/"IGNORE_DISCONNECTED_MODULES": \["tt_um_example_art"\],/);
      expect(r.after).not.toMatch(/ERROR_ON_DISCONNECTED_PINS/);
      // Everything that was there is still there, in order.
      expect(r.after.replace(r.insertions.map((i) => i.text).join(""), "")).toBe(text);
      expect(undo(text, r)).toBe(text);
    });
  }

  it("adds to an existing MACROS object and IGNORE_DISCONNECTED_MODULES list, never replacing them", () => {
    const text = `{\n  "MACROS": {\n    "other": {\n      "gds": ["x"]\n    }\n  },\n  "IGNORE_DISCONNECTED_MODULES": ["other"],\n  "CLOCK_PORT": "clk"\n}\n`;
    const r = addToConfig(text, "src/config.json", P);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.after).toMatch(/"other": \{/);
    expect(r.after).toMatch(/"IGNORE_DISCONNECTED_MODULES": \["tt_um_example_art", "other"\]/);
    expect(r.after.indexOf('"tt_um_example_art": {')).toBeLessThan(r.after.indexOf('"other": {'));
    expect(JSON.parse(r.after).MACROS.other).toEqual({ gds: ["x"] });
    expect(undo(text, r)).toBe(text);
  });

  it("fills an empty MACROS object and an empty list", () => {
    const text = `{\n  "MACROS": {},\n  "IGNORE_DISCONNECTED_MODULES": [],\n  "CLOCK_PORT": "clk"\n}\n`;
    const r = addToConfig(text, "src/config.json", P);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(JSON.parse(r.after).IGNORE_DISCONNECTED_MODULES).toEqual(["tt_um_example_art"]);
    expect(Object.keys(JSON.parse(r.after).MACROS)).toEqual(["tt_um_example_art"]);
    expect(undo(text, r)).toBe(text);
  });

  it("works in a file without the banner, after the opening brace", () => {
    const text = `{\n  "CLOCK_PERIOD": 20,\n  "CLOCK_PORT": "clk"\n}\n`;
    const r = addToConfig(text, "src/config.json", P);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(JSON.parse(r.after).CLOCK_PERIOD).toBe(20);
    expect(undo(text, r)).toBe(text);
  });

  it("gives the lines to add by hand for a file it cannot read or a name already there", () => {
    for (const text of [
      "{ not json",
      `{\n  "MACROS": [],\n  "X": 1\n}\n`,
      `{\n  "MACROS": {"tt_um_example_art": {}},\n  "X": 1\n}\n`,
    ]) {
      const r = addToConfig(text, "src/config.json", P);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.manual.lines).toMatch(/"MACROS": \{/);
    }
  });
});

describe("the top module's Verilog", () => {
  for (const id of ["sky", "ihp", "gf"]) {
    it(`${id}: adds the blackbox before the top module and the instance before its endmodule, and removes them exactly`, () => {
      const text = fixtureFile(id, "src/project.v");
      const r = addToVerilog(text, "src/project.v", "tt_um_example", P.cell, P.instance);
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      const topAt = r.after.search(/module tt_um_example\b(?!_)/);
      expect(r.after.indexOf(`module ${P.cell} ();`)).toBeLessThan(topAt);
      const inst = r.after.indexOf(`${P.cell} ${P.instance} ();`);
      expect(inst).toBeGreaterThan(topAt);
      expect(inst).toBeLessThan(r.after.lastIndexOf("endmodule"));
      expect(undo(text, r)).toBe(text);
    });
  }

  it("keeps a body's own indent, and handles attributes before module and a labelled endmodule", () => {
    const text = `\`default_nettype none\n(* keep_hierarchy *) module tt_um_example (input wire clk);\n    wire a;\nendmodule : tt_um_example\n`;
    const r = addToVerilog(text, "src/project.v", "tt_um_example", P.cell, P.instance);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.after).toMatch(/\n {4}tt_um_example_art art_0 \(\);\nendmodule : tt_um_example/);
      expect(undo(text, r)).toBe(text);
    }
  });

  it("refuses to guess: two declarations, endmodule sharing a line, code before module, the name taken", () => {
    const cases = [
      "`ifdef A\nmodule tt_um_example(); endmodule\n`else\nmodule tt_um_example();\nendmodule\n`endif\n",
      "module tt_um_example();\n  wire a; endmodule\n",
      "wire x; module tt_um_example();\nendmodule\n",
      "module tt_um_example_art(); endmodule\nmodule tt_um_example();\nendmodule\n",
      "module other();\nendmodule\n",
    ];
    for (const text of cases) {
      const r = addToVerilog(text, "src/project.v", "tt_um_example", P.cell, P.instance);
      expect(r.ok, text).toBe(false);
      if (!r.ok) expect(r.manual.lines).toMatch(/\(\* blackbox \*\) \(\* keep \*\)/);
    }
  });

  it("ignores a module named in a comment", () => {
    const text = "// module tt_um_example is below\nmodule tt_um_example();\nendmodule\n";
    expect(addToVerilog(text, "src/project.v", "tt_um_example", P.cell, P.instance).ok).toBe(true);
  });
});

describe("test/Makefile", () => {
  for (const id of ["sky", "ihp", "gf"]) {
    it(`${id}: adds the blackbox after the gate-level netlist line, and removes it exactly`, () => {
      const text = fixtureFile(id, "test/Makefile");
      const r = addToMakefile(text, "test/Makefile", P.cell);
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(r.after).toMatch(
        /VERILOG_SOURCES \+= \$\(PWD\)\/gate_level_netlist\.v\nVERILOG_SOURCES \+= \$\(PWD\)\/tt_um_example_art_blackbox\.v\n/,
      );
      expect(undo(text, r)).toBe(text);
    });
  }

  it("gives the line to add by hand when the netlist line is missing or repeated", () => {
    for (const text of [
      "SIM ?= icarus\n",
      "VERILOG_SOURCES += $(PWD)/gate_level_netlist.v\nVERILOG_SOURCES += $(PWD)/gate_level_netlist.v\n",
    ]) {
      const r = addToMakefile(text, "test/Makefile", P.cell);
      expect(r.ok).toBe(false);
      if (!r.ok)
        expect(r.manual.lines).toBe("VERILOG_SOURCES += $(PWD)/tt_um_example_art_blackbox.v");
    }
  });

  it("inserts on a new line and undoes cleanly when the netlist line has no trailing newline", () => {
    const text = "SIM ?= icarus\nVERILOG_SOURCES += $(PWD)/gate_level_netlist.v";
    const r = addToMakefile(text, "test/Makefile", P.cell);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.after).toBe(
      "SIM ?= icarus\nVERILOG_SOURCES += $(PWD)/gate_level_netlist.v\nVERILOG_SOURCES += $(PWD)/tt_um_example_art_blackbox.v",
    );
    expect(undo(text, r)).toBe(text);
  });
});

describe("the analog top cell", () => {
  const top =
    "magic\ntech sky130A\ntimestamp 1795477013\n<< metal4 >>\nrect 100 500 300 22076\n<< labels >>\nflabel metal4 s 100 500 300 600 0 FreeSans 480 0 0 0 VGND\n<< properties >>\n<< end >>\n";

  it("adds one use block before the labels, in the top cell's units, and removes it exactly", () => {
    expect(magUnitNm(top)).toBe(10);
    expect(magUnitNm("magic\nmagscale 1 2\n")).toBe(5);
    const block = useBlock("tt_um_a_art", "art_0", 1234567890, 6000, 10000, [0, 0, 2400, 1800]);
    const r = addToMag(top, "mag/tt_um_a.mag", block, "tt_um_a_art");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.after).toContain(
      "rect 100 500 300 22076\nuse tt_um_a_art  art_0\ntimestamp 1234567890\ntransform 1 0 6000 0 1 10000\nbox 0 0 2400 1800\n<< labels >>",
    );
    expect(undo(top, r)).toBe(top);
    expect(addToMag(r.after, "mag/tt_um_a.mag", block, "tt_um_a_art").ok).toBe(false);
  });
});

describe("a whole apply and remove", () => {
  const tmp = tempDir("tapeloop-art-plan-");
  let restore: () => void;
  beforeAll(() => {
    restore = isolateGit(tmp.path);
  });
  afterAll(() => {
    restore();
    tmp.cleanup();
  });

  it("shows the files and the diff, writes exactly that, records it, and removing restores every byte", () => {
    const dir = createdFixture("sky", tmp.path);
    const before = new Map(
      ["src/config.json", "src/project.v", "test/Makefile"].map((f) => [
        f,
        readFileSync(join(dir, f), "utf8"),
      ]),
    );
    const template = loadTemplates().find((t) => t.id === "sky");
    if (!template) throw new Error("no sky template");
    const t = artTarget(dir, template);
    expect(t.ok).toBe(true);
    if (!t.ok) return;
    expect(t.target.verilog).toBe("src/project.v");
    const def = parseDefLayer(
      readFileSync(new URL("./fixtures/art/def/sky.def", import.meta.url), "utf8"),
      "met4",
    );
    const space = digitalSpace(def, {
      spacingNm: 400,
      marginNm: 200,
      pinBandNm: 10000,
      source: "def",
    });
    const rgba = new Uint8Array(20 * 10 * 4).fill(0);
    for (let i = 3; i < rgba.length; i += 4) rgba[i] = 255;
    const settings = {
      cell: t.cell,
      instance: t.instance,
      image: { name: "logo.png", sha256: "a".repeat(64) },
      conversion: { threshold: 128, invert: false, dither: false, square: 0.49 },
      placement: { x: 24.2, y: 30, columns: 20, angle: 0, fit: "gap" as const },
      pillow: "13.0.0",
    };
    const shapes = convert(
      { width: 20, height: 10, rgba },
      settings.conversion,
      settings.placement,
      { keepouts: space.keepouts },
    );
    const imgSrc = join(tmp.path, "logo.png");
    writeFileSync(imgSrc, "PNGDATA");
    const plan = planApply(t.target, settings, shapes, space.keepouts, {
      imageCopy: { from: imgSrc, to: `macros/${t.cell}.source.png` },
    });
    expect(plan.problems).toEqual([]);
    expect(plan.manual).toEqual([]);
    expect(plan.files.map((f) => f.path).sort()).toEqual(
      [
        `macros/${t.cell}.gds`,
        `macros/${t.cell}.lef`,
        `macros/${t.cell}.source.png`,
        `test/${t.cell}_blackbox.v`,
      ].sort(),
    );
    expect(plan.edits.map((e) => e.path).sort()).toEqual([
      "src/config.json",
      "src/project.v",
      "test/Makefile",
    ]);
    const text = describePlan(plan);
    expect(text).toContain(`new  macros/${t.cell}.gds`);
    expect(text).toMatch(/\+\+\+ b\/src\/config\.json/);
    expect(text).toMatch(/^\+ {2}"MACROS": \{$/m);

    applyPlan(dir, plan);
    const applied: AppliedArt = {
      ...settings,
      image: { ...settings.image, kept: `macros/${t.cell}.source.png` },
      applied: "2026-11-28T00:00:00Z",
      files: writtenFiles(plan),
      insertions: plan.insertions,
      manual: plan.manual,
    };
    writeAppliedArt(dir, [applied]);
    expect(readAppliedArt(dir)).toEqual([applied]);
    expect(readFileSync(join(dir, `macros/${t.cell}.lef`), "utf8")).toMatch(/CLASS COVER/);

    // Applying again with another position replaces exactly TapeLoop's own lines.
    const moved = { ...settings, placement: { ...settings.placement, x: 25 } };
    const again = planApply(
      t.target,
      moved,
      convert({ width: 20, height: 10, rgba }, moved.conversion, moved.placement),
      space.keepouts,
      { previous: applied },
    );
    expect(again.problems).toEqual([]);
    const cfg = again.edits.find((e) => e.path === "src/config.json");
    expect(cfg?.after).toMatch(/"location": \[25, 30\]/);
    expect(cfg?.after.match(/MACROS/g)).toHaveLength(1);

    const removal = planRemove({ root: dir }, applied);
    expect(removal.problems).toEqual([]);
    applyPlan(dir, removal);
    writeAppliedArt(dir, []);
    for (const [f, text0] of before) expect(readFileSync(join(dir, f), "utf8")).toBe(text0);
    expect(readAppliedArt(dir)).toEqual([]);
    expect(
      JSON.parse(readFileSync(join(dir, ".tapeloop/project.json"), "utf8")).art,
    ).toBeUndefined();
  });

  it("leaves a file TapeLoop wrote but someone changed, and says so", () => {
    const dir = createdFixture("sky", tmp.path);
    mkdirSync(join(dir, "macros"), { recursive: true });
    writeFileSync(join(dir, "macros/x.gds"), "changed");
    const removal = planRemove(
      { root: dir },
      {
        cell: "x",
        instance: "art_0",
        image: { name: "a.png", sha256: "b".repeat(64) },
        conversion: { threshold: 128, invert: false, dither: false, square: 0.49 },
        placement: { x: 1, y: 1, columns: 1, angle: 0, fit: "gap" },
        pillow: "13.0.0",
        applied: "",
        files: [{ path: "macros/x.gds", sha256: "0".repeat(64) }],
        insertions: [],
        manual: [],
      },
    );
    expect(removal.deletes).toEqual([]);
    expect(removal.problems[0]).toMatch(/changed since TapeLoop wrote it/);
  });
});

describe("the diff", () => {
  it("shows insertions with context and line numbers", () => {
    const d = unifiedDiff("a.txt", "1\n2\n3\n4\n5\n6\n7\n8\n", "1\n2\n3\n4\nX\nY\n5\n6\n7\n8\n");
    expect(d).toBe(
      [
        "--- a/a.txt",
        "+++ b/a.txt",
        "@@ -2,6 +2,8 @@",
        " 2",
        " 3",
        " 4",
        "+X",
        "+Y",
        " 5",
        " 6",
        " 7",
      ].join("\n"),
    );
  });
});

it("loads the art data the plan needs", () => {
  expect(loadArtData().pdks.sky130A?.layer.lef).toBe("met4");
});
