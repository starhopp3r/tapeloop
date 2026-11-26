// The agent's activity, folded (ADR 0006, Amendments, 2026-11-26): what each tool counts as, the
// line and its hint, the groups worked out from the session's history (with their rows, which open
// and close together), and what is never folded. The drawing in
// a real terminal is tested in packages/cli/test/launcher/activity.test.ts.
import { join } from "node:path";
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { describe, expect, it } from "vitest";
import {
  categoryOf,
  countsText,
  describeTool,
  elapsed,
  foldHint,
  type LiveState,
  type Role,
  roles,
  summaryLine,
} from "../extensions/ui/activity.ts";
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

  it("never folds a question, a guard's message, or a tool still streaming chip progress", () => {
    const entries = [
      assistant(call("a", "read"), call("q", "question"), call("b", "bash")),
      result("a", "read"),
      result("q", "question"),
      result("b", "bash", { isError: true, text: "TapeLoop guard: the user declined this." }),
      assistant(call("c", "read"), call("h", "tt_harden")),
      result("c", "read"),
    ];
    const live: LiveState = { results: new Map(), running: true };
    expect(kinds(roles(entries, live))).toEqual({
      a: { kind: "host", counts: { read: 1 }, first: true },
      q: "shown",
      b: "shown",
      c: { kind: "host", counts: { read: 1 }, first: false },
      h: "shown",
    });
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
