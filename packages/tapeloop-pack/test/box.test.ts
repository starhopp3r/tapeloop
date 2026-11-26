// biome-ignore-all lint/suspicious/noControlCharactersInRegex: these tests match terminal escape sequences.
// The one box helper (extensions/ui/box.ts): exact widths and corners that always join lines.
// The snapshot shows the shapes; boxProblems() fails the test if any corner touches a space.
import { join } from "node:path";
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { describe, expect, it } from "vitest";
import {
  ASCII_FRAME,
  box,
  boxNeed,
  type Frame,
  frameChars,
  MIN_BOX_WIDTH,
  ROUND,
  SQUARE,
} from "../extensions/ui/box.ts";
import { boxProblems, cells } from "./box-geometry.ts";

const DIM = (s: string) => `\x1b[2m${s}\x1b[22m`;
const ACCENT = (s: string) => `\x1b[36m${s}\x1b[39m`;
const LONG = "Dashboard · a project title far too long for any box it is drawn in";
const WIDE = "芯片 Chip 设计 · 天";
const ROWS = ["", `plain row`, ACCENT("coloured row"), "宽字符行 wide row", "", "x".repeat(200)];

const CASES: { title: string; hint: string; rows: string[] }[] = [
  { title: "Dashboard", hint: "esc close", rows: ROWS },
  { title: LONG, hint: "↑↓ stage · enter detail · esc close", rows: ROWS },
  { title: WIDE, hint: "天 1x1", rows: ROWS },
  { title: "", hint: "", rows: ["", "", ""] },
  { title: "No hint", hint: "", rows: [] },
];
const WIDTHS = [MIN_BOX_WIDTH, 9, 10, 12, 16, 24, 40, 60, 100];

function draw(frame: Frame, width: number, c: (typeof CASES)[number]): string[] {
  return box({ frame, width, ...c, border: DIM, titleStyle: ACCENT });
}

