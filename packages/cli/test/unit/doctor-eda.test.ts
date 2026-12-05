// `tapeloop doctor` inside a project: chip tool checks, fixes offered one by one with their exact
// commands, and `--check-pins`.
import { join } from "node:path";
import { liveCachePath, type RunResult, writeLiveCache } from "@tapeloop/shared";
import { afterAll, describe, expect, it } from "vitest";
import { createdFixture, tempDir } from "../../../shared/test/helpers.ts";
import { runDoctor } from "../../src/commands/doctor.ts";

const tmp = tempDir("tapeloop-cli-doctor-");
afterAll(() => tmp.cleanup());
/** Doctor writes image recipes under ~/.tapeloop: never into the developer's own. */
const home = join(tmp.path, "home");

function machine() {
  const state = { docker: false };
  const run = async (command: string, args: string[]): Promise<RunResult> => {
    const key = [command, ...args].join(" ");
    if (key.startsWith("docker info"))
      return state.docker
        ? { code: 0, stdout: "29\n", stderr: "" }
        : { code: 1, stdout: "", stderr: "down" };
    if (key.startsWith("docker context ls")) return { code: 0, stdout: "", stderr: "" };
    if (key.startsWith("colima --version")) return { code: 0, stdout: "colima\n", stderr: "" };
    return { code: 127, stdout: "", stderr: "" };
  };
  return { state, run };
}

