// tt_wave as the agent calls it: listing signals, a table, a comparison, and the FST refusal.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { afterAll, describe, expect, it } from "vitest";
import { createdFixture, tempDir } from "../../shared/test/helpers.ts";
import { registerWaveTool } from "../extensions/eda/wave-tool.ts";

const tmp = tempDir("tapeloop-pack-wave-");
afterAll(() => tmp.cleanup());

const VCD = (out: string) => `$timescale 1ns $end
$scope module tb $end
$var reg 1 ! clk $end
$var wire 8 " uo_out [7:0] $end
$upscope $end
$enddefinitions $end
#0
0!
b0 "
#5
1!
#10
0!
b${out} "
`;

function tool() {
  let t: { execute: (...a: unknown[]) => Promise<{ content: { text: string }[] }> } | undefined;
  registerWaveTool({ registerTool: (x: typeof t) => (t = x) } as unknown as ExtensionAPI);
  if (!t) throw new Error("tt_wave not registered");
  const run = t.execute;
  return async (params: unknown, cwd: string) =>
    (await run("1", params, undefined, undefined, { cwd })).content[0]?.text ?? "";
}

describe("tt_wave", () => {
  const root = createdFixture("sky", join(tmp.path, "p"));
  writeFileSync(join(root, "test", "tb.fst"), VCD("101"));
  writeFileSync(join(root, "test", "gl.vcd"), VCD("100"));
  const call = tool();

  it("lists the signals when none are named", async () => {
    const text = await call({}, root);
    expect(text).toContain("timescale 1ns, ends at 10, 2 signals.");
    expect(text).toContain("tb.uo_out [8]");
  });

  it("gives a table of changes for the named signals", async () => {
    const text = await call({ signals: ["uo_out"], from: "1ns" }, root);
    expect(text.split("\n").slice(1)).toEqual([
      "time  signal  value",
      "1  tb.uo_out  8'h0 (0)",
      "10  tb.uo_out  8'h5 (5)",
    ]);
  });

  it("reports where two dumps first differ", async () => {
    const text = await call({ signals: ["uo_out"], against: "test/gl.vcd" }, root);
    expect(text).toContain("10  tb.uo_out  A=8'h5 (5)  B=8'h4 (4)");
  });

  it("refuses an FST dump and says how to get VCD", async () => {
    writeFileSync(join(root, "test", "real.fst"), Buffer.from([0, 1, 2, 3, 4]));
    expect(await call({ file: "test/real.fst", signals: ["clk"] }, root)).toMatch(
      /is not VCD .* waves: "vcd"/,
    );
  });

  it("says when no signal matches", async () => {
    expect(await call({ signals: ["nope"] }, root)).toMatch(/No signal matches nope/);
  });
});
