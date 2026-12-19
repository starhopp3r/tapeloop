// The analog tools: tt_analog_check against a real layout made from the 1x2 pin template
// (fixtures/analog/project), and the Magic, netgen and ngspice wrappers replaying real reports.
import {
  cpSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import {
  ANALOG_CHECKLIST,
  analogCheck,
  analogDrc,
  analogFiles,
  analogLvs,
  analogSim,
  createRunDir,
  linkPdk,
  loadTemplates,
  magicExportTcl,
  parseLef,
  planAnalogSim,
  runWithoutTapeloop,
  type StepOptions,
  type StepResult,
  type StepSpec,
  schematicSource,
  type Template,
  type ToolContext,
  toolDirs,
  toolEnv,
} from "../src/index.ts";
import { tempDir } from "./helpers.ts";

const FIX = fileURLToPath(new URL("./fixtures/analog/", import.meta.url));
const tmp = tempDir("tapeloop-eda-analog-");
afterAll(() => tmp.cleanup());
const analog = loadTemplates().find((t) => t.id === "sky-analog") as Template;
const TOP = "tt_um_tapeloop_analog";

/** A DEF pin template with the signal pins of a LEF macro, as tt-support-tools' templates are laid out. */
function defFromLef(lefText: string): string {
  const m = parseLef(lefText).get(TOP);
  if (!m?.size) throw new Error("no macro");
  const u = (x: number) => Math.round(x * 1000);
  const pins = [...m.pins.values()].filter(
    (p) => p.use !== "POWER" && p.use !== "GROUND" && !["VGND", "VDPWR", "VAPWR"].includes(p.name),
  );
  const body = pins
    .map((p) => {
      const r = p.rects[0]?.rect as { x1: number; y1: number; x2: number; y2: number };
      const cx = (r.x1 + r.x2) / 2;
      const cy = (r.y1 + r.y2) / 2;
      return `    - ${p.name} + NET ${p.name} + DIRECTION INOUT + USE SIGNAL\n      + PORT\n        + LAYER met4 ( ${u(r.x1 - cx)} ${u(r.y1 - cy)} ) ( ${u(r.x2 - cx)} ${u(r.y2 - cy)} )\n        + PLACED ( ${u(cx)} ${u(cy)} ) N ;`;
    })
    .join("\n");
  return `VERSION 5.8 ;\nDESIGN tt_um_template ;\nUNITS DISTANCE MICRONS 1000 ;\nDIEAREA ( 0 0 ) ( ${u(m.size.width)} ${u(m.size.height)} ) ;\nPINS ${pins.length + 2} ;\n${body}\n    - VGND + USE GROUND ;\n    - VDPWR + USE POWER ;\nEND PINS\nEND DESIGN\n`;
}

let n = 0;
function project(): { root: string; pdkRoot: string } {
  const root = join(tmp.path, `a${n++}`);
  cpSync(join(FIX, "project"), root, { recursive: true });
  // The fixture labels no pins; the docs check (and so tt_analog_check) needs at least one.
  const info = join(root, "info.yaml");
  writeFileSync(
    info,
    readFileSync(info, "utf8")
      .replace('  ui[0]: ""', '  ui[0]: "enable"')
      .replace('  ua[0]: ""', '  ua[0]: "vin"'),
  );
  const lef = readFileSync(join(root, "lef", `${TOP}.lef`), "utf8");
  mkdirSync(join(root, "tt", "tech", "sky130A", "def", "analog"), { recursive: true });
  writeFileSync(
    join(root, "tt", "tech", "sky130A", "def", "analog", "tt_analog_1x2.def"),
    defFromLef(lef),
  );
  const pdkRoot = join(root, "..", `pdk${n}`);
  mkdirSync(join(pdkRoot, "sky130A", "libs.tech", "klayout", "tech"), { recursive: true });
  writeFileSync(
    join(pdkRoot, "sky130A", "libs.tech", "klayout", "tech", "sky130A.lyp"),
    "<layer-properties><properties><name>met4.drawing - 71/20</name><source>71/20@1</source></properties><properties><name>via4.drawing - 71/44</name><source>71/44@1</source></properties><properties><name>met5.drawing - 72/20</name><source>72/20@1</source></properties></layer-properties>",
  );
  return { root, pdkRoot };
}

const check = (p: { root: string; pdkRoot: string }) =>
  analogCheck(p.root, {
    pdk: "sky130A",
    pdkRoot: p.pdkRoot,
    tiles: analog.tiles.allowed,
    template: analog,
  });

describe("tt_analog_check: the Verilog stub", () => {
  it("notes, without a warning, when src/project.v holds logic (half of accepted projects do)", () => {
    const p = project();
    const v = join(p.root, "src", "project.v");
    writeFileSync(
      v,
      readFileSync(v, "utf8").replace(
        /\n\s*endmodule/,
        "\n  // assign in a comment is fine\n  assign uo_out = 8'b0;\n  sky130_fd_sc_hd__conb_1 tie (.LO(x));\nendmodule",
      ),
    );
    const s = check(p);
    expect(s.warnings.filter((w) => /blackbox/.test(w.message))).toEqual([]);
    const stub = s.notes;
    expect(stub.map((w) => w.message)).toEqual([
      expect.stringMatching(
        /^src\/project\.v has logic \(assign uo_out = 8'b0;\)\. The analog spec calls this file the stub/,
      ),
      expect.stringMatching(/^src\/project\.v has logic \(sky130_fd_sc_hd__conb_1 tie/),
    ]);
    expect(stub[0]?.at?.path).toBe("src/project.v");
  });
});

describe("tt_analog_check", () => {
  it("passes a layout made from the 1x2 template, and returns the checklist", () => {
    const s = check(project());
    expect(s.errors).toEqual([]);
    expect(s.notes).toEqual([]);
    expect(s.passed).toBe(true);
    expect(s.template).toBe("tt_analog_1x2.def");
    expect(s.checklist).toBe(ANALOG_CHECKLIST);
    expect(
      s.checklist.some((c) => c.includes("Do not leave any floating digital output pins")),
    ).toBe(true);
    expect(s.checked).toEqual(
      expect.arrayContaining([
        "GDS top cell is named after top_module",
        "no metal 5 (or via4) shapes, by the PDK's KLayout layer names",
        "power pins are vertical met4 stripes, >= 1.2 um wide, within 10 um of the bottom and top",
      ]),
    );
  });

  it("finds files by the convention", () => {
    expect(analogFiles(project().root)).toMatchObject({
      top: TOP,
      topMag: `mag/${TOP}.mag`,
      magicDir: "mag",
    });
  });

  it("rejects a narrow, short or missing power stripe", () => {
    const p = project();
    const path = join(p.root, "lef", `${TOP}.lef`);
    const lef = readFileSync(path, "utf8");
    // VDPWR: 2 um wide from y=5 to 220.76; make it 1 um wide and stop at 200.
    writeFileSync(
      path,
      lef.replace("RECT 1.000 5.000 3.000 220.760 ;", "RECT 1.000 5.000 2.000 200.000 ;"),
    );
    const s = check(p);
    expect(s.passed).toBe(false);
    expect(s.errors.map((e) => e.message)).toContain(
      "VDPWR stripe (1, 5) (2, 200): 1 um wide (minimum 1.2 um), ends at y=200, below the top 10 um (height 225.76).",
    );
    expect(s.errors[0]?.at?.path).toBe(`lef/${TOP}.lef`);
  });

  it("rejects a moved pin, a VAPWR pin without uses_vapwr, and a renamed top cell", () => {
    const p = project();
    const path = join(p.root, "lef", `${TOP}.lef`);
    let lef = readFileSync(path, "utf8");
    lef = lef.replace("RECT 151.810 0.000 152.710 1.000 ;", "RECT 150.000 0.000 150.900 1.000 ;");
    lef = lef.replace(
      "  PIN VGND",
      "  PIN VAPWR\n    DIRECTION INOUT ;\n    USE POWER ;\n    PORT\n      LAYER met4 ;\n        RECT 7.000 5.000 9.000 220.760 ;\n    END\n  END VAPWR\n  PIN VGND",
    );
    writeFileSync(path, lef);
    writeFileSync(
      join(p.root, "info.yaml"),
      readFileSync(join(p.root, "info.yaml"), "utf8").replace(
        `top_module:  "${TOP}"`,
        'top_module:  "tt_um_other_name"',
      ),
    );
    const msgs = check(p).errors.map((e) => e.message);
    expect(msgs).toContain("gds/tt_um_other_name.gds is missing.");
    expect(msgs).toContain("lef/tt_um_other_name.lef is missing.");
    writeFileSync(
      join(p.root, "info.yaml"),
      readFileSync(join(p.root, "info.yaml"), "utf8").replace('"tt_um_other_name"', `"${TOP}"`),
    );
    const again = check(p).errors.map((e) => e.message);
    expect(again).toContain(
      "ua[0] differs from the template: expected met4 (151.81, 0) (152.71, 1), found met4 (150, 0) (150.9, 1).",
    );
    expect(
      again.some((m) => m.startsWith(`lef/${TOP}.lef has a VAPWR pin but uses_vapwr is false.`)),
    ).toBe(true);
  });

  it("rejects metal 5, named from the PDK's layer file", () => {
    const p = project();
    // Append a met5 (72/20) boundary to the top cell: BOUNDARY, LAYER 72, DATATYPE 20, XY, ENDEL.
    const gdsPath = join(p.root, "gds", `${TOP}.gds`);
    const gds = readFileSync(gdsPath);
    const rec = (type: number, dt: number, payload: Buffer) => {
      const h = Buffer.alloc(4);
      h.writeUInt16BE(4 + payload.length);
      h[2] = type;
      h[3] = dt;
      return Buffer.concat([h, payload]);
    };
    const i16 = (v: number) => {
      const b = Buffer.alloc(2);
      b.writeInt16BE(v);
      return b;
    };
    const xy = Buffer.alloc(40);
    for (const [k, v] of [0, 0, 1000, 0, 1000, 1000, 0, 1000, 0, 0].entries())
      xy.writeInt32BE(v, k * 4);
    const shape = Buffer.concat([
      rec(0x08, 0, Buffer.alloc(0)),
      rec(0x0d, 2, i16(72)),
      rec(0x0e, 2, i16(20)),
      rec(0x10, 3, xy),
      rec(0x11, 0, Buffer.alloc(0)),
    ]);
    // Insert before the top cell's ENDSTR (0x0700), the last one before ENDLIB.
    let at = -1;
    for (let o = 0; o + 4 <= gds.length; o += gds.readUInt16BE(o)) {
      if (gds[o + 2] === 0x07) at = o;
      if (gds[o + 2] === 0x04) break;
    }
    writeFileSync(gdsPath, Buffer.concat([gds.subarray(0, at), shape, gds.subarray(at)]));
    const msgs = check(p).errors.map((e) => e.message);
    expect(msgs).toContain(
      `gds/${TOP}.gds has 1 shape on met5.drawing (72/20): "You are not allowed to use the metal 5 layer in your design".`,
    );
  });

  it("says when the metal 5 rule could not be checked", () => {
    const p = project();
    const s = analogCheck(p.root, {
      pdk: "sky130A",
      pdkRoot: join(tmp.path, "no-pdk"),
      tiles: analog.tiles.allowed,
      template: analog,
    });
    expect(s.warnings.map((w) => w.message).join("\n")).toMatch(/metal 5 rule was not checked/);
  });
});

type Handler = (spec: StepSpec) => number;
function fakeExec(handle: Handler) {
  const calls: StepSpec[] = [];
  const exec = async (spec: StepSpec, _o: StepOptions = {}): Promise<StepResult> => {
    calls.push(spec);
    const code = handle(spec);
    writeFileSync(spec.log, `$ ${spec.command}\nTapeLoop: exit ${code}\n`);
    return { code, cancelled: false, log: spec.log, lines: 0, firstLine: 2, tail: [] };
  };
  return { exec, calls };
}

function ctxFor(root: string, exec: ToolContext["exec"]): ToolContext {
  const env = toolEnv(analog.pin, { dirs: toolDirs(join(tmp.path, "home")), base: {} });
  const rc = join(env.pdkRoot, "sky130A", "libs.tech", "magic");
  mkdirSync(rc, { recursive: true });
  writeFileSync(join(rc, "sky130A.magicrc"), "# test\n");
  mkdirSync(join(env.pdkRoot, "sky130A", "libs.tech", "netgen"), { recursive: true });
  return { root, template: analog, env, run: createRunDir(root, "t"), ...(exec ? { exec } : {}) };
}

describe("tt_analog_drc", () => {
  const GDS = `gds/${TOP}.gds`;
  const MAG = `mag/${TOP}.mag`;

  it("runs Magic in the run directory on the top .mag and reads the report", async () => {
    const { root } = project();
    rmSync(join(root, "gds"), { recursive: true });
    const { exec, calls } = fakeExec((spec) => {
      writeFileSync(
        spec.env.TL_REPORT as string,
        readFileSync(join(FIX, "reports", "drc-bad.rpt"), "utf8"),
      );
      return 0;
    });
    const ctx = ctxFor(root, exec);
    const r = await analogDrc(ctx);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.command).toBe("magic");
    expect(calls[0]?.args.slice(0, 3)).toEqual(["-dnull", "-noconsole", "-rcfile"]);
    expect(calls[0]?.cwd).toBe(ctx.run.dir);
    expect(calls[0]?.env).toMatchObject({ TL_CELL: TOP, TL_MAGDIR: join(root, "mag") });
    expect(r.passed).toBe(false);
    expect(r.summary).toMatchObject({
      file: MAG,
      count: 2,
      rules: [
        { message: "Metal1 minimum area < 0.083um^2 (met1.6)", count: 1 },
        { message: "Metal1 width < 0.14um (met1.1)", count: 1 },
      ],
    });
    expect(r.headline).toBe("DRC: 2 errors in 2 rules");
  });

  // CI's Magic DRC reads the GDS and fails on a shape Magic could not read (tt-support-tools
  // precheck/precheck.py:93-97 at 53ac72e); so does the stage, where it reads the GDS (ADR 0004 and
  // ADR 0013, Amendments, 2026-12-05). The line is Magic's own, from the read control.
  const READ_ERROR =
    'Error while reading cell "tt_um_tapeloop_analog" (byte position 144): Unknown layer/datatype in boundary, layer=71 type=10';
  const CLEAN = `${TOP}\n----------------------------------------\n[INFO] COUNT: 0\n`;
  /** Magic leaving, for each run, the report and the output the handler gives. */
  const magicBy = (handle: (spec: StepSpec) => { out?: string[]; report?: string }) => {
    const calls: StepSpec[] = [];
    const exec = async (spec: StepSpec): Promise<StepResult> => {
      calls.push(spec);
      const { out = [], report = CLEAN } = handle(spec);
      writeFileSync(spec.env.TL_REPORT as string, report);
      writeFileSync(spec.log, `$ ${spec.command}\n${out.join("\n")}\nTapeLoop: exit 0\n`);
      return {
        code: 0,
        cancelled: false,
        log: spec.log,
        lines: out.length,
        firstLine: 2,
        tail: [],
      };
    };
    return { exec, calls };
  };
  /** Magic leaving a clean report and printing these lines on every run. */
  const magicSays = (out: string[]) => magicBy(() => ({ out }));
  const onGds = (spec: StepSpec) => spec.env.TL_GDS !== undefined;

  it("on the GDS, reads it as CI's Magic DRC does and fails on a shape Magic could not read", async () => {
    const { root } = project();
    rmSync(join(root, "mag"), { recursive: true });
    const { exec, calls } = magicSays([`Reading "${TOP}".`, READ_ERROR, "No errors found."]);
    const ctx = ctxFor(root, exec);
    const r = await analogDrc(ctx);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.env).toMatchObject({ TL_GDS: join(root, "gds", `${TOP}.gds`) });
    const script = readFileSync(join(ctx.run.dir, "drc.tcl"), "utf8");
    expect(script).toContain("gds maskhints yes\n  gds read $::env(TL_GDS)");
    expect(script).not.toContain("gds readonly");
    expect(r.passed).toBe(false);
    expect(r.summary.count).toBe(0);
    expect(r.summary.file).toBe(GDS);
    expect(r.summary.exported).toBeUndefined();
    expect(r.summary.notes).toBeUndefined();
    expect(r.summary.problems).toEqual([
      {
        message: `Magic could not read the GDS: Error while reading cell "${TOP}": Unknown layer/datatype in boundary, layer=71 type=10`,
        at: { path: expect.stringMatching(/01-magic-drc\.log$/), line: 3 },
      },
    ]);
    expect(r.headline).toBe(
      `DRC failed: Magic could not read ${GDS}: Unknown layer/datatype in boundary, layer=71 type=10`,
    );
    // Without the error the same run passes.
    const clean = await analogDrc(ctxFor(root, magicSays([`Reading "${TOP}".`]).exec));
    expect(clean.passed).toBe(true);
    expect(clean.headline).toBe(`DRC clean (Magic, ${GDS})`);
  });

  // A cell imported with `gds readonly true` is written into the export byte for byte, so the .mag
  // can be clean while CI's view is not (ADR 0004, Amendments, 2026-12-05, "the exported GDS").
  it("with a .mag and an export, checks the export too, as CI reads it, and fails on what only it has", async () => {
    const { root } = project();
    const { exec, calls } = magicBy((spec) => (onGds(spec) ? { out: [READ_ERROR] } : {}));
    const ctx = ctxFor(root, exec);
    const r = await analogDrc(ctx);
    expect(calls.map((c) => [c.env.TL_MAGDIR, c.env.TL_GDS])).toEqual([
      [join(root, "mag"), undefined],
      [undefined, join(root, "gds", `${TOP}.gds`)],
    ]);
    expect(calls[1]?.env.TL_REPORT).toBe(join(ctx.run.dir, "drc-gds.magic.rpt"));
    expect(r.steps.map((s) => s.log)).toEqual([
      expect.stringMatching(/01-magic-drc\.log$/),
      expect.stringMatching(/02-magic-drc-gds\.log$/),
    ]);
    expect(r.passed).toBe(false);
    // The .mag's result stays as it was; the export's is reported apart.
    expect(r.summary).toMatchObject({ file: MAG, count: 0, rules: [], problems: [] });
    expect(r.summary.report).toMatch(/drc\.magic\.rpt$/);
    expect(r.summary.exported).toEqual({
      file: GDS,
      passed: false,
      count: 0,
      rules: [],
      report: expect.stringMatching(/drc-gds\.magic\.rpt$/),
      problems: [
        {
          message: `Magic could not read the GDS: Error while reading cell "${TOP}": Unknown layer/datatype in boundary, layer=71 type=10`,
          at: { path: expect.stringMatching(/02-magic-drc-gds\.log$/), line: 2 },
        },
      ],
    });
    expect(r.headline).toBe(
      `DRC failed: ${MAG} is clean; ${GDS}, the export CI checks, has a shape Magic could not read: Unknown layer/datatype in boundary, layer=71 type=10`,
    );
  });

  it("passes only when both the .mag and the export are clean, and says which failed", async () => {
    const { root } = project();
    const both = await analogDrc(ctxFor(root, magicSays([]).exec));
    expect(both.passed).toBe(true);
    expect(both.summary.exported).toMatchObject({ file: GDS, passed: true, count: 0 });
    expect(both.headline).toBe(`DRC clean (Magic, ${MAG} and ${GDS}, the export CI checks)`);

    const bad = readFileSync(join(FIX, "reports", "drc-bad.rpt"), "utf8");
    const magBad = await analogDrc(
      ctxFor(root, magicBy((spec) => (onGds(spec) ? {} : { report: bad })).exec),
    );
    expect(magBad.passed).toBe(false);
    expect(magBad.summary).toMatchObject({ count: 2, exported: { passed: true, count: 0 } });
    expect(magBad.headline).toBe(
      `DRC failed: ${MAG} has 2 errors in 2 rules; ${GDS}, the export CI checks, is clean`,
    );

    const gdsBad = await analogDrc(
      ctxFor(root, magicBy((spec) => (onGds(spec) ? { report: bad, out: [READ_ERROR] } : {})).exec),
    );
    expect(gdsBad.passed).toBe(false);
    expect(gdsBad.summary.count).toBe(0);
    expect(gdsBad.summary.exported?.count).toBe(2);
    expect(gdsBad.summary.exported?.rules.map((x) => x.message)).toEqual([
      "Metal1 minimum area < 0.083um^2 (met1.6)",
      "Metal1 width < 0.14um (met1.1)",
    ]);
    expect(gdsBad.headline).toBe(
      `DRC failed: ${MAG} is clean; ${GDS}, the export CI checks, has 2 errors in 2 rules, and has a shape Magic could not read: Unknown layer/datatype in boundary, layer=71 type=10`,
    );
  });

  it("on the .mag, reads no GDS, so a read error line in the .mag's run is not one", async () => {
    const { root } = project();
    const r = await analogDrc(
      ctxFor(root, magicBy((spec) => (onGds(spec) ? {} : { out: [READ_ERROR] })).exec),
    );
    expect(r.passed).toBe(true);
    expect(r.summary.problems).toEqual([]);
  });

  it("says CI's view has not been checked when nothing is exported yet, and still passes a clean .mag", async () => {
    const { root } = project();
    rmSync(join(root, "gds"), { recursive: true });
    const { exec, calls } = magicSays([]);
    const r = await analogDrc(ctxFor(root, exec));
    expect(calls).toHaveLength(1);
    expect(r.passed).toBe(true);
    expect(r.headline).toBe(`DRC clean (Magic, ${MAG})`);
    expect(r.summary.exported).toBeUndefined();
    expect(r.summary.notes).toEqual([
      `CI's view, ${GDS}, has not been checked yet because it has not been exported: export it from Magic in mag/ with \`gds write ../${GDS}\` (the export step in the analog-flow skill's STEPS.md) and run tt_analog_drc again.`,
    ]);
  });

  it("says when the export is older than a .mag, without failing for it", async () => {
    const { root } = project();
    const at = (file: string, seconds: number) => utimesSync(join(root, file), seconds, seconds);
    at(GDS, 1_000_000);
    at(MAG, 1_000_001); // within a fresh clone's moments: not an edit after the export
    const close = await analogDrc(ctxFor(root, magicSays([]).exec));
    expect(close.summary.notes).toBeUndefined();
    writeFileSync(join(root, "mag", "part.mag"), "magic\n");
    at("mag/part.mag", 1_000_100);
    const r = await analogDrc(ctxFor(root, magicSays([]).exec));
    expect(r.passed).toBe(true);
    expect(r.summary.notes).toEqual([
      `${GDS} is older than mag/part.mag, so CI checks an export made before the last layout change: export again (the export step in the analog-flow skill's STEPS.md) before pushing.`,
    ]);
  });

  it("fails when Magic writes no report, whatever its exit code", async () => {
    // Magic exits 0 even when it cannot load its technology file (seen with PDK_ROOT unset).
    const { root } = project();
    rmSync(join(root, "gds"), { recursive: true });
    const { exec } = fakeExec(() => 0);
    const r = await analogDrc(ctxFor(root, exec));
    expect(r.passed).toBe(false);
    expect(r.headline).toMatch(/^DRC failed/);
    expect(r.summary.runner).toBeUndefined();
    // With an export, each file says it was not checked.
    const both = await analogDrc(ctxFor(project().root, fakeExec(() => 0).exec));
    expect(both.passed).toBe(false);
    expect(both.headline).toMatch(
      new RegExp(
        `^DRC failed: ${MAG} was not checked: magic exited with 0; ${GDS}, the export CI checks, was not checked: magic exited with 0$`,
      ),
    );
  });
});

describe("the analog export Magic runs for /chip-art", () => {
  // A read-only top cell is never Magic's edit cell, and `lef write` writes the LEF's header only
  // for the edit cell (ADR 0004, Amendments, 2026-12-06). The real run is in the integration test.
  it("makes the top cell the edit cell before exporting, and saves nothing", () => {
    const lines = magicExportTcl("tt_um_x").split("\n");
    const first = lines.indexOf("load tt_um_x");
    expect(first).toBeGreaterThan(-1);
    expect(lines.slice(first, first + 5)).toEqual([
      "load tt_um_x",
      "cellname writeable tt_um_x true",
      "load tt_um_x",
      "gds write ../gds/tt_um_x.gds",
      "lef write ../lef/tt_um_x.lef -pinonly",
    ]);
    expect(lines.at(-2)).toBe("quit -noprompt");
    expect(lines.join("\n")).not.toMatch(/\b(save|writeall)\b/);
  });

  it("refuses invalid top cell names to prevent Tcl injection or path traversal", () => {
    expect(() => magicExportTcl("tt_um_x; exec id")).toThrow(/Invalid top cell name/);
    expect(() => magicExportTcl("../escape")).toThrow(/Invalid top cell name/);
    expect(() => magicExportTcl("tt_um_[exec whoami]")).toThrow(/Invalid top cell name/);
  });
});

describe("tt_analog_lvs", () => {
  it("extracts with Magic, takes the given SPICE schematic and compares with netgen", async () => {
    const { root } = project();
    writeFileSync(join(root, "schematic.spice"), ".subckt tt_um_tapeloop_analog VGND\n.ends\n");
    const { exec, calls } = fakeExec((spec) => {
      if (spec.command === "magic")
        writeFileSync(
          join(spec.cwd, `${TOP}.layout.spice`),
          readFileSync(join(FIX, "reports", `${TOP}.layout.spice`)),
        );
      if (spec.command === "netgen")
        writeFileSync(
          spec.args.at(-1) as string,
          readFileSync(join(FIX, "reports", "lvs-mismatch.rpt")),
        );
      return 0;
    });
    const ctx = ctxFor(root, exec);
    const r = await analogLvs(ctx, { schematic: "schematic.spice" });
    expect(calls.map((c) => c.command)).toEqual(["magic", "netgen"]);
    expect(calls[1]?.args.slice(0, 2)).toEqual(["-batch", "lvs"]);
    expect(calls[1]?.args[2]).toBe(`${join(ctx.run.dir, `${TOP}.layout.spice`)} ${TOP}`);
    expect(calls[1]?.args[4]).toMatch(/sky130A\/libs\.tech\/netgen\/sky130A_setup\.tcl$/);
    expect(r.passed).toBe(false);
    expect(r.summary.result).toBe("Top level cell failed pin matching.");
    expect(r.summary.problems.map((p) => p.message)).toContain("Netlists do not match.");
  });

  it("fails when netgen matches the connections but finds property errors", async () => {
    const { root } = project();
    writeFileSync(join(root, "schematic.spice"), ".subckt tt_um_tapeloop_analog VGND\n.ends\n");
    const { exec } = fakeExec((spec) => {
      if (spec.command === "magic") writeFileSync(join(spec.cwd, `${TOP}.layout.spice`), "* x\n");
      if (spec.command === "netgen")
        writeFileSync(
          spec.args.at(-1) as string,
          readFileSync(join(FIX, "reports", "lvs-property-error.rpt")),
        );
      return 0;
    });
    const r = await analogLvs(ctxFor(root, exec), { schematic: "schematic.spice" });
    expect(r.passed).toBe(false);
    expect(r.summary.passed).toBe(false);
    expect(r.summary.propertyErrors).toBe(true);
    expect(r.summary.result).toBe("Circuits match uniquely.");
    expect(r.headline).toMatch(/^LVS failed: the connections match but device properties differ/);
    expect(r.summary.problems.map((p) => p.message)).toContain("Property errors were found.");
  });

  it("netlists an xschem schematic in LVS mode through --tcl, and says that path is unverified", async () => {
    const { root } = project();
    mkdirSync(join(root, "xschem"), { recursive: true });
    writeFileSync(join(root, "xschem", `${TOP}.sch`), "v {xschem version=3.4.7}\n");
    const { exec, calls } = fakeExec((spec) => {
      if (spec.command === "magic") writeFileSync(join(spec.cwd, `${TOP}.layout.spice`), "* x\n");
      if (spec.command === "xschem") {
        const dir = spec.args[spec.args.indexOf("-o") + 1] as string;
        const name = spec.args[spec.args.indexOf("-N") + 1] as string;
        writeFileSync(join(dir, name), `.subckt ${TOP} VGND\n.ends\n`);
      }
      if (spec.command === "netgen")
        writeFileSync(
          spec.args.at(-1) as string,
          readFileSync(join(FIX, "reports", "lvs-property-same.rpt")),
        );
      return 0;
    });
    const r = await analogLvs(ctxFor(root, exec));
    const xs = calls.find((c) => c.command === "xschem");
    expect(xs?.args).not.toContain("--lvs_netlist");
    expect(xs?.args[(xs?.args.indexOf("--tcl") ?? -2) + 1]).toBe("set lvs_netlist 1");
    expect(r.summary.notes?.[0]).toMatch(/has not yet run this with a real xschem/);
  });

  it("asks for a schematic when there is none", async () => {
    const { root } = project();
    const { exec } = fakeExec((spec) => {
      writeFileSync(join(spec.cwd, `${TOP}.layout.spice`), "* x\n");
      return 0;
    });
    const r = await analogLvs(ctxFor(root, exec));
    expect(r.headline).toBe(
      `LVS did not run: no schematic: no ${TOP}.sch (convention: xschem/${TOP}.sch) and no netlist/${TOP}.spice. Pass a SPICE netlist as schematic.`,
    );
  });

  it("takes netlist/<top>.spice when there is no schematic, and says it was written by hand", async () => {
    const { root } = project();
    mkdirSync(join(root, "netlist"), { recursive: true });
    writeFileSync(
      join(root, "netlist", `${TOP}.spice`),
      `* Written by hand: the circuit until its xschem schematic is drawn.\n.subckt ${TOP} VGND VDPWR\n.ends\n`,
    );
    const { exec, calls } = fakeExec((spec) => {
      if (spec.command === "magic") writeFileSync(join(spec.cwd, `${TOP}.layout.spice`), "* x\n");
      if (spec.command === "netgen")
        writeFileSync(
          spec.args.at(-1) as string,
          readFileSync(join(FIX, "reports", "lvs-mismatch.rpt")),
        );
      return 0;
    });
    const r = await analogLvs(ctxFor(root, exec));
    expect(calls.find((c) => c.command === "netgen")?.args[3]).toBe(
      `${join(root, "netlist", `${TOP}.spice`)} ${TOP}`,
    );
    expect(r.summary.schematicSource).toBe(
      `netlist/${TOP}.spice, written by hand (replace it with xschem's export once the schematic is drawn)`,
    );
    expect(r.headline).toMatch(
      /\(schematic: netlist\/tt_um_tapeloop_analog\.spice, written by hand/,
    );
    writeFileSync(
      join(root, "netlist", `${TOP}.spice`),
      `* exported\n.subckt ${TOP} VGND VDPWR\n.ends\n`,
    );
    expect(schematicSource(root, `netlist/${TOP}.spice`)).toBe(
      `netlist/${TOP}.spice, a SPICE netlist`,
    );
    expect(schematicSource(root, `xschem/${TOP}.sch`)).toBe(
      `xschem's netlist of xschem/${TOP}.sch`,
    );
  });
});

describe("tt_analog_sim", () => {
  /** docs/spec.md with only a Verification section holding these rows. */
  function spec(root: string, rows: string[]): void {
    mkdirSync(join(root, "docs"), { recursive: true });
    writeFileSync(
      join(root, "docs", "spec.md"),
      [
        "# RC filter",
        "",
        "## Verification",
        "",
        "| Testbench | Stage | Measurement | Min | Max | Unit |",
        "|---|---|---|---|---|---|",
        ...rows,
        "",
      ].join("\n"),
    );
  }
  function rcProject(): string {
    const { root } = project();
    mkdirSync(join(root, "sim"), { recursive: true });
    cpSync(join(FIX, "reports", "rc.spice"), join(root, "sim", "rc.spice"));
    return root;
  }
  const rcLog = () =>
    fakeExec((sp) => {
      writeFileSync(sp.args[2] as string, readFileSync(join(FIX, "reports", "ngspice-rc.log")));
      return 0;
    });

  it("runs the declared testbenches in batch mode and passes when every measurement is inside its limits", async () => {
    const root = rcProject();
    spec(root, [
      "| sim/rc.spice | simulation | tdelay | 0.5n | 1n | s |",
      "| `sim/rc.spice` | simulation | VMAX | 1.7 | — | V |",
    ]);
    const { exec, calls } = rcLog();
    const plan = planAnalogSim(root, { stage: "simulation" });
    expect(plan).toMatchObject({ testbenches: ["sim/rc.spice"], record: true });
    const r = await analogSim(ctxFor(root, exec), { stage: "simulation" }, plan);
    expect(calls[0]?.args.slice(0, 2)).toEqual(["-b", "-o"]);
    expect(calls[0]?.cwd).toBe(join(root, "sim"));
    expect(r.passed).toBe(true);
    expect(r.unjudged).toBeUndefined();
    expect(r.summary.verdict).toBe("passed");
    expect(r.summary.recorded).toBe(true);
    expect(r.summary.measurements).toEqual({ tdelay: "7.354593e-10", vmax: "1.800000e+00" });
    expect(r.summary.judgements).toEqual([
      expect.objectContaining({
        measurement: "tdelay",
        verdict: "inside",
        declared: "docs/spec.md:7",
      }),
      expect.objectContaining({ measurement: "VMAX", verdict: "inside", min: "1.7" }),
    ]);
    expect(r.headline).toBe(
      "simulation passed: 2 measurements inside docs/spec.md's limits (sim/rc.spice)",
    );
  });

  it("fails when a measurement is outside its limits or was not produced", async () => {
    const root = rcProject();
    spec(root, [
      "| sim/rc.spice | simulation | tdelay | 1n | 2n | s |",
      "| sim/rc.spice | simulation | vmin | 0 | — | V |",
    ]);
    const { exec } = rcLog();
    const r = await analogSim(ctxFor(root, exec), { stage: "simulation" });
    expect(r.passed).toBe(false);
    expect(r.summary.verdict).toBe("failed");
    expect(r.headline).toBe(
      "simulation failed: tdelay = 7.354593e-10 outside 1n to 2n s; vmin was not measured",
    );
  });

  it("records 'ran, not judged' when the declared testbench has no limits, and lists unjudged measurements", async () => {
    const root = rcProject();
    spec(root, ["| sim/rc.spice | simulation | tdelay | — | — | s |"]);
    const { exec } = rcLog();
    const r = await analogSim(ctxFor(root, exec), { stage: "simulation" });
    expect(r.passed).toBe(false);
    expect(r.unjudged).toBe(true);
    expect(r.summary.verdict).toBe("not judged");
    expect(r.summary.unjudged).toEqual(["vmax"]);
    expect(r.headline).toBe("simulation ran, not judged: tdelay has no limits in docs/spec.md");
  });

  it("refuses a full run when nothing is declared, saying exactly what to add", async () => {
    const root = rcProject();
    const plan = planAnalogSim(root, { stage: "simulation" });
    expect(plan.record).toBe(false);
    expect(plan.blocked).toMatch(
      /^No testbench is declared for simulation\. Add a "## Verification" section to docs\/spec\.md with the table \| Testbench \| Stage \| Measurement \| Min \| Max \| Unit \|/,
    );
    const { exec, calls } = rcLog();
    const r = await analogSim(ctxFor(root, exec), { stage: "simulation" }, plan);
    expect(calls).toHaveLength(0);
    expect(r.passed).toBe(false);
    expect(r.summary.recorded).toBe(false);
  });

  it("says what to add when a named testbench runs with nothing declared", () => {
    // The 2026-11-25 end-to-end test: an imported project with no spec ran its testbench by name
    // and was told only that no limits were declared, not how to declare them.
    const root = rcProject();
    const plan = planAnalogSim(root, { stage: "simulation", testbench: "sim/rc.spice" });
    expect(plan.notRecorded).toMatch(
      /^sim\/rc\.spice is not declared for simulation in docs\/spec\.md\. No testbench is declared for simulation\. Add a "## Verification" section to docs\/spec\.md with the table .*The other spec sections are not needed\.$/,
    );
    // Once the stage has rows, an undeclared testbench is only named.
    spec(root, ["| sim/rc.spice | simulation | vmax | 1.7 | 1.9 | V |"]);
    expect(planAnalogSim(root, { stage: "simulation", testbench: "sim/x.spice" }).notRecorded).toBe(
      "sim/x.spice is not declared for simulation in docs/spec.md",
    );
  });

  it("refuses a full run while the limits table has problems", () => {
    const root = rcProject();
    spec(root, ["| sim/rc.spice | sim | tdelay | 1x | — | s |"]);
    expect(planAnalogSim(root, { stage: "simulation" }).blocked).toMatch(
      /^The limits table in docs\/spec\.md has problems.*line 7: Limits row: Stage is "sim"/,
    );
  });

  it("runs a named testbench without recording, judged by its own rows or by limitsFrom", async () => {
    const root = rcProject();
    spec(root, ["| sim/rc.spice | simulation | vmax | 1.7 | 1.9 | V |"]);
    cpSync(join(root, "sim", "rc.spice"), join(root, "sim", "rc_short.spice"));
    const named = planAnalogSim(root, { stage: "simulation", testbench: "sim/rc.spice" });
    expect(named).toMatchObject({
      record: false,
      notRecorded: expect.stringMatching(/narrowed run/),
    });
    const copy = planAnalogSim(root, {
      stage: "simulation",
      testbench: "sim/rc_short.spice",
      limitsFrom: "sim/rc.spice",
    });
    expect(copy.rows).toEqual([
      expect.objectContaining({ testbench: "sim/rc_short.spice", measurement: "vmax" }),
    ]);
    const { exec } = rcLog();
    const r = await analogSim(
      ctxFor(root, exec),
      { stage: "simulation", testbench: "sim/rc_short.spice", limitsFrom: "sim/rc.spice" },
      copy,
    );
    expect(r.passed).toBe(true);
    expect(r.summary.recorded).toBe(false);
    expect(r.headline).toMatch(
      /\(not recorded: sim\/rc_short\.spice is not declared for simulation in docs\/spec\.md\)$/,
    );
    const loose = planAnalogSim(root, { stage: "simulation", testbench: "sim/rc_short.spice" });
    expect(loose.rows).toEqual([]);
    expect(
      planAnalogSim(root, {
        stage: "simulation",
        testbench: "sim/x.spice",
        limitsFrom: "sim/nope.spice",
      }).blocked,
    ).toMatch(/has no limits declared/);
  });

  it("record: false runs the declared set as evidence for no one", () => {
    const root = rcProject();
    spec(root, ["| sim/rc.spice | simulation | vmax | 1.7 | 1.9 | V |"]);
    expect(planAnalogSim(root, { stage: "simulation", record: false })).toMatchObject({
      testbenches: ["sim/rc.spice"],
      record: false,
      notRecorded: "record is false",
    });
  });

  it("runs ngspice in TapeLoop's analog image when it is not installed, with the paths kept", async () => {
    const root = rcProject();
    spec(root, ["| sim/rc.spice | simulation | vmax | 1.7 | 1.9 | V |"]);
    const { exec, calls } = fakeExec((sp) => {
      const o = sp.args.indexOf("-o");
      writeFileSync(sp.args[o + 1] as string, readFileSync(join(FIX, "reports", "ngspice-rc.log")));
      return 0;
    });
    const ctx = {
      ...ctxFor(root, exec),
      analog: { ngspice: { mode: "docker" as const, image: "tapeloop-analog:abc" } },
    };
    const r = await analogSim(ctx, { stage: "simulation" });
    const c = calls[0] as StepSpec;
    expect(c.command).toBe("docker");
    expect(c.args.slice(0, 4)).toEqual([
      "run",
      "--rm",
      "--name",
      expect.stringMatching(/^tapeloop-ngspice-/),
    ]);
    expect(c.args).toContain("tapeloop-analog:abc");
    expect(c.args.slice(c.args.indexOf("-w"), c.args.indexOf("-w") + 2)).toEqual([
      "-w",
      join(root, "sim"),
    ]);
    expect(c.args).toContain(`PDK_ROOT=${ctx.env.pdkRoot}`);
    expect(
      c.args.slice(
        c.args.indexOf("tapeloop-analog:abc") + 1,
        c.args.indexOf("tapeloop-analog:abc") + 3,
      ),
    ).toEqual(["ngspice", "-b"]);
    expect(r.passed).toBe(true);
    expect(r.summary.runner).toBe("container tapeloop-analog:abc");
    // The command shown keeps the container's paths absolute, so it can be run again as shown.
    expect(r.command).toContain(`-w ${join(root, "sim")}`);
    expect(r.command).toContain(join(root, "sim", "rc.spice"));
  });

  it("keeps a git-ignored link to the PDK and gives testbenches the line that includes its models", async () => {
    const root = rcProject();
    spec(root, ["| sim/rc.spice | simulation | vmax | 1.7 | 1.9 | V |"]);
    const { exec } = rcLog();
    const ctx = ctxFor(root, exec);
    const ng = join(ctx.env.pdkRoot, "sky130A", "libs.tech", "ngspice");
    mkdirSync(ng, { recursive: true });
    writeFileSync(join(ng, "sky130.lib.spice"), "* models\n");
    const r = await analogSim(ctx, { stage: "simulation" });
    expect(r.summary.models).toBe(".tapeloop/pdk/sky130A/libs.tech/ngspice/sky130.lib.spice");
    expect(r.summary.modelsInclude).toBe(
      ".lib ../.tapeloop/pdk/sky130A/libs.tech/ngspice/sky130.lib.spice tt",
    );
    expect(readlinkSync(join(root, ".tapeloop", "pdk", "sky130A"))).toBe(
      join(ctx.env.pdkRoot, "sky130A"),
    );
    expect(readFileSync(join(root, ".tapeloop", "pdk", ".gitignore"), "utf8")).toMatch(/^\*$/m);
    // The project's own docs say how to run a testbench without TapeLoop: written once, if missing.
    expect(r.summary.wrote).toEqual(["sim/README.md: how to run a testbench without TapeLoop"]);
    expect(readFileSync(join(root, "sim", "README.md"), "utf8")).toBe(
      `# Testbenches\n\n${runWithoutTapeloop("sky130A")}\n`,
    );
    expect(runWithoutTapeloop("sky130A").split("\n")).toHaveLength(2);
    writeFileSync(join(root, "sim", "README.md"), "# Mine\n");
    const again = await analogSim(ctxFor(root, rcLog().exec), { stage: "simulation" });
    expect(again.summary.wrote).toBeUndefined();
    expect(readFileSync(join(root, "sim", "README.md"), "utf8")).toBe("# Mine\n");
    expect(again.summary.docsNote).toMatch(
      /^sim\/README\.md does not say how to run a testbench without TapeLoop/,
    );
    // A moved PDK (a new pin) moves the link; anything that is not TapeLoop's link is left alone.
    const other = join(tmp.path, `pdk-other-${n}`, "sky130A");
    mkdirSync(other, { recursive: true });
    expect(linkPdk(root, join(other, ".."), "sky130A")).toBe(".tapeloop/pdk/sky130A");
    expect(readlinkSync(join(root, ".tapeloop", "pdk", "sky130A"))).toBe(other);
    rmSync(join(root, ".tapeloop", "pdk", "sky130A"));
    mkdirSync(join(root, ".tapeloop", "pdk", "sky130A"));
    expect(linkPdk(root, join(other, ".."), "sky130A")).toBeUndefined();
    expect(linkPdk(root, join(tmp.path, "nowhere"), "sky130A")).toBeUndefined();
  });

  it("gives ngspice the PDK's spinit unless the testbench directory has a .spiceinit", async () => {
    const root = rcProject();
    spec(root, ["| sim/rc.spice | simulation | vmax | 1.7 | 1.9 | V |"]);
    const { exec, calls } = rcLog();
    const ctx = ctxFor(root, exec);
    mkdirSync(join(ctx.env.pdkRoot, "sky130A", "libs.tech", "ngspice"), { recursive: true });
    writeFileSync(
      join(ctx.env.pdkRoot, "sky130A", "libs.tech", "ngspice", "spinit"),
      "set ngbehavior=hsa\n",
    );
    await analogSim(ctx, { stage: "simulation" });
    expect(calls[0]?.env.SPICE_USERINIT_DIR).toBe(ctx.run.dir);
    expect(readFileSync(join(ctx.run.dir, ".spiceinit"), "utf8")).toBe("set ngbehavior=hsa\n");
    writeFileSync(join(root, "sim", ".spiceinit"), "* own\n");
    const again = rcLog();
    await analogSim(ctxFor(root, again.exec), { stage: "simulation" });
    expect(again.calls[0]?.env.SPICE_USERINIT_DIR).toBeUndefined();
  });

  it("reports ngspice's error with its line", async () => {
    const { root } = project();
    mkdirSync(join(root, "sim"));
    cpSync(join(FIX, "reports", "broken.spice"), join(root, "sim", "broken.spice"));
    const { exec } = fakeExec((spec) => {
      writeFileSync(
        spec.args[2] as string,
        readFileSync(join(FIX, "reports", "ngspice-broken.log")),
      );
      return 1;
    });
    const r = await analogSim(ctxFor(root, exec), {
      testbench: "sim/broken.spice",
      stage: "post-layout-sim",
    });
    expect(r.passed).toBe(false);
    expect(r.summary.verdict).toBe("failed");
    expect(r.summary.stage).toBe("post-layout-sim");
    expect(r.summary.errors[0]).toMatchObject({
      message: "Error on line 3 or its substitute:",
      at: { line: 9 },
    });
  });
});
