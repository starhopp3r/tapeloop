// Prior designs' figures (ADR 0014, Amendments, 2026-11-30, prior-design figures), without the
// network: the stats in LibreLane's and OpenLane 1's formats, the layout's figures, a design read
// from a stubbed shuttle repository (stats and layout, no layout, no stats, the size cap, the cache),
// the table's labels and columns (another PDK included), "Not published" only after the stats and
// the layout were checked, the offer of /harden-prior, the tar reader, and the untrusted-files rule.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { afterAll, describe, expect, it } from "vitest";
import {
  agreement,
  figureCells,
  figuresFromLayout,
  figuresFromMetrics,
  hardenedFigures,
  metricsFromJson,
  type PriorDeps,
  PriorRefused,
  parseMetricsCsv,
  preparePrior,
  priorDesign,
  priorRow,
  priorTableProblems,
  REPO,
  type Runner,
  readTarGz,
  researchDirs,
  thinParts,
} from "../src/index.js";
import { tempDir } from "./helpers.ts";

const tmp = tempDir("tapeloop-prior-");
afterAll(() => tmp.cleanup());
let n = 0;

// The shape of a shuttle repository's stats/metrics.csv (LibreLane), with made-up numbers.
const LIBRELANE_CSV = [
  "Metric,Value",
  "design__instance__count,2534",
  "design__die__bbox,0.0 0.0 346.64 160.72",
  "design__core__area,51967",
  "design__instance__count__stdcell,1642",
  "design__instance__area__stdcell,44931.4",
  "design__instance__utilization,0.864614",
  "design__instance__count__class:tap_cell,348",
  "design__instance__area__class:tap_cell,1527.86",
  "design__instance__count__class:endcap_cell,78",
  "design__instance__area__class:endcap_cell,342.451",
  "design__instance__count__class:fill_cell,892",
  "timing__setup__ws,42.2559",
  "timing__hold__ws,0.4897",
].join("\n");
// OpenLane 1's single wide row (shuttles up to TT06).
const OPENLANE_CSV = [
  "design,design_name,Final_Util,wns,DecapCells,WelltapCells,DiodeCells,FillCells,NonPhysCells,TotalCells,CoreArea_um^2,CLOCK_PERIOD",
  "/work/src,tt_um_x,24.9962,0.0,1024,225,0,289,399,1937,16493.3184,20",
].join("\n");

describe("the stats", () => {
  it("give logic cells without fill, tap and endcap cells, their area, and utilisation as logic over core", () => {
    const f = figuresFromMetrics(parseMetricsCsv(LIBRELANE_CSV), "stats", 100);
    expect(f).toMatchObject({
      logicCells: 1642 - 348 - 78,
      coreArea: 51967,
      flowUtilisation: 0.864614,
      die: { width: 346.64, height: 160.72 },
      setupSlack: 42.2559,
      holdSlack: 0.4897,
      clockPeriod: 100,
    });
    expect(f.logicArea).toBeCloseTo(44931.4 - 1527.86 - 342.451, 2);
    expect(f.utilisation).toBeCloseTo((44931.4 - 1527.86 - 342.451) / 51967, 6);
    expect(figureCells(f)).toEqual({
      cells: "1,216",
      utilisation: "82.9%",
      timing: "setup +42.26 ns, hold +0.49 ns at 100 ns",
    });
  });

  it("read OpenLane 1's wide row, whose worst negative slack is 0 when nothing fails", () => {
    const f = figuresFromMetrics(parseMetricsCsv(OPENLANE_CSV), "stats");
    expect(f).toMatchObject({
      logicCells: 399,
      coreArea: 16493.3184,
      clockPeriod: 20,
      slackIsWns: true,
    });
    expect(figureCells(f).timing).toBe(
      "no setup violation (OpenLane reports 0, not the margin) at 20 ns",
    );
  });

  it("read a local harden's metrics.json, Infinity included, and say when no path was constrained", () => {
    const f = figuresFromMetrics(
      metricsFromJson(
        '{"design__instance__count__stdcell": 59, "timing__setup__ws": 1e39, "timing__hold__ws": Infinity}',
      ),
      "hardened",
      20,
    );
    expect(f.logicCells).toBe(59);
    expect(figureCells(f).timing).toBe("setup no constrained path, hold not stated at 20 ns");
  });
});

