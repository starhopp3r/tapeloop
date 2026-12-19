import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { dockerContainerPath, dockerMountSpec } from "../src/eda/mounts.ts";
import {
  addToConfig,
  addToMag,
  addToMakefile,
  applyPlan,
  compareRelease,
  createLedger,
  createRunDir,
  detectProject,
  Fingerprinter,
  loadTemplates,
  modulePorts,
  overlayStateStore,
  parseDefLayer,
  parseNewArgs,
  parseVcd,
  projectStatus,
  readLedger,
  removeInsertions,
  reserveCredits,
  resolveDroppedFile,
  resolveLocation,
  shuttleBadge,
  startStage,
  stripVerilog,
  validateInfoYaml,
  waveTable,
} from "../src/index.ts";
import { createdFixture, tempDir } from "./helpers.ts";

const tmp = tempDir("tapeloop-audit-");
afterAll(() => tmp.cleanup());

const templates = loadTemplates();

describe("audit regressions", () => {
  it("marks interrupted dead running records as stale once inputs change", () => {
    const dir = createdFixture("sky", tmp.path);
    const id = detectProject(dir, templates);
    // Start a local run with a guaranteed-dead PID.
    startStage(id, "rtl-test", { command: "make", log: ".tapeloop/runs/x", pid: 999_999 });
    // Before changing inputs, dead running record is failed.
    const before = projectStatus(id).stages.find((s) => s.id === "rtl-test");
    expect(before?.status).toBe("failed");
    // Modify an input file: the dead running record must become stale, not stay failed.
    writeFileSync(join(dir, "src", "project.v"), `${"// edited\n"}module tt_um_test; endmodule\n`);
    const after = projectStatus(id).stages.find((s) => s.id === "rtl-test");
    expect(after?.status).toBe("stale");
  });

  it("ignores malformed state.json records missing evidence or startedAt without crashing", () => {
    const dir = createdFixture("sky", tmp.path);
    mkdirSync(join(dir, ".tapeloop"), { recursive: true });
    writeFileSync(
      join(dir, ".tapeloop", "state.json"),
      JSON.stringify({
        schemaVersion: 2,
        stages: {
          "rtl-test": {
            local: {
              id: "bad-1",
              stage: "rtl-test",
              source: "local",
              result: "running",
              inputs: { files: {}, fields: {}, after: {} },
            },
          },
        },
      }),
    );
    const id = detectProject(dir, templates);
    expect(() => projectStatus(id)).not.toThrow();
    expect(projectStatus(id).stages.find((s) => s.id === "rtl-test")?.status).toBe("not-started");
  });

  it("preserves void runs in overlayStateStore", () => {
    const dir = createdFixture("sky", tmp.path);
    const store = overlayStateStore(undefined, new Map());
    store.update(dir, (s) => {
      s.stages["rtl-test"] = {
        void: {
          source: "local",
          reason: "cancelled",
          summary: "cancelled",
          at: "2026-12-19T00:00:00.000Z",
        },
      };
    });
    const read = store.read(dir);
    expect(read.state.stages["rtl-test"]?.void?.reason).toBe("cancelled");
  });

  it("removes art insertions cleanly when IGNORE_DISCONNECTED_MODULES: [] precedes MACROS", () => {
    const before = `{
  "IGNORE_DISCONNECTED_MODULES": [],
  "MACROS": {
    "other": {}
  }
}
`;
    const added = addToConfig(before, "src/config.json", {
      cell: "tt_um_foo_art",
      instance: "art_i",
      gds: "dir::../macros/tt_um_foo_art.gds",
      lef: "dir::../macros/tt_um_foo_art.lef",
      x: 10,
      y: 20,
    });
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    const removed = removeInsertions(added.after, added.insertions);
    expect(removed.ok).toBe(true);
    if (removed.ok) expect(removed.after).toBe(before);
  });

  it("handles CRLF line endings in addToMakefile and addToMag", () => {
    const mk = "GATES=yes\r\nVERILOG_SOURCES += $(PWD)/gate_level_netlist.v\r\n";
    const mkRes = addToMakefile(mk, "test/Makefile", "tt_um_x_art");
    expect(mkRes.ok).toBe(true);
    const mag = "magic\r\ntech sky130A\r\n<< labels >>\r\n<< end >>\r\n";
    const magRes = addToMag(mag, "mag/top.mag", "use tt_um_x_art  art_i\n", "tt_um_x_art");
    expect(magRes.ok).toBe(true);
  });

  it("transforms DEF pin orientations E, W, FE, FW per LEF/DEF spec", () => {
    const def = `
UNITS DISTANCE MICRONS 1000 ;
DIEAREA ( 0 0 ) ( 200000 200000 ) ;
PINS 4 ;
- p_e + NET p_e + LAYER met4 ( -70 0 ) ( 70 1000 ) + FIXED ( 100000 50000 ) E ;
- p_w + NET p_w + LAYER met4 ( -70 0 ) ( 70 1000 ) + FIXED ( 160000 50000 ) W ;
- p_fe + NET p_fe + LAYER met4 ( -70 0 ) ( 70 1000 ) + FIXED ( 100000 100000 ) FE ;
- p_fw + NET p_fw + LAYER met4 ( -70 0 ) ( 70 1000 ) + FIXED ( 100000 150000 ) FW ;
END PINS
`;
    const parsed = parseDefLayer(def, "met4");
    const byName = new Map(parsed.pins.map((p) => [p.name, p]));
    // W: (-y, x) -> x in [-1000, 0] + 160000 = [159000, 160000]
    expect(byName.get("p_w")).toMatchObject({ x0: 159000, x1: 160000, y0: 49930, y1: 50070 });
    // E: (y, -x) -> x in [0, 1000] + 100000 = [100000, 101000]
    expect(byName.get("p_e")).toMatchObject({ x0: 100000, x1: 101000, y0: 49930, y1: 50070 });
    // FE: (y, x) -> x in [0, 1000] + 100000
    expect(byName.get("p_fe")).toMatchObject({ x0: 100000, x1: 101000, y0: 99930, y1: 100070 });
    // FW: (-y, -x) -> x in [-1000, 0] + 100000
    expect(byName.get("p_fw")).toMatchObject({ x0: 99000, x1: 100000, y0: 149930, y1: 150070 });
  });

  it("reclaims dead-PID credit reservations in reserveCredits", () => {
    const runs = join(tmp.path, "ledger-runs");
    mkdirSync(runs, { recursive: true });
    const l = createLedger(runs, "r1", 10);
    // Simulate a crashed process holding 8 reserved credits.
    l.reserved = 8;
    l.reservations = [{ pid: 999_999, token: "dead-1", credits: 8, at: Date.now() }];
    writeFileSync(join(runs, "r1.json"), JSON.stringify(l, null, 2));
    const res = reserveCredits(runs, "r1", 5);
    expect(res.ok).toBe(true);
    if (res.ok) res.settle(5);
    expect(readLedger(runs, "r1")?.used).toBe(5);
    expect(readLedger(runs, "r1")?.reserved).toBe(0);
  });

  it("compares 4-component release versions accurately", () => {
    expect(compareRelease("0.30.7.1", "0.30.7")).toBe(1);
    expect(compareRelease("0.30.7", "0.30.7.1")).toBe(-1);
    expect(compareRelease("0.30.7.1", "0.30.7.1")).toBe(0);
  });

  it("handles Object.prototype property names as positional args in parseNewArgs", () => {
    const { args, errors } = parseNewArgs(["constructor", "--template", "sky"]);
    expect(errors).toEqual([]);
    expect(args.dir).toBe("constructor");
    expect(args.template).toBe("sky");
  });

  it("clamps waveTable limit to at least 1", () => {
    const vcd = parseVcd(
      "$timescale 1ns $end\n$var wire 1 ! clk $end\n$enddefinitions $end\n#0\n0!\n#10\n1!\n",
    );
    const tbl = waveTable(vcd, { signals: ["clk"], limit: -1 });
    expect(tbl.rows.length).toBe(1);
    expect(tbl.dropped).toBe(1);
  });

  it("never emits 'undefined' in shuttleBadge when dates are omitted", () => {
    expect(shuttleBadge({ state: "open", checked: "2026-12-19" })).toBe("open");
    expect(shuttleBadge({ state: "future", checked: "2026-12-19" })).toBe("not open yet");
  });

  it("does not emit contradictory Missing + Invalid keys for null YAML pin values", () => {
    const sky = templates.find((t) => t.id === "sky");
    expect(sky).toBeDefined();
    if (!sky) return;
    const yaml = `
yaml_version: 6
project:
  title: "Test"
  author: "A"
  discord: ""
  description: "D"
  language: "Verilog"
  clock_hz: 0
  tiles: "1x1"
  top_module: "tt_um_test"
  source_files:
    - "project.v"
pinout:
  ui[0]:
  ui[1]: "in1"
  ui[2]: ""
  ui[3]: ""
  ui[4]: ""
  ui[5]: ""
  ui[6]: ""
  ui[7]: ""
  uo[0]: ""
  uo[1]: ""
  uo[2]: ""
  uo[3]: ""
  uo[4]: ""
  uo[5]: ""
  uo[6]: ""
  uo[7]: ""
  uio[0]: ""
  uio[1]: ""
  uio[2]: ""
  uio[3]: ""
  uio[4]: ""
  uio[5]: ""
  uio[6]: ""
  uio[7]: ""
`;
    const problems = validateInfoYaml(yaml, sky).problems;
    expect(problems.some((p) => p.message.includes("Invalid keys"))).toBe(false);
  });

  it("preserves Verilog token boundaries across block comments and ignores endmodule substrings", () => {
    expect(stripVerilog("input/*c*/clk")).toBe("input clk");
    const ports = modulePorts(
      "module m$ (input/*c*/wire clk, output reg out);\nwire endmodule_flag;\nendmodule",
      "m$",
    );
    expect(ports?.map((p) => p.name)).toEqual(["clk", "out"]);
  });

  it("creates unique run dirs atomically without colliding", () => {
    const root = join(tmp.path, "runs-proj");
    mkdirSync(root, { recursive: true });
    const now = new Date("2026-12-19T12:00:00Z");
    const a = createRunDir(root, "lint", now);
    const b = createRunDir(root, "lint", now);
    expect(a.dir).not.toBe(b.dir);
    rmSync(root, { recursive: true, force: true });
  });

  it("rolls back applyPlan writes when a later edit fails", () => {
    const root = join(tmp.path, "rollback-proj");
    mkdirSync(join(root, "existing-dir"), { recursive: true });
    writeFileSync(join(root, "keep.txt"), "original");
    expect(() =>
      applyPlan(root, {
        files: [{ path: "new.txt", data: Buffer.from("hello"), change: "new", summary: "new" }],
        edits: [
          { path: "keep.txt", before: "original", after: "modified" },
          // Writing onto an existing directory path triggers EISDIR, forcing rollback.
          { path: "existing-dir", before: "", after: "boom" },
        ],
        deletes: [],
        insertions: [],
        manual: [],
        problems: [],
      }),
    ).toThrow();
    expect(readFileSync(join(root, "keep.txt"), "utf8")).toBe("original");
    expect(existsSync(join(root, "new.txt"))).toBe(false);
  });

  it("normalizes CRLF vs LF text fingerprints so Windows working trees match git LF blobs", () => {
    const lfDir = join(tmp.path, "fp-lf");
    const crlfDir = join(tmp.path, "fp-crlf");
    mkdirSync(lfDir, { recursive: true });
    mkdirSync(crlfDir, { recursive: true });
    writeFileSync(join(lfDir, "a.v"), "module a;\nendmodule\n");
    writeFileSync(join(crlfDir, "a.v"), "module a;\r\nendmodule\r\n");
    expect(new Fingerprinter(lfDir).fileHash("a.v")).toBe(
      new Fingerprinter(crlfDir).fileHash("a.v"),
    );
  });

  it("converts Windows drive paths cleanly in dockerContainerPath and dockerMountSpec", () => {
    expect(dockerContainerPath("C:\\Users\\alice\\chip")).toBe("/c/Users/alice/chip");
    expect(dockerMountSpec("C:\\Users\\alice\\chip")).toBe(
      "C:/Users/alice/chip:/c/Users/alice/chip",
    );
    expect(dockerMountSpec("/home/alice/chip")).toBe("/home/alice/chip:/home/alice/chip");
  });

  it("expands ~\\ in resolveLocation and handles file:// URLs in resolveDroppedFile", () => {
    const home = join(tmp.path, "home-win");
    mkdirSync(home, { recursive: true });
    const r = resolveLocation("~\\chip", { cwd: tmp.path, home });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.path).toBe(join(home, "chip"));
    const d = resolveDroppedFile(`file://${join(home, "pic.png")}`, { cwd: tmp.path, home });
    expect(d.ok).toBe(true);
    if (d.ok) expect(d.path).toBe(join(home, "pic.png"));
  });
});
