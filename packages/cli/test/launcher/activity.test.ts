// biome-ignore-all lint/suspicious/noControlCharactersInRegex: these tests match terminal escape sequences.
// The agent's activity, folded, in a real terminal (ADR 0006, Amendments, 2026-11-26): a run of
// tool calls between the agent's text is one dim line of counts; a click on it opens that group
// alone to one row per item, and a click on a row opens that item's output; the expand key opens
// nothing; /open-activity (with "all", every item too) and /close-activity open and close them all;
// states survive new messages; a running harden shows its progress in its row until it ends, a
// failed chip tool is flagged, no row wraps, a resumed session looks the same with every group
// closed, "full" draws everything, and print mode is unchanged.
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

/** A left click (press and release, SGR mouse reports) on a screen row, 0-based. */
function click(s: PtySession, row: number, col = 2) {
  s.write(`\x1b[<0;${col};${row + 1}M\x1b[<0;${col};${row + 1}m`);
}

async function rows(s: PtySession): Promise<string[]> {
  return ((await frames(s.raw, COLS, ROWS)).at(-1)?.rows ?? []).map((r) => r.trimEnd());
}

/** The chat between the user's prompt ("go") and the reply, inclusive. */
function chat(screen: string[], last = "Here is the answer."): string[] {
  const from = screen.findIndex((r) => r.trim() === "go");
  const to = screen.findIndex((r) => r.includes(last));
  return from < 0 || to < 0 ? [] : screen.slice(from, to + 1);
}

const summaries = (lines: string[]) => lines.filter((r) => /^ [+-] /.test(r));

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
        " + 1 command, 1 edit, 1 read, 4 tools · click to expand",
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
      expect(text).not.toContain("ctrl+o");
      expect(line - sentence).toBe(2);
      expect(folded[line - 1]).toBe("");
      expect(folded[line + 1]).toBe("");
      expect(folded[line + 2]).not.toBe("");
      // None of the blocks is drawn.
      expect(text).not.toContain("$ echo hi");
      expect(text).not.toMatch(/▸ tt_status|▾ tt_status/);

      // A click opens the group to one row per item, in order, with no output; again closes it.
      const screen = await rows(s);
      const at = screen.findIndex((r) => r.startsWith(" + "));
      click(s, at);
      await settle(1000);
      const open = await rows(s);
      expect(summaries(open)).toEqual([
        " - 1 command, 1 edit, 1 read, 4 tools · click to collapse",
      ]);
      expect(open.slice(at + 1, at + 8)).toEqual([
        "   ▸ read  notes.txt",
        "   ▸ $  echo hi",
        "   ▸ write  out.txt · +1",
        "   ▸ tt_status  0 of 0 passed",
        "   ▸ tt_status  0 of 0 passed",
        "   ▸ tt_status  0 of 0 passed",
        "   ▸ tt_status  0 of 0 passed",
      ]);
      expect(open[at + 8]).toBe("");
      click(
        s,
        screen.findIndex((r) => r.startsWith(" + ")),
      );
      await settle(1000);
      expect(chat(await rows(s))).toEqual(folded);
      // Opened again before quitting: a resumed session starts with every group closed.
      click(
        s,
        screen.findIndex((r) => r.startsWith(" + ")),
      );
      await settle(800);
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
        " + 1 read, 1 tool, 1 failed · click to expand",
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
      // Its group is open while it runs, its row marked running and open on its live progress.
      expect(during).toMatch(/^ - 1 tool · click to collapse$/m);
      expect(during).toMatch(/^ {3}▾ tt_fake_harden · running$/m);
      expect(during).toMatch(/step 2\/3/);
      await s.waitForText("Here is the answer.", 30_000);
      await settle(1000);
      const after = chat(await rows(s));
      expect(summaries(after)).toEqual([" + 1 tool · click to expand"]);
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

/** Three groups of mixed items: a read and a command; a write, an edit and a tool; a read and a
 * chip tool that fails. */
