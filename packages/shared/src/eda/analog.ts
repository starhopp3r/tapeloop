/**
 * The analog template's local tools. TapeLoop detects Magic, netgen, ngspice, xschem and KLayout
 * and never installs them (CLAUDE.md).
 *
 * File layout (ADR 0004): the top cell is `<top_module>.mag`, by convention in `mag/`, and Magic runs
 * in the directory that holds it, so the spec page's `gds write ../gds/<top>.gds` lands in the
 * repository's gds/. Schematics live by convention in `xschem/` with its `xschemrc`. Both are found
 * by extension, so projects that use another directory still work.
 *
 * - tt_analog_check: every rule of https://tinytapeout.com/specs/analog/ that can be checked from
 *   the files, plus a checklist of the ones a person must confirm.
 * - tt_analog_drc: Magic DRC with the PDK's magicrc (style drc(full), as precheck's Magic DRC).
 * - tt_analog_lvs: Magic extraction, an xschem (or given SPICE) netlist, then netgen with the PDK's
 *   setup file.
 * - tt_analog_sim: ngspice in batch mode on a testbench (.spice/.cir, or an xschem .sch netlisted
 *   first).
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { sourceProblems } from "../project/checks.js";
import { projectFiles } from "../project/fingerprint.js";
import { parseInfoYaml, validateInfoYaml } from "../project/info.js";
import {
  type CitedMessage,
  cite,
  type StepRecord,
  step,
  stepFailure,
  type ToolContext,
  type ToolResult,
} from "./flow.js";
import {
  type DefPin,
  type DefTemplate,
  type LefPin,
  layersUnder,
  parseDef,
  parseGds,
  parseLef,
  parseLyp,
  type Rect,
} from "./parsers/layout.js";
import { lines } from "./parsers/librelane.js";
import { parseMagicDrc, parseNetgenLvs, parseNgspice } from "./parsers/results.js";
import { projectPath } from "./runs.js";

/** Spec rules for sky130A, quoted from https://tinytapeout.com/specs/analog/ (read 2026-11-24). */
export const ANALOG_SPEC = {
  url: "https://tinytapeout.com/specs/analog/",
  /** "Minimum width of 1.2 um." */
  powerStripeMinWidth: 1.2,
  /** "Start within the bottom 10 µm of the module and extend at least to the top 10 µm of the module." */
  powerStripeEdge: 10,
  /** "Power pins need to be vertical stripes on met4 layer". */
  powerLayer: "met4",
  /** "You are not allowed to use the metal 5 layer in your design". Via4 connects met4 to met5. */
  forbiddenLayerPrefixes: ["met5.", "via4."],
  /** "Even though there are 8 pins in the templates, you can only use the first 6." */
  usableAnalogPins: 6,
} as const;

/** Things only a person can confirm, from the same page. */
export const ANALOG_CHECKLIST: readonly string[] = [
  'Unused uo_out, uio_out and uio_oe pins are connected to GND: "Do not leave any floating digital output pins in your design."',
  "Undriven, floating pins are tied to GND or use conb cells.",
  "The path from each used ua pin into your circuit stays within the sky130A limits: resistance < 500 ohm, capacitance < 5 pF, current < 4 mA.",
  "Your design tolerates the supply drop: about 20 mA from the supply gives 0.1 V through the power network.",
  'The version of Magic you used matches the PDK ("Make sure the version of Magic matches the PDK.").',
  "Every ua pin you paid for is wired to your circuit, and no other ua pin touches metal (precheck's Analog pin check verifies this in CI).",
  "You simulated with the correct PDK for the shuttle, after layout extraction (post-layout simulation).",
];

export interface AnalogFiles {
  top?: string;
  /** Project-relative path of `<top>.mag`, preferring mag/. */
  topMag?: string;
  /** The directory Magic runs in: the top .mag's, or mag/. */
  magicDir?: string;
  /** Project-relative xschem schematic for the top cell, preferring xschem/. */
  topSchematic?: string;
  /** Directory holding xschemrc, preferring xschem/. */
  xschemDir?: string;
}

