// Moving the managed tool directory from ~/.tapeloop/tools to ~/.tapeloop/toolchain (ADR 0004,
// Amendments, 2026-11-26), and repairing Python environments that recorded the old path.
import { execFileSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  isTapeloopSession,
  LEGACY_TOOL_DIR_NAME,
  movedVenvs,
  moveLegacyToolDir,
  moveMessage,
  onlyToolEntries,
  PI_PROJECT_CONFIG_NAMES,
  planLegacyMove,
  repairVenvCommand,
  TAPELOOP_HOME_ENTRIES,
  TAPELOOP_PROJECT_ENTRIES,
} from "../src/eda/move-tools.js";
import { TOOL_DIR_NAME, toolDirs } from "../src/eda/toolenv.js";
import { tempDir } from "./helpers.js";

let tmp: { path: string; cleanup(): void };
let home: string;
let old: string;
let next: string;
const idle = () => ["/bin/zsh", "node something-else.js"];

beforeEach(() => {
  tmp = tempDir("tapeloop-move-");
  home = join(tmp.path, "home");
  old = join(home, ".tapeloop", "tools");
  next = join(home, ".tapeloop", "toolchain");
});
afterEach(() => tmp.cleanup());

/** An old tool directory as TapeLoop left it: environments, PDKs and image recipes. */
function legacyDir(extra: string[] = []): void {
  mkdirSync(join(old, "venvs", "librelane-3.0.14", "bin"), { recursive: true });
  mkdirSync(join(old, "pdk", "librelane-3.0.14"), { recursive: true });
  writeFileSync(join(old, "pdk", "librelane-3.0.14", "marker"), "8.9 GB of PDK\n");
  mkdirSync(join(old, "sim", "a64f25f9e8be"), { recursive: true });
  writeFileSync(join(old, ".DS_Store"), "");
  for (const e of extra) writeFileSync(join(old, e), "");
}

describe("the new name", () => {
  it("is toolchain, under ~/.tapeloop", () => {
    expect(TOOL_DIR_NAME).toBe("toolchain");
    expect(toolDirs(home).tools).toBe(next);
    expect(LEGACY_TOOL_DIR_NAME).toBe("tools");
  });

  it("collides with nothing Pi reads in a project's config directory, which ~/.tapeloop is when started from home", () => {
    for (const e of [...TAPELOOP_HOME_ENTRIES, ...TAPELOOP_PROJECT_ENTRIES])
      expect(PI_PROJECT_CONFIG_NAMES).not.toContain(e);
  });
});

