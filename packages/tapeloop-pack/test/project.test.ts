// The project model as extensions see it: tt_status, the core extension's wiring, and the
// announcements on Pi's inter-extension event bus.
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  createEventBus,
  type ExtensionAPI,
  type ExtensionCommandContext,
  type ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import {
  fileStateStore,
  LOCAL_CHOICE,
  overlayStateStore,
  STATE_FILE,
  setStateStore,
  type Template,
} from "@tapeloop/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  copyFixture,
  createdFixture,
  isolateGit,
  localTemplate,
  makeTemplateRepo,
  tempDir,
} from "../../shared/test/helpers.ts";
import core from "../extensions/core/index.ts";
import { handleNewProject } from "../extensions/core/new-project.ts";
import {
  PROJECT_CHANGED,
  type ProjectChangedEvent,
  projectModel,
} from "../extensions/core/project.ts";
import type { TtStatusDetails } from "../extensions/core/tt-status.ts";

interface Tool {
  name: string;
  promptGuidelines?: string[];
  execute: (
    id: string,
    params: unknown,
    signal: AbortSignal | undefined,
    onUpdate: undefined,
    ctx: ExtensionContext,
  ) => Promise<{ content: { type: string; text: string }[]; details: TtStatusDetails }>;
}

/** Just enough of ExtensionAPI for the core extension: tools, commands, handlers and the bus. */
function fakePi() {
  const events = createEventBus();
  const tools = new Map<string, Tool>();
  const handlers = new Map<string, ((event: unknown, ctx: ExtensionContext) => Promise<void>)[]>();
  const pi = {
    events,
    registerTool: (tool: Tool) => tools.set(tool.name, tool),
    registerCommand: () => {},
    registerFlag: () => {},
    getFlag: () => undefined,
    on: (name: string, handler: (event: unknown, ctx: ExtensionContext) => Promise<void>) => {
      handlers.set(name, [...(handlers.get(name) ?? []), handler]);
    },
  };
  const seen: ProjectChangedEvent[] = [];
  events.on(PROJECT_CHANGED, (data) => seen.push(data as ProjectChangedEvent));
  const fire = async (name: string, ctx: ExtensionContext) => {
    for (const h of handlers.get(name) ?? []) await h({}, ctx);
  };
  return { pi: pi as unknown as ExtensionAPI, tools, seen, fire, events };
}

/** A print-mode context: no UI, so the extension must not touch ctx.ui. */
function printCtx(cwd: string): ExtensionContext {
  return { mode: "print", hasUI: false, cwd } as unknown as ExtensionContext;
}

let tmp: ReturnType<typeof tempDir>;
let restoreGit: () => void;
beforeAll(() => {
  tmp = tempDir("tapeloop-pack-project-");
  restoreGit = isolateGit(tmp.path);
});
afterAll(() => {
  restoreGit();
  tmp.cleanup();
});
let work: string;
let n = 0;
beforeEach(() => {
  work = join(tmp.path, `case-${n++}`);
  mkdirSync(work);
});

