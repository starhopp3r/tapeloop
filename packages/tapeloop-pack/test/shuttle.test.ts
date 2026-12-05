// /shuttle, tt_shuttle_choice and the shuttle's place in creation, the prompt and sub-agents (ADR
// 0011 and ADR 0002, Amendments, 2026-11-27): an existing project sets its shuttle and tile later;
// a user with a tile is never warned about tiles left; print and JSON /new-project say only what a
// person without a tile needs; the panel at 100 and 60 columns.
import { cpSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  createEventBus,
  type ExtensionAPI,
  type ExtensionCommandContext,
  type ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { stripTerminalSequences } from "@earendil-works/pi-tui";
import {
  creationShuttleNote,
  detectProject,
  emptySources,
  type LiveSources,
  loadTemplates,
  parseChipsSource,
  parseShuttleApi,
  projectStatus,
  setLiveClock,
  setLiveSources,
  setLiveZone,
  shuttleHelp,
} from "@tapeloop/shared";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { isolateGit, tempDir } from "../../shared/test/helpers.ts";
import { LIVE_TEST_NOW } from "../../shared/test/live-clock.setup.ts";
import { PROJECT_CHANGED, projectModel } from "../extensions/core/project.ts";
import { currentWords, recordChoice, registerShuttle } from "../extensions/core/shuttle.ts";
import { subagentBlockedTool } from "../extensions/guard/index.ts";
import { projectPrompt } from "../extensions/guard/prompt.ts";
import { flowView } from "../extensions/ui/flow.ts";
import { ink } from "../extensions/ui/ink.ts";
import {
  type ShuttlePanelInput,
  shuttlePanel,
  shuttlePanelInput,
  startState,
} from "../extensions/ui/shuttle-panel.ts";
import { loadTheme } from "../extensions/ui/themes.ts";
import { buildState } from "./ui-states.ts";

const FIX = new URL("../../shared/test/fixtures/live/", import.meta.url);
const API = readFileSync(new URL("submission-stats.json", FIX), "utf8");
const CHIPS = readFileSync(new URL("chips.html", FIX), "utf8");
const templates = loadTemplates();
const gf = templates.find((t) => t.id === "gf") as (typeof templates)[number];
const sky = templates.find((t) => t.id === "sky") as (typeof templates)[number];
const AT = "2026-11-27T08:30:00.000Z";
const sources = (at = AT): LiveSources => ({
  shuttles: { at, data: [...parseShuttleApi(API).values()] },
  chips: { at, data: [...parseChipsSource(CHIPS).values()] },
  heads: {},
  npm: {},
});

const tmp = tempDir("tapeloop-shuttle-");
let restoreGit: () => void;
let gfDir: string;
let skyDir: string;
let n = 0;
/** A fresh copy of the gf (or sky) project, so each test starts with nothing recorded. */
const fresh = (from = () => gfDir) => {
  const dir = join(tmp.path, `copy-${n++}`);
  cpSync(from(), dir, { recursive: true });
  return dir;
};
beforeAll(() => {
  restoreGit = isolateGit(tmp.path);
  gfDir = buildState("gf", "fresh", tmp.path);
  skyDir = buildState("sky", "fresh", tmp.path);
});
afterAll(() => {
  restoreGit();
  tmp.cleanup();
});
beforeEach(() => setLiveSources(sources()));
afterEach(() => {
  setLiveSources(emptySources());
  setLiveClock(() => LIVE_TEST_NOW);
  setLiveZone("UTC");
});

const choiceOf = (dir: string) =>
  JSON.parse(readFileSync(join(dir, ".tapeloop", "project.json"), "utf8")).shuttleChoice;

describe("recording the choice in an existing project", () => {
  it("writes project.json, says what it recorded, and announces the project's status", () => {
    const events = createEventBus();
    const seen: unknown[] = [];
    events.on(PROJECT_CHANGED, (e) => seen.push(e));
    const model = projectModel(events);
    const dir = fresh();
    const r = recordChoice(model, events, dir, "ttgf26d", "workshop");
    expect(r).toEqual({
      ok: true,
      message:
        "Recorded in .tapeloop/project.json: ttgf26d, workshop tile. Shuttle ttgf26d · workshop tile · closes in 10 days, Monday 7 December, 20:00 UTC. Commit project.json with the project; no template file changed.",
    });
    expect(choiceOf(dir)).toEqual({ shuttle: "ttgf26d", tile: "workshop", chosen: "2026-11-27" });
    expect(seen).toHaveLength(1);
    // The template's workflows are untouched: still the template's own shuttle.
    expect(readFileSync(join(dir, ".github", "workflows", "gds.yaml"), "utf8")).toContain(
      "tt-gds-action@ttgf26c",
    );
  });

  it("refuses a shuttle the chips page does not show as open, and a project TapeLoop does not know", () => {
    const model = projectModel(createEventBus());
    const dir = fresh();
    const r = recordChoice(model, createEventBus(), dir, "ttgf26e", "none");
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(
      /ttgf26e is not shown as open on tinytapeout.com\/chips for gf180mcuD/,
    );
    expect(choiceOf(dir)).toBeUndefined();
    const outside = recordChoice(model, createEventBus(), tmp.path, "later", "none");
    expect(outside.message).toMatch(/needs a project TapeLoop created or set up/);
  });

  it("without arguments outside the TUI, says what is recorded and the choices", () => {
    const model = projectModel(createEventBus());
    const text = currentWords(model.status(fresh()));
    expect(text).toBe(
      [
        "Nothing recorded: TapeLoop uses the template's shuttle, ttgf26c.",
        "Shuttle ttgf26c is full: all 160 tiles taken (closes 7 December, 20:00 UTC).",
        "No tile is available to the public on gf180mcuD now: only tiles held for ArtScience Museum Singapore are left; unused tiles are released Saturday 5 December, 20:00 UTC. Next: ttgf27a, expected April 2027.",
        "Choices: ttgf26d · no tiles for the public; 45 held for ArtScience Museum Singapore; ttgf26c · full; Decide later.",
        "Usage: /shuttle [<shuttle id>|later] [none|workshop|prepurchase]. Without arguments in the TUI, choose in a panel.",
      ].join("\n"),
    );
  });
});

describe("/shuttle and tt_shuttle_choice", () => {
  function fakePi() {
    const events = createEventBus();
    const commands = new Map<
      string,
      { handler: (a: string, c: ExtensionCommandContext) => Promise<void> }
    >();
    const tools = new Map<
      string,
      { execute: (...a: unknown[]) => Promise<{ content: { text: string }[]; isError?: boolean }> }
    >();
    const pi = {
      events,
      registerCommand: (name: string, c: never) => commands.set(name, c),
      registerTool: (t: { name: string }) => tools.set(t.name, t as never),
    };
    return { pi: pi as unknown as ExtensionAPI, commands, tools, events };
  }

  it("/shuttle <id> <tile> records it in RPC; the tool records what the user said", async () => {
    const f = fakePi();
    registerShuttle(f.pi, projectModel(f.events));
    const dir = fresh();
    const notes: string[] = [];
    const ctx = {
      mode: "rpc",
      hasUI: true,
      cwd: dir,
      ui: { notify: (m: string) => notes.push(m) },
    };
    await f.commands.get("shuttle")?.handler("later prepurchase", ctx as never);
    expect(notes[0]).toMatch(
      /^Recorded in .tapeloop\/project.json: decide later, prepurchased tile\./,
    );
    expect(choiceOf(dir)).toMatchObject({ shuttle: "later", tile: "prepurchase" });
    const r = await f.tools
      .get("tt_shuttle_choice")
      ?.execute("1", { shuttle: "ttgf26d", tile: "none" }, undefined, undefined, {
        cwd: dir,
      } as ExtensionContext);
    expect(r?.content[0]?.text).toMatch(
      /^Recorded in .tapeloop\/project.json: ttgf26d, no tile yet\./,
    );
    expect(choiceOf(dir)).toMatchObject({ shuttle: "ttgf26d", tile: "none" });
  });

  it("is a tool sub-agents never run", () => {
    expect(subagentBlockedTool("tt_shuttle_choice")).toBe(true);
  });
});

describe("the panel", () => {
  const input = (): ShuttlePanelInput => ({ template: gf, info: shuttleHelp(gf, "shuttle") });
  const k = () =>
    ink(loadTheme("tapeloop-dark"), { color: "truecolor", glyphs: "unicode", corners: "round" });

  it("asks the shuttle, then the tile, and saves; i opens the information view; esc closes", () => {
    const i = input();
    const s = startState(i);
    expect(shuttlePanelInput(i, s, "\r", 30)).toEqual({ kind: "none" });
    expect(s).toMatchObject({ step: "tile", shuttle: "ttgf26d", choice: 0 });
    shuttlePanelInput(i, s, "\x1b[B", 30);
    expect(shuttlePanelInput(i, s, "\r", 30)).toEqual({
      kind: "save",
      choice: { shuttle: "ttgf26d", tile: "workshop" },
    });
    shuttlePanelInput(i, s, "i", 30);
    expect(s.info).toEqual({ scroll: 0 });
    shuttlePanelInput(i, s, "\x1b", 30);
    expect(s.info).toBeUndefined();
    expect(shuttlePanelInput(i, s, "\x1b", 30)).toEqual({ kind: "close" });
  });

  it("matches the snapshot at 100 and 60 columns, in Singapore", async () => {
    setLiveZone("Asia/Singapore");
    const out: string[] = [];
    for (const width of [100, 60]) {
      const i = input();
      const s = startState(i);
      const show = (title: string) =>
        out.push(
          `=== ${title}, ${width} columns`,
          ...shuttlePanel(i, s, width, 30, k()).map((l) => `|${stripTerminalSequences(l)}|`),
        );
      show("/shuttle: the shuttle step");
      shuttlePanelInput(i, s, "\r", 30);
      show("/shuttle: the tile step, not yet");
      shuttlePanelInput(i, s, "\x1b[B", 30);
      show("/shuttle: the tile step, a workshop tile");
      shuttlePanelInput(i, s, "i", 30);
      show("/shuttle: the information view");
      for (let n = 0; n < 80; n++) shuttlePanelInput(i, s, "\x1b[B", 30);
      show("/shuttle: the information view, scrolled to its end");
    }
    const text = `${out.join("\n")}\n`;
    expect(text).toContain("What Tiny Tapeout does not say");
    expect(text).toContain("At a workshop, ask your workshop assistant.");
    expect(text).toContain("app.tinytapeout.com/redeem");
    expect(text).toContain("app.tinytapeout.com/prepurchase");
    await expect(text).toMatchFileSnapshot(
      join(import.meta.dirname, "__snapshots__/live/shuttle-panel.txt"),
    );
  });
});

describe("print and JSON /new-project: what a person without a tile needs, nothing else", () => {
  it("says a full shuttle as a warning and a reserved one calmly, and nothing with a tile", () => {
    expect(creationShuttleNote(sky, {})).toEqual({
      level: "warning",
      text: "Shuttle ttsky26d is full (all 512 tiles taken); a project without a tile on it cannot be added. If you hold one (a prepurchase or a workshop coupon), record it with /shuttle. Open on sky130A with tiles for the public: ttsky26e (89 tiles available, 65 more held for reservations).",
    });
    expect(creationShuttleNote(gf, { shuttle: "ttgf26d" })).toEqual({
      level: "info",
      text: "Shuttle ttgf26d has no tiles for the public; 45 are held for ArtScience Museum Singapore; unused tiles are released Saturday 5 December, 20:00 UTC. No tile is available to the public on gf180mcuD now: only tiles held for ArtScience Museum Singapore are left. Next: ttgf27a, expected April 2027.",
    });
    expect(creationShuttleNote(gf, { shuttle: "ttgf26d", tile: "workshop" })).toBeUndefined();
    expect(creationShuttleNote(sky, { shuttle: "ttsky26d", tile: "prepurchase" })).toBeUndefined();
    // Closed is said whoever holds what.
    setLiveClock(() => new Date("2026-12-01T09:00:00Z"));
    setLiveSources(sources("2026-12-01T08:30:00.000Z"));
    expect(creationShuttleNote(sky, { shuttle: "later", tile: "workshop" })?.text).toBe(
      "Shuttle ttsky26d closed on 30 November, 20:00 UTC: a project made now cannot be submitted to it. No shuttle is open on sky130A. Next: ttsky27a, expected May 2027.",
    );
  });
});

describe("the per-turn prompt and readiness use the chosen shuttle and the tile", () => {
  it("gives the model the choice and the tile as facts, and readiness says nothing about tiles left", () => {
    const events = createEventBus();
    const dir = fresh();
    recordChoice(projectModel(events), events, dir, "ttgf26d", "workshop");
    const status = projectStatus(detectProject(dir, templates));
    const view = flowView(status);
    expect(view.shuttle?.line).toBe(
      "Shuttle ttgf26d · workshop tile · closes in 10 days, Monday 7 December, 20:00 UTC",
    );
    expect(view.shuttle?.tone).toBe("dim");
    const prompt = projectPrompt(view, [], []);
    expect(prompt).toContain(
      "Shuttle: the user's chosen shuttle (chosen 2026-11-27); the user says they hold a workshop tile, so no-tiles warnings do not apply to them; ttgf26d open, reserved: no tiles for the public now;",
    );
    expect(prompt).toContain('reserved_for (data) "ArtScience Museum Singapore"');
    expect(status.readiness?.shuttle).toMatchObject({
      id: "ttgf26d",
      open: true,
      chosen: true,
      tile: "workshop tile",
    });
    expect(status.readiness?.shuttle?.note).toBeUndefined();
  });

  it("an existing project with no choice behaves as before: the template's own shuttle", () => {
    const status = projectStatus(
      detectProject(
        fresh(() => skyDir),
        templates,
      ),
    );
    expect(status.readiness?.shuttle).toMatchObject({ id: "ttsky26d", chosen: false });
    expect(flowView(status).shuttle?.line).toBe(
      "Shuttle ttsky26d is full: all 512 tiles taken (closes 30 November, 20:00 UTC)",
    );
  });
});
