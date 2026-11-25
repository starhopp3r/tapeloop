// biome-ignore-all lint/suspicious/noControlCharactersInRegex: these tests match terminal escape sequences.
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { loadTemplates } from "@tapeloop/shared";
import { describe, expect, it } from "vitest";
import { ROUND, SQUARE } from "../extensions/ui/box.ts";
import {
  type CardKeys,
  type CardTheme,
  CHOOSER_HINT,
  CHOOSER_TITLE,
  createTemplateChooser,
  renderCard,
  renderChooser as renderWithFrame,
} from "../extensions/ui/template-chooser.ts";
import { boxProblems } from "./box-geometry.ts";

/** Round corners, whatever the developer's own ui.corners setting says. */
const renderChooser = (...a: [typeof templates, number, number, CardTheme]) =>
  renderWithFrame(...a, ROUND);

/** A theme that marks accent with a zero-width ANSI colour, so tests can see what is highlighted. */
const ACCENT = "\x1b[36m";
const theme: CardTheme = {
  fg: (color, text) => (color === "accent" ? `${ACCENT}${text}\x1b[39m` : text),
  bold: (text) => `\x1b[1m${text}\x1b[22m`,
};
const keys: Record<string, Parameters<CardKeys["matches"]>[1]> = {
  up: "tui.select.up",
  down: "tui.select.down",
  enter: "tui.select.confirm",
  esc: "tui.select.cancel",
};
const keyMatcher: CardKeys = { matches: (data, action) => keys[data] === action };
const templates = loadTemplates();

describe("renderChooser", () => {
  it.each([24, 40, 80, 120])("fits every line within %i columns", (width) => {
    for (const line of renderChooser(templates, 1, width, theme)) {
      expect(visibleWidth(line)).toBeLessThanOrEqual(width);
    }
  });

  it("shows each template's shuttle status with the date it was checked, and offers every template", () => {
    const text = renderChooser(templates, 0, 200, theme).join("\n");
    const ihp = templates.find((t) => t.id === "ihp");
    expect(ihp?.pin.shuttleStatus.state).toBe("future");
    expect(text).toContain(
      `Shuttle not open yet (${ihp?.pin.shuttleStatus.deadline}) (checked ${ihp?.pin.shuttleStatus.checked})`,
    );
    // A template whose shuttle is not open is still a card the user can pick.
    expect(text).toContain(`${templates.indexOf(ihp as never) + 1}  ${ihp?.label}`);
  });

  it("shows one card per template with its PDK, kind, shuttle and summary", () => {
    const text = renderChooser(templates, 0, 200, theme).join("\n");
    expect(text).toContain(CHOOSER_TITLE);
    expect(text).toContain(CHOOSER_HINT);
    for (const [i, t] of templates.entries()) {
      expect(text).toContain(`${i + 1}  ${t.label}`);
      expect(text).toContain(`PDK ${t.pin.pdk} · ${t.kind} · shuttle ${t.pin.shuttle}`);
      expect(text).toContain(t.summary);
    }
    expect(text.split("╭─ ")).toHaveLength(templates.length + 1);
  });

  it("highlights only the selected card", () => {
    const lines = renderChooser(templates, 2, 100, theme);
    const tops = lines.filter((l) => l.includes("╭"));
    expect(tops.map((l) => l.startsWith(`${ACCENT}╭─ `))).toEqual(templates.map((_, i) => i === 2));
  });

  it("colours a selected card's whole border, corners included, and keeps its shape", () => {
    const t = templates[0] as (typeof templates)[number];
    const on = renderCard(t, 0, true, 60, theme, ROUND);
    const off = renderCard(t, 0, false, 60, theme, ROUND);
    expect(on.map(stripTerminalSequences)).toEqual(off.map(stripTerminalSequences));
    // Every border character of the selected card sits inside the accent colour.
    const bare = (l: string) =>
      l.replace(/\x1b\[36m[^\x1b]*\x1b\[39m/g, "").replace(/\x1b\[[0-9;]*m/g, "");
    for (const l of on) expect(bare(l)).not.toMatch(/[╭╮╰╯─│]/);
    for (const l of off.slice(1)) expect(bare(l)).toMatch(/[╰╯│]/);
  });

  it("draws every card with joined corners, round and square, from 24 to 140 columns", () => {
    for (const frame of [ROUND, SQUARE]) {
      for (let w = 24; w <= 140; w++) {
        for (let selected = 0; selected < templates.length; selected++) {
          const lines = renderWithFrame(templates, selected, w, theme, frame);
          expect(boxProblems(lines), `${w}`).toEqual([]);
          for (const l of lines.filter((x) => /[╭│╰┌└]/.test(x))) expect(visibleWidth(l)).toBe(w);
        }
      }
    }
  });

  it("uses square corners when asked", () => {
    const text = stripTerminalSequences(
      renderWithFrame(templates, 0, 80, theme, SQUARE).join("\n"),
    );
    expect(text).toContain("┌─ 1  ");
    expect(text).not.toMatch(/[╭╮╰╯]/);
  });

  it("wraps a long summary instead of cutting it off", () => {
    const text = renderChooser(templates, 0, 50, theme).join(" ");
    for (const word of (templates[2]?.summary ?? "").split(" ")) expect(text).toContain(word);
  });

  it("falls back to a plain list when too narrow for boxes", () => {
    const lines = renderChooser(templates, 0, 20, theme);
    expect(lines.some((l) => l.includes("╭"))).toBe(false);
    expect(lines[1]).toBe("> 1 ihp");
  });
});

describe("createTemplateChooser", () => {
  function setup() {
    let result: string | undefined | null = null;
    let renders = 0;
    const chooser = createTemplateChooser(
      templates,
      theme,
      keyMatcher,
      (t) => {
        result = t?.id;
      },
      () => renders++,
    );
    return { chooser, result: () => result, renders: () => renders };
  }

  it("moves with up and down, wrapping around, and chooses with enter", () => {
    const s = setup();
    s.chooser.handleInput("up");
    expect(s.chooser.selectedIndex).toBe(templates.length - 1);
    s.chooser.handleInput("down");
    s.chooser.handleInput("down");
    expect(s.chooser.selectedIndex).toBe(1);
    expect(s.renders()).toBe(3);
    s.chooser.handleInput("enter");
    expect(s.result()).toBe(templates[1]?.id);
  });

  it("jumps with a number key and ignores numbers past the last card", () => {
    const s = setup();
    s.chooser.handleInput("3");
    expect(s.chooser.selectedIndex).toBe(2);
    s.chooser.handleInput("9");
    expect(s.chooser.selectedIndex).toBe(2);
  });

  it("returns undefined on escape", () => {
    const s = setup();
    s.chooser.handleInput("esc");
    expect(s.result()).toBeUndefined();
  });

  it("re-renders after a move and caches otherwise", () => {
    const s = setup();
    const first = s.chooser.render(80);
    expect(s.chooser.render(80)).toBe(first);
    s.chooser.handleInput("down");
    expect(s.chooser.render(80)).not.toBe(first);
  });
});
