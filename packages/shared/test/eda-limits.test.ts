// Analog pass criteria: the limits table in docs/spec.md, and the analog tool image.
import { describe, expect, it } from "vitest";
import {
  analogArgv,
  analogBuildFailureNote,
  analogDockerfile,
  analogImage,
  type BoundRunner,
  chooseAnalogRunners,
  declaredTestbenches,
  judgeRow,
  loadPins,
  nothingDeclaredMessage,
  overallVerdict,
  parseSimLimits,
  type RunResult,
  sectionInput,
  spiceNumber,
} from "../src/index.ts";

const HEAD = "| Testbench | Stage | Measurement | Min | Max | Unit |\n|---|---|---|---|---|---|";

describe("spiceNumber", () => {
  it("reads SPICE scale suffixes, with m as milli and meg as mega", () => {
    expect(spiceNumber("0.85")).toBe(0.85);
    expect(spiceNumber("850m")).toBe(0.85);
    expect(spiceNumber("850M")).toBe(0.85);
    expect(spiceNumber("10u")).toBe(0.00001);
    expect(spiceNumber("4meg")).toBe(4e6);
    expect(spiceNumber("1.2e-3")).toBeCloseTo(0.0012);
    expect(spiceNumber("10u")).toBeCloseTo(1e-5);
    expect(spiceNumber("-5n")).toBeCloseTo(-5e-9);
    expect(spiceNumber("lots")).toBeUndefined();
    expect(spiceNumber("1.2 V")).toBeUndefined();
  });
});

describe("parseSimLimits", () => {
  it("reads the table under the Verification heading alone, whatever else the spec has", () => {
    const text = `# Divider\n\n### Verification plan\n\nOne testbench.\n\n${HEAD}\n| sim/tb.spice | simulation | vout | 850m | 950m | V |\n| \`./sim/tb.spice\` | simulation | IQ | — | 10u | A |\n| sim/pl.spice | post-layout-sim | vout | 0.8 | - | V |\n\n## Out of scope\n\n${HEAD}\n| sim/x.spice | simulation | y | 1 | 2 | V |\n`;
    const l = parseSimLimits(text);
    expect(l.table).toBe(true);
    expect(l.problems).toEqual([]);
    expect(l.rows).toEqual([
      expect.objectContaining({
        testbench: "sim/tb.spice",
        measurement: "vout",
        line: 9,
        min: 0.85,
        max: 0.95,
      }),
      expect.objectContaining({
        testbench: "sim/tb.spice",
        measurement: "IQ",
        max: 1e-5,
        minText: "—",
      }),
      expect.objectContaining({ testbench: "sim/pl.spice", stage: "post-layout-sim", min: 0.8 }),
    ]);
    expect(l.rows[1]?.min).toBeUndefined();
    expect(declaredTestbenches(l, "simulation")).toEqual(["sim/tb.spice"]);
    expect(declaredTestbenches(l, "post-layout-sim")).toEqual(["sim/pl.spice"]);
  });

  it("accepts the columns in any order and ignores other tables", () => {
    const text = `## Verification\n\n| Pin | Meaning |\n|---|---|\n| ua[0] | out |\n\n| Measurement | Testbench | Stage | Unit | Min | Max |\n|---|---|---|---|---|---|\n| vout | sim/tb.spice | simulation | V | 1 | 2 |\n`;
    expect(parseSimLimits(text).rows).toEqual([
      expect.objectContaining({ measurement: "vout", min: 1, max: 2, unit: "V" }),
    ]);
  });

  it("reports rows it cannot read, with their line, and an empty table", () => {
    const bad = parseSimLimits(`## Verification\n\n${HEAD}\n| | sim | 1x | 2 | 1 | V |\n`).problems;
    expect(bad).toEqual([
      {
        line: 5,
        message:
          'Limits row: the Testbench cell is empty; Stage is "sim"; it must be simulation or post-layout-sim; Measurement "1x" is not a .meas name; Min 2 is above Max 1.',
      },
    ]);
    expect(parseSimLimits(`## Verification\n\n${HEAD}\n`).problems).toEqual([
      { message: "The limits table has no rows." },
    ]);
    expect(parseSimLimits("## Verification\n\nNo table.\n")).toEqual({
      table: false,
      rows: [],
      problems: [],
    });
  });

  it("says what to add when nothing is declared", () => {
    expect(nothingDeclaredMessage("post-layout-sim")).toBe(
      'No testbench is declared for post-layout-sim. Add a "## Verification" section to docs/spec.md with the table | Testbench | Stage | Measurement | Min | Max | Unit | and one row per measurement your testbench\'s .meas lines produce, e.g. | sim/tb_post_layout.spice | post-layout-sim | vout | 0.85 | 0.95 | V |. The other spec sections are not needed.',
    );
  });
});

