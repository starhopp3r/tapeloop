// biome-ignore-all lint/suspicious/noControlCharactersInRegex: these tests remove terminal escape sequences.
// Opening a created project in the same TUI (ADR 0002 and ADR 0006, Amendments, 2026-11-26), in a
// real terminal, in Pi's default fullscreen mode. Templates come from local repositories
// (offline-template.ts), so nothing is fetched.
import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FAUX_ARGS, makeSandbox, type Sandbox } from "../helpers.ts";
import { offlineTemplates } from "../offline-template.ts";
import { PtySession } from "../pty.ts";
import { afterExit, frames, panelAround } from "../screen.ts";

// Wide enough for a whole project path on one line: under macOS's long temporary folder, and the test
// run's own folder inside it (scripts/test/temp-guard.ts), a narrower terminal wraps it.
const COLS = 160;
const ROWS = 40;
const settle = (ms: number) => new Promise((r) => setTimeout(r, ms));
const FLAGS = `--template sky --shuttle later --tile none --title Adder --author Octo --description Adds --tiles 1x1 --top-module tt_um_octo_adder --pins "ui[0]=a, uo[0]=sum"`;
/** What only the old session's screen shows, and what Pi shows while a session loads. */
const OLD_SCREEN = /No Tiny Tapeout project here/;
const PI_LOADING = /Press ctrl\+o to show full startup help|escape interrupt · ctrl\+c|v1\.6\.0/;
const TRUST = /Trust project folder\?/;

/** The screen now, as rows. */
async function screenRows(s: PtySession): Promise<string[]> {
  return (await frames(s.raw, COLS, ROWS)).at(-1)?.rows ?? [];
}
const joined = (rows: string[]) => rows.join(" ").replace(/\s+/g, " ");
/**
 * The screen once it shows `text`. waitForText reads the raw stream, which can hold a frame's text
 * before pi-tui ends that frame; the screen is the last complete frame.
 */
async function screenWith(s: PtySession, text: string, timeoutMs = 20_000): Promise<string> {
  await s.waitForText(text, timeoutMs);
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const shown = joined(await screenRows(s));
    if (shown.includes(text) || Date.now() > deadline) return shown;
    await settle(100);
  }
}

/** Fills the form from flags, answers "Where it lives" and stops at the summary. */
async function toSummary(s: PtySession, dir: string, extra = ""): Promise<void> {
  await s.command(`/new-project ${dir} ${FLAGS}${extra}`);
  await s.waitForText("step 12 of 13");
  await settle(300);
  s.write("\r");
  await s.waitForText("step 13 of 13");
  await settle(300);
}