const MEASURE = {
  top: "tt_um_x",
  counts: {
    logic: 1216,
    fill: 466,
    decap: 426,
    tap: 348,
    endcap: 78,
    antenna: 0,
    macro: 0,
    other: 0,
  },
  areas: {
    logic: 43061.043,
    fill: 1,
    decap: 1,
    tap: 1527.859,
    endcap: 342.451,
    antenna: 0,
    macro: 0,
    other: 0,
  },
  how: ["boundary"],
  core: [339.92, 152.88] as [number, number],
  die: [346.64, 160.72] as [number, number],
};

describe("the layout", () => {
  it("gives the same figures, never timing, and says how it agrees with the stats", () => {
    const l = figuresFromLayout(MEASURE);
    expect(l).toMatchObject({ source: "layout", logicCells: 1216, coreArea: 51966.97 });
    expect(figureCells(l).timing).toBe("not available from the layout");
    const s = figuresFromMetrics(parseMetricsCsv(LIBRELANE_CSV), "stats");
    expect(agreement(s, l)).toBe(
      "logic cells equal (1216), logic area within 0.00%, core area within 0.00%",
    );
  });
});

/** A shuttle repository behind a stubbed gh and fetch, counting the calls. */
function stubRepo(o: { stats?: boolean; layout?: boolean; layoutBytes?: number } = {}) {
  const home = join(tmp.path, `h${++n}`);
  mkdirSync(home, { recursive: true });
  const dirs = researchDirs(home);
  mkdirSync(dirs.index, { recursive: true });
  writeFileSync(
    join(dirs.index, "index.json"),
    JSON.stringify({
      shuttles: [
        {
          id: "ttgf26a",
          repo: "https://github.com/TinyTapeout/tinytapeout-gf-26a",
          pdk: "gf180mcuD",
        },
      ],
    }),
  );
  const calls: string[] = [];
  const b64 = (s: string) => JSON.stringify({ content: Buffer.from(s).toString("base64") });
  const SHA = "35e70261e686a9f7a51b6fccbdee815c3cefaaab";
  const files: Record<string, string> = {
    "projects/tt_um_x/info.yaml": 'project:\n  title: "SAP 8 Bit Computer"\n  tiles: "1x1"\n',
    "projects/tt_um_x/commit_id.json": JSON.stringify({
      repo: "https://github.com/someone/sap",
      commit: "d01698d87ac8e777d2383236f59a4ebafa14e362",
    }),
    "projects/tt_um_x/pdk.json": JSON.stringify({ PDK: "gf180mcuD" }),
    ...(o.stats !== false ? { "projects/tt_um_x/stats/metrics.csv": LIBRELANE_CSV } : {}),
  };
  const run: Runner = async (cmd, args) => {
    calls.push(`${cmd} ${args.join(" ")}`);
    if (cmd === "gh") {
      const path = args[1] ?? "";
      if (path.endsWith("/commits/HEAD"))
        return { code: 0, stdout: JSON.stringify({ sha: SHA }), stderr: "" };
      if (path.includes("contents/src/config.json"))
        return { code: 0, stdout: b64('{"CLOCK_PERIOD": 100}'), stderr: "" };
      const m = /contents\/(.+)\?ref=/.exec(path);
      const p = m?.[1] ?? "";
      if (p === "projects/tt_um_x")
        return {
          code: 0,
          stdout: JSON.stringify([
            ...Object.keys(files).map((f) => ({ name: f.split("/")[2] })),
            ...(o.layout !== false ? [{ name: "tt_um_x.oas" }] : []),
          ]),
          stderr: "",
        };
      if (files[p] !== undefined) return { code: 0, stdout: b64(files[p] as string), stderr: "" };
      return { code: 1, stdout: "", stderr: "gh: Not Found (HTTP 404)" };
    }
    // The pinned KLayout's Python, measuring.
    return { code: 0, stdout: JSON.stringify(MEASURE), stderr: "" };
  };
  const fetchFn = (async (url: string) => {
    calls.push(`fetch ${url}`);
    const body = Buffer.alloc(o.layoutBytes ?? 1000, 1);
    return new Response(body, { status: 200, headers: { "content-length": String(body.length) } });
  }) as unknown as typeof fetch;
  const d: PriorDeps = {
    dirs,
    run,
    cwd: home,
    fetchFn,
    klayoutPython: "/venv/python",
    maxLayoutBytes: 50_000,
  };
  return { d, calls, SHA };
}

