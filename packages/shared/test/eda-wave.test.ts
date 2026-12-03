// tt_wave's VCD reader (packages/shared/src/eda/wave.ts): declarations, value changes, vector
// extension, the time window, name matching and the first difference between two dumps.
import { describe, expect, it } from "vitest";
import {
  firstDivergences,
  looksLikeVcd,
  nameMatcher,
  parseTime,
  parseVcd,
  showValue,
  WaveError,
  waveTable,
} from "../src/index.ts";

/** A small dump in the shape Icarus Verilog writes for the templates' tb.v. */
const RTL = `$date today $end
$version Icarus Verilog $end
$timescale 1ps $end
$scope module tb $end
$var reg 1 ! clk $end
$var reg 1 " rst_n $end
$var wire 8 # uo_out [7:0] $end
$scope module user_project $end
$var reg 4 $ count [3:0] $end
$var wire 8 # uo_out [7:0] $end
$upscope $end
$upscope $end
$enddefinitions $end
#0
$dumpvars
0!
0"
bx #
b0 $
$end
#10000
1!
b0 #
#20000
0!
1"
#30000
1!
b1 $
b10000001 #
#40000
0!
b10 $
`;

/** The gate-level run: the same until uo_out differs at 30 ns. */
const GL = RTL.replace("b10000001 #", "b10000000 #");

describe("parseVcd", () => {
  const w = parseVcd(RTL);

  it("reads the timescale, the hierarchy and every name of a shared identifier", () => {
    expect(w.timescale).toBe("1ps");
    expect(w.unitSeconds).toBe(1e-12);
    expect(w.signals.map((s) => [s.name, s.width])).toEqual([
      ["tb.clk", 1],
      ["tb.rst_n", 1],
      ["tb.uo_out", 8],
      ["tb.user_project.count", 4],
      ["tb.user_project.uo_out", 8],
    ]);
    expect(w.end).toBe(40000);
  });

  it("extends vectors to full width: zeros, or x and z from the left", () => {
    expect(w.changes.get("$")?.map((c) => c.value)).toEqual(["0000", "0001", "0010"]);
    expect(w.changes.get("#")?.[0]?.value).toBe("xxxxxxxx");
  });

  it("stores only the signals asked for", () => {
    const only = parseVcd(RTL, (n) => n === "tb.clk");
    expect([...only.changes.keys()]).toEqual(["!"]);
  });

  it("refuses an FST dump, which is binary", () => {
    expect(looksLikeVcd("\u0000\u0001binary")).toBe(false);
    expect(() => parseVcd("\u0000FST")).toThrow(WaveError);
  });
});

describe("waveTable", () => {
  const w = parseVcd(RTL);

  it("gives each signal's value at the window start, then its changes in the window", () => {
    const t = waveTable(w, { signals: ["uo_out", "count"], from: 15000, to: 35000 });
    expect(t.matched.map((s) => s.name)).toEqual([
      "tb.uo_out",
      "tb.user_project.count",
      "tb.user_project.uo_out",
    ]);
    expect(t.rows).toEqual([
      { time: 15000, name: "tb.uo_out", value: "8'h0 (0)" },
      { time: 15000, name: "tb.user_project.count", value: "4'h0 (0)" },
      { time: 15000, name: "tb.user_project.uo_out", value: "8'h0 (0)" },
      { time: 30000, name: "tb.uo_out", value: "8'h81 (129)" },
      { time: 30000, name: "tb.user_project.count", value: "4'h1 (1)" },
      { time: 30000, name: "tb.user_project.uo_out", value: "8'h81 (129)" },
    ]);
  });

  it("drops rows past the limit and says how many", () => {
    const t = waveTable(w, { signals: ["tb.clk"], limit: 2 });
    expect(t.rows).toHaveLength(2);
    expect(t.dropped).toBe(3);
  });

  it("matches a full name, a name's ending, or a * pattern", () => {
    const m = nameMatcher(["clk", "tb.user_project.*"]);
    expect(m("tb.clk")).toBe(true);
    expect(m("tb.user_project.count")).toBe(true);
    expect(m("tb.rst_n")).toBe(false);
  });
});

describe("values and times", () => {
  it("shows known vectors in hex with the decimal, and keeps x and z as bits", () => {
    expect(showValue("10000001", 8)).toBe("8'h81 (129)");
    expect(showValue("1x00", 4)).toBe("1x00");
    expect(showValue("1", 1)).toBe("1");
    const realVcd = parseVcd(
      "$timescale 1ns $end\n$var real 64 ! v $end\n$enddefinitions $end\n#0\nR1.5 !\n",
    );
    expect(waveTable(realVcd, { signals: ["v"] }).rows[0]?.value).toBe("r1.5");
  });
  it("reads times in the dump's units or with a unit", () => {
    expect(parseTime("120ns", 1e-12)).toBe(120000);
    expect(parseTime("30000", 1e-12)).toBe(30000);
    expect(parseTime(undefined, 1e-12)).toBeUndefined();
    expect(() => parseTime("soon", 1e-12)).toThrow(WaveError);
    expect(() => parseTime("1.2.3ns", 1e-12)).toThrow(WaveError);
    expect(() => parseTime(".", 1e-12)).toThrow(WaveError);
  });
});

describe("firstDivergences", () => {
  it("finds where an RTL and a gate-level dump first differ, per signal", () => {
    const d = firstDivergences(parseVcd(RTL), parseVcd(GL), { signals: ["uo_out", "count"] });
    expect(d).toEqual([
      { name: "tb.uo_out", time: 30000, a: "8'h81 (129)", b: "8'h80 (128)" },
      { name: "tb.user_project.uo_out", time: 30000, a: "8'h81 (129)", b: "8'h80 (128)" },
    ]);
  });
  it("finds nothing when they agree", () => {
    expect(firstDivergences(parseVcd(RTL), parseVcd(RTL), { signals: ["*"] })).toEqual([]);
  });
});
