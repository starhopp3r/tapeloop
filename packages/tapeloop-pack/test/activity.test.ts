// The agent's activity, folded (ADR 0006, Amendments, 2026-11-26): what each tool counts as, the
// line and its hint, the groups worked out from the session's history (with their rows, which open
// and close together), and what is never folded. The drawing in
// a real terminal is tested in packages/cli/test/launcher/activity.test.ts.
import { join } from "node:path";
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { describe, expect, it, vi } from "vitest";
import {
  categoryOf,
  countsText,
  describeTool,
  elapsed,
  foldHint,
  itemRow,
  type LiveState,
  type Role,
  registerActivityFold,
  roles,
  summaryLine,
} from "../extensions/ui/activity.ts";
import { chipRenderers } from "../extensions/ui/renderers.ts";
import { loadTheme, THEME_NAMES } from "../extensions/ui/themes.ts";

const plain = { dim: (t: string) => t, warning: (t: string) => t };
const tagged = { dim: (t: string) => `<d>${t}</d>`, warning: (t: string) => `<w>${t}</w>` };

describe("what a tool call counts as", () => {
  it("sorts the tools into commands, edits, reads, skills and tools", () => {
    expect(categoryOf("bash", { command: "ls" })).toBe("command");
    expect(categoryOf("edit", { path: "a" })).toBe("edit");
    expect(categoryOf("write", { path: "a" })).toBe("edit");
    for (const t of ["read", "grep", "find", "ls"])
      expect(categoryOf(t, { path: "a.v" })).toBe("read");
    expect(categoryOf("read", { path: "/x/skills/tdd/SKILL.md" })).toBe("skill");
    for (const t of ["tt_harden", "tt_status", "subagent", "some_mcp_tool"])
      expect(categoryOf(t, {})).toBe("tool");
  });
});

describe("the line", () => {
  it("counts in a fixed order, singular and plural, leaving out zeros", () => {
    expect(countsText({ tool: 4, read: 1, command: 1, edit: 1, thought: 2 }).text).toBe(
      "1 command, 1 edit, 2 thoughts, 1 read, 4 tools",
    );
    expect(countsText({ read: 2, skill: 1 }).text).toBe("2 reads, 1 skill");
    expect(countsText({ command: 0, read: 1 }).text).toBe("1 read");
    expect(countsText({ tool: 3, failed: 1 })).toEqual({ text: "3 tools", failed: ", 1 failed" });
  });

  it("is dim, with a failure in the warning colour and the hint only when given", () => {
    expect(summaryLine({ command: 1, tool: 4, failed: 1 }, 100, tagged)).toBe(
      " <d>+ 1 command, 4 tools</d><w>, 1 failed</w>",
    );
    expect(summaryLine({ read: 1 }, 100, tagged, { hint: "click to expand" })).toBe(
      " <d>+ 1 read</d><d> · click to expand</d>",
    );
  });

  it('starts with "-" while its group is open', () => {
    expect(summaryLine({ read: 1, tool: 2 }, 100, plain, { open: true })).toBe(
      " - 1 read, 2 tools",
    );
    expect(summaryLine({ read: 1 }, 100, plain, { open: false })).toBe(" + 1 read");
    const counts = { command: 12, edit: 7, read: 33, skill: 2, tool: 14, failed: 3 };
    expect(summaryLine(counts, 40, plain, { open: true })).toBe(
      " - 12 commands, 7 edits, …, 3 failed",
    );
  });

  it("hints a click, or the command where clicks do not reach the chat", () => {
    expect(foldHint(false, true)).toBe("click to expand");
    expect(foldHint(true, true)).toBe("click to collapse");
    expect(foldHint(false, false)).toBe("/open-activity to expand");
    expect(foldHint(true, false)).toBe("/close-activity to collapse");
  });

  it("is always one row: the hint goes first, then whole counts from the end; a failure stays", () => {
    const counts = { command: 12, edit: 7, read: 33, skill: 2, tool: 14, failed: 3 };
    for (const width of [100, 60, 40, 24]) {
      const line = summaryLine(counts, width, plain, { hint: "click to expand" });
      expect(visibleWidth(line), `${width}`).toBeLessThanOrEqual(width);
      expect(line).not.toContain("\n");
    }
    expect(summaryLine(counts, 60, plain, { hint: "click to expand" })).toBe(
      " + 12 commands, 7 edits, 33 reads, 2 skills, …, 3 failed",
    );
    expect(summaryLine(counts, 40, plain)).toBe(" + 12 commands, 7 edits, …, 3 failed");
    expect(summaryLine(counts, 100, plain)).toBe(
      " + 12 commands, 7 edits, 33 reads, 2 skills, 14 tools, 3 failed",
    );
  });

  it("matches the snapshot at 100 and 60 columns in both themes, with one too long", async () => {
    const out: string[] = [];
    const cases = [
      { counts: { command: 1, edit: 1, read: 1, tool: 4 }, hint: "click to expand" },
      { counts: { read: 2 } },
      { counts: { tool: 4, failed: 1 } },
      { counts: { read: 1, tool: 2 }, hint: "click to collapse", open: true },
      {
        counts: { command: 12, edit: 7, read: 33, skill: 2, tool: 14, failed: 3 },
        hint: "click to expand",
      },
    ];
    for (const name of THEME_NAMES) {
      const theme = loadTheme(name);
      const style = {
        dim: (t: string) => theme.fg("dim", t),
        warning: (t: string) => theme.fg("warning", t),
      };
      for (const width of [100, 60]) {
        out.push(`=== ${name}, ${width} columns`);
        for (const c of cases) {
          const line = summaryLine(c.counts, width, style, {
            ...(c.hint ? { hint: c.hint } : {}),
            ...("open" in c ? { open: c.open } : {}),
          });
          expect(visibleWidth(line)).toBeLessThanOrEqual(width);
          // The failure, when there is one, is in the warning colour.
          if (c.counts.failed)
            expect(line).toContain(theme.fg("warning", `, ${c.counts.failed} failed`));
          out.push(`|${stripTerminalSequences(line).padEnd(width)}|`);
        }
      }
    }
    await expect(`${out.join("\n")}\n`).toMatchFileSnapshot(
      join(import.meta.dirname, "__snapshots__/ui/activity-line.txt"),
    );
  });
});

