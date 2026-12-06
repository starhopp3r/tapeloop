// The renderer's environment for /view-chip (ADR 0012): what is checked, and the commands offered.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  checkPins,
  klayoutApartWords,
  klayoutNewerWords,
  PYPI_KLAYOUT_URL,
  pypiLatest,
} from "../src/eda/pins-check.js";
import { toolDirs } from "../src/eda/toolenv.js";
import type { RunOptions, RunResult } from "../src/project/run.js";
import {
  chipLayout,
  exportProvenance,
  hardenProvenance,
  librelaneImages,
  presentRendererImage,
  runName,
  viewerSetup,
} from "../src/view/env.js";
import { tempDir } from "./helpers.ts";

const dirs = toolDirs("/home/u");
const pins = { viewer: { klayout: "0.30.8", verified: "2026-11-27" } };
const VENV = "/home/u/.tapeloop/toolchain/venvs/klayout-0.30.8";
const PY = `${VENV}/bin/python`;

type Answer = Partial<RunResult>;
function runner(answers: (cmd: string, args: string[]) => Answer) {
  const calls: string[] = [];
  const run = async (cmd: string, args: string[], _o: RunOptions): Promise<RunResult> => {
    calls.push([cmd, ...args].join(" "));
    return { code: 0, stdout: "", stderr: "", ...answers(cmd, args) };
  };
  return { run, calls };
}
const argv = (r: Awaited<ReturnType<typeof viewerSetup>>) =>
  r.ready ? [] : r.commands.map((c) => c.argv.join(" "));

describe("viewerSetup", () => {
  it("is ready when the environment's Python starts and has the pinned KLayout", async () => {
    const { run } = runner((cmd, args) =>
      cmd === PY && args.join(" ").includes("klayout")
        ? { stdout: "0.30.8\n" }
        : { stdout: "3.12\n" },
    );
    const r = await viewerSetup(run, "/p", pins, { dirs, exists: () => true });
    expect(r).toEqual({ ready: true, python: PY, klayout: "0.30.8" });
  });

  it("offers only the install when KLayout is missing or another version", async () => {
    for (const k of [
      { code: 1, stderr: "ModuleNotFoundError: No module named 'klayout'" },
      { stdout: "0.29.12\n" },
    ]) {
      const { run } = runner((cmd, args) =>
        cmd === PY && args.join(" ").includes("klayout") ? k : { stdout: "3.12\n" },
      );
      const r = await viewerSetup(run, "/p", pins, { dirs, exists: () => true });
      expect(argv(r)).toEqual([`${PY} -m pip install --disable-pip-version-check klayout==0.30.8`]);
    }
  });

  it("removes and remakes an environment whose Python does not start", async () => {
    const { run } = runner((cmd) =>
      cmd === PY
        ? {
            code: 1,
            stderr:
              "Fatal Python error: init_fs_encoding\nModuleNotFoundError: No module named 'encodings'\n\nCurrent thread 0x1 (most recent call first):\n  <no Python frame>\n",
          }
        : { stdout: "uv 0.13.4\n" },
    );
    const r = await viewerSetup(run, "/p", pins, { dirs, exists: () => true });
    expect(r.ready).toBe(false);
    if (r.ready) return;
    expect(r.why).toContain("is broken");
    expect(r.why).toContain("No module named 'encodings'");
    expect(argv(r)).toEqual([
      `rm -rf ${VENV}`,
      `uv venv --python 3.12 --seed ${VENV}`,
      `${PY} -m pip install --disable-pip-version-check klayout==0.30.8`,
    ]);
  });

  it("remakes an environment made with another Python", async () => {
    const { run } = runner((cmd) =>
      cmd === PY ? { stdout: "3.13\n" } : { stdout: "uv 0.13.4\n" },
    );
    const r = await viewerSetup(run, "/p", pins, { dirs, exists: () => true });
    expect(argv(r)[0]).toBe(`rm -rf ${VENV}`);
  });

  it("makes a new environment with uv when it is installed", async () => {
    const { run } = runner(() => ({ stdout: "uv 0.13.4\n" }));
    const r = await viewerSetup(run, "/p", pins, { dirs, exists: () => false });
    expect(argv(r)).toEqual([
      `uv venv --python 3.12 --seed ${VENV}`,
      `${PY} -m pip install --disable-pip-version-check klayout==0.30.8`,
    ]);
  });

  it("without uv, uses the real path of a local Python 3.11 or 3.12, never a link", async () => {
    const { run } = runner((cmd) =>
      cmd === "uv"
        ? { code: 127 }
        : cmd === "python3.12"
          ? { stdout: "3.12\n/opt/python/3.12/bin/python3.12\n" }
          : { code: 127 },
    );
    const r = await viewerSetup(run, "/p", pins, { dirs, exists: () => false });
    expect(argv(r)[0]).toBe(`/opt/python/3.12/bin/python3.12 -m venv ${VENV}`);
  });

  it("says what is missing when there is neither uv nor a usable Python", async () => {
    const { run } = runner((cmd) =>
      cmd === "python3" ? { stdout: "3.9\n/usr/bin/python3\n" } : { code: 127 },
    );
    const r = await viewerSetup(run, "/p", pins, { dirs, exists: () => false });
    expect(r).toMatchObject({ ready: false, commands: [] });
    if (!r.ready) expect(r.why).toContain("no Python 3.11 or 3.12");
  });
});

