// /chip-art's real check (ADR 0013): the precheck tools image's recipe, its build commands and tag,
// the PDK it needs, the commands it runs per PDK, and the pins check against upstream.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  checkPins,
  PRECHECK_NIX_URL,
  PYPI_PILLOW_URL,
  parsePrecheckKlayoutNixpkgs,
  parsePrecheckNixpkgs,
  precheckFilesChanged,
} from "../src/eda/pins-check.js";
import {
  buildScript,
  CHECK_NAMES,
  type CheckLef,
  checkPdkRoot,
  checkScript,
  loadPins,
  PRECHECK_MAGIC_DRC_PDKS,
  PRECHECK_TECH_LEF,
  type PrecheckPin,
  parseLefReadLog,
  parseMagicReadErrors,
  precheckBuildCommands,
  precheckImage,
  precheckOfferWords,
  REAL_CHECK_LIMIT_MS,
  runRealCheck,
  toolDirs,
} from "../src/index.js";
import { tempDir } from "./helpers.ts";

const pins = loadPins();
const pin = pins.precheck;
const dirs = toolDirs("/home/u");

describe("the precheck tools image", () => {
  it("builds CI precheck's two nixpkgs pins in a throwaway nix container and imports the result", () => {
    const script = buildScript(pin);
    expect(script).toContain(`archive/${pin.nixpkgs.base}.tar.gz`);
    expect(script).toContain(`archive/${pin.nixpkgs.klayout}.tar.gz`);
    expect(script).toContain("tar -C /out -cf - . >&3");
    const img = precheckImage(pin, dirs);
    expect(img.tag).toMatch(/^tapeloop-precheck:[0-9a-f]{12}$/);
    expect(img.dir).toBe(`/home/u/.tapeloop/toolchain/precheck/${img.tag.split(":")[1]}`);
    expect(precheckImage(pin, dirs).tag).toBe(img.tag);
    const moved = precheckImage(
      { ...pin, nixpkgs: { ...pin.nixpkgs, klayout: "a".repeat(40) } },
      dirs,
    );
    expect(moved.tag).not.toBe(img.tag);
  });

  it("shows every command: the clone at the pinned commit, the pipeline into docker import, the version check, removing nix's image", () => {
    const img = precheckImage(pin, dirs);
    const cmds = precheckBuildCommands(pin, img, true);
    expect(cmds[0]).toEqual([
      "git",
      "clone",
      "--quiet",
      "--filter=blob:none",
      pin.ttSupportTools.repository,
      `${img.dir}/tt-support-tools`,
    ]);
    expect(cmds[1]).toEqual([
      "git",
      "-C",
      `${img.dir}/tt-support-tools`,
      "checkout",
      "--quiet",
      pin.ttSupportTools.commit,
    ]);
    expect(cmds[2]?.[0]).toBe("bash");
    expect(cmds[2]?.[2]).toMatch(
      /^set -o pipefail; docker run --rm -v .*:\/recipe:ro nixos\/nix:2\.19\.1@sha256:[0-9a-f]{64} sh \/recipe\/build\.sh \| docker import --change 'ENV PATH=\/env\/bin'/,
    );
    expect(cmds[3]?.join(" ")).toContain(
      `test "$(magic --version)" = "${pin.magic}" && test "$(klayout -v)" = "KLayout ${pin.klayout}"`,
    );
    expect(cmds[4]).toEqual(["docker", "image", "rm", pin.nixImage]);
    expect(precheckBuildCommands(pin, img, false)).toHaveLength(4);
    const words = precheckOfferWords(pins, img);
    expect(words).toContain(`about ${pin.imageSize} once built`);
    expect(words).toContain(`about ${pin.buildSpace} of Docker's space while it builds`);
  });

  it("uses the PDK at precheck's version: its own root, or a LibreLane root holding the same version", () => {
    const sky = pins.templates.sky;
    if (!sky) throw new Error("no sky pin");
    const r = checkPdkRoot(dirs, sky);
    expect(r.root).toBe(
      `/home/u/.tapeloop/toolchain/pdk/precheck-${sky.precheckPdk?.slice(0, 12)}`,
    );
    expect(r.ready).toBe(false);
    expect(r.version).toBe(sky.precheckPdk);
  });

  it("runs precheck's own scripts and variables for each PDK", () => {
    const lef = { file: "/p/a.lef" };
    const sky = checkScript("sky130A", "/p/a.gds", "x_art", "/o", lef);
    expect(sky).toContain("magic_drc.tcl /p/a.gds x_art");
    expect(sky).toContain("tech-files/sky130A_mr.drc -rd beol=true -rd input=/p/a.gds -rd thr=1");
    expect(sky).toContain("-rd offgrid=true");
    expect(sky).toContain("zeroarea.rb.drc -rd zero_area=true");
    const ihp = checkScript("ihp-sg13cmos5l", "/p/a.gds", "x_art", "/o", lef);
    expect(ihp).toContain('ihp-sg13cmos5l.drc" -rd sg13cmos5l=true -rd input=/p/a.gds -rd thr=1');
    const gf = checkScript("gf180mcuD", "/p/a.gds", "x_art", "/o", lef);
    expect(gf).toContain(
      "-rd topcell=x_art -rd variant=gf180mcuD -rd run_mode=deep -rd threads=1 -rd decks=all,-density,-antenna",
    );
    expect(() => checkScript("other", "/p", "c", "/o", lef)).toThrow();
  });

  // tt-support-tools precheck/precheck.py at 53ac72e: magic_lef_read() at 105-119 (run_magic at
  // 59-78), tech_lef at tech_data.py:180-183, the check's techs at precheck.py:580-584;
  // special_cl_check() at 396-404 (klayout_drc at 147-163), its techs at 655-659.
  it("runs Magic's LEF read on sky130A and gf180mcuD, as precheck.py does, and not on ihp", () => {
    const read = (pdk: string) =>
      checkScript(pdk, "/p/a.gds", "x_art", "/o", { file: "/p/x_art.lef" })
        .split("\n")
        .filter((l) => l.includes("magic_lef_read"));
    expect(read("sky130A")).toEqual([
      'cd /opt/tt-support-tools/precheck && magic -noconsole -dnull -rcfile "$PDK_ROOT/$PDK/libs.tech/magic/$PDK.magicrc" /opt/tt-support-tools/precheck/magic_lef_read.tcl "$PDK_ROOT/$PDK/libs.ref/sky130_fd_sc_hd/techlef/sky130_fd_sc_hd__nom.tlef" /p/x_art.lef x_art < /dev/null > /o/magic_lef_read.log 2>&1; echo "magic_lef_read $?" >> /o/exit',
    ]);
    expect(read("gf180mcuD")).toEqual([
      'cd /opt/tt-support-tools/precheck && magic -noconsole -dnull -rcfile "$PDK_ROOT/$PDK/libs.tech/magic/$PDK.magicrc" /opt/tt-support-tools/precheck/magic_lef_read.tcl "$PDK_ROOT/$PDK/libs.ref/gf180mcu_fd_sc_mcu7t5v0/techlef/gf180mcu_fd_sc_mcu7t5v0__nom.tlef" /p/x_art.lef x_art < /dev/null > /o/magic_lef_read.log 2>&1; echo "magic_lef_read $?" >> /o/exit',
    ]);
    expect(read("ihp-sg13cmos5l")).toEqual([]);
    expect(Object.keys(PRECHECK_TECH_LEF).sort()).toEqual(["gf180mcuD", "sky130A"]);
  });

  it("on analog, has Magic write the art cell's LEF as the export does, then reads that", () => {
    const sky = checkScript("sky130A", "/p/a.gds", "x_art", "/o", { export: true });
    const lines = sky.split("\n");
    const w = lines.findIndex((l) => l.includes("lef_write.tcl /p/a.gds x_art /o/x_art.lef"));
    expect(w).toBeGreaterThan(0);
    expect(lines[w]).toContain("cd /o && magic -noconsole -dnull");
    expect(lines[w]).toContain('echo "lef_write $?" >> /o/exit');
    expect(lines[w - 1]).toBe(
      "printf '%s\\n' 'gds read [lindex $argv end-2]' 'load [lindex $argv end-1]' 'lef write [lindex $argv end] -pinonly' 'quit -noprompt' > /o/lef_write.tcl",
    );
    expect(lines[w + 1]).toContain("magic_lef_read.tcl");
    expect(lines[w + 1]).toContain('__nom.tlef" /o/x_art.lef x_art < /dev/null');
    // ihp has no LEF read, so nothing is written either.
    expect(checkScript("ihp-sg13cmos5l", "/p/a.gds", "x", "/o", { export: true })).not.toContain(
      "lef",
    );
  });

  it("runs the Special CL deck on sky130A only, with precheck.py's variables", () => {
    const sky = checkScript("sky130A", "/p/a.gds", "x_art", "/o", { file: "/p/x.lef" });
    expect(sky).toContain(
      'klayout -b -r /opt/tt-support-tools/precheck/tech-files/sky130_special_cl.drc -rd special_cl=true -rd input=/p/a.gds -rd thr=$(nproc) -rd top_cell=x_art -rd report=/o/special_cl.xml -rd report_file=/o/special_cl.xml > /o/special_cl.log 2>&1; echo "special_cl $?" >> /o/exit',
    );
    for (const pdk of ["gf180mcuD", "ihp-sg13cmos5l"])
      expect(checkScript(pdk, "/p/a.gds", "x_art", "/o", { file: "/p/x.lef" })).not.toContain(
        "special_cl",
      );
  });

  it("finds each LEF read error as precheck.py does, by its message", () => {
    const log = [
      'LEF read, Line 252 (Message): Unknown keyword "ANTENNAMODEL" in LEF file; ignoring.',
      "LEF read: Processed 801 lines.",
      `LEF read, Line 15 (Error): Don't know how to parse layer "met9"`,
      "LEF read, Line 15 (Error): Try adding this name to the LEF techfile section",
      `LEF read, Line 19 (Error): Don't know how to parse layer "met9"`,
      "LEF read, Line 18 (Warning):    Macro does not define size:  computing from geometry",
      "LEF Read: encountered 3 errors total.",
      "LEF shapes extend to (0.000, 0.000) - (170.000, 120.000), outside the macro SIZE (0.000, 0.000) - (161.000, 111.520)",
    ].join("\n");
    expect(parseLefReadLog(log)).toEqual([
      { rule: `Don't know how to parse layer "met9"`, count: 2 },
      { rule: "Try adding this name to the LEF techfile section", count: 1 },
      {
        rule: "LEF shapes extend to (0.000, 0.000) - (170.000, 120.000), outside the macro SIZE (0.000, 0.000) - (161.000, 111.520)",
        count: 1,
      },
    ]);
    expect(parseLefReadLog("LEF read: Processed 20 lines.\n")).toEqual([]);
  });

  // tt-support-tools precheck/precheck.py at 53ac72e: "Magic DRC" runs on sky130A only (575-579),
  // and fails on MAGIC_READ_ERROR (55) in Magic's output (93-97).
  it("runs Magic DRC exactly where CI's precheck runs it", () => {
    expect(PRECHECK_MAGIC_DRC_PDKS).toEqual(["sky130A"]);
    for (const pdk of ["sky130A", "gf180mcuD", "ihp-sg13cmos5l"]) {
      const script = checkScript(pdk, "/p/a.gds", "x_art", "/o", { file: "/p/x.lef" });
      expect(script.includes("magic_drc.tcl"), pdk).toBe(PRECHECK_MAGIC_DRC_PDKS.includes(pdk));
    }
    // Its output and errors go to one log, which the check reads for read errors.
    expect(checkScript("sky130A", "/p/a.gds", "x_art", "/o", { file: "/p/x.lef" })).toContain(
      "/o/magic_drc.mag > /o/magic.log 2>&1",
    );
  });

  it("finds GDS read errors with precheck's pattern: every match, never one with a Warning after it", () => {
    const log = [
      'Reading "x_art".',
      'Error while reading cell "x_art" (byte position 150): Unknown layer/datatype in boundary, layer=71 type=10',
      'Error while reading cell "x_art" (byte position 196): Warning:  calma units at max scale; value rounded',
      'Error while reading cell "y" (byte position 300): Unknown layer/datatype in boundary, layer=200 type=0',
      'Error while reading cell "y" (byte position 900): Unknown layer/datatype in boundary, layer=200 type=0',
      "[INFO]: Loading x_art",
    ].join("\n");
    expect(parseMagicReadErrors(log)).toEqual([
      {
        message:
          'Error while reading cell "x_art": Unknown layer/datatype in boundary, layer=71 type=10',
        detail: "Unknown layer/datatype in boundary, layer=71 type=10",
        line: 2,
        count: 1,
      },
      {
        message:
          'Error while reading cell "y": Unknown layer/datatype in boundary, layer=200 type=0',
        detail: "Unknown layer/datatype in boundary, layer=200 type=0",
        line: 4,
        count: 2,
      },
    ]);
    expect(parseMagicReadErrors('Reading "x".\nNo errors found.\n')).toEqual([]);
  });

  it("shell-quotes paths with spaces or metacharacters in checkScript", () => {
    const script = checkScript("sky130A", "/my chip/a'b.gds", "x_art", "/my out/dir", {
      file: "/my chip/x art.lef",
    });
    expect(script).toContain("'/my chip/a'\\''b.gds'");
    expect(script).toContain("'/my out/dir/exit'");
    expect(script).toContain("-rd 'input=/my chip/a'\\''b.gds'");
    expect(script).toContain("-rd 'report=/my out/dir/beol.xml'");
    expect(script).toContain(`__nom.tlef" '/my chip/x art.lef' x_art < /dev/null`);
  });

  it("never reports clean:true when docker exits 0 without recording any check results", async () => {
    const tmp = tempDir("tapeloop-precheck-empty-");
    try {
      const out = join(tmp.path, "out");
      const r1 = await runRealCheck({
        image: "tapeloop-precheck:test",
        pdk: "sky130A",
        pdkRoot: tmp.path,
        gds: join(tmp.path, "a.gds"),
        cell: "x_art",
        out,
        lef: { file: join(tmp.path, "a.lef") },
        root: tmp.path,
        run: async () => ({ code: 0, stdout: "", stderr: "" }),
      });
      expect(r1.ran).toBe(false);
      expect(r1.clean).toBe(false);

      // Empty exit file should also fail rather than claim clean.
      writeFileSync(join(out, "exit"), "\n");
      const r2 = await runRealCheck({
        image: "tapeloop-precheck:test",
        pdk: "sky130A",
        pdkRoot: tmp.path,
        gds: join(tmp.path, "a.gds"),
        cell: "x_art",
        out,
        lef: { file: join(tmp.path, "a.lef") },
        root: tmp.path,
        run: async () => ({ code: 0, stdout: "", stderr: "" }),
      });
      expect(r2.ran).toBe(false);
      expect(r2.clean).toBe(false);
    } finally {
      tmp.cleanup();
    }
  });
});

