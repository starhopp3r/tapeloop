// Pins planned later (ADR 0002 and ADR 0003, Amendments, 2026-11-27), in the pack: tt_pins names
// them through the project model, /pins says when none is named and its save passes the info
// stage, and sub-agents never name pins.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  createEventBus,
  type ExtensionAPI,
  type ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { stripTerminalSequences } from "@earendil-works/pi-tui";
import {
  detectProject,
  loadTemplates,
  PINS_NOT_NAMED,
  parseInfoYaml,
  projectStatus,
} from "@tapeloop/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createdFixture, isolateGit, tempDir } from "../../shared/test/helpers.ts";
import { namePins, registerPinsTool } from "../extensions/core/pins-tool.ts";
import { PROJECT_CHANGED, projectModel } from "../extensions/core/project.ts";
import { subagentBlockedTool } from "../extensions/guard/index.ts";
import { flowView } from "../extensions/ui/flow.ts";
import ui from "../extensions/ui/index.ts";
import { ink } from "../extensions/ui/ink.ts";
import { NO_NAMES_LINE, readPinPlan, renderPins } from "../extensions/ui/pins.ts";
import { DEFAULT_UI_SETTINGS } from "../extensions/ui/settings.ts";
import { loadTheme } from "../extensions/ui/themes.ts";

const templates = loadTemplates();
const sky = templates.find((t) => t.id === "sky") as (typeof templates)[number];
const tmp = tempDir("tapeloop-pins-later-pack-");
let restoreGit: () => void;
let n = 0;
beforeAll(() => {
  restoreGit = isolateGit(tmp.path);
});
afterAll(() => {
  restoreGit();
  tmp.cleanup();
});

/** A sky project created with its pins planned later: no label in info.yaml. */
const later = (id = "sky") => createdFixture(id, join(tmp.path, `p${n++}`), { pins: {} });
const info = (dir: string) =>
  projectStatus(detectProject(dir, templates)).stages.find((s) => s.id === "info");
const label = (dir: string, pin: string) =>
  parseInfoYaml(readFileSync(join(dir, "info.yaml"), "utf8")).info?.pinout[pin];

describe("tt_pins", () => {
  function fakePi() {
    const events = createEventBus();
    const tools = new Map<
      string,
      {
        execute: (...a: unknown[]) => Promise<{
          content: { text: string }[];
          isError?: boolean;
        }>;
      }
    >();
    const pi = { events, registerTool: (t: { name: string }) => tools.set(t.name, t as never) };
    return { pi: pi as unknown as ExtensionAPI, tools, events };
  }

  it("writes the names through the project model, keeping info.yaml's layout, and the info stage passes", async () => {
    const dir = later();
    expect(info(dir)?.reasons).toEqual([PINS_NOT_NAMED]);
    const before = readFileSync(join(dir, "info.yaml"), "utf8");
    const f = fakePi();
    const announced: string[] = [];
    f.events.on(PROJECT_CHANGED, (e) => announced.push((e as { reason: string }).reason));
    registerPinsTool(f.pi, projectModel(f.events));
    const r = await f.tools
      .get("tt_pins")
      ?.execute("1", { pins: { "ui[0]": "button", "uo[0]": " led " } }, undefined, undefined, {
        cwd: dir,
      } as ExtensionContext);
    expect(r?.isError).toBeUndefined();
    expect(r?.content[0]?.text).toBe(
      "Wrote to info.yaml's pinout: ui[0]=button, uo[0]=led. The info stage passes.",
    );
    expect(info(dir)?.status).toBe("passed");
    expect(announced).toContain("refreshed");
    // Only the two values changed: every other line, comments included, is as it was.
    const after = readFileSync(join(dir, "info.yaml"), "utf8").split("\n");
    const diff = before.split("\n").filter((l, i) => l !== after[i]);
    expect(diff).toHaveLength(2);
    expect(label(dir, "ui[0]")).toBe("button");
  });

  it("refuses a pin the template does not have, or a label it cannot take, writing nothing", () => {
    const dir = later();
    const before = readFileSync(join(dir, "info.yaml"), "utf8");
    const model = projectModel(createEventBus());
    const bad = namePins(model, dir, { "ui[9]": "x", "uo[0]": "a, b" });
    expect(bad.ok).toBe(false);
    expect(bad.message).toMatch(/^Not written: ui\[9\] is not a pin this project can label/);
    expect(bad.message).toContain("uo[0]");
    expect(namePins(model, dir, {}).ok).toBe(false);
    expect(readFileSync(join(dir, "info.yaml"), "utf8")).toBe(before);
    expect(info(dir)?.status).toBe("in-progress");
  });

  it("says when nothing changes, and where the info stage stands", () => {
    const dir = later();
    const model = projectModel(createEventBus());
    expect(namePins(model, dir, { "ui[0]": "" }).message).toBe(
      `info.yaml already has these labels. The info stage is in progress: ${PINS_NOT_NAMED}`,
    );
  });

  it("is a tool sub-agents never run", () => {
    expect(subagentBlockedTool("tt_pins")).toBe(true);
  });
});

