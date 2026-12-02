// Report parsers, tested against reports from real runs: hardens of the unmodified sky and gf
// templates (fixtures/harden/<id>), cocotb runs of their testbenches, Tiny Tapeout's docs check, and
// Magic, netgen and layout files from an analog layout made from the 1x2 pin template
// (fixtures/analog). fixtures/harden/README.md and fixtures/analog/README.md say how each was made.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  consoleErrors,
  consoleStep,
  layersUnder,
  lines,
  parseDef,
  parseDocsCheck,
  parseFlowMessages,
  parseGds,
  parseJunit,
  parseLef,
  parseLyp,
  parseMagicDrc,
  parseMetrics,
  parseNetgenLvs,
  parseNgspice,
  parseStaClockWarnings,
  parseSynthesisWarnings,
  parseTtToolLog,
  parseUtilisation,
  parseVerilatorLint,
  stepDir,
} from "../src/index.ts";

const FIX = fileURLToPath(new URL("./fixtures/", import.meta.url));
const read = (...p: string[]) => readFileSync(join(FIX, ...p), "utf8");
const RUN = (id: string) => join("harden", id, "runs", "wokwi");

describe("LibreLane metrics", () => {
  it("reads the sky harden's metrics", () => {
    const m = parseMetrics(read(RUN("sky"), "final", "metrics.json"));
    expect(m.instances).toBe(4592);
    expect(m.fillCells).toBe(4292);
    expect(m.tapCells).toBe(225);
    // tt_tool.py --print-cell-category totals 75 cells "excluding fill and tap cells".
    expect(m.cells).toBe(75);
    expect(read("harden", "sky", "print-stats.txt")).toContain("2.786 %");
    expect(m.setupWorstSlack).toBeCloseTo(7.567, 3);
    expect(m.holdWorstSlack).toBeCloseTo(8.16, 2);
    expect(m.setupViolations).toBe(0);
    expect(m.holdViolations).toBe(0);
    expect(m.magicDrcErrors).toBe(0);
    expect(m.routeDrcErrors).toBe(0);
    expect(m.lvsErrors).toBe(0);
    expect(m.antennaViolatingNets).toBe(0);
    // RUN_KLAYOUT_DRC is 0 in the template's config.json, so KLayout reports nothing.
    expect(m.klayoutDrcErrors).toBeUndefined();
  });

  it("reads the gf harden's metrics", () => {
    const m = parseMetrics(read(RUN("gf"), "final", "metrics.json"));
    expect(m.cells).toBeGreaterThan(0);
    expect(m.magicDrcErrors).toBe(0);
    expect(m.lvsErrors).toBe(0);
    expect(typeof m.setupWorstSlack).toBe("number");
  });

  it("ignores non-numeric and infinite values", () => {
    const m = parseMetrics(
      JSON.stringify({ timing__setup__ws: "inf", design__instance__count: "12" }),
    );
    expect(m.setupWorstSlack).toBeUndefined();
    expect(m.instances).toBe(12);
    expect(m.cells).toBe(12);
  });
});

describe("utilisation", () => {
  it("takes GPL-0019 from global placement, as tt_tool.py --print-stats does", () => {
    const sky = parseUtilisation(
      read(RUN("sky"), "28-openroad-globalplacement", "openroad-globalplacement.log"),
    );
    expect(sky).toEqual({ pct: 2.786, line: 36 });
    expect(read("harden", "gf", "print-stats.txt")).toContain(
      `${String(
        parseUtilisation(
          read(RUN("gf"), "28-openroad-globalplacement", "openroad-globalplacement.log"),
        )?.pct,
      )} %`,
    );
  });
});

describe("flow warnings", () => {
  it("groups warning.log by tool code with the first line", () => {
    const groups = parseFlowMessages(read(RUN("sky"), "warning.log"));
    const sta = groups.find((g) => g.message.startsWith("[STA-1140]"));
    expect(sta?.count).toBeGreaterThan(1);
    const text = lines(read(RUN("sky"), "warning.log"));
    for (const g of groups) expect(text[g.line - 1]?.trim()).toBe(g.message);
    expect(groups.some((g) => g.message.startsWith("[CTS-0083]"))).toBe(true);
  });

  it("finds no errors in a passing harden", () => {
    expect(parseFlowMessages(read(RUN("sky"), "error.log"))).toEqual([]);
  });
});