/** Finds the analog files by the convention, falling back to any directory (by extension). */
export function analogFiles(root: string): AnalogFiles {
  const info = existsSync(join(root, "info.yaml"))
    ? parseInfoYaml(readFileSync(join(root, "info.yaml"), "utf8")).info
    : undefined;
  const top = info?.project.topModule;
  const files = projectFiles(root);
  const prefer = (cands: string[], dir: string) =>
    cands.find((f) => f.startsWith(`${dir}/`)) ?? cands[0];
  const out: AnalogFiles = {};
  if (top) {
    out.top = top;
    const mags = files.filter((f) => f === `${top}.mag` || f.endsWith(`/${top}.mag`));
    const mag = prefer(mags, "mag");
    if (mag) out.topMag = mag;
    const schs = files.filter((f) => f === `${top}.sch` || f.endsWith(`/${top}.sch`));
    const sch = prefer(schs, "xschem");
    if (sch) out.topSchematic = sch;
  }
  if (out.topMag) out.magicDir = dirname(out.topMag);
  else if (existsSync(join(root, "mag"))) out.magicDir = "mag";
  const rcs = files.filter((f) => basename(f) === "xschemrc");
  const rc = prefer(rcs, "xschem");
  if (rc) out.xschemDir = dirname(rc);
  return out;
}

function near(a: number, b: number, tol = 0.001): boolean {
  return Math.abs(a - b) <= tol;
}

function sameRect(a: Rect, b: Rect): boolean {
  return near(a.x1, b.x1) && near(a.y1, b.y1) && near(a.x2, b.x2) && near(a.y2, b.y2);
}

function fmt(r: Rect): string {
  return `(${r.x1}, ${r.y1}) (${r.x2}, ${r.y2})`;
}

export interface AnalogCheckSummary {
  stage: "export";
  passed: boolean;
  errors: CitedMessage[];
  warnings: CitedMessage[];
  /** Rules a person must confirm; not checked by TapeLoop. */
  checklist: readonly string[];
  /** The DEF pin template the LEF was compared with. */
  template?: string;
  checked: string[];
}

/**
 * tt_analog_check: the mechanical rules. Reads info.yaml, src/project.v, gds/<top>.gds,
 * lef/<top>.lef, the matching DEF template from the project's tt/ (tt-support-tools), and the PDK's
 * KLayout layer names for the metal 5 rule.
 */