describe("tapeloop doctor in a project", () => {
  it("prints the checks with each fix's commands, and fails while a check fails", async () => {
    const root = createdFixture("sky", join(tmp.path, "a"));
    const out: string[] = [];
    const code = await runDoctor([], {
      out: (l) => out.push(l),
      cwd: root,
      interactive: false,
      home,
      run: machine().run,
    });
    expect(code).toBe(1);
    expect(out).toContain(`Project ${root}: template sky, sky130A`);
    expect(out).toContain("FAIL Docker: Docker is installed but not running: down");
    expect(out).toContain("       $ colima start");
    expect(out).toContain("       $ git clone https://github.com/TinyTapeout/tt-support-tools tt");
  });

  it("in a terminal, asks before each fix, runs only accepted ones, and checks again after each", async () => {
    const root = createdFixture("sky", join(tmp.path, "b"));
    const m = machine();
    const out: string[] = [];
    const asked: string[] = [];
    const ran: string[] = [];
    await runDoctor([], {
      out: (l) => out.push(l),
      cwd: root,
      interactive: true,
      home,
      run: m.run,
      ask: async (q) => {
        asked.push(out.at(-2) ?? q);
        return out.at(-1)?.includes("colima start") ?? false;
      },
      runFix: async (cmd) => {
        ran.push(cmd.argv.join(" "));
        if (cmd.argv[0] === "colima") m.state.docker = true;
        return 0;
      },
    });
    expect(ran).toEqual(["colima start"]);
    expect(out).toContain("Docker: fixed");
    expect(asked[0]).toBe("Docker: Start Colima's Docker VM. TapeLoop will run:");
    expect(asked.length).toBeGreaterThan(1);
  });

  it("says in one line when CI runs other tools, from the live cache, with no request of its own", async () => {
    const moved = "c3bc88b5690120c76e1dbd802544452cd36fa40c";
    const at = "2026-12-05T08:00:00.000Z";
    const cacheHome = join(tmp.path, "home-ci");
    writeLiveCache(liveCachePath(join(cacheHome, ".tapeloop")), {
      heads: {},
      npm: {},
      gdsTags: { at, data: { ttihp27a: moved } },
      gdsAction: {
        [moved]: {
          at,
          data: {
            librelane: { "ihp-sg13cmos5l": "3.1.0.dev8" },
            precheckPdk: { "ihp-sg13cmos5l": "e73adb4045731ddec21634146d536380057f6a26" },
          },
        },
      },
    });
    const doctor = async (template: string, now: string) => {
      const out: string[] = [];
      const root = createdFixture(template, join(tmp.path, `ci-${template}-${now.slice(0, 10)}`));
      await runDoctor([], {
        out: (l) => out.push(l),
        cwd: root,
        interactive: false,
        home: cacheHome,
        now: new Date(now),
        run: machine().run,
        fetchText: async (url) => {
          throw new Error(`no request expected: ${url}`);
        },
      });
      return out;
    };
    const ihp = await doctor("ihp", "2026-12-05T09:00:00Z");
    expect(ihp.filter((l) => l.includes("CI runs"))).toEqual([
      "warn CI tools: CI runs newer tools than TapeLoop does here: LibreLane 3.1.0.dev8 (here 3.1.0.dev4) and the ihp-sg13cmos5l PDK e73adb40 for precheck (here 89d42ee6), because tt-gds-action's ttihp27a tag moved; local and CI results can differ.",
    ]);
    // An older read says when it was made; a template whose tag did not move says nothing.
    const later = await doctor("ihp", "2026-12-07T09:00:00Z");
    expect(later.find((l) => l.includes("CI runs"))).toMatch(/can differ \(as of 5 December\)\.$/);
    expect((await doctor("sky", "2026-12-05T09:00:00Z")).some((l) => l.includes("CI runs"))).toBe(
      false,
    );
  });

  it("says a template waits upstream for newer tools, from the live cache (ADR 0004, Amendments, 2026-12-05)", async () => {
    const tag = "c3bc88b5690120c76e1dbd802544452cd36fa40c";
    const skyHead = "9b7c4c5441c83268b3e53596b471a4e92a3e2ab5";
    const ihpHead = "3b87b05b738e62103995470f655c4d218d6407fb";
    const pinned = "df73a1e7b52e940423ff55f9354b2b8140d38cb7";
    const at = "2026-12-05T08:00:00.000Z";
    const cacheHome = join(tmp.path, "home-wait");
    writeLiveCache(liveCachePath(join(cacheHome, ".tapeloop")), {
      heads: {
        "TinyTapeout/ttsky-verilog-template": { at, data: skyHead },
        "TinyTapeout/ttihp-verilog-template": { at, data: ihpHead },
      },
      npm: {},
      gdsTags: { at, data: { ttsky26d: pinned, ttsky27a: tag, ttihp27a: tag, ttgf26c: pinned } },
      workflowTags: { [skyHead]: { at, data: "ttsky27a" }, [ihpHead]: { at, data: "ttihp27a" } },
      gdsAction: {
        [tag]: {
          at,
          data: {
            librelane: { "ihp-sg13cmos5l": "3.1.0.dev8", sky130A: "3.0.17" },
            precheckPdk: { "ihp-sg13cmos5l": "e73adb4045731ddec21634146d536380057f6a26" },
          },
        },
      },
    });
    const doctor = async (template: string) => {
      const out: string[] = [];
      const root = createdFixture(template, join(tmp.path, `wait-${template}`));
      await runDoctor([], {
        out: (l) => out.push(l),
        cwd: root,
        interactive: false,
        home: cacheHome,
        now: new Date("2026-12-05T09:00:00Z"),
        run: machine().run,
        fetchText: async (url) => {
          throw new Error(`no request expected: ${url}`);
        },
      });
      return out;
    };
    // sky: its project's CI (ttsky26d) runs the pinned tools; the template upstream waits.
    const sky = await doctor("sky");
    expect(sky.filter((l) => l.startsWith("warn CI tools"))).toEqual([
      "warn CI tools: The sky template upstream now targets ttsky27a, whose CI runs LibreLane 3.0.17 (TapeLoop's pin is 3.0.14); new projects keep the tested template a42e6662 until TapeLoop is updated.",
    ]);
    // ihp: the CI line, then the template's sentence under it.
    const ihp = await doctor("ihp");
    const i = ihp.findIndex((l) => l.startsWith("warn CI tools"));
    expect(ihp[i]).toMatch(/^warn CI tools: CI runs newer tools than TapeLoop does here: /);
    expect(ihp[i + 1]).toBe(
      "     The ihp template upstream targets ttihp27a, whose CI now runs LibreLane 3.1.0.dev8 (TapeLoop's pin is 3.1.0.dev4) and the ihp-sg13cmos5l PDK e73adb40 for precheck (TapeLoop's pin is 89d42ee6); new projects keep the tested template 1b6c4c79 until TapeLoop is updated.",
    );
    expect((await doctor("gf")).filter((l) => l.startsWith("warn CI tools"))).toEqual([]);
  });

  it("outside a project checks only Node and Pi", async () => {
    const out: string[] = [];
    await runDoctor([], {
      out: (l) => out.push(l),
      cwd: tmp.path,
      interactive: false,
      home,
      run: machine().run,
    });
    expect(out.at(-1)).toBe("Not inside a Tiny Tapeout project, so chip tools were not checked.");
  });

  it("explains itself and rejects unknown options", async () => {
    const out: string[] = [];
    expect(
      await runDoctor(["--help"], { out: (l) => out.push(l), cwd: tmp.path, interactive: false }),
    ).toBe(0);
    expect(out[0]).toMatch(/^Usage: tapeloop doctor \[--check-pins\]/);
    expect(await runDoctor(["--fix"], { out: () => {}, cwd: tmp.path, interactive: false })).toBe(
      2,
    );
  });
});

describe("tapeloop doctor --check-pins", () => {
  it("exits 1 and says TapeLoop does not re-pin when upstream moved", async () => {
    const out: string[] = [];
    const code = await runDoctor(["--check-pins"], {
      out: (l) => out.push(l),
      cwd: tmp.path,
      interactive: false,
      home,
      fetchText: async () => {
        throw new Error("offline");
      },
      run: async () => ({ code: 1, stdout: "", stderr: "offline" }),
    });
    expect(code).toBe(1);
    expect(out.at(-1)).toMatch(
      /warnings: upstream has moved\. TapeLoop never re-pins or migrates a project on its own\.$/,
    );
  });
});
