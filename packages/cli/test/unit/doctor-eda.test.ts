// `tapeloop doctor` inside a project: chip tool checks, fixes offered one by one with their exact
// commands, and `--check-pins`.
import { join } from "node:path";
import type { RunResult } from "@tapeloop/shared";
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