export function analogCheck(
  root: string,
  opts: {
    pdk: string;
    pdkRoot: string;
    tiles: readonly string[];
    template: Parameters<typeof validateInfoYaml>[1];
  },
): AnalogCheckSummary {
  const errors: CitedMessage[] = [];
  const warnings: CitedMessage[] = [];
  const checked: string[] = [];
  const err = (message: string, at?: { path: string; line: number }) =>
    errors.push({ message, ...(at ? { at } : {}) });
  const warn = (message: string, at?: { path: string; line: number }) =>
    warnings.push({ message, ...(at ? { at } : {}) });

  const infoText = existsSync(join(root, "info.yaml"))
    ? readFileSync(join(root, "info.yaml"), "utf8")
    : undefined;
  if (!infoText) {
    err("info.yaml is missing.");
    return {
      stage: "export",
      passed: false,
      errors,
      warnings,
      checklist: ANALOG_CHECKLIST,
      checked,
    };
  }
  const parsed = validateInfoYaml(infoText, opts.template);
  checked.push("info.yaml fields (tiles, top_module, analog_pins, pinout)");
  for (const p of parsed.problems) {
    (p.severity === "error" ? err : warn)(
      p.message,
      p.line ? cite("info.yaml", p.line) : undefined,
    );
  }
  const project = parsed.info?.project;
  const top = project?.topModule;
  if (!top)
    return {
      stage: "export",
      passed: false,
      errors,
      warnings,
      checklist: ANALOG_CHECKLIST,
      checked,
    };
  const tiles = project?.tiles;
  if (tiles && !opts.tiles.includes(tiles))
    err(
      `tiles is ${tiles}; an analog project is ${opts.tiles.join(" or ")} tiles (${ANALOG_SPEC.url}).`,
    );
  const analogPins = project?.analogPins ?? 0;
  const usesVapwr = project?.usesVapwr === true;

  // Analog pins: labelled ua pins beyond analog_pins are reported by validateInfoYaml above.
  checked.push("ua pins within analog_pins (info.yaml), at most 6 usable");
  if (analogPins > ANALOG_SPEC.usableAnalogPins)
    err(
      `analog_pins is ${analogPins}; only the first ${ANALOG_SPEC.usableAnalogPins} pins can be used.`,
    );

  // Files: "The file names must match your top_module property".
  checked.push("gds/<top>.gds, lef/<top>.lef and the src/project.v stub");
  const gdsRel = `gds/${top}.gds`;
  const lefRel = `lef/${top}.lef`;
  if (!existsSync(join(root, gdsRel))) err(`${gdsRel} is missing.`);
  if (!existsSync(join(root, lefRel))) err(`${lefRel} is missing.`);
  for (const p of sourceProblems(root, top, project?.sourceFiles ?? ["project.v"])) err(p);

  // GDS: top cell name, hierarchy, metal 5.
  if (existsSync(join(root, gdsRel))) {
    try {
      const lib = parseGds(readFileSync(join(root, gdsRel)));
      checked.push("GDS top cell is named after top_module");
      if (!lib.cells.has(top))
        err(
          `${gdsRel} has no cell named ${top}; its top cells are ${lib.tops.join(", ") || "none"}.`,
        );
      else if (!lib.tops.includes(top))
        err(`${top} is placed inside another cell in ${gdsRel}; it must be the top cell.`);
      if (lib.tops.length > 1)
        warn(`${gdsRel} has more than one top cell: ${lib.tops.join(", ")}.`);
      const cell = lib.cells.get(top);
      if (
        cell &&
        cell.refs.length === 0 &&
        Object.values(cell.layers).reduce((a, b) => a + b, 0) > 50
      ) {
        warn(
          `${top} places no subcells: was the layout flattened? The spec says "do not flatten the .mag file, leave it hierarchical to avoid weird DRC issues."`,
        );
      }
      const lypPath = findLyp(opts.pdkRoot, opts.pdk);
      if (lypPath && cell) {
        checked.push("no metal 5 (or via4) shapes, by the PDK's KLayout layer names");
        const names = parseLyp(readFileSync(lypPath, "utf8"));
        const forbidden = new Map<string, string>();
        for (const [name, ld] of names)
          if (ANALOG_SPEC.forbiddenLayerPrefixes.some((p) => name.startsWith(p)))
            forbidden.set(ld, name);
        const used = layersUnder(lib, top);
        for (const [ld, n] of Object.entries(used)) {
          const name = forbidden.get(ld);
          if (name)
            err(
              `${gdsRel} has ${n} shape${n === 1 ? "" : "s"} on ${name} (${ld}): "You are not allowed to use the metal 5 layer in your design".`,
            );
        }
      } else {
        warn(
          `The metal 5 rule was not checked: the PDK's KLayout layer file is not in ${opts.pdkRoot}/${opts.pdk}. Run tapeloop doctor.`,
        );
      }
    } catch (e) {
      err(`${gdsRel} could not be read as GDSII: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  // LEF: size and pins against the DEF template; power stripes.
  if (existsSync(join(root, lefRel)) && tiles) {
    const lefText = readFileSync(join(root, lefRel), "utf8");
    const macro = parseLef(lefText).get(top);
    if (!macro) {
      err(`${lefRel} has no MACRO ${top}.`);
    } else {
      const defName = `tt_analog_${tiles}${usesVapwr ? "_3v3" : ""}.def`;
      const defRel = `tt/tech/${opts.pdk}/def/analog/${defName}`;
      let tpl: DefTemplate | undefined;
      if (existsSync(join(root, defRel))) tpl = parseDef(readFileSync(join(root, defRel), "utf8"));
      else
        warn(
          `${defRel} not found, so pin positions were not compared. Clone tt-support-tools into tt/ (tapeloop doctor).`,
        );
      const at = cite(lefRel, macro.line);
      if (tpl?.die && macro.size) {
        checked.push(`LEF size matches ${defName}`);
        const w = tpl.die.x2 - tpl.die.x1;
        const h = tpl.die.y2 - tpl.die.y1;
        if (!near(macro.size.width, w) || !near(macro.size.height, h)) {
          err(
            `${lefRel} SIZE is ${macro.size.width} BY ${macro.size.height}; ${defName} is ${w} BY ${h}.`,
            at,
          );
        }
      }
      if (tpl) {
        checked.push(
          `every pin's layer and position matches ${defName} ("Do not change the pin sizes or positions.")`,
        );
        for (const [name, dp] of tpl.pins) {
          if (dp.use === "GROUND" || dp.use === "POWER" || !dp.rect) continue;
          comparePin(name, dp, macro.pins.get(name), lefRel, at, err);
        }
      }
      // Power: VGND and VDPWR always; VAPWR exactly when uses_vapwr is true.
      checked.push(
        "power pins are vertical met4 stripes, >= 1.2 um wide, within 10 um of the bottom and top",
      );
      const height = macro.size?.height ?? (tpl?.die ? tpl.die.y2 - tpl.die.y1 : undefined);
      for (const net of ["VGND", "VDPWR", "VAPWR"]) {
        const pin = macro.pins.get(net);
        const wanted = net !== "VAPWR" || usesVapwr;
        if (!pin) {
          if (wanted) err(`${lefRel} has no ${net} pin.`, at);
          continue;
        }
        if (!wanted) {
          err(
            `${lefRel} has a VAPWR pin but uses_vapwr is false. Projects using the 3.3 V rail set uses_vapwr: true and use a tt_analog_*_3v3.def template.`,
            at,
          );
        }
        checkPowerPin(pin, height, lefRel, at, err);
      }
      if (usesVapwr && tpl && !tpl.pins.has("VAPWR") && !defName.includes("3v3")) {
        err(`uses_vapwr is true but the pin template is ${defName}; use the _3v3 template.`);
      }
    }
  }
  return {
    stage: "export",
    passed: errors.length === 0,
    errors,
    warnings,
    checklist: ANALOG_CHECKLIST,
    checked,
    ...(tiles ? { template: `tt_analog_${tiles}${usesVapwr ? "_3v3" : ""}.def` } : {}),
  };
}