describe("a real check stopped part way (2026-12-05, a throttled CPU)", () => {
  const base = (tmpPath: string) => ({
    image: "tapeloop-precheck:test",
    pdk: "sky130A",
    pdkRoot: tmpPath,
    gds: join(tmpPath, "a.gds"),
    cell: "x_art",
    out: join(tmpPath, "out"),
    lef: { file: join(tmpPath, "a.lef") },
    root: tmpPath,
  });

  it("at its time limit: says it ran out of time, and removes the container it named", async () => {
    const tmp = tempDir("tapeloop-precheck-limit-");
    try {
      const cmds: string[][] = [];
      const o = base(tmp.path);
      const r = await runRealCheck({
        ...o,
        run: async (cmd, args, opts) => {
          cmds.push([cmd, ...args]);
          if (args[0] !== "run") return { code: 0, stdout: "", stderr: "" };
          expect(opts.timeoutMs).toBe(REAL_CHECK_LIMIT_MS);
          // Magic finished clean before the limit; KLayout's parts never ran.
          writeFileSync(join(o.out, "exit"), "magic 0\nmagic_lef_read 0\n");
          writeFileSync(
            join(o.out, "magic_drc.txt"),
            "x_art\n----------------------------------------\n[INFO] COUNT: 0\n",
          );
          writeFileSync(join(o.out, "magic_lef_read.log"), "");
          return { code: 124, stdout: "", stderr: "docker: timed out" };
        },
      });
      expect(r.ran).toBe(false);
      expect(r.clean).toBe(false);
      expect(r.line).toBe(
        "The real check ran out of time: it was stopped after 5 minutes (logs in out).",
      );
      const name = cmds[0]?.[cmds[0].indexOf("--name") + 1];
      expect(name).toMatch(/^tapeloop-artcheck-/);
      expect(cmds[1]).toEqual(["docker", "rm", "-f", name]);
    } finally {
      tmp.cleanup();
    }
  });

  it("with a part that recorded no exit: not clean, and names the parts that did not run", async () => {
    const tmp = tempDir("tapeloop-precheck-partial-");
    try {
      const o = base(tmp.path);
      const r = await runRealCheck({
        ...o,
        run: async () => {
          writeFileSync(join(o.out, "exit"), "magic 0\nmagic_lef_read 0\n");
          writeFileSync(
            join(o.out, "magic_drc.txt"),
            "x_art\n----------------------------------------\n[INFO] COUNT: 0\n",
          );
          writeFileSync(join(o.out, "magic_lef_read.log"), "");
          return { code: 0, stdout: "", stderr: "" };
        },
      });
      expect(r.ran).toBe(false);
      expect(r.clean).toBe(false);
      expect(r.line).toMatch(/^The real check did not finish: .*KLayout/);
    } finally {
      tmp.cleanup();
    }
  });
});

