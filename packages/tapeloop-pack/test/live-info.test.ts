// Live information in the pack (ADR 0011): the startup check's background read and when it does not
// happen (print, JSON and RPC; the flag; the setting), the one-line notices, and the new-project
// form's template step and the project card in each state at 100 and 60 columns.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  createEventBus,
  type ExtensionAPI,
  type ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { stripTerminalSequences } from "@earendil-works/pi-tui";
import {
  detectProject,
  emptySources,
  type LiveFetch,
  type LiveSources,
  liveInfo,
  liveSources,
  loadTemplates,
  ProjectForm,
  parseChipsSource,
  parseNewArgs,
  parseShuttleApi,
  projectStatus,
  refsUrl,
  SHUTTLE_API_URL,
  setLiveClock,
  setLiveSources,
  setLiveZone,
} from "@tapeloop/shared";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { isolateGit, tempDir } from "../../shared/test/helpers.ts";
import { LIVE_TEST_NOW } from "../../shared/test/live-clock.setup.ts";
import {
  LIVE_CHANGED,
  liveNotices,
  NoticeBoard,
  registerLiveInfo,
  runningPackage,
  STARTUP_CHECKS_FLAG,
  startupChecksSetting,
} from "../extensions/core/live-info.ts";
import { renderBanner } from "../extensions/ui/banner.ts";
import { ROUND } from "../extensions/ui/box.ts";
import { flowView } from "../extensions/ui/flow.ts";
import { ink } from "../extensions/ui/ink.ts";
import { projectFormComponent } from "../extensions/ui/project-form.ts";
import { loadTheme } from "../extensions/ui/themes.ts";
import { buildState } from "./ui-states.ts";

const FIX = new URL("../../shared/test/fixtures/live/", import.meta.url);
const API = readFileSync(new URL("submission-stats.json", FIX), "utf8");
const CHIPS = readFileSync(new URL("chips.html", FIX), "utf8");
const templates = loadTemplates();
const sky = templates.find((t) => t.id === "sky") as (typeof templates)[number];

const tmp = tempDir("tapeloop-live-info-");
let restoreGit: () => void;
beforeAll(() => {
  restoreGit = isolateGit(tmp.path);
});
afterAll(() => {
  restoreGit();
  tmp.cleanup();
});
afterEach(() => {
  setLiveSources(emptySources());
  setLiveClock(() => LIVE_TEST_NOW);
  setLiveZone("UTC");
});

const sourcesAt = (at: string, heads: Record<string, string> = {}): LiveSources => ({
  shuttles: { at, data: [...parseShuttleApi(API).values()] },
  chips: { at, data: [...parseChipsSource(CHIPS).values()] },
  heads: Object.fromEntries(Object.entries(heads).map(([r, d]) => [r, { at, data: d }])),
  npm: {},
});

function fakePi(flags: Record<string, unknown> = {}) {
  const events = createEventBus();
  const handlers: ((e: unknown, ctx: ExtensionContext) => Promise<void>)[] = [];
  const pi = {
    events,
    registerFlag: () => {},
    getFlag: (name: string) => flags[name],
    on: (name: string, h: (e: unknown, ctx: ExtensionContext) => Promise<void>) => {
      if (name === "session_start") handlers.push(h);
    },
  };
  let changed = 0;
  events.on(LIVE_CHANGED, () => changed++);
  return {
    pi: pi as unknown as ExtensionAPI,
    start: async (ctx: ExtensionContext) => {
      for (const h of handlers) await h({}, ctx);
    },
    changed: () => changed,
  };
}

function ctxFor(mode: "tui" | "rpc" | "print", cwd: string) {
  const notes: string[] = [];
  const ctx = {
    mode,
    hasUI: mode !== "print",
    cwd,
    ui: { notify: (m: string) => notes.push(m) },
  } as unknown as ExtensionContext;
  return { ctx, notes };
}

/** A fetch that answers from the recorded sources, only when the test lets it. */
function gatedFetch() {
  const calls: string[] = [];
  let release!: () => void;
  const gate = new Promise<void>((r) => {
    release = r;
  });
  const fetchText: LiveFetch = async (url) => {
    calls.push(url);
    await gate;
    if (url === SHUTTLE_API_URL) return API;
    if (url === "https://tinytapeout.com/chips/") return CHIPS;
    const t = templates.find((x) => refsUrl(x.githubRepo) === url);
    if (t) return `001e# service=git-upload-pack\n0000015a${t.pin.commit} HEAD\0caps\n0000`;
    throw new TypeError(`offline: ${url}`);
  };
  return { fetchText, calls, release };
}

