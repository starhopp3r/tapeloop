// Live information at startup, in a real terminal (ADR 0011). The sources are served from the
// recorded fixtures by the test fetch preload (fixtures/fetch-recorder.mjs), held back for a few
// seconds: the screen must not wait for them, and the project card must change in place when they
// arrive. Nothing here touches the network.
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isolateGit } from "../../../shared/test/helpers.ts";
import { buildState } from "../../../tapeloop-pack/test/ui-states.ts";
import { FAUX_ARGS, makeSandbox, readLines, type Sandbox } from "../helpers.ts";
import { PtySession } from "../pty.ts";
import { frames } from "../screen.ts";

const COLS = 100;
const ROWS = 40;
const DELAY_MS = 4000;
const FIX = new URL("../../../shared/test/fixtures/live/", import.meta.url);
const SKY_PIN = JSON.parse(
  readFileSync(new URL("../../../../data/versions.json", import.meta.url), "utf8"),
).templates.sky.commit as string;

let sb: Sandbox;
let restoreGit: () => void;
let live: string;
beforeAll(() => {
  sb = makeSandbox();
  restoreGit = isolateGit(sb.root);
  live = join(sb.root, "live");
  mkdirSync(live, { recursive: true });
  for (const f of ["submission-stats.json", "chips.html"])
    copyFileSync(new URL(f, FIX), join(live, f));
  writeFileSync(
    join(live, "refs-ttsky-verilog-template.txt"),
    `001e# service=git-upload-pack\n0000015a${SKY_PIN} HEAD\0multi_ack\n0000`,
  );
});
afterAll(() => {
  restoreGit();
  sb.cleanup();
});

/** A sandbox home of its own for each case, so no case reads another's cache. */
function session(name: string, env: Record<string, string>, args: string[] = []) {
  const home = join(sb.root, `home-${name}`);
  mkdirSync(join(home, ".pi", "agent"), { recursive: true });
  const cwd = buildState("sky", "fresh", join(sb.root, `work-${name}`), Date.now() - 60_000);
  const s = new PtySession(
    { ...sb, home, cwd, fetchLog: join(sb.root, `fetch-${name}.log`) },
    [...FAUX_ARGS, ...args],
    { TAPELOOP_TEST_NOW: "2026-11-27T09:00:00Z", ...env },
    { raw: true, cols: COLS, rows: ROWS },
  );
  return { s, home, fetchLog: join(sb.root, `fetch-${name}.log`) };
}

const cardRow = (rows: string[]) => rows.findIndex((r) => /╭─ Adder /.test(r));
/** The screen as one line of words: the card's borders and wrapping removed. */
const flat = (rows: string[]) => rows.join(" ").replace(/[│╭╮╰╯─\s]+/g, " ");

describe("live information at startup", () => {
  it("does not delay startup, and updates the project card in place when the sources answer", async () => {
    const { s, home, fetchLog } = session("tui", {
      TAPELOOP_TEST_LIVE_DIR: live,
      TAPELOOP_TEST_LIVE_DELAY_MS: String(DELAY_MS),
    });
    try {
      const t0 = Date.now();
      await s.waitForText("Shuttle ttsky26d", DELAY_MS);
      // The card is up before any source has answered: the recorded values, dated.
      expect(Date.now() - t0).toBeLessThan(DELAY_MS);
      const before = (await frames(s.raw, COLS, ROWS)).at(-1)?.rows ?? [];
      expect(flat(before)).toContain("as of 27 November");
      expect(flat(before)).not.toContain("20:00 UTC");
      // Then the answers arrive and the same card says the exact closing time and the tiles.
      await s.waitForText("no tiles left", DELAY_MS + 10_000);
      await new Promise((r) => setTimeout(r, 500));
      const after = (await frames(s.raw, COLS, ROWS)).at(-1)?.rows ?? [];
      const card = cardRow(after);
      expect(card).toBe(cardRow(before));
      expect(flat(after.slice(card, card + 6))).toContain(
        "Shuttle ttsky26d closes in 3 days (30 November, 20:00 UTC), no tiles left",
      );
      expect(flat(after)).not.toContain("as of 27 November");
      // Everything above the card stayed where it was.
      expect(after.slice(0, card)).toEqual(before.slice(0, card));
      // The requests named no user or project, and the answers were cached.
      const urls = readLines(fetchLog);
      expect(urls).toContain("https://app.tinytapeout.com/api/shuttles/submission-stats");
      expect(urls.filter((u) => /tapeloop-test|work-tui|octocat/.test(u))).toEqual([]);
      expect(
        JSON.parse(readFileSync(join(home, ".tapeloop", "live-info.json"), "utf8")).version,
      ).toBe(1);
    } finally {
      await s.quit();
    }
  });

  it("offline: says nothing alarming and shows the recorded values with their date", async () => {
    const { s } = session("offline", {});
    try {
      await s.waitForText("Shuttle ttsky26d");
      await new Promise((r) => setTimeout(r, 1500));
      const rows = (await frames(s.raw, COLS, ROWS)).at(-1)?.rows ?? [];
      // The card, and nothing of TapeLoop's own (Pi says it could not download fd or ripgrep
      // where they are not installed, as on Linux CI; that is Pi's, not this check's).
      const card = cardRow(rows);
      expect(flat(rows.slice(card, card + 7))).toContain("as of 27 November");
      const ours = rows.filter((r) => !/fd|ripgrep/.test(r)).join(" ");
      expect(ours).not.toMatch(/could not|failed|error|offline/i);
    } finally {
      await s.quit();
    }
  });

  it("with --no-startup-checks reads nothing upstream", async () => {
    const { s, fetchLog } = session("off", { TAPELOOP_TEST_LIVE_DIR: live }, [
      "--no-startup-checks",
    ]);
    try {
      await s.waitForText("Shuttle ttsky26d");
      await new Promise((r) => setTimeout(r, 1500));
      // TapeLoop's sources only: Pi itself may try to download fd and ripgrep from github.com.
      expect(
        readLines(fetchLog).filter((u) => /tinytapeout|\.git\/info\/refs|registry\.npmjs/.test(u)),
      ).toEqual([]);
    } finally {
      await s.quit();
    }
  });

  it("says once, in one line, when the project's shuttle has closed", async () => {
    const { s } = session("closed", {
      TAPELOOP_TEST_LIVE_DIR: live,
      TAPELOOP_TEST_NOW: "2026-12-01T09:00:00Z",
    });
    try {
      await s.waitForText("it can no longer be submitted.", 15_000);
      const rows = (await frames(s.raw, COLS, ROWS)).at(-1)?.rows ?? [];
      // One line, said once.
      const lines = rows.filter((r) => r.includes("This project's shuttle"));
      expect(lines).toEqual([
        expect.stringContaining(
          "This project's shuttle ttsky26d closed on 30 November; it can no longer be submitted.",
        ),
      ]);
    } finally {
      await s.quit();
    }
  });
});
