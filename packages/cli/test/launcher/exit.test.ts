// What TapeLoop leaves in the terminal when it exits (ADR 0006, Amendments, 2026-11-26): every way
// out leaves the terminal usable and holds no banner, card, hints, rail, input box or footer; at
// most a two-line note on how to resume. Fullscreen (Pi's default) unless a test says otherwise.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { isolateGit } from "../../../shared/test/helpers.ts";
import { buildState } from "../../../tapeloop-pack/test/ui-states.ts";
import { BANNER_DRAWN, FAUX_ARGS, makeSandbox, type Sandbox } from "../helpers.ts";
import { PtySession } from "../pty.ts";
import { type AfterExit, afterExit } from "../screen.ts";

const COLS = 100;
const ROWS = 30;
const settle = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Lines that only a live TapeLoop screen has. */
const LIVE: [string, RegExp][] = [
  ["banner", /████|▀█▀ █▀█ █▀█/],
  ["project card", /╭─ Adder|tt_um_octocat_adder/],
  ["command hints", /\/grill-with-docs|\/new-project {2}create/],
  ["flow rail", /info {3}spec|●━|○┄/],
  ["input box", /^─{20,}$/],
  ["footer", /running since|no harden yet|echo · \d/],
  ["panel or dialog", /New project · step|allow this\?/],
];

function liveLines(screen: AfterExit): string[] {
  return screen.text.flatMap((l) =>
    LIVE.filter(([, re]) => re.test(l.trim())).map(([name]) => `${name}: ${l.trim()}`),
  );
}

function expectUsable(screen: AfterExit): void {
  expect(screen.buffer, "left the alternate screen").toBe("normal");
  expect(screen.cursorVisible, "cursor visible").toBe(true);
  expect(screen.plainText, "colours and styles reset").toBe(true);
  expect(screen.bracketedPaste, "bracketed paste off").toBe(false);
  expect(screen.mouse, "mouse reporting off").toBe("none");
  expect(screen.focusEvents, "focus reporting off").toBe(false);
  expect(screen.titleRestored, "terminal title restored").toBe(true);
}

