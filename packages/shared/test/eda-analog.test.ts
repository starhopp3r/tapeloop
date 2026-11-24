// The analog tools: tt_analog_check against a real layout made from the 1x2 pin template
// (fixtures/analog/project), and the Magic, netgen and ngspice wrappers replaying real reports.
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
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
  loadTemplates,
  parseLef,
  type StepOptions,
  type StepResult,
  type StepSpec,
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

describe("tt_analog_check", () => {
  it("passes a layout made from the 1x2 template, and returns the checklist", () => {
    const s = check(project());
    expect(s.errors).toEqual([]);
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
  it("runs Magic in the run directory on the top .mag and reads the report", async () => {
    const { root } = project();
    const { exec, calls } = fakeExec((spec) => {
      writeFileSync(
        spec.env.TL_REPORT as string,
        readFileSync(join(FIX, "reports", "drc-bad.rpt"), "utf8"),
      );
      return 0;
    });
    const ctx = ctxFor(root, exec);
    const r = await analogDrc(ctx);
    expect(calls[0]?.command).toBe("magic");
    expect(calls[0]?.args.slice(0, 3)).toEqual(["-dnull", "-noconsole", "-rcfile"]);
    expect(calls[0]?.cwd).toBe(ctx.run.dir);
    expect(calls[0]?.env).toMatchObject({ TL_CELL: TOP, TL_MAGDIR: join(root, "mag") });
    expect(r.passed).toBe(false);
    expect(r.summary).toMatchObject({
      count: 2,
      rules: [
        { message: "Metal1 minimum area < 0.083um^2 (met1.6)", count: 1 },
        { message: "Metal1 width < 0.14um (met1.1)", count: 1 },
      ],
    });
    expect(r.headline).toBe("DRC: 2 errors in 2 rules");
  });

  it("fails when Magic writes no report, whatever its exit code", async () => {
    // Magic exits 0 even when it cannot load its technology file (seen with PDK_ROOT unset).
    const { root } = project();
    const { exec } = fakeExec(() => 0);
    const r = await analogDrc(ctxFor(root, exec));
    expect(r.passed).toBe(false);
    expect(r.headline).toMatch(/^DRC failed/);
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

  it("asks for a schematic when there is none", async () => {
    const { root } = project();
    const { exec } = fakeExec((spec) => {
      writeFileSync(join(spec.cwd, `${TOP}.layout.spice`), "* x\n");
      return 0;
    });
    const r = await analogLvs(ctxFor(root, exec));
    expect(r.headline).toBe(
      `LVS did not run: no schematic: no ${TOP}.sch found (convention: xschem/${TOP}.sch). Pass a SPICE netlist as schematic.`,
    );
  });
});

describe("tt_analog_sim", () => {
  it("runs ngspice in batch mode and reads measurements", async () => {
    const { root } = project();
    mkdirSync(join(root, "sim"));
    cpSync(join(FIX, "reports", "rc.spice"), join(root, "sim", "rc.spice"));
    const { exec, calls } = fakeExec((spec) => {
      writeFileSync(spec.args[2] as string, readFileSync(join(FIX, "reports", "ngspice-rc.log")));
      return 0;
    });
    const r = await analogSim(ctxFor(root, exec), {
      testbench: "sim/rc.spice",
      stage: "simulation",
    });
    expect(calls[0]?.args.slice(0, 2)).toEqual(["-b", "-o"]);
    expect(calls[0]?.cwd).toBe(join(root, "sim"));
    expect(r.passed).toBe(true);
    expect(r.summary.measurements).toEqual({ tdelay: "7.354593e-10", vmax: "1.800000e+00" });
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
    expect(r.summary.stage).toBe("post-layout-sim");
    expect(r.summary.errors[0]).toMatchObject({
      message: "Error on line 3 or its substitute:",
      at: { line: 9 },
    });
  });
});