function comparePin(
  name: string,
  dp: DefPin,
  lp: LefPin | undefined,
  lefRel: string,
  at: { path: string; line: number },
  err: (m: string, at?: { path: string; line: number }) => void,
): void {
  if (!lp) {
    err(
      `${lefRel} has no ${name} pin; the template has it on ${dp.layer} at ${fmt(dp.rect as Rect)}.`,
      at,
    );
    return;
  }
  const match = lp.rects.some((r) => r.layer === dp.layer && sameRect(r.rect, dp.rect as Rect));
  if (!match) {
    const got = lp.rects.map((r) => `${r.layer} ${fmt(r.rect)}`).join("; ") || "no port rectangle";
    err(
      `${name} differs from the template: expected ${dp.layer} ${fmt(dp.rect as Rect)}, found ${got}.`,
      at,
    );
  }
}

function checkPowerPin(
  pin: LefPin,
  height: number | undefined,
  lefRel: string,
  at: { path: string; line: number },
  err: (m: string, at?: { path: string; line: number }) => void,
): void {
  const stripes = pin.rects.filter((r) => r.layer === ANALOG_SPEC.powerLayer);
  if (stripes.length === 0) {
    err(
      `${pin.name} has no ${ANALOG_SPEC.powerLayer} rectangle in ${lefRel}: "Power pins need to be vertical stripes on met4 layer".`,
      at,
    );
    return;
  }
  for (const s of stripes) {
    const w = Math.round((s.rect.x2 - s.rect.x1) * 1000) / 1000;
    const h = s.rect.y2 - s.rect.y1;
    const problems: string[] = [];
    if (w < ANALOG_SPEC.powerStripeMinWidth)
      problems.push(`${w} um wide (minimum ${ANALOG_SPEC.powerStripeMinWidth} um)`);
    if (h <= w) problems.push("not vertical");
    if (s.rect.y1 > ANALOG_SPEC.powerStripeEdge)
      problems.push(`starts at y=${s.rect.y1}, above the bottom ${ANALOG_SPEC.powerStripeEdge} um`);
    if (height !== undefined && s.rect.y2 < height - ANALOG_SPEC.powerStripeEdge)
      problems.push(
        `ends at y=${s.rect.y2}, below the top ${ANALOG_SPEC.powerStripeEdge} um (height ${height})`,
      );
    if (problems.length > 0) err(`${pin.name} stripe ${fmt(s.rect)}: ${problems.join(", ")}.`, at);
  }
}

