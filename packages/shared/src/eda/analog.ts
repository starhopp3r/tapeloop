/**
 * The analog template's local tools. TapeLoop detects Magic, netgen, ngspice, xschem and KLayout
 * and never installs them (AGENTS.md).
 *
 * File layout (ADR 0004): the top cell is `<top_module>.mag`, by convention in `mag/`, and Magic runs
 * in the directory that holds it, so the spec page's `gds write ../gds/<top>.gds` lands in the
 * repository's gds/. Schematics live by convention in `xschem/` with its `xschemrc`. Both are found
 * by extension, so projects that use another directory still work.
 *
 * - tt_analog_check: every rule of https://tinytapeout.com/specs/analog/ that can be checked from
 *   the files, plus a checklist of the ones a person must confirm.
 * - tt_analog_drc: Magic DRC with the PDK's magicrc (style drc(full), as precheck's Magic DRC) on the
 *   top cell, and on the exported GDS CI checks when there is one.
 * - tt_analog_lvs: Magic extraction, an xschem (or given SPICE) netlist, then netgen with the PDK's
 *   setup file.
 * - tt_analog_sim: ngspice in batch mode on the testbenches declared in docs/spec.md's Verification
 *   table, each measurement judged against its limits there (eda/limits.ts); or on one named
 *   testbench, recording nothing.
 *
 * Magic, netgen and ngspice run locally when installed and otherwise in TapeLoop's analog image
 * (eda/analog-container.ts); xschem only ever runs locally.
 */
import {
  copyFileSync,
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { sourceProblems } from "../project/checks.js";
import { projectFiles } from "../project/fingerprint.js";
import { parseInfoYaml, validateInfoYaml } from "../project/info.js";
import { absolutePath } from "../project/location.js";
import { ensureIgnoredDir } from "../project/manifest.js";
import { defaultRunner } from "../project/run.js";
import { analogArgv, type ContainerTool } from "./analog-container.js";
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
  type Judgement,
  judgeRow,
  type LimitRow,
  nothingDeclaredMessage,
  overallVerdict,
  parseSimLimits,
  type SimStage,
  type SimVerdict,
  SPEC_PATH,
} from "./limits.js";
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
import {
  type MagicReadError,
  PRECHECK_MAGIC_DRC_PDKS,
  parseMagicDrc,
  parseMagicReadErrors,
  parseNetgenLvs,
  parseNgspice,
} from "./parsers/results.js";
import type { StepResult } from "./process.js";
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
  /**
   * `netlist/<top>.spice`: the circuit's SPICE netlist, written by hand until the xschem schematic
   * is drawn and then replaced by xschem's export. Its own folder, because xschem writes its own
   * netlists in xschem/.
   */
  netlist?: string;
}

/** The first lines of a hand-written netlist (the implement skill writes them). */
export const HAND_NETLIST_MARK = "Written by hand";

