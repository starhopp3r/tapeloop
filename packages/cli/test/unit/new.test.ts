import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  emptySources,
  loadTemplates,
  PINS_LATER_NOTE,
  parseInfoYaml,
  setLiveClock,
  setLiveSources,
  setLiveZone,
} from "@tapeloop/shared";
import { describe, expect, it, vi } from "vitest";
import {
  isolateGit,
  localTemplate,
  makeTemplateRepo,
  tempDir,
  testDir,
} from "../../../shared/test/helpers.ts";
import { LIVE_TEST_NOW } from "../../../shared/test/live-clock.setup.ts";
import { NO_PUBLIC_TILES_NOW, noPublicTileSources } from "../../../shared/test/no-public-tiles.ts";
import { type NewEnv, runNew, USER_WAIT_MS } from "../../src/commands/new.ts";

/** Runs `f` on 2026-12-04, 20:30 in Singapore; afterwards the unit tests' clock and no live data. */
async function onDec4<T>(f: () => Promise<T>): Promise<T> {
  setLiveClock(() => NO_PUBLIC_TILES_NOW);
  setLiveZone("Asia/Singapore");
  try {
    return await f();
  } finally {
    setLiveSources(emptySources());
    setLiveClock(() => LIVE_TEST_NOW);
    setLiveZone("UTC");
  }
}

function env(over: Partial<NewEnv> = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const launched: string[][] = [];
  const e: NewEnv = {
    cwd: "/work",
    interactive: false,
    out: (l) => out.push(l),
    err: (l) => err.push(l),
    launch: async (args) => {
      launched.push(args);
    },
    templates: loadTemplates(),
    ...over,
  };
  return { e, out, err, launched };
}