/** The PDK's KLayout layer properties file. */
export function findLyp(pdkRoot: string, pdk: string): string | undefined {
  const dir = join(pdkRoot, pdk, "libs.tech", "klayout", "tech");
  if (!existsSync(dir)) return undefined;
  const f = readdirSync(dir).find((x) => x.endsWith(".lyp"));
  return f ? join(dir, f) : undefined;
}

function magicrc(ctx: ToolContext): string {
  return join(ctx.env.pdkRoot, ctx.env.pdk, "libs.tech", "magic", `${ctx.env.pdk}.magicrc`);
}

/**
 * TapeLoop's Magic DRC script. It reads the layout (the top .mag, or the GDS when there is no .mag),
 * runs a full DRC with Euclidean distances (style drc(full), as precheck's Magic DRC), and writes a
 * report in the layout of LibreLane's drc.magic.rpt.
 */
export const MAGIC_DRC_TCL = `# Written by TapeLoop: Magic DRC on the top cell.
crashbackups disable
locking disable
set cell $::env(TL_CELL)
if {[info exists ::env(TL_GDS)]} {
  gds readonly true
  gds read $::env(TL_GDS)
} else {
  addpath $::env(TL_MAGDIR)
}
load $cell -dereference
select top cell
drc euclidean on
drc style drc(full)
drc check
drc catchup
set result [drc listall why]
set oscale [cif scale out]
set fout [open $::env(TL_REPORT) w]
set count 0
puts $fout $cell
puts $fout "----------------------------------------"
foreach {why boxes} $result {
  puts $fout $why
  puts $fout "----------------------------------------"
  foreach b $boxes {
    puts $fout [format "%.3fum %.3fum %.3fum %.3fum" [expr {$oscale * [lindex $b 0]}] [expr {$oscale * [lindex $b 1]}] [expr {$oscale * [lindex $b 2]}] [expr {$oscale * [lindex $b 3]}]]
    incr count
  }
  puts $fout "----------------------------------------"
}
puts $fout "\\[INFO\\] COUNT: $count"
close $fout
puts "TAPELOOP_DRC_COUNT $count"
quit -noprompt
`;

export interface DrcSummary {
  stage: "drc";
  passed: boolean;
  count?: number;
  rules: CitedMessage[];
  report?: string;
  problems: CitedMessage[];
}

function analogResult<S>(
  ctx: ToolContext,
  tool: string,
  steps: StepRecord[],
  passed: boolean,
  cancelled: boolean,
  headline: string,
  summary: S,
): ToolResult<S> {
  const main = steps.at(-1);
  return {
    tool,
    passed,
    cancelled,
    headline,
    command: main?.command ?? "",
    log: main?.log ?? ctx.run.rel,
    exitCode: main?.exitCode ?? 0,
    steps,
    summary,
  };
}

