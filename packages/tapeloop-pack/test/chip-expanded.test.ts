// biome-ignore-all lint/suspicious/noControlCharactersInRegex: these tests match terminal escape sequences.
// Every chip tool's expanded view in a narrow terminal (extensions/ui/renderers.ts): a line too
// wide continues under its own indent, never wider than the terminal, breaking between fields
// before it breaks inside one. Snapshots at 60 and 50 columns, drawn with a real theme so the
// colours' escape sequences are part of what is wrapped.
import { join } from "node:path";
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { describe, expect, it } from "vitest";
import { chipRenderers, wrapIndented } from "../extensions/ui/renderers.ts";
import { loadTheme } from "../extensions/ui/themes.ts";

const ROOT = "/home/octocat/projects/tt_um_octocat_adder";
const RUN = `${ROOT}/.tapeloop/runs/2026-11-26T15-42-07-123Z`;
const at = (path: string, line: number) => ({ path, line });
const text = (t: string) => [{ type: "text" as const, text: t }];

/** One expanded result per chip tool, with the long values real runs have (paths, messages). */
const RESULTS: Record<string, { content: { type: "text"; text: string }[]; details: object }> = {
  tt_harden: {
    content: text("Harden passed."),
    details: {
      tool: "tt_harden",
      status: "passed",
      run: `${RUN}-tt_harden`,
      summary: {
        passed: true,
        utilisationPct: 47.3,
        cells: 1284,
        setupWorstSlackNs: 3.214,
        holdWorstSlackNs: 0.112,
        setupViolations: 12,
        holdViolations: 3,
        drc: { magic: 0, klayout: 0, route: 0 },
        lvsErrors: 0,
        antennaViolations: 2,
        gds: `${ROOT}/runs/wokwi/final/gds/tt_um_octocat_adder.gds`,
        gateLevelNetlist: `${ROOT}/runs/wokwi/final/pnl/tt_um_octocat_adder.pnl.v`,
        errors: [],
        warnings: [
          {
            message: "Antenna violations on 2 nets after the repair step, within the limit",
            at: at("runs/wokwi/reports/signoff/antenna.rpt", 41),
          },
        ],
      },
    },
  },
  tt_lint: {
    content: text("Lint: 1 error, 2 warnings."),
    details: {
      tool: "tt_lint",
      status: "failed",
      run: `${RUN}-tt_lint`,
      summary: {
        passed: false,
        errors: 1,
        warnings: 2,
        messages: [{ message: "x" }, { message: "y" }, { message: "z" }],
      },
    },
  },
  tt_synth: {
    content: text("Synthesis: 1284 cells."),
    details: {
      tool: "tt_synth",
      status: "ok",
      run: `${RUN}-tt_synth`,
      summary: {
        passed: true,
        design: "tt_um_octocat_adder",
        cells: 1284,
        cellArea: 8123.4,
        sequentialArea: 2210.9,
        topCells: [{ cell: "sky130_fd_sc_hd__dfrtp_1", count: 64 }],
        tiles: "1x1",
        dieArea: 17954.7,
        targetDensityPct: 60,
        bySize: [{ tiles: "1x1", dieArea: 17954.7, percent: 45.2 }],
        report: `${RUN}-tt_synth/reports/synth/1-synthesis.AREA_0.stat.rpt`,
        messages: [],
      },
    },
  },
  tt_test: {
    content: text("Tests: 3 of 4 passed."),
    details: {
      tool: "tt_test",
      status: "failed",
      run: `${RUN}-tt_test`,
      summary: {
        passed: false,
        tests: 4,
        failures: 1,
        errors: 0,
        skipped: 0,
        simulator: { mode: "docker", image: "ghcr.io/tapeloop/simulation:2026-11-25-iverilog13" },
        results: `${ROOT}/test/results.xml`,
        waveform: `${RUN}-tt_test/reports/tb.vcd`,
        failed: [
          {
            name: "test_adder_overflow",
            message: "AssertionError: expected uo_out 0x00 after 255 + 1, got 0xff at 1200 ns",
          },
        ],
      },
    },
  },
  tt_gl_test: {
    content: text("Gate-level tests: 4 of 4 passed."),
    details: {
      tool: "tt_gl_test",
      status: "passed",
      run: `${RUN}-tt_gl_test`,
      summary: {
        passed: true,
        tests: 4,
        failures: 0,
        errors: 0,
        skipped: 0,
        simulator: { mode: "local" },
        results: `${ROOT}/test/results.xml`,
        failed: [],
      },
    },
  },
  tt_render: {
    content: text("Rendered the GDS."),
    details: {
      tool: "tt_render",
      status: "passed",
      run: `${RUN}-tt_render`,
      summary: {
        passed: true,
        png: `${RUN}-tt_render/tt_um_octocat_adder.png`,
        bytes: 482113,
        problems: [],
      },
    },
  },
  tt_view: {
    content: text(
      "tt_view cannot open a window: no display.\nKLayout needs a display; run it from a desktop session, or open the GDS at runs/wokwi/final/gds/tt_um_octocat_adder.gds yourself.",
    ),
    details: { tool: "tt_view", status: "blocked", headline: "no display" },
  },
  tt_docs_check: {
    content: text("Docs: 2 errors."),
    details: {
      tool: "tt_docs_check",
      status: "failed",
      run: `${RUN}-tt_docs_check`,
      summary: { stage: "docs", passed: false, errors: [{ message: "a" }, { message: "b" }] },
    },
  },
  tt_wave: {
    content: text(
      "12 signals in test/tb.fst, 0 ns to 1.2 us:\n  tb.clk, tb.rst_n, tb.ena, tb.ui_in[7:0], tb.uio_in[7:0], tb.uo_out[7:0], tb.uio_out[7:0], tb.uio_oe[7:0], tb.user_project.count[7:0], tb.user_project.carry\n  first divergence from the expected trace: tb.uo_out[7:0] at 1200 ns (0xff, expected 0x00)",
    ),
    details: { signals: 12 },
  },
  tt_analog_check: {
    content: text("Export check passed."),
    details: {
      tool: "tt_analog_check",
      status: "passed",
      summary: {
        stage: "export",
        passed: true,
        errors: [],
        warnings: [],
        notes: [],
        checklist: ["a", "b"],
        template: `${ROOT}/tt/tech/sky130A/def/analog/tt_analog_1x2.def`,
        checked: ["gds", "lef", "verilog stub"],
      },
    },
  },
  tt_analog_drc: {
    content: text("DRC: 3 errors."),
    details: {
      tool: "tt_analog_drc",
      status: "failed",
      run: `${RUN}-tt_analog_drc`,
      summary: {
        stage: "drc",
        passed: false,
        runner: "container ghcr.io/tapeloop/analog:2026-11-25-magic-8.3.568",
        count: 3,
        rules: [{ message: "x" }],
        report: `${RUN}-tt_analog_drc/drc.rpt`,
        problems: [],
      },
    },
  },
  tt_analog_lvs: {
    content: text("LVS: property errors."),
    details: {
      tool: "tt_analog_lvs",
      status: "failed",
      run: `${RUN}-tt_analog_lvs`,
      summary: {
        stage: "lvs",
        passed: false,
        runner: "local",
        result: "Circuits match uniquely, with property errors: device sizes differ",
        propertyErrors: true,
        report: `${RUN}-tt_analog_lvs/lvs.report`,
        problems: [],
        layoutNetlist: `${RUN}-tt_analog_lvs/layout.spice`,
        schematicNetlist: `${ROOT}/netlist/tt_um_octocat_adder.spice`,
        schematicSource: "hand-written netlist",
      },
    },
  },
  tt_analog_sim: {
    content: text("Simulation: not judged."),
    details: {
      tool: "tt_analog_sim",
      status: "unjudged",
      run: `${RUN}-tt_analog_sim`,
      summary: {
        stage: "sim",
        passed: false,
        verdict: "not judged",
        recorded: false,
        notRecorded:
          "only the testbench sim/tb_bias.spice ran, and the stage records a run of every testbench the limits table names",
        judgements: [],
        unjudged: ["vout_min", "vout_max"],
        testbenches: [],
        runner: "container ghcr.io/tapeloop/analog:2026-11-25-magic-8.3.568",
        models: ".tapeloop/pdk/sky130A/libs.tech/ngspice/sky130.lib.spice",
      },
    },
  },
  tt_status: {
    content: text(
      "Not a Tiny Tapeout project: /private/var/folders/zh/yx1x20v90hdd765vbz_3rtyh0000gn/T/tapeloop-test-sOb8HN/work\nNo info.yaml here or above, so this is not a Tiny Tapeout project.\nTemplates TapeLoop offers (/new-project or tapeloop new creates a project from one):\n  ihp: IHP, digital Verilog, PDK ihp-sg13cmos5l, digital; ttihp27a is not open yet: listed under Future Chips with an estimated deadline of March 2027 (checked 2026-11-25 on tinytapeout.com/chips)\n  sky: SkyWater 130, digital Verilog, PDK sky130A, digital; ttsky26d is open until 2026-11-30 (checked 2026-11-25 on tinytapeout.com/chips)",
    ),
    details: { tool: "tt_status", status: "ok" },
  },
  tt_ci_status: {
    content: text("CI on a1b2c3d."),
    details: {
      tool: "tt_ci_status",
      status: "ok",
      commit: "a1b2c3d",
      jobs: [
        { workflow: "gds", job: "gds", outcome: "passed" },
        { workflow: "gds", job: "gl_test", outcome: "passed" },
        { workflow: "gds", job: "precheck", outcome: "failed" },
        { workflow: "gds", job: "viewer", outcome: "failed" },
        { workflow: "docs", job: "docs", outcome: "passed" },
      ],
      recorded: ["harden", "gl", "check", "viewer", "docs"],
      viewer: [
        {
          cause: "GitHub Pages is not enabled for this repository, so the viewer cannot deploy",
          offers: ["enable Pages with GitHub Actions as the source", "re-run the viewer job"],
        },
      ],
    },
  },
  tt_ci_watch: {
    content: text("CI finished."),
    details: {
      tool: "tt_ci_watch",
      status: "ok",
      commit: "a1b2c3d",
      jobs: [
        { workflow: "test", job: "test", outcome: "passed" },
        { workflow: "fpga", job: "fpga_bitstream", outcome: "skipped" },
      ],
      recorded: ["test"],
    },
  },
  tt_ci_logs: {
    content: text("Logs kept."),
    details: {
      tool: "tt_ci_logs",
      status: "ok",
      commit: "a1b2c3d",
      files: [
        `${ROOT}/.tapeloop/ci/runs/19283746501/gds/precheck.log`,
        `${ROOT}/.tapeloop/ci/runs/19283746501/gds/viewer.log`,
      ],
    },
  },
  tt_ci_artifacts: {
    content: text("Artifacts kept."),
    details: {
      tool: "tt_ci_artifacts",
      status: "ok",
      commit: "a1b2c3d",
      files: [`${ROOT}/.tapeloop/ci/artifacts/19283746501/tt_submission/tt_um_octocat_adder.gds`],
    },
  },
  tt_ci_recover: {
    content: text("One recovery offered."),
    details: {
      tool: "tt_ci_recover",
      status: "ok",
      viewer: [
        {
          cause: "the artifact was uploaded twice on a re-run of the same workflow run",
          offers: ["re-run the whole workflow, not the failed jobs"],
        },
      ],
    },
  },
  tt_ci_setup: {
    content: text(
      "GitHub Pages: not enabled. To deploy the viewer, enable Pages with GitHub Actions as the source: gh api -X POST repos/octocat/tt_um_octocat_adder/pages -f build_type=workflow",
    ),
    details: { tool: "tt_ci_setup", status: "ok" },
  },
};