// The reports below are the real check's own, from the controls of ADR 0013's amendment of
// 2026-12-05 (fixtures/art/README.md): what each part writes, read back as the panel and tt_art do.
describe("reading the real check's reports (ADR 0013, Amendments, 2026-12-05)", () => {
  const FIX = new URL("fixtures/art/reports/", import.meta.url);
  const fix = (f: string) => readFileSync(new URL(f, FIX), "utf8");
  /** Runs the check with a fake docker that leaves these files (name to content) in the out dir. */
  const fake = async (
    pdk: string,
    files: Record<string, string>,
    lef: CheckLef = { file: "/l" },
  ) => {
    const tmp = tempDir("tapeloop-precheck-read-");
    try {
      const out = join(tmp.path, "out");
      const cmds: string[][] = [];
      const r = await runRealCheck({
        image: "tapeloop-precheck:test",
        pdk,
        pdkRoot: tmp.path,
        gds: join(tmp.path, "x_art.gds"),
        cell: "x_art",
        out,
        lef,
        root: tmp.path,
        run: async (cmd, args) => {
          cmds.push([cmd, ...args]);
          for (const [f, text] of Object.entries(files)) writeFileSync(join(out, f), text);
          return { code: 0, stdout: "", stderr: "" };
        },
      });
      return { r, cmds };
    } finally {
      tmp.cleanup();
    }
  };
  const empty = fix("sky-clean-zero_area.xml");
  const skyClean = {
    "magic_drc.txt": fix("sky-clean-magic_drc.txt"),
    "magic_lef_read.log": fix("sky-clean-magic_lef_read.log"),
    "beol.xml": empty,
    "offgrid.xml": empty,
    "zero_area.xml": empty,
    "special_cl.xml": empty,
  };
  const skyExit = "magic 0\nmagic_lef_read 0\nbeol 0\noffgrid 0\nzero_area 0\nspecial_cl 0\n";

  it("names every part as CI's precheck does, and says what ran when nothing is found", async () => {
    const { r } = await fake("sky130A", { ...skyClean, exit: skyExit });
    expect(r.ran).toBe(true);
    expect(r.clean).toBe(true);
    expect(r.line).toMatch(
      /^Real check clean: precheck's Magic DRC, Magic LEF read, KLayout rules and Special CL check found nothing \(/,
    );
    expect(CHECK_NAMES).toMatchObject({
      magic: "Magic DRC",
      magic_lef_read: "Magic LEF read",
      beol: "KLayout BEOL",
      offgrid: "KLayout offgrid",
      zero_area: "KLayout zero area",
      special_cl: "Special CL check",
      sg13cmos5l: "KLayout SG13CMOS5L DRC",
      gf180mcuD: "KLayout GF180MCU DRC",
    });
  });

  it("finds a LEF Magic's LEF read rejects, under Magic LEF read, on sky130A and gf180mcuD", async () => {
    const sky = await fake("sky130A", {
      ...skyClean,
      "magic_lef_read.log": fix("sky-lef-control-magic_lef_read.log"),
      exit: skyExit,
    });
    expect(sky.r.ran).toBe(true);
    expect(sky.r.findings).toEqual([
      { check: "Magic LEF read", rule: "Bad port geometry: RECT requires 4 values.", count: 1 },
    ]);
    expect(sky.r.line).toMatch(
      /^Real check found 1 problem \(Magic LEF read\): Bad port geometry: RECT requires 4 values\. ×1/,
    );
    const gf = await fake("gf180mcuD", {
      "magic_lef_read.log": fix("gf-lef-control-magic_lef_read.log"),
      "gf180mcuD.xml": empty,
      "zero_area.xml": empty,
      exit: "magic_lef_read 0\ngf180mcuD 0\nzero_area 0\n",
    });
    expect(gf.r.findings).toEqual([
      { check: "Magic LEF read", rule: "Bad port geometry: RECT requires 4 values.", count: 1 },
    ]);
  });

  // The read control of ADR 0013's amendment of 2026-12-05 (GDS read errors): a met4.blockage
  // (71/10) rectangle in the sky art, which precheck's layer check accepts and the sky130A tech
  // file's cifinput does not map. Magic skips it, exits 0 and finds no DRC error.
  it("finds a shape Magic could not read, under Magic DRC, though Magic exited 0 and found no error", async () => {
    const { r } = await fake("sky130A", {
      ...skyClean,
      "magic.log": fix("sky-read-control-magic.log"),
      exit: skyExit,
    });
    expect(r.ran).toBe(true);
    expect(r.findings).toEqual([
      {
        check: "Magic DRC",
        rule: "Unknown layer/datatype in boundary, layer=71 type=10",
        count: 1,
      },
    ]);
    expect(r.line).toMatch(
      /^Real check found 1 problem \(Magic DRC\): Unknown layer\/datatype in boundary, layer=71 type=10 ×1/,
    );
    // The clean art's own log has none.
    const clean = await fake("sky130A", {
      ...skyClean,
      "magic.log": fix("sky-clean-magic.log"),
      exit: skyExit,
    });
    expect(clean.r.clean).toBe(true);
    // As precheck.py, the read error fails the check even when Magic wrote no report.
    const { "magic_drc.txt": _report, ...noReport } = skyClean;
    const unread = await fake("sky130A", {
      ...noReport,
      "magic.log": fix("sky-read-control-magic.log"),
      exit: skyExit.replace("magic 0", "magic 1"),
    });
    expect(unread.r.ran).toBe(true);
    expect(unread.r.findings.map((f) => f.check)).toEqual(["Magic DRC"]);
  });

  it("finds a GDS the Special CL deck rejects, under Special CL check", async () => {
    const { r } = await fake("sky130A", {
      ...skyClean,
      "special_cl.xml": fix("sky-special-cl-control.xml"),
      exit: skyExit,
    });
    expect(r.findings).toEqual([{ check: "Special CL check", rule: "hvi.width", count: 1 }]);
    expect(r.line).toMatch(/^Real check found 1 problem \(Special CL check\): hvi\.width ×1/);
  });

  it("says the check did not finish when Magic could not read the LEF at all, or could not write it", async () => {
    const unread = await fake("sky130A", {
      ...skyClean,
      "magic_lef_read.log": "Cannot read /l\n",
      exit: skyExit.replace("magic_lef_read 0", "magic_lef_read 1"),
    });
    expect(unread.r.ran).toBe(false);
    expect(unread.r.line).toContain("Magic LEF read failed to run");
    const unwritten = await fake(
      "sky130A",
      { ...skyClean, exit: `magic 0\nlef_write 1\n${skyExit.slice("magic 0\n".length)}` },
      { export: true },
    );
    expect(unwritten.r.ran).toBe(false);
    expect(unwritten.r.line).toContain("Magic LEF write failed to run");
  });

  it("mounts a LEF outside the home directory into the container", async () => {
    const { cmds } = await fake("gf180mcuD", {}, { file: "/elsewhere/x_art.lef" });
    const args = cmds[0] ?? [];
    expect(args.join(" ")).toContain("-v /elsewhere/x_art.lef:/elsewhere/x_art.lef");
  });
});