/** tt_analog_drc: Magic DRC on the top cell. */
export async function analogDrc(ctx: ToolContext): Promise<ToolResult<DrcSummary>> {
  const steps: StepRecord[] = [];
  const f = analogFiles(ctx.root);
  const fail = (message: string): ToolResult<DrcSummary> =>
    analogResult(ctx, "tt_analog_drc", steps, false, false, `DRC did not run: ${message}`, {
      stage: "drc",
      passed: false,
      rules: [],
      problems: [{ message }],
    });
  if (!f.top) return fail("info.yaml has no top_module.");
  const gds = `gds/${f.top}.gds`;
  const useGds = !f.topMag;
  if (useGds && !existsSync(join(ctx.root, gds)))
    return fail(`neither ${f.top}.mag nor ${gds} exists.`);
  const rc = magicrc(ctx);
  if (!existsSync(rc))
    return fail(`${rc} does not exist: the PDK is not enabled. Run tapeloop doctor.`);
  const script = join(ctx.run.dir, "drc.tcl");
  const report = join(ctx.run.dir, "drc.magic.rpt");
  writeFileSync(script, MAGIC_DRC_TCL);
  // Magic runs in the run directory with the layout's directory on its search path.
  const where = useGds
    ? { TL_GDS: join(ctx.root, gds) }
    : { TL_MAGDIR: join(ctx.root, f.magicDir as string) };
  const res = await step(
    ctx,
    steps,
    "magic-drc",
    `Magic DRC on ${f.top}`,
    ["magic", "-dnull", "-noconsole", "-rcfile", rc, script],
    {
      cwd: ctx.run.dir,
      env: { ...ctx.env.env, TL_CELL: f.top, TL_REPORT: report, ...where },
      onLine: (l) => {
        if (/^Loading|^Reading|^Processing/.test(l)) ctx.progress?.(`DRC: ${l.slice(0, 100)}`);
      },
    },
  );
  if (!existsSync(report)) {
    return analogResult(
      ctx,
      "tt_analog_drc",
      steps,
      false,
      res.cancelled,
      `DRC failed: ${stepFailure(ctx, res, "magic").message}`,
      {
        stage: "drc",
        passed: false,
        rules: [],
        problems: [stepFailure(ctx, res, "magic")],
      },
    );
  }
  const rel = projectPath(ctx.root, report);
  const r = parseMagicDrc(readFileSync(report, "utf8"));
  const passed = res.code === 0 && r.count === 0;
  const summary: DrcSummary = {
    stage: "drc",
    passed,
    ...(r.count === undefined ? {} : { count: r.count }),
    rules: r.rules
      .slice(0, 15)
      .map((x) => ({ message: x.message, count: x.count, at: cite(rel, x.line) })),
    report: rel,
    problems: res.code === 0 ? [] : [stepFailure(ctx, res, "magic")],
  };
  return analogResult(
    ctx,
    "tt_analog_drc",
    steps,
    passed,
    res.cancelled,
    passed
      ? `DRC clean (Magic, ${useGds ? gds : f.topMag})`
      : `DRC: ${r.count ?? "?"} errors in ${r.rules.length} rules`,
    summary,
  );
}

/** Magic: extract the top cell to a SPICE netlist for LVS. */
export const MAGIC_EXTRACT_TCL = `# Written by TapeLoop: extract the top cell for LVS.
# Runs in the run directory, so the .ext files and the netlist stay out of the project.
crashbackups disable
locking disable
set cell $::env(TL_CELL)
if {[info exists ::env(TL_GDS)]} {
  gds readonly true
  gds read $::env(TL_GDS)
} else {
  addpath $::env(TL_MAGDIR)
}
load $cell -dereference
select top cell
extract do local
extract all
ext2spice lvs
ext2spice -o $cell.layout.spice
puts "TAPELOOP_EXTRACTED $cell.layout.spice"
quit -noprompt
`;

export interface LvsSummary {
  stage: "lvs";
  passed: boolean;
  result?: string;
  report?: string;
  problems: CitedMessage[];
  layoutNetlist?: string;
  schematicNetlist?: string;
}