describe("planLegacyMove and moveLegacyToolDir", () => {
  it("do nothing when there is no old directory", () => {
    expect(moveLegacyToolDir({ home, processes: idle })).toEqual({ status: "none" });
  });

  it("move a directory that holds only TapeLoop's files, whole, by renaming it", () => {
    legacyDir();
    const renames: string[][] = [];
    const r = moveLegacyToolDir({
      home,
      processes: idle,
      rename: (a, b) => {
        renames.push([a, b]);
        execFileSync("mv", [a, b]);
      },
    });
    expect(r).toEqual({ status: "moved", from: old, to: next });
    expect(renames).toEqual([[old, next]]);
    expect(existsSync(old)).toBe(false);
    expect(readFileSync(join(next, "pdk", "librelane-3.0.14", "marker"), "utf8")).toBe(
      "8.9 GB of PDK\n",
    );
  });

  it("leave a directory holding anything else where it is, and name what", () => {
    legacyDir(["my-tool.ts", "index.js"]);
    const r = moveLegacyToolDir({ home, processes: idle });
    expect(r.status).toBe("kept");
    expect(r.status === "kept" && r.reason).toMatch(/my-tool\.ts|index\.js/);
    expect(existsSync(join(old, "venvs"))).toBe(true);
    expect(existsSync(next)).toBe(false);
  });

  it("leave both alone when the new directory already holds anything of its own", () => {
    legacyDir();
    mkdirSync(join(next, "venvs", "fresh"), { recursive: true });
    const r = moveLegacyToolDir({ home, processes: idle });
    expect(r.status === "kept" && r.reason).toMatch(/already exists/);
    expect(existsSync(join(old, "venvs"))).toBe(true);
    expect(existsSync(join(next, "venvs", "fresh"))).toBe(true);
  });

  it("still move when the new directory holds only copies of the old one's image recipes", () => {
    legacyDir();
    writeFileSync(join(old, "sim", "a64f25f9e8be", "Dockerfile"), "FROM ubuntu\n");
    mkdirSync(join(next, "sim", "a64f25f9e8be"), { recursive: true });
    writeFileSync(join(next, "sim", "a64f25f9e8be", "Dockerfile"), "FROM ubuntu\n");
    expect(moveLegacyToolDir({ home, processes: idle }).status).toBe("moved");
    expect(existsSync(join(next, "pdk", "librelane-3.0.14", "marker"))).toBe(true);
    expect(readFileSync(join(next, "sim", "a64f25f9e8be", "Dockerfile"), "utf8")).toBe(
      "FROM ubuntu\n",
    );
  });

  it("keep both when a recipe in the new directory differs from the old one's", () => {
    legacyDir();
    writeFileSync(join(old, "sim", "a64f25f9e8be", "Dockerfile"), "FROM ubuntu\n");
    mkdirSync(join(next, "sim", "a64f25f9e8be"), { recursive: true });
    writeFileSync(join(next, "sim", "a64f25f9e8be", "Dockerfile"), "FROM debian\n");
    expect(moveLegacyToolDir({ home, processes: idle }).status).toBe("kept");
  });

  it("wait while a running process uses it, another TapeLoop session is open, or processes cannot be read", () => {
    legacyDir();
    const busy = moveLegacyToolDir({
      home,
      processes: () => [`${old}/venvs/librelane-3.0.14/bin/python tt/tt_tool.py --harden`],
    });
    expect(busy.status === "kept" && busy.reason).toMatch(/running process/);
    const session = moveLegacyToolDir({ home, processes: () => ["tapeloop ", "/bin/zsh"] });
    expect(session.status === "kept" && session.reason).toMatch(
      /another TapeLoop session is running/,
    );
    expect(isTapeloopSession("tapeloop --tui-mode regular")).toBe(true);
    expect(isTapeloopSession("node /opt/homebrew/bin/tapeloop")).toBe(false);
    expect(isTapeloopSession("vim tapeloop.json")).toBe(false);
    const unknown = moveLegacyToolDir({ home, processes: () => undefined });
    expect(unknown.status === "kept" && unknown.reason).toMatch(/could not be checked/);
    expect(existsSync(join(old, "venvs"))).toBe(true);
  });

  it("leave everything where it was when the rename fails, and say so", () => {
    legacyDir();
    const r = moveLegacyToolDir({
      home,
      processes: idle,
      rename: () => {
        throw Object.assign(new Error("EXDEV: cross-device link not permitted"), { code: "EXDEV" });
      },
    });
    expect(r.status === "kept" && r.reason).toMatch(/EXDEV.*nothing was moved/);
    expect(existsSync(join(old, "pdk", "librelane-3.0.14", "marker"))).toBe(true);
    expect(existsSync(next)).toBe(false);
  });

  it("count a move another TapeLoop finished at the same moment as done", () => {
    legacyDir();
    const r = moveLegacyToolDir({
      home,
      processes: idle,
      rename: (a, b) => {
        execFileSync("mv", [a, b]);
        throw new Error("ENOENT");
      },
    });
    expect(r.status).toBe("moved");
  });

  it("move a link as a link, so the files stay where the user put them", () => {
    const elsewhere = join(tmp.path, "big-disk", "tapeloop-tools");
    mkdirSync(join(elsewhere, "pdk"), { recursive: true });
    mkdirSync(join(home, ".tapeloop"), { recursive: true });
    symlinkSync(elsewhere, old);
    expect(planLegacyMove({ home, processes: idle }).status).toBe("ready");
    expect(moveLegacyToolDir({ home, processes: idle }).status).toBe("moved");
    expect(lstatSync(next).isSymbolicLink()).toBe(true);
    expect(readlinkSync(next)).toBe(elsewhere);
  });

  it("recognise TapeLoop's own entries only", () => {
    expect(onlyToolEntries(["venvs", "pdk", ".DS_Store"])).toBe(true);
    expect(onlyToolEntries(["sim", "analog"])).toBe(true);
    expect(onlyToolEntries([".DS_Store"])).toBe(false);
    expect(onlyToolEntries([])).toBe(false);
    expect(onlyToolEntries(["venvs", "my_tool.ts"])).toBe(false);
  });
});

describe("moveMessage", () => {
  it("says what moved, or why nothing did, with paths under ~ and without naming Pi", () => {
    expect(moveMessage({ status: "none" }, home)).toBeUndefined();
    const moved = moveMessage({ status: "moved", from: old, to: next }, home);
    expect(moved).toContain("from ~/.tapeloop/tools to ~/.tapeloop/toolchain");
    expect(moved).toContain("tapeloop doctor");
    const kept = moveMessage({ status: "kept", from: old, to: next, reason: "it holds x" }, home);
    expect(kept).toContain("left its tool directory at ~/.tapeloop/tools: it holds x");
    for (const m of [moved, kept]) expect(m).not.toMatch(/\bPi\b|earendil|pi\.dev/);
  });
});

