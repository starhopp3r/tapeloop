// biome-ignore-all lint/suspicious/noControlCharactersInRegex: these tests match terminal escape sequences.
// The agent's activity, folded, in a real terminal (ADR 0006, Amendments, 2026-11-26): a run of
// tool calls between the agent's text is one dim line of counts, the expand key draws every block
// and folds them back, a running harden keeps its progress until it ends, a failed chip tool is
// flagged, a resumed session looks the same, "full" draws everything, and print mode is unchanged.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FAUX_ARGS, makeSandbox, runLauncher, type Sandbox } from "../helpers.ts";
import { PtySession } from "../pty.ts";
import { frames } from "../screen.ts";

const COLS = 100;
// Tall enough that every block of the turn, opened, is on screen at once (fullscreen mode draws
// only what fits).
const ROWS = 160;
const CTRL_O = "\x0f";
const settle = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A turn: thinking and a sentence, a read, a command, an edit, four tools, then the reply. */
const TURN = [
  {
    blocks: [
      { thinking: "First I'll look at the project." },
      { text: "Let me check the files." },
      { tool: "read", args: { path: "notes.txt" } },
    ],
  },
  { tool: "bash", args: { command: "echo hi" } },
  { tool: "write", args: { path: "out.txt", content: "x\n" } },
  {
    blocks: [
      { tool: "tt_status", args: {} },
      { tool: "tt_status", args: {} },
      { tool: "tt_status", args: {} },
      { tool: "tt_status", args: {} },
    ],
  },
  { blocks: [{ thinking: "Now I can answer." }, { text: "Here is the answer." }] },
];

async function rows(s: PtySession): Promise<string[]> {
  return ((await frames(s.raw, COLS, ROWS)).at(-1)?.rows ?? []).map((r) => r.trimEnd());
}

/** The chat between the user's prompt ("go") and the reply, inclusive. */
function chat(screen: string[], last = "Here is the answer."): string[] {
  const from = screen.findIndex((r) => r.trim() === "go");
  const to = screen.findIndex((r) => r.includes(last));
  return from < 0 || to < 0 ? [] : screen.slice(from, to + 1);
}

const summaries = (lines: string[]) => lines.filter((r) => /^ \+ /.test(r));