/**
 * tt_analog_lvs: extract the layout with Magic, netlist the schematic with xschem (or take a SPICE
 * netlist), and compare with netgen using the PDK's setup file.
 */
export async function analogLvs(
  ctx: ToolContext,
  opts: { schematic?: string } = {},
): Promise<ToolResult<LvsSummary>> {
  const steps: StepRecord[] = [];
  const f = analogFiles(ctx.root);
  const fail = (message: string, cancelled = false): ToolResult<LvsSummary> =>
    analogResult(ctx, "tt_analog_lvs", steps, false, cancelled, `LVS did not run: ${message}`, {
      stage: "lvs",
      passed: false,
      problems: [{ message }],
    });
  if (!f.top) return fail("info.yaml has no top_module.");
  const rc = magicrc(ctx);
  if (!existsSync(rc))
    return fail(`${rc} does not exist: the PDK is not enabled. Run tapeloop doctor.`);
  const gds = `gds/${f.top}.gds`;
  const useGds = !f.topMag;
  if (useGds && !existsSync(join(ctx.root, gds)))
    return fail(`neither ${f.top}.mag nor ${gds} exists.`);
  const out = ctx.run.dir;

  writeFileSync(join(out, "extract.tcl"), MAGIC_EXTRACT_TCL);
  const ex = await step(
    ctx,
    steps,
    "magic-extract",
    `Extract ${f.top} with Magic`,
    ["magic", "-dnull", "-noconsole", "-rcfile", rc, join(out, "extract.tcl")],
    {
      cwd: out,
      env: {
        ...ctx.env.env,
        TL_CELL: f.top,
        ...(useGds
          ? { TL_GDS: join(ctx.root, gds) }
          : { TL_MAGDIR: join(ctx.root, f.magicDir as string) }),
      },
    },
  );
  const layout = join(out, `${f.top}.layout.spice`);
  if (!existsSync(layout))
    return fail(stepFailure(ctx, ex, "magic extraction").message, ex.cancelled);

  let schematic: string;
  const given = opts.schematic ?? f.topSchematic;
  if (!given)
    return fail(
      `no schematic: no ${f.top}.sch found (convention: xschem/${f.top}.sch). Pass a SPICE netlist as schematic.`,
    );
  if (given.endsWith(".sch")) {
    const cwd = f.xschemDir ? join(ctx.root, f.xschemDir) : join(ctx.root, dirname(given));
    const xs = await step(
      ctx,
      steps,
      "xschem-netlist",
      `Netlist ${given} with xschem`,
      [
        "xschem",
        "-n",
        "-s",
        "-q",
        "-x",
        "--lvs_netlist",
        "-o",
        out,
        "-N",
        `${f.top}.schematic.spice`,
        join(ctx.root, given),
      ],
      { cwd },
    );
    schematic = join(out, `${f.top}.schematic.spice`);
    if (!existsSync(schematic))
      return fail(stepFailure(ctx, xs, "xschem netlisting").message, xs.cancelled);
  } else {
    schematic = join(ctx.root, given);
    if (!existsSync(schematic)) return fail(`${given} does not exist.`);
  }
  const setup = join(
    ctx.env.pdkRoot,
    ctx.env.pdk,
    "libs.tech",
    "netgen",
    `${ctx.env.pdk}_setup.tcl`,
  );
  const report = join(out, "lvs.netgen.rpt");
  const ng = await step(
    ctx,
    steps,
    "netgen-lvs",
    "Compare with netgen",
    ["netgen", "-batch", "lvs", `${layout} ${f.top}`, `${schematic} ${f.top}`, setup, report],
    { cwd: out },
  );
  if (!existsSync(report)) return fail(stepFailure(ctx, ng, "netgen").message, ng.cancelled);
  const rel = projectPath(ctx.root, report);
  const r = parseNetgenLvs(readFileSync(report, "utf8"));
  const summary: LvsSummary = {
    stage: "lvs",
    passed: r.matched,
    ...(r.result ? { result: r.result } : {}),
    report: rel,
    problems: r.problems.slice(0, 15).map((p) => ({ message: p.message, at: cite(rel, p.line) })),
    layoutNetlist: projectPath(ctx.root, layout),
    schematicNetlist: projectPath(ctx.root, schematic),
  };
  return analogResult(
    ctx,
    "tt_analog_lvs",
    steps,
    r.matched,
    ng.cancelled,
    `LVS: ${r.result ?? "no final result"}`,
    summary,
  );
}