describe("a prior design read from its shuttle repository", () => {
  it("takes the stats, measures the layout as a cross-check, and keeps it all in the cache", async () => {
    const { d, calls, SHA } = stubRepo();
    const p = await priorDesign(d, "ttgf26a", "tt_um_x");
    expect(p).toMatchObject({
      repo: "TinyTapeout/tinytapeout-gf-26a",
      commit: SHA,
      pdk: "gf180mcuD",
      tiles: "1x1",
      title: "SAP 8 Bit Computer",
      origin: { repo: "someone/sap", commit: "d01698d87ac8e777d2383236f59a4ebafa14e362" },
      stats: { source: "stats", logicCells: 1216, clockPeriod: 100 },
      layout: { source: "layout", logicCells: 1216 },
    });
    expect(p.layout?.file).toBe(
      `https://raw.githubusercontent.com/TinyTapeout/tinytapeout-gf-26a/${SHA}/projects/tt_um_x/tt_um_x.oas`,
    );
    expect(calls.filter((c) => c.startsWith("fetch")).length).toBe(1);
    // The same design again: from the cache, no gh and no download beyond finding the commit.
    const before = calls.length;
    await priorDesign(d, "ttgf26a", "tt_um_x");
    expect(calls.slice(before)).toEqual([
      `gh api repos/TinyTapeout/tinytapeout-gf-26a/commits/HEAD`,
    ]);
    expect(existsSync(join(d.dirs.root, "prior", "layouts"))).toBe(true);
  });

  it("says when there is no layout, and when there are no stats takes the layout's figures", async () => {
    const noLayout = await priorDesign(stubRepo({ layout: false }).d, "ttgf26a", "tt_um_x");
    expect(noLayout.layout).toBeUndefined();
    expect(noLayout.notes).toContain(
      "no layout (tt_um_x.oas or .gds) in TinyTapeout/tinytapeout-gf-26a/projects/tt_um_x",
    );
    const noStats = await priorDesign(stubRepo({ stats: false }).d, "ttgf26a", "tt_um_x");
    expect(noStats.stats).toBeUndefined();
    expect(priorRow(noStats, "gf180mcuD")).toContain("| 1,216 |");
    expect(priorRow(noStats, "gf180mcuD")).toContain("measured from the published layout");
    expect(priorRow(noStats, "gf180mcuD")).toContain("not available from the layout");
  });

  it("refuses a layout over the size cap without parsing it", async () => {
    const { d, calls } = stubRepo({ layoutBytes: 60_000 });
    const p = await priorDesign(d, "ttgf26a", "tt_um_x");
    expect(p.layout).toBeUndefined();
    expect(p.notes.join(" ")).toContain("over the 0 MB limit");
    expect(calls.some((c) => c.startsWith("/venv/python"))).toBe(false);
    expect(p.stats?.logicCells).toBe(1216);
  });

  it("refuses names that are not a shuttle id or a top module", async () => {
    const { d } = stubRepo();
    await expect(priorDesign(d, "tt gf; rm", "tt_um_x")).rejects.toThrow("not a shuttle id");
    await expect(priorDesign(d, "ttgf26a", "../x")).rejects.toThrow("not a top module name");
  });
});