describe("synthesis and clock warnings", () => {
  it("matches tt_tool.py --print-warnings on the template designs (none)", () => {
    expect(
      parseSynthesisWarnings(read(RUN("sky"), "06-yosys-synthesis", "yosys-synthesis.log")),
    ).toEqual([]);
    expect(
      parseStaClockWarnings(
        read(RUN("sky"), "55-openroad-stapostpnr", "nom_tt_025C_1v80", "checks.rpt"),
      ),
    ).toEqual([]);
    expect(read("harden", "sky", "print-warnings.txt").trim()).toBe("");
  });

  it("selects Warning: lines, without WIDTHLABEL, with line numbers", () => {
    const log = "x\nWarning: wire w is used but has no driver.\nWarning: WIDTHLABEL bogus\n";
    expect(parseSynthesisWarnings(log)).toEqual([
      { message: "Warning: wire w is used but has no driver.", line: 2, count: 1 },
    ]);
    // tt-support-tools selects with `"clock" in line`, so "unclocked" counts too.
    expect(
      parseStaClockWarnings("Warning: There is 1 unclocked register/latch pin.\nWarning: other\n"),
    ).toHaveLength(1);
    expect(parseStaClockWarnings("Warning: clock clk has no sinks\n")[0]?.line).toBe(1);
  });
});

describe("Verilator lint", () => {
  it("finds nothing in the template's clean lint log", () => {
    expect(parseVerilatorLint(read(RUN("sky"), "01-verilator-lint", "verilator-lint.log"))).toEqual(
      [],
    );
  });

  it("reads warnings and errors with file and line", () => {
    const log = [
      "%Warning-UNUSEDSIGNAL: /p/src/project.v:20:8: Signal is not used: 'x'",
      "                     : ... note",
      "%Error: /p/src/project.v:30:1: syntax error, unexpected endmodule",
    ].join("\n");
    expect(parseVerilatorLint(log)).toEqual([
      {
        severity: "warning",
        code: "UNUSEDSIGNAL",
        file: "/p/src/project.v",
        fileLine: 20,
        message: "Signal is not used: 'x'",
        line: 1,
      },
      {
        severity: "error",
        file: "/p/src/project.v",
        fileLine: 30,
        message: "syntax error, unexpected endmodule",
        line: 3,
      },
    ]);
  });
});

describe("console", () => {
  it("names each LibreLane step as it starts", () => {
    const steps = lines(read("harden", "sky", "harden-console.log"))
      .map(consoleStep)
      .filter(Boolean);
    expect(steps[0]).toBe("Verilator.Lint");
    expect(steps).toContain("OpenROAD.DetailedRouting");
    expect(steps.at(-1)).toBe("Misc.ReportManufacturability");
    expect(consoleErrors(read("harden", "sky", "harden-console.log"))).toEqual([]);
  });

  it("reads LibreLane's ERROR lines", () => {
    const text =
      "[10:00:00] INFO  ok\n[10:00:01] ERROR    The following error was encountered while running the flow:          __main__.py:205\n";
    expect(consoleErrors(text)).toEqual([
      { message: "The following error was encountered while running the flow:", line: 2, count: 1 },
    ]);
  });

  it("picks the highest-numbered step directory", () => {
    expect(
      stepDir(
        ["9-x-a", "36-openroad-stamidpnr", "100-openroad-stamidpnr", "31-openroad-stamidpnr"],
        "openroad-stamidpnr",
      ),
    ).toBe("100-openroad-stamidpnr");
  });
});

