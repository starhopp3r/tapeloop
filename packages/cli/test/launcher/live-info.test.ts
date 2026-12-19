// Live information at startup, in a real terminal (ADR 0011). The sources are served from the
// recorded fixtures by the test fetch preload (fixtures/fetch-recorder.mjs), held back for a few
// seconds: the screen must not wait for them, and the project card must change in place when they
// arrive. Nothing here touches the network.
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isolateGit } from "../../../shared/test/helpers.ts";
import { buildState } from "../../../tapeloop-pack/test/ui-states.ts";
import { FAUX_ARGS, makeSandbox, readLines, runLauncher, type Sandbox } from "../helpers.ts";
import { PtySession } from "../pty.ts";
import { frames } from "../screen.ts";

const COLS = 100;
const ROWS = 40;
const FIX = new URL("../../../shared/test/fixtures/live/", import.meta.url);
const SKY_PIN = JSON.parse(
  readFileSync(new URL("../../../../data/versions.json", import.meta.url), "utf8"),
).templates.sky.commit as string;

let sb: Sandbox;
let restoreGit: () => void;
let live: string;
/** The same answers, but with tiles left on ttsky26d, so the card shows its closing time. */
let liveOpen: string;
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
  liveOpen = join(sb.root, "live-open");
  mkdirSync(liveOpen, { recursive: true });
  for (const f of ["chips.html", "refs-ttsky-verilog-template.txt"])
    copyFileSync(join(live, f), join(liveOpen, f));
  const api = JSON.parse(readFileSync(join(live, "submission-stats.json"), "utf8")) as {
    shuttles: { slug: string; tiles_used: number }[];
  };
  for (const x of api.shuttles) if (x.slug === "ttsky26d") x.tiles_used = 400;
  writeFileSync(join(liveOpen, "submission-stats.json"), JSON.stringify(api));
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
  // Pin the fixture project to ttsky26d so the 2026-11-27 recorded live fixtures match.
  const wf = join(cwd, ".github", "workflows", "gds.yaml");
  writeFileSync(wf, readFileSync(wf, "utf8").replace(/ttsky\w+/g, "ttsky26d"));
  const pj = join(cwd, ".tapeloop", "project.json");
  const manifest = JSON.parse(readFileSync(pj, "utf8")) as Record<string, unknown>;
  manifest.shuttleChoice = { shuttle: "ttsky26d", tile: "none", chosen: "2026-11-27" };
  writeFileSync(pj, `${JSON.stringify(manifest, null, 2)}\n`);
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
    // The sources answer only when the test says so: the card must be drawn while they have not.
    // This used to hold them back 4 s and require the card within 4 s of the launcher's start,
    // which a launcher slower to start than that failed with no frame drawn (load 87 and again in
    // its re-run, 2026-12-05), though the startup never waited for them.
    const hold = join(sb.root, "release-tui");
    // In Singapore, where 30 November, 20:00 UTC is Tuesday 1 December, 04:00 local.
    const { s, home, fetchLog } = session("tui", {
      TAPELOOP_TEST_LIVE_DIR: liveOpen,
      TAPELOOP_TEST_LIVE_HOLD: hold,
      TZ: "Asia/Singapore",
    });
    try {
      await s.waitForText("Shuttle ttsky26d", 60_000);
      // The card is up before any source has answered: the recorded values, dated.
      const before = (await frames(s.raw, COLS, ROWS)).at(-1)?.rows ?? [];
      expect(flat(before)).not.toContain("20:00 UTC");
      // Then the answers arrive and the same card says the closing time, local first.
      writeFileSync(hold, "");
      await s.waitForText("20:00 UTC)", 60_000);
      await new Promise((r) => setTimeout(r, 500));
      const after = (await frames(s.raw, COLS, ROWS)).at(-1)?.rows ?? [];
      const card = cardRow(after);
      expect(card).toBe(cardRow(before));
      expect(flat(after.slice(card, card + 6))).toContain(
        "Shuttle ttsky26d closes in 4 days, Tuesday 1 December, 04:00 SGT (30 November, 20:00 UTC)",
      );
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
      writeFileSync(hold, "");
      await s.quit();
    }
  });

  it("says a full shuttle first, and what full means", async () => {
    const { s } = session("full", { TAPELOOP_TEST_LIVE_DIR: live, TZ: "UTC" });
    try {
      await s.waitForText("is full", 60_000);
      await new Promise((r) => setTimeout(r, 500));
      const rows = (await frames(s.raw, COLS, ROWS)).at(-1)?.rows ?? [];
      const card = cardRow(rows);
      expect(flat(rows.slice(card, card + 6))).toContain(
        "Shuttle ttsky26d is full: all 512 tiles taken (closes 30 November, 20:00 UTC)",
      );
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
      expect(flat(rows.slice(card, card + 7))).toMatch(/Shuttle ttsky26d/);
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
      TZ: "UTC",
    });
    try {
      await s.waitForText("This project's shuttle", 60_000);
      // The text reaches the stream before pi-tui finishes the frame that shows it: read frames
      // until one has the line.
      let rows: string[] = [];
      for (let i = 0; i < 50; i++) {
        rows = (await frames(s.raw, COLS, ROWS)).at(-1)?.rows ?? [];
        if (flat(rows).includes("it can no longer be submitted.")) break;
        await new Promise((r) => setTimeout(r, 200));
      }
      expect(rows.filter((r) => r.includes("This project's shuttle"))).toHaveLength(1);
      expect(flat(rows)).toMatch(
        /This project's shuttle ttsky26d closed on 30 November[^;]*; it can no longer be submitted\. No shuttle is open on sky130A\./,
      );
    } finally {
      await s.quit();
    }
  });

  it("tapeloop new --help reads the cache from disk and asks nothing upstream (ADR 0011, Amendments, 2026-12-05)", async () => {
    const home = join(sb.root, "home-new-help");
    mkdirSync(join(home, ".tapeloop"), { recursive: true });
    copyFileSync(
      new URL("cases/live-info-2026-12-04.json", FIX),
      join(home, ".tapeloop", "live-info.json"),
    );
    const fetchLog = join(sb.root, "fetch-new-help.log");
    const r = await runLauncher({ ...sb, home, fetchLog }, ["new", "--help"], {
      TAPELOOP_TEST_NOW: "2026-12-04T12:30:00Z",
      TZ: "Asia/Singapore",
    });
    expect(r.code).toBe(0);
    const gf = r.stdout.split("\n").find((l) => l.trimStart().startsWith("gf ")) ?? "";
    expect(gf).toContain("closing in 4 days, Tuesday 8 December, 04:00 SGT");
    expect(gf).toContain("ttgf26e no tiles for the public; 90 held for workshops");
    expect(gf).toContain(
      "No tile is available to the public on gf180mcuD now: you need a workshop coupon. Next: ttgf27a, expected April 2027.",
    );
    expect(r.stdout).toContain("no shuttle open on sky130A. Next: ttsky27a");
    expect(readLines(fetchLog)).toEqual([]);
  });
});
