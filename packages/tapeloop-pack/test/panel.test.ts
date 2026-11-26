// biome-ignore-all lint/suspicious/noControlCharactersInRegex: these tests match terminal escape sequences.
// The shared panel every dialog and overlay is drawn in (ADR 0006, Amendments, 2026-11-26): two
// blank columns and one blank row of padding, filled with the panel's background, narrowing to one
// column before any content is cut, and never wider than its width.
import { join } from "node:path";
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { loadTemplates } from "@tapeloop/shared";
import { describe, expect, it } from "vitest";
import { ROUND, SQUARE } from "../extensions/ui/box.ts";
import type { UiCaps } from "../extensions/ui/caps.ts";
import { inputComponent, selectComponent } from "../extensions/ui/dialogs.ts";
import {
  PANEL_PAD_X,
  panel,
  panelFill,
  panelInner,
  panelPadX,
  STACK_GAP,
  stack,
  themeFill,
} from "../extensions/ui/panel.ts";
import { questionComponent } from "../extensions/ui/question.ts";
import {
  chooserNeed,
  renderChooser,
  renderChooserPanel,
} from "../extensions/ui/template-chooser.ts";
import { loadTheme, THEME_NAMES } from "../extensions/ui/themes.ts";
import { boxProblems } from "./box-geometry.ts";
import { bgCells, panelProblems } from "./panel-geometry.ts";

const BG = "\x1b[48;5;236m";
const fill = panelFill(BG);
const templates = loadTemplates();
const TRUE: UiCaps = { color: "truecolor", glyphs: "unicode" };
const keys = {
  matches: (data: string, action: string) =>
    ({
      up: "tui.select.up",
      down: "tui.select.down",
      enter: "tui.select.confirm",
      esc: "tui.select.cancel",
    })[data] === action,
};

/**
 * A panel as text: padding cells in the panel's background drawn as "░", so the padding shows, and
 * any cell outside the background as "!" (there should be none).
 */
function picture(lines: readonly string[], padX: number): string {
  return lines
    .map((l, r) => {
      const padRow = r === 0 || r === lines.length - 1;
      const cells = bgCells(l);
      const row = cells.map((c, i) => {
        if (!c.bg) return "!";
        const pad = padRow || i < padX || i >= cells.length - padX;
        return pad && c.ch === " " ? "░" : c.ch;
      });
      return row.join("");
    })
    .join("\n");
}

/** The side padding a panel actually has: blank columns before the first content on any row. */
function sidePad(lines: readonly string[]): number {
  const rows = lines.map((l) => stripTerminalSequences(l));
  const used = rows.filter((r) => r.trim() !== "");
  return Math.min(...used.map((r) => r.length - r.trimStart().length));
}

