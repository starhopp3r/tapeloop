// Nothing left out silently (ADR 0006, Amendments, 2026-12-05, the third): what a step of the
// new-project form or /shuttle leaves out at its size is found from the rows it draws, the key hints
// point to it ("i more" or "F1 more"), and the information view says it in full first. Choices take
// their shorter whole forms before a window of them. Every size is walked in form-fit.test.ts; here
// are the parts on their own and the keys.
import { stripTerminalSequences } from "@earendil-works/pi-tui";
import {
  briefStatus,
  emptySources,
  loadTemplates,
  ProjectForm,
  parseNewArgs,
  setLiveClock,
  setLiveSources,
  setLiveZone,
  shuttleChoicesFor,
  shuttleHelp,
  TILE_CHOICES,
  templateLive,
} from "@tapeloop/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { LIVE_TEST_NOW } from "../../shared/test/live-clock.setup.ts";
import { NO_PUBLIC_TILES_NOW, noPublicTileSources } from "../../shared/test/no-public-tiles.ts";
import type { UiCaps } from "../extensions/ui/caps.ts";
import { ink } from "../extensions/ui/ink.ts";
import {
  choicesPart,
  LEFT_OUT_HEADING,
  leftOut,
  linesPart,
  squashed,
  textPart,
  withLeftOut,
} from "../extensions/ui/left-out.ts";
import { projectFormComponent } from "../extensions/ui/project-form.ts";
import {
  choiceBody,
  shuttlePanel,
  shuttlePanelInfo,
  shuttlePanelInput,
  startState,
} from "../extensions/ui/shuttle-panel.ts";
import { cardText } from "../extensions/ui/template-card.ts";
import { loadTheme } from "../extensions/ui/themes.ts";

const theme = loadTheme("tapeloop-dark");
const caps: UiCaps = { color: "truecolor", glyphs: "unicode" };
const k = ink(theme, caps);
const templates = loadTemplates();
const gf = templates.find((t) => t.id === "gf") as (typeof templates)[number];
const plain = (rows: readonly string[]) => rows.map((r) => stripTerminalSequences(r));

beforeEach(() => {
  setLiveSources(noPublicTileSources());
  setLiveClock(() => NO_PUBLIC_TILES_NOW);
  setLiveZone("Asia/Singapore");
});
afterEach(() => {
  setLiveSources(emptySources());
  setLiveClock(() => LIVE_TEST_NOW);
  setLiveZone("UTC");
});

describe("the parts a step leaves out", () => {
  it("reads text whole across wrapped rows and boxes, without colours", () => {
    expect(squashed("\x1b[1m│ one two │\x1b[0m\n│ three │")).toBe("onetwothree");
    const rows = ["╭─ ttgf26e ──╮", "│ Closes in 3 │", "│ days.       │", "╰─────────────╯"];
    expect(leftOut(textPart("Closes in 3 days."), rows)).toEqual([]);
    expect(leftOut(textPart("Closes in 3 days. Then more."), rows)).toHaveLength(1);
    // A part with several texts is left out when any of them is.
    expect(leftOut(linesPart(["Closes in 3 days.", "(as of 4 December)"]), rows)).toHaveLength(1);
    expect(leftOut([...textPart(undefined), ...linesPart([])], rows)).toEqual([]);
  });

  it("opens the information view with what was left out, under its heading", () => {
    const own = { title: "Shuttle and tile", blocks: [{ kind: "text" as const, text: "Own." }] };
    expect(withLeftOut(own, "Shuttle", [])).toBe(own);
    expect(withLeftOut(undefined, "Template", [])).toBeUndefined();
    const left = choicesPart([
      { label: "Plan pins later", note: "TapeLoop helps." },
      { label: "Now" },
    ]);
    expect(withLeftOut(own, "Pins", left)).toEqual({
      title: "Shuttle and tile",
      blocks: [
        { kind: "heading", text: LEFT_OUT_HEADING },
        { kind: "text", text: "The choices:" },
        { kind: "bullet", text: "Plan pins later: TapeLoop helps." },
        { kind: "bullet", text: "Now" },
        { kind: "text", text: "Own." },
      ],
    });
    // A step without a view of its own gets one titled with its label.
    expect(withLeftOut(undefined, "Template", textPart("A hint."))?.title).toBe("Template");
  });

  it("a card's facts in full: the fact line, the newcomer's line, each shuttle and the summary", () => {
    const text = cardText(gf);
    expect(text[0]).toBe("PDK gf180mcuD · digital · workflows name ttgf26c");
    expect(text.join("\n")).toMatch(/No tile is available to the public on gf180mcuD now/);
    expect(text.some((l) => l.startsWith("ttgf26e "))).toBe(true);
    expect(text[text.length - 1]).toBe(gf.summary);
  });
});