describe("moved Python environments", () => {
  /** A venv as uv or `python -m venv` writes it, created at `at`, now sitting at `now`. */
  function venvAt(now: string, at: string): void {
    mkdirSync(join(now, "bin"), { recursive: true });
    writeFileSync(
      join(now, "bin", "cocotb-config"),
      `#!${at}/bin/python3\n# -*- coding: utf-8 -*-\nimport sys\n`,
    );
    writeFileSync(join(now, "bin", "activate"), `VIRTUAL_ENV='${at}'\nexport VIRTUAL_ENV\n`);
    writeFileSync(join(now, "bin", "python3"), "\x7fELF binary\0with a NUL");
    writeFileSync(
      join(now, "pyvenv.cfg"),
      `home = /usr/bin\ncommand = /usr/bin/python3 -m venv ${at}\n`,
    );
  }

  it("are found by scripts that name another directory, with every file that names it", () => {
    const dirs = toolDirs(home);
    const v = join(dirs.venvs, "cocotb-c1ba8e1b931e");
    venvAt(v, join(old, "venvs", "cocotb-c1ba8e1b931e"));
    venvAt(join(dirs.venvs, "fresh"), join(dirs.venvs, "fresh"));
    const moved = movedVenvs(dirs);
    expect(moved.map((m) => m.venv)).toEqual([v]);
    expect(moved[0]?.recorded).toBe(join(old, "venvs", "cocotb-c1ba8e1b931e"));
    expect(moved[0]?.files.map((f) => f.slice(v.length + 1).replace(/\\/g, "/")).sort()).toEqual([
      "bin/activate",
      "bin/cocotb-config",
      "pyvenv.cfg",
    ]);
  });

  it("are not moved when the toolchain is reached through a link (another disk, a test's home)", () => {
    const disk = join(tmp.path, "disk", "toolchain");
    const linkedHome = join(tmp.path, "linked-home");
    mkdirSync(join(linkedHome, ".tapeloop"), { recursive: true });
    mkdirSync(disk, { recursive: true });
    symlinkSync(disk, join(linkedHome, ".tapeloop", "toolchain"));
    const dirs = toolDirs(linkedHome);
    // Made at the real place; seen through the link.
    venvAt(join(disk, "venvs", "pillow-13.0.0"), join(disk, "venvs", "pillow-13.0.0"));
    expect(movedVenvs(dirs)).toEqual([]);
  });

  it("are repaired by the doctor's command, in place", () => {
    const dirs = toolDirs(home);
    const v = join(dirs.venvs, "librelane-3.0.14");
    venvAt(v, join(old, "venvs", "librelane-3.0.14"));
    const [m] = movedVenvs(dirs);
    if (!m) throw new Error("not found");
    const [cmd, ...args] = repairVenvCommand(m) as [string, ...string[]];
    expect(cmd).toBe("perl");
    expect(args.slice(5).sort()).toEqual(["bin/activate", "bin/cocotb-config", "pyvenv.cfg"]);
    execFileSync(cmd, args, { cwd: m.venv });
    expect(movedVenvs(dirs)).toEqual([]);
    expect(readFileSync(join(v, "bin", "cocotb-config"), "utf8").split(/\r?\n/)[0]).toBe(
      `#!${v}/bin/python3`,
    );
    expect(readFileSync(join(v, "bin", "activate"), "utf8")).toContain(`VIRTUAL_ENV='${v}'`);
    // The binary was not named in the command, so it is untouched.
    expect(readFileSync(join(v, "bin", "python3"), "utf8")).toBe("\x7fELF binary\0with a NUL");
  });

  it("are repaired even when the path holds characters Perl would read as code", () => {
    const odd = join(tmp.path, "h$me@x{1}");
    const dirs = toolDirs(odd);
    const v = join(dirs.venvs, "tt-support-tools");
    venvAt(v, join(odd, ".tapeloop", "tools", "venvs", "tt-support-tools"));
    const [m] = movedVenvs(dirs);
    if (!m) throw new Error("not found");
    const [cmd, ...args] = repairVenvCommand(m) as [string, ...string[]];
    execFileSync(cmd, args, { cwd: m.venv });
    expect(movedVenvs(dirs)).toEqual([]);
  });
});