describe("panel()", () => {
  const SAMPLE = [
    "Choose a Tiny Tapeout template",
    "",
    "╭─ 1  IHP, digital Verilog ─╮",
    "│ a card                   │",
    "╰──────────────────────────╯",
    "芯片 a wide-character row",
    "\x1b[1mbold\x1b[0m then a reset, \x1b[48;5;24mits own background\x1b[49m, then plain",
  ];
  const NEED = Math.max(...SAMPLE.map((l) => visibleWidth(l)));

  it("matches the snapshot at widths from roomy down to one column of padding and below", async () => {
    const out: string[] = [`content needs ${NEED} columns`];
    for (const width of [NEED + 10, NEED + 4, NEED + 3, NEED + 2, NEED, 24, 12, 3]) {
      const lines = panel({ width, need: NEED, fill }, () => SAMPLE);
      const padX = panelPadX(width, NEED);
      out.push("", `width ${width}, side padding ${padX}`, picture(lines, padX));
    }
    await expect(`${out.join("\n")}\n`).toMatchFileSnapshot(
      join(import.meta.dirname, "__snapshots__/panel/panels.txt"),
    );
  });

  it("keeps two columns and one row of padding wherever the content fits beside them", () => {
    for (let width = NEED + 4; width <= NEED + 60; width++) {
      const lines = panel({ width, need: NEED, fill }, () => SAMPLE);
      expect(panelProblems(lines, { width, padX: 2, filled: true }), `${width}`).toEqual([]);
      expect(sidePad(lines)).toBe(2);
    }
  });

  it("narrows the side padding to one column before cutting any content", () => {
    for (const width of [NEED + 2, NEED + 3]) {
      const lines = panel({ width, need: NEED, fill }, () => SAMPLE);
      expect(panelProblems(lines, { width, padX: 1, filled: true })).toEqual([]);
      const text = lines.map((l) => stripTerminalSequences(l)).join("\n");
      for (const l of SAMPLE) expect(text).toContain(stripTerminalSequences(l));
    }
    // Narrower still, content is cut, never the one column of padding.
    for (let width = 3; width < NEED + 2; width++) {
      const lines = panel({ width, need: NEED, fill }, () => SAMPLE);
      expect(panelProblems(lines, { width, padX: 1, filled: true }), `${width}`).toEqual([]);
    }
  });

  it("never draws wider than its width, so no line wraps", () => {
    for (let width = 1; width <= 120; width++) {
      for (const l of panel({ width, need: NEED, fill }, () => SAMPLE))
        expect(visibleWidth(l), `${width}`).toBe(width);
    }
    expect(panel({ width: 0 }, () => SAMPLE)).toEqual([]);
  });

  it("gives the content exactly its inner width", () => {
    let seen = 0;
    panel({ width: 50, need: 10 }, (inner) => {
      seen = inner;
      return [];
    });
    expect(seen).toBe(50 - 2 * PANEL_PAD_X);
    expect(panelInner(50, 10)).toBe(46);
    expect(panelInner(50, 47)).toBe(48);
  });

  it("keeps its bottom padding when cut to a height", () => {
    const lines = panel({ width: 40, need: 10, maxRows: 5, fill }, () => SAMPLE);
    expect(lines).toHaveLength(5);
    expect(panelProblems(lines, { width: 40, padX: 2, filled: true })).toEqual([]);
  });

  it("fills every cell, opening its background again after a reset inside the row", () => {
    const row = panel({ width: 40, fill }, () => ["a\x1b[0mb\x1b[mc\x1b[22;49md"])[1] as string;
    expect(bgCells(row).every((c) => c.bg)).toBe(true);
    // A colour inside the row (a 0 among its numbers) is not a reset.
    expect(fill("x\x1b[38;2;0;0;0my")).toBe(`${BG}x\x1b[38;2;0;0;0my\x1b[49m`);
    expect(fill("x\x1b[48;5;0my")).toBe(`${BG}x\x1b[48;5;0my\x1b[49m`);
  });

  it("is plain with colour off or no background in the theme", () => {
    expect(panelFill(undefined)("x")).toBe("x");
    const theme = loadTheme("tapeloop-dark");
    expect(themeFill(theme, "none")("x")).toBe("x");
    expect(themeFill({}, "truecolor")("x")).toBe("x");
    expect(themeFill(theme, "truecolor")("x")).toBe(
      `${theme.getBgAnsi("customMessageBg")}x\x1b[49m`,
    );
  });
});

describe("stack()", () => {
  it("puts the same gap between every pair of boxes, and none around them", () => {
    const a = ["a1", "a2"];
    const out = stack([a, ["b"], ["c1", "c2", "c3"], ["d"]]);
    expect(out).toEqual(["a1", "a2", "", "b", "", "c1", "c2", "c3", "", "d"]);
    expect(STACK_GAP).toBe(1);
    expect(stack([])).toEqual([]);
  });
});

