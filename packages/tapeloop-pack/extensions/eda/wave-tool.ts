// tt_wave: signals from a VCD waveform dump as a table of value changes, or where two dumps of the
// same testbench first differ (an RTL run against a gate-level run). ADR 0004, Amendments.
import { closeSync, existsSync, openSync, readFileSync, readSync, statSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import {
  detectProject,
  firstDivergences,
  loadTemplates,
  looksLikeVcd,
  nameMatcher,
  parseTime,
  parseVcd,
  type Wave,
  WaveError,
  waveTable,
} from "@tapeloop/shared";
import { Type } from "typebox";

/** Dumps larger than this are refused: the agent should narrow the test or the window first. */
export const MAX_WAVE_BYTES = 200 * 1024 * 1024;

const Params = Type.Object({
  file: Type.Optional(
    Type.String({
      description:
        'The dump, project-relative or absolute. Default test/tb.fst, which tt_test writes as VCD when run with waves: "vcd"; tt_test\'s summary also names the copy it keeps in the run directory, reports/tb.vcd.',
    }),
  ),
  signals: Type.Optional(
    Type.Array(Type.String(), {
      description:
        'Signals by hierarchical name or its ending ("uo_out", "tb.user_project.count"), with * as a wildcard. Without signals, lists the signals in the dump.',
    }),
  ),
  from: Type.Optional(
    Type.String({
      description: 'Start time: a number in the dump\'s units, or with a unit ("120ns").',
    }),
  ),
  to: Type.Optional(Type.String({ description: "End time, as from." })),
  against: Type.Optional(
    Type.String({
      description:
        "A second dump of the same testbench (for example the gate-level run's): reports where each signal first differs instead of the table.",
    }),
  ),
  limit: Type.Optional(Type.Integer({ minimum: 1, description: "Rows at most. Default 200." })),
});

function readWave(path: string, keep?: (name: string) => boolean): Wave {
  if (!existsSync(path)) throw new WaveError(`${path} does not exist.`);
  if (statSync(path).size > MAX_WAVE_BYTES) {
    throw new WaveError(
      `${path} is over ${MAX_WAVE_BYTES / 1024 / 1024} MB. Run only the failing test (tt_test tests) to make a smaller dump.`,
    );
  }
  const fd = openSync(path, "r");
  const head = Buffer.alloc(64);
  try {
    readSync(fd, head, 0, 64, 0);
  } finally {
    closeSync(fd);
  }
  if (!looksLikeVcd(head.toString("latin1"))) {
    throw new WaveError(
      `${path} is not VCD (the templates dump FST, a binary format TapeLoop does not read). Run tt_test or tt_gl_test with waves: "vcd" and read the dump it names.`,
    );
  }
  return parseVcd(readFileSync(path, "latin1"), keep);
}

export function registerWaveTool(pi: ExtensionAPI): void {
  pi.registerTool({
    name: "tt_wave",
    label: "Waveform",
    description:
      'Reads a VCD waveform dump from a cocotb test run: lists its signals, gives a table of value changes for the named signals in a time window, or, with against, where each signal first differs between two dumps (an RTL run and a gate-level run of the same test). Vectors are shown in hex with the decimal; x and z are kept. Make the dump with tt_test or tt_gl_test and waves: "vcd". Records no stage.',
    promptSnippet: "Read signals from a VCD waveform dump, or compare two dumps",
    parameters: Params,
    async execute(_id, params, _signal, _onUpdate, ctx) {
      const identity = detectProject(ctx.cwd, loadTemplates());
      const base = identity.isTinyTapeout ? identity.root : ctx.cwd;
      const at = (p: string) => (isAbsolute(p) ? p : resolve(base, p));
      const fail = (message: string) => ({
        content: [{ type: "text" as const, text: message }],
        details: { error: message },
      });
      try {
        const file = at(params.file ?? "test/tb.fst");
        const signals = params.signals ?? [];
        if (signals.length === 0) {
          const wave = readWave(file, () => false);
          const shown = wave.signals.slice(0, 300);
          const text = [
            `${params.file ?? "test/tb.fst"}: timescale ${wave.timescale}, ends at ${wave.end}, ${wave.signals.length} signals.`,
            ...shown.map((s) => `${s.name}${s.width > 1 ? ` [${s.width}]` : ""}`),
            ...(wave.signals.length > shown.length
              ? [`…and ${wave.signals.length - shown.length} more; name a scope with * to narrow.`]
              : []),
          ].join("\n");
          return { content: [{ type: "text", text }], details: { signals: wave.signals.length } };
        }
        const keep = nameMatcher(signals);
        const wave = readWave(file, keep);
        const from = parseTime(params.from, wave.unitSeconds);
        const to = parseTime(params.to, wave.unitSeconds);
        const window = {
          signals,
          ...(from !== undefined ? { from } : {}),
          ...(to !== undefined ? { to } : {}),
        };
        if (params.against) {
          const other = readWave(at(params.against), keep);
          const div = firstDivergences(wave, other, window);
          const text = [
            `First differences between ${params.file ?? "test/tb.fst"} (A) and ${params.against} (B), in A's units (${wave.timescale}):`,
            ...(div.length === 0
              ? ["None: every matched signal has the same values in both dumps over the window."]
              : div.map((d) => `${d.time}  ${d.name}  A=${d.a}  B=${d.b}`)),
          ].join("\n");
          return { content: [{ type: "text", text }], details: { divergences: div } };
        }
        const table = waveTable(wave, { ...window, limit: params.limit ?? 200 });
        if (table.matched.length === 0) {
          return fail(
            `No signal matches ${signals.join(", ")}. Call tt_wave without signals to list them.`,
          );
        }
        const text = [
          `${params.file ?? "test/tb.fst"}: timescale ${table.timescale}; ${table.matched.length} signal(s); window ${from ?? 0} to ${to ?? table.end}.`,
          "time  signal  value",
          ...table.rows.map((r) => `${r.time}  ${r.name}  ${r.value}`),
          ...(table.dropped > 0
            ? [`…${table.dropped} more rows; narrow the window (from, to) or the signals.`]
            : []),
        ].join("\n");
        return {
          content: [{ type: "text", text }],
          details: {
            matched: table.matched.length,
            rows: table.rows.length,
            dropped: table.dropped,
          },
        };
      } catch (err) {
        if (err instanceof WaveError) return fail(err.message);
        throw err;
      }
    },
  });
}