export interface SimSummary {
  stage: "simulation" | "post-layout-sim";
  passed: boolean;
  netlist: string;
  errors: CitedMessage[];
  warnings: CitedMessage[];
  measurements: Record<string, string>;
  log?: string;
}

/** tt_analog_sim: ngspice in batch mode on a testbench (.sch netlisted with xschem first). */
export async function analogSim(
  ctx: ToolContext,
  opts: { testbench: string; stage: "simulation" | "post-layout-sim" },
): Promise<ToolResult<SimSummary>> {
  const steps: StepRecord[] = [];
  const tb = opts.testbench.replace(/^@/, "");
  const fail = (message: string, cancelled = false): ToolResult<SimSummary> =>
    analogResult(
      ctx,
      "tt_analog_sim",
      steps,
      false,
      cancelled,
      `simulation did not run: ${message}`,
      {
        stage: opts.stage,
        passed: false,
        netlist: tb,
        errors: [{ message }],
        warnings: [],
        measurements: {},
      },
    );
  if (!existsSync(join(ctx.root, tb))) return fail(`${tb} does not exist.`);
  let netlist = join(ctx.root, tb);
  if (tb.endsWith(".sch")) {
    const f = analogFiles(ctx.root);
    const name = `${basename(tb, ".sch")}.spice`;
    const xs = await step(
      ctx,
      steps,
      "xschem-netlist",
      `Netlist ${tb} with xschem`,
      ["xschem", "-n", "-s", "-q", "-x", "-o", ctx.run.dir, "-N", name, join(ctx.root, tb)],
      { cwd: f.xschemDir ? join(ctx.root, f.xschemDir) : join(ctx.root, dirname(tb)) },
    );
    netlist = join(ctx.run.dir, name);
    if (!existsSync(netlist))
      return fail(stepFailure(ctx, xs, "xschem netlisting").message, xs.cancelled);
  }
  const log = join(ctx.run.dir, "ngspice.log");
  const res = await step(
    ctx,
    steps,
    "ngspice",
    `ngspice ${basename(netlist)}`,
    ["ngspice", "-b", "-o", log, netlist],
    {
      cwd: dirname(join(ctx.root, tb)),
      onLine: (l) => {
        if (/^Doing analysis|^ Reference value|^No\. of Data/.test(l))
          ctx.progress?.(`ngspice: ${l.trim().slice(0, 100)}`);
      },
    },
  );
  const text = existsSync(log)
    ? readFileSync(log, "utf8")
    : lines(readFileSync(res.log, "utf8")).join("\n");
  const rel = existsSync(log) ? projectPath(ctx.root, log) : projectPath(ctx.root, res.log);
  const r = parseNgspice(text);
  const passed = res.code === 0 && r.errors.length === 0;
  const summary: SimSummary = {
    stage: opts.stage,
    passed,
    netlist: projectPath(ctx.root, netlist),
    errors: r.errors.slice(0, 10).map((e) => ({ message: e.message, at: cite(rel, e.line) })),
    warnings: r.warnings.slice(0, 10).map((e) => ({ message: e.message, at: cite(rel, e.line) })),
    measurements: r.measurements,
    log: rel,
  };
  if (!passed && summary.errors.length === 0) summary.errors.push(stepFailure(ctx, res, "ngspice"));
  return analogResult(
    ctx,
    "tt_analog_sim",
    steps,
    passed,
    res.cancelled,
    passed
      ? `${opts.stage} ran: ${Object.keys(r.measurements).length} measurements`
      : `${opts.stage} failed: ${summary.errors[0]?.message ?? ""}`,
    summary,
  );
}