describe("every dialog and overlay sits in the panel", () => {
  for (const name of THEME_NAMES) {
    const theme = loadTheme(name);

    it(`the template chooser (${name}): padded, filled, and its cards evenly spaced`, () => {
      const need = chooserNeed(templates);
      for (let width = 24; width <= 140; width++) {
        for (const frame of [ROUND, SQUARE]) {
          const lines = renderChooserPanel(templates, 1, width, theme, frame);
          const padX = width >= need + 4 ? 2 : 1;
          expect(panelProblems(lines, { width, padX, filled: true }), `${width}`).toEqual([]);
          expect(boxProblems(lines), `${width}`).toEqual([]);
        }
      }
      // At 100 columns the content fits beside two columns of padding.
      expect(sidePad(renderChooserPanel(templates, 0, 100, theme, ROUND))).toBe(2);
    });

    it(`the question tool (${name})`, () => {
      const questions = [
        {
          id: "clock",
          label: "Clock",
          prompt: "Which clock should the design be hardened for?",
          options: [
            { label: "50 MHz", description: "The demo board's default" },
            { label: "66 MHz" },
          ],
          allowOther: true,
        },
      ];
      const c = questionComponent(
        questions,
        theme,
        { requestRender: () => {} },
        () => {},
        () => ({ render: () => [], handleInput: () => {}, setText: () => {} }) as never,
        "truecolor",
      );
      for (let width = 12; width <= 120; width++) {
        const lines = c.render(width);
        const padX = width >= visibleWidth("↑↓ choose · enter pick · esc cancel") + 4 ? 2 : 1;
        expect(panelProblems(lines, { width, padX, filled: true }), `${width}`).toEqual([]);
      }
    });

    it(`the select, confirm and input dialogs (${name})`, () => {
      const title = "TapeLoop guard: allow this?\ngit push origin main\n\nThe agent proposed this.";
      const select = selectComponent(
        title,
        ["Allow", "Allow commits for this run", "Block"],
        theme,
        keys,
        () => {},
        TRUE,
      );
      const input = inputComponent("Project title", theme, keys, () => {}, TRUE);
      const hint = visibleWidth("↑↓ move · enter select · esc cancel");
      for (let width = 12; width <= 120; width++) {
        const padX = width >= hint + 4 ? 2 : 1;
        expect(
          panelProblems(select.render(width), { width, padX, filled: true }),
          `${width}`,
        ).toEqual([]);
        const inputPad = width >= visibleWidth("enter submit · esc cancel") + 4 ? 2 : 1;
        expect(panelProblems(input.render(width), { width, padX: inputPad, filled: true })).toEqual(
          [],
        );
      }
    });
  }

  it("draws nothing but spaces for the panel with colour off", () => {
    const theme = loadTheme("tapeloop-dark");
    const select = selectComponent("Push?", ["Yes", "No"], theme, keys, () => {}, {
      color: "none",
      glyphs: "unicode",
    });
    const lines = select.render(40);
    expect(lines.join("")).not.toMatch(/\x1b/);
    expect(panelProblems(lines, { width: 40, padX: 2 })).toEqual([]);
  });
});

describe("the template chooser's cards", () => {
  const theme = { fg: (_c: string, t: string) => t, bold: (t: string) => t };

  /** The blank rows between each card's bottom border and the next card's top. */
  function gaps(lines: readonly string[]): number[] {
    const plain = lines.map((l) => stripTerminalSequences(l).trim());
    const out: number[] = [];
    let lastBottom = -1;
    plain.forEach((l, i) => {
      if (l.startsWith("╰")) lastBottom = i;
      if (l.startsWith("╭") && lastBottom >= 0) out.push(i - lastBottom - 1);
    });
    return out;
  }

  it("have the same one-row gap between every pair, at every width", () => {
    for (let width = 24; width <= 140; width++) {
      for (let selected = 0; selected < templates.length; selected++) {
        const g = gaps(renderChooser(templates, selected, width, theme, ROUND));
        expect(g, `${width}`).toEqual(templates.slice(1).map(() => STACK_GAP));
      }
    }
  });

  it("show the cards around the selected one when the panel is too short, and say which", () => {
    const lines = renderChooser(templates, 3, 80, theme, ROUND, 16);
    expect(lines.length).toBeLessThanOrEqual(16);
    const text = lines.join("\n");
    expect(text).toContain(`4  ${templates[3]?.label}`);
    expect(text).toMatch(/\d-4 of 4 · /);
    expect(gaps(lines).every((g) => g === STACK_GAP)).toBe(true);
  });

  it("shorten the key hint to one that fits instead of cutting it", () => {
    const hint = renderChooser(templates, 0, 46, theme, ROUND).at(-1);
    expect(hint).toBe("up/down · 1-4 · enter chooses · esc cancels");
  });
});