describe("/pins on a project with no pin named", () => {
  const k = ink(loadTheme("tapeloop-dark"), { color: "none", glyphs: "unicode" });

  it("says so in one line and offers its information view", () => {
    const dir = later();
    const plan = readPinPlan(dir, sky);
    const text = stripTerminalSequences(
      renderPins(plan, { group: 0, index: 0 }, 100, 30, k).join("\n"),
    );
    expect(text).toContain(NO_NAMES_LINE);
    expect(NO_NAMES_LINE).toBe("No pins named yet. Name at least one; i says what they are for.");
    expect(text).toContain("i info");
    // Once a label is typed, the line is the usual count of changes.
    plan.labels["ui[0]"] = "go";
    expect(
      stripTerminalSequences(renderPins(plan, { group: 0, index: 0 }, 100, 30, k).join("\n")),
    ).toContain("1 label changed, not saved");
  });

  it("saving there passes the info stage, and says so (RPC)", async () => {
    const dir = later();
    const events = createEventBus();
    const commands = new Map<
      string,
      { handler: (a: string, c: ExtensionContext) => Promise<void> }
    >();
    const pi = {
      events,
      on: () => {},
      registerTool: () => {},
      registerCommand: (name: string, c: never) => commands.set(name, c),
      registerShortcut: () => {},
      registerToolRenderer: () => {},
      getCommands: () => [],
      sendUserMessage: () => {},
      getThinkingLevel: () => "off",
    };
    ui(pi as unknown as ExtensionAPI, {
      caps: { color: "none", glyphs: "unicode" },
      settings: DEFAULT_UI_SETTINGS,
    });
    const notes: string[] = [];
    const picks = ["ui[0] = (unused)", "Save to info.yaml"];
    const ctx = {
      mode: "rpc",
      hasUI: true,
      cwd: dir,
      ui: {
        notify: (m: string) => notes.push(m),
        select: async () => picks.shift(),
        input: async () => "start",
      },
    };
    await commands.get("pins")?.handler("", ctx as unknown as ExtensionContext);
    expect(notes[0]).toBe("No pins named yet. Name at least one.");
    expect(notes.at(-1)).toBe("Saved 1 pin label to info.yaml. The info stage passes.");
    expect(info(dir)?.status).toBe("passed");
    expect(label(dir, "ui[0]")).toBe("start");
  });
});

describe("the card and footer while no pin is named", () => {
  it("point at planning the pins only when that is all info is missing", () => {
    const view = flowView(projectStatus(detectProject(later(), templates)));
    expect(view.pinsUnnamed).toEqual({ only: true });
    expect(view.next?.id).toBe("info");
    expect(view.next?.view.pinsUnnamed?.only).toBe(true);
  });
});