describe("shorter whole forms of the choices", () => {
  it("say a shuttle in fewer words, then by its name; the tile answers likewise", () => {
    const open = templateLive(gf).open;
    expect(open.map(briefStatus)).toEqual(["90 held", "110 held", "full", "full"]);
    const choices = shuttleChoicesFor(gf);
    expect(choices[0]).toEqual({
      value: "ttgf26e",
      label: "ttgf26e · no tiles for the public; 90 held for workshops",
      forms: ["ttgf26e · 90 held", "ttgf26e"],
    });
    expect(choices.at(-1)).toEqual({ value: "later", label: "Decide later", forms: [] });
    expect(TILE_CHOICES.map((c) => c.forms.at(-1) ?? c.label)).toEqual([
      "Not yet",
      "Yes, workshop",
      "Yes, prepurchased",
    ]);
  });

  const labels = ["alpha · the first of them", "beta · the second", "Later"];
  const forms = [["alpha · first", "alpha"], ["beta · second", "beta"], []];
  const body = (rows: number, detail: string[] = []) =>
    choiceBody({ labels, forms, selected: 1, detail, title: "beta", width: 30, rows, k });

  it("shows every choice at its longest forms that fit, shortening before any leaves the view", () => {
    expect(plain(body(3).blocks[0] ?? [])).toEqual([
      "  alpha · the first of them",
      "› beta · the second",
      "  Later",
    ]);
    // The details stay where shorter labels make room for them.
    const b = body(5, ["beta: one line"]);
    expect(b.whole).toBe(true);
    expect(plain(b.blocks.flat())).toEqual(
      [
        "  alpha · the first of them",
        "› beta · the second",
        "  Later",
        "",
        "beta: one line",
      ].filter((r) => r !== ""),
    );
  });

  it("shortens the labels to make the list whole at a narrow width", () => {
    const narrow = choiceBody({
      labels,
      forms,
      selected: 1,
      detail: [],
      title: "",
      width: 16,
      rows: 3,
      k,
    });
    expect(narrow.whole).toBe(true);
    expect(plain(narrow.blocks[0] ?? [])).toEqual([
      "  alpha · first",
      "› beta · second",
      "  Later",
    ]);
  });

  it("shows a window of whole choices, at their shortest forms, only when even those do not fit", () => {
    const b = body(2);
    expect(b.whole).toBe(false);
    expect(plain(b.blocks[0] ?? [])).toEqual(["› beta", "  (2/3)"]);
  });
});

describe("the pointer and the information view", () => {
  function formOn(step: number) {
    const form = new ProjectForm(templates, parseNewArgs([]).args, { cwd: "/w/work", home: "/w" });
    const KEY: Record<string, string> = { "\r": "tui.select.confirm", "\x1b[B": "tui.select.down" };
    const keys = { matches: (d: string, a: string) => KEY[d] === a };
    const c = projectFormComponent(
      form,
      theme as never,
      keys,
      () => {},
      () => {},
      {
        rows: () => 40,
        caps,
      },
    );
    for (let i = 0; i < templates.indexOf(gf); i++) c.handleInput("\x1b[B");
    for (let i = 0; i < step; i++) c.handleInput("\r");
    return c;
  }

  it("a step that leaves something out says i more; i opens the view with it; nothing else opens", () => {
    const c = formOn(0);
    const small = plain(c.render({ width: 40, height: 16 })).join("\n");
    expect(small).toMatch(/i more · esc cancel/);
    c.handleInput("i");
    const view = plain(c.render({ width: 40, height: 16 })).join("\n");
    expect(view).toContain("Template");
    expect(view).toContain(LEFT_OUT_HEADING);
    // The card's facts and the hint the small step left out are in the view.
    const said = squashed((c.infoDoc?.blocks ?? []).map((b) => b.text).join(" "));
    expect(said).toContain(squashed(gf.summary));
    expect(said).toContain(squashed("Its card lists the shuttles open for its PDK."));
    // esc goes back to the step as it was.
    c.handleInput("\x1b");
  });

  it("a text step with nothing left out shows no pointer, and F1 opens nothing", () => {
    const c = formOn(3);
    const rows = plain(c.render({ width: 80, height: 41 })).join("\n");
    expect(rows).toContain("Project title");
    expect(rows).not.toMatch(/(i|F1) (more|info)/);
    c.handleInput("\x1bOP");
    expect(plain(c.render({ width: 80, height: 41 })).join("\n")).toContain("Project title");
    expect(plain(c.render({ width: 80, height: 41 })).join("\n")).not.toContain(LEFT_OUT_HEADING);
  });

  it("/shuttle points to what it leaves out and its view says it, with the shuttle information", () => {
    const input = { template: gf, info: shuttleHelp(gf, "shuttle") };
    const s = startState(input);
    const small = plain(shuttlePanel(input, s, 40, 12, k)).join("\n");
    expect(small).toMatch(/i more · esc cancel/);
    expect(small).toMatch(/\(1\/5\)/);
    const doc = shuttlePanelInfo(input, s, 40, 12, k);
    expect(doc.title).toBe(input.info.title);
    expect(doc.blocks[0]).toEqual({ kind: "heading", text: LEFT_OUT_HEADING });
    const said = squashed(doc.blocks.map((b) => b.text).join(" "));
    for (const c of shuttleChoicesFor(gf)) expect(said).toContain(squashed(c.label));
    // The shuttle information follows.
    expect(doc.blocks.slice(-input.info.blocks.length)).toEqual(input.info.blocks);
    shuttlePanelInput(input, s, "i", 10);
    expect(plain(shuttlePanel(input, s, 40, 12, k)).join("\n")).toContain(LEFT_OUT_HEADING);
    // Wide and tall, nothing is left out: the key says i info.
    const t = startState(input);
    expect(plain(shuttlePanel(input, t, 100, 40, k)).join("\n")).toMatch(/i info · esc cancel/);
  });
});