describe("tt_status in the core extension", () => {
  it("is registered with a guideline that names it", () => {
    const f = fakePi();
    core(f.pi);
    const tool = f.tools.get("tt_status");
    expect(tool).toBeDefined();
    expect(tool?.promptGuidelines?.every((g) => g.includes("tt_status"))).toBe(true);
  });

  it("returns the summary and stage table for a project TapeLoop did not create", async () => {
    const f = fakePi();
    core(f.pi);
    const dir = copyFixture("gf", work);
    const r = await f.tools
      .get("tt_status")
      ?.execute("1", {}, undefined, undefined, printCtx(join(dir, "src")));
    const text = r?.content[0]?.text ?? "";
    const lines = text.split("\n");
    expect(lines[2]).toMatch(
      /^Shuttle: the template's shuttle \(the user has not recorded a choice\); tile not recorded; ttgf26c open; closes 2026-12-07/,
    );
    expect([...lines.slice(0, 2), lines[3]]).toEqual([
      "(untitled) (tt_um_example, 1x1 tiles), gf template (digital), PDK gf180mcuD, shuttle ttgf26c",
      "Identity: inferred from info.yaml and the workflows (not created by TapeLoop)",
      "Stages:",
    ]);
    expect(text.split("\n")).toHaveLength(4 + 10);
    expect(r?.details).toMatchObject({ root: dir, template: "gf", pdk: "gf180mcuD", ready: false });
    expect(r?.details.stages.map((s) => s.id)).toEqual([
      "info",
      "spec",
      "rtl",
      "rtl-test",
      "harden",
      "gl-test",
      "docs",
      "precheck",
      "viewer",
      "submit",
    ]);
  });

  it("in a sub-agent, says which results are its own and not recorded (ADR 0009)", async () => {
    const f = fakePi();
    core(f.pi);
    const dir = createdFixture("sky", work);
    setStateStore(overlayStateStore(fileStateStore, new Map()));
    try {
      projectModel(f.events).recordStage(dir, "rtl-test", "local", { passed: true });
      const r = await f.tools
        .get("tt_status")
        ?.execute("1", {}, undefined, undefined, printCtx(dir));
      const text = r?.content[0]?.text ?? "";
      expect(text).toContain("Only the parent session records stage evidence.");
      expect(text).toContain("This sub-agent's own runs, not recorded: rtl-test (local).");
      expect(existsSync(join(dir, STATE_FILE))).toBe(false);
    } finally {
      setStateStore(undefined);
    }
  });

  it("says when the directory is not a Tiny Tapeout project", async () => {
    const f = fakePi();
    core(f.pi);
    const r = await f.tools
      .get("tt_status")
      ?.execute("1", {}, undefined, undefined, printCtx(work));
    expect(r?.content[0]?.text).toMatch(/^Not a Tiny Tapeout project: /);
    // Outside a project it lists the templates with their shuttle as last read (here, as recorded).
    expect(r?.content[0]?.text).toMatch(/^Templates TapeLoop offers/m);
    expect(r?.content[0]?.text).toMatch(
      /^ {2}ihp: .*workflows name ttihp27a; no shuttle open on ihp-sg13cmos5l; next: ttihp27a not open yet, estimated March 2027; as recorded on 2026-11-27/m,
    );
    expect(r?.details).toMatchObject({ isTinyTapeout: false, stages: [] });
  });

  it("announces the project at session start and after an agent run that changed it", async () => {
    const f = fakePi();
    core(f.pi);
    const dir = createdFixture("sky", work);
    appendFileSync(join(dir, "src/project.v"), "// design\n");
    await f.fire("session_start", printCtx(dir));
    expect(f.seen.map((e) => e.reason)).toEqual(["refreshed"]);

    // Nothing changed: no second announcement.
    await f.fire("agent_end", printCtx(dir));
    expect(f.seen).toHaveLength(1);

    // A result recorded by another extension's model is announced on the same bus...
    projectModel(f.events).recordStage(dir, "harden", "local", { passed: true });
    expect(f.seen.at(-1)).toMatchObject({ reason: "recorded", stage: "harden", root: dir });

    // ...and an edit that makes it stale is announced after the next agent run.
    appendFileSync(join(dir, "src/project.v"), "// more\n");
    await f.fire("agent_end", printCtx(dir));
    const last = f.seen.at(-1);
    expect(last?.reason).toBe("refreshed");
    expect(last?.status.stages.find((s) => s.id === "harden")?.status).toBe("stale");
  });
});