const theme = loadTheme("tapeloop-dark");
const caps = { color: "truecolor", glyphs: "unicode" } as const;

/** The expanded view of one tool's result, as the row draws it at `width`. */
function expanded(tool: string, width: number): string[] {
  const r = chipRenderers(tool, caps as never);
  const context = {
    state: { hasResult: true },
    outputPad: 1,
    invalidate: () => {},
    durationMs: 4100,
    isError: false,
    args: {},
  } as never;
  const result = RESULTS[tool] as never;
  const c = r.renderResult?.(result, { expanded: true, isPartial: false }, theme, context);
  return [...(c?.render(width) ?? [])];
}

const indentOf = (l: string) => {
  const p = stripTerminalSequences(l);
  return p.length - p.replace(/^ +/, "").length;
};

describe("every chip tool's expanded view in a narrow terminal", () => {
  it("covers every chip tool", () => {
    expect(Object.keys(RESULTS).sort()).toEqual(
      [
        "tt_analog_check",
        "tt_analog_drc",
        "tt_analog_lvs",
        "tt_analog_sim",
        "tt_ci_artifacts",
        "tt_ci_logs",
        "tt_ci_recover",
        "tt_ci_setup",
        "tt_ci_status",
        "tt_ci_watch",
        "tt_docs_check",
        "tt_gl_test",
        "tt_harden",
        "tt_lint",
        "tt_render",
        "tt_status",
        "tt_synth",
        "tt_test",
        "tt_view",
        "tt_wave",
      ].sort(),
    );
  });

  it("matches the snapshot at 60 and 50 columns, every line within the width", async () => {
    const out: string[] = [];
    for (const tool of Object.keys(RESULTS)) {
      for (const width of [60, 50]) {
        const lines = expanded(tool, width);
        out.push(`=== ${tool}, ${width} columns`);
        for (const l of lines) {
          expect(
            visibleWidth(l),
            `${tool} ${width}: ${stripTerminalSequences(l)}`,
          ).toBeLessThanOrEqual(width);
          out.push(`|${stripTerminalSequences(l).padEnd(width)}|`);
        }
      }
    }
    await expect(`${out.join("\n")}\n`).toMatchFileSnapshot(
      join(import.meta.dirname, "__snapshots__/ui/chip-expanded.txt"),
    );
  });

  it("keeps the indent of the line a wrapped line continues", () => {
    for (const tool of Object.keys(RESULTS)) {
      for (const width of [60, 50]) {
        const wide = expanded(tool, 400);
        const narrow = expanded(tool, width);
        // Each line at 400 columns becomes one or more lines at `width`, each at its indent.
        let i = 0;
        for (const line of wide) {
          const parts = wrapIndented(line, width);
          expect(narrow.slice(i, i + parts.length)).toEqual(parts);
          for (const p of parts.slice(1))
            expect(indentOf(p), `${tool} ${width}: ${stripTerminalSequences(p)}`).toBe(
              indentOf(line),
            );
          i += parts.length;
        }
        expect(i).toBe(narrow.length);
      }
    }
  });

  it("breaks between fields where it can, never inside a value that fits", () => {
    const plain = (tool: string, width: number) =>
      expanded(tool, width).map((l) => stripTerminalSequences(l).trim());
    // "12 setup · 3 hold" is one value; the key and the value break apart before it splits.
    const harden = plain("tt_harden", 50);
    expect(harden).toContain("violations   12 setup · 3 hold");
    expect(harden).toContain("DRC          Magic 0 · KLayout 0 · router 0");
    // A long value breaks after one of its own fields, so the field after it stays whole.
    const lvs = plain("tt_analog_lvs", 60);
    expect(lvs).toContain("result  Circuits match uniquely,");
    expect(lvs).toContain("with property errors: device sizes differ");
    // A message breaks between words only where the field after it would be split anyway, and
    // its place after the message stays whole on a line of its own.
    expect(plain("tt_harden", 50)).toEqual(
      expect.arrayContaining([
        "• Antenna violations on 2 nets after the",
        "repair step, within the limit",
        "runs/wokwi/reports/signoff/antenna.rpt:41",
      ]),
    );
    // tt_status's templates list breaks after its fields, not mid-word.
    for (const l of plain("tt_status", 60)) expect(l).not.toMatch(/[a-z]-$/);
    // A path wider than the line is the only thing cut inside a word.
    const lines = plain("tt_ci_logs", 50);
    expect(lines.some((l) => l.startsWith("/home/octocat/projects/tt_um_octocat_adder"))).toBe(
      true,
    );
  });

  it("wraps on fields, then words, then characters, and colours carry over", () => {
    const dim = (t: string) => theme.fg("dim", t);
    const line = `    ${dim("alpha beta · gamma delta · epsilon")}`;
    const parts = wrapIndented(line, 24).map(stripTerminalSequences);
    expect(parts).toEqual(["    alpha beta ·", "    gamma delta ·", "    epsilon"]);
    // The continuation lines open the colour again.
    for (const p of wrapIndented(line, 24).slice(1)) expect(p).toMatch(/^ {4}\x1b\[/);
    expect(wrapIndented("  a-very-long-path/without/any/spaces/at/all", 20)).toEqual([
      "  a-very-long-path/w",
      "  ithout/any/spaces/",
      "  at/all",
    ]);
    expect(wrapIndented("short", 20)).toEqual(["short"]);
  });
});
