// Every panel in a real terminal through a series of sizes (ADR 0006, Amendments, 2026-11-27):
// after every step its rectangle lies wholly inside the screen, its key hints and selected row are
// in view, a size too small shows the "needs more room" message wholly in view, and back at a
// larger size the panel returns with its state. The new-project form is checked at every step with
// text typed. /view-chip has its own series (view-chip.test.ts), with cell sizes too.
import { execFileSync } from "node:child_process";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createdFixture } from "../../../shared/test/helpers.ts";
import { FAUX_ARGS, makeSandbox, type Sandbox } from "../helpers.ts";
import { PtySession } from "../pty.ts";
import { LiveScreen, panelAround, type Screen } from "../screen.ts";

const settle = (ms = 450) => new Promise((r) => setTimeout(r, ms));
const ROOM = /needs (more )?room/i;

/** Sizes larger and smaller, two in quick succession, one too small for any panel, and back. */
const SERIES: { cols: number; rows: number; quick?: boolean }[] = [
  { cols: 100, rows: 30 },
  { cols: 80, rows: 24 },
  { cols: 70, rows: 22, quick: true },
  { cols: 90, rows: 28, quick: true },
  { cols: 60, rows: 20 },
  { cols: 24, rows: 9 },
  { cols: 140, rows: 44 },
  { cols: 120, rows: 40 },
];

interface Expect {
  /** Text on the panel's top rows that identifies it. */
  anchor: RegExp;
  keys: RegExp;
  selected?: RegExp;
}

const text = (sc: Screen) => sc.rows.join("\n");
const flat = (s: string) => s.replace(/\s+/g, " ");

/** Runs the series on an open panel; returns what failed. */
async function series(
  s: PtySession,
  live: LiveScreen,
  e: Expect,
  steps = SERIES,
): Promise<string[]> {
  const problems: string[] = [];
  for (const step of steps) {
    await live.feed(s.raw);
    live.resize(step.cols, step.rows);
    s.resize(step.cols, step.rows);
    await settle(step.quick ? 60 : 450);
    if (step.quick) continue;
    const sc = (await live.feed(s.raw)).at(-1);
    const at = `${step.cols}×${step.rows}`;
    if (!sc) {
      problems.push(`${at}: no frame`);
      continue;
    }
    const t = text(sc);
    if (ROOM.test(flat(t))) {
      const r = panelAround(sc, /[Nn]eeds/);
      if (r && (r.x < 0 || r.y < 0 || r.x + r.width > step.cols || r.y + r.height > step.rows))
        problems.push(`${at}: the room message is not wholly on screen`);
      continue;
    }
    const r = panelAround(sc, e.anchor);
    if (!r) {
      problems.push(`${at}: the panel is not on screen and there is no room message:\n${t}`);
      continue;
    }
    if (r.x < 0 || r.y < 0 || r.x + r.width > step.cols || r.y + r.height > step.rows)
      problems.push(`${at}: the panel ${JSON.stringify(r)} is not wholly on screen`);
    const inside = sc.rows
      .slice(r.y, r.y + r.height)
      .map((row) => row.slice(r.x, r.x + r.width))
      .join("\n");
    if (!e.keys.test(inside)) problems.push(`${at}: the key hints are not in view:\n${inside}`);
    if (e.selected && !e.selected.test(inside))
      problems.push(`${at}: the selected row is not in view:\n${inside}`);
  }
  // The series went through a size too small for it, and came back.
  const last = (await live.feed(s.raw)).at(-1);
  if (last && !panelAround(last, e.anchor)) problems.push("the panel did not come back");
  return problems;
}