describe("the prior-designs table", () => {
  const base = {
    shuttle: "tt06",
    pdk: "sky130A",
    project: "tt_um_y",
    title: "Seven segments",
    tiles: "1x1",
    repo: "TinyTapeout/tinytapeout-06",
    commit: "a0a6d975825bfad0ffda6e3a2d4319b73990bdf0",
    folder: "projects/tt_um_y",
    read: "2026-11-30",
    notes: [],
  };

  it("labels each row with where its figures came from, and says when a design is on another PDK", () => {
    const row = priorRow(
      {
        ...base,
        stats: figuresFromMetrics(parseMetricsCsv(OPENLANE_CSV), "stats"),
        layout: { ...figuresFromLayout(MEASURE), file: "x", agrees: "logic cells equal (399)" },
      },
      "gf180mcuD",
    );
    expect(row).toContain("| tt06, sky130A (another PDK: not directly comparable) | 1x1 | 399 |");
    expect(row).toContain(
      "published in the shuttle repository's stats; utilisation measured from the published layout",
    );
    expect(row).toContain(
      "[TinyTapeout/tinytapeout-06@a0a6d97](https://github.com/TinyTapeout/tinytapeout-06/tree/a0a6d975825bfad0ffda6e3a2d4319b73990bdf0/projects/tt_um_y), read 2026-11-30",
    );
    expect(
      priorRow(
        {
          ...base,
          pdk: "gf180mcuD",
          stats: figuresFromMetrics(parseMetricsCsv(LIBRELANE_CSV), "stats"),
        },
        "gf180mcuD",
      ),
    ).not.toContain("another PDK");
  });

  it("needs its columns, a label on every row and the /harden-prior line", () => {
    const table = (rows: string[], extra = "") =>
      [
        "## Prior designs",
        "",
        "| Design | Shuttle, PDK | Tile size | Logic cells | Utilisation | Timing at its clock | Figures from |",
        "|---|---|---|---|---|---|---|",
        ...rows,
        "",
        extra,
        "",
        "## Options",
        "",
        "x",
      ].join("\n");
    const good =
      "| A | ttgf26a, gf180mcuD | 1x1 | 1,216 | 82.9% | setup +42.26 ns | published in the shuttle repository's stats |";
    expect(
      priorTableProblems(
        table([good], "Harden one: `/harden-prior a/b@0123456789012345678901234567890123456789`"),
      ),
    ).toEqual([]);
    const p = priorTableProblems(
      table([good, "| B | tt06, sky130A | 1x1 | 300 | 20% | ? | the author's README |"]),
    );
    expect(p.join("\n")).toContain("1 row(s) do not say where their figures came from");
    expect(p.join("\n")).toContain('no line offering "/harden-prior owner/repo@commit"');
    expect(
      priorTableProblems(
        "## Prior designs\n\n| Design | Cells |\n|---|---|\n| A | 1 |\n\n/harden-prior",
      ).join("\n"),
    ).toContain("no column for the PDK");
  });

  it('allows "Not published" for a prior design only once the stats and the layout were both checked', () => {
    const t = (para: string) =>
      [
        "## Prior designs",
        "",
        "| Design | Shuttle, PDK | Tile size | Logic cells | Utilisation | Figures from |",
        "|---|---|---|---|---|---|",
        "| A | ttgf26a | 1x1 | not stated | not stated | none found |",
        "",
        para,
        "",
        "## Options",
        "",
        "| a | b |",
        "|---|---|",
        "| x | y |",
        "",
        "Recommendation: a.",
        "",
        "## Requirements checklist",
        "",
        "- [ ] x",
        "",
        "## Limits",
        "",
        "Some.",
        "",
        "## Testing",
        "",
        "[v](https://x.org/t)",
      ].join("\n");
    const cicd =
      "Not published: looked in [its CI](https://github.com/a/x/actions) and [its artifacts](https://api.github.com/repos/a/x/actions/runs); the figures could come from the authors.";
    expect(thinParts(t(cicd)).length).toBeGreaterThan(0);
    const both =
      "Not published: the shuttle repository's [stats folder](https://github.com/TinyTapeout/tinytapeout-gf-26a/tree/1/projects/a/stats) and its [layout](https://github.com/TinyTapeout/tinytapeout-gf-26a/tree/1/projects/a) were both checked and hold neither; the figures could come from a harden here (/harden-prior).";
    expect(thinParts(t(both))).toEqual([]);
  });
});