describe("judging", () => {
  const [row] = parseSimLimits(
    `## Verification\n\n${HEAD}\n| sim/tb.spice | simulation | Vout | 0.85 | 0.95 | V |\n`,
  ).rows;
  if (!row) throw new Error("no row");

  it("matches ngspice's lower-case names and judges inside, outside and missing", () => {
    expect(judgeRow(row, { vout: "9.000000e-01" })).toMatchObject({
      verdict: "inside",
      value: 0.9,
      printed: "9.000000e-01",
      declared: "docs/spec.md:5",
    });
    expect(judgeRow(row, { vout: "9.600000e-01" }).verdict).toBe("outside");
    expect(judgeRow(row, { vmax: "1" }).verdict).toBe("missing");
    expect(judgeRow(row, { vout: "failed" }).verdict).toBe("missing");
    const { min: _min, max: _max, ...open } = row;
    expect(judgeRow(open, { vout: "1" }).verdict).toBe("not judged");
  });

  it("passes only when every row is inside; not judged when any row has no limits", () => {
    const j = (verdict: "inside" | "outside" | "missing" | "not judged") => ({
      testbench: "t",
      measurement: "m",
      unit: "",
      declared: "",
      verdict,
    });
    expect(overallVerdict([j("inside"), j("inside")])).toBe("passed");
    expect(overallVerdict([j("inside"), j("not judged")])).toBe("not judged");
    expect(overallVerdict([j("not judged"), j("outside")])).toBe("failed");
    expect(overallVerdict([j("missing")])).toBe("failed");
    expect(overallVerdict([])).toBe("not judged");
  });
});

describe("section inputs", () => {
  it("names one Markdown section of a file", () => {
    expect(sectionInput("docs/spec.md#Verification")).toEqual({
      path: "docs/spec.md",
      heading: "Verification",
    });
    expect(sectionInput("info.yaml#project.tiles")).toBeUndefined();
    expect(sectionInput("docs/**")).toBeUndefined();
  });
});

describe("the analog tool image", () => {
  const pin = loadPins().analog;

  it("builds Magic and netgen from source at their pinned commits and is tagged only when every tool reports its pin", () => {
    const d = analogDockerfile(pin);
    expect(d).toContain(`FROM ${pin.image}`);
    expect(d).toContain(`ngspice=${pin.ngspice}`);
    expect(d).toContain(`--branch ${pin.magic.tag} https://github.com/RTimothyEdwards/magic`);
    expect(d).toContain(`test "$(git rev-parse HEAD)" = ${pin.magic.commit}`);
    expect(d).toContain(`test "$(git rev-parse HEAD)" = ${pin.netgen.commit}`);
    expect(d).toContain(`test "$(magic --version)" = "${pin.magic.tag}"`);
    expect(d).toMatch(/grep -q "\^Netgen 1\.5\.316 "/);
    expect(d).toContain('grep -q "ngspice-42 "');
    // Built with OpenGL, as nixpkgs builds it: without it 8.3.568 segfaults at startup in batch mode.
    expect(d).not.toContain("--without-opengl");
    expect(d).toContain("libglu1-mesa-dev");
    expect(d).toMatch(/magic -dnull -noconsole \/tmp\/t\.tcl 2>&1 \| grep -q TAPELOOP_MAGIC_OK/);
    const img = analogImage(pin);
    expect(img.tag).toMatch(/^tapeloop-analog:[0-9a-f]{12}$/);
    expect(analogImage(pin).tag).toBe(img.tag);
    expect(analogImage({ ...pin, ngspice: "43" }).tag).not.toBe(img.tag);
    expect(analogBuildFailureNote(img)).toMatch(
      /^No tapeloop-analog:[0-9a-f]{12} image was tagged/,
    );
  });

  function runner(answers: Record<string, Partial<RunResult>>): BoundRunner {
    return (async (command: string, args: string[]) => {
      const key = [command, ...args].join(" ");
      const hit = Object.entries(answers).find(([k]) => key.startsWith(k));
      return { code: 0, stdout: "", stderr: "", ...(hit ? hit[1] : { code: 127 }) };
    }) as BoundRunner;
  }

  it("chooses local binaries where installed and the built image for the rest", async () => {
    const c = await chooseAnalogRunners(
      runner({
        "magic --version": { stdout: "8.3.568" },
        "docker info": { stdout: "29" },
        "docker image inspect": { stdout: "sha256:x" },
      }),
      pin,
      {},
    );
    expect(c.missingLocally).toEqual(["netgen", "ngspice"]);
    expect(c.runners).toEqual({
      magic: { mode: "local" },
      netgen: { mode: "docker", image: c.image.tag },
      ngspice: { mode: "docker", image: c.image.tag },
    });
    const none = await chooseAnalogRunners(runner({ "docker info": { code: 1 } }), pin, {}, [
      "ngspice",
    ]);
    expect(none).toMatchObject({ runners: {}, missingLocally: ["ngspice"], dockerRunning: false });
  });

  it("runs a command unchanged locally, or in the image with its working directory and variables", () => {
    expect(
      analogArgv({ mode: "local" }, ["ngspice", "-b", "tb.spice"], {
        name: "n",
        cwd: "/h/p/sim",
        root: "/h/p",
      }),
    ).toEqual(["ngspice", "-b", "tb.spice"]);
    const argv = analogArgv(
      { mode: "docker", image: "tapeloop-analog:abc" },
      ["ngspice", "-b", "tb.spice"],
      { name: "n", cwd: "/h/p/sim", root: "/h/p", env: { PDK: "sky130A" } },
    );
    expect(argv.slice(0, 4)).toEqual(["docker", "run", "--rm", "--name"]);
    expect(argv).toContain("PDK=sky130A");
    expect(argv.slice(-4)).toEqual(["tapeloop-analog:abc", "ngspice", "-b", "tb.spice"]);
  });
});