describe("box()", () => {
  it("matches its snapshot, round and square, at widths from the narrowest", async () => {
    const out: string[] = [];
    for (const [name, frame] of [
      ["round", ROUND],
      ["square", SQUARE],
    ] as const) {
      for (const c of CASES) {
        for (const w of WIDTHS) {
          const lines = draw(frame, w, c);
          out.push(
            `=== ${name} · ${w} columns · title ${JSON.stringify(c.title)} · hint ${JSON.stringify(c.hint)}`,
          );
          out.push(...lines.map((l) => `|${stripTerminalSequences(l)}|`));
          expect(boxProblems(lines), out.slice(-lines.length - 1).join("\n")).toEqual([]);
        }
      }
    }
    await expect(`${out.join("\n")}\n`).toMatchFileSnapshot(
      join("__snapshots__", "box", "boxes.txt"),
    );
  });

  it("makes every row exactly the width, at every width up to 160, with any title and hint", () => {
    for (const frame of [ROUND, SQUARE, ASCII_FRAME]) {
      for (const c of CASES) {
        for (let w = MIN_BOX_WIDTH; w <= 160; w++) {
          const lines = draw(frame, w, c);
          for (const l of lines) expect(visibleWidth(l), `${w}: ${l}`).toBe(w);
          if (frame !== ASCII_FRAME) expect(boxProblems(lines)).toEqual([]);
        }
      }
    }
  });

  it("puts a line and a space between each corner and the title or hint", () => {
    const [top, ...rest] = draw(ROUND, 40, CASES[0] as (typeof CASES)[number]).map(
      stripTerminalSequences,
    );
    expect(top).toBe("╭─ Dashboard ────────────── esc close ─╮");
    expect(rest.at(-1)).toBe(`╰${"─".repeat(38)}╯`);
    expect(rest[0]).toBe(`│${" ".repeat(38)}│`);
  });

  it("shortens a long title with an ellipsis and drops the hint before the title", () => {
    const top = stripTerminalSequences(
      draw(ROUND, 30, CASES[1] as (typeof CASES)[number])[0] ?? "",
    );
    expect(top).toBe("╭─ Dashboard · a project t… ─╮");
  });

  it("shows the first hint alternative that fits beside the title", () => {
    const top = (w: number) =>
      stripTerminalSequences(
        box({
          frame: ROUND,
          width: w,
          title: "Dashboard",
          hint: ["↑↓ stage · esc close", "esc close"],
          rows: [],
          border: DIM,
        })[0] ?? "",
      );
    expect(top(40)).toBe("╭─ Dashboard ─── ↑↓ stage · esc close ─╮");
    expect(top(30)).toBe("╭─ Dashboard ──── esc close ─╮");
    expect(top(20)).toBe("╭─ Dashboard ──────╮");
  });

  it("counts a wide character as two columns", () => {
    // The title is 19 columns and the hint 6: they fit together from 34 columns.
    const at = (w: number) =>
      stripTerminalSequences(draw(ROUND, w, CASES[2] as (typeof CASES)[number])[0] ?? "");
    expect(at(34)).toBe("╭─ 芯片 Chip 设计 · 天 ─ 天 1x1 ─╮");
    expect(cells(at(34))).toHaveLength(34);
    expect(at(33)).toBe("╭─ 芯片 Chip 设计 · 天 ─────────╮");
    // Cut inside a wide character: the ellipsis takes its place and the line fills the rest.
    expect(at(14)).toBe("╭─ 芯片 Ch… ─╮");
    expect(cells(at(13))).toHaveLength(13);
  });

  it("colours the whole border, corners included, with the border colour", () => {
    const lines = draw(ROUND, 30, CASES[0] as (typeof CASES)[number]);
    const uncoloured = lines.map((l) =>
      l
        .replace(/\x1b\[2m[^\x1b]*\x1b\[22m/g, "")
        .replace(/\x1b\[36m[^\x1b]*\x1b\[39m/g, "")
        .replace(/\x1b\[[0-9;]*m/g, ""),
    );
    for (const l of uncoloured) expect(l).not.toMatch(/[╭╮╰╯─│]/);
  });

  it("draws no border below the narrowest width", () => {
    const lines = box({
      frame: ROUND,
      width: MIN_BOX_WIDTH - 1,
      title: "Dashboard",
      rows: ["row"],
      border: DIM,
    });
    expect(lines.join("")).not.toMatch(/[╭╮╰╯│]/);
    for (const l of lines) expect(visibleWidth(l)).toBeLessThanOrEqual(MIN_BOX_WIDTH - 1);
  });

  it("keeps a title on one line", () => {
    const top =
      box({ frame: ROUND, width: 30, title: "two\nlines", rows: [], border: DIM })[0] ?? "";
    expect(stripTerminalSequences(top)).toBe("╭─ two lines ────────────────╮");
  });
});

describe("the checker itself", () => {
  it("finds a corner next to a space, a crooked side and a short row", () => {
    expect(boxProblems(["╭ Title ─╮", "│      │", "╰──────╯"]).join("\n")).toMatch(/top-left/);
    expect(boxProblems(["╭─ Title ╮", "│        │", "╰────────╯"]).join("\n")).toMatch(/top-right/);
    expect(boxProblems(["╭─ T ─╮", "│     │", "│    │", "╰─────╯"]).join("\n")).toMatch(/side/);
    expect(boxProblems(["╭─ T ─╮", "│     │", "╰ ────╯"]).join("\n")).toMatch(/bottom/);
    expect(boxProblems(["╭─ T ─╮", "│     │", "╰─────╯"])).toEqual([]);
  });
});

describe("boxNeed()", () => {
  it("is the narrowest width that shows the title, the first hint and every row uncut", () => {
    for (const [title, hint, rows] of [
      ["Dashboard", ["esc close · more keys", "esc"], ["a row", "a longer row here"]],
      ["芯片 Chip", "esc close", ["x"]],
      ["Pins", "", ["one", "a row much longer than the title and hint together"]],
    ] as const) {
      const need = boxNeed(title, hint, rows);
      const first = typeof hint === "string" ? hint : hint?.[0];
      const at = box({ frame: ROUND, width: need, title, hint, rows, border: (s) => s });
      const text = at.join("\n");
      expect(text).toContain(title);
      if (first) expect(text).toContain(first);
      for (const r of rows) expect(text).toContain(r);
      const below = box({ frame: ROUND, width: need - 1, title, hint, rows, border: (s) => s });
      const cut = below.join("\n");
      expect(
        !cut.includes(title) ||
          (first !== undefined && !cut.includes(first)) ||
          rows.some((r) => !cut.includes(r)),
      ).toBe(true);
    }
  });
});

describe("frameChars()", () => {
  it("is round by default, square when asked, and ASCII with the ASCII glyph set", () => {
    expect(frameChars({ glyphs: "unicode" })).toBe(ROUND);
    expect(frameChars({ glyphs: "unicode", corners: "square" })).toBe(SQUARE);
    expect(frameChars({ glyphs: "ascii", corners: "square" })).toBe(ASCII_FRAME);
    expect(ASCII_FRAME).toEqual({ tl: "+", tr: "+", bl: "+", br: "+", h: "-", v: "|" });
  });
});