/** The lines printed after the alternate screen is left, escape sequences removed. */
function printedAtExit(raw: string): string[] {
  return raw
    .slice(raw.lastIndexOf("\x1b[?1049l"))
    .replace(/\x1b\][^\x07]*\x07|\x1b\[[0-9;?<>=]*[A-Za-z]|\x1b[=>]/g, "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
}

function sessionFiles(sb: Sandbox): string[] {
  const root = join(sb.home, ".tapeloop", "agent", "sessions");
  if (!existsSync(root)) return [];
  return readdirSync(root, { recursive: true })
    .map(String)
    .filter((f) => f.endsWith(".jsonl"))
    .map((f) => join(root, f));
}

describe("opening the new project", () => {
  let sb: Sandbox;
  beforeEach(() => {
    sb = makeSandbox();
  });
  afterEach(() => sb.cleanup());

  it("goes straight from Create to the new project's welcome screen, where the agent works", async () => {
    const env = {
      ...offlineTemplates(sb, ["sky"], {
        ".agents/skills/demo/SKILL.md":
          "---\nname: demo\ndescription: A test skill in the project.\n---\n\nNothing.\n",
      }),
      TAPELOOP_TEST_BASH_CMD: "echo from the agent > from-agent.txt",
      TAPELOOP_TEST_TOOL: "tt_status",
    };
    const s = new PtySession(sb, FAUX_ARGS, env, { raw: true, cols: COLS, rows: ROWS });
    const dir = join(sb.root, "adder");
    try {
      await s.waitForText("Chip design harness for Tiny Tapeout");
      await toSummary(s, dir);
      const atCreate = s.raw.length;
      s.write("\r");
      await s.waitForText("Opened");
      await settle(800);

      // Every frame from Create on: the cover or the new project, never the old screen, Pi's
      // own loading screen, a trust question or the shell (the alternate screen is never left).
      const before = (await frames(s.raw.slice(0, atCreate), COLS, ROWS)).length;
      const after = (await frames(s.raw, COLS, ROWS)).slice(before);
      expect(after.length).toBeGreaterThan(2);
      for (const [i, f] of after.entries()) {
        const t = joined(f.rows);
        expect(t, `frame ${i}`).not.toMatch(OLD_SCREEN);
        expect(t, `frame ${i}`).not.toMatch(PI_LOADING);
        expect(t, `frame ${i}`).not.toMatch(TRUST);
      }
      expect(s.raw.slice(atCreate)).not.toContain("\x1b[?1049l");
      expect(joined(after[0]?.rows ?? [])).toContain("New project · creating");
      // The cover's panel is the form's, at the same place and size.
      const formFrame = (await frames(s.raw.slice(0, atCreate), COLS, ROWS)).at(-1);
      const formRect = formFrame && panelAround(formFrame, /New project · step 13 of 13/);
      const coverRect = after[0] && panelAround(after[0], /New project · creating/);
      expect(formRect).toBeDefined();
      expect(coverRect).toEqual(formRect);

      // The new project's welcome screen: banner, card, hints, rail and footer.
      const shown = joined(await screenRows(s));
      expect(shown).toContain("Chip design harness for Tiny Tapeout");
      expect(shown).toMatch(/╭─ Adder ─+ sky130A · 1x1 ─╮/);
      expect(shown).toContain("tt_um_octo_adder");
      expect(shown).toContain("/grill-with-docs");
      expect(shown).toMatch(/info\s+spec\s+rtl\s+test/);
      expect(shown).toContain(`Opened ${dir}: a new project from sky.`);
      expect(shown).not.toContain("Resumed session");

      // The agent works there: its shell writes into the project, and tt_status reads it.
      s.write("go\r");
      await s.waitForText("pong from faux model", 30_000);
      await settle(500);
      expect(readFileSync(join(dir, "from-agent.txt"), "utf8")).toBe("from the agent\n");
      expect(existsSync(join(sb.cwd, "from-agent.txt"))).toBe(false);
      // The agent's activity is folded into one line; opened, tt_status read the new project.
      const folded = await screenRows(s);
      expect(joined(folded)).toMatch(/\+ 1 command, 1 tool/);
      // A click on the line opens the group (SGR mouse report, press and release; rows 1-based).
      const row = folded.findIndex((r) => /^ \+ 1 command, 1 tool/.test(r)) + 1;
      s.write(`\x1b[<0;2;${row}M\x1b[<0;2;${row}m`);
      await settle(800);
      expect(joined(await screenRows(s))).toMatch(/tt_status[\s\S]*Adder|Adder[\s\S]*tt_status/);
    } finally {
      await s.quit();
    }
    // Exit is Pi's two-line note on resuming the conversation, and nothing else.
    expect(printedAtExit(s.raw)).toEqual([
      "To resume this session:",
      expect.stringMatching(/^tapeloop --session \S+$/),
    ]);
  });

  it("asks first when the session has a conversation, and staying keeps it", async () => {
    const s = new PtySession(sb, FAUX_ARGS, offlineTemplates(sb), {
      raw: true,
      cols: COLS,
      rows: ROWS,
    });
    const dir = join(sb.root, "adder");
    try {
      await s.waitForText("Chip design harness for Tiny Tapeout");
      s.write("hello there\r");
      await s.waitForText("pong from faux model");
      await toSummary(s, dir);
      s.write("\r");
      const asked = await screenWith(s, "Open the new project?");
      expect(asked).toContain(
        "This conversation is saved; to come back to it later, run tapeloop --session",
      );
      expect(asked).toContain("Stay here");
      s.write("\x1b[B");
      await settle(200);
      s.write("\r");
      await s.waitForText("This session stays in");
      await settle(500);
      const stayed = joined(await screenRows(s));
      expect(stayed).toContain(`cd ${dir} && tapeloop`);
      expect(stayed).toContain("hello there");
      expect(existsSync(join(dir, "info.yaml"))).toBe(true);
    } finally {
      await s.quit();
    }
  });

  it("opening after the question saves the conversation, which stays in its own directory", async () => {
    const s = new PtySession(sb, FAUX_ARGS, offlineTemplates(sb), {
      raw: true,
      cols: COLS,
      rows: ROWS,
    });
    const dir = join(sb.root, "adder");
    try {
      await s.waitForText("Chip design harness for Tiny Tapeout");
      s.write("hello there\r");
      await s.waitForText("pong from faux model");
      await toSummary(s, dir);
      s.write("\r");
      await s.waitForText("Open the new project?");
      await settle(300);
      s.write("\r");
      await s.waitForText("Opened");
      await settle(800);
      const shown = joined(await screenRows(s));
      expect(shown).toMatch(/╭─ Adder/);
      expect(shown).not.toContain("hello there");
      // The old conversation is on disk, recorded in the old directory.
      const old = sessionFiles(sb)
        .map((f) => readFileSync(f, "utf8"))
        .find((t) => t.includes("hello there"));
      expect(old).toBeDefined();
      expect(JSON.parse((old as string).split("\n")[0] as string).cwd).toBe(realpathSync(sb.cwd));
    } finally {
      await s.quit();
    }
  });

  it("when the switch fails, says the project is intact, then gives the command", async () => {
    const env = { ...offlineTemplates(sb), TAPELOOP_TEST_CANCEL_SWITCH: "1" };
    const s = new PtySession(sb, FAUX_ARGS, env, { raw: true, cols: COLS, rows: ROWS });
    const dir = join(sb.root, "adder");
    try {
      await s.waitForText("Chip design harness for Tiny Tapeout");
      await toSummary(s, dir);
      s.write("\r");
      await s.waitForText("This session stays in");
      await settle(500);
      const shown = joined(await screenRows(s));
      const intact = shown.indexOf(`The project is ready in ${dir}, and nothing in it changed`);
      expect(intact).toBeGreaterThan(-1);
      expect(shown).toContain("the switch was cancelled by an extension");
      expect(shown.indexOf(`cd ${dir} && tapeloop`)).toBeGreaterThan(intact);
      expect(existsSync(join(dir, "info.yaml"))).toBe(true);
      // No empty session was left for the project.
      expect(sessionFiles(sb)).toEqual([]);
    } finally {
      await s.quit();
    }
  });

  it("tapeloop new in a terminal opens the project it created", async () => {
    const dir = join(sb.root, "counter");
    const s = new PtySession(
      sb,
      [
        "new",
        dir,
        "--template",
        "sky",
        "--shuttle",
        "later",
        "--tile",
        "none",
        "--title",
        "Counter",
        "--author",
        "Octo",
        "--tiles",
        "1x1",
        "--top-module",
        "tt_um_octo_counter",
      ],
      offlineTemplates(sb),
      { raw: true, cols: COLS, rows: ROWS },
    );
    try {
      // --description is left out so the form opens (without --pins, nothing else is missing).
      await s.waitForText("step 6 of 12");
      await settle(800);
      s.write("Counts\r");
      await s.waitForText("step 9 of 12");
      await settle(300);
      // Pins: "Plan pins later", the default (ADR 0002, Amendments, 2026-11-27).
      s.write("\r");
      // The directory came from the command line: Pins goes on to "Where it lives".
      await s.waitForText("step 11 of 12");
      s.write("\r");
      await s.waitForText("step 12 of 12");
      expect(joined(await screenRows(s))).toContain("Pins: plan later");
      await settle(300);
      s.write("\r");
      await s.waitForText("Opened");
      await settle(800);
      const opened = joined(await screenRows(s));
      expect(opened).toMatch(/╭─ Counter/);
      // The card points at planning the pins.
      expect(opened).toMatch(/next: plan the pins/);
    } finally {
      await s.quit();
    }
    // Nothing was said in the project, so there is nothing to resume: exit prints nothing.
    expect(printedAtExit(s.raw)).toEqual([]);
  });

  it("tapeloop new --no-open creates the project, prints where and exits", async () => {
    const dir = join(sb.root, "counter");
    const s = new PtySession(
      sb,
      [
        "new",
        dir,
        "--no-open",
        "--template",
        "sky",
        "--shuttle",
        "later",
        "--tile",
        "none",
        "--title",
        "Counter",
        "--author",
        "Octo",
        "--tiles",
        "1x1",
        "--top-module",
        "tt_um_octo_counter",
      ],
      offlineTemplates(sb),
      { raw: true, cols: COLS, rows: ROWS },
    );
    // --description is left out so the form opens (without --pins, nothing else is missing).
    await s.waitForText("step 6 of 12");
    await settle(800);
    s.write("Counts\r");
    await s.waitForText("step 9 of 12");
    await settle(300);
    // Pins: "Name pins now", then the names.
    s.write("\x1b[B");
    await settle(200);
    s.write("\r");
    await s.waitForText("step 10 of 13");
    await settle(300);
    s.write("ui[0]=go\r");
    // The directory came from the command line: Pins goes on to "Where it lives".
    await s.waitForText("step 12 of 13");
    s.write("\r");
    await s.waitForText("step 13 of 13");
    await settle(300);
    s.write("\r");
    const code = await Promise.race([s.exitCode(), settle(30_000).then(() => "timeout" as const)]);
    expect(code).toBe(0);
    const end = await afterExit(s.raw, COLS, ROWS);
    const endText = end.text.join("\n");
    expect(endText).toContain(`Created ${dir} from sky`);
    expect(endText).toContain(`Next: cd ${dir} && tapeloop`);
    expect(endText).not.toContain("Opened");
    expect(existsSync(join(dir, "info.yaml"))).toBe(true);
  });

  it("opens the project in Pi's regular renderer too", async () => {
    // The harness's default: --tui-mode regular with the test model.
    const s = new PtySession(sb, [], offlineTemplates(sb), { cols: COLS, rows: ROWS });
    const dir = join(sb.root, "adder");
    try {
      await s.waitForText("Chip design harness for Tiny Tapeout");
      await toSummary(s, dir);
      s.write("\r");
      await s.waitForText("Opened");
      await settle(800);
      const shown = joined(await screenRows(s));
      expect(shown).toMatch(/╭─ Adder/);
      expect(shown).toMatch(/info\s+spec\s+rtl/);
      expect(shown).not.toMatch(TRUST);
    } finally {
      await s.quit();
    }
  });
});