describe("the startup check", () => {
  it("in the TUI: shows the cache at once, reads upstream in the background, then updates", async () => {
    const home = join(tmp.path, "tui-home");
    mkdirSync(home, { recursive: true });
    const f = gatedFetch();
    const p = fakePi();
    registerLiveInfo(p.pi, () => undefined, { fetchText: f.fetchText, home: () => home });
    const { ctx } = ctxFor("tui", tmp.path);
    // session_start returns while every request is still waiting: startup is never delayed.
    await p.start(ctx);
    expect(p.changed()).toBe(1);
    expect(f.calls.length).toBeGreaterThan(0);
    expect(liveInfo(templates).templates.sky?.shuttle.source).toBe("recorded");
    f.release();
    await expect.poll(() => p.changed()).toBe(2);
    expect(liveInfo(templates).templates.sky?.shuttle).toMatchObject({
      source: "live",
      fresh: true,
    });
    // The answers are cached for the next start.
    const cache = JSON.parse(readFileSync(join(home, "live-info.json"), "utf8"));
    expect(cache.shuttles.data.length).toBeGreaterThan(10);
  });

  it("print, JSON and RPC read nothing upstream; they show the cached values", async () => {
    for (const mode of ["print", "rpc"] as const) {
      const home = join(tmp.path, `${mode}-home`);
      mkdirSync(home, { recursive: true });
      writeFileSync(
        join(home, "live-info.json"),
        JSON.stringify({ version: 1, ...sourcesAt("2026-11-25T08:00:00.000Z") }),
      );
      const f = gatedFetch();
      const p = fakePi();
      registerLiveInfo(p.pi, () => undefined, { fetchText: f.fetchText, home: () => home });
      await p.start(ctxFor(mode, tmp.path).ctx);
      expect(f.calls).toEqual([]);
      expect(liveSources().shuttles?.at).toBe("2026-11-25T08:00:00.000Z");
    }
  });

  it('is off with --no-startup-checks or "startupChecks": false', async () => {
    const f = gatedFetch();
    const p = fakePi({ [STARTUP_CHECKS_FLAG]: true });
    registerLiveInfo(p.pi, () => undefined, {
      fetchText: f.fetchText,
      home: () => join(tmp.path, "flag-home"),
    });
    await p.start(ctxFor("tui", tmp.path).ctx);
    expect(f.calls).toEqual([]);

    const home = join(tmp.path, "setting-home");
    mkdirSync(home, { recursive: true });
    writeFileSync(join(home, "tapeloop.json"), '{ "startupChecks": false }');
    expect(startupChecksSetting(join(home, "tapeloop.json"))).toBe(false);
    expect(startupChecksSetting(join(home, "missing.json"))).toBe(true);
    const g = gatedFetch();
    const q = fakePi();
    registerLiveInfo(q.pi, () => undefined, { fetchText: g.fetchText, home: () => home });
    await q.start(ctxFor("tui", tmp.path).ctx);
    expect(g.calls).toEqual([]);
  });

  it("knows the running TapeLoop from the launcher's marker", () => {
    expect(runningPackage({ TAPELOOP_PACKAGE: "tapeloop@0.1.0" })).toEqual({
      name: "tapeloop",
      version: "0.1.0",
    });
    expect(runningPackage({ TAPELOOP_PACKAGE: "tapeloop@latest" })).toBeUndefined();
    expect(runningPackage({})).toBeUndefined();
  });
});

describe("the notices", () => {
  it("a closed shuttle in a project, with a newer one in the series", () => {
    setLiveClock(() => new Date("2026-12-01T09:00:00Z"));
    setLiveSources(sourcesAt("2026-12-01T08:00:00.000Z"));
    expect(liveNotices(templates, { kind: "project", templateId: "sky" })).toEqual([
      {
        key: "shuttle-closed:ttsky26d",
        level: "warning",
        text: "This project's shuttle ttsky26d closed on 30 November; it can no longer be submitted.",
      },
    ]);
  });

  it("creating a project: a closed shuttle and a moved template, before anything is chosen", () => {
    setLiveClock(() => new Date("2026-12-01T09:00:00Z"));
    setLiveSources(sourcesAt("2026-12-01T08:00:00.000Z", { [sky.githubRepo]: "e".repeat(40) }));
    const n = liveNotices(templates, { kind: "new-project" });
    expect(n.map((x) => x.key)).toEqual([
      "closed-at-creation:sky",
      "template-moved:sky",
      "closed-at-creation:sky-analog",
      // ttgf26c is open until 7 December but has no tiles left: warned as a closed one is.
      "full-at-creation:gf",
    ]);
    expect(n[3]?.text).toBe(
      "The gf template targets ttgf26c, which is full (closes 7 December): no tiles are left for a new project on it.",
    );
    expect(n[0]?.text).toBe(
      "The sky template targets ttsky26d, which closed on 30 November: a project made from it now cannot be submitted to that shuttle.",
    );
    expect(n[1]?.text).toMatch(
      /New projects still use the tested version; update TapeLoop to get the new one\.$/,
    );
  });

  it("a newer TapeLoop, with the command to update; each notice once per session", () => {
    setLiveSources(
      {
        ...emptySources(),
        npm: {
          tapeloop: {
            at: LIVE_TEST_NOW.toISOString(),
            data: { published: true, latest: "0.2.0", versions: ["0.1.0", "0.2.0"] },
          },
        },
      },
      { name: "tapeloop", version: "0.1.0" },
    );
    const n = liveNotices(templates, { kind: "start" });
    expect(n).toEqual([
      {
        key: "tapeloop-newer",
        level: "info",
        text: "TapeLoop 0.2.0 is available (this is 0.1.0). Update with: npm install -g tapeloop@latest",
      },
    ]);
    const board = new NoticeBoard();
    const { ctx, notes } = ctxFor("tui", tmp.path);
    board.show(ctx, n);
    board.show(ctx, n);
    expect(notes).toHaveLength(1);
    const print = ctxFor("print", tmp.path);
    new NoticeBoard().show(print.ctx, n);
    expect(print.notes).toEqual([]);
  });
});

