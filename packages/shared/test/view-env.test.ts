// The renderer's environment for /view-chip (ADR 0012): what is checked, and the commands offered.
import { describe, expect, it } from "vitest";
import { toolDirs } from "../src/eda/toolenv.js";
import type { RunOptions, RunResult } from "../src/project/run.js";
import { viewerSetup } from "../src/view/env.js";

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