describe("runNew", () => {
  it("prints usage with the registry's template ids", async () => {
    const s = env();
    expect(await runNew(["--help"], s.e)).toBe(0);
    expect(s.out[0]).toContain("Template: ihp, sky, sky-analog, gf");
  });

  it("opens the TUI wizard with the given flags when a terminal is attached and flags are missing", async () => {
    const s = env({ interactive: true });
    expect(await runNew(["my dir", "--template", "sky"], s.e)).toBe(0);
    expect(s.launched).toEqual([
      ["--no-session", '/new-project "my dir" --template sky --exit-when-done'],
    ]);
  });

  it("lists missing flags without a terminal", async () => {
    const s = env();
    expect(await runNew(["--template", "sky"], s.e)).toBe(2);
    expect(s.err[0]).toBe(
      "tapeloop new: missing --title, --author, --description, --top-module. Run it in a terminal to be asked, or pass them as flags.",
    );
    expect(s.launched).toEqual([]);
  });

  it("names the suggested top module, with the GitHub username, when it is missing", async () => {
    const looked: string[] = [];
    const s = env({
      githubUser: async (cwd) => {
        looked.push(cwd);
        return { login: "Star-Hopp3r", source: "remote" };
      },
    });
    expect(await runNew(["--template", "sky", "--title", "Smol GPU"], s.e)).toBe(2);
    expect(s.err[0]).toBe(
      "tapeloop new: missing --author, --description, --top-module. Run it in a terminal to be asked, or pass them as flags. Suggested: --top-module tt_um_star_hopp3r_smol_gpu",
    );
    expect(looked).toEqual(["/work"]);
    // No username: the title alone. No title: no suggestion, and no lookup.
    const none = env({ githubUser: async () => undefined });
    await runNew(["--template", "sky", "--title", "Smol GPU"], none.e);
    expect(none.err[0]).toMatch(/Suggested: --top-module tt_um_smol_gpu$/);
    const untitled = env({
      githubUser: async () => {
        throw new Error("not asked");
      },
    });
    await runNew(["--template", "sky"], untitled.e);
    expect(untitled.err[0]).not.toContain("Suggested");
  });

  it("goes without the username when the lookup is slow", async () => {
    vi.useFakeTimers();
    try {
      const s = env({ githubUser: () => new Promise(() => {}) });
      const done = runNew(["--template", "sky", "--title", "Smol GPU"], s.e);
      await vi.advanceTimersByTimeAsync(USER_WAIT_MS + 10);
      expect(await done).toBe(2);
      expect(s.err[0]).toMatch(/Suggested: --top-module tt_um_smol_gpu$/);
    } finally {
      vi.useRealTimers();
    }
  });

  it("rejects bad options and the internal --exit-when-done", async () => {
    const s = env({ interactive: true });
    expect(await runNew(["--nope"], s.e)).toBe(2);
    expect(await runNew(["--exit-when-done"], s.e)).toBe(2);
    expect(s.launched).toEqual([]);
  });

  it("reports an invalid value from complete flags as a user error", async () => {
    const s = env();
    const code = await runNew(
      [
        join(testDir("tapeloop-new-"), "x"),
        "--template",
        "sky",
        "--title",
        "T",
        "--author",
        "A",
        "--description",
        "D",
        "--top-module",
        "adder",
        "--pins",
        "uo[0]=q",
      ],
      s.e,
    );
    expect(code).toBe(1);
    expect(s.err[0]).toMatch(/^tapeloop new: The top module name must start with "tt_um_"/);
  });

  it("creates the project without --pins, planning them later, and says so (ADR 0002, Amendments, 2026-11-27)", async () => {
    const tmp = tempDir("tapeloop-new-pins-");
    const restore = isolateGit(tmp.path);
    try {
      const template = localTemplate("sky", makeTemplateRepo("sky", tmp.path));
      const flags = (dir: string) => [
        join(tmp.path, dir),
        "--template",
        "sky",
        "--title",
        "T",
        "--author",
        "A",
        "--description",
        "D",
        "--top-module",
        "tt_um_t",
      ];
      // Even with a terminal: nothing is missing, so nothing is asked.
      const later = env({ cwd: tmp.path, templates: [template], interactive: true });
      expect(await runNew(flags("later"), later.e)).toBe(0);
      expect(later.launched).toEqual([]);
      expect(later.out).toContain(PINS_LATER_NOTE);
      const info = parseInfoYaml(readFileSync(join(tmp.path, "later", "info.yaml"), "utf8")).info;
      expect(Object.values(info?.pinout ?? {}).every((l) => l === "")).toBe(true);
      // With --pins, as before: named, and no note.
      const named = env({ cwd: tmp.path, templates: [template] });
      expect(await runNew([...flags("named"), "--pins", "uo[0]=q"], named.e)).toBe(0);
      expect(named.out).not.toContain(PINS_LATER_NOTE);
      const namedInfo = parseInfoYaml(
        readFileSync(join(tmp.path, "named", "info.yaml"), "utf8"),
      ).info;
      expect(namedInfo?.pinout["uo[0]"]).toBe("q");
    } finally {
      restore();
      tmp.cleanup();
    }
  }, 30_000);

  it("--help lists the shuttles from the cache it is given, as the TUI would (ADR 0011, Amendments, 2026-12-05)", async () => {
    const s = env({ liveSources: noPublicTileSources() });
    expect(await onDec4(() => runNew(["--help"], s.e))).toBe(0);
    const gf = s.out[0]?.split("\n").find((l) => l.trimStart().startsWith("gf ")) ?? "";
    expect(gf).toContain("ttgf26e no tiles for the public; 90 held for workshops");
    expect(gf).toContain("ttgf26d full: all 160 tiles taken");
    expect(gf).toMatch(
      /No tile is available to the public on gf180mcuD now: you need a workshop coupon\. Next: ttgf27a, expected April 2027\.$/,
    );
    expect(s.out[0]).toContain("no shuttle open on sky130A. Next: ttsky27a");
    // Without a cache, the recorded values, as before.
    const recorded = env();
    await runNew(["--help"], recorded.e);
    expect(recorded.out[0]).not.toContain("held for workshops");
  });

  it("says the shuttle's state after creating, before the next step (ADR 0011, Amendments, 2026-12-05)", async () => {
    const tmp = tempDir("tapeloop-new-note-");
    const restore = isolateGit(tmp.path);
    try {
      const template = localTemplate("sky", makeTemplateRepo("sky", tmp.path));
      const flags = (dir: string, ...more: string[]) => [
        join(tmp.path, dir),
        "--template",
        "sky",
        "--title",
        "T",
        "--author",
        "A",
        "--description",
        "D",
        "--top-module",
        "tt_um_t",
        ...more,
      ];
      const s = env({ cwd: tmp.path, templates: [template], liveSources: noPublicTileSources() });
      expect(await onDec4(() => runNew(flags("later", "--shuttle", "later"), s.e))).toBe(0);
      const at = s.out.findIndex((l) => l.startsWith("Warning: Shuttle"));
      expect(s.out[at]).toBe(
        "Warning: Shuttle ttsky26d closed on 1 December, 04:00 SGT (30 November, 20:00 UTC): a project made now cannot be submitted to it. No shuttle is open on sky130A. Next: ttsky27a, expected May 2027.",
      );
      expect(s.out[at + 1]).toMatch(/^Next: cd /);
      expect(at).toBe(s.out.length - 2);
    } finally {
      restore();
      tmp.cleanup();
    }
  }, 30_000);

  it("reports an unknown template", async () => {
    const s = env();
    const code = await runNew(
      [
        "--template",
        "nope",
        "--title",
        "T",
        "--author",
        "A",
        "--description",
        "D",
        "--top-module",
        "tt_um_t",
        "--pins",
        "uo[0]=q",
      ],
      s.e,
    );
    expect(code).toBe(2);
    expect(s.err[0]).toMatch(/Unknown template "nope"/);
  });
});