describe("the pins check (ADR 0013)", () => {
  const nix = (base: string, kl: string) =>
    `{ pkgs ? import (fetchTarball "https://github.com/NixOS/nixpkgs/archive/${base}.tar.gz")\n    { }\n,\n}:\nlet\n  klayoutPkgs = import\n    (fetchTarball\n      "https://github.com/NixOS/nixpkgs/archive/${kl}.tar.gz")\n    { };\nin pkgs.mkShell {}\n`;

  it("reads both nixpkgs pins from precheck/default.nix", () => {
    const text = nix(pin.nixpkgs.base, pin.nixpkgs.klayout);
    expect(parsePrecheckNixpkgs(text)).toBe(pin.nixpkgs.base);
    expect(parsePrecheckKlayoutNixpkgs(text)).toBe(pin.nixpkgs.klayout);
    expect(
      precheckFilesChanged(
        JSON.stringify({
          files: [{ filename: "precheck/precheck.py" }, { filename: "project.py" }],
        }),
      ),
    ).toEqual(["precheck/precheck.py"]);
  });

  const run = (head: string) => async (cmd: string, args: string[]) =>
    cmd === "git" && args[0] === "ls-remote"
      ? { code: 0, stdout: `${head}\tHEAD\n`, stderr: "" }
      : { code: 0, stdout: "", stderr: "" };
  const fetch =
    (o: { base?: string; kl?: string; changed?: string[]; pillow?: string }) =>
    async (url: string) => {
      if (url === PRECHECK_NIX_URL)
        return nix(o.base ?? pin.nixpkgs.base, o.kl ?? pin.nixpkgs.klayout);
      if (url.includes("/compare/"))
        return JSON.stringify({ files: (o.changed ?? []).map((filename) => ({ filename })) });
      if (url === PYPI_PILLOW_URL)
        return JSON.stringify({ info: { version: o.pillow ?? pins.art.pillow } });
      throw new Error(`HTTP 404 ${url}`);
    };
  const deps = (o: Parameters<typeof fetch>[0], head = pin.ttSupportTools.commit) => ({
    fetchText: fetch(o),
    run: run(head) as never,
    precheck: pin as PrecheckPin,
    art: pins.art,
  });

  it("is ok when precheck's environment and files and Pillow are as pinned", async () => {
    const f = (await checkPins([], deps({}))).filter((x) =>
      /precheck|Pillow|check image/.test(x.message),
    );
    expect(f.filter((x) => x.status === "warn")).toEqual([]);
    expect(f.map((x) => x.message).join("\n")).toMatch(
      /check image \(Magic 8\.3\.568, KLayout 0\.30\.8\) matches CI/,
    );
  });

  it("warns when precheck's nixpkgs moved, when precheck's files changed upstream, and when Pillow has a newer release", async () => {
    const mine = (f: Awaited<ReturnType<typeof checkPins>>) =>
      f.filter((x) => !/^Could not (read|list) /.test(x.message));
    const moved = mine(await checkPins([], deps({ kl: "e".repeat(40) })));
    expect(moved.find((x) => x.status === "warn")?.message).toMatch(
      /re-pin precheck in data\/versions\.json.* CI's KLayout moved: set viewer\.klayout/,
    );
    const magicOnly = mine(await checkPins([], deps({ base: "e".repeat(40) })));
    expect(magicOnly.find((x) => x.status === "warn")?.message).not.toMatch(/CI's KLayout moved/);
    const files = mine(
      await checkPins(
        [],
        deps({ changed: ["precheck/tech-files/sky130A_mr.drc"] }, "f".repeat(40)),
      ),
    );
    const w = files.find((x) => x.status === "warn");
    expect(w?.message).toMatch(/changed precheck's files .*sky130A_mr\.drc/);
    expect(w?.topic).toBe("tool");
    const same = await checkPins([], deps({ changed: [] }, "f".repeat(40)));
    expect(same.find((x) => /without changing precheck/.test(x.message))?.status).toBe("info");
    const pil = mine(await checkPins([], deps({ pillow: "99.0.0" })));
    expect(pil.find((x) => x.status === "warn")?.message).toMatch(/Pillow 99\.0\.0 is on PyPI/);
  });
});