describe("a project created by /new-project", { timeout: 30_000 }, () => {
  let template: Template;
  beforeAll(() => {
    template = localTemplate("sky", makeTemplateRepo("sky", tmp.path));
  });

  it("reports the expected starting state through tt_status", async () => {
    const notes: string[] = [];
    const ctx = {
      mode: "rpc",
      hasUI: true,
      cwd: work,
      ui: {
        notify: (m: string) => notes.push(m),
        confirm: async () => true,
        // The wizard asks where to create the project: a local repository only.
        select: async (_title: string, options: string[]) =>
          options.find((o) => o === LOCAL_CHOICE),
        setStatus: () => {},
      },
      shutdown: () => {},
    } as unknown as ExtensionCommandContext;
    await handleNewProject(
      'adder --template sky --shuttle ttsky26d --tile workshop --tiles 1x2 --title Adder --author "Octo Cat" --description "Adds numbers" --top-module tt_um_octo_adder --pins "ui[0]=a, uo[0]=sum"',
      ctx,
      { templates: [template] },
    );
    expect(notes.join("\n")).toMatch(/^Created \S+\/adder from sky/m);

    const model = projectModel(createEventBus(), { templates: [template] });
    const text = model.summary(join(work, "adder"));
    const all = text.split("\n");
    // The shuttle and tile given as flags are recorded in project.json as the user's intention.
    expect(
      JSON.parse(readFileSync(join(work, "adder", ".tapeloop", "project.json"), "utf8"))
        .shuttleChoice,
    ).toMatchObject({ shuttle: "ttsky26d", tile: "workshop" });
    expect(all[2]).toMatch(
      /^Shuttle: the user's chosen shuttle \(chosen \d{4}-\d{2}-\d{2}\); the user says they hold a workshop tile, so no-tiles warnings do not apply to them; ttsky26d open; closes 2026-11-30 \(Tiny Tapeout's date, no time given\); 3 days left by the user's local date/,
    );
    expect(all.filter((_, i) => i !== 2)).toEqual([
      '"Adder" (tt_um_octo_adder, 1x2 tiles), sky template (digital), PDK sky130A, shuttle ttsky26d',
      `Identity: .tapeloop/project.json (created by TapeLoop from ${template.pin.commit.slice(0, 12)})`,
      "Stages:",
      "  info      passed       TapeLoop's info.yaml check",
      "  spec      not started  advisory; No design specification yet; write docs/spec.md",
      "  rtl       not started  src/ is unchanged since the project was created: it holds the template's example",
      "  rtl-test  not started  local or CI (test)",
      "  harden    not started  local or CI (gds)",
      "  gl-test   not started  local or CI (gl_test)",
      "  docs      not started  docs/info.md still has the template's 'How it works' text; local or CI (docs)",
      "  precheck  not started  CI only (precheck)",
      "  viewer    not started  Enable GitHub Pages on the repository: Settings → Pages → Source: GitHub Actions",
      "  submit    not ready    blocked by rtl, rtl-test, harden, gl-test, docs, precheck, viewer",
    ]);
  });
});

describe("editing info.yaml through the project model", () => {
  it("changes pin labels in place, keeps comments, and announces the change", () => {
    const dir = createdFixture("sky", work);
    const events = createEventBus();
    const seen: ProjectChangedEvent[] = [];
    events.on(PROJECT_CHANGED, (data) => seen.push(data as ProjectChangedEvent));
    const model = projectModel(events);
    model.refresh(dir);
    const before = readFileSync(join(dir, "info.yaml"), "utf8");
    const r = model.editInfo(dir, { pinout: { "ui[1]": "load", "uo[7]": "" } });
    expect(r).toEqual({ written: true, problems: [] });
    const after = readFileSync(join(dir, "info.yaml"), "utf8");
    expect(after).toContain('ui[1]: "load"');
    // Only the edited lines change: every comment line is kept.
    const comments = (t: string) => t.split("\n").filter((l) => l.trim().startsWith("#"));
    expect(comments(after)).toEqual(comments(before));
    expect(after.split("\n")).toHaveLength(before.split("\n").length);
    expect(seen).toHaveLength(2);
    expect(seen.at(-1)?.reason).toBe("refreshed");
  });

  it("writes nothing when an edit leaves an error on a field it touched, and says why", () => {
    const dir = createdFixture("sky", work);
    const model = projectModel(createEventBus());
    const before = readFileSync(join(dir, "info.yaml"), "utf8");
    const r = model.editInfo(dir, { project: { tiles: "9x9" } });
    expect(r.written).toBe(false);
    expect(r.problems[0]?.path).toBe("project.tiles");
    expect(readFileSync(join(dir, "info.yaml"), "utf8")).toBe(before);
  });
});