describe("every panel through a series of sizes", () => {
  let sb: Sandbox;
  beforeEach(() => {
    sb = makeSandbox();
  });
  afterEach(() => sb.cleanup());

  /** A sky project with its own git repository, so the guard has a commit to show. */
  const project = () => {
    const dir = createdFixture("sky", sb.cwd);
    const git = (...a: string[]) =>
      execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", ...a], {
        cwd: dir,
        stdio: "ignore",
      });
    git("init", "-q");
    git("add", "-A");
    git("commit", "-q", "-m", "start");
    return dir;
  };

  const open = (dir: string, env: Record<string, string> = {}) => {
    const s = new PtySession({ ...sb, cwd: dir }, ["--tui-mode", "fullscreen", ...FAUX_ARGS], env, {
      cols: 120,
      rows: 40,
      raw: true,
    });
    return { s, live: new LiveScreen(120, 40) };
  };

  it("the dashboard, with a stage selected", async () => {
    const { s, live } = open(project());
    try {
      await s.waitForText("Chip design harness for Tiny Tapeout");
      await s.command("/dash");
      await s.waitForText("Dashboard");
      s.write("\x1b[B");
      s.write("\x1b[B");
      await settle();
      const problems = await series(s, live, {
        anchor: /Dashboard/,
        keys: /esc/,
        selected: /› ?\S/,
      });
      expect(problems).toEqual([]);
    } finally {
      live.dispose();
      await s.quit();
    }
  }, 120_000);

  it("the pin planner with a label being typed, and its information view", async () => {
    const { s, live } = open(project());
    try {
      await s.waitForText("Chip design harness for Tiny Tapeout");
      await s.command("/pins");
      await s.waitForText("Pin planner");
      s.write("\x1b[B");
      s.write("\r");
      s.write("sum");
      await settle();
      expect(
        await series(s, live, { anchor: /Pin planner/, keys: /enter keep|esc/, selected: /sum/ }),
      ).toEqual([]);
      s.write("\r");
      s.write("i");
      await settle();
      expect(await series(s, live, { anchor: /Pin planner|Pins/, keys: /esc|↑↓/ })).toEqual([]);
    } finally {
      live.dispose();
      await s.quit();
    }
  }, 180_000);

  it("the shuttle panel and its information view", async () => {
    const { s, live } = open(project());
    try {
      await s.waitForText("Chip design harness for Tiny Tapeout");
      await s.command("/shuttle");
      await s.waitForText("Shuttle ·");
      s.write("\x1b[B");
      await settle();
      expect(
        await series(s, live, { anchor: /Shuttle ·/, keys: /esc cancel/, selected: /›/ }),
      ).toEqual([]);
      s.write("i");
      await settle();
      expect(await series(s, live, { anchor: /Shuttle ·/, keys: /esc|↑↓/ })).toEqual([]);
    } finally {
      live.dispose();
      await s.quit();
    }
  }, 180_000);

  it("a guard confirmation (a commit) with the choice moved", async () => {
    const { s, live } = open(project(), {
      TAPELOOP_TEST_BASH_CMD: "git commit --allow-empty -q -m 'A note'",
    });
    try {
      await s.waitForText("Chip design harness for Tiny Tapeout");
      s.write("go\r");
      await s.waitForText("TapeLoop guard: allow this?", 30_000);
      s.write("\x1b[B");
      await settle();
      const problems = await series(s, live, {
        anchor: /TapeLoop guard: allow this\?/,
        keys: /esc cancel/,
        selected: /› Allow commits for the rest of this run/,
      });
      expect(problems).toEqual([]);
    } finally {
      live.dispose();
      await s.quit();
    }
  }, 120_000);

  it("the question tool with an option chosen", async () => {
    const question = {
      questions: [
        {
          id: "clock",
          label: "Clock",
          prompt: "Which clock should the design run at on the demo board?",
          options: [
            { label: "10 MHz", description: "Slow and safe for any design." },
            { label: "25 MHz", description: "A common choice." },
            { label: "50 MHz", description: "Needs a design that closes timing at 20 ns." },
          ],
        },
      ],
    };
    const { s, live } = open(project(), {
      TAPELOOP_TEST_TOOL: "question",
      TAPELOOP_TEST_TOOL_ARGS: JSON.stringify(question),
    });
    try {
      await s.waitForText("Chip design harness for Tiny Tapeout");
      s.write("go\r");
      await s.waitForText("Which clock should", 30_000);
      s.write("\x1b[B");
      await settle();
      const problems = await series(s, live, {
        anchor: /Which clock should/,
        keys: /esc cancel/,
        selected: /› 2\. 25 MHz/,
      });
      expect(problems).toEqual([]);
    } finally {
      live.dispose();
      await s.quit();
    }
  }, 120_000);

  it("the new-project form at every step, with text typed in, and the pins information view", async () => {
    const { s, live } = open(sb.cwd, { GIT_CONFIG_NOSYSTEM: "1" });
    // A shorter series per step: larger, smaller, too small, and back.
    const steps = [
      { cols: 100, rows: 30 },
      { cols: 60, rows: 22 },
      { cols: 30, rows: 12 },
      { cols: 120, rows: 40 },
    ];
    const walk: { type?: string; press: string[] }[] = [
      { press: ["\x1b[B", "\r"] },
      { press: ["\r"] },
      { press: ["\r"] },
      { type: "Adder", press: ["\r"] },
      { type: "Octo Cat", press: ["\r"] },
      { type: "Adds numbers", press: ["\r"] },
      { press: ["\r"] },
      { press: ["\r"] },
      { press: ["\x1b[B", "\r"] },
      { type: "ui[0]=a", press: [] },
    ];
    try {
      await s.waitForText("Chip design harness for Tiny Tapeout");
      await s.command("/new-project");
      await s.waitForText("New project · step 1 of", 30_000);
      const problems: string[] = [];
      for (const [i, step] of walk.entries()) {
        if (step.type) s.write(step.type);
        await settle(300);
        const p = await series(
          s,
          live,
          {
            anchor: /New project · step \d+ of \d+/,
            keys: /esc cancel|esc/,
            ...(step.type ? { selected: new RegExp(step.type.replace(/[[\]]/g, "\\$&")) } : {}),
          },
          steps,
        );
        problems.push(...p.map((x) => `step ${i + 1}: ${x}`));
        for (const key of step.press) {
          s.write(key);
          await settle(200);
        }
      }
      // The pins step's information view, with the typed text kept behind it.
      s.write("\x1bOP");
      await settle();
      problems.push(
        ...(
          await series(s, live, { anchor: /New project · step \d+ of \d+/, keys: /esc|↑↓/ }, steps)
        ).map((x) => `pins information: ${x}`),
      );
      s.write("\x1b");
      await settle();
      const back = (await live.feed(s.raw)).at(-1);
      expect(back && text(back)).toContain("ui[0]=a");
      expect(problems).toEqual([]);
      s.write("\x1b");
      await s.waitForText("Discard what you entered?");
      s.write("\r");
    } finally {
      live.dispose();
      await s.quit();
    }
  }, 400_000);
});