// Session entries as Pi stores them (docs/session-format.md), cut down to what the groups use.
const user = (text: string) => ({ type: "message", message: { role: "user", content: text } });
const assistant = (...content: object[]) => ({
  type: "message",
  message: { role: "assistant", content },
});
const assistantStopped = (stopReason: string, ...content: object[]) => ({
  type: "message",
  message: { role: "assistant", content, stopReason },
});
const text = (t: string) => ({ type: "text", text: t });
const thinking = (t: string) => ({ type: "thinking", thinking: t });
const call = (id: string, name: string, args: object = {}) => ({
  type: "toolCall",
  id,
  name,
  arguments: args,
});
const result = (
  id: string,
  name: string,
  opts: { isError?: boolean; text?: string; details?: object } = {},
) => ({
  type: "message",
  message: {
    role: "toolResult",
    toolCallId: id,
    toolName: name,
    isError: opts.isError ?? false,
    content: [{ type: "text", text: opts.text ?? "ok" }],
    details: opts.details,
  },
});
const idle: LiveState = { results: new Map(), running: false };
const kinds = (m: Map<string, Role>) =>
  Object.fromEntries(
    [...m].map(([id, r]) => [
      id,
      r.kind === "host" ? { kind: r.kind, counts: r.counts, first: r.first } : r.kind,
    ]),
  );