/** Where LVS took the schematic side from, in words. */
export function schematicSource(root: string, given: string): string {
  if (given.endsWith(".sch")) return `xschem's netlist of ${given}`;
  const path = join(root, given);
  const head = existsSync(path)
    ? readFileSync(path, "utf8").split(/\r?\n/).slice(0, 5).join("\n")
    : "";
  return head.includes(HAND_NETLIST_MARK)
    ? `${given}, written by hand (replace it with xschem's export once the schematic is drawn)`
    : `${given}, a SPICE netlist`;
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
  if (top && existsSync(join(root, "netlist", `${top}.spice`)))
    out.netlist = `netlist/${top}.spice`;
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
  /** Worth knowing, nothing to account for: logic in the Verilog stub. */
  notes: CitedMessage[];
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
  const notes: CitedMessage[] = [];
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
      notes,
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
      notes,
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
  // "Edit the verilog stub. This file is used to 'blackbox' your design" (specs/analog). A survey of
  // the 156 accepted SKY analog projects with a src/project.v (tt06 to ttsky26a, at their submitted
  // commits, 2026-11-25) found 81 with the declaration only and 75 with assigns or instances there,
  // so logic in the stub is a note, not a warning (ADR 0004, Amendments).
  checked.push("src/project.v: the blackbox stub's contents (a note when it holds logic)");
  for (const f of project?.sourceFiles ?? ["project.v"]) {
    const path = join(root, "src", f);
    if (!existsSync(path)) continue;
    const code = readFileSync(path, "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
      .replace(/\/\/.*$/gm, "");
    lines(code).forEach((l, i) => {
      if (
        /^\s*(assign|always|initial)\b/.test(l) ||
        (/^\s*[A-Za-z_]\w*\s+(#\s*\(.*\)\s*)?[A-Za-z_]\w*\s*\(/.test(l) &&
          !/^\s*(module|input|output|inout|wire|reg)\b/.test(l))
      )
        notes.push({
          message: `src/${f} has logic (${l.trim().slice(0, 60)}). The analog spec calls this file the stub "used to 'blackbox' your design"; about half of accepted analog projects keep logic here. The layout, not this file, is what is made, so unused outputs are tied to ground there.`,
          at: cite(`src/${f}`, i + 1),
        });
    });
  }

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
    notes,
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

/**
 * Runs a magic, netgen or ngspice step with the runner chosen for it: locally with `vars` added to
 * the tool environment, or in the analog image with `vars`, PDK_ROOT and PDK passed in.
 */
async function toolStep(
  ctx: ToolContext,
  steps: StepRecord[],
  tool: ContainerTool,
  name: string,
  label: string,
  argv: string[],
  opts: { cwd: string; vars?: Record<string, string>; onLine?: (l: string) => void },
): Promise<StepResult> {
  const runner = ctx.analog?.[tool];
  const vars = opts.vars ?? {};
  if (runner?.mode === "docker") {
    const container = `tapeloop-${tool}-${ctx.run.stamp}-${process.pid}-${steps.length + 1}`;
    const res = await step(
      ctx,
      steps,
      name,
      `${label} (in ${runner.image})`,
      analogArgv(runner, argv, {
        name: container,
        cwd: opts.cwd,
        root: ctx.root,
        env: { PDK_ROOT: ctx.env.pdkRoot, PDK: ctx.env.pdk, ...vars },
      }),
      { cwd: opts.cwd, ...(opts.onLine ? { onLine: opts.onLine } : {}) },
    );
    if (res.cancelled)
      await defaultRunner("docker", ["rm", "-f", container], {
        cwd: ctx.root,
        timeoutMs: 30_000,
      }).catch(() => undefined);
    return res;
  }
  return step(ctx, steps, name, label, argv, {
    cwd: opts.cwd,
    env: { ...ctx.env.env, ...vars },
    ...(opts.onLine ? { onLine: opts.onLine } : {}),
  });
}

/** Where a tool ran, for summaries. */
function runnerOf(ctx: ToolContext, tool: ContainerTool): string {
  const r = ctx.analog?.[tool];
  return r?.mode === "docker" ? `container ${r.image}` : "local";
}

/** xschem needs a window, so it is never in the analog image (ADR 0004, Amendments). */
/** Sets xschem's LVS netlist mode ("top level is a subckt"); see the xschem-netlist step. */
export const XSCHEM_LVS_TCL = "set lvs_netlist 1";
/** Said in every LVS summary whose schematic xschem netlisted. */
export const XSCHEM_LVS_UNVERIFIED =
  "xschem netlisted the schematic with --tcl 'set lvs_netlist 1', the LVS mode read from xschem's source and help; TapeLoop has not yet run this with a real xschem, so if netgen reports the top cell missing, check that xschem's netlist begins with a .subckt line.";
const NO_XSCHEM_LVS =
  "xschem is not installed. It needs a window, so TapeLoop never runs it in a container: install it yourself, or pass a SPICE netlist of the schematic as `schematic`.";
const NO_XSCHEM_SIM =
  "xschem is not installed. It needs a window, so TapeLoop never runs it in a container: install it yourself, or write the testbench as a SPICE file (sim/*.spice).";

function magicrc(ctx: ToolContext): string {
  return join(ctx.env.pdkRoot, ctx.env.pdk, "libs.tech", "magic", `${ctx.env.pdk}.magicrc`);
}

/**
 * TapeLoop's Magic DRC script. It reads one layout (the top .mag, or a GDS: the export, or the
 * layout itself when there is no .mag),
 * runs a full DRC with Euclidean distances (style drc(full), as precheck's Magic DRC), and writes a
 * report in the layout of LibreLane's drc.magic.rpt. A GDS is read as precheck's `magic_drc.tcl`
 * reads it (`gds maskhints yes`, `gds read`), not read-only: Magic reports a shape it cannot read
 * only then (magic 8.3.568 `calma/CalmaRdpt.c:1233`), and CI's Magic DRC fails on that report
 * (ADR 0004 and ADR 0013, Amendments, 2026-12-05).
 */
export const MAGIC_DRC_TCL = `# Written by TapeLoop: Magic DRC on the top cell.
crashbackups disable
locking disable
set cell $::env(TL_CELL)
if {[info exists ::env(TL_GDS)]} {
  gds maskhints yes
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

/** One layout file's Magic DRC: what Magic found in it, and whether it passed. */
export interface DrcFileCheck {
  /** The project-relative layout Magic read. */
  file: string;
  passed: boolean;
  count?: number;
  rules: CitedMessage[];
  report?: string;
  problems: CitedMessage[];
}

export interface DrcSummary {
  stage: "drc";
  passed: boolean;
  /** Where Magic ran: "local" or "container <image>". */
  runner?: string;
  /** The layout the first DRC read: `mag/<top>.mag`, or `gds/<top>.gds` when there is no .mag. */
  file?: string;
  count?: number;
  rules: CitedMessage[];
  report?: string;
  problems: CitedMessage[];
  /**
   * With a .mag and an exported `gds/<top>.gds`: Magic DRC on that GDS, read as CI's precheck reads
   * it, reported apart from the .mag's (ADR 0004, Amendments, 2026-12-05, "the exported GDS").
   */
  exported?: DrcFileCheck;
  /** What the model should know about CI's view: not exported yet, or exported before a .mag change. */
  notes?: string[];
}

/**
 * How much newer a .mag must be than the export before the result says the export is older: a
 * fresh clone writes gds/ and then mag/ within moments, which is not an edit after the export.
 */
export const EXPORT_OLDER_SLACK_MS = 2000;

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

/** One Magic DRC run on one layout, with what CI's reading of a GDS adds. */
interface DrcRun {
  res: StepResult;
  check: DrcFileCheck;
  /** Magic's report was written. */
  reported: boolean;
  ruleCount: number;
  unread: MagicReadError[];
}

/**
 * Runs TapeLoop's Magic DRC script on one layout file in the run directory: a .mag from its
 * directory, or a GDS read as precheck reads it, where a shape Magic could not read fails it on the
 * PDKs CI runs Magic DRC on (tt-support-tools precheck/precheck.py:93-97 at 53ac72e).
 */
async function magicDrcOn(
  ctx: ToolContext,
  steps: StepRecord[],
  rc: string,
  top: string,
  file: string,
  name: string,
  label: string,
  reportName: string,
): Promise<DrcRun> {
  const isGds = file.endsWith(".gds");
  const report = join(ctx.run.dir, reportName);
  // Magic runs in the run directory with the layout's directory on its search path.
  const where = isGds
    ? { TL_GDS: join(ctx.root, file) }
    : { TL_MAGDIR: join(ctx.root, dirname(file)) };
  const res = await toolStep(
    ctx,
    steps,
    "magic",
    name,
    label,
    ["magic", "-dnull", "-noconsole", "-rcfile", rc, join(ctx.run.dir, "drc.tcl")],
    {
      cwd: ctx.run.dir,
      vars: { TL_CELL: top, TL_REPORT: report, ...where },
      onLine: (l) => {
        if (/^Loading|^Reading|^Processing/.test(l)) ctx.progress?.(`DRC: ${l.slice(0, 100)}`);
      },
    },
  );
  if (!existsSync(report)) {
    return {
      res,
      reported: false,
      ruleCount: 0,
      unread: [],
      check: { file, passed: false, rules: [], problems: [stepFailure(ctx, res, "magic")] },
    };
  }
  const rel = projectPath(ctx.root, report);
  const r = parseMagicDrc(readFileSync(report, "utf8"));
  const unread =
    isGds && PRECHECK_MAGIC_DRC_PDKS.includes(ctx.env.pdk) && existsSync(res.log)
      ? parseMagicReadErrors(readFileSync(res.log, "utf8"))
      : [];
  const logRel = projectPath(ctx.root, res.log);
  return {
    res,
    reported: true,
    ruleCount: r.rules.length,
    unread,
    check: {
      file,
      passed: res.code === 0 && r.count === 0 && unread.length === 0,
      ...(r.count === undefined ? {} : { count: r.count }),
      rules: r.rules
        .slice(0, 15)
        .map((x) => ({ message: x.message, count: x.count, at: cite(rel, x.line) })),
      report: rel,
      problems: [
        ...unread.slice(0, 10).map((e) => ({
          message: `Magic could not read the GDS: ${e.message}`,
          ...(e.count > 1 ? { count: e.count } : {}),
          at: cite(logRel, e.line),
        })),
        ...(res.code === 0 ? [] : [stepFailure(ctx, res, "magic")]),
      ],
    },
  };
}

/** Magic's words for the first read error, and how many more. */
function unreadWords(unread: MagicReadError[]): string {
  const more = unread.length > 1 ? ` (and ${unread.length - 1} more)` : "";
  return `${unread[0]?.detail ?? ""}${more}`;
}

/** What one file's DRC found, after its name in a headline that names both files. */
function fileWords(run: DrcRun): string {
  const c = run.check;
  if (!run.reported) return `was not checked: ${c.problems[0]?.message ?? "Magic failed"}`;
  if (c.passed) return "is clean";
  const errors = c.count ? `has ${c.count} errors in ${run.ruleCount} rules` : "";
  const unread =
    run.unread.length > 0
      ? `${run.unread.length > 1 ? "has shapes" : "has a shape"} Magic could not read: ${unreadWords(run.unread)}`
      : "";
  const words = [errors, unread].filter(Boolean).join(", and ");
  return words || `failed: ${c.problems[0]?.message ?? `Magic reported ${c.count ?? "?"} errors`}`;
}

/** The headline when one file was read: the words this tool has always used. */
function oneFileHeadline(run: DrcRun, file: string): string {
  const c = run.check;
  if (!run.reported) return `DRC failed: ${c.problems[0]?.message ?? "Magic failed"}`;
  if (c.passed) return `DRC clean (Magic, ${file})`;
  const unread = `Magic could not read ${file}: ${unreadWords(run.unread)}`;
  if (run.unread.length > 0)
    return c.count
      ? `DRC: ${c.count} errors in ${run.ruleCount} rules; ${unread}`
      : `DRC failed: ${unread}`;
  return `DRC: ${c.count ?? "?"} errors in ${run.ruleCount} rules`;
}

/** The project's most recently modified .mag file (one of drc's `**\/*.mag` inputs). */
function newestMag(root: string): { file: string; mtimeMs: number } | undefined {
  let best: { file: string; mtimeMs: number } | undefined;
  for (const file of projectFiles(root).filter((f) => f.endsWith(".mag"))) {
    const mtimeMs = statSync(join(root, file)).mtimeMs;
    if (!best || mtimeMs > best.mtimeMs) best = { file, mtimeMs };
  }
  return best;
}

/**
 * tt_analog_drc: Magic DRC on the top cell, and on the export CI checks. With `mag/<top>.mag` it
 * checks the .mag, then, when `gds/<top>.gds` exists, that GDS too, read as precheck reads it: a
 * cell a person imported with `gds readonly true` is written into the export byte for byte, so a
 * shape Magic cannot read can sit in the GDS while the .mag is clean (ADR 0004, Amendments,
 * 2026-12-05, "the exported GDS"). Without a .mag it checks the GDS alone.
 */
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
  // Refused before Magic ran: not a result (void; ADR 0003 and ADR 0004, Amendments, 2026-11-25).
  const refuse = (message: string): ToolResult<DrcSummary> => ({
    ...fail(message),
    void: "precondition",
  });
  if (!f.top) return refuse("info.yaml has no top_module.");
  const gds = `gds/${f.top}.gds`;
  const hasGds = existsSync(join(ctx.root, gds));
  if (!f.topMag && !hasGds) return refuse(`neither ${f.top}.mag nor ${gds} exists.`);
  const rc = magicrc(ctx);
  if (!existsSync(rc))
    return refuse(`${rc} does not exist: the PDK is not enabled. Run tapeloop doctor.`);
  writeFileSync(join(ctx.run.dir, "drc.tcl"), MAGIC_DRC_TCL);
  const first = f.topMag ?? gds;
  const main = await magicDrcOn(
    ctx,
    steps,
    rc,
    f.top,
    first,
    "magic-drc",
    `Magic DRC on ${f.top}`,
    "drc.magic.rpt",
  );
  const runner = runnerOf(ctx, "magic");
  const base = {
    stage: "drc" as const,
    ...(main.reported ? { runner } : {}),
    file: first,
    ...(main.check.count === undefined ? {} : { count: main.check.count }),
    rules: main.check.rules,
    ...(main.check.report ? { report: main.check.report } : {}),
    problems: main.check.problems,
  };
  // Without a .mag the GDS was the layout, so CI's view is what was checked; a cancel ends the run.
  if (!f.topMag || main.res.cancelled) {
    const summary: DrcSummary = { ...base, passed: main.check.passed };
    return analogResult(
      ctx,
      "tt_analog_drc",
      steps,
      main.check.passed,
      main.res.cancelled,
      oneFileHeadline(main, first),
      summary,
    );
  }
  const exportStep = "the export step in the analog-flow skill's STEPS.md";
  if (!hasGds) {
    const magicDir = join(ctx.root, f.magicDir ?? ".");
    const summary: DrcSummary = {
      ...base,
      passed: main.check.passed,
      notes: [
        `CI's view, ${gds}, has not been checked yet because it has not been exported: export it from Magic in ${f.magicDir}/ with \`gds write ${relative(magicDir, join(ctx.root, gds))}\` (${exportStep}) and run tt_analog_drc again.`,
      ],
    };
    return analogResult(
      ctx,
      "tt_analog_drc",
      steps,
      main.check.passed,
      false,
      oneFileHeadline(main, first),
      summary,
    );
  }
  const exported = await magicDrcOn(
    ctx,
    steps,
    rc,
    f.top,
    gds,
    "magic-drc-gds",
    `Magic DRC on ${gds}, as CI's precheck reads it`,
    "drc-gds.magic.rpt",
  );
  const notes: string[] = [];
  const mag = newestMag(ctx.root);
  if (mag && mag.mtimeMs > statSync(join(ctx.root, gds)).mtimeMs + EXPORT_OLDER_SLACK_MS)
    notes.push(
      `${gds} is older than ${mag.file}, so CI checks an export made before the last layout change: export again (${exportStep}) before pushing.`,
    );
  const passed = main.check.passed && exported.check.passed;
  const summary: DrcSummary = {
    ...base,
    passed,
    exported: exported.check,
    ...(notes.length > 0 ? { notes } : {}),
  };
  const headline = passed
    ? `DRC clean (Magic, ${first} and ${gds}, the export CI checks)`
    : `DRC failed: ${first} ${fileWords(main)}; ${gds}, the export CI checks, ${fileWords(exported)}`;
  return analogResult(
    ctx,
    "tt_analog_drc",
    steps,
    passed,
    exported.res.cancelled,
    headline,
    summary,
  );
}

/**
 * Magic: the analog spec's export of the top cell (`gds write ../gds/<top>.gds` and `lef write
 * ../lef/<top>.lef -pinonly`), run in the Magic directory; /chip-art runs it after applying art.
 *
 * With `locking disable`, Magic 8.3.568 reads `is_locked` unset when it opens a .mag
 * (`database/DBio.c:1451`, read at 1576), and opened the top cell read-only in 12 of 20 runs
 * (~/tapeloop-live/magic-locking-2026-12-06/). A read-only top cell never becomes the edit cell
 * (`dbwind/DBWprocs.c:564-568`), and `lef write` writes the LEF's header (VERSION, BUSBITCHARS,
 * DIVIDERCHAR) only for the edit cell (`lef/lefCmd.c:442-443`), so the export's LEF lost its header
 * in those runs. Making the top cell writeable and loading it again makes it the edit cell every
 * time. Nothing here saves a .mag. Extraction and DRC do not use the edit cell: 20 extractions with
 * 12 read-only gave one netlist (ADR 0004, Amendments, 2026-12-06).
 */
const SAFE_CELL_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

function resolveInsideProject(root: string, relPath: string): string | undefined {
  if (!relPath || relPath.includes("\0")) return undefined;
  const realRoot = (() => {
    try {
      return realpathSync(root);
    } catch {
      return absolutePath(root);
    }
  })();
  const candidate = resolve(root, relPath);
  const check = (() => {
    try {
      return existsSync(candidate) ? realpathSync(candidate) : candidate;
    } catch {
      return candidate;
    }
  })();
  const rel = relative(realRoot, check);
  if (rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return undefined;
  return candidate;
}

export function magicExportTcl(top: string): string {
  if (!SAFE_CELL_NAME.test(top)) {
    throw new Error(`Invalid top cell name for Magic export: "${top}"`);
  }
  return [
    "# Written by TapeLoop: the analog spec's export of the top cell.",
    "crashbackups disable",
    "locking disable",
    `load ${top}`,
    `cellname writeable ${top} true`,
    `load ${top}`,
    `gds write ../gds/${top}.gds`,
    `lef write ../lef/${top}.lef -pinonly`,
    "quit -noprompt",
    "",
  ].join("\n");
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
  /** Where Magic and netgen ran. */
  runner?: string;
  result?: string;
  /** Devices match by connection but differ in a property (W, L, value): a failure. */
  propertyErrors?: boolean;
  report?: string;
  problems: CitedMessage[];
  layoutNetlist?: string;
  schematicNetlist?: string;
  /** Which schematic LVS compared with: xschem's netlist of a .sch, or a hand-written netlist. */
  schematicSource?: string;
  /** Worth knowing, nothing to account for: how xschem's LVS netlist was made. */
  notes?: string[];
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
  // Refused before any tool ran: not a result (void).
  const refuse = (message: string): ToolResult<LvsSummary> => ({
    ...fail(message),
    void: "precondition",
  });
  if (!f.top) return refuse("info.yaml has no top_module.");
  const rc = magicrc(ctx);
  if (!existsSync(rc))
    return refuse(`${rc} does not exist: the PDK is not enabled. Run tapeloop doctor.`);
  const gds = `gds/${f.top}.gds`;
  const useGds = !f.topMag;
  if (useGds && !existsSync(join(ctx.root, gds)))
    return refuse(`neither ${f.top}.mag nor ${gds} exists.`);
  const out = ctx.run.dir;

  writeFileSync(join(out, "extract.tcl"), MAGIC_EXTRACT_TCL);
  const ex = await toolStep(
    ctx,
    steps,
    "magic",
    "magic-extract",
    `Extract ${f.top} with Magic`,
    ["magic", "-dnull", "-noconsole", "-rcfile", rc, join(out, "extract.tcl")],
    {
      cwd: out,
      vars: {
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
  const given = opts.schematic ?? f.topSchematic ?? f.netlist;
  if (!given)
    return fail(
      `no schematic: no ${f.top}.sch (convention: xschem/${f.top}.sch) and no netlist/${f.top}.spice. Pass a SPICE netlist as schematic.`,
    );
  const resolvedGiven = resolveInsideProject(ctx.root, given);
  if (!resolvedGiven) return refuse(`schematic path "${given}" must stay inside the project.`);
  const source = schematicSource(ctx.root, given);
  if (given.endsWith(".sch")) {
    const cwd = f.xschemDir ? join(ctx.root, f.xschemDir) : dirname(resolvedGiven);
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
        // xschem has no --lvs_netlist option (its options.c and xschem.help at 3.4.7 and master
        // 4d38c64 list none; an unknown option is reported and ignored). The LVS mode is the Tcl
        // variable lvs_netlist, which --tcl sets "after sourcing xschemrc" (xschem.help).
        "--tcl",
        XSCHEM_LVS_TCL,
        "-o",
        out,
        "-N",
        `${f.top}.schematic.spice`,
        resolvedGiven,
      ],
      { cwd },
    );
    schematic = join(out, `${f.top}.schematic.spice`);
    if (xs.code === 127) return refuse(NO_XSCHEM_LVS);
    if (!existsSync(schematic))
      return fail(stepFailure(ctx, xs, "xschem netlisting").message, xs.cancelled);
  } else {
    schematic = resolvedGiven;
    if (!existsSync(schematic)) return refuse(`${given} does not exist.`);
  }
  const setup = join(
    ctx.env.pdkRoot,
    ctx.env.pdk,
    "libs.tech",
    "netgen",
    `${ctx.env.pdk}_setup.tcl`,
  );
  const report = join(out, "lvs.netgen.rpt");
  const ng = await toolStep(
    ctx,
    steps,
    "netgen",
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
    runner: `magic ${runnerOf(ctx, "magic")}, netgen ${runnerOf(ctx, "netgen")}`,
    ...(r.result ? { result: r.result } : {}),
    ...(r.propertyErrors ? { propertyErrors: true } : {}),
    report: rel,
    problems: r.problems.slice(0, 15).map((p) => ({ message: p.message, at: cite(rel, p.line) })),
    layoutNetlist: projectPath(ctx.root, layout),
    schematicNetlist: projectPath(ctx.root, schematic),
    schematicSource: source,
    ...(given.endsWith(".sch") ? { notes: [XSCHEM_LVS_UNVERIFIED] } : {}),
  };
  return analogResult(
    ctx,
    "tt_analog_lvs",
    steps,
    r.matched,
    ng.cancelled,
    r.propertyErrors
      ? `LVS failed: the connections match but device properties differ (netgen: "${r.result ?? "no final result"}" with property errors; schematic: ${source})`
      : `LVS: ${r.result ?? "no final result"} (schematic: ${source})`,
    summary,
  );
}

/** One testbench's ngspice run. */
export interface TestbenchRun {
  testbench: string;
  /** The netlist ngspice ran: the testbench, or xschem's netlist of a .sch. */
  netlist: string;
  /** False when ngspice did not finish cleanly. */
  ran: boolean;
  errors: CitedMessage[];
  warnings: CitedMessage[];
  /** Every .meas result ngspice printed, by its (lower-case) name. */
  measurements: Record<string, string>;
  log?: string;
}

export interface SimSummary {
  stage: SimStage;
  passed: boolean;
  /**
   * "passed": every declared limit holds; "failed": a measurement is outside its limits or missing,
   * or ngspice failed; "not judged": no limits were declared for what ran.
   */
  verdict: SimVerdict;
  /** True when this run is the stage's evidence (all declared testbenches, `record` not false). */
  recorded: boolean;
  /** Why the run is not evidence, when it is not. */
  notRecorded?: string;
  /** Each measurement against its limits from docs/spec.md, with the row it came from. */
  judgements: Judgement[];
  /** Measurements ngspice printed that no limits row names. */
  unjudged: string[];
  testbenches: TestbenchRun[];
  /** Where ngspice ran: "local" or "container <image>". */
  runner: string;
  /**
   * The PDK's ngspice model library through TapeLoop's link (`.tapeloop/pdk/<pdk>`), project-relative.
   */
  models?: string;
  /** The line a testbench in `sim/` uses to include the models: `.lib ../.tapeloop/pdk/… tt`. */
  modelsInclude?: string;
  /** Files this run wrote into the project (sim/README.md, once). */
  wrote?: string[];
  /** When sim/README.md exists without the lines on running a testbench without TapeLoop: them. */
  docsNote?: string;
  /** Kept for the first testbench, as before. */
  netlist: string;
  errors: CitedMessage[];
  warnings: CitedMessage[];
  measurements: Record<string, string>;
  log?: string;
}

export interface AnalogSimOptions {
  stage: SimStage;
  /**
   * The testbenches to run. Omitted: every testbench declared for the stage in docs/spec.md, and
   * the run is the stage's evidence unless `record` is false.
   */
  testbench?: string;
  /** Judge a named testbench (a shrunk copy) against this declared testbench's limits. */
  limitsFrom?: string;
  /** Whether a run of the declared testbenches records the stage (default true). */
  record?: boolean;
}

/** Which testbenches a call runs, which limits judge them, and whether it is stage evidence. */
export interface SimPlan {
  testbenches: string[];
  rows: LimitRow[];
  record: boolean;
  /** Why the run records nothing, when it does not. */
  notRecorded?: string;
  /** Set when the call cannot run at all: what is wrong and what to do. */
  blocked?: string;
}

/**
 * Plans a tt_analog_sim call from docs/spec.md's limits table (ADR 0004, Amendments, 2026-11-25).
 * Only a run of every testbench declared for the stage records evidence; a named testbench is a
 * narrowed run, like tt_test with `tests`, and records nothing.
 */
export function planAnalogSim(root: string, opts: AnalogSimOptions): SimPlan {
  const specPath = join(root, SPEC_PATH);
  const limits = existsSync(specPath)
    ? parseSimLimits(readFileSync(specPath, "utf8"))
    : { table: false, rows: [], problems: [] };
  const forStage = limits.rows.filter((r) => r.stage === opts.stage);
  const tb = opts.testbench?.replace(/^@/, "").replace(/^\.\//, "");
  if (tb) {
    const from = opts.limitsFrom?.replace(/^@/, "").replace(/^\.\//, "");
    const rows = forStage.filter((r) => r.testbench === (from ?? tb));
    if (from && rows.length === 0) {
      return {
        testbenches: [tb],
        rows: [],
        record: false,
        blocked: `${from} has no limits declared for ${opts.stage} in ${SPEC_PATH}, so limitsFrom cannot judge ${tb} against it.`,
      };
    }
    const declared = new Set(forStage.map((r) => r.testbench));
    return {
      testbenches: [tb],
      rows: rows.map((r) => ({ ...r, testbench: tb })),
      record: false,
      notRecorded: declared.has(tb)
        ? "a named testbench is a narrowed run; run without `testbench` to record the stage"
        : // With nothing declared for the stage, say what to add, as a full run would.
          `${tb} is not declared for ${opts.stage} in ${SPEC_PATH}${
            forStage.length === 0 && limits.problems.length === 0
              ? `. ${nothingDeclared(opts.stage)}`
              : ""
          }`,
    };
  }
  if (limits.problems.length > 0) {
    return {
      testbenches: [],
      rows: [],
      record: false,
      blocked: `The limits table in ${SPEC_PATH} has problems, so the declared testbenches are not certain: ${limits.problems
        .map((p) => `${p.line ? `line ${p.line}: ` : ""}${p.message}`)
        .join(" ")}`,
    };
  }
  const testbenches = [...new Set(forStage.map((r) => r.testbench))];
  if (testbenches.length === 0) {
    return { testbenches: [], rows: [], record: false, blocked: nothingDeclared(opts.stage) };
  }
  const record = opts.record !== false;
  return {
    testbenches,
    rows: forStage,
    record,
    ...(record ? {} : { notRecorded: "record is false" }),
  };
}

function nothingDeclared(stage: SimStage): string {
  return nothingDeclaredMessage(stage);
}

/**
 * `.tapeloop/pdk/<pdk>`: a link TapeLoop keeps to the pinned PDK, in a git-ignored directory, so a
 * testbench includes the models by a relative path that holds on any machine and in the analog
 * image (home is mounted at the same path). ngspice expands no environment variables in `.lib`, and
 * joins a relative name to the including file's directory, so `sourcepath` never applies to it.
 * The link follows a PDK pin change on the next run. Returns its project-relative path, or
 * undefined when the PDK is not there or something other than TapeLoop's link is in the way.
 */
export function linkPdk(root: string, pdkRoot: string, pdk: string): string | undefined {
  const target = join(pdkRoot, pdk);
  if (!existsSync(target)) return undefined;
  const link = join(ensureIgnoredDir(root, "pdk"), pdk);
  try {
    const st = lstatSync(link);
    if (!st.isSymbolicLink()) return undefined;
    const normLink = readlinkSync(link).replace(/[\\/]+$/, "");
    const normTarget = target.replace(/[\\/]+$/, "");
    if (normLink === normTarget) return relative(root, link).replace(/\\/g, "/");
    rmSync(link, { recursive: true, force: true });
  } catch {
    // No link yet.
  }
  symlinkSync(target, link, process.platform === "win32" ? "junction" : "dir");
  return relative(root, link).replace(/\\/g, "/");
}

/**
 * How to run a testbench without TapeLoop, in two lines, for the project's own docs: the
 * testbenches include the models through `.tapeloop/pdk/<pdk>`. Written to `sim/README.md` when
 * that file does not exist; an existing file is never edited (the tdd skill adds the lines).
 */
export function runWithoutTapeloop(pdk: string): string {
  return [
    `Testbenches include the ${pdk} models through \`.tapeloop/pdk/${pdk}\`, a link TapeLoop keeps to its pinned PDK (it is git-ignored and TapeLoop recreates it).`,
    `To run one without TapeLoop: \`mkdir -p .tapeloop/pdk && ln -sfn "$PDK_ROOT/${pdk}" .tapeloop/pdk/${pdk} && cp "$PDK_ROOT/${pdk}/libs.tech/ngspice/spinit" sim/.spiceinit\`, then \`cd sim && ngspice -b <testbench>.spice\`.`,
  ].join("\n");
}

/** Writes `sim/README.md` with runWithoutTapeloop when `sim/` exists and has no README. */
export function ensureSimReadme(root: string, pdk: string): string | undefined {
  const dir = join(root, "sim");
  const file = join(dir, "README.md");
  if (!existsSync(dir) || existsSync(file)) return undefined;
  writeFileSync(file, `# Testbenches\n\n${runWithoutTapeloop(pdk)}\n`);
  return "sim/README.md";
}

/**
 * The PDK's ngspice settings: open_pdks ships `libs.tech/ngspice/spinit`, meant to be used as a
 * `.spiceinit`. TapeLoop copies it into the run directory and points ngspice there with
 * SPICE_USERINIT_DIR, unless the testbench's directory has its own `.spiceinit`.
 */
function spiceInit(ctx: ToolContext, tbDir: string): Record<string, string> {
  if (existsSync(join(tbDir, ".spiceinit"))) return {};
  const spinit = join(ctx.env.pdkRoot, ctx.env.pdk, "libs.tech", "ngspice", "spinit");
  if (!existsSync(spinit)) return {};
  copyFileSync(spinit, join(ctx.run.dir, ".spiceinit"));
  return { SPICE_USERINIT_DIR: ctx.run.dir };
}

async function runTestbench(
  ctx: ToolContext,
  steps: StepRecord[],
  tb: string,
  index: number,
): Promise<TestbenchRun & { cancelled: boolean }> {
  const failed = (message: string, cancelled = false) => ({
    testbench: tb,
    netlist: tb,
    ran: false,
    errors: [{ message }],
    warnings: [],
    measurements: {},
    cancelled,
  });
  const resolvedTb = resolveInsideProject(ctx.root, tb);
  if (!resolvedTb) return failed(`testbench path "${tb}" must stay inside the project.`);
  if (!existsSync(resolvedTb)) return failed(`${tb} does not exist.`);
  let netlist = resolvedTb;
  if (tb.endsWith(".sch")) {
    const f = analogFiles(ctx.root);
    const name = `${basename(tb, ".sch")}.spice`;
    const xs = await step(
      ctx,
      steps,
      "xschem-netlist",
      `Netlist ${tb} with xschem`,
      ["xschem", "-n", "-s", "-q", "-x", "-o", ctx.run.dir, "-N", name, resolvedTb],
      { cwd: f.xschemDir ? join(ctx.root, f.xschemDir) : dirname(resolvedTb) },
    );
    netlist = join(ctx.run.dir, name);
    if (xs.code === 127) return failed(NO_XSCHEM_SIM);
    if (!existsSync(netlist))
      return failed(stepFailure(ctx, xs, "xschem netlisting").message, xs.cancelled);
  }
  const tbDir = dirname(resolvedTb);
  const log = join(ctx.run.dir, index === 0 ? "ngspice.log" : `ngspice-${index + 1}.log`);
  const res = await toolStep(
    ctx,
    steps,
    "ngspice",
    "ngspice",
    `ngspice ${basename(netlist)}`,
    ["ngspice", "-b", "-o", log, netlist],
    {
      cwd: tbDir,
      vars: spiceInit(ctx, tbDir),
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
  const ran = res.code === 0 && r.errors.length === 0;
  const errors: CitedMessage[] = r.errors
    .slice(0, 10)
    .map((e) => ({ message: e.message, at: cite(rel, e.line) }));
  if (!ran && errors.length === 0) errors.push(stepFailure(ctx, res, "ngspice"));
  return {
    testbench: tb,
    netlist: projectPath(ctx.root, netlist),
    ran,
    errors,
    warnings: r.warnings.slice(0, 10).map((e) => ({ message: e.message, at: cite(rel, e.line) })),
    measurements: r.measurements,
    log: rel,
    cancelled: res.cancelled,
  };
}

function limitText(j: Judgement): string {
  const unit = j.unit ? ` ${j.unit}` : "";
  if (j.min !== undefined && j.max !== undefined) return `${j.min} to ${j.max}${unit}`;
  if (j.min !== undefined) return `at least ${j.min}${unit}`;
  if (j.max !== undefined) return `at most ${j.max}${unit}`;
  return "no limits";
}

/**
 * tt_analog_sim: ngspice in batch mode on each planned testbench (a .sch is netlisted with xschem
 * first), every measurement judged against its declared limits.
 */
export async function analogSim(
  ctx: ToolContext,
  opts: AnalogSimOptions,
  plan: SimPlan = planAnalogSim(ctx.root, opts),
): Promise<ToolResult<SimSummary>> {
  const steps: StepRecord[] = [];
  const link = linkPdk(ctx.root, ctx.env.pdkRoot, ctx.env.pdk);
  const readme = link ? ensureSimReadme(ctx.root, ctx.env.pdk) : undefined;
  const readmePath = join(ctx.root, "sim", "README.md");
  const docsNote =
    link &&
    !readme &&
    existsSync(readmePath) &&
    !readFileSync(readmePath, "utf8").includes(".tapeloop/pdk")
      ? `sim/README.md does not say how to run a testbench without TapeLoop. Add these two lines:\n${runWithoutTapeloop(ctx.env.pdk)}`
      : undefined;
  const lib = join(ctx.env.pdkRoot, ctx.env.pdk, "libs.tech", "ngspice", "sky130.lib.spice");
  const models =
    link && existsSync(lib)
      ? join(link, "libs.tech", "ngspice", "sky130.lib.spice").replace(/\\/g, "/")
      : undefined;
  const tbDir = dirname(plan.testbenches[0] ?? "sim/tb.spice");
  const base = {
    stage: opts.stage,
    recorded: plan.record,
    ...(plan.notRecorded ? { notRecorded: plan.notRecorded } : {}),
    runner: runnerOf(ctx, "ngspice"),
    ...(models
      ? { models, modelsInclude: `.lib ${relative(tbDir, models).replace(/\\/g, "/")} tt` }
      : {}),
    ...(readme ? { wrote: [`${readme}: how to run a testbench without TapeLoop`] } : {}),
    ...(docsNote ? { docsNote } : {}),
  };
  if (plan.blocked) {
    return analogResult(ctx, "tt_analog_sim", steps, false, false, plan.blocked, {
      ...base,
      recorded: false,
      passed: false,
      verdict: "not judged",
      judgements: [],
      unjudged: [],
      testbenches: [],
      netlist: opts.testbench ?? "",
      errors: [{ message: plan.blocked }],
      warnings: [],
      measurements: {},
    });
  }
  const runs: TestbenchRun[] = [];
  let cancelled = false;
  for (const [i, tb] of plan.testbenches.entries()) {
    const r = await runTestbench(ctx, steps, tb, i);
    const { cancelled: c, ...run } = r;
    runs.push(run);
    if (c) {
      cancelled = true;
      break;
    }
  }
  const judgements: Judgement[] = [];
  for (const row of plan.rows) {
    const run = runs.find((r) => r.testbench === row.testbench);
    if (run) judgements.push(judgeRow(row, run.measurements));
  }
  const named = new Set(plan.rows.map((r) => `${r.testbench}\0${r.measurement.toLowerCase()}`));
  const unjudged = runs.flatMap((r) =>
    Object.keys(r.measurements)
      .filter((m) => !named.has(`${r.testbench}\0${m.toLowerCase()}`))
      .map((m) => (runs.length > 1 ? `${r.testbench}: ${m}` : m)),
  );
  const allRan = runs.length === plan.testbenches.length && runs.every((r) => r.ran);
  const verdict: SimVerdict = allRan ? overallVerdict(judgements) : "failed";
  const passed = verdict === "passed";
  const first = runs[0];
  const summary: SimSummary = {
    ...base,
    passed,
    verdict,
    judgements,
    unjudged,
    testbenches: runs,
    netlist: first?.netlist ?? "",
    errors: runs.flatMap((r) => r.errors).slice(0, 10),
    warnings: runs.flatMap((r) => r.warnings).slice(0, 10),
    measurements: first?.measurements ?? {},
    ...(first?.log ? { log: first.log } : {}),
  };
  const what =
    plan.testbenches.length === 1 ? plan.testbenches[0] : `${plan.testbenches.length} testbenches`;
  let headline: string;
  if (!allRan) {
    headline = `${opts.stage} failed: ${summary.errors[0]?.message ?? "ngspice did not finish"}`;
  } else if (verdict === "failed") {
    const bad = judgements.filter((j) => j.verdict === "outside" || j.verdict === "missing");
    headline = `${opts.stage} failed: ${bad
      .slice(0, 3)
      .map((j) =>
        j.verdict === "missing"
          ? `${j.measurement} was not measured`
          : `${j.measurement} = ${j.printed} outside ${limitText(j)}`,
      )
      .join("; ")}${bad.length > 3 ? `; ${bad.length - 3} more` : ""}`;
  } else if (verdict === "passed") {
    headline = `${opts.stage} passed: ${judgements.length} measurement${judgements.length === 1 ? "" : "s"} inside ${SPEC_PATH}'s limits (${what})`;
  } else {
    const open = judgements.filter((j) => j.verdict === "not judged").map((j) => j.measurement);
    headline = `${opts.stage} ran, not judged: ${
      plan.rows.length === 0
        ? `no limits declared for ${what} in ${SPEC_PATH}`
        : `${open.join(", ")} ${open.length === 1 ? "has" : "have"} no limits in ${SPEC_PATH}`
    }`;
  }
  if (!plan.record && plan.notRecorded) headline += ` (not recorded: ${plan.notRecorded})`;
  const result = analogResult(ctx, "tt_analog_sim", steps, passed, cancelled, headline, summary);
  return allRan && verdict === "not judged" && !cancelled ? { ...result, unjudged: true } : result;
}