describe("leaving TapeLoop", () => {
  let sb: Sandbox;
  let restoreGit: () => void;
  let project: string;
  beforeEach(() => {
    sb = makeSandbox();
    restoreGit = isolateGit(sb.root);
    project = buildState("sky", "progress", join(sb.root, "chip"), Date.now() - 5 * 60_000);
  });
  afterEach(() => {
    restoreGit();
    sb.cleanup();
  });

  function start(
    opts: {
      exit?: "clear" | "keep";
      regular?: boolean;
      env?: Record<string, string>;
      rows?: number;
    } = {},
  ) {
    if (opts.exit) {
      mkdirSync(join(sb.home, ".tapeloop"), { recursive: true });
      writeFileSync(
        join(sb.home, ".tapeloop", "tapeloop.json"),
        JSON.stringify({ ui: { exit: opts.exit } }),
      );
    }
    const args = [...FAUX_ARGS, ...(opts.regular ? ["--tui-mode", "regular"] : [])];
    return new PtySession({ ...sb, cwd: project }, args, opts.env ?? {}, {
      raw: true,
      cols: COLS,
      rows: opts.rows ?? ROWS,
    });
  }

  async function ready(s: PtySession, chat = true): Promise<void> {
    await s.waitForText("running since");
    await settle(500);
    if (chat) {
      s.write("hello\r");
      await s.waitForText("pong from faux model");
      await settle(400);
    }
  }

  async function finish(s: PtySession, rows = ROWS): Promise<AfterExit> {
    await s.waitForExit();
    return afterExit(s.raw, COLS, rows);
  }

  /** The note on how to resume, and nothing else of TapeLoop's. */
  function expectClean(screen: AfterExit, resumable: boolean): void {
    expect(liveLines(screen)).toEqual([]);
    expect(screen.text.length).toBeLessThanOrEqual(2);
    if (resumable) {
      expect(screen.text[0]).toContain("To resume this session:");
      expect(screen.text[1]).toMatch(/^tapeloop --session \S+$/);
    } else expect(screen.text).toEqual([]);
    expectUsable(screen);
  }

  it("/quit leaves only how to resume", async () => {
    const s = start();
    await ready(s);
    s.write("/quit\r");
    expectClean(await finish(s), true);
  }, 60_000);

  it("Ctrl+C twice", async () => {
    const s = start();
    await ready(s);
    s.write("\x03");
    await settle(100);
    s.write("\x03");
    expectClean(await finish(s), true);
  }, 60_000);

  it("Ctrl+D on an empty input", async () => {
    const s = start();
    await ready(s);
    s.write("\x04");
    expectClean(await finish(s), true);
  }, 60_000);

  it.skipIf(process.platform === "win32")(
    "closing the terminal (SIGHUP) with the new-project form open",
    async () => {
      const s = start();
      await ready(s, false);
      await s.command("/new-project");
      await s.waitForText("New project · step 1 of 12");
      await settle(300);
      s.kill("SIGHUP");
      expectClean(await finish(s), false);
    },
    60_000,
  );

  it.skipIf(process.platform === "win32")(
    "closing the terminal (SIGHUP) with a guard dialog open",
    async () => {
      const s = start({ env: { TAPELOOP_TEST_BASH_CMD: "git push origin main" } });
      await ready(s, false);
      s.write("push it\r");
      await s.waitForText("allow this?");
      await settle(300);
      s.kill("SIGHUP");
      expectClean(await finish(s), false);
    },
    60_000,
  );

  it("after a cancelled tool run", async () => {
    const s = start({ env: { TAPELOOP_TEST_BASH_CMD: "sleep 30" } });
    await ready(s, false);
    s.write("wait\r");
    await s.waitForText("sleep 30");
    await settle(800);
    s.write("\x1b"); // cancel the run
    await settle(1500);
    s.write("/quit\r");
    expectClean(await finish(s), true);
  }, 60_000);

  for (const signal of ["SIGTERM", "SIGINT"] as const) {
    it.skipIf(process.platform === "win32")(
      `a ${signal} from outside`,
      async () => {
        const s = start();
        await ready(s);
        s.kill(signal);
        expectClean(await finish(s), false);
      },
      60_000,
    );
  }

  it("a crash leaves its error on screen, after the cleanup", async () => {
    const s = start({ env: { TAPELOOP_TEST_CRASH: "1" } });
    await ready(s, false);
    s.write("/test-crash\r");
    const screen = await finish(s);
    expect(liveLines(screen)).toEqual([]);
    expect(screen.text[0]).toBe("tapeloop exiting due to uncaughtException:");
    expect(screen.text.join("\n")).toContain("Error: test crash from the faux extension");
    expectUsable(screen);
  }, 60_000);

  it('ui.exit "keep" leaves the conversation, without the input box, footer or rail', async () => {
    // Rows enough for the banner (with the project card's shuttle line, ADR 0011) and, on Linux,
    // Pi's two lines about downloading fd and ripgrep, above the conversation.
    const s = start({ exit: "keep", rows: 36 });
    await ready(s);
    s.write("/quit\r");
    const screen = await finish(s, 36);
    const all = screen.text.join("\n");
    expect(all).toContain("hello");
    expect(all).toContain("pong from faux model");
    expect(all).toMatch(BANNER_DRAWN);
    const live = liveLines(screen).filter((l) => /^(flow rail|input box|footer|panel)/.test(l));
    expect(live).toEqual([]);
    expect(screen.text.slice(-2)[0]).toContain("To resume this session:");
    expectUsable(screen);
  }, 60_000);

  it.skipIf(process.platform === "win32")(
    'ui.exit "keep" with a panel open leaves no panel',
    async () => {
      const s = start({ exit: "keep" });
      await ready(s, false);
      await s.command("/new-project");
      await s.waitForText("New project · step 1 of 12");
      await settle(300);
      s.kill("SIGHUP");
      const screen = await finish(s);
      expect(
        liveLines(screen).filter((l) => /^(flow rail|input box|footer|panel)/.test(l)),
      ).toEqual([]);
      expectUsable(screen);
    },
    60_000,
  );

  it("the regular renderer clears a session that is still on screen", async () => {
    const s = start({ regular: true, rows: 50 });
    await ready(s);
    s.write("/quit\r");
    expectClean(await finish(s, 50), true);
  }, 60_000);

  it("the regular renderer leaves a session that has scrolled away whole, without the live parts", async () => {
    const s = start({ regular: true, rows: 20 });
    await ready(s);
    s.write("/quit\r");
    const screen = await finish(s, 20);
    expect(screen.text.join("\n")).toContain("pong from faux model");
    expect(liveLines(screen).filter((l) => /^(flow rail|input box|footer|panel)/.test(l))).toEqual(
      [],
    );
    expect(screen.text.slice(-2)[0]).toContain("To resume this session:");
    expectUsable(screen);
  }, 60_000);

  it('the regular renderer with "keep" leaves the conversation, without the live parts', async () => {
    const s = start({ exit: "keep", regular: true });
    await ready(s);
    s.write("/quit\r");
    const screen = await finish(s);
    expect(screen.text.join("\n")).toContain("pong from faux model");
    expect(liveLines(screen).filter((l) => /^(flow rail|input box|footer|panel)/.test(l))).toEqual(
      [],
    );
    expectUsable(screen);
  }, 60_000);
});
