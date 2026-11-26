// The digital templates' agent tools: tt_lint, tt_test, tt_harden, tt_gl_test, tt_render, tt_view
// and tt_docs_check. Each wraps the commands in https://tinytapeout.com/guides/local-hardening/
// (or Tiny Tapeout's docs action) through runChipTool.
import { spawn } from "node:child_process";
import { existsSync, openSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import {
  badTestNames,
  createRunDir,
  defaultRunner,
  docsCheck,
  docsWorkflowPdk,
  glTest,
  harden,
  librelaneImage,
  lint,
  type RenderSummary,
  render,
  rtlTest,
  stopProjectContainers,
  synth,
  type TestOptions,
  type ToolContext,
  toolEnv,
  topModule,
} from "@tapeloop/shared";
import { Type } from "typebox";
import type { ChipToolDeps, ChipToolDetails } from "./run-tool.ts";
import { runChipTool } from "./run-tool.ts";

const NO_PARAMS = Type.Object({});

/** tt_test and tt_gl_test: a narrowed run, and VCD waves for tt_wave (ADR 0004, Amendments). */
const TEST_PARAMS = Type.Object({
  tests: Type.Optional(
    Type.Array(Type.String(), {
      description:
        "Run only these cocotb tests, by function name. Such a run is a diagnosis and records no stage evidence; run without tests to record the stage.",
    }),
  ),
  waves: Type.Optional(
    Type.Literal("vcd", {
      description:
        "Dump VCD instead of the template's FST, so tt_wave can read it. The dump is also kept in the run directory.",
    }),
  ),
});

function testOptions(params: { tests?: string[]; waves?: "vcd" }): TestOptions {
  const bad = badTestNames(params.tests ?? []);
  if (bad.length > 0) {
    throw new Error(
      `Not a cocotb test function name: ${bad.join(", ")}. Give names such as test_project.`,
    );
  }
  return {
    ...(params.tests && params.tests.length > 0 ? { tests: params.tests } : {}),
    ...(params.waves ? { waves: params.waves } : {}),
  };
}

const stopContainers = async (tctx: ToolContext) => {
  if (tctx.env.librelane)
    await stopProjectContainers(tctx.root, librelaneImage(tctx.env.librelane), defaultRunner);
};

const LONG_RUN =
  "It streams progress, can be cancelled, writes full logs to .tapeloop/runs/<timestamp>-<tool>/ and returns a short JSON summary whose items cite a log path and line. Read the cited lines with the read tool rather than whole logs.";

export function registerDigitalTools(pi: ExtensionAPI, deps: ChipToolDeps): void {
  pi.registerTool({
    name: "tt_harden",
    label: "Harden (LibreLane)",
    description: `Hardens the digital Tiny Tapeout project to GDS locally, as the guide does: tt_tool.py --create-user-config, --harden (LibreLane in Docker) and --print-warnings. Takes several minutes. Records the harden stage. The summary gives utilisation, cell count, worst setup and hold slack, Magic/KLayout/router DRC counts, LVS errors and the top warnings. ${LONG_RUN}`,
    promptSnippet:
      "Harden the digital Tiny Tapeout project to GDS with LibreLane and summarise the reports",
    promptGuidelines: [
      "Use tt_harden after RTL changes pass tt_test; it takes minutes, so do not call it for every small edit.",
      "When tt_harden or another tt_ tool fails, read only the cited log lines, not whole logs.",
    ],
    parameters: NO_PARAMS,
    executionMode: "sequential",
    async execute(_id, _params, signal, onUpdate, ctx) {
      return runChipTool(
        {
          name: "tt_harden",
          stage: "harden",
          kind: "digital",
          run: harden,
          onCancel: stopContainers,
        },
        deps,
        ctx,
        signal,
        onUpdate,
      );
    },
  });

  pi.registerTool({
    name: "tt_lint",
    label: "Lint (Verilator)",
    description: `Runs the Verilator lint that hardening starts with (LibreLane up to Checker.LintWarnings, in runs/lint/), without hardening. Reports errors and warnings with file and line. Records no stage. ${LONG_RUN}`,
    promptSnippet: "Lint the project's Verilog with the same Verilator setup hardening uses",
    parameters: NO_PARAMS,
    executionMode: "sequential",
    async execute(_id, _params, signal, onUpdate, ctx) {
      return runChipTool(
        { name: "tt_lint", kind: "digital", run: lint, onCancel: stopContainers },
        deps,
        ctx,
        signal,
        onUpdate,
      );
    },
  });

  pi.registerTool({
    name: "tt_synth",
    label: "Synthesis only (Yosys)",
    description: `Synthesises the digital project without hardening (LibreLane up to Yosys.Synthesis, in runs/synth/), to estimate area before choosing a tile size. Reports cell count, cell area, the most-used cells, and the cell area as a share of the die for the current tile size and each size the template offers. Records no stage: a harden adds buffers, the clock tree and other cells, so the harden's utilisation is the measurement. ${LONG_RUN}`,
    promptSnippet: "Synthesise the Verilog only, to estimate cell area against each tile size",
    parameters: NO_PARAMS,
    executionMode: "sequential",
    async execute(_id, _params, signal, onUpdate, ctx) {
      return runChipTool(
        { name: "tt_synth", kind: "digital", run: synth, onCancel: stopContainers },
        deps,
        ctx,
        signal,
        onUpdate,
      );
    },
  });

  pi.registerTool({
    name: "tt_test",
    label: "RTL test (cocotb)",
    description: `Runs the project's RTL cocotb tests: cd test && make -B, in TapeLoop's cocotb environment for test/requirements.txt. Passes only when results.xml shows every test passed. Records the rtl-test stage, unless tests names a subset. waves: "vcd" dumps VCD for tt_wave. ${LONG_RUN}`,
    promptSnippet: "Run the project's RTL cocotb tests",
    promptGuidelines: ["Use tt_test after changing src/ or test/, before tt_harden."],
    parameters: TEST_PARAMS,
    executionMode: "sequential",
    async execute(_id, params, signal, onUpdate, ctx) {
      const opts = testOptions(params);
      return runChipTool(
        {
          name: "tt_test",
          ...(opts.tests ? {} : { stage: "rtl-test" }),
          kind: "digital",
          simulation: true,
          run: (tctx) => rtlTest(tctx, opts),
        },
        deps,
        ctx,
        signal,
        onUpdate,
      );
    },
  });

  pi.registerTool({
    name: "tt_gl_test",
    label: "Gate-level test",
    description: `Runs the testbench against the hardened gate-level netlist: copies the netlist from the last harden to test/gate_level_netlist.v and runs make -B GATES=yes. Needs a passing tt_harden. Records the gl-test stage, unless tests names a subset. waves: "vcd" dumps VCD for tt_wave. ${LONG_RUN}`,
    promptSnippet: "Run the testbench on the hardened gate-level netlist",
    parameters: TEST_PARAMS,
    executionMode: "sequential",
    async execute(_id, params, signal, onUpdate, ctx) {
      const opts = testOptions(params);
      return runChipTool(
        {
          name: "tt_gl_test",
          ...(opts.tests ? {} : { stage: "gl-test" }),
          kind: "digital",
          simulation: true,
          run: (tctx) => glTest(tctx, opts),
        },
        deps,
        ctx,
        signal,
        onUpdate,
      );
    },
  });

  pi.registerTool({
    name: "tt_docs_check",
    label: "Docs check",
    description: `Runs Tiny Tapeout's own docs check (tt_tool.py --check-docs, as the template's docs workflow does). It checks info.yaml, docs/info.md and that the sources declare the top module. Its result is the evidence for the docs stage. ${LONG_RUN}`,
    promptSnippet: "Run Tiny Tapeout's docs check on info.yaml and docs/info.md",
    parameters: NO_PARAMS,
    async execute(_id, _params, signal, onUpdate, ctx) {
      return runChipTool(
        {
          name: "tt_docs_check",
          stage: "docs",
          kind: "digital",
          run: (tctx) => docsCheck(tctx, docsWorkflowPdk(tctx.root)),
        },
        deps,
        ctx,
        signal,
        onUpdate,
      );
    },
  });

  pi.registerTool({
    name: "tt_render",
    label: "Render layout PNG",
    description: `Renders the last harden's GDS to a PNG (tt_tool.py --create-png) in the run directory and returns the image when it is small enough. Needs rsvg-convert and pngquant. Records no stage. ${LONG_RUN}`,
    promptSnippet: "Render the hardened layout to a PNG and look at it",
    parameters: NO_PARAMS,
    async execute(_id, _params, signal, onUpdate, ctx) {
      return runChipTool<RenderSummary>(
        {
          name: "tt_render",
          kind: "digital",
          run: render,
          extraContent: (r, tctx) => {
            const s = r.summary;
            if (!s.png || (s.bytes ?? 0) > 1_500_000) return [];
            return [
              {
                type: "image",
                data: readFileSync(join(tctx.root, s.png)).toString("base64"),
                mimeType: "image/png",
              },
            ];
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
    name: "tt_view",
    label: "Open layout viewer",
    description:
      "Opens the last harden in a GUI on the user's screen: KLayout or the OpenROAD GUI. Uses a local KLayout when installed (with the PDK's layer properties). Otherwise uses tt_tool.py --open-in-klayout / --open-in-openroad, which run LibreLane's container and need an X display (Linux with DISPLAY set). Returns at once; the window stays open. Records no stage.",
    promptSnippet: "Open the hardened layout in KLayout or the OpenROAD GUI for the user",
    parameters: Type.Object({
      viewer: Type.Unsafe<"klayout" | "openroad">({
        type: "string",
        enum: ["klayout", "openroad"],
        description: "Which viewer",
      }),
    }),
    async execute(_id, params, _signal, _onUpdate, ctx) {
      const details = (status: ChipToolDetails["status"], headline: string): ChipToolDetails => ({
        tool: "tt_view",
        status,
        headline,
      });
      const st = deps.model.status(ctx.cwd);
      const t = st.identity.template;
      if (t?.kind !== "digital") {
        return {
          content: [{ type: "text", text: "tt_view needs a digital TapeLoop project." }],
          details: details("blocked", "not a digital project"),
          isError: true,
        };
      }
      const root = st.identity.root;
      const top = topModule(root);
      const gds = top ? join(root, "runs", "wokwi", "final", "gds", `${top}.gds`) : undefined;
      if (!gds || !existsSync(gds)) {
        return {
          content: [
            {
              type: "text",
              text: "No hardened GDS yet (runs/wokwi/final/gds/). Run tt_harden first.",
            },
          ],
          details: details("blocked", "no GDS"),
          isError: true,
        };
      }
      const env = deps.env ? deps.env(t) : toolEnv(t.pin);
      const run = createRunDir(root, "view");
      const log = openSync(join(run.dir, "viewer.log"), "a");
      const launch = (cmd: string, args: string[]) => {
        const child = spawn(cmd, args, {
          cwd: root,
          env: env.env,
          detached: true,
          stdio: ["ignore", log, log],
        });
        child.on("error", () => undefined);
        child.unref();
        return `${cmd} ${args.join(" ")}`;
      };
      const local =
        params.viewer === "klayout"
          ? (await defaultRunner("klayout", ["-v"], { cwd: root, timeoutMs: 10_000 })).code !== 127
          : false;
      if (local) {
        const techDir = join(env.pdkRoot, env.pdk, "libs.tech", "klayout", "tech");
        const lyp = existsSync(techDir)
          ? readdirSync(techDir).find((f) => f.endsWith(".lyp"))
          : undefined;
        const cmd = launch("klayout", [...(lyp ? ["-l", join(techDir, lyp)] : []), gds]);
        return {
          content: [{ type: "text", text: `Opened KLayout on the user's screen: ${cmd}` }],
          details: details("passed", "opened KLayout"),
        };
      }
      if (process.platform === "linux" && process.env.DISPLAY) {
        const flag = params.viewer === "klayout" ? "--open-in-klayout" : "--open-in-openroad";
        const cmd = launch(env.python, [join(root, "tt", "tt_tool.py"), "--pdk", env.pdk, flag]);
        return {
          content: [
            {
              type: "text",
              text: `Started ${params.viewer} through LibreLane's container: ${cmd}. If no window appears, see ${run.rel}/viewer.log (the guide suggests xhost +local:docker).`,
            },
          ],
          details: details("passed", `started ${params.viewer}`),
        };
      }
      const why =
        params.viewer === "klayout"
          ? "KLayout is not installed locally, and LibreLane's container gets a display only on Linux with DISPLAY set (librelane/container.py, gui_args)."
          : "The OpenROAD GUI runs in LibreLane's container, which gets a display only on Linux with DISPLAY set (librelane/container.py, gui_args).";
      return {
        content: [
          {
            type: "text",
            text: `${why} Use tt_render for a PNG, or install KLayout and call tt_view with viewer "klayout". GDS: ${gds.slice(root.length + 1)}`,
          },
        ],
        details: details("blocked", "no display"),
        isError: true,
      };
    },
  });
}