describe("cocotb results.xml", () => {
  it("reads passing RTL and gate-level runs", () => {
    for (const id of ["sky", "gf"]) {
      for (const f of ["rtl-results.xml", "gl-results.xml"]) {
        const r = parseJunit(read("harden", id, "test", f));
        expect(r, `${id} ${f}`).toMatchObject({ tests: 1, failures: 0, errors: 0, skipped: 0 });
        expect(r.cases[0]).toMatchObject({ name: "test_project", status: "passed" });
      }
    }
  });

  it("reads a failing test with its message and the test file line", () => {
    const r = parseJunit(read("harden", "cocotb-fail", "results.xml"));
    expect(r).toMatchObject({ tests: 1, failures: 1 });
    expect(r.cases[0]?.status).toBe("failed");
    expect(r.cases[0]?.message).toMatch(/^assert LogicArray\('00110010'.*== 51$/);
    expect(r.cases[0]?.file).toMatch(/test\/test\.py$/);
    expect(r.cases[0]?.fileLine).toBe(37);
  });
});

describe("tt_tool.py output", () => {
  it("reads the docs check's failure lists", () => {
    const r = parseDocsCheck(read("harden", "docs-check", "fail.txt"), 1);
    expect(r.passed).toBe(false);
    expect(r.errors.map((e) => e.message)).toEqual([
      "info.yaml: Please fill in the 'pinout' section",
      "docs/info.md: Missing 'How it works' section in docs/info.md",
      "docs/info.md: Missing 'How to test' section in docs/info.md",
    ]);
    expect(r.errors[0]?.line).toBe(2);
  });

  it("reads a passing docs check", () => {
    expect(parseDocsCheck(read("harden", "docs-check", "pass.txt"), 0)).toEqual({
      passed: true,
      errors: [],
    });
    expect(parseDocsCheck(read("harden", "docs-check", "pass.txt"), 1).passed).toBe(false);
  });

  it("reads logged errors", () => {
    const log =
      "2026-11-24 06:49:06,006 - project    - ERROR    - Error loading info.yaml: Project title cannot be empty\n";
    expect(parseTtToolLog(log)).toEqual([
      {
        module: "project",
        level: "ERROR",
        message: "Error loading info.yaml: Project title cannot be empty",
        line: 1,
      },
    ]);
    expect(parseDocsCheck(log, 1).errors[0]?.message).toMatch(/title cannot be empty/);
  });
});

describe("netgen LVS", () => {
  it("passes LibreLane's report on the sky harden", () => {
    const r = parseNetgenLvs(read(RUN("sky"), "66-netgen-lvs", "reports", "lvs.netgen.rpt"));
    expect(r).toMatchObject({ matched: true, result: "Circuits match uniquely.", problems: [] });
  });

  it("summarises a real mismatch (one cell removed from the netlist)", () => {
    const r = parseNetgenLvs(read("analog", "reports", "lvs-mismatch.rpt"));
    expect(r.matched).toBe(false);
    expect(r.result).toBe("Top level cell failed pin matching.");
    const msgs = r.problems.map((p) => p.message);
    expect(msgs).toContain("Netlists do not match.");
    expect(msgs.some((m) => m.startsWith("Number of devices: 76 **Mismatch**"))).toBe(true);
    expect(msgs.some((m) => /pin or net rows marked \*\*Mismatch\*\*/.test(m))).toBe(true);
    expect(r.problems.length).toBeLessThan(10);
  });

  it("fails a comparison whose devices differ only in size (property errors)", () => {
    const r = parseNetgenLvs(read("analog", "reports", "lvs-property-error.rpt"));
    // netgen's own final result still reads as a match.
    expect(r.result).toBe("Circuits match uniquely.");
    expect(r.propertyErrors).toBe(true);
    expect(r.matched).toBe(false);
    const msgs = r.problems.map((p) => p.message);
    expect(msgs).toContain("Property errors were found.");
    expect(msgs).toContain(
      "sky130_fd_pr__pfet_01v8:M2 vs. sky130_fd_pr__pfet_01v8:M2: w circuit1: 4 circuit2: 2 (delta=66.7%, cutoff=1%)",
    );
  });

  it("passes the same netlists when the sizes agree", () => {
    const r = parseNetgenLvs(read("analog", "reports", "lvs-property-same.rpt"));
    expect(r).toMatchObject({ matched: true, propertyErrors: false, problems: [] });
  });

  it("does not pass a cell netgen did not check", () => {
    const r = parseNetgenLvs(read("analog", "reports", "lvs-empty-layout.rpt"));
    expect(r.matched).toBe(false);
    expect(r.result).toMatch(/has no elements and\/or nodes\.\s+Not checked\./);
  });
});

describe("Magic DRC", () => {
  it("reads LibreLane's clean report and TapeLoop's", () => {
    expect(parseMagicDrc(read(RUN("sky"), "62-magic-drc", "reports", "drc.magic.rpt"))).toEqual({
      count: 0,
      rules: [],
    });
    expect(parseMagicDrc(read("analog", "reports", "drc-clean.rpt"))).toEqual({
      count: 0,
      rules: [],
    });
  });

  it("reads rules and box counts from a real failing report", () => {
    expect(parseMagicDrc(read("analog", "reports", "drc-bad.rpt"))).toEqual({
      count: 2,
      rules: [
        { message: "Metal1 minimum area < 0.083um^2 (met1.6)", line: 3, count: 1 },
        { message: "Metal1 width < 0.14um (met1.1)", line: 7, count: 1 },
      ],
    });
  });
});

describe("ngspice", () => {
  it("reads measurements from a real batch run, not the memory report", () => {
    const r = parseNgspice(read("analog", "reports", "ngspice-rc.log"));
    expect(r.measurements).toEqual({ tdelay: "7.354593e-10", vmax: "1.800000e+00" });
    expect(r.completed).toBe(true);
    expect(r.errors).toEqual([]);
  });

  it("reads the error from a real failed run", () => {
    const r = parseNgspice(read("analog", "reports", "ngspice-broken.log"));
    expect(r.completed).toBe(false);
    expect(r.errors.map((e) => e.message)).toEqual([
      "Error on line 3 or its substitute:",
      "Simulation interrupted due to error!",
    ]);
    expect(r.warnings[0]?.message).toBe("warning, can't find model 'nosuchmodel' from line");
    expect(r.measurements).toEqual({});
  });
});

describe("layout files", () => {
  const gds = readFileSync(join(FIX, "analog", "project", "gds", "tt_um_tapeloop_analog.gds"));
  const lef = read("analog", "project", "lef", "tt_um_tapeloop_analog.lef");

  it("reads a GDS written by Magic", () => {
    const lib = parseGds(gds);
    expect(lib.tops).toEqual(["tt_um_tapeloop_analog"]);
    expect(lib.dbuMeters).toBeCloseTo(1e-9, 12);
    const used = layersUnder(lib, "tt_um_tapeloop_analog");
    // met4 drawing (71/20 in sky130) carries the pins and the two power stripes.
    expect(Object.keys(used)).toContain("71/20");
    expect(Object.keys(used)).not.toContain("72/20");
  });

  it("reads LEF size, pins and power stripes", () => {
    const m = parseLef(lef).get("tt_um_tapeloop_analog");
    expect(m?.size).toEqual({ width: 161, height: 225.76 });
    expect(m?.pins.size).toBe(53);
    expect(m?.pins.get("VGND")?.rects[0]).toEqual({
      layer: "met4",
      rect: { x1: 4, y1: 5, x2: 6, y2: 220.76 },
    });
    expect(m?.pins.get("ua[0]")?.rects[0]).toEqual({
      layer: "met4",
      rect: { x1: 151.81, y1: 0, x2: 152.71, y2: 1 },
    });
  });

  it("reads DEF die area and placed pins", () => {
    const def = parseDef(
      "UNITS DISTANCE MICRONS 1000 ;\nDIEAREA ( 0 0 ) ( 161000 225760 ) ;\nPINS 2 ;\n    - ua[0] + NET ua[0] + DIRECTION INOUT + USE SIGNAL\n      + PORT\n        + LAYER met4 ( -450 -500 ) ( 450 500 )\n        + PLACED ( 152260 500 ) N ;\n    - VGND + USE GROUND ;\nEND PINS\n",
    );
    expect(def.die).toEqual({ x1: 0, y1: 0, x2: 161, y2: 225.76 });
    expect(def.pins.get("ua[0]")).toEqual({
      name: "ua[0]",
      use: "SIGNAL",
      layer: "met4",
      rect: { x1: 151.81, y1: 0, x2: 152.71, y2: 1 },
    });
    expect(def.pins.get("VGND")).toEqual({ name: "VGND", use: "GROUND" });
  });

  it("rotates DEF E (90° CW) and W (90° CCW) pin orientations per LEF/DEF spec", () => {
    const def = parseDef(
      [
        "UNITS DISTANCE MICRONS 1000 ;",
        "PINS 2 ;",
        "  - p_west + NET p_west + LAYER met4 ( 0 0 ) ( 1000 500 ) + PLACED ( 10000 20000 ) W ;",
        "  - p_east + NET p_east + LAYER met4 ( 0 0 ) ( 1000 500 ) + PLACED ( 10000 20000 ) E ;",
        "END PINS",
      ].join("\n"),
    );
    // W = R90 (90° CCW): (x, y) -> (-y, x) => [-500, 0, 0, 1000] + (10000, 20000)
    expect(def.pins.get("p_west")?.rect).toEqual({ x1: 9.5, y1: 20, x2: 10, y2: 21 });
    // E = R270 (90° CW): (x, y) -> (y, -x) => [0, -1000, 500, 0] + (10000, 20000)
    expect(def.pins.get("p_east")?.rect).toEqual({ x1: 10, y1: 19, x2: 10.5, y2: 20 });
  });

  it("reads layer names from a KLayout .lyp", () => {
    const lyp =
      "<layer-properties><properties><name>met5.drawing - 72/20</name><source>72/20@1</source></properties><properties><name>via4.drawing - 71/44</name><source>71/44@1</source></properties></layer-properties>";
    expect([...parseLyp(lyp)]).toEqual([
      ["met5.drawing", "72/20"],
      ["via4.drawing", "71/44"],
    ]);
  });
});