describe("chipLayout", () => {
  const sky = {
    kind: "digital" as const,
    pin: { pdk: "sky130A", librelane: "3.0.14", precheckPdk: null },
  };
  const analog = {
    kind: "analog" as const,
    pin: {
      pdk: "sky130A",
      librelane: null,
      precheckPdk: "0536d02d875c8f67dd7cca3902ac457e62f20005",
    },
  };
  let t: ReturnType<typeof tempDir>;
  afterEach(() => t.cleanup());
  const project = (top?: string) => {
    t = tempDir();
    writeFileSync(
      join(t.path, "info.yaml"),
      top ? `project:\n  top_module: "${top}"\n` : "project: {}\n",
    );
    return t.path;
  };
  const lyp = (home: string, root: string, pdk: string) => {
    const dir = join(
      home,
      ".tapeloop",
      "toolchain",
      "pdk",
      root,
      pdk,
      "libs.tech",
      "klayout",
      "tech",
    );
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${pdk}.lyp`), "<layer-properties/>");
  };

  it("says how to get a layout when the harden has not run, without looking further", () => {
    const root = project("tt_um_x");
    const r = chipLayout(root, sky as never, { dirs: toolDirs(join(root, "home")) });
    expect(r).toEqual({
      found: false,
      why: "There is no layout yet: runs/wokwi/final/gds/tt_um_x.gds does not exist.",
      how: "Harden the design first (ask the agent to harden, or /harden), then run /view-chip again.",
    });
  });

  it("on the analog template, says to export gds/ from Magic", () => {
    const root = project("tt_um_a");
    const r = chipLayout(root, analog as never, { dirs: toolDirs(join(root, "home")) });
    expect(r.found).toBe(false);
    if (!r.found) {
      expect(r.why).toContain("gds/tt_um_a.gds does not exist");
      expect(r.how).toContain("export it to gds/");
    }
  });

  it("needs a top module", () => {
    const root = project();
    const r = chipLayout(root, sky as never);
    expect(r.found).toBe(false);
    if (!r.found) expect(r.why).toContain("top_module");
  });

  it("needs the PDK's layer file, and points to /doctor", () => {
    const root = project("tt_um_x");
    mkdirSync(join(root, "runs/wokwi/final/gds"), { recursive: true });
    writeFileSync(join(root, "runs/wokwi/final/gds/tt_um_x.gds"), "gds");
    const r = chipLayout(root, sky as never, { dirs: toolDirs(join(root, "home")) });
    expect(r.found).toBe(false);
    if (!r.found) expect(r.how).toContain("/doctor");
  });

  it("finds the layout and the layer file in the PDK root the template's pin names", () => {
    const root = project("tt_um_a");
    mkdirSync(join(root, "gds"));
    writeFileSync(join(root, "gds/tt_um_a.gds"), "gds");
    lyp(join(root, "home"), "precheck-0536d02d875c", "sky130A");
    const r = chipLayout(root, analog as never, { dirs: toolDirs(join(root, "home")) });
    expect(r).toMatchObject({
      found: true,
      rel: "gds/tt_um_a.gds",
      top: "tt_um_a",
      pdk: "sky130A",
    });
    if (r.found)
      expect(r.lyp).toMatch(
        /precheck-0536d02d875c\/sky130A\/libs\.tech\/klayout\/tech\/sky130A\.lyp$/,
      );
  });
});

describe("where the layout came from", () => {
  const harden = {
    result: "passed",
    startedAt: "2026-11-26T01:06:34.047Z",
    finishedAt: "2026-11-26T01:07:18.450Z",
    log: ".tapeloop/runs/20261126T010634Z-harden/02-harden.log",
    status: "passed",
    reasons: [],
  };
  const during = new Date("2026-11-26T01:07:10Z");

  it("names the harden run that wrote it", () => {
    const p = hardenProvenance(during, harden);
    expect(p.origin).toMatch(
      /^harden of \d{4}-\d{2}-\d{2} \d{2}:\d{2}, passed \(\.tapeloop\/runs\/20261126T010634Z-harden\)$/,
    );
    expect(p.stale).toBeUndefined();
    expect(p.unknown).toBeUndefined();
    expect(p.current).toBe("The design has not changed since this harden.");
  });

  it("says plainly that it is stale when the design changed since that harden", () => {
    const p = hardenProvenance(during, {
      ...harden,
      status: "stale",
      reasons: ["src/project.v changed"],
    });
    expect(p.stale).toBe("Stale: the design changed since this harden (src/project.v changed).");
  });

  it("does not claim a run that did not write the file", () => {
    const later = new Date("2026-11-27T09:00:00Z");
    const p = hardenProvenance(later, harden);
    expect(p.origin).toContain("not by the last harden");
    expect(p.unknown).toContain("cannot tell whether it matches");
    expect(p.stale).toBeUndefined();
  });

  it("without a recorded harden, cannot tell", () => {
    const p = hardenProvenance(during, undefined);
    expect(p.origin).toContain("not by a harden TapeLoop recorded");
    expect(p.unknown).toBeDefined();
  });

  it("on the analog template, is stale when a Magic file changed after the export", () => {
    const exported = new Date("2026-11-26T10:00:00Z");
    const fresh = exportProvenance(exported, [
      { rel: "mag/a.mag", modified: new Date("2026-11-26T09:00:00Z") },
    ]);
    expect(fresh.stale).toBeUndefined();
    expect(fresh.current).toBe("No Magic file changed after this export.");
    const p = exportProvenance(exported, [
      { rel: "mag/a.mag", modified: new Date("2026-11-26T11:00:00Z") },
      { rel: "mag/b.mag", modified: new Date("2026-11-26T12:00:00Z") },
    ]);
    expect(p.stale).toMatch(
      /^Stale: mag\/b\.mag and 1 more changed after this export \(.*\)\. Export gds\/ again from Magic\.$/,
    );
  });

  it("reads the run's folder from its log path", () => {
    expect(runName(".tapeloop/runs/20261126T010634Z-harden/02-harden.log")).toBe(
      "20261126T010634Z-harden",
    );
    expect(runName("elsewhere.log")).toBeUndefined();
  });
});

describe("the fallback renderer", () => {
  const pins = {
    templates: {
      sky: { librelane: "3.0.14" },
      gf: { librelane: "3.0.14" },
      ihp: { librelane: "3.1.0.dev4" },
      "sky-analog": { librelane: null },
    },
  } as never;

  it("is one of the pinned LibreLane images, newest first", () => {
    expect(librelaneImages(pins)).toEqual([
      "ghcr.io/librelane/librelane:3.1.0.dev4",
      "ghcr.io/librelane/librelane:3.0.14",
    ]);
  });

  it("is used only when Docker already has it and it holds KLayout's module; never pulled", async () => {
    const { run, calls } = runner((_cmd, args) =>
      args[0] === "image"
        ? args[2]?.endsWith("3.0.14")
          ? { stdout: "sha256:1\n" }
          : { code: 1 }
        : { stdout: "0.30.7\n" },
    );
    expect(await presentRendererImage(run, "/p", pins)).toEqual({
      image: "ghcr.io/librelane/librelane:3.0.14",
      klayout: "0.30.7",
    });
    expect(calls.some((c) => c.includes("pull"))).toBe(false);
    const none = runner(() => ({ code: 1 }));
    expect(await presentRendererImage(none.run, "/p", pins)).toBeUndefined();
  });
});

describe("the KLayout pin in the pins check (ADR 0012)", () => {
  const none = async () => ({ code: 0, stdout: "", stderr: "" });
  const pypi = (version: string) => async (url: string) => {
    if (url === PYPI_KLAYOUT_URL) return JSON.stringify({ info: { version } });
    throw new Error(`HTTP 404 ${url}`);
  };
  const viewer = { klayout: "0.30.8", verified: "2026-11-27" };

  it("says a newer PyPI release as information: the pin follows CI's precheck, not PyPI", async () => {
    const f = (await checkPins([], { fetchText: pypi("0.30.14"), run: none, viewer })).find((x) =>
      x.message.includes("KLayout"),
    );
    expect(f).toMatchObject({ status: "info", topic: "tool", template: null });
    expect(f?.message).toContain("KLayout's Python module 0.30.14 is on PyPI");
    expect(f?.message).toContain("stays at 0.30.8");
    expect(f?.message).toContain("moves only when CI's KLayout does");
  });

  it("needs a change when /view-chip's KLayout differs from the KLayout CI's precheck runs", async () => {
    const precheck = {
      nixImage: `nixos/nix:2.19.1@sha256:${"0".repeat(64)}`,
      nixpkgs: { base: "c".repeat(40), klayout: "f".repeat(40) },
      magic: "8.3.568",
      ttSupportTools: { repository: "https://example.invalid/tt", commit: "a".repeat(40) },
    };
    const apart = await checkPins([], {
      fetchText: pypi("0.30.8"),
      run: none,
      viewer,
      precheck: { ...precheck, klayout: "0.30.9" } as never,
    });
    const w = apart.find((x) => x.message.startsWith("/view-chip's renderer is pinned"));
    expect(w).toMatchObject({ status: "warn", topic: "tool" });
    expect(w?.message).toContain("CI's precheck runs KLayout 0.30.9");
    expect(w?.message).toContain(
      "TAPELOOP_INTEGRATION=pdk,github npx --no vitest run packages/shared/test/integration/view-fidelity.test.ts",
    );
    const together = await checkPins([], {
      fetchText: pypi("0.30.8"),
      run: none,
      viewer,
      precheck: { ...precheck, klayout: "0.30.8" } as never,
    });
    expect(together.some((x) => x.message.startsWith("/view-chip's renderer is pinned"))).toBe(
      false,
    );
  });

  it("is ok when the pin is the newest, and says when PyPI cannot be read", async () => {
    const same = await checkPins([], { fetchText: pypi("0.30.8"), run: none, viewer });
    expect(same.find((x) => x.message.includes("KLayout"))?.status).toBe("ok");
    const down = await checkPins([], {
      fetchText: async () => {
        throw new Error("offline");
      },
      run: none,
      viewer,
    });
    expect(down.find((x) => x.message.includes("pypi.org"))).toMatchObject({
      status: "warn",
      topic: "source",
    });
  });

  it("reads the newest release from PyPI's answer", () => {
    expect(pypiLatest('{"info":{"version":"0.30.14"}}')).toBe("0.30.14");
    expect(pypiLatest("{}")).toBeInstanceOf(Error);
    expect(klayoutNewerWords("0.30.8", "0.31.0")).toMatch(
      /^KLayout's Python module 0\.31\.0 is on PyPI/,
    );
    expect(klayoutApartWords("0.30.8", "0.30.9")).toMatch(/CI's precheck runs KLayout 0\.30\.9/);
  });
});