/** The views in each state, written to one file to read (and to show the owner). */
describe("the template step and the project card", () => {
  const STATES: { name: string; now: string; sources: () => LiveSources }[] = [
    {
      name: "live data",
      now: "2026-11-27T09:00:00Z",
      sources: () => sourcesAt("2026-11-27T08:30:00.000Z", { [sky.githubRepo]: sky.pin.commit }),
    },
    {
      name: "offline (last read on 25 November)",
      now: "2026-11-27T09:00:00Z",
      sources: () => sourcesAt("2026-11-25T08:00:00.000Z"),
    },
    {
      name: "closed shuttle",
      now: "2026-12-01T09:00:00Z",
      sources: () => sourcesAt("2026-12-01T08:30:00.000Z", { [sky.githubRepo]: sky.pin.commit }),
    },
    {
      name: "moved template",
      now: "2026-11-27T09:00:00Z",
      sources: () =>
        sourcesAt("2026-11-27T08:30:00.000Z", { [sky.githubRepo]: "e3c1b2a".padEnd(40, "0") }),
    },
    {
      // Not the real state on 27 November (ttsky26d was full): ttsky26d with 112 tiles left, to
      // show an open shuttle's closing time, local first with UTC beside it.
      name: "open with tiles (ttsky26d given 112 tiles)",
      now: "2026-11-27T09:00:00Z",
      sources: () => {
        const s = sourcesAt("2026-11-27T08:30:00.000Z", { [sky.githubRepo]: sky.pin.commit });
        for (const x of s.shuttles?.data ?? []) if (x.id === "ttsky26d") x.tilesLeft = 112;
        return s;
      },
    },
  ];
  const KEY: Record<string, string> = { "\x1b[B": "tui.select.down" };
  const keys = { matches: (d: string, a: string) => KEY[d] === a };

  it("matches the snapshot in every state at 100 and 60 columns", async () => {
    const dir = buildState("sky", "fresh", tmp.path);
    // In Singapore, where 30 November, 20:00 UTC is Tuesday 1 December, 04:00 local.
    setLiveZone("Asia/Singapore");
    const out: string[] = [];
    for (const state of STATES) {
      setLiveClock(() => new Date(state.now));
      setLiveSources(state.sources());
      for (const width of [100, 60]) {
        const form = new ProjectForm(templates, parseNewArgs([]).args, {
          cwd: tmp.path,
          home: tmp.path,
        });
        const c = projectFormComponent(
          form,
          loadTheme("tapeloop-dark"),
          keys,
          () => {},
          () => {},
          {
            rows: () => 40,
            caps: { color: "truecolor", glyphs: "unicode" },
            frame: ROUND,
          },
        );
        c.handleInput("\x1b[B"); // the sky template
        const banner = renderBanner(
          flowView(projectStatus(detectProject(dir, templates))),
          width,
          ink(loadTheme("tapeloop-dark"), { color: "none", glyphs: "unicode", corners: "round" }),
          {},
        );
        out.push(
          `=== ${state.name}: the template step, ${width} columns`,
          ...c.render(width).map((l) => `|${stripTerminalSequences(l)}|`),
          `=== ${state.name}: the project card, ${width} columns`,
          ...banner.map((l) => `|${stripTerminalSequences(l)}|`),
        );
      }
    }
    const text = `${out.join("\n")}\n`;
    expect(text).toContain(
      "Shuttle ttsky26d is full (closes 1 December): no tiles are left for a new",
    );
    expect(text).toContain(
      "Also open on sky130A: ttsky26e, 89 tiles left, closes in 4 days, Tuesday 1",
    );
    expect(text).toContain("as of 25 November");
    expect(text).toContain(
      "Shuttle closed on 1 December: a project made now cannot be submitted to it",
    );
    expect(text).toContain("A newer sky template is upstream");
    await expect(text).toMatchFileSnapshot(
      join(import.meta.dirname, "__snapshots__/live/views.txt"),
    );
  });
});