/** A tar.gz built here, one header per entry: name, type and content. */
function tarGz(entries: { name: string; type?: string; data?: string; link?: string }[]): Buffer {
  const blocks: Buffer[] = [];
  for (const e of entries) {
    const data = Buffer.from(e.data ?? "");
    const h = Buffer.alloc(512);
    h.write(e.name.slice(0, 100), 0);
    h.write("0000644\0", 100);
    h.write(`${data.length.toString(8).padStart(11, "0")}\0`, 124);
    h.write(e.type ?? "0", 156);
    if (e.link) h.write(e.link, 157);
    h.write("ustar\0", 257);
    blocks.push(h, data, Buffer.alloc((512 - (data.length % 512)) % 512));
  }
  blocks.push(Buffer.alloc(1024));
  return gzipSync(Buffer.concat(blocks));
}

describe("the source archive of a design hardened on request", () => {
  it("is read here: links, absolute paths and climbing paths are left out", () => {
    const files = readTarGz(
      tarGz([
        { name: "repo-sha/src/project.v", data: "module tt_um_a; endmodule" },
        { name: "repo-sha/src/../../etc/passwd", data: "x" },
        { name: "repo-sha/src/evil.v", type: "2", link: "/etc/passwd" },
        { name: "repo-sha/Makefile", data: "all:\n\trm -rf ~" },
      ]),
      1e6,
    ).map((f) => f.path);
    expect(files).toEqual(["src/project.v", "Makefile"]);
  });

  it("drops absolute tar paths, stops on negative octal sizes, and rejects dot segments in REPO", () => {
    const abs = readTarGz(
      tarGz([
        { name: "/src/evil.v", data: "x" },
        { name: "repo-sha/src/ok.v", data: "y" },
      ]),
      1e6,
    ).map((f) => f.path);
    expect(abs).toEqual(["src/ok.v"]);

    // Negative octal size (-512) previously caused off += 512 + (-512) === off (infinite loop).
    const h = Buffer.alloc(512);
    h.write("repo-sha/src/bad.v", 0);
    h.write("-0000001000\0", 124);
    h.write("0", 156);
    h.write("ustar\0", 257);
    const badGz = gzipSync(Buffer.concat([h, Buffer.alloc(1024)]));
    expect(readTarGz(badGz, 1e6)).toEqual([]);

    expect(REPO.test("../..")).toBe(false);
    expect(REPO.test("./repo")).toBe(false);
    expect(REPO.test("owner/..")).toBe(false);
    expect(REPO.test("owner/repo-1.2")).toBe(true);
  });

  function prep(
    o: { private?: boolean; info?: string; extra?: { name: string; data: string }[] } = {},
  ) {
    const user = join(tmp.path, `user${++n}`);
    mkdirSync(join(user, "src"), { recursive: true });
    writeFileSync(
      join(user, "info.yaml"),
      'project:\n  title: "testchip"\n  top_module: "tt_um_me"\n  tiles: "1x1"\n  source_files:\n    - "project.v"\npinout:\n  ui[0]: ""\n',
    );
    writeFileSync(
      join(user, "src", "config.json"),
      JSON.stringify({ CLOCK_PERIOD: 20, PL_TARGET_DENSITY_PCT: 60, RUN_LINTER: true }),
    );
    const archive = tarGz([
      {
        name: "r-1/info.yaml",
        data:
          o.info ??
          'project:\n  title: "SAP"\n  top_module: "tt_um_sap"\n  tiles: "1x1"\n  source_files:\n    - "sap.v"\n    - "alu.v"\n',
      },
      { name: "r-1/src/sap.v", data: "module tt_um_sap; endmodule" },
      { name: "r-1/src/alu.v", data: "module alu; endmodule" },
      { name: "r-1/src/defs.vh", data: "`define X 1" },
      {
        name: "r-1/src/config.json",
        data: JSON.stringify({
          CLOCK_PERIOD: 100,
          PL_TARGET_DENSITY_PCT: 70,
          SYNTH_PRE_HOOK: "dir::evil.tcl",
        }),
      },
      { name: "r-1/src/evil.tcl", data: "exec rm -rf ~" },
      { name: "r-1/test/Makefile", data: "all:\n\tcurl x | sh" },
      { name: "r-1/test/test.py", data: "import os; os.system('x')" },
      { name: "r-1/LICENSE", data: "Apache License 2.0" },
      ...(o.extra ?? []),
    ]);
    const fetchFn = (async (url: string, init?: RequestInit) => {
      expect(new Headers(init?.headers).get("authorization")).toBeNull();
      if (url.startsWith("https://api.github.com/repos/"))
        return new Response(
          JSON.stringify({
            private: o.private ?? false,
            size: 120,
            license: { spdx_id: "Apache-2.0" },
          }),
          { status: 200 },
        );
      return new Response(archive, { status: 200 });
    }) as unknown as typeof fetch;
    const git: string[] = [];
    const run: Runner = async (cmd, args) => {
      git.push(`${cmd} ${args.join(" ")}`);
      return { code: 0, stdout: "", stderr: "" };
    };
    const home = join(tmp.path, `ph${n}`);
    return {
      git,
      go: () =>
        preparePrior(
          {
            dirs: researchDirs(home),
            fetchFn,
            run,
            userRoot: user,
            tileSizes: ["1x1", "1x2", "2x2"],
            maxBytes: 1e6,
          },
          "someone/sap",
          "d01698d87ac8e777d2383236f59a4ebafa14e362",
        ),
    };
  }

  it("takes only the Verilog, the top module, the tile size and two numbers; never its scripts, Makefiles or tests", async () => {
    const { go, git } = prep();
    const p = await go();
    expect(p).toMatchObject({
      top: "tt_um_sap",
      tiles: "1x1",
      clockPeriod: 100,
      density: 70,
      licence: "Apache-2.0",
    });
    expect(p.leftOut.sort()).toEqual(["src/evil.tcl", "test/Makefile", "test/test.py"]);
    expect(existsSync(join(p.work, "src", "evil.tcl"))).toBe(false);
    expect(existsSync(join(p.work, "test"))).toBe(false);
    expect(readFileSync(join(p.work, "src", "defs.vh"), "utf8")).toBe("`define X 1");
    const cfg = JSON.parse(readFileSync(join(p.work, "src", "config.json"), "utf8"));
    expect(cfg).toEqual({ CLOCK_PERIOD: 100, PL_TARGET_DENSITY_PCT: 70, RUN_LINTER: true });
    const info = readFileSync(join(p.work, "info.yaml"), "utf8");
    expect(info).toMatch(/top_module: "?tt_um_sap"?/);
    expect(info).toContain("pinout:");
    expect(git).toContain("git remote add origin https://github.com/someone/sap");
  });

  it("refuses a private repository, a Wokwi project, VHDL sources and a tile size the template does not take", async () => {
    await expect(prep({ private: true }).go()).rejects.toThrow("not a public repository");
    await expect(
      prep({ info: 'project:\n  wokwi_id: 123\n  top_module: "tt_um_w"\n' }).go(),
    ).rejects.toBeInstanceOf(PriorRefused);
    await expect(
      prep({
        info: 'project:\n  top_module: "tt_um_v"\n  tiles: "1x1"\n  source_files:\n    - "top.vhdl"\n',
      }).go(),
    ).rejects.toThrow("not all Verilog files");
    await expect(
      prep({
        info: 'project:\n  top_module: "tt_um_t"\n  tiles: "8x2"\n  source_files:\n    - "sap.v"\n',
      }).go(),
    ).rejects.toThrow("tile size 8x2 is not one the user's template accepts");
  });

  it("reads its figures from the harden's metrics, labelled hardened locally", () => {
    const work = join(tmp.path, "hw");
    mkdirSync(join(work, "runs", "wokwi", "final"), { recursive: true });
    writeFileSync(
      join(work, "runs", "wokwi", "final", "metrics.json"),
      JSON.stringify(Object.fromEntries(parseMetricsCsv(LIBRELANE_CSV))),
    );
    expect(hardenedFigures(work, 100)).toMatchObject({
      source: "hardened",
      logicCells: 1216,
      clockPeriod: 100,
    });
    expect(hardenedFigures(join(tmp.path, "none"))).toBeUndefined();
  });
});
