// /chip-art's panel (ADR 0013 and ADR 0006, Amendments, 2026-12-02): one frame, the same on every
// step, at every size; Enter on, Esc back, ? help, Tab between the picture and the settings; the
// whole flow with the arrows, Tab, Enter and Esc alone; the words (complete phrases, the help in its
// rows); the Style step's four previews worked out once and kept, their choice the sheet's file; the
// Place step's art moved by its placement alone, held keys never queuing; Apply's summary and one
// action; one ground colour; whole pixels or averages; the timing switch; every setting reachable.
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Worker } from "node:worker_threads";
import { stripTerminalSequences } from "@earendil-works/pi-tui";
import {
  type ArtPdk,
  type ArtShapes,
  ArtWorker,
  artGds,
  artLef,
  CONVERSION_FIELDS,
  DIACRITICS,
  decodePng,
  encodePng,
  loadArtData,
  loadTemplates,
  MAX_PLACEHOLDER_CELLS,
  PLACEMENT_FIELDS,
  pngText,
  type Raster,
  readAppliedArt,
  STYLES,
  shapesOf,
  squarePalette,
  stylePreviews,
  toolDirs,
  writeComparisonSheet,
} from "@tapeloop/shared";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { illustration } from "../../shared/test/art-pictures.ts";
import { createdFixture, isolateGit, tempDir } from "../../shared/test/helpers.ts";
import { artTiming } from "../extensions/ui/art-timing.ts";
import { styleTiles } from "../extensions/ui/chip-art.ts";
import { findArtLyp, rememberCheckImage } from "../extensions/ui/chip-art-command.ts";
import {
  artGeometry,
  CHIP_ART_SIZING,
  COLUMN_WIDTH,
  HELP_ROWS,
  HELP_WIDTH,
  wrapAtSlash,
} from "../extensions/ui/chip-art-frame.ts";
import { ART_STEPS, type ArtStep, artInfo, hintForms } from "../extensions/ui/chip-art-panel.ts";
import { ink } from "../extensions/ui/ink.ts";
import { hostComponent, hostOverlayOptions, panelBox } from "../extensions/ui/panel-host.ts";
import { loadTheme } from "../extensions/ui/themes.ts";
import { artPanel, closeArtPanels, testRaster } from "./chip-art-helpers.ts";

const dark = loadTheme("tapeloop-dark") as never;
const caps = { color: "truecolor", glyphs: "unicode", corners: "round" } as never;
const k = () => ink(dark, caps);
// The panel's squares and pictures are made in worker threads: real work, measured on 2026-12-05.
// The heaviest tests on the default 5 s budget took 1.1 to 1.6 s at load 50; under 32 spinning
// threads (load 120 to 140) 4.1 to 5.5 s, two of them past 5 s; under 64 (load 120 to 160) up to
// 7.6 s; on the throttled CPU of that morning (load 137, the kernel's power budget at 2 to 3 W)
// thirteen passed 5 s. 30 s is four times the slowest measured.
vi.setConfig({ testTimeout: 30_000 });
const tmp = tempDir("tapeloop-chip-art-");
let restore: () => void;
beforeAll(() => {
  restore = isolateGit(tmp.path);
});
afterEach(closeArtPanels);
afterAll(() => {
  restore();
  tmp.cleanup();
});

const UP = "\x1b[A";
const DOWN = "\x1b[B";
const RIGHT = "\x1b[C";
const LEFT = "\x1b[D";
const SHIFT_RIGHT = "\x1b[1;2C";
const ENTER = "\r";
const ESC = "\x1b";
const TAB = "\t";
/** Only these keys drive the whole flow. */
const FLOW_KEYS = new Set([UP, DOWN, LEFT, RIGHT, ENTER, ESC, TAB]);

const screen = (
  panel: { render(b: { width: number; height: number }): readonly string[] },
  columns = 160,
  rows = 50,
) => {
  const tui = { terminal: { columns, rows }, requestRender() {} };
  const host = hostComponent("chip-art", CHIP_ART_SIZING, panel as never, tui, dark, caps);
  const o = hostOverlayOptions(CHIP_ART_SIZING, () => tui)();
  return host
    .render(o.width)
    .map((l) => stripTerminalSequences(l))
    .join("\n");
};
const wait = (ms = 20) => new Promise((r) => setTimeout(r, ms));
/**
 * Waits until `ok` holds, and fails saying `what` when it does not within `ms`: for what the panel
 * does in its own time (a file written, a run started), where a fixed pause guessed the CPU's speed.
 */
async function until(ok: () => boolean, what: string, ms = 30_000): Promise<void> {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) throw new Error(`${what}: not within ${ms / 1000} s`);
    await wait(10);
  }
}
const flat = (s: string) =>
  s
    .replace(/[▌▐]/g, " ")
    .replace(/\s*│\s*/g, " ")
    .replace(/\s+/g, " ");
type Panel = ReturnType<typeof artPanel>["c"];
const press = (c: Panel, keys: readonly string[]) => {
  for (const key of keys) c.handleInput(key);
};
/** Moves the cursor of the current step's list (or an overlay's) to a row. */
const toRow = (c: Panel, id: string) => {
  for (let i = 0; i < 40 && c.cursorRow !== id; i++) c.handleInput(UP);
  for (let i = 0; i < 40 && c.cursorRow !== id; i++) c.handleInput(DOWN);
  if (c.cursorRow !== id)
    throw new Error(
      `could not reach ${id} in ${c.step}: ${c
        .rows()
        .map((r) => r.id)
        .join(", ")}`,
    );
};

/** The pictures transmitted to the terminal (Kitty, a=T or a=t), decoded, in order. */
function sentPictures(written: string[]) {
  const out: ReturnType<typeof decodePng>[] = [];
  let cur = "";
  // biome-ignore lint/suspicious/noControlCharactersInRegex: escape sequences.
  for (const m of written.join("").matchAll(/\x1b_G([^;\x1b]*);([^\x1b]*)\x1b\\/g)) {
    const keys = Object.fromEntries((m[1] ?? "").split(",").map((kv) => kv.split("=")));
    if (keys.a === "T" || keys.a === "t") cur = m[2] ?? "";
    else if (keys.m !== undefined) cur += m[2] ?? "";
    if (keys.m === "0" || ((keys.a === "T" || keys.a === "t") && keys.m !== "1")) {
      out.push(decodePng(Buffer.from(cur, "base64")));
      cur = "";
    }
  }
  return out;
}
/** How many pictures, and how many placements, were written. */
const counts = (written: string[]) => {
  const all = written.join("");
  return {
    // biome-ignore lint/suspicious/noControlCharactersInRegex: escape sequences.
    pictures: (all.match(/\x1b_Ga=[Tt],/g) ?? []).length,
    // biome-ignore lint/suspicious/noControlCharactersInRegex: escape sequences.
    moves: (all.match(/\x1b_Ga=p,i=\d+,p=7,/g) ?? []).length,
  };
};
/** Opens a picture through the path field and waits for its pictures. */
async function openPicture(c: Panel, path = "/x/k.png") {
  for (const ch of path) c.handleInput(ch);
  c.handleInput(ENTER);
  await wait();
  await c.idle();
}

const decodeOf =
  (raster: Raster, text: Record<string, string> = {}) =>
  async () => ({
    ok: true as const,
    raster,
    sha256: "d".repeat(64),
    format: "PNG",
    original: [raster.width, raster.height] as [number, number],
    reduced: 1,
    text,
  });

/** A project folder with a picture in it, so the Picture step lists it. */
function projectWithPicture(name: string): string {
  const dir = createdFixture("sky", join(tmp.path, name));
  writeFileSync(
    join(dir, "drawing.png"),
    encodePng({ width: 1, height: 1, data: new Uint8Array([0, 0, 0, 255]) }),
  );
  return dir;
}

/** A bare letter in a hint: a single letter that is not the article. */
function bareLetters(hint: string): string[] {
  const out: string[] = [];
  for (const part of hint.split(" · ")) {
    const t = part.trim().split(/\s+/);
    t.forEach((tok, i) => {
      if (!/^[A-Za-z]$/.test(tok)) return;
      if (tok === "a" && i > 0) return;
      out.push(part);
    });
  }
  return out;
}

/**
 * The wording rule (the owner's item 23): a complete phrase, no dangling punctuation, no bare
 * letter, no "…" (except an action that opens a field, as "Choose another picture…").
 */