const LONG = "echo one two three four five six seven eight nine ten eleven twelve thirteen";
const THREE = [
  {
    blocks: [
      { text: "First, the files." },
      { tool: "read", args: { path: "notes.txt", offset: 1, limit: 2 } },
    ],
  },
  { tool: "bash", args: { command: LONG } },
  {
    blocks: [
      { text: "Now the edit." },
      { tool: "write", args: { path: "out.txt", content: "alpha\nbeta\n" } },
    ],
  },
  {
    tool: "edit",
    args: { path: "notes.txt", edits: [{ oldText: "notes", newText: "notes\nmore" }] },
  },
  { tool: "tt_status", args: {} },
  {
    blocks: [
      { text: "Then a last look." },
      { tool: "read", args: { path: "extra.txt" } },
      { tool: "tt_fake_harden", args: { fail: true } },
    ],
  },
  { blocks: [{ text: "Here is the answer." }] },
];
const LINES = [
  " + 1 command, 1 read · click to expand",
  " + 2 edits, 1 tool",
  " + 1 read, 1 tool, 1 failed",
];
const ROWS2 = [
  "   ▸ write  out.txt · +2",
  "   ▸ edit  notes.txt · +1 -0",
  "   ▸ tt_status  0 of 0 passed",
];
/** What only an opened item draws: the written file's lines. */
const WRITTEN = "alpha";
/** An item's row, by what it starts with. */
const rowOf = (screen: string[], start: string) => screen.findIndex((r) => r.startsWith(start));

