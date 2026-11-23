// The analog template's agent tools: tt_analog_check (the spec's mechanical rules, evidence for the
// export stage), and wrappers for Magic DRC, Magic + netgen LVS and ngspice simulation. TapeLoop
// detects these tools and never installs them.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { analogCheck, analogDrc, analogLvs, analogSim, type ToolResult } from "@tapeloop/shared";
import { Type } from "typebox";
import type { ChipToolDeps } from "./run-tool.ts";
import { runChipTool } from "./run-tool.ts";

const LOGS =
  "Writes full logs to .tapeloop/runs/<timestamp>-<tool>/ and returns a short JSON summary whose items cite a log path and line.";

export function registerAnalogTools(pi: ExtensionAPI, deps: ChipToolDeps): void {
  pi.registerTool({
    name: "tt_analog_check",
    label: "Analog spec check",
    description: `Checks the analog project against every rule of tinytapeout.com/specs/analog that can be checked from the files: info.yaml (tiles, analog_pins, ua pins), gds/<top>.gds and lef/<top>.lef named after top_module, the src/project.v stub, the GDS top cell, no metal 5, every pin's layer and position against tt-support-tools' DEF template, and the VGND/VDPWR/VAPWR met4 stripe rules. Returns a checklist of the rules a person must confirm. Records the export stage. ${LOGS}`,
    promptSnippet: "Check the analog layout files against the Tiny Tapeout analog spec",
    promptGuidelines: [
      "Use tt_analog_check after exporting gds/ and lef/ from Magic, and show the user its checklist items: TapeLoop cannot check them.",
    ],
    parameters: Type.Object({}),
    async execute(_id, _params, signal, onUpdate, ctx) {
      return runChipTool(
        {
          name: "tt_analog_check",
          stage: "export",
          kind: "analog",
          run: async (tctx) => {
            const summary = analogCheck(tctx.root, {
              pdk: tctx.env.pdk,
              pdkRoot: tctx.env.pdkRoot,
              tiles: tctx.template.tiles.allowed,
              template: tctx.template,
            });
            const result: ToolResult<typeof summary> = {
              tool: "tt_analog_check",
              passed: summary.passed,
              cancelled: false,
              headline: summary.passed
                ? `analog check passed (${summary.checked.length} rule groups; ${summary.checklist.length} checklist items for you)`
                : `analog check failed: ${summary.errors.length} problem${summary.errors.length === 1 ? "" : "s"}: ${summary.errors[0]?.message ?? ""}`,
              command: "tt_analog_check",
              log: tctx.run.rel,
              exitCode: summary.passed ? 0 : 1,
              steps: [],
              summary,
            };
            return result;
          },
        },
        deps,
        ctx,
        signal,
        onUpdate,
      );
    },
  });

  pi.registerTool({
    name: "tt_analog_drc",
    label: "Analog DRC (Magic)",
    description: `Runs Magic DRC (style drc(full), Euclidean) on the top cell with the PDK's magicrc: mag/<top>.mag when it exists, else gds/<top>.gds. A local pre-flight; CI's precheck repeats Magic and KLayout DRC. Records the drc stage. ${LOGS}`,
    promptSnippet: "Run Magic DRC on the analog top cell",
    parameters: Type.Object({}),
    executionMode: "sequential",
    async execute(_id, _params, signal, onUpdate, ctx) {
      return runChipTool(
        { name: "tt_analog_drc", stage: "drc", kind: "analog", run: analogDrc },
        deps,
        ctx,
        signal,
        onUpdate,
      );
    },
  });

  pi.registerTool({
    name: "tt_analog_lvs",
    label: "Analog LVS (netgen)",
    description: `Extracts the top cell with Magic, netlists the schematic with xschem (default: the top module's .sch, by convention xschem/<top>.sch) or takes a SPICE netlist, and compares them with netgen and the PDK's setup file. Records the lvs stage. ${LOGS}`,
    promptSnippet: "Run LVS on the analog top cell against its schematic",
    parameters: Type.Object({
      schematic: Type.Optional(
        Type.String({
          description:
            "Project-relative .sch or SPICE netlist for the top cell. Default: the top module's .sch.",
        }),
      ),
    }),
    executionMode: "sequential",
    async execute(_id, params, signal, onUpdate, ctx) {
      const p = params as { schematic?: string };
      return runChipTool(
        {
          name: "tt_analog_lvs",
          stage: "lvs",
          kind: "analog",
          run: (tctx) =>
            analogLvs(tctx, p.schematic ? { schematic: p.schematic.replace(/^@/, "") } : {}),
        },
        deps,
        ctx,
        signal,
        onUpdate,
      );
    },
  });

  pi.registerTool({
    name: "tt_analog_sim",
    label: "Analog simulation (ngspice)",
    description: `Runs ngspice in batch mode on a testbench: a .spice/.cir file (by convention in sim/) or an xschem .sch, which is netlisted first. stage "simulation" records the simulation stage; "post-layout-sim" records post-layout simulation, for a testbench that uses the extracted netlist. Reports errors, warnings and .meas results. ${LOGS}`,
    promptSnippet: "Simulate an analog testbench with ngspice",
    parameters: Type.Object({
      testbench: Type.String({
        description: "Project-relative testbench: .sch, .spice, .cir or .sp",
      }),
      stage: Type.Optional(
        Type.Unsafe<"simulation" | "post-layout-sim">({
          type: "string",
          enum: ["simulation", "post-layout-sim"],
          description: "Which stage this run is evidence for (default simulation)",
        }),
      ),
    }),
    executionMode: "sequential",
    async execute(_id, params, signal, onUpdate, ctx) {
      const p = params as { testbench: string; stage?: "simulation" | "post-layout-sim" };
      const stage = p.stage ?? "simulation";
      return runChipTool(
        {
          name: "tt_analog_sim",
          stage,
          kind: "analog",
          run: (tctx) => analogSim(tctx, { testbench: p.testbench, stage }),
        },
        deps,
        ctx,
        signal,
        onUpdate,
      );
    },
  });
}