describe("the groups", () => {
  it("folds a run between the agent's text into its first row, the others drawing nothing", () => {
    const entries = [
      user("go"),
      assistant(text("I'll look first."), call("a", "read", { path: "info.yaml" })),
      result("a", "read"),
      assistant(call("b", "bash", { command: "ls" }), call("c", "edit", { path: "x.v" })),
      result("b", "bash"),
      result("c", "edit"),
      assistant(call("d", "tt_lint"), call("e", "tt_status")),
      result("d", "tt_lint", { details: { status: "failed" } }),
      result("e", "tt_status"),
      assistant(text("Here is the answer.")),
    ];
    expect(kinds(roles(entries, idle))).toEqual({
      a: {
        kind: "host",
        counts: { read: 1, command: 1, edit: 1, tool: 2, failed: 1 },
        first: true,
      },
      b: "hidden",
      c: "hidden",
      d: "hidden",
      e: "hidden",
    });
    // The group's rows, which open and close together, each knowing its first.
    const r = roles(entries, idle);
    expect(r.get("a")).toMatchObject({ members: ["a", "b", "c", "d", "e"] });
    expect(r.get("d")).toEqual({ kind: "hidden", host: "a" });
  });

  it("never folds a tool that cannot be drawn open on its own", () => {
    const entries = [
      assistant(call("a", "read"), call("x", "third_party"), call("b", "read")),
      result("a", "read"),
      result("x", "third_party"),
      result("b", "read"),
    ];
    const live: LiveState = { ...idle, unfoldable: new Set(["third_party"]) };
    expect(kinds(roles(entries, live))).toEqual({
      a: { kind: "host", counts: { read: 1 }, first: true },
      x: "shown",
      b: { kind: "host", counts: { read: 1 }, first: false },
    });
  });

  it("starts a new group at the agent's text, its thinking, a user message or a TapeLoop note", () => {
    const entries = [
      user("go"),
      assistant(call("a", "read")),
      result("a", "read"),
      assistant(thinking("hmm"), call("b", "read")),
      result("b", "read"),
      { type: "custom_message", customType: "tapeloop-evidence", content: "note" },
      assistant(call("c", "read")),
      result("c", "read"),
      user("again"),
      assistant(call("d", "read")),
      result("d", "read"),
    ];
    const r = roles(entries, idle);
    expect([...r.values()].map((x) => x.kind)).toEqual(["host", "host", "host", "host"]);
    expect([...r.values()].map((x) => (x.kind === "host" ? x.first : undefined))).toEqual([
      true,
      false,
      false,
      false,
    ]);
  });

  it("never folds a question or a guard's message; a running chip tool is a live item", () => {
    const entries = [
      assistant(call("a", "read"), call("q", "question"), call("b", "bash")),
      result("a", "read"),
      result("q", "question"),
      result("b", "bash", { isError: true, text: "TapeLoop guard: the user declined this." }),
      assistant(call("c", "read"), call("h", "tt_harden")),
      result("c", "read"),
    ];
    const live: LiveState = { results: new Map(), running: true };
    const r = roles(entries, live);
    expect(kinds(r)).toEqual({
      a: { kind: "host", counts: { read: 1 }, first: true },
      q: "shown",
      b: "shown",
      c: { kind: "host", counts: { read: 1, tool: 1 }, first: false },
      h: "hidden",
    });
    const group = r.get("c");
    expect(group?.kind === "host" && group.items.map((i) => [i.id, i.live])).toEqual([
      ["c", false],
      ["h", true],
    ]);
  });

  it("shows the tool that failed last in a run that stopped, and every call of a stopped message", () => {
    const failedLast = [
      assistant(call("a", "read"), call("b", "tt_harden")),
      result("a", "read"),
      result("b", "tt_harden", { isError: true, text: "Harden failed" }),
    ];
    expect(kinds(roles(failedLast, idle))).toEqual({
      a: { kind: "host", counts: { read: 1 }, first: true },
      b: "shown",
    });
    // The same while the run goes on: it is a failure inside the group.
    expect(kinds(roles(failedLast, { ...idle, running: true }))).toEqual({
      a: { kind: "host", counts: { read: 1, tool: 1, failed: 1 }, first: true },
      b: "hidden",
    });
    const aborted = [
      assistantStopped("aborted", call("x", "bash")),
      result("x", "bash", { isError: true }),
    ];
    expect(kinds(roles(aborted, idle))).toEqual({ x: "shown" });
  });

  it("does not flag a command that exits non-zero while the run goes on", () => {
    const entries = [
      assistant(call("a", "bash")),
      result("a", "bash", { isError: true, text: "exit code 1" }),
      assistant(text("That failed; trying again."), call("b", "bash")),
      result("b", "bash"),
      assistant(text("Done.")),
    ];
    expect(kinds(roles(entries, idle))).toEqual({
      a: { kind: "host", counts: { command: 1 }, first: true },
      b: { kind: "host", counts: { command: 1 }, first: false },
    });
  });

  it("includes what is streaming now: the message and the results not stored yet", () => {
    const live: LiveState = {
      running: true,
      assistant: { role: "assistant", content: [call("b", "edit"), call("c", "tt_lint")] },
      results: new Map([["c", { isError: false, text: "", details: { status: "failed" } }]]),
    };
    const entries = [assistant(call("a", "read")), result("a", "read")];
    expect(kinds(roles(entries, live))).toEqual({
      a: { kind: "host", counts: { read: 1, edit: 1, tool: 1, failed: 1 }, first: true },
      b: "hidden",
      c: "hidden",
    });
  });
});

