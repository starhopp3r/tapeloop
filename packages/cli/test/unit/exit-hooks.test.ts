// The launcher's part in a clean exit (ADR 0006, Amendments, 2026-11-26).
import { afterEach, describe, expect, it } from "vitest";
import {
  announceExit,
  defaultExitOutput,
  EXIT_EVENT,
  EXITING,
  type ExitOutputReader,
  hideEditorAtExit,
  RESTORE_TITLE,
  SAVE_TITLE,
  shellNote,
  startsTui,
  TERMINAL_RESET,
} from "../../src/launch.ts";

const flag = globalThis as Record<symbol, unknown>;
afterEach(() => {
  flag[EXITING] = undefined;
});

function reader(global: Record<string, unknown> = {}, project: Record<string, unknown> = {}) {
  const proto = {
    getFullscreenExitOutput(this: { value: () => unknown }) {
      return "transcript" as const;
    },
    getGlobalSettings: () => global,
    getProjectSettings: () => project,
  } as unknown as ExitOutputReader;
  return proto;
}

describe("defaultExitOutput", () => {
  it('maps ui.exit to Pi\'s fullscreenExitOutput: "clear" to resume-hint, "keep" to transcript', () => {
    const clear = reader();
    defaultExitOutput(clear, "clear");
    expect(clear.getFullscreenExitOutput()).toBe("resume-hint");
    const keep = reader();
    defaultExitOutput(keep, "keep");
    expect(keep.getFullscreenExitOutput()).toBe("transcript");
  });

  it("lets the user's or the project's own Pi setting win", () => {
    const user = reader({ fullscreenExitOutput: "transcript" });
    defaultExitOutput(user, "clear");
    expect(user.getFullscreenExitOutput()).toBe("transcript");
    const project = reader({}, { fullscreenExitOutput: "transcript" });
    defaultExitOutput(project, "clear");
    expect(project.getFullscreenExitOutput()).toBe("transcript");
  });
});

describe("announceExit and hideEditorAtExit", () => {
  it("marks the exit and emits the event once, before Pi's stop runs", () => {
    const order: string[] = [];
    const proto = {
      stop() {
        order.push(`stop exiting=${flag[EXITING] === true}`);
      },
    };
    announceExit(proto);
    const seen = () => order.push("event");
    process.on(EXIT_EVENT as "exit", seen);
    try {
      proto.stop();
      proto.stop();
    } finally {
      process.off(EXIT_EVENT as "exit", seen);
    }
    expect(order).toEqual(["event", "stop exiting=true", "stop exiting=true"]);
  });

  it("makes the input box render nothing once exiting", () => {
    const proto = { render: (_w: number) => ["╭───╮", "│ > │", "╰───╯"] };
    hideEditorAtExit(proto);
    expect(proto.render(10)).toHaveLength(3);
    flag[EXITING] = true;
    expect(proto.render(10)).toEqual([]);
  });
});

describe("startsTui", () => {
  it("is true only for the interactive TUI on a terminal", () => {
    expect(startsTui([], true)).toBe(true);
    expect(startsTui(["--no-session", "/new-project"], true)).toBe(true);
    expect(startsTui(["--mode", "text"], true)).toBe(true);
    expect(startsTui([], false)).toBe(false);
    for (const args of [
      ["-p", "hi"],
      ["--print"],
      ["--mode", "json"],
      ["--mode=rpc"],
      ["install", "x"],
    ])
      expect(startsTui(args, true), args.join(" ")).toBe(false);
  });

  it("saves and restores the title with XTWINOPS and resets every mode a TUI may leave on", () => {
    expect(SAVE_TITLE).toBe("\x1b[22;0t");
    expect(RESTORE_TITLE).toBe("\x1b[23;0t");
    for (const mode of ["?1000l", "?1002l", "?1003l", "?1006l", "?1004l", "?2004l", "0m", "?25h"])
      expect(TERMINAL_RESET).toContain(`\x1b[${mode}`);
  });
});

describe("the closing note about the shell's directory (ADR 0002, Amendments, 2026-11-26)", () => {
  it("is one line with the cd when TapeLoop ended in another directory, and nothing otherwise", () => {
    expect(shellNote("/home/u", "/home/u/chips/adder")).toBe(
      "Your shell is still in /home/u. To work in the project: cd /home/u/chips/adder\n",
    );
    expect(shellNote("/home/u", "/home/u/my chip")).toBe(
      "Your shell is still in /home/u. To work in the project: cd '/home/u/my chip'\n",
    );
    expect(shellNote("/home/u", "/home/u")).toBe("");
    expect(shellNote("/home/u", "/home/u/")).toBe("");
    expect(shellNote("/home/u", undefined)).toBe("");
  });
});