function wordingProblems(text: string, where: string, allowEllipsis = false): string[] {
  const out: string[] = [];
  const t = text.trim();
  if (t === "") return out;
  if (!allowEllipsis && t.includes("…")) out.push(`${where}: "…" in "${t}"`);
  if (/[,:;·(\-–—]$/.test(t)) out.push(`${where}: ends with punctuation: "${t}"`);
  if (/\s[,.;:]/.test(t)) out.push(`${where}: a space before punctuation: "${t}"`);
  if (/ {2,}/.test(t)) out.push(`${where}: two spaces: "${t}"`);
  if (/\(\s*\)|\[\s*\]/.test(t)) out.push(`${where}: empty brackets: "${t}"`);
  if (/(^|\s)(undefined|NaN|null)(\s|$|[.,])/.test(t)) out.push(`${where}: "${t}"`);
  for (const tok of t.split(/\s+/))
    if (/^[A-Za-z]$/.test(tok) && !["a", "A", "I"].includes(tok))
      out.push(`${where}: a bare letter in "${t}"`);
  return out;
}

/** Kitty's placeholder diacritics: a cell's row and column numbers, not characters of their own. */
const DIACRITIC_SET = new Set<number>(DIACRITICS);
/** A rendered row as one character per cell (placeholder cells' diacritics removed). */
const cellsOf = (line: string) =>
  [...stripTerminalSequences(line)].filter((ch) => !DIACRITIC_SET.has(ch.codePointAt(0) ?? 0));

interface Rects {
  box: [number, number, number, number];
  rule: number;
  column: number;
  caption: number;
  status: number;
  keys: number;
}
/** The frame's rectangles in a rendered panel. */
function rectsOf(lines: readonly string[]): Rects | undefined {
  const rows = lines.map(cellsOf);
  const y0 = rows.findIndex((r) => r.slice(0, 10).includes("┌"));
  if (y0 < 0) return undefined;
  const x0 = (rows[y0] ?? []).indexOf("┌");
  const x1 = (rows[y0] ?? []).indexOf("┐", x0);
  let y1 = y0 + 1;
  while (y1 < rows.length && rows[y1]?.[x0] !== "└") y1++;
  const column = x1 + 1 + 3;
  const rule = rows.findIndex(
    (r) => r.slice(column + 1, column + COLUMN_WIDTH - 1).join("") === "─".repeat(COLUMN_WIDTH - 2),
  );
  const bottom = rows.findIndex((r, i) => i > y1 && r.includes("╰"));
  return { box: [x0, y0, x1, y1], rule, column, caption: y1 + 1, status: y1 + 3, keys: bottom - 1 };
}
const text = (lines: readonly string[], y: number) =>
  cellsOf(lines[y] ?? "")
    .join("")
    .replace(/[│\s]+$/, "")
    .replace(/^\s*│\s*/, "")
    .trim();
/** The column's rows with a label and a value: every value ends in one column. */
function misaligned(lines: readonly string[], r: Rects): string[] {
  const bad: string[] = [];
  for (let y = r.box[1] + 1; y < r.rule; y++) {
    const row = cellsOf(lines[y] ?? "")
      .slice(r.column, r.column + COLUMN_WIDTH)
      .join("")
      .replace(/[▌▐]/g, " ");
    const m = /^ {2}(\S.*?\S|\S)( {2,})(\S.*?)( ›)?\s*$/.exec(row);
    if (!m) continue;
    const end = (m[1]?.length ?? 0) + 2 + (m[2]?.length ?? 0) + (m[3]?.length ?? 0) - 1;
    if (end !== COLUMN_WIDTH - 5) bad.push(`"${row}" ends at ${end}`);
  }
  return bad;
}
const render = (c: Panel, w = 160, h = 50) => c.render({ width: w - 2, height: h - 2 });

describe("one frame, the same on every step", () => {
  it("the picture box, the column, the rule and the help, the caption, the status lines and the keys stay in place on every step and at every size; values line up", async () => {
    const { c } = artPanel({ root: tmp.path, decode: decodeOf(illustration()) }, k);
    await openPicture(c);
    for (const [w, h] of [
      [160, 50],
      [120, 40],
      [100, 32],
      [80, 26],
    ] as const) {
      const seen: [ArtStep, Rects][] = [];
      press(c, [ESC, ESC, ESC, ESC]);
      for (const st of ART_STEPS) {
        if (st.id !== "picture") press(c, [ENTER]);
        expect(c.step).toBe(st.id);
        const lines = render(c, w, h);
        const r = rectsOf(lines);
        expect(r, `${st.id} at ${w}×${h}`).toBeDefined();
        if (!r) continue;
        expect(r.rule, `${st.id}: the rule above the help`).toBe(r.box[3] - HELP_ROWS);
        expect(misaligned(lines, r), `${st.id} at ${w}×${h}`).toEqual([]);
        expect(text(lines, r.keys)).toMatch(/\? help/);
        seen.push([st.id, r]);
      }
      for (const [st, r] of seen) expect(r, `${st} at ${w}×${h}`).toEqual(seen[0]?.[1]);
    }
  });

  it("the title's right side is the PDK and the layer on every step; one blank row under the step bar", async () => {
    const { c } = artPanel({ root: tmp.path, decode: decodeOf(illustration()) }, k);
    await openPicture(c);
    for (const st of ART_STEPS) {
      if (st.id !== "picture") press(c, [ENTER]);
      const lines = render(c).map((l) => stripTerminalSequences(l));
      expect(lines[1]).toMatch(/─ sky130A · met4 ─╮/);
      const bar = lines.findIndex((l) => /[●○] 1 Picture/.test(l));
      expect(lines[bar + 1]?.replace(/[│\s]/g, "")).toBe("");
      expect(lines[bar + 2]).toMatch(/┌/);
    }
  });

  it("Enter goes on, Esc goes back, going back never loses a setting", async () => {
    const { c } = artPanel({ root: tmp.path, decode: decodeOf(illustration()) }, k);
    await openPicture(c);
    expect(c.cursorRow).toBe("use");
    press(c, [ENTER, ENTER]);
    expect(c.step).toBe("adjust");
    press(c, [RIGHT]);
    const t = c.work?.conversion.threshold;
    press(c, [ESC, ESC]);
    expect(c.step).toBe("picture");
    press(c, [ENTER, ENTER]);
    expect(c.step).toBe("adjust");
    expect(c.work?.conversion.threshold).toBe(t);
    press(c, [ENTER]);
    expect([c.step, c.focus]).toEqual(["place", "picture"]);
    press(c, [ENTER]);
    expect(c.step).toBe("apply");
    press(c, [ESC, ESC, ESC, ESC]);
    expect(c.step).toBe("picture");
  });

  it("the whole flow with the arrows, Tab, Enter and Esc alone: a picture the project has, a style, adjusted, placed, written", async () => {
    const dir = projectWithPicture("flow");
    const { c } = artPanel({ root: dir, decode: decodeOf(illustration()) }, k);
    const sent: string[] = [];
    const go = async (...ks: string[]) => {
      for (const x of ks) {
        sent.push(x);
        c.handleInput(x);
      }
      await wait();
      await c.idle();
    };
    await go(ENTER, DOWN, ENTER);
    expect(c.work?.imageName).toBe("drawing.png");
    await go(ENTER, RIGHT, DOWN, TAB, TAB, ENTER);
    expect(c.step).toBe("adjust");
    await go(RIGHT, ENTER, LEFT, TAB, DOWN, TAB, ENTER);
    expect([c.step, c.cursorRow]).toEqual(["apply", "write"]);
    await go(ENTER);
    expect(c.overlay).toBe("message");
    expect(existsSync(join(dir, "macros/tt_um_example_art.gds"))).toBe(true);
    for (const x of sent) expect(FLOW_KEYS.has(x), JSON.stringify(x)).toBe(true);
  }, 60_000);

  it("the hints name choose, change, Tab, next, back and help; never a bare letter; ? is help on every step", async () => {
    const { c } = artPanel({ root: tmp.path, decode: decodeOf(illustration()) }, k);
    const hints: string[] = [];
    const note = () => hints.push(...c.hints());
    note();
    await openPicture(c);
    note();
    press(c, [ENTER]);
    note();
    expect(c.hints()[0]).toMatch(
      /←↑↓→ choose a style · tab settings · enter next · esc back · \? help/,
    );
    press(c, [TAB]);
    note();
    press(c, [TAB, ENTER]);
    note();
    expect(c.hints()[0]).toMatch(/↑↓ choose · ←→ change · enter next · esc back · \? help/);
    press(c, [ENTER]);
    expect(c.hints()[0]).toMatch(
      /arrows move the art · tab settings · enter next · esc back · \? help/,
    );
    press(c, [TAB]);
    note();
    expect(c.hints()[0]).toMatch(/tab picture/);
    press(c, [TAB, ENTER]);
    note();
    expect(c.hints()[0]).toMatch(/enter write · esc back · \? help/);
    for (const h of hints) {
      expect(bareLetters(stripTerminalSequences(h)), h).toEqual([]);
      expect(stripTerminalSequences(h)).toMatch(/\? help|esc/);
    }
    for (const st of ["picture", "style", "adjust", "place", "apply"] as ArtStep[])
      for (const focus of ["picture", "column"] as const)
        expect(hintForms({ step: st, focus })[0]).toMatch(/\? help/);
  });
});

describe("the words", () => {
  it("every label, value, help line, caption and status line is a complete phrase: no dangling punctuation, no bare letter, no …; the help fits its rows", async () => {
    const problems: string[] = [];
    const check = (c: Panel, at: string) => {
      for (const st of ["picture", "style", "adjust", "place", "apply"] as ArtStep[])
        for (const r of c.rows(st)) {
          problems.push(...wordingProblems(r.label, `${at} ${st} label`, r.id === "choose"));
          for (const v of r.value ?? [])
            problems.push(...wordingProblems(v, `${at} ${st} ${r.id} value`));
          if (r.second) problems.push(...wordingProblems(r.second, `${at} ${st} ${r.id} second`));
          for (const h of r.help) {
            problems.push(...wordingProblems(h, `${at} ${st} ${r.id} help`));
            if (!/[.?!]$/.test(h))
              problems.push(`${at} ${st} ${r.id} help is not a sentence: "${h}"`);
          }
          const helpLines = r.help.flatMap((h) => wrapAtSlash(h, HELP_WIDTH));
          if (helpLines.length > HELP_ROWS)
            problems.push(
              `${at} ${st} ${r.id}: help takes ${helpLines.length} rows: ${r.help.join(" ")}`,
            );
        }
      for (const [w, h] of [
        [160, 50],
        [90, 30],
      ] as const) {
        const lines = render(c, w, h);
        const r = rectsOf(lines);
        if (!r) continue;
        // The caption on Adjust is two captions, each under its half.
        for (const y of [r.caption, r.status, r.status + 1, r.keys])
          for (const part of text(lines, y).split(/ {2,}/))
            problems.push(...wordingProblems(part, `${at} ${c.step} at ${w}: row ${y}`));
        for (let y = r.rule + 1; y <= r.box[3]; y++) {
          const row = cellsOf(lines[y] ?? "")
            .slice(r.column, r.column + COLUMN_WIDTH)
            .join("")
            .trim();
          if (row.includes("…")) problems.push(`${at} ${c.step}: help cut: "${row}"`);
        }
      }
    };
    for (const [name, raster] of [
      ["a drawing", illustration()],
      ["pixel art", testRaster()],
    ] as const) {
      const { c } = artPanel({ root: tmp.path, decode: decodeOf(raster) }, k);
      check(c, `${name}, none yet`);
      await openPicture(c);
      for (const st of ART_STEPS) {
        if (st.id !== "picture") press(c, [ENTER]);
        await c.idle();
        check(c, name);
      }
      // Outside the free space, a number typed wrong, the changes, the help.
      press(c, [ESC]);
      for (let i = 0; i < 40; i++) c.handleInput(SHIFT_RIGHT);
      await c.idle();
      check(c, `${name}, outside`);
      press(c, [TAB, DOWN, DOWN, DOWN, DOWN, "9", "9", "9", "9", ENTER]);
      check(c, `${name}, a wrong number`);
      press(c, [ESC, TAB, ENTER]);
      check(c, `${name}, apply when outside`);
    }
    expect(problems.slice(0, 12)).toEqual([]);
  }, 60_000);
});

describe("Picture", () => {
  it("shows the picture's file and size, Use this picture, Choose another picture…, a blank sheet and removal; no fit or quality message", async () => {
    const { c } = artPanel(
      { root: tmp.path, decode: decodeOf(illustration()), initial: true, applied: true },
      k,
    );
    press(c, [ESC, ESC, ESC]);
    expect(c.step).toBe("picture");
    expect(c.rows().map((r) => r.id)).toEqual([
      "file",
      "size",
      "gap",
      "use",
      "choose",
      "blank-sheet",
      "remove",
    ]);
    const s = flat(screen(c));
    expect(s).toMatch(/PICTURE File logo\.png Size 32 × 24 px/);
    expect(s).toMatch(
      /Use this picture.*Choose another picture….*Save a blank sheet to draw on.*Remove the art from this project/,
    );
    expect(s).not.toMatch(/Fits|free space\.|Good:|Fair:|Poor:/);
    toRow(c, "choose");
    c.handleInput(ENTER);
    expect(c.pathField).toBeDefined();
    expect(c.hints()[0]).toMatch(/type or drop a path/);
    c.handleInput(ESC);
    expect(c.pathField).toBeUndefined();
  });

  it("a path typed or dropped opens the field; a path that does not exist says why in the help", () => {
    const { c } = artPanel({ root: tmp.path }, k);
    for (const ch of "/nowhere/x.png") c.handleInput(ch);
    expect(c.pathField?.text).toBe("/nowhere/x.png");
    c.handleInput(ENTER);
    expect(flat(screen(c))).toMatch(/nowhere|not found|No such|does not exist/i);
  });
});

describe("Style", () => {
  it("the four previews are worked out once, in the background, and kept: choosing one sends no picture", async () => {
    const written: string[] = [];
    const { c } = artPanel(
      {
        root: tmp.path,
        decode: decodeOf(illustration()),
        tui: { columns: 160, rows: 50, written },
      },
      k,
    );
    await openPicture(c);
    await wait(500);
    await c.idle();
    expect(c.step).toBe("picture");
    expect(c.previews?.length).toBe(4);
    press(c, [ENTER]);
    await c.idle();
    const before = counts(written).pictures;
    const start = c.styleSel;
    press(c, [RIGHT, DOWN, LEFT, UP]);
    expect(c.styleSel).toBe(start);
    press(c, [RIGHT]);
    expect(c.styleSel).toBe(start % 2 === 0 ? start + 1 : start - 1);
    await c.idle();
    expect(counts(written).pictures).toBe(before);
  });

  it("two by two, each caption directly under its preview, the chosen one in a bright frame; the column describes the chosen style only", async () => {
    const { c } = artPanel({ root: tmp.path, decode: decodeOf(illustration()) }, k);
    await openPicture(c);
    press(c, [ENTER]);
    await c.idle();
    const lines = render(c);
    const rows = lines.map(cellsOf);
    const frames: [number, number][] = [];
    // A preview's corner is inside the picture box, right of its own side.
    const left = rectsOf(lines)?.box[0] ?? 99;
    for (const [y, r] of rows.entries())
      for (const [x, ch] of r.entries())
        if ((ch === "└" || ch === "╚") && x > left) frames.push([x, y]);
    expect(frames.length, JSON.stringify(frames)).toBe(4);
    for (const [x, y] of frames) {
      const under = (rows[y + 1] ?? [])
        .slice(x + 1, x + 40)
        .join("")
        .trim();
      expect(
        STYLES.some((s) => under.startsWith(s.name)),
        `under ${x},${y}: ${under}`,
      ).toBe(true);
    }
    expect(rows.some((r) => r.includes("╔"))).toBe(true);
    const s = flat(stripTerminalSequences(lines.join("\n")));
    const shown = STYLES[c.styleSel]?.name ?? "";
    expect(s).toContain("STYLE");
    expect(c.rows()[0]?.label).toBe(shown);
    expect(s).toMatch(/Quality (Good|Fair|Poor)/);
    expect(c.rows().filter((r) => STYLES.some((x) => x.name === r.label))).toHaveLength(1);
    expect(s).toContain(STYLES[c.styleSel]?.what.slice(0, 20) ?? "");
  });

  it("a style chosen in the panel writes exactly the sheet's file: Shaded keeps no lines", async () => {
    const pic = illustration();
    for (const [i, st] of STYLES.entries()) {
      const { c, session } = artPanel({ root: tmp.path, decode: decodeOf(pic) }, k);
      await openPicture(c, "/x/krishna.png");
      press(c, [ENTER]);
      await c.idle();
      while (c.styleSel !== i) c.handleInput(c.styleSel % 2 === i % 2 ? DOWN : RIGHT);
      c.handleInput(ENTER);
      expect(c.work?.conversion.style).toBe(st.id);
      const m = {
        raster: pic,
        conversion: c.work?.conversion as never,
        placement: c.work?.placement as never,
        pdk: session.pdk,
        ...(session.space ? { space: session.space } : {}),
        gridNm: 5,
      };
      const sheet = writeComparisonSheet(
        join(tmp.path, `sheet-${st.id}`),
        m,
        c.work?.kind as never,
        "dark",
        {
          pictureName: "p.png",
          pdkName: "sky130A",
        },
      );
      const panelFile = artGds("c", c.shapes as never, session.pdk);
      expect(panelFile.equals(artGds("c", sheet.previews[i]?.shapes as never, session.pdk))).toBe(
        true,
      );
      if (st.id === "shaded") expect(c.work?.conversion.keepLines).toBeUndefined();
    }
  }, 60_000);

  it("t steps the style; d switches Shaded (clustered dots) on and off with its defaults", async () => {
    const { c } = artPanel({ root: tmp.path, decode: decodeOf(illustration()) }, k);
    await openPicture(c);
    press(c, [ENTER, ENTER]);
    c.handleInput("d");
    expect(c.work?.conversion).toMatchObject({
      style: "shaded",
      halftone: "clustered",
      threshold: 128,
    });
    expect(c.work?.conversion.keepLines).toBeUndefined();
    c.handleInput("t");
    expect(c.step).toBe("style");
  });

  it("two by two when there is room; one at a time when not", () => {
    expect(styleTiles(100, 30).mode).toBe("grid");
    expect(styleTiles(100, 30).tiles).toHaveLength(4);
    expect(styleTiles(30, 9).mode).toBe("one");
  });

  it("Tab to the column: Save a comparison sheet writes the four styles side by side", async () => {
    const root = join(tmp.path, "sheet-row");
    mkdirSync(root, { recursive: true });
    const { c } = artPanel({ root, decode: decodeOf(illustration()) }, k);
    await openPicture(c);
    press(c, [ENTER, TAB]);
    expect(c.cursorRow).toBe("sheet");
    c.handleInput(ENTER);
    await until(() => /Saved/.test(flat(screen(c, 200, 60))), "the sheet saved");
    const saved = flat(screen(c, 200, 60)).match(
      /Saved (?:the comparison sheet: )?(\S+index\.html)/,
    )?.[1];
    expect(saved).toBeDefined();
    const page = readFileSync(join(root, saved as string), "utf8");
    for (const st of STYLES) expect(page).toContain(st.name.replace(/&/g, "&amp;"));
  });
});

describe("Adjust", () => {
  it("shows the settings that apply, with plain values; line weight reads thinner, normal or heavier; numbers can be typed", async () => {
    const { c } = artPanel(
      { root: tmp.path, initial: true, conversion: { keepLines: true, style: "outline" } },
      k,
    );
    press(c, [ESC]);
    expect(c.rows().map((r) => r.id)).toEqual([
      "threshold",
      "invert",
      "keepLines",
      "weight",
      "square",
      "pixel",
      "shade",
      "gap",
      "reset",
    ]);
    const s = flat(screen(c));
    expect(s).toMatch(
      /ADJUST · Outline Cut-off ‹ 128 › Metal is dark parts Keep lines on Line weight normal Square size 0\.49 µm \(whole\) Pixel art off Drawn as dark on light Reset to suggested/,
    );
    toRow(c, "weight");
    press(c, [LEFT]);
    expect(flat(screen(c))).toMatch(/Line weight ‹ thinner ›/);
    press(c, [RIGHT, RIGHT]);
    expect(flat(screen(c))).toMatch(/Line weight ‹ heavier ›/);
    toRow(c, "threshold");
    press(c, ["1", "5", "0", ENTER]);
    expect(c.work?.conversion.threshold).toBe(150);
    press(c, ["9", "9", "9", ENTER]);
    expect(flat(screen(c))).toMatch(/The cut-off must be from 0 to 255\./);
  });

  it("the square size steps on the grid and keeps the art inside the free space; shift jumps between the smallest and the whole square", async () => {
    const { c } = artPanel({ root: tmp.path, initial: true }, k);
    press(c, [ESC]);
    toRow(c, "square");
    press(c, [SHIFT_RIGHT]);
    expect(c.work?.conversion.square).toBe(0.3);
    expect(c.placement?.okay).toBe(true);
    press(c, [RIGHT]);
    expect(c.work?.conversion.square).toBe(0.31);
    press(c, [SHIFT_RIGHT]);
    expect(c.work?.conversion.square).toBe(0.3);
  });

  it("Drawn as switches every picture between dark on light and bright on dark; reset goes back to the suggested settings", async () => {
    const written: string[] = [];
    const { c } = artPanel(
      { root: tmp.path, initial: true, tui: { columns: 160, rows: 50, written } },
      k,
    );
    press(c, [ESC]);
    await c.idle();
    toRow(c, "shade");
    press(c, [RIGHT]);
    expect(c.shade).toBe("bright");
    await c.idle();
    const last = sentPictures(written).at(-1);
    expect([last?.data[0], last?.data[1], last?.data[2]]).toEqual([
      ...squarePalette("bright").ground,
    ]);
    press(c, [LEFT]);
    toRow(c, "threshold");
    press(c, [RIGHT, RIGHT]);
    toRow(c, "reset");
    press(c, [ENTER]);
    expect(c.work?.conversion.threshold).not.toBe(130);
  });

  it("a changed setting: the text at once, the picture from the worker; held keys never queue, the newest wins", async () => {
    const written: string[] = [];
    const { c } = artPanel(
      { root: tmp.path, initial: true, tui: { columns: 160, rows: 50, written } },
      k,
    );
    press(c, [ESC]);
    await c.idle();
    const before = counts(written).pictures;
    for (let i = 0; i < 20; i++) {
      const t0 = performance.now();
      c.handleInput(RIGHT);
      expect(performance.now() - t0, "a key is answered at once").toBeLessThan(50);
      expect(flat(screen(c))).toContain(`‹ ${128 + i + 1} ›`);
    }
    await c.idle();
    const sent = counts(written).pictures - before;
    expect(sent).toBeLessThanOrEqual(3);
    expect(c.needs.every((n) => n.ready || n.slot === "left")).toBe(true);
    expect(c.work?.conversion.threshold).toBe(148);
  });
});

describe("Place", () => {
  it("the art starts inside the free space, a new picture or art left outside it", async () => {
    const { c } = artPanel({ root: tmp.path, decode: decodeOf(illustration()) }, k);
    await openPicture(c);
    expect(c.placement?.okay).toBe(true);
    const p = artPanel({ root: tmp.path, initial: true, placement: { y: -0.29 } }, k).c;
    expect(p.step).toBe("place");
    expect(p.placement?.okay).toBe(true);
    expect(flat(screen(p))).toMatch(/moved inside the free space/);
  });

  it("outside the free space: a whole sentence on what is wrong, one on which way to go", async () => {
    const { c } = artPanel({ root: tmp.path, initial: true }, k);
    for (let i = 0; i < 30; i++) c.handleInput(SHIFT_RIGHT);
    await c.idle();
    const st = c.placement;
    expect(st?.okay).toBe(false);
    expect(st?.status).toMatch(/^The art reaches [\d.]+ µm past the right of the free space\.$/);
    expect(st?.advice).toMatch(/^Move it left [\d.]+ µm in Place\.$/);
    expect(flat(screen(c))).toContain(st?.status ?? "x");
  });

  it("the arrows move the art: its placement is sent at once, never the picture behind it; the exact art follows", async () => {
    const written: string[] = [];
    const { c } = artPanel(
      { root: tmp.path, initial: true, tui: { columns: 160, rows: 50, written } },
      k,
    );
    await c.idle();
    await wait(50);
    await c.idle();
    const x0 = c.work?.placement.x;
    const before = counts(written);
    c.handleInput(LEFT);
    const now = counts(written);
    expect(now.moves).toBe(before.moves + 1);
    expect(now.pictures).toBe(before.pictures);
    expect(c.work?.placement.x).toBeLessThan(x0 ?? 0);
    await c.idle();
    const after = counts(written);
    expect(after.pictures).toBe(before.pictures + 1);
    expect(sentPictures(written).at(-1)?.data.length).toBeLessThan(4 * 160 * 10 * 44 * 20);
  });

  it("held arrows never queue: twenty moves send one placement each, and at most three art pictures", async () => {
    const written: string[] = [];
    const { c } = artPanel(
      { root: tmp.path, initial: true, tui: { columns: 160, rows: 50, written } },
      k,
    );
    await c.idle();
    await wait(50);
    await c.idle();
    const before = counts(written);
    for (let i = 0; i < 20; i++) c.handleInput(i % 2 ? LEFT : UP);
    const moved = counts(written);
    expect(moved.moves - before.moves).toBe(20);
    await c.idle();
    expect(counts(written).pictures - before.pictures).toBeLessThanOrEqual(3);
  });

  it("Tab gives the arrows to the settings and back; the active one's border is bright", async () => {
    const { c } = artPanel({ root: tmp.path, initial: true }, k);
    expect(c.focus).toBe("picture");
    c.handleInput(TAB);
    expect(c.focus).toBe("column");
    expect(c.cursorRow).toBe("size");
    press(c, [DOWN, RIGHT]);
    expect(c.work?.placement.angle).toBe(1);
    c.handleInput(TAB);
    expect(c.focus).toBe("picture");
  });

  it("size, angle, mirror, fit, the edges typed, and the view; letters do the same", async () => {
    const { c } = artPanel({ root: tmp.path, initial: true }, k);
    const cols = c.work?.placement.columns ?? 0;
    c.handleInput("]");
    expect(c.work?.placement.columns).toBe(cols + 1);
    c.handleInput("}");
    expect(c.work?.placement.columns).toBe(cols + 11);
    c.handleInput("{");
    c.handleInput("[");
    c.handleInput(".");
    expect(c.work?.placement.angle).toBe(1);
    c.handleInput(",");
    c.handleInput("m");
    expect(c.work?.placement.mirror).toBe(true);
    c.handleInput("m");
    c.handleInput("p");
    const fit = c.work?.placement.fit;
    expect(["gap", "whole"]).toContain(fit);
    c.handleInput("p");
    expect(c.work?.placement.fit).not.toBe(fit);
    c.handleInput("p");
    c.handleInput("v");
    expect(c.placeView).toBe("full");
    c.handleInput("v");
    c.handleInput("v");
    expect(c.placeView).toBe("faint");
    c.handleInput("e");
    expect(c.editing?.id).toBe("x");
    press(c, ["4", "0", ENTER]);
    expect(c.work?.placement.x).toBeCloseTo(40, 1);
    const s = flat(screen(c));
    expect(s).toMatch(
      /PLACE Size \d+ × \d+ squares [\d.]+ × [\d.]+ µm Angle 0° Mirror off Fit (whole free space|where you put it|largest gap) Left edge ‹? ?40\.00 µm ?›? Bottom edge [\d.]+ µm View art over the layout/,
    );
  });

  it("returning to a cached position before an in-flight worker finishes does not overwrite shapes with stale ones", async () => {
    const dir = createdFixture("sky", join(tmp.path, "stale-worker"));
    const { c } = artPanel({ root: dir, initial: true, target: { top: "tt_um_octocat_adder" } }, k);
    await c.idle();
    const x0 = c.work?.placement.x;
    const box0 = c.shapes?.box;
    expect(box0).toBeDefined();
    // Move away (starts worker job for B), then immediately return to cached A.
    c.handleInput(LEFT);
    expect(c.work?.placement.x).not.toBe(x0);
    c.handleInput(RIGHT);
    expect(c.work?.placement.x).toBe(x0);
    await c.idle();
    expect(c.shapes?.box).toEqual(box0);
  });

  it("moving the art completely off the visible chip settles cleanly and hides the old layer", async () => {
    const written: string[] = [];
    const { c } = artPanel(
      { root: tmp.path, initial: true, tui: { columns: 160, rows: 50, written } },
      k,
    );
    await c.idle();
    const before = written.length;
    // Move far right so the art covers zero pixels in the visible chip region.
    for (let i = 0; i < 40; i++) c.handleInput(SHIFT_RIGHT);
    await c.idle(3_000);
    expect(c.busy).toBe(false);
    // The layer placement must be hidden when the art covers no visible pixel.
    const after = written.slice(before).join("");
    expect(after).toMatch(/a=d,d=i,i=\d+,p=7/);
  });
});

describe("Apply", () => {
  it("a summary and one action: the files and the changes, Write the art; CI's picture said once; removal exactly", async () => {
    const dir = createdFixture("sky", join(tmp.path, "apply"));
    const before = ["src/config.json", "src/project.v", "test/Makefile"].map((f) =>
      readFileSync(join(dir, f), "utf8"),
    );
    const { c, server } = artPanel(
      { root: dir, initial: true, target: { top: "tt_um_octocat_adder" } },
      k,
    );
    await c.idle();
    press(c, [ENTER]);
    expect([c.step, c.cursorRow]).toEqual(["apply", "write"]);
    await c.idle();
    let s = flat(screen(c, 200, 60));
    expect(s).toMatch(
      /APPLY Picture logo\.png Style Brightness Size [\d.]+ × [\d.]+ µm Power lines clear \d+% Check not set up Keep a copy of the picture no/,
    );
    expect(s).toMatch(/See the \d+ files and the changes/);
    toRow(c, "changes");
    c.handleInput(ENTER);
    expect(c.overlay).toBe("diff");
    s = flat(screen(c, 160, 70));
    expect(s).toMatch(/new macros\/tt_um_example_art\.gds/);
    c.handleInput(ESC);
    toRow(c, "write");
    c.handleInput(ENTER);
    expect(c.overlay).toBe("message");
    s = flat(screen(c, 160, 60));
    expect(s).toMatch(/Applied\./);
    expect(s).toMatch(/will not show the art/);
    expect(existsSync(join(dir, "macros/tt_um_example_art.lef"))).toBe(true);
    const renders = server.calls.filter((x) => x.op === "render").length;
    expect(c.cursorRow).toBe("docs-picture");
    c.handleInput(ENTER);
    await until(
      () => server.calls.filter((x) => x.op === "render").length > renders,
      "CI's picture rendered",
    );
    expect(existsSync(join(dir, "docs/tt_um_example_art.png"))).toBe(true);
    c.handleInput(ENTER);
    expect(c.step).toBe("place");
    press(c, [ESC, ESC, ESC]);
    toRow(c, "remove");
    c.handleInput(ENTER);
    expect(c.overlay).toBe("removal");
    c.handleInput(ENTER);
    expect(screen(c)).toMatch(/Removed:/);
    expect(readAppliedArt(dir)).toEqual([]);
    expect(
      ["src/config.json", "src/project.v", "test/Makefile"].map((f) =>
        readFileSync(join(dir, f), "utf8"),
      ),
    ).toEqual(before);
    expect(existsSync(join(dir, "docs/tt_um_example_art.png"))).toBe(false);
  });

  it("keep a copy: ← → or y and n", () => {
    const dir = createdFixture("sky", join(tmp.path, "keep"));
    const { c, work } = artPanel({ root: dir, initial: true }, k);
    writeFileSync(
      work.imagePath,
      encodePng({ width: 1, height: 1, data: new Uint8Array([0, 0, 0, 255]) }),
    );
    press(c, [ENTER]);
    toRow(c, "keepCopy");
    press(c, [RIGHT]);
    expect(c.work?.keepCopy).toBe(true);
    expect(flat(screen(c, 200, 60))).toMatch(
      /A copy goes to macros\/tt_um_example_art\.source\.png/,
    );
    c.handleInput("n");
    expect(c.work?.keepCopy).toBe(false);
    c.handleInput("y");
    expect(c.work?.keepCopy).toBe(true);
  });

  it("analog: writes the art cell and one use block, offers the export after applying and after removing, and restores the top cell exactly", async () => {
    const fixture = fileURLToPath(
      new URL("../../shared/test/fixtures/analog/project", import.meta.url),
    );
    const dir = join(tmp.path, "analog");
    cpSync(fixture, dir, { recursive: true });
    mkdirSync(join(dir, ".tapeloop"));
    writeFileSync(
      join(dir, ".tapeloop/project.json"),
      `${JSON.stringify({ schemaVersion: 1, template: "sky-analog", pdk: "sky130A" }, null, 2)}\n`,
    );
    const top = "tt_um_tapeloop_analog";
    const before = readFileSync(join(dir, `mag/${top}.mag`), "utf8");
    const runs: string[] = [];
    const exportCommands = {
      shown: ["cd mag", "magic -dnull -noconsole"],
      run: async () => {
        runs.push("export");
        return { ok: true, line: "Exported gds/ and lef/ with Magic." };
      },
    };
    const { c } = artPanel(
      {
        root: dir,
        initial: true,
        exportCommands,
        target: { kind: "analog", top, mag: `mag/${top}.mag` },
      },
      k,
    );
    press(c, [ENTER]);
    toRow(c, "changes");
    c.handleInput(ENTER);
    expect(flat(screen(c, 160, 70))).toMatch(/\+use tt_um_example_art art_0/);
    c.handleInput(ESC);
    toRow(c, "write");
    c.handleInput(ENTER);
    expect(c.overlay).toBe("export");
    expect(existsSync(join(dir, "mag/tt_um_example_art.mag"))).toBe(true);
    c.handleInput(ENTER);
    await until(() => runs.length > 0, "the export run");
    expect(runs).toEqual(["export"]);
    c.handleInput(ENTER);
    press(c, [ESC, ESC, ESC]);
    toRow(c, "remove");
    press(c, [ENTER, ENTER]);
    expect(c.overlay).toBe("export");
    expect(readFileSync(join(dir, `mag/${top}.mag`), "utf8")).toBe(before);
    c.handleInput(ESC);
    expect(runs).toEqual(["export"]);
  });

  it("when the art cannot be written, Write is dimmed and its help says why and where to go back; nothing is written", async () => {
    const dir = createdFixture("sky", join(tmp.path, "illegal"));
    const { c } = artPanel({ root: dir, initial: true }, k);
    for (let i = 0; i < 30; i++) c.handleInput(SHIFT_RIGHT);
    await c.idle();
    press(c, [ENTER]);
    const write = c.rows().find((r) => r.id === "write");
    expect(write?.disabled).toMatch(/past the right of the free space: go back to Place\./);
    expect(write?.help.join(" ")).toMatch(/go back to Place\./);
    expect(flat(screen(c, 200, 60))).toMatch(/The art reaches [\d.]+ µm past the right/);
    c.handleInput(ENTER);
    expect(existsSync(join(dir, "macros"))).toBe(false);
  });
});

describe("the real check's setup, offered when it is first needed", () => {
  const offerOf = (declined = false) => {
    const calls: string[] = [];
    return {
      calls,
      offer: {
        title: "Check the art with CI's own precheck rules?",
        text: ["It needs a Docker image."],
        commands: ["docker build"],
        declined,
        decline: () => void calls.push("decline"),
        run: async () => {
          calls.push("run");
          return { ok: true, line: "The real check is set up.", image: "img", pdkRoot: "/pdk" };
        },
      },
    };
  };

  it("offered once the art is still; Not now goes back; Apply offers it again; Set it up runs", async () => {
    const o = offerOf();
    const { c } = artPanel({ root: tmp.path, initial: true, offer: o.offer }, k);
    c.handleInput(RIGHT);
    await c.settleNow();
    expect(c.overlay).toBe("offer");
    expect(flat(screen(c))).toMatch(/Check the art with CI's own precheck rules\?.*docker build/);
    press(c, [DOWN, ENTER]);
    expect(c.overlay).toBeUndefined();
    expect(o.calls).toEqual(["decline"]);
    c.handleInput(RIGHT);
    await c.settleNow();
    expect(c.overlay).toBeUndefined();
    press(c, [ENTER]);
    await c.idle();
    expect(flat(screen(c))).toMatch(/The real check is not set up/);
    toRow(c, "real-check");
    c.handleInput(ENTER);
    expect(c.overlay).toBe("offer");
    c.handleInput(ENTER);
    await until(() => o.calls.length >= 2, "the offer's answer and the check run");
    expect(o.calls).toEqual(["decline", "run"]);
    expect(c.check.state).toBe("idle");
  });

  it("declined before: never offered by itself; R and Apply still offer it", async () => {
    const o = offerOf(true);
    const { c } = artPanel({ root: tmp.path, initial: true, offer: o.offer }, k);
    c.handleInput(RIGHT);
    await c.settleNow();
    expect(c.overlay).toBeUndefined();
    c.handleInput("R");
    expect(c.overlay).toBe("offer");
  });

  it("the real check: running, then passed or failed with its reason", async () => {
    let finish: (v: unknown) => void = () => {};
    const { c, session } = artPanel(
      { root: tmp.path, initial: true, check: { image: "img", pdkRoot: "/pdk" } },
      k,
    );
    session.run = async () => {
      await new Promise((r) => {
        finish = r;
      });
      return { code: 0, stdout: "", stderr: "" };
    };
    c.handleInput(RIGHT);
    await c.idle();
    const pending = c.settleNow();
    await until(() => /the real check is running/.test(flat(screen(c))), "the check shown running");
    finish(undefined);
    await pending;
    press(c, [ENTER]);
    expect(flat(screen(c))).toMatch(/Check (passed|failed|did not run)/);
  });
});

describe("the real check's LEF (ADR 0013, Amendments, 2026-12-05)", () => {
  /** Runs the panel's real check once and gives the shell script docker was given. */
  const scriptOf = async (target?: { kind: "analog"; top: string; mag: string }) => {
    const { c, session } = artPanel(
      {
        root: tmp.path,
        initial: true,
        check: { image: "img", pdkRoot: "/pdk" },
        ...(target ? { target } : {}),
      },
      k,
    );
    const scripts: string[] = [];
    session.run = async (_cmd, args) => {
      scripts.push(args.at(-1) ?? "");
      return { code: 0, stdout: "", stderr: "" };
    };
    c.handleInput(RIGHT);
    await c.idle();
    await c.settleNow();
    return scripts.find((x) => x.includes("magic_lef_read")) ?? "";
  };

  it("on digital, writes the art's macro LEF as Apply would and has Magic's LEF read read it", async () => {
    const script = await scriptOf();
    const lef = join(tmp.path, ".tapeloop", "art", "check", "tt_um_example_art.lef");
    expect(script).toContain(
      `magic_lef_read.tcl "$PDK_ROOT/$PDK/libs.ref/sky130_fd_sc_hd/techlef/sky130_fd_sc_hd__nom.tlef" ${lef}`,
    );
    expect(script).not.toContain("lef_write");
    expect(readFileSync(lef, "utf8")).toMatch(/MACRO tt_um_example_art\n {2}CLASS COVER ;/);
    expect(script).toContain("sky130_special_cl.drc");
  });

  it("on analog, has Magic write the art cell's LEF as the export does, and reads that", async () => {
    const top = "tt_um_example";
    const script = await scriptOf({ kind: "analog", top, mag: `mag/${top}.mag` });
    expect(script).toContain("lef_write.tcl");
    expect(script).toContain(
      `${join(tmp.path, ".tapeloop", "art", "check", "reports")}/tt_um_example_art.lef < /dev/null`,
    );
  });
});

describe("the pictures", () => {
  it("Style's previews and Adjust's squares show the picture alone, with no power-line bars", async () => {
    const written: string[] = [];
    const { c } = artPanel(
      {
        root: tmp.path,
        initial: true,
        conversion: { invert: true },
        tui: { columns: 160, rows: 50, written },
      },
      k,
    );
    press(c, ["p"]); // the whole free space, across the power lines
    if (c.work?.placement.fit !== "whole") press(c, ["p"]);
    await c.idle();
    press(c, [ESC]);
    await c.idle();
    const right = sentPictures(written).at(-1);
    if (!right) throw new Error("no picture");
    const cleared = squarePalette("dark").cleared;
    let tinted = 0;
    for (let i = 0; i < right.data.length; i += 4)
      if (
        right.data[i] === cleared[0] &&
        right.data[i + 1] === cleared[1] &&
        right.data[i + 2] === cleared[2]
      )
        tinted++;
    expect(tinted).toBe(0);
    expect(
      c.shapes?.cleared,
      "the art itself is still cleared around the power lines",
    ).toBeGreaterThan(0);
  });

  it("one ground colour: every picture's edges and the cells around it are the same colour", async () => {
    const written: string[] = [];
    const { c } = artPanel(
      {
        root: tmp.path,
        decode: decodeOf(illustration()),
        tui: { columns: 160, rows: 50, written },
      },
      k,
    );
    await openPicture(c);
    press(c, [ENTER]);
    await c.idle();
    press(c, [ENTER]);
    await c.idle();
    const g = squarePalette("dark").ground;
    for (const img of sentPictures(written)) {
      if (img.data[3] !== 255) continue; // the art layer is transparent around the art
      expect([img.data[0], img.data[1], img.data[2]]).toEqual([...g]);
      const last = (img.width * img.height - 1) * 4;
      expect([img.data[last], img.data[last + 1], img.data[last + 2]]).toEqual([...g]);
    }
    press(c, [ESC]);
    const lines = render(c);
    expect(lines.join("")).toContain(`48;2;${g[0]};${g[1]};${g[2]}m`);
  });

  it("changing step back sends no picture; a text-only change sends none either", async () => {
    const written: string[] = [];
    const { c } = artPanel(
      {
        root: tmp.path,
        decode: decodeOf(illustration()),
        tui: { columns: 160, rows: 50, written },
      },
      k,
    );
    await openPicture(c);
    for (const key of [ENTER, ENTER, ENTER, ENTER]) {
      c.handleInput(key);
      await c.idle();
    }
    await wait(500);
    await c.idle();
    const before = counts(written).pictures;
    for (const key of [ESC, ESC, ESC, ENTER, ENTER, ENTER, TAB, DOWN, DOWN, UP, TAB])
      c.handleInput(key);
    await c.idle();
    expect(counts(written).pictures).toBe(before);
  });

  it("the squares get whole screen pixels, or are averaged; never a fractional nearest pixel", async () => {
    const written: string[] = [];
    const { c } = artPanel(
      { root: tmp.path, initial: true, tui: { columns: 160, rows: 50, written } },
      k,
    );
    press(c, [ESC]);
    await c.idle();
    const right = sentPictures(written).at(-1);
    expect(right).toBeDefined();
    if (!right) return;
    const cols = c.shapes?.columns ?? 1;
    const per = Math.floor(
      Math.min((right.width - 16) / cols, (right.height - 16) / (c.shapes?.rows ?? 1)),
    );
    expect(per).toBeGreaterThanOrEqual(1);
    const g = squarePalette("dark").ground;
    const y = Math.floor(right.height / 4);
    let run = 0;
    let last = -1;
    const runs: number[] = [];
    for (let x = 0; x < right.width; x++) {
      const o = (y * right.width + x) * 4;
      const v = right.data[o] === g[0] ? 0 : 1;
      if (v === last) run++;
      else {
        if (last === 1) runs.push(run);
        run = 1;
        last = v;
      }
    }
    for (const r of runs) expect(r % per).toBe(0);
  });

  it("s saves exactly the picture area as it is on screen", async () => {
    const root = join(tmp.path, "save");
    mkdirSync(root, { recursive: true });
    const { c } = artPanel({ root, initial: true }, k);
    screen(c);
    await wait(300);
    await c.idle();
    c.handleInput("s");
    const name = flat(screen(c)).match(/Saved (\.tapeloop\/views\/saved\/\S+?\.png)/)?.[1];
    expect(name).toBeDefined();
    const img = decodePng(readFileSync(join(root, name as string)));
    const g = c.geometry;
    expect([img.width, img.height]).toEqual([(g?.areaColumns ?? 0) * 10, (g?.areaRows ?? 0) * 20]);
  });

  it("without relative placements the art and the layout come as one picture, and moving sends it again", async () => {
    const written: string[] = [];
    const { c } = artPanel(
      { root: tmp.path, initial: true, layers: false, tui: { columns: 160, rows: 50, written } },
      k,
    );
    await c.idle();
    const before = counts(written);
    c.handleInput(LEFT);
    await c.idle();
    const after = counts(written);
    expect(after.moves).toBe(0);
    expect(after.pictures).toBe(before.pictures + 1);
  });

  it("without pictures shows the numbers", () => {
    const { c } = artPanel({ root: tmp.path, initial: true, pictures: false }, k);
    expect(flat(screen(c))).toMatch(/cannot show pictures/);
  });
});

describe("the timing switch", () => {
  it("writes one line per interaction: the step, what it was, the first change, the final picture, bytes, pictures, moves, the longest block", async () => {
    const file = join(tmp.path, "timing.tsv");
    const timing = artTiming(file, { quietMs: 30 });
    const written: string[] = [];
    const { c, session } = artPanel(
      { root: tmp.path, initial: true, tui: { columns: 160, rows: 50, written } },
      k,
    );
    session.timing = timing;
    const term = { write: (d: string) => void written.push(d) };
    timing.wrapWrite(term);
    void term;
    await c.idle();
    timing.key("place");
    timing.label("place: move the art");
    c.handleInput(LEFT);
    await c.idle();
    timing.flush();
    expect(timing.done.at(-1)).toMatchObject({ step: "place", label: "place: move the art" });
    expect(readFileSync(file, "utf8")).toMatch(/^time\tstep\tinteraction/);
  });
});

describe("art applied earlier", () => {
  it("keeps its square and method until changed; a method no longer offered is named plainly; choosing a style gives today's", () => {
    const { c } = artPanel(
      {
        root: tmp.path,
        initial: true,
        applied: true,
        conversion: { dither: true, style: "shaded" },
      },
      k,
    );
    expect(c.work?.conversion.halftone).toBeUndefined();
    expect(flat(screen(c, 200, 60))).toMatch(
      /Shaded \(old dithering\), as applied: its file stays as it is until you apply again/,
    );
    press(c, [ESC]);
    expect(flat(screen(c, 200, 60))).toMatch(/ADJUST · Shaded \(old dithering\)/);
    press(c, [ESC, ENTER]);
    expect(c.work?.conversion.halftone).toBe("clustered");
    expect(c.work?.conversion.square).toBe(0.49);
  });
});

describe("art applied before the obstructions changed (audit review, 2026-12-03)", () => {
  it("says the applied file is from an older TapeLoop when today's LEF differs, and only then", async () => {
    const pdk = loadArtData().pdks.sky130A as ArtPdk;
    const { c: first, session } = artPanel({ root: tmp.path, initial: true, applied: true }, k);
    await first.idle();
    const shapes = first.shapes as ArtShapes;
    const keepouts = session.space?.keepouts ?? [];
    const hash = (b: Buffer) => createHash("sha256").update(b).digest("hex");
    const gds = hash(artGds("tt_um_example_art", shapes, pdk));
    const lef = hash(Buffer.from(artLef("tt_um_example_art", shapes, pdk, keepouts)));
    const details = async (lefHash: string) => {
      const { c } = artPanel(
        {
          root: tmp.path,
          initial: true,
          applied: true,
          tui: { columns: 200, rows: 200 },
          appliedFiles: [
            { path: "macros/tt_um_example_art.gds", sha256: gds },
            { path: "macros/tt_um_example_art.lef", sha256: lefHash },
          ],
        },
        k,
      );
      await c.idle();
      c.handleInput("i");
      return flat(screen(c, 200, 200));
    };
    expect(await details("0".repeat(64))).toMatch(
      /the applied file was made by an older TapeLoop and stays as it is until you apply again/,
    );
    expect(await details(lef)).not.toMatch(/made by an older TapeLoop/);
  });
});

describe("everything the code can set, the panel can set", () => {
  it("every conversion and placement setting has a control in some step", () => {
    const covered = new Set<string>();
    const { c } = artPanel(
      { root: tmp.path, initial: true, conversion: { keepLines: true, style: "brightness" } },
      k,
    );
    for (const st of ["picture", "style", "adjust", "place", "apply"] as const)
      for (const r of c.rows(st)) for (const f of r.fields ?? []) covered.add(f);
    for (const f of [...CONVERSION_FIELDS, ...PLACEMENT_FIELDS])
      expect(covered.has(f), f).toBe(true);
  });
});

describe("help (?) and the information", () => {
  it("? lists every letter beside the setting it changes, on every step; i opens the information", () => {
    const { c } = artPanel({ root: tmp.path, initial: true }, k);
    c.handleInput("?");
    expect(c.mode).toBe("help");
    const s = flat(screen(c, 160, 120));
    for (const t of [
      "KEYS",
      "Keep lines: k on and off",
      "Line weight: ( thinner, ) heavier",
      "Square size: [ smaller, ] larger, z the smallest or the whole square",
      "Pixel art: P on and off",
      "Fit: p the largest gap or the whole free space, g the best spot clear of the power lines",
      "Metal is: n swaps",
    ])
      expect(s).toContain(t);
    c.handleInput(ESC);
    expect(c.mode).toBe("main");
    c.handleInput("i");
    expect(flat(screen(c, 160, 60))).toMatch(/INFORMATION/);
  });

  it("says what art is, the four styles by name, the layer, the hole spacing, how TapeLoop differs from the guide, and the judges", () => {
    const pdk = artPanel({ root: tmp.path }, k).session.pdk;
    const t = artInfo({ pdk, pdkName: "sky130A", kind: "digital", checkImage: false, square: 0.49 })
      .flatMap((b) => [b.heading, ...b.text])
      .join("\n");
    for (const st of STYLES) expect(t).toContain(`${st.name}: ${st.what}`);
    expect(t).toMatch(/met4 \(GDS 71\/20\)/);
    expect(t).toMatch(/one square is left out every 5 squares \(2\.45 µm\) at 0\.49 µm squares/);
    expect(t).toMatch(/Tiny Tapeout's guide adds art as a block macro/);
    expect(t).toMatch(/final judges/);
  });
});

describe("drawings", () => {
  it("w saves a blank sheet one pixel a square; W saves the art, which loads back exactly", async () => {
    const root = join(tmp.path, "drawings");
    mkdirSync(root, { recursive: true });
    const { c } = artPanel({ root, initial: true }, k);
    c.handleInput("z");
    c.handleInput("p");
    c.handleInput("w");
    let s = flat(screen(c, 220, 60));
    const sheet = s.match(/Saved (\.tapeloop\/art\/\S+-sheet-\d+x\d+\.png)/)?.[1];
    expect(sheet).toBeDefined();
    const png = readFileSync(join(root, sheet as string));
    expect(pngText(png)["tapeloop-art"]).toMatch(/"pdk":"sky130A"/);
    c.handleInput("W");
    s = flat(screen(c, 220, 60));
    const exported = s.match(/Saved (\.tapeloop\/art\/\S+-art-\d+x\d+\.png)/)?.[1];
    expect(exported).toBeDefined();
    const bytes = readFileSync(join(root, exported as string));
    const art = decodePng(bytes);
    const before = { bits: Buffer.from(c.shapes?.bits ?? []), box: c.shapes?.box };
    const p2 = artPanel(
      {
        root,
        decode: decodeOf({ width: art.width, height: art.height, rgba: art.data }, pngText(bytes)),
      },
      k,
    ).c;
    await openPicture(p2, "/x/art.png");
    expect(p2.work?.conversion.pixel).toEqual({ block: 1 });
    expect(p2.shapes?.box).toEqual(before.box);
    expect(Buffer.from(p2.shapes?.bits ?? []).equals(before.bits)).toBe(true);
  });
});

describe("the previews agree with the shared previews", () => {
  it("each preview is stylePreviews' conversion of the art as it stands", async () => {
    const { c, session } = artPanel({ root: tmp.path, decode: decodeOf(testRaster(64, 48)) }, k);
    await openPicture(c);
    press(c, [ENTER]);
    await c.idle();
    const w = c.work;
    if (!w) throw new Error("no work");
    const m = {
      raster: w.raster,
      conversion: w.conversion,
      placement: w.placement,
      pdk: session.pdk,
      ...(session.space ? { space: session.space } : {}),
      gridNm: 5,
    };
    // The previews show the conversion alone: without the power lines' keep-outs.
    const noBars = session.space ? { ...m, space: { ...session.space, keepouts: [] } } : m;
    const shared = stylePreviews(noBars, w.kind as never);
    expect(c.previews?.map((p) => p.conversion)).toEqual(shared.map((p) => p.conversion));
    expect(c.previews?.map((p) => p.quality.word)).toEqual(shared.map((p) => p.quality.word));
    expect(shapesOf(m).metal).toBe(c.shapes?.metal);
  });
});

describe("remembering the real check's image", () => {
  it("records the choice in ~/.tapeloop/tapeloop.json, keeping the other settings", () => {
    const home = join(tmp.path, "home-check");
    mkdirSync(join(home, ".tapeloop"), { recursive: true });
    writeFileSync(
      join(home, ".tapeloop", "tapeloop.json"),
      JSON.stringify({ ui: { exit: "keep" } }),
    );
    rememberCheckImage("declined", home);
    const j = JSON.parse(readFileSync(join(home, ".tapeloop", "tapeloop.json"), "utf8"));
    expect(j).toEqual({ ui: { exit: "keep" }, art: { checkImage: "declined" } });
  });

  it("finds the PDK layer file for /chip-art even before a project has been hardened", () => {
    const dir = createdFixture("sky", join(tmp.path, "unhardened-lyp"));
    const template = loadTemplates().find((t) => t.id === "sky");
    if (!template) throw new Error("no sky");
    const home = join(tmp.path, "home-lyp");
    const dirs = toolDirs(home);
    const techDir = join(
      dirs.pdks,
      `librelane-${template.pin.librelane}`,
      template.pin.pdk,
      "libs.tech",
      "klayout",
      "tech",
    );
    mkdirSync(techDir, { recursive: true });
    const lypFile = join(techDir, `${template.pin.pdk}.lyp`);
    writeFileSync(lypFile, "<layer-properties/>\n");
    expect(findArtLyp(dir, template, dirs)).toBe(lypFile);
  });

  it("caps CHIP_ART_SIZING so picture area never exceeds MAX_PLACEHOLDER_CELLS on huge terminals", () => {
    const box = panelBox({ width: 500, height: 400 }, CHIP_ART_SIZING);
    expect(box).toBeDefined();
    const g = artGeometry(box as { width: number; height: number });
    expect(g).toBeDefined();
    expect(g?.areaColumns).toBeLessThanOrEqual(MAX_PLACEHOLDER_CELLS);
    expect(g?.areaRows).toBeLessThanOrEqual(MAX_PLACEHOLDER_CELLS);
  });
});

describe("closing the panel", () => {
  it("ends both worker threads, so their memory goes back (ADR 0013, Amendments, 2026-12-03, memory)", async () => {
    // The threads each worker had when the panel closed it; a stopped thread's id is -1.
    const threads: Worker[] = [];
    const close = ArtWorker.prototype.close;
    const closing = vi.spyOn(ArtWorker.prototype, "close").mockImplementation(function (
      this: ArtWorker,
    ) {
      const w = (this as unknown as { worker?: Worker }).worker;
      if (w) threads.push(w);
      return close.call(this);
    });
    try {
      const { c } = artPanel(
        { root: tmp.path, workers: true, decode: decodeOf(illustration()) },
        k,
      );
      await openPicture(c);
      press(c, [ENTER]);
      render(c);
      await c.idle();
      expect(threads).toEqual([]);
      c.dispose();
      expect(closing).toHaveBeenCalledTimes(2);
      expect(threads, "both workers ran in threads of their own").toHaveLength(2);
      await Promise.all(closing.mock.results.map((r) => r.value));
      expect(threads.map((t) => t.threadId)).toEqual([-1, -1]);
    } finally {
      closing.mockRestore();
    }
  });
});

// A test's folder came back after its afterAll removed it, once in a full run (2026-12-04): a panel
// left open saved its draft 800 ms after the test's last change, into the removed folder.
describe("nothing is written once a panel is closed", () => {
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  it("closing saves the draft at once and leaves no timer to write later", async () => {
    const own = tempDir("tapeloop-chip-art-closed-");
    const { c } = artPanel({ root: own.path, decode: decodeOf(illustration()) }, k);
    await openPicture(c);
    closeArtPanels();
    expect(existsSync(join(own.path, ".tapeloop/art/draft.json"))).toBe(true);
    own.cleanup();
    await sleep(1200);
    expect(existsSync(own.path), "the folder came back").toBe(false);
  });

  // The panel already ignores a picture read that ends after it closed (chip-art.ts, the picture
  // handler's "if (closed) return"); this keeps it so.
  it("a picture read after the panel closed schedules no draft", async () => {
    const own = tempDir("tapeloop-chip-art-late-");
    let release = () => {};
    const late = new Promise<void>((r) => {
      release = r;
    });
    const slow = async () => {
      await late;
      return decodeOf(illustration())();
    };
    const { c } = artPanel({ root: own.path, decode: slow }, k);
    for (const ch of "/x/k.png") c.handleInput(ch);
    c.handleInput(ENTER);
    c.dispose();
    own.cleanup();
    release();
    await sleep(1200);
    expect(existsSync(own.path), "the folder came back").toBe(false);
  });
});