describe("the live line", () => {
  it("says what is running in a few words", () => {
    expect(describeTool("read", { path: "src/project.v" })).toBe("reading src/project.v");
    expect(describeTool("read", { path: "/p/skills/tdd/SKILL.md" })).toBe("loading skill tdd");
    expect(describeTool("bash", { command: "make   -C test" })).toBe("$ make -C test");
    expect(describeTool("edit", { path: "src/a.v" })).toBe("editing src/a.v");
    expect(describeTool("grep", { pattern: "module" })).toBe("searching for module");
    expect(describeTool("tt_lint", {})).toBe("tt_lint");
  });

  it("gives elapsed time as seconds, then minutes, then hours", () => {
    expect(elapsed(400)).toBe("0s");
    expect(elapsed(12_300)).toBe("12s");
    expect(elapsed(65_000)).toBe("1:05");
    expect(elapsed(3_723_000)).toBe("1:02:03");
  });
});

describe("an open group's rows", () => {
  const style = {
    ...tagged,
    text: (t: string) => t,
    marker: (open: boolean) => (open ? "▾" : "▸"),
  };
  const plainStyle = { ...plain, text: (t: string) => t, marker: style.marker };
  const ok = (text = "ok", extra: object = {}) => ({ isError: false, text, ...extra });
  const row = (item: object, width = 100, open = false) =>
    itemRow({ live: false, ...item } as never, width, plainStyle, {
      indent: 3,
      open,
      chip: (name) => (name === "tt_status" ? "1 of 9 passed" : "failed"),
    });

  it("says in one line what each item was and how it ended", () => {
    expect(
      row({
        id: "a",
        name: "read",
        args: { path: "src/project.v", offset: 10, limit: 31 },
        result: ok(),
      }),
    ).toBe("   ▸ read  src/project.v:10-40");
    expect(
      row({ id: "a", name: "read", args: { path: "/p/skills/tdd/SKILL.md" }, result: ok() }),
    ).toBe("   ▸ skill  tdd");
    expect(
      row({
        id: "b",
        name: "bash",
        args: { command: "make -C test" },
        result: { isError: true, text: "boom\n\nCommand exited with code 2", durationMs: 4100 },
      }),
    ).toBe("   ▸ $  make -C test · exit 2 · 4.1 s");
    expect(
      row({
        id: "c",
        name: "edit",
        args: { path: "src/project.v" },
        result: ok("ok", { details: { patch: "--- a\n+++ a\n@@ -1,2 +1,3 @@\n-x\n+y\n+z" } }),
      }),
    ).toBe("   ▸ edit  src/project.v · +2 -1");
    expect(
      row({
        id: "d",
        name: "write",
        args: { path: "out.txt", content: "a\nb\nc\n" },
        result: ok(),
      }),
    ).toBe("   ▸ write  out.txt · +3");
    expect(row({ id: "e", name: "tt_status", args: {}, result: ok("", { durationMs: 300 }) })).toBe(
      "   ▸ tt_status  1 of 9 passed",
    );
    expect(row({ id: "f", name: "grep", args: { pattern: "module" }, result: ok() })).toBe(
      "   ▸ grep  module",
    );
    expect(row({ id: "g", name: "tt_harden", args: {}, live: true }, 100, true)).toBe(
      "   ▾ tt_harden · running",
    );
  });

  it("marks a failure in the warning colour", () => {
    const failedRow = itemRow(
      {
        id: "x",
        name: "subagent",
        args: { task: "review" },
        result: { isError: true, text: "no" },
        live: false,
      },
      100,
      style,
      { indent: 3, open: false },
    );
    expect(failedRow).toBe("   <w>▸</w> subagent  <d>review</d><w> · failed</w>");
  });

  it("is one line at every width: the main part shortens, the ending stays", () => {
    const long = {
      id: "b",
      name: "bash",
      args: { command: "echo one two three four five six seven eight nine ten eleven twelve" },
      result: { isError: true, text: "Command exited with code 1", durationMs: 2500 },
    };
    for (const width of [100, 60, 50, 30, 12]) {
      const line = row(long, width);
      expect(visibleWidth(line), `${width}`).toBeLessThanOrEqual(width);
      expect(line).not.toContain("\n");
    }
    expect(row(long, 50)).toBe("   ▸ $  echo one two three four… · exit 1 · 2.5 s");
  });

  it("matches the snapshot at 60 and 50 columns in both themes", async () => {
    const items = [
      {
        id: "a",
        name: "read",
        args: { path: "src/project.v", offset: 10, limit: 31 },
        result: ok(),
      },
      {
        id: "b",
        name: "bash",
        args: { command: "cd test && make -B TOPLEVEL=tb MODULE=test GATES=no SIM=icarus" },
        result: { isError: true, text: "Command exited with code 2", durationMs: 12_400 },
      },
      { id: "c", name: "write", args: { path: "docs/info.md", content: "x\ny\n" }, result: ok() },
      { id: "d", name: "tt_harden", args: {}, result: ok("", { durationMs: 252_000 }) },
      { id: "e", name: "tt_harden", args: {}, live: true },
    ];
    const out: string[] = [];
    for (const name of THEME_NAMES) {
      const theme = loadTheme(name);
      const st = {
        dim: (t: string) => theme.fg("dim", t),
        warning: (t: string) => theme.fg("warning", t),
        text: (t: string) => theme.fg("text", t),
        marker: (open: boolean) => (open ? "▾" : "▸"),
      };
      for (const width of [60, 50]) {
        out.push(`=== ${name}, ${width} columns`);
        out.push(
          `|${stripTerminalSequences(summaryLine({ read: 1, command: 1, edit: 1, tool: 2, failed: 1 }, width, st, { open: true })).padEnd(width)}|`,
        );
        for (const it of items) {
          const line = itemRow({ live: false, ...it } as never, width, st, {
            indent: 3,
            open: it.id === "e",
            chip: () => theme.fg("success", "● 47.3% util · +3.21 ns slack · DRC 0"),
          });
          expect(visibleWidth(line)).toBeLessThanOrEqual(width);
          out.push(`|${stripTerminalSequences(line).padEnd(width)}|`);
        }
      }
    }
    await expect(`${out.join("\n")}\n`).toMatchFileSnapshot(
      join(import.meta.dirname, "__snapshots__/ui/activity-rows.txt"),
    );
  });
});