describe("the agent's activity, folded", () => {
  let sb: Sandbox;
  beforeEach(() => {
    sb = makeSandbox();
    writeFileSync(join(sb.cwd, "notes.txt"), "notes\n");
  });
  afterEach(() => sb.cleanup());

  const start = (steps: object[], extra: Record<string, string> = {}, args: string[] = []) =>
    new PtySession(
      sb,
      [...FAUX_ARGS, ...args],
      { TAPELOOP_TEST_STEPS: JSON.stringify(steps), TAPELOOP_TEST_SLOW_TOOL: "1", ...extra },
      { raw: true, cols: COLS, rows: ROWS },
    );

  it("folds a turn's activity into one line between the agent's text, opens and closes it", async () => {
    const s = start(TURN);
    let folded: string[] = [];
    try {
      await s.waitForText("Chip design harness for Tiny Tapeout");
      s.write("go\r");
      await s.waitForText("Here is the answer.", 30_000);
      await settle(1000);
      folded = chat(await rows(s));
      // One line, with the counts in order and nothing at zero, and the key once.
      expect(summaries(folded)).toEqual([
        " + 1 command, 1 edit, 1 read, 4 tools · ctrl+o to expand",
      ]);
      expect(folded.join("\n")).not.toMatch(/\b0 [a-z]/);
      // The agent's text and thinking stay; the line sits one blank row from each.
      const text = folded.join("\n");
      for (const t of [
        "First I'll look at the project.",
        "Let me check the files.",
        "Now I can answer.",
      ])
        expect(text).toContain(t);
      const sentence = folded.findIndex((r) => r.includes("Let me check the files."));
      const line = folded.findIndex((r) => r.startsWith(" + "));
      expect(line - sentence).toBe(2);
      expect(folded[line - 1]).toBe("");
      expect(folded[line + 1]).toBe("");
      expect(folded[line + 2]).not.toBe("");
      // None of the blocks is drawn.
      expect(text).not.toContain("$ echo hi");
      expect(text).not.toMatch(/▸ tt_status|▾ tt_status/);

      // The expand key draws every block, in order, with its output; again folds them back.
      s.write(CTRL_O);
      await settle(1000);
      const open = (await rows(s)).join("\n");
      expect(open).toContain("echo hi");
      expect(open).toContain("out.txt");
      expect(open).toContain("notes.txt");
      expect((open.match(/tt_status/g) ?? []).length).toBeGreaterThanOrEqual(4);
      expect(summaries(open.split("\n"))).toEqual([]);
      s.write(CTRL_O);
      await settle(1000);
      expect(summaries(chat(await rows(s)))).toEqual(summaries(folded));
    } finally {
      await s.quit();
    }

    // A resumed session draws the same, from the session's own history.
    const id = /tapeloop --session (\S+)/.exec(s.text())?.[1];
    expect(id).toBeDefined();
    const again = start([], {}, ["--session", id as string]);
    try {
      await again.waitForText("Here is the answer.", 30_000);
      await settle(1000);
      expect(chat(await rows(again))).toEqual(folded);
    } finally {
      await again.quit();
    }
  });

  it("leaves out empty categories, and flags a failed chip tool in the warning colour", async () => {
    const s = start([
      { blocks: [{ text: "Checking." }, { tool: "read", args: { path: "notes.txt" } }] },
      { tool: "tt_fake_harden", args: { fail: true } },
      { blocks: [{ text: "Here is the answer." }] },
    ]);
    try {
      await s.waitForText("Chip design harness for Tiny Tapeout");
      s.write("go\r");
      await s.waitForText("Here is the answer.", 30_000);
      await settle(1000);
      expect(summaries(chat(await rows(s)))).toEqual([
        " + 1 read, 1 tool, 1 failed · ctrl+o to expand",
      ]);
      // ", 1 failed" is drawn in its own colour, after the dim counts.
      expect(s.raw).toMatch(/\x1b\[[0-9;]*m, 1 failed/);
    } finally {
      await s.quit();
    }
  });

  it("keeps a running harden's progress on screen, then folds it into the count", async () => {
    const s = start([
      { blocks: [{ text: "Hardening." }, { tool: "tt_fake_harden", args: {} }] },
      { blocks: [{ text: "Here is the answer." }] },
    ]);
    try {
      await s.waitForText("Chip design harness for Tiny Tapeout");
      s.write("go\r");
      await s.waitForText("step 2 of 3", 20_000);
      const during = (await rows(s)).join("\n");
      expect(during).toMatch(/tt_harden/);
      expect(during).toMatch(/step 2 of 3/);
      await s.waitForText("Here is the answer.", 30_000);
      await settle(1000);
      const after = chat(await rows(s));
      expect(summaries(after)).toEqual([" + 1 tool · ctrl+o to expand"]);
      expect(after.join("\n")).not.toMatch(/▸ tt_harden|▾ tt_harden/);
    } finally {
      await s.quit();
    }
  });

  it('draws every block, as before, with "ui": { "activity": "full" }', async () => {
    mkdirSync(join(sb.home, ".tapeloop"), { recursive: true });
    writeFileSync(
      join(sb.home, ".tapeloop", "tapeloop.json"),
      '{ "ui": { "activity": "full" } }\n',
    );
    const s = start(TURN);
    try {
      await s.waitForText("Chip design harness for Tiny Tapeout");
      s.write("go\r");
      await s.waitForText("Here is the answer.", 30_000);
      await settle(1000);
      const all = (await rows(s)).join("\n");
      expect(all).toContain("echo hi");
      expect(summaries(all.split("\n"))).toEqual([]);
    } finally {
      await s.quit();
    }
  });

  it("leaves print mode's output as it was", async () => {
    const env = { TAPELOOP_TEST_STEPS: JSON.stringify(TURN) };
    const folded = await runLauncher(sb, [...FAUX_ARGS, "-p", "go"], env);
    mkdirSync(join(sb.home, ".tapeloop"), { recursive: true });
    writeFileSync(
      join(sb.home, ".tapeloop", "tapeloop.json"),
      '{ "ui": { "activity": "full" } }\n',
    );
    const full = await runLauncher(sb, [...FAUX_ARGS, "-p", "go"], env);
    expect(folded.code).toBe(0);
    expect(folded.stdout).toBe(full.stdout);
    expect(folded.stdout).toContain("Here is the answer.");
    expect(folded.stdout).not.toMatch(/^ ?\+ \d/m);
  });
});
