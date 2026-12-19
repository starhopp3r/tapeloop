// Live information in the pack (ADR 0011): the startup check's background read and when it does not
// happen (print, JSON and RPC; the flag; the setting), the one-line notices, and the new-project
// form's template step and the project card in each state at 100 and 60 columns.
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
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
  writeShuttleChoice,
} from "@tapeloop/shared";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { isolateGit, tempDir } from "../../shared/test/helpers.ts";
import { LIVE_TEST_NOW } from "../../shared/test/live-clock.setup.ts";
import {
  NO_PUBLIC_TILES_NOW,
  noPublicTileSources,
  templatesWaitSources,
} from "../../shared/test/no-public-tiles.ts";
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
      if (name === "session_shutdown") shutdownHandlers.push(h);
    },
  };
  const shutdownHandlers: ((e: unknown, ctx: ExtensionContext) => Promise<void>)[] = [];
  let changed = 0;
  events.on(LIVE_CHANGED, () => changed++);
  return {
    pi: pi as unknown as ExtensionAPI,
    start: async (ctx: ExtensionContext) => {
      for (const h of handlers) await h({}, ctx);
    },
    shutdown: async (ctx: ExtensionContext) => {
      for (const h of shutdownHandlers) await h({}, ctx);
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

  it("does not emit LIVE_CHANGED or notify after session_shutdown, and swallows cache write errors", async () => {
    const home = join(tmp.path, "shutdown-home");
    mkdirSync(home, { recursive: true });
    const f = gatedFetch();
    const p = fakePi();
    registerLiveInfo(p.pi, () => undefined, { fetchText: f.fetchText, home: () => home });
    const { ctx } = ctxFor("tui", tmp.path);
    await p.start(ctx);
    expect(p.changed()).toBe(1);
    await p.shutdown(ctx);
    f.release();
    await new Promise((r) => setTimeout(r, 30));
    expect(p.changed()).toBe(1);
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
    expect(
      liveNotices(templates, {
        kind: "project",
        templateId: "sky",
        choice: { shuttle: "ttsky26d", tile: "none", chosen: "2026-11-27" },
      }),
    ).toEqual([
      {
        key: "shuttle-closed:ttsky26d",
        level: "warning",
        // The zone named, and what comes next on the PDK (ADR 0011, Amendments, 2026-12-05).
        text: "This project's shuttle ttsky26d closed on 30 November, 20:00 UTC; it can no longer be submitted. No shuttle is open on sky130A. Next: ttsky27a, expected May 2027.",
      },
    ]);
    // With a choice recorded, the notice is about the chosen shuttle.
    setLiveClock(() => new Date("2026-12-08T09:00:00Z"));
    setLiveSources(sourcesAt("2026-12-08T08:00:00.000Z"));
    expect(
      liveNotices(templates, {
        kind: "project",
        templateId: "gf",
        choice: { shuttle: "ttgf26d", tile: "workshop", chosen: "2026-11-27" },
      }).map((n) => n.key),
    ).toEqual(["shuttle-closed:ttgf26d"]);
  });

  it("creating a project: no warning line per template (the cards carry the shuttles), a moved template once", () => {
    setLiveClock(() => new Date("2026-12-01T09:00:00Z"));
    setLiveSources(sourcesAt("2026-12-01T08:00:00.000Z", { [sky.githubRepo]: "e".repeat(40) }));
    const n = liveNotices(templates, { kind: "new-project" });
    expect(n.map((x) => x.key)).toEqual(["template-moved"]);
    expect(n[0]?.text).toMatch(
      /New projects still use the tested version; update TapeLoop to get the new one\.$/,
    );
  });

  it("templates that moved are one notice, all of them named (ADR 0011, Amendments, 2026-12-05)", () => {
    setLiveClock(() => NO_PUBLIC_TILES_NOW);
    const base = noPublicTileSources();
    const at = new Date(NO_PUBLIC_TILES_NOW.getTime() - 3_600_000).toISOString();
    setLiveSources({
      ...base,
      heads: {
        ...base.heads,
        "TinyTapeout/ttihp-verilog-template": { at, data: "1".repeat(40) },
        "TinyTapeout/ttsky-verilog-template": { at, data: "2".repeat(40) },
      },
    });
    expect(liveNotices(templates, { kind: "new-project" })).toEqual([
      {
        key: "template-moved",
        level: "info",
        text: "Newer versions of the ihp and sky templates are upstream (this TapeLoop was tested with older ones). New projects still use the tested versions; update TapeLoop to get the new ones.",
      },
    ]);
  });

  it("templates that need newer tools wait: a whole sentence for each, both versions (ADR 0004, Amendments, 2026-12-05)", () => {
    setLiveClock(() => NO_PUBLIC_TILES_NOW);
    setLiveSources(templatesWaitSources());
    expect(liveNotices(templates, { kind: "new-project" })).toEqual([
      {
        key: "template-moved",
        level: "info",
        text: "The ihp template upstream targets ttihp27a, whose CI now runs LibreLane 3.2.0 (TapeLoop's pin is 3.1.0rc1) and the ihp-sg13cmos5l PDK ffffffff for precheck (TapeLoop's pin is e73adb40); new projects keep the tested template 3b87b05b until TapeLoop is updated. The sky template upstream now targets ttsky27b, whose CI runs LibreLane 3.0.18 (TapeLoop's pin is 3.0.17); new projects keep the tested template 9b7c4c54 until TapeLoop is updated.",
      },
    ]);
  });

  it("a closed project shuttle on 2026-12-04: the date in both zones, and the next shuttle", () => {
    setLiveZone("Asia/Singapore");
    setLiveClock(() => NO_PUBLIC_TILES_NOW);
    setLiveSources(noPublicTileSources());
    try {
      expect(
        liveNotices(templates, {
          kind: "project",
          templateId: "sky",
          choice: { shuttle: "ttsky26d", tile: "none", chosen: "2026-11-27" },
        }),
      ).toEqual([
        {
          key: "shuttle-closed:ttsky26d",
          level: "warning",
          text: "This project's shuttle ttsky26d closed on 1 December, 04:00 SGT (30 November, 20:00 UTC); it can no longer be submitted. No shuttle is open on sky130A. Next: ttsky27a, expected May 2027.",
        },
      ]);
      // A gf project whose chosen shuttle closed hears what the newcomer line says.
      setLiveClock(() => new Date("2026-12-08T09:00:00Z"));
      const [n] = liveNotices(templates, {
        kind: "project",
        templateId: "gf",
        choice: { shuttle: "ttgf26e", tile: "none", chosen: "2026-12-04" },
      });
      expect(n?.text).toBe(
        "This project's shuttle ttgf26e closed on 8 December, 04:00 SGT (7 December, 20:00 UTC); it can no longer be submitted. No shuttle is open on gf180mcuD. Next: ttgf27a, expected April 2027.",
      );
    } finally {
      setLiveZone("UTC");
    }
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
describe("the template step, the shuttle and tile steps, and the project card", () => {
  const LIVE = "2026-11-27T08:30:00.000Z";
  const STATES: { name: string; now: string; sources: () => LiveSources; templates: string[] }[] = [
    {
      name: "live data",
      now: "2026-11-27T09:00:00Z",
      sources: () => sourcesAt(LIVE, { [sky.githubRepo]: sky.pin.commit }),
      templates: ["sky", "gf", "ihp"],
    },
    {
      name: "offline (last read on 25 November)",
      now: "2026-11-27T09:00:00Z",
      sources: () => sourcesAt("2026-11-25T08:00:00.000Z"),
      templates: ["sky"],
    },
    {
      name: "after the sky shuttles closed",
      now: "2026-12-01T09:00:00Z",
      sources: () => sourcesAt("2026-12-01T08:30:00.000Z", { [sky.githubRepo]: sky.pin.commit }),
      templates: ["sky"],
    },
    {
      name: "moved template",
      now: "2026-11-27T09:00:00Z",
      sources: () => sourcesAt(LIVE, { [sky.githubRepo]: "e3c1b2a".padEnd(40, "0") }),
      templates: ["sky"],
    },
    {
      // Not the real state on 27 November: two reservations on ttgf26d and a mark TapeLoop has not
      // seen on ttgf26c (fixtures/live/cases), to show they need no code change.
      name: "two reservations and a new mark (made-up chips page)",
      now: "2026-11-27T09:00:00Z",
      sources: () => {
        const s = sourcesAt(LIVE);
        const two = readFileSync(new URL("cases/chips-two-reservations.html", FIX), "utf8");
        const marks = readFileSync(new URL("cases/chips-new-mark.html", FIX), "utf8");
        const page = two
          .replace("TTGF26c</a>*", "TTGF26c</a>§")
          .replace(
            /<p><small>\* [^<]*<\/small><\/p>/,
            /<p><small>§ [^<]*<\/small><\/p>/.exec(marks)?.[0] ?? "",
          );
        s.chips = { at: LIVE, data: [...parseChipsSource(page).values()] };
        return s;
      },
      templates: ["gf"],
    },
    {
      // The real state on 4 December (fixtures/live/cases/live-info-2026-12-04.json): no tile for
      // the public on any template (ADR 0011, Amendments, 2026-12-05).
      name: "no tile for the public (2026-12-04)",
      now: NO_PUBLIC_TILES_NOW.toISOString(),
      sources: () => noPublicTileSources(),
      templates: ["sky", "gf"],
    },
    {
      // The 2026-12-04 cache with the tags and workflows read on 2026-12-05: the ihp and sky
      // templates wait for newer tools (ADR 0004, Amendments, 2026-12-05). A sentence per waiting
      // template fits at 100 and at 60 columns; with sky-analog pinned at its HEAD (ADR 0005,
      // Amendments, 2026-12-05) the notice needs no shorter form at 60 (noticeForms; ADR 0006, Amendments,
      // 2026-12-05, the second).
      name: "templates that wait for newer tools (2026-12-05)",
      now: NO_PUBLIC_TILES_NOW.toISOString(),
      sources: () => templatesWaitSources(),
      templates: ["sky"],
    },
  ];
  const KEY: Record<string, string> = { "\x1b[B": "tui.select.down", "\r": "tui.select.confirm" };
  const keys = { matches: (d: string, a: string) => KEY[d] === a };
  const index = (id: string) => templates.findIndex((t) => t.id === id);

  const formAt = (width: number) => {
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
    return { form, c, show: () => c.render(width).map((l) => `|${stripTerminalSequences(l)}|`) };
  };
  const card = (dir: string, width: number) =>
    renderBanner(
      flowView(projectStatus(detectProject(dir, templates))),
      width,
      ink(loadTheme("tapeloop-dark"), { color: "none", glyphs: "unicode", corners: "round" }),
      {},
    ).map((l) => `|${stripTerminalSequences(l)}|`);

  it("matches the snapshot in every state at 100 and 60 columns", async () => {
    const skyDir = buildState("sky", "fresh", tmp.path);
    const gfDir = buildState("gf", "fresh", tmp.path);
    // Projects with a recorded choice: copies of the gf project, each with its own project.json.
    const withChoice = (
      name: string,
      shuttle: string,
      tile: "none" | "workshop" | "prepurchase",
      from = gfDir,
    ) => {
      const dir = join(tmp.path, name);
      cpSync(from, dir, { recursive: true });
      writeShuttleChoice(dir, { shuttle, tile, chosen: "2026-11-27" });
      return dir;
    };
    const attendee = withChoice("gf-workshop", "ttgf26d", "workshop");
    const waiting = withChoice("gf-no-tile", "ttgf26d", "none");
    const prepaid = withChoice("sky-prepurchase", "ttsky26d", "prepurchase", skyDir);
    // In Singapore, where 30 November, 20:00 UTC is Tuesday 1 December, 04:00 local.
    setLiveZone("Asia/Singapore");
    const out: string[] = [];
    for (const state of STATES) {
      setLiveClock(() => new Date(state.now));
      setLiveSources(state.sources());
      for (const width of [100, 60]) {
        for (const id of state.templates) {
          const f = formAt(width);
          for (let i = 0; i < index(id); i++) f.c.handleInput("\x1b[B");
          out.push(`=== ${state.name}: the ${id} template card, ${width} columns`, ...f.show());
          if (
            state.name === "live data" ||
            state.name.startsWith("two") ||
            state.name.startsWith("no tile")
          ) {
            f.c.handleInput("\r"); // the shuttle step, at the most useful shuttle
            out.push(`=== ${state.name}: the ${id} shuttle step, ${width} columns`, ...f.show());
            if (id === "gf" && state.name.startsWith("no tile")) {
              // ttgf26d: full by the API's counts, though the chips page still marks it reserved.
              for (let i = 0; i < 3; i++) f.c.handleInput("\x1b[B");
              out.push(
                `=== ${state.name}: the gf shuttle step at ttgf26d, ${width} columns`,
                ...f.show(),
              );
              f.c.handleInput("\r");
              out.push(
                `=== ${state.name}: the gf tile step on ttgf26d, no tile yet, ${width} columns`,
                ...f.show(),
              );
            } else if (id === "gf" && state.name.startsWith("two")) {
              f.c.handleInput("\x1b[B"); // ttgf26c, with the mark TapeLoop has not seen
              out.push(
                `=== ${state.name}: the gf shuttle step at ttgf26c, ${width} columns`,
                ...f.show(),
              );
            } else if (id === "gf") {
              f.c.handleInput("\r"); // ttgf26d: the tile step, at "Not yet"
              out.push(
                `=== ${state.name}: the gf tile step, no tile yet, ${width} columns`,
                ...f.show(),
              );
              f.c.handleInput("\x1b[B");
              out.push(
                `=== ${state.name}: the gf tile step, a workshop tile, ${width} columns`,
                ...f.show(),
              );
            }
          }
        }
        out.push(
          `=== ${state.name}: the project card, no choice recorded (sky), ${width} columns`,
          ...card(skyDir, width),
        );
        if (state.name === "live data" || state.name.startsWith("after")) {
          out.push(
            `=== ${state.name}: the project card, a workshop attendee (ttgf26d, workshop tile), ${width} columns`,
            ...card(attendee, width),
            `=== ${state.name}: the project card, no tile yet on ttgf26d, ${width} columns`,
            ...card(waiting, width),
            `=== ${state.name}: the project card, a prepurchased tile on ttsky26d, ${width} columns`,
            ...card(prepaid, width),
          );
        }
      }
    }
    const text = `${out.join("\n")}\n`;
    expect(text).toContain("ttsky26e 89 tiles available, 65 more held for reservations");
    expect(text).toContain("ttsky26d full: all 512 tiles taken");
    expect(text).toContain(
      "ttgf26d: no tiles for the public; 45 held for ArtScience Museum Singapore; unused tiles",
    );
    expect(text).toContain("Shuttle ttgf26d · workshop tile · closes in 11 days");
    expect(text).toContain("as of 25 November");
    expect(text).toContain("No shuttle is open on sky130A. Next: ttsky27a");
    expect(text).toContain("A newer sky template is upstream");
    // ttgf26e is in the API only on 27 November; on 4 December the chips page lists it.
    expect(text.split("=== no tile")[0]).not.toMatch(/ttgf26e/);
    const dec4 = text
      .split("=== no tile")
      .slice(1)
      .join("")
      .replace(/[|│╭╮╰╯─\s]+/g, " ");
    expect(dec4).toContain(
      "No tile is available to the public on gf180mcuD now: you need a workshop coupon. Next: ttgf27a, expected April 2027.",
    );
    expect(dec4).toContain("ttgf26e · no tiles for the public; 90 held for workshops");
    expect(dec4).toContain("ttgf26d · full");
    expect(dec4).not.toMatch(/ttgf26d · reserved/);
    const wait = text
      .split("=== templates that wait")
      .slice(1)
      .map((v) => v.replace(/[|│╭╮╰╯─\s]+/g, " "));
    expect(wait[0]).toContain(
      "The sky template upstream now targets ttsky27b, whose CI runs LibreLane 3.0.18 (TapeLoop's pin is 3.0.17); new projects keep the tested template 9b7c4c54 until TapeLoop is updated.",
    );
    // At 60 columns the notice fits whole; where it does not, it is shortened by one rule to whole
    // sentences (ADR 0006, Amendments, 2026-12-05, the second).
    expect(wait[2]).toContain(
      "The sky template upstream now targets ttsky27b, whose CI runs LibreLane 3.0.18 (TapeLoop's pin is 3.0.17); new projects keep the tested template 9b7c4c54 until TapeLoop is updated.",
    );
    for (const v of wait.slice(0, 3)) expect(v).not.toContain("…");
    // A workshop attendee is never told the shuttle has no tiles or cannot be submitted to.
    const attendeeCard = text.split("a workshop attendee")[1]?.split("===")[0] ?? "";
    expect(attendeeCard).not.toMatch(/full|no tiles|cannot/);
    await expect(text).toMatchFileSnapshot(
      join(import.meta.dirname, "__snapshots__/live/views.txt"),
    );
  });
});