describe("folded chip tool lifecycle", () => {
  it("clears the running interval timer when a streaming chip tool finishes and folds", () => {
    vi.useFakeTimers();
    try {
      const theme = loadTheme(THEME_NAMES[0]);
      const caps = {
        color: "truecolor" as const,
        glyphs: "unicode" as const,
        graphics: "none" as const,
        corners: "round" as const,
      };
      const live: LiveState = {
        running: true,
        results: new Map(),
        progressing: new Set(["c1"]),
        assistant: {
          role: "assistant",
          content: [{ type: "toolCall", id: "c1", name: "tt_harden", arguments: {} }],
        },
      };
      let wrapper:
        | ((
            name: string,
            next: () => ReturnType<typeof chipRenderers>,
          ) => ReturnType<typeof chipRenderers>)
        | undefined;
      const fakePi = {
        registerToolRenderer: (fn: typeof wrapper) => {
          wrapper = fn;
        },
        registerCommand: () => {},
      };
      registerActivityFold(fakePi as never, {
        activity: () => "summary",
        ctx: () => ({ mode: "tui", hasUI: true, sessionManager: { getBranch: () => [] } }) as never,
        live,
        clicks: () => false,
        caps,
      });
      expect(wrapper).toBeDefined();
      const wrapped = wrapper?.("tt_harden", () => chipRenderers("tt_harden", caps));
      // Pi reads renderShell first in constructor.
      void wrapped?.renderShell;
      const state: Record<string, unknown> = {};
      const invalidate = vi.fn();
      const context = {
        toolCallId: "c1",
        state,
        outputPad: 0,
        expanded: false,
        isError: false,
        durationMs: 1000,
        invalidate,
      };
      wrapped?.renderCall?.({}, theme, context as never);
      wrapped?.renderResult?.(
        { content: [{ type: "text", text: "step 1/5 synthesis" }], details: {} },
        { isPartial: true, expanded: false },
        theme,
        context as never,
      );
      vi.advanceTimersByTime(1000);
      expect(invalidate).toHaveBeenCalled();

      // Tool finishes: activityLive.results records completion so modeOf("c1") becomes "folded".
      live.results.set("c1", { isError: false, text: "done" });
      wrapped?.renderResult?.(
        { content: [{ type: "text", text: "done" }], details: {} },
        { isPartial: false, expanded: false },
        theme,
        context as never,
      );
      invalidate.mockClear();
      vi.advanceTimersByTime(5000);
      expect(invalidate).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});