describe("groups open to their items, and each item opens on its own", () => {
  let sb: Sandbox;
  beforeEach(() => {
    sb = makeSandbox();
    for (const f of ["notes.txt", "extra.txt"]) writeFileSync(join(sb.cwd, f), "notes\n");
  });
  afterEach(() => sb.cleanup());

  async function started(cols = COLS): Promise<PtySession> {
    const s = new PtySession(
      sb,
      FAUX_ARGS,
      { TAPELOOP_TEST_STEPS: JSON.stringify(THREE), TAPELOOP_TEST_SLOW_TOOL: "1" },
      { raw: true, cols, rows: ROWS },
    );
    await s.waitForText("Chip design harness for Tiny Tapeout");
    s.write("go\r");
    await s.waitForText("Here is the answer.", 30_000);
    await settle(1000);
    return s;
  }
  const at = (s: PtySession, cols = COLS) =>
    frames(s.raw, cols, ROWS).then((f) => (f.at(-1)?.rows ?? []).map((r) => r.trimEnd()));

  it("a group opens to one row per item with no output, and moves nothing else", async () => {
    const s = await started();
    try {
      const folded = await rows(s);
      expect(summaries(folded)).toEqual(LINES);
      const g = folded.indexOf(LINES[1] as string);
      click(s, g);
      await settle(1000);
      const open = await rows(s);
      expect(summaries(open)).toEqual([LINES[0], " - 2 edits, 1 tool", LINES[2]]);
      // One row per item, in order, one line each, no blank rows between, and no output.
      expect(open.slice(g + 1, g + 4)).toEqual(ROWS2);
      expect(open[g + 4]).toBe("");
      expect(open.join("\n")).not.toContain(WRITTEN);
      // Nothing else moves: rows above stay; rows below come after the 3 added rows; the rail,
      // the input box and the footer keep their places.
      expect(open.slice(0, g)).toEqual(folded.slice(0, g));
      const below = chat(folded).slice(chat(folded).indexOf(LINES[1] as string) + 1);
      expect(open.slice(g + 4, g + 4 + below.length)).toEqual(below);
      expect(open.slice(-8)).toEqual(folded.slice(-8));
      // Closed again, the screen is as it was.
      click(s, g);
      await settle(1000);
      expect(await rows(s)).toEqual(folded);
    } finally {
      await s.quit();
    }
  });

  it("a click on a row opens only that item under it; again closes it; the group keeps them", async () => {
    const s = await started();
    try {
      const folded = await rows(s);
      const g = folded.indexOf(LINES[1] as string);
      click(s, g);
      await settle(1000);
      const open = await rows(s);
      click(s, g + 1);
      await settle(1000);
      const item = await rows(s);
      // Its marker turns, its output is under it, indented; the other items and groups are as they were.
      expect(item[g + 1]).toBe("   ▾ write  out.txt · +2");
      const next = rowOf(item, "   ▸ edit");
      const output = item.slice(g + 2, next);
      expect(output.join("\n")).toContain(WRITTEN);
      for (const l of output) if (l) expect(l).toMatch(/^ {5}/);
      expect(item.slice(next, next + 2)).toEqual(ROWS2.slice(1));
      expect(summaries(item)).toEqual(summaries(open));
      expect(item.slice(0, g + 1)).toEqual(open.slice(0, g + 1));
      const end = open.findIndex((r) => r.includes("Here is the answer."));
      const below = open.slice(g + 2, end + 1);
      expect(item.slice(next, next + below.length)).toEqual(below);
      expect(item.slice(-8)).toEqual(open.slice(-8));
      // Closing and reopening the group brings the item back open.
      click(s, g);
      await settle(1000);
      expect(summaries(await rows(s))).toEqual(LINES);
      click(s, g);
      await settle(1000);
      expect(await rows(s)).toEqual(item);
      // A second click on the row closes it.
      click(s, g + 1);
      await settle(1000);
      expect(await rows(s)).toEqual(open);
    } finally {
      await s.quit();
    }
  });

  it("the expand key opens and closes nothing", async () => {
    const s = await started();
    try {
      const folded = await rows(s);
      const g = folded.indexOf(LINES[1] as string);
      click(s, g);
      await settle(800);
      click(s, g + 1);
      await settle(1000);
      const before = chat(await rows(s));
      for (let i = 0; i < 2; i++) {
        s.write(CTRL_O);
        await settle(1000);
        const after = chat(await rows(s));
        expect(summaries(after)).toEqual(summaries(before));
        expect(after.filter((r) => /^ {3}[▸▾] /.test(r))).toEqual(
          before.filter((r) => /^ {3}[▸▾] /.test(r)),
        );
      }
    } finally {
      await s.quit();
    }
  });

  it("/open-activity opens the groups, with all every item too, and /close-activity everything", async () => {
    const s = await started();
    try {
      s.write("/open-activity\r");
      await settle(1500);
      let screen = await rows(s);
      expect(summaries(screen)).toEqual([
        " - 1 command, 1 read · click to collapse",
        " - 2 edits, 1 tool",
        " - 1 read, 1 tool, 1 failed",
      ]);
      expect(screen.filter((r) => r.startsWith("   ▸ ")).length).toBe(7);
      expect(screen.join("\n")).not.toContain(WRITTEN);
      s.write("/open-activity all\r");
      await settle(1500);
      screen = await rows(s);
      expect(screen.filter((r) => r.startsWith("   ▾ ")).length).toBe(7);
      expect(screen.join("\n")).toContain(WRITTEN);
      s.write("/close-activity\r");
      await settle(1500);
      screen = await rows(s);
      expect(summaries(screen)).toEqual(LINES);
      // Everything closed: reopening a group shows its items closed.
      click(s, screen.indexOf(LINES[1] as string));
      await settle(1000);
      screen = await rows(s);
      expect(screen.filter((r) => r.startsWith("   ▸ "))).toEqual(ROWS2);
    } finally {
      await s.quit();
    }
  });

  it("flags a failed item on its row and on the line", async () => {
    const s = await started();
    try {
      const folded = await rows(s);
      expect(folded).toContain(LINES[2]);
      click(s, folded.indexOf(LINES[2] as string));
      await settle(1000);
      const open = await rows(s);
      expect(open).toContain("   ▸ tt_fake_harden  failed · 3.0 s");
      // The failed row's marker is drawn in another colour than a row that passed.
      const marker = (name: string) =>
        new RegExp(`(\\x1b\\[[0-9;]*m)▸(?:\\x1b\\[[0-9;]*m)* (?:\\x1b\\[[0-9;]*m)*${name}`).exec(
          s.raw,
        )?.[1];
      expect(marker("tt_fake_harden")).toBeDefined();
      expect(marker("tt_fake_harden")).not.toBe(marker("read"));
    } finally {
      await s.quit();
    }
  });

  for (const cols of [60, 50]) {
    it(`no row wraps at ${cols} columns`, async () => {
      const s = await started(cols);
      try {
        s.write("/open-activity\r");
        await settle(1500);
        const screen = await at(s, cols);
        const rowsDrawn = screen.filter((r) => /^ {3}▸ /.test(r));
        expect(rowsDrawn.length).toBe(7);
        // Each group's rows run straight from its line to the blank row after it.
        for (const line of summaries(screen)) {
          const i = screen.indexOf(line);
          const n = screen.slice(i + 1).findIndex((r) => r === "");
          expect(screen.slice(i + 1, i + 1 + n).every((r) => /^ {3}▸ /.test(r))).toBe(true);
        }
        const command = rowsDrawn.find((r) => r.includes("$")) as string;
        expect(command.endsWith("…")).toBe(true);
        expect(command.length).toBeLessThanOrEqual(cols);
      } finally {
        await s.quit();
      }
    });
  }

  it("keeps groups and items as they were when a new message arrives", async () => {
    const s = await started();
    try {
      const folded = await rows(s);
      const g = folded.indexOf(LINES[1] as string);
      click(s, g);
      await settle(800);
      click(s, g + 1);
      await settle(1000);
      const before = chat(await rows(s));
      s.write("more\r");
      await s.waitForText("pong from faux model", 20_000);
      await settle(1000);
      expect(chat(await rows(s))).toEqual(before);
    } finally {
      await s.quit();
    }
  });
});
