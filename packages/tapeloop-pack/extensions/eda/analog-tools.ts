// The analog template's agent tools: tt_analog_check (the spec's mechanical rules, evidence for the
// export stage), and wrappers for Magic DRC, Magic + netgen LVS and ngspice simulation. TapeLoop
// detects these tools and never installs them.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import {
  type AnalogSimOptions,
  analogCheck,
  analogDrc,
  analogLvs,
  analogSim,
  planAnalogSim,
  type SimStage,
  type ToolResult,
} from "@tapeloop/shared";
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
    description: `Runs Magic DRC (style drc(full), Euclidean) on the top cell with the PDK's magicrc: mag/<top>.mag, then the exported gds/<top>.gds that CI's precheck checks, read as precheck reads it (a shape Magic cannot read fails it, as in CI); without a .mag, the GDS alone. Passes only when every file it read is clean; its summary says when there is no export yet or the export is older than a .mag. A local pre-flight; CI's precheck repeats Magic and KLayout DRC. Records the drc stage. ${LOGS}`,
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
    description: `Runs ngspice in batch mode and judges each .meas result against its limits, which are declared once in docs/spec.md's Verification section as a table | Testbench | Stage | Measurement | Min | Max | Unit | (testbenches hold .meas names, never limits). Limits are inclusive. Without testbench: runs every testbench declared for the stage and records the stage: passed only when every measurement is inside its limits, failed when one is outside or missing, "ran, not judged" (not passed) when no limits are declared. With testbench: runs that one file (.spice/.cir/.sp, or an xschem .sch netlisted first) and records nothing, judged against its declared rows or limitsFrom's. record: false runs the declared set without recording. ngspice runs locally when installed, else in TapeLoop's analog image. Testbenches include the PDK models with the summary's modelsInclude line, through the .tapeloop/pdk link TapeLoop keeps (ngspice expands no environment variables in .lib). ${LOGS}`,
    promptSnippet:
      "Simulate the declared analog testbenches with ngspice and judge them against the spec's limits",
    promptGuidelines: [
      "Use tt_analog_sim without testbench for stage evidence; name a testbench (or pass record: false) for diagnosis and throwaway testbenches, which record nothing.",
    ],
    parameters: Type.Object({
      testbench: Type.Optional(
        Type.String({
          description:
            "One project-relative testbench to run without recording (.sch, .spice, .cir or .sp). Omit to run every testbench declared for the stage in docs/spec.md.",
        }),
      ),
      stage: Type.Optional(
        Type.Unsafe<"simulation" | "post-layout-sim">({
          type: "string",
          enum: ["simulation", "post-layout-sim"],
          description: "Which stage's declared testbenches and limits apply (default simulation)",
        }),
      ),
      limitsFrom: Type.Optional(
        Type.String({
          description:
            "With testbench: judge it against this declared testbench's limits (for a shrunk copy).",
        }),
      ),
      record: Type.Optional(
        Type.Boolean({
          description:
            "Without testbench: false runs the declared testbenches without recording the stage (default true).",
        }),
      ),
    }),
    executionMode: "sequential",
    async execute(_id, params, signal, onUpdate, ctx) {
      const p = params as {
        testbench?: string;
        stage?: SimStage;
        limitsFrom?: string;
        record?: boolean;
      };
      const opts = {
        stage: p.stage ?? "simulation",
        ...(p.testbench ? { testbench: p.testbench } : {}),
        ...(p.limitsFrom ? { limitsFrom: p.limitsFrom } : {}),
        ...(p.record === undefined ? {} : { record: p.record }),
      } satisfies AnalogSimOptions;
      const identity = deps.model.status(ctx.cwd).identity;
      const plan = planAnalogSim(identity.root, opts);
      // Nothing to run (nothing declared, or a table with problems): say what to add before any
      // tool setup is offered.
      if (plan.blocked && identity.template?.kind === "analog") {
        return {
          content: [{ type: "text" as const, text: plan.blocked }],
          details: { tool: "tt_analog_sim", status: "blocked" as const, headline: plan.blocked },
          isError: true,
        };
      }
      return runChipTool(
        {
          name: "tt_analog_sim",
          // Only a run of every declared testbench is stage evidence (ADR 0004, Amendments).
          ...(plan.record && !plan.blocked ? { stage: opts.stage } : {}),
          kind: "analog",
          run: (tctx) => analogSim(tctx, opts, plan),
        },
        deps,
        ctx,
        signal,
        onUpdate,
      );
    },
  });
}
