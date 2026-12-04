// /chip-art's real check (ADR 0013): the precheck tools image's recipe, its build commands and tag,
// the PDK it needs, the commands it runs per PDK, and the pins check against upstream.
import { writeFileSync } from "node:fs";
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
  checkPdkRoot,
  checkScript,
  loadPins,
  type PrecheckPin,
  precheckBuildCommands,
  precheckImage,
  precheckOfferWords,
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
    const sky = checkScript("sky130A", "/p/a.gds", "x_art", "/o");
    expect(sky).toContain("magic_drc.tcl /p/a.gds x_art");
    expect(sky).toContain("tech-files/sky130A_mr.drc -rd beol=true -rd input=/p/a.gds -rd thr=1");
    expect(sky).toContain("-rd offgrid=true");
    expect(sky).toContain("zeroarea.rb.drc -rd zero_area=true");
    const ihp = checkScript("ihp-sg13cmos5l", "/p/a.gds", "x_art", "/o");
    expect(ihp).toContain('ihp-sg13cmos5l.drc" -rd sg13cmos5l=true -rd input=/p/a.gds -rd thr=1');
    const gf = checkScript("gf180mcuD", "/p/a.gds", "x_art", "/o");
    expect(gf).toContain(
      "-rd topcell=x_art -rd variant=gf180mcuD -rd run_mode=deep -rd threads=1 -rd decks=all,-density,-antenna",
    );
    expect(() => checkScript("other", "/p", "c", "/o")).toThrow();
  });

  it("shell-quotes paths with spaces or metacharacters in checkScript", () => {
    const script = checkScript("sky130A", "/my chip/a'b.gds", "x_art", "/my out/dir");
    expect(script).toContain("'/my chip/a'\\''b.gds'");
    expect(script).toContain("'/my out/dir/exit'");
    expect(script).toContain("-rd 'input=/my chip/a'\\''b.gds'");
    expect(script).toContain("-rd 'report=/my out/dir/beol.xml'");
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
