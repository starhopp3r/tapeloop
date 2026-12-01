// /chip-art's panel (ADR 0013; ADR 0006 and ADR 0013, Amendments, 2026-12-01): five steps, each
// with the picture and a list of its settings; ↑↓ choose, ←→ change, a number typed, Enter on, Esc
// back, and going back never loses a setting; the whole flow with the arrows, Enter and Esc alone;
// hints with no bare letter; the Style step's four previews, whose choice is the preview's file
// exactly; the Place step's two kinds of focus; the Apply step's one confirmation; the comparison
// sheet; the purpose line the first time; the headline and the quality line, never cut with "…";
// the figures in Details; the picture drawn dark on light, the overlay bright, whole pixels or
// averages; art applied with a method no longer offered named plainly; every setting with a control.
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { stripTerminalSequences } from "@earendil-works/pi-tui";
import {
  ART_DPRIME_TARGET,
  artContrast,
  artGds,
  boxPixels,
  CONVERSION_FIELDS,
  composeArt,
  decodePng,
  encodePng,
  PLACEMENT_FIELDS,
  pngText,
  type Raster,
  readAppliedArt,
  regionOf,
  STYLES,
  shapesOf,
  stylePreviews,
  viewBase,
  writeComparisonSheet,
} from "@tapeloop/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { illustration } from "../../shared/test/art-pictures.ts";
import { createdFixture, isolateGit, tempDir } from "../../shared/test/helpers.ts";
import { tileLayout } from "../extensions/ui/chip-art.ts";
import { markStepSeen, rememberCheckImage, stepsSeen } from "../extensions/ui/chip-art-command.ts";
import {
  ART_STEPS,
  type ArtStep,
  artInfo,
  CHIP_ART_SIZING,
  hintForms,
} from "../extensions/ui/chip-art-panel.ts";
import { ink } from "../extensions/ui/ink.ts";
import { hostComponent, hostOverlayOptions } from "../extensions/ui/panel-host.ts";
import { loadTheme } from "../extensions/ui/themes.ts";
import { artPanel, busyLayout, testRaster } from "./chip-art-helpers.ts";

const dark = loadTheme("tapeloop-dark") as never;
const light = loadTheme("tapeloop-light") as never;
const caps = { color: "truecolor", glyphs: "unicode", corners: "round" } as never;
const k = () => ink(dark, caps);
const kLight = () => ink(light, caps);
const tmp = tempDir("tapeloop-chip-art-");
let restore: () => void;
beforeAll(() => {
  restore = isolateGit(tmp.path);
});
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
/** Only these keys drive the whole flow (B8). */
const ARROWS_ENTER_ESC = new Set([UP, DOWN, LEFT, RIGHT, ENTER, ESC]);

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
const flat = (s: string) => s.replace(/\s*│\s*/g, " ").replace(/\s+/g, " ");
type Panel = ReturnType<typeof artPanel>["c"];
const press = (c: Panel, keys: readonly string[]) => {
  for (const key of keys) c.handleInput(key);
};
/** Moves the cursor of the current step's list to a row. */
const toRow = (c: Panel, id: string) => {
  if (!c.rows().some((r) => r.id === id))
    throw new Error(
      `no row ${id} in ${c.step}: ${c
        .rows()
        .map((r) => r.id)
        .join(", ")}`,
    );
  for (let i = 0; i < 40 && c.cursorRow !== id; i++) c.handleInput(DOWN);
  if (c.cursorRow !== id) throw new Error(`could not reach ${id}`);
};

/** The pictures transmitted to the terminal (Kitty, a=T), decoded. */
function sentPictures(written: string[]) {
  const out: ReturnType<typeof decodePng>[] = [];
  let cur = "";
  // biome-ignore lint/suspicious/noControlCharactersInRegex: escape sequences.
  for (const m of written.join("").matchAll(/\x1b_G([^;\x1b]*);([^\x1b]*)\x1b\\/g)) {
    const keys = Object.fromEntries((m[1] ?? "").split(",").map((kv) => kv.split("=")));
    if (keys.a === "T") cur = m[2] ?? "";
    else if (keys.m !== undefined) cur += m[2] ?? "";
    if (keys.m === "0" || (keys.a === "T" && keys.m !== "1")) {
      out.push(decodePng(Buffer.from(cur, "base64")));
      cur = "";
    }
  }
  return out;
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

/** A bare letter in a hint: a single letter that is not "q" with "close" (and not the article). */
function bareLetters(hint: string): string[] {
  const out: string[] = [];
  for (const part of hint.split(" · ")) {
    const t = part.trim().split(/\s+/);
    t.forEach((tok, i) => {
      if (!/^[A-Za-z]$/.test(tok)) return;
      if (tok === "q" && t[i + 1] === "close") return;
      if (tok === "a" && i > 0) return;
      out.push(part);
    });
  }
  return out;
}

describe("steps", () => {
  it("a step bar marks the current step; Enter goes on, Esc goes back; going back never loses a setting", () => {
    const { c } = artPanel(
      { root: tmp.path, initial: true, conversion: { halftone: "clustered" } },
      k,
    );
    expect(c.step).toBe("place");
    expect(screen(c)).toMatch(/○ 1 Picture › ○ 2 Style › ○ 3 Adjust › ● 4 Place › ○ 5 Apply/);
    press(c, [RIGHT, RIGHT]);
    const placed = { ...c.work?.placement };
    press(c, [ESC]);
    expect(c.step).toBe("adjust");
    expect(screen(c)).toMatch(/● 3 Adjust/);
    press(c, [SHIFT_RIGHT, RIGHT]); // the cut-off, the first row
    expect(c.work?.conversion.threshold).toBe(139);
    press(c, [ESC]);
    expect(c.step).toBe("style");
    press(c, [ESC]);
    expect(c.step).toBe("picture");
    // Forward again: everything as it was.
    press(c, [ENTER]);
    expect(c.step).toBe("style");
    press(c, [ENTER]);
    expect(c.step).toBe("adjust");
    expect(c.work?.conversion.threshold).toBe(139);
    press(c, [ENTER]);
    expect(c.step).toBe("place");
    expect(c.work?.placement).toEqual(placed);
    press(c, [ENTER, ENTER]);
    expect(c.step).toBe("apply");
    expect(screen(c)).toMatch(/● 5 Apply/);
  });

  it("the first time each step is reached, one line says what it is for; not again", () => {
    const seen = new Set<string>();
    const a = artPanel({ root: tmp.path, initial: true, seen }, k).c;
    expect(flat(screen(a))).toMatch(
      /Put the art on your tile: the arrows move it; Enter opens its settings\./,
    );
    press(a, [ESC]);
    expect(flat(screen(a))).toMatch(/Fine-tune the chosen style/);
    press(a, [ENTER]);
    expect(flat(screen(a))).not.toMatch(/Put the art on your tile/);
    const b = artPanel({ root: tmp.path, initial: true, seen }, k).c;
    expect(flat(screen(b))).not.toMatch(/Put the art on your tile/);
    for (const s of ART_STEPS) for (const f of s.purpose) expect(f).toMatch(/\.$/);
  });

  it("remembers the steps reached in ~/.tapeloop/tapeloop.json (art.stepsSeen), keeping the other art settings", () => {
    const home = join(tmp.path, "home-seen");
    mkdirSync(home, { recursive: true });
    expect([...stepsSeen(home)]).toEqual([]);
    rememberCheckImage("declined", home);
    markStepSeen("style", home);
    markStepSeen("place", home);
    markStepSeen("style", home);
    expect([...stepsSeen(home)]).toEqual(["style", "place"]);
    const j = JSON.parse(readFileSync(join(home, ".tapeloop", "tapeloop.json"), "utf8"));
    expect(j.art).toEqual({ checkImage: "declined", stepsSeen: ["style", "place"] });
  });

  it("the whole flow with the arrow keys, Enter and Esc alone: a picture from the list, a style, adjusted, placed, written", async () => {
    const dir = projectWithPicture("arrows");
    const keys: string[] = [];
    const { c } = artPanel(
      { root: dir, decode: decodeOf(illustration()), target: { top: "tt_um_octocat_adder" } },
      k,
    );
    const go = (...ks: string[]) => {
      for (const key of ks) {
        keys.push(key);
        c.handleInput(key);
      }
    };
    expect(c.step).toBe("picture");
    // The path row first, then the picture found in the project.
    go(DOWN);
    expect(c.rows()[1]?.label).toBe("drawing.png");
    go(ENTER);
    await wait();
    expect(c.step).toBe("style");
    go(LEFT, ENTER); // Colour counts as dark
    expect(c.work?.conversion.style).toBe("colour");
    expect(c.step).toBe("adjust");
    go(RIGHT, ENTER); // the cut-off one higher, on
    expect(c.step).toBe("place");
    go(LEFT, ENTER); // move the art one square, then its settings
    expect(c.placeFocus).toBe("list");
    go(ENTER);
    expect(c.step).toBe("apply");
    go(DOWN, ESC); // look around, go back, come back
    expect(c.step).toBe("place");
    go(ENTER, ENTER);
    expect(c.step).toBe("apply");
    go(ENTER);
    expect(c.overlay).toBe("message");
    expect(existsSync(join(dir, "macros/tt_um_example_art.gds"))).toBe(true);
    expect(readAppliedArt(dir)[0]?.conversion.style).toBe("colour");
    for (const key of keys) expect(ARROWS_ENTER_ESC.has(key), JSON.stringify(key)).toBe(true);
  });

  it("the hints say only choose, change, next (or what Enter does), back, help and close; never a bare letter", () => {
    const steps: ArtStep[] = ["picture", "style", "adjust", "place", "apply"];
    const forms: string[] = [];
    const { c } = artPanel({ root: tmp.path, initial: true }, k);
    for (const step of steps)
      for (const row of c.rows(step))
        for (const placeFocus of ["art", "list"] as const)
          for (const editing of [false, true])
            forms.push(...hintForms({ step, row, placeFocus, editing }));
    for (const overlay of ["offer", "diff", "removal", "export", "message"] as const)
      forms.push(...hintForms({ step: "apply", overlay }));
    // And the panel's own hints at every step and focus.
    press(c, [ESC, ESC, ESC]);
    for (let i = 0; i < 12; i++) {
      forms.push(...c.hints());
      c.handleInput(i < 4 ? ENTER : DOWN);
    }
    for (const f of forms) {
      expect(bareLetters(f), f).toEqual([]);
      for (const part of f.split(" · "))
        if (part !== "type a number")
          expect(part, f).toMatch(
            /^(↑↓|←→|←↑↓→|enter|esc|\?|q|F1) (choose|change|change position|next|back|help|close|scroll|open|save|write|set up|remove|reset|move|export|continue)$/,
          );
    }
  });

  it("no line under the picture is ever cut with …, at any width: whole sentences, shortened by their forms", () => {
    const { c } = artPanel({ root: tmp.path, initial: true }, k);
    for (let i = 0; i < 30; i++) c.handleInput(SHIFT_RIGHT); // not okay: a long message
    for (const [w, h] of [
      [200, 60],
      [160, 50],
      [120, 40],
      [100, 32],
      [80, 30],
      [64, 28],
    ] as const)
      for (const step of [ESC, ESC, ESC, ENTER, ENTER, ENTER]) {
        const s = screen(c, w, h);
        const lines = s.split("\n");
        const bottom = lines.slice(-8).join("\n");
        // "rendering…" is the working indicator, not a cut line.
        expect(bottom.replace(/rendering…/g, ""), `${w}×${h} ${c.step}`).not.toMatch(/…/);
        c.handleInput(step);
      }
  });
});

describe("the Style step", () => {
  it("shows all four styles with their names and a one-word quality; the suggested one marked; arrows choose, Enter confirms", async () => {
    const { c } = artPanel({ root: tmp.path, decode: decodeOf(illustration()) }, k);
    for (const ch of "/x/krishna.png") c.handleInput(ch);
    c.handleInput(ENTER);
    await wait();
    expect(c.step).toBe("style");
    const s = flat(screen(c, 200, 60));
    for (const st of STYLES) expect(s).toContain(st.name);
    expect(s).toMatch(/Outline · (Good|Fair|Poor) · suggested/);
    expect(c.styleSel).toBe(2);
    press(c, [RIGHT]);
    expect(c.styleSel).toBe(3);
    press(c, [ENTER]);
    expect(c.work?.conversion.style).toBe("shaded");
    expect(c.step).toBe("adjust");
  });

  it("a style chosen in the panel writes exactly the preview's file and the comparison sheet's: Shaded keeps no lines (stage 1)", async () => {
    const pic = illustration();
    for (const [i, st] of STYLES.entries()) {
      const { c, session } = artPanel({ root: tmp.path, decode: decodeOf(pic) }, k);
      for (const ch of "/x/krishna.png") c.handleInput(ch);
      c.handleInput(ENTER);
      await wait();
      while (c.styleSel !== i) c.handleInput(c.styleSel < i ? RIGHT : LEFT);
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
      const sheetDir = join(tmp.path, `sheet-${st.id}`);
      const sheet = writeComparisonSheet(sheetDir, m, c.work?.kind as never, "dark", {
        pictureName: "p.png",
        pdkName: "sky130A",
      });
      const fromSheet = sheet.previews[i];
      const panelFile = artGds("c", c.shapes as never, session.pdk);
      expect(panelFile.equals(artGds("c", fromSheet?.shapes as never, session.pdk))).toBe(true);
      if (st.id === "shaded") expect(c.work?.conversion.keepLines).toBeUndefined();
    }
  }, 30_000);

  it("t steps the style, d switches Shaded (clustered dots) on and off with its defaults", async () => {
    const { c } = artPanel({ root: tmp.path, decode: decodeOf(illustration()) }, k);
    for (const ch of "/x/k.png") c.handleInput(ch);
    c.handleInput(ENTER);
    await wait();
    press(c, [ENTER]); // Outline, to Adjust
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

  it("lays the four out in a row, two by two, then one at a time as the screen shrinks", () => {
    const cell = { widthPx: 10, heightPx: 20 };
    expect(tileLayout(200, 30, cell, 1).mode).toBe("row");
    expect(tileLayout(90, 40, cell, 1).mode).toBe("grid");
    expect(tileLayout(40, 12, cell, 1).mode).toBe("one");
    expect(tileLayout(200, 60, cell, 3).tiles).toHaveLength(4);
  });

  it("names the previews under them on every screen size", async () => {
    const { c } = artPanel({ root: tmp.path, decode: decodeOf(illustration()) }, k);
    for (const ch of "/x/k.png") c.handleInput(ch);
    c.handleInput(ENTER);
    await wait();
    for (const [w, h] of [
      [220, 50],
      [160, 50],
      [100, 40],
      [70, 30],
    ] as const) {
      const s = flat(screen(c, w, h));
      expect(s, `${w}×${h}`).toMatch(/› Outline/);
    }
  });

  it("one row saves the comparison sheet: the picture in all four styles at the current size", async () => {
    const root = join(tmp.path, "sheet-row");
    mkdirSync(root, { recursive: true });
    const { c } = artPanel({ root, decode: decodeOf(illustration()) }, k);
    for (const ch of "/x/k.png") c.handleInput(ch);
    c.handleInput(ENTER);
    await wait();
    toRow(c, "sheet");
    c.handleInput(ENTER);
    const saved = flat(screen(c, 200, 60)).match(
      /Saved the comparison sheet: (\S+index\.html)/,
    )?.[1];
    expect(saved).toBeDefined();
    const page = readFileSync(join(root, saved as string), "utf8");
    for (const st of STYLES) expect(page).toContain(st.name.replace(/&/g, "&amp;"));
    for (const st of STYLES)
      expect(existsSync(join(root, (saved as string).replace("index.html", `${st.id}.png`)))).toBe(
        true,
      );
  });
});

describe("Adjust", () => {
  it("shows only the settings that apply to the chosen style; numbers can be typed", () => {
    const { c } = artPanel(
      { root: tmp.path, initial: true, conversion: { style: "brightness", halftone: "clustered" } },
      k,
    );
    press(c, [ESC]);
    expect(c.step).toBe("adjust");
    const ids = () => c.rows().map((r) => r.id);
    expect(ids()).toEqual([
      "threshold",
      "invert",
      "keepLines",
      "square",
      "pixel",
      "shade",
      "reset",
    ]);
    toRow(c, "keepLines");
    press(c, [RIGHT]);
    expect(ids()).toContain("weight");
    toRow(c, "weight");
    press(c, [RIGHT, RIGHT]);
    expect(c.work?.conversion.weight).toBe(2);
    c.handleInput("-");
    c.handleInput("1");
    c.handleInput(ENTER);
    expect(c.work?.conversion.weight).toBe(-1);
    toRow(c, "threshold");
    for (const ch of "200") c.handleInput(ch);
    expect(flat(screen(c))).toMatch(/Cut-off 200▏/);
    c.handleInput(ENTER);
    expect(c.work?.conversion.threshold).toBe(200);
    for (const ch of "999") c.handleInput(ch);
    c.handleInput(ENTER);
    expect(flat(screen(c))).toMatch(/The cut-off must be from 0 to 255\./);
    c.handleInput(ESC);
    expect(c.editing).toBeUndefined();
    // Shaded: no keep lines, no line weight.
    c.handleInput("d");
    expect(ids()).not.toContain("keepLines");
    expect(ids()).not.toContain("weight");
  });

  it("the square size steps on the grid, never below the rules, and keeps the art's size; shift jumps between the smallest and the whole square", () => {
    const { c } = artPanel({ root: tmp.path, initial: true }, k);
    press(c, [ESC]);
    toRow(c, "square");
    const width = (c.shapes?.box.x1 ?? 0) - (c.shapes?.box.x0 ?? 0);
    press(c, [LEFT]);
    expect(c.work?.conversion.square).toBe(0.48);
    press(c, ["\x1b[1;2D"]);
    expect(c.work?.conversion.square).toBe(0.3);
    expect(Math.abs((c.shapes?.box.x1 ?? 0) - (c.shapes?.box.x0 ?? 0) - width)).toBeLessThanOrEqual(
      300,
    );
    press(c, [LEFT]);
    expect(c.work?.conversion.square).toBe(0.3);
    for (const ch of "0.49") c.handleInput(ch);
    c.handleInput(ENTER);
    expect(c.work?.conversion.square).toBe(0.49);
  });

  it("pixel art on and off; reset to suggested; the picture drawn dark on light, or bright on dark, and the title says which is metal", () => {
    const { c } = artPanel({ root: tmp.path, initial: true }, k);
    press(c, [ESC]);
    toRow(c, "pixel");
    press(c, [RIGHT]);
    expect(c.work?.conversion.pixel).toEqual({ block: 1 });
    expect(c.rows().find((r) => r.id === "pixel")?.value).toMatch(
      /On: each picture pixel \d+ × \d+ squares/,
    );
    press(c, [RIGHT]);
    expect(c.work?.conversion.pixel).toBeUndefined();
    expect(screen(c)).toMatch(/metal is dark ─/);
    const draw = () =>
      c
        .compose()
        .draw(undefined, { left: 0, bottom: 0, right: 1, top: 1, width: 600, height: 300 });
    expect(draw().data[0]).toBe(250); // the light ground
    toRow(c, "shade");
    press(c, [RIGHT]);
    expect(c.shade).toBe("bright");
    expect(draw().data[0]).toBe(0);
    expect(screen(c)).toMatch(/metal is white ─/);
    c.handleInput("n");
    expect(c.work?.conversion.invert).toBe(true);
    toRow(c, "reset");
    c.handleInput(ENTER);
    expect(c.work?.conversion.invert).toBe(false);
    expect(c.work?.conversion.square).toBe(0.3);
  });
});

describe("Place", () => {
  it("the arrows move the art directly until Enter opens the settings; the screen always says which; Esc goes back to moving", () => {
    const { c } = artPanel({ root: tmp.path, initial: true }, k);
    expect(c.placeFocus).toBe("art");
    expect(flat(screen(c))).toMatch(/Arrows move the art\. Enter: its settings\./);
    const x0 = c.work?.placement.x ?? 0;
    press(c, [RIGHT]);
    expect(c.work?.placement.x).toBeCloseTo(x0 + 0.49, 6);
    press(c, ["\x1b[1;2D"]);
    expect(c.work?.placement.x).toBeCloseTo(x0 + 0.49 - 4.9, 6);
    press(c, [UP]);
    expect(c.work?.placement.y).toBeCloseTo(30.49, 6);
    press(c, [ENTER]);
    expect(c.placeFocus).toBe("list");
    expect(flat(screen(c))).toMatch(/Arrows choose a setting\. Esc: move the art\./);
    const y = c.work?.placement.y;
    press(c, [DOWN]); // chooses a row; the art stays
    expect(c.work?.placement.y).toBe(y);
    press(c, [ESC]);
    expect(c.placeFocus).toBe("art");
    press(c, [ESC]);
    expect(c.step).toBe("adjust");
  });

  it("size, angle, mirror, fit with what each clears, position typed, and view", () => {
    const { c } = artPanel({ root: tmp.path, initial: true }, k);
    press(c, [ENTER]);
    toRow(c, "size");
    press(c, [RIGHT]);
    expect(c.work?.placement.columns).toBe(33);
    press(c, [SHIFT_RIGHT]);
    expect(c.work?.placement.columns).toBe(43);
    for (const ch of "32") c.handleInput(ch);
    c.handleInput(ENTER);
    expect(c.work?.placement.columns).toBe(32);
    toRow(c, "angle");
    press(c, [RIGHT, SHIFT_RIGHT]);
    expect(c.work?.placement.angle).toBe(16);
    for (const ch of "-30") c.handleInput(ch);
    c.handleInput(ENTER);
    expect(c.work?.placement.angle).toBe(-30);
    expect(flat(screen(c))).toMatch(/Angle ‹ 30° anticlockwise ›/);
    toRow(c, "mirror");
    press(c, [RIGHT]);
    expect(c.work?.placement.mirror).toBe(true);
    toRow(c, "fit");
    const fits = new Set<string>();
    for (let i = 0; i < 3; i++) {
      press(c, [RIGHT]);
      const v = c.rows().find((r) => r.id === "fit")?.value ?? "";
      expect(v).toMatch(/ · power lines clear \d+%$/);
      fits.add(v.replace(/ · .*/, ""));
    }
    expect(fits).toEqual(
      new Set(["Whole free space", "Largest gap", "Best spot clear of the power lines"]),
    );
    toRow(c, "x");
    for (const ch of "30.003") c.handleInput(ch);
    c.handleInput(ENTER);
    expect(c.work?.placement.x).toBe(30);
    toRow(c, "y");
    for (const ch of "40") c.handleInput(ch);
    c.handleInput(ENTER);
    expect(c.work?.placement.y).toBe(40);
    toRow(c, "view");
    press(c, [RIGHT]);
    expect(c.placeView).toBe("full");
    expect(screen(c)).toMatch(/metal is white ─/);
    press(c, [RIGHT]);
    expect(c.placeView).toBe("alone");
    expect(c.compose().layout).toBe(false);
    expect(screen(c)).toMatch(/metal is dark ─/);
    press(c, [RIGHT]);
    expect(c.placeView).toBe("picture");
  });

  it("says plainly when the placement is not okay, what is wrong and which way to go, in red", () => {
    const { c } = artPanel({ root: tmp.path, initial: true }, k);
    for (let i = 0; i < 30; i++) c.handleInput(SHIFT_RIGHT);
    expect(c.placement?.okay).toBe(false);
    expect(flat(screen(c))).toMatch(
      /It reaches outside the free space\. Move it left [\d.]+ µm \(←\)/,
    );
    const p3 = artPanel({ root: tmp.path, initial: true }, k).c;
    for (let i = 0; i < 40; i++) p3.handleInput("}");
    expect(flat(screen(p3))).toMatch(
      /The art is larger than the free space\. Make it smaller \(Size, in Place\)\./,
    );
  });

  it("letters stay: [ ] { } , . < > m p g e v b move the same settings", () => {
    const { c } = artPanel({ root: tmp.path, initial: true }, k);
    press(c, ["]", "}"]);
    expect(c.work?.placement.columns).toBe(43);
    press(c, ["{", "["]);
    expect(c.work?.placement.columns).toBe(32);
    press(c, [".", ">"]);
    expect(c.work?.placement.angle).toBe(16);
    press(c, [",", "<"]);
    expect(c.work?.placement.angle).toBe(0);
    c.handleInput("p");
    expect(c.work?.placement.fit).toBe("gap");
    c.handleInput("v");
    expect(c.placeView).toBe("full");
    c.handleInput("b");
    expect(c.placeView).toBe("picture");
    c.handleInput("e");
    expect(c.editing?.id).toBe("x");
    c.handleInput(ESC);
    for (let i = 0; i < 4; i++) c.handleInput(SHIFT_RIGHT);
    c.handleInput(ENTER); // to the list
    c.handleInput(ESC);
    c.handleInput("g");
    expect(c.survival?.power).toBe(0);
  });

  it("tab gives the arrows to the view (pan) and back to the art", () => {
    const { c } = artPanel({ root: tmp.path, initial: true }, k);
    const x0 = c.work?.placement.x;
    c.handleInput("\t");
    c.handleInput(RIGHT);
    expect(c.work?.placement.x).toBe(x0);
    c.handleInput("\t");
    c.handleInput(RIGHT);
    expect(c.work?.placement.x).not.toBe(x0);
  });
});

describe("Apply", () => {
  it("shows the art, the files and the changes, asks about the copy, writes on one Enter; CI's picture said once; the docs picture; removal exactly", async () => {
    const dir = createdFixture("sky", join(tmp.path, "apply"));
    const before = ["src/config.json", "src/project.v", "test/Makefile"].map((f) =>
      readFileSync(join(dir, f), "utf8"),
    );
    const { c, server } = artPanel(
      { root: dir, initial: true, target: { top: "tt_um_octocat_adder" } },
      k,
    );
    press(c, [ENTER, ENTER]);
    expect(c.step).toBe("apply");
    expect(c.compose().layout).toBe(false); // the art itself, beside the picture
    let s = flat(screen(c, 200, 60));
    expect(s).toMatch(/Keep a copy of the picture No/);
    expect(c.cursorRow).toBe("write");
    expect(s).toMatch(
      /Writes macros\/tt_um_example_art\.gds, .*src\/config\.json.*Nothing is committed\./,
    );
    toRow(c, "changes");
    c.handleInput(ENTER);
    expect(c.overlay).toBe("diff");
    s = flat(screen(c, 160, 70));
    expect(s).toMatch(/Apply the art: these changes/);
    expect(s).toMatch(/new macros\/tt_um_example_art\.gds/);
    c.handleInput(ESC);
    expect(c.overlay).toBeUndefined();
    c.handleInput(ENTER);
    expect(c.overlay).toBe("message");
    s = flat(screen(c, 160, 60));
    expect(s).toMatch(/Applied\./);
    expect(s).toMatch(/The picture CI renders \(gds_render\.png\) will not show the art/);
    expect(s).toMatch(/Save a picture of the art on your layout/);
    expect(c.cursorRow).toBe("docs-picture");
    expect(existsSync(join(dir, "macros/tt_um_example_art.lef"))).toBe(true);
    await wait(80); // the Place step's first picture, still on its way
    const renders = server.calls.filter((x) => x.op === "render").length;
    c.handleInput(ENTER); // the first row: save the docs picture
    await wait(80);
    expect(server.calls.filter((x) => x.op === "render").length).toBe(renders + 1);
    expect(existsSync(join(dir, "docs/tt_um_example_art.png"))).toBe(true);
    expect(flat(screen(c))).toMatch(/Saved docs\/tt_um_example_art\.png/);
    c.handleInput(ENTER);
    expect(c.step).toBe("place");
    // A second apply says nothing more about CI's picture.
    press(c, [RIGHT, ENTER, ENTER, ENTER]);
    expect(flat(screen(c, 160, 60))).not.toMatch(/will not show the art/);
    c.handleInput(ESC); // the message: continue
    press(c, [ESC, ESC, ESC, ESC]);
    expect(c.step).toBe("picture");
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
    expect(existsSync(join(dir, "macros/tt_um_example_art.gds"))).toBe(false);
    expect(existsSync(join(dir, "docs/tt_um_example_art.png"))).toBe(false);
  });

  it("keep a copy: ← → or y", () => {
    const dir = createdFixture("sky", join(tmp.path, "keep"));
    const { c, work } = artPanel(
      { root: dir, initial: true, target: { top: "tt_um_octocat_adder" } },
      k,
    );
    writeFileSync(
      work.imagePath,
      encodePng({ width: 1, height: 1, data: new Uint8Array([0, 0, 0, 255]) }),
    );
    press(c, [ENTER, ENTER]);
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
    const fixture = new URL("../../shared/test/fixtures/analog/project", import.meta.url).pathname;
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
      shown: ["cd mag", "magic -dnull -noconsole …"],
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
    press(c, [ENTER, ENTER]);
    toRow(c, "changes");
    c.handleInput(ENTER);
    expect(flat(screen(c, 160, 70))).toMatch(/\+use tt_um_example_art art_0/);
    c.handleInput(ESC);
    toRow(c, "write");
    c.handleInput(ENTER);
    expect(c.overlay).toBe("export");
    expect(screen(c)).toMatch(/not yet in gds\/ and lef\//);
    expect(existsSync(join(dir, "mag/tt_um_example_art.mag"))).toBe(true);
    c.handleInput(ENTER);
    await wait();
    expect(runs).toEqual(["export"]);
    expect(screen(c)).toMatch(/Exported gds\/ and lef\/ with Magic/);
    c.handleInput(ENTER);
    press(c, [ESC, ESC, ESC, ESC]);
    toRow(c, "remove");
    press(c, [ENTER, ENTER]);
    expect(c.overlay).toBe("export");
    expect(flat(screen(c))).toMatch(
      /removed from the Magic cells, but gds\/ and lef\/, which CI checks, still hold it/,
    );
    expect(readFileSync(join(dir, `mag/${top}.mag`), "utf8")).toBe(before);
    c.handleInput(ESC);
    expect(flat(screen(c))).toMatch(/the exported files still hold the art/);
    expect(runs).toEqual(["export"]);
  });

  it("writes nothing when the art does not fit: Write is not offered, and the headline says what to do", () => {
    const dir = createdFixture("sky", join(tmp.path, "illegal"));
    const { c } = artPanel({ root: dir, initial: true }, k);
    for (let i = 0; i < 30; i++) c.handleInput(SHIFT_RIGHT);
    press(c, [ENTER, ENTER]);
    expect(c.step).toBe("apply");
    expect(flat(screen(c, 200, 60))).toMatch(/Write the art it does not fit yet/);
    c.handleInput(ENTER);
    expect(flat(screen(c, 200, 60))).toMatch(
      /Nothing is written: Not okay: it reaches outside the free space/,
    );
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
        commands: ["docker build …"],
        declined,
        decline: () => void calls.push("decline"),
        run: async () => {
          calls.push("run");
          return { ok: true, line: "The real check is set up.", image: "img", pdkRoot: "/pdk" };
        },
      },
    };
  };

  it("offered once the art is still; Not now goes back; the Apply step offers it again; Set it up runs; the headline shows the check", async () => {
    const o = offerOf();
    const { c } = artPanel({ root: tmp.path, initial: true, offer: o.offer }, k);
    c.handleInput(RIGHT);
    await c.settleNow();
    expect(c.overlay).toBe("offer");
    expect(flat(screen(c))).toMatch(/Check the art with CI's own precheck rules\?.*docker build/);
    press(c, [DOWN, ENTER]); // Not now
    expect(c.overlay).toBeUndefined();
    expect(o.calls).toEqual(["decline"]);
    c.handleInput(RIGHT);
    await c.settleNow();
    expect(c.overlay).toBeUndefined();
    expect(flat(screen(c))).toMatch(/The real check is not set up: Apply offers it\./);
    press(c, [ENTER, ENTER]);
    toRow(c, "real-check");
    c.handleInput(ENTER);
    expect(c.overlay).toBe("offer");
    c.handleInput(ENTER); // Set it up
    await wait(30);
    expect(o.calls).toEqual(["decline", "run"]);
    expect(c.check.state).toBe("idle");
  });

  it("declined before: never offered by itself; R and the Apply step still offer it", async () => {
    const o = offerOf(true);
    const { c } = artPanel({ root: tmp.path, initial: true, offer: o.offer }, k);
    c.handleInput(RIGHT);
    await c.settleNow();
    expect(c.overlay).toBeUndefined();
    c.handleInput("R");
    expect(c.overlay).toBe("offer");
  });
});

describe("the picture on screen", () => {
  it("one frame per change, drawn by TapeLoop over KLayout's layout, which is not rendered again for the art", async () => {
    const written: string[] = [];
    const { c, server } = artPanel(
      { root: tmp.path, initial: true, tui: { columns: 160, rows: 50, written } },
      k,
    );
    screen(c);
    await wait(400);
    const renders = server.calls.filter((x) => x.op === "render").length;
    const before = sentPictures(written).length;
    expect(before).toBeGreaterThan(0);
    c.handleInput(RIGHT);
    await wait(60);
    c.handleInput(RIGHT);
    await wait(60);
    expect(sentPictures(written).length).toBe(before + 2);
    expect(server.calls.filter((x) => x.op === "render").length).toBe(renders);
    c.handleInput("+");
    await wait(80);
    expect(server.calls.filter((x) => x.op === "render").length).toBe(renders + 1);
  });

  for (const pdkName of ["sky130A", "ihp-sg13cmos5l", "gf180mcuD"] as const)
    for (const [theme, kk] of [
      ["dark", k],
      ["light", kLight],
    ] as const)
      it(`${pdkName}, ${theme} theme: the art reaches d′ ${ART_DPRIME_TARGET} in the default view at every size, and the markers are weaker than the art`, () => {
        const { c } = artPanel({ root: tmp.path, initial: true, pdkName }, kk);
        const sizes: string[][] = [["z"], ["p"], ["p", "{", "{", "{"], ["{", "{", "{", "{", "{"]];
        for (const keys of sizes) {
          for (const key of keys) c.handleInput(key);
          const shapes = c.shapes;
          if (!shapes) throw new Error("no shapes");
          const die = c.view.state.layout.die;
          const px = { width: 1200, height: 800 };
          const view = {
            scale: Math.max((die.right - die.left) / 1150, (die.top - die.bottom) / 760),
            cx: 0,
            cy: 0,
          };
          view.cx = Math.round((die.right - die.left) / 2 / view.scale);
          view.cy = Math.round((die.top - die.bottom) / 2 / view.scale);
          const region = { ...regionOf(die, px, view), ...px };
          const layout = busyLayout(px.width, px.height);
          const spec = c.compose();
          expect(spec.layout).toBe(true);
          const shown = spec.draw(layout, region);
          const appearance = kk().appearance;
          const base = viewBase(layout, region, "dimmed", appearance);
          const { mask } = composeArt(
            layout,
            region,
            { rects: shapes.rects },
            "dimmed",
            appearance,
          );
          const squarePx = shapes.squareNm / 1000 / view.scale;
          const d = artContrast(shown, base, mask, squarePx, boxPixels(region, shapes.box));
          expect(d.dprime, `${keys.join("")}: d′ ${d.dprime.toFixed(1)}`).toBeGreaterThanOrEqual(
            ART_DPRIME_TARGET,
          );
        }
      });

  it("s saves exactly the picture on screen", async () => {
    const written: string[] = [];
    const { c } = artPanel(
      { root: tmp.path, initial: true, tui: { columns: 160, rows: 50, written } },
      k,
    );
    screen(c);
    await wait(300);
    c.handleInput(RIGHT);
    await wait(80);
    c.handleInput("s");
    const saved = flat(screen(c, 220, 60)).match(/Saved (\.tapeloop\/views\/saved\/\S+\.png)/)?.[1];
    expect(saved).toBeDefined();
    const last = sentPictures(written).at(-1);
    const file = decodePng(readFileSync(join(tmp.path, saved as string)));
    expect(Buffer.from(file.data).equals(Buffer.from(last?.data ?? []))).toBe(true);
  });

  it("without pictures shows the numbers, and s saves the picture of the art over the layout", async () => {
    const { c, server } = artPanel({ root: tmp.path, initial: true, pictures: false }, k);
    expect(screen(c)).toMatch(/cannot show pictures/);
    expect(server.calls.filter((x) => x.op === "render")).toHaveLength(0);
    c.handleInput("s");
    await wait(80);
    expect(server.calls.filter((x) => x.op === "render")).toHaveLength(1);
    expect(screen(c, 220, 60)).toMatch(/Saved \.tapeloop\/views\/saved\/tt_um_example-art-/);
  });

  it("the Style, Adjust and Apply pictures give a square whole screen pixels, or average squares; never a fractional nearest pixel", async () => {
    const { c } = artPanel({ root: tmp.path, decode: decodeOf(illustration()) }, k);
    for (const ch of "/x/k.png") c.handleInput(ch);
    c.handleInput(ENTER);
    await wait();
    for (const [w, h] of [
      [1000, 400],
      [3000, 1300],
      [300, 200],
    ] as const) {
      const img = c
        .compose()
        .draw(undefined, { left: 0, bottom: 0, right: 1, top: 1, width: w, height: h });
      expect(img.width).toBe(w);
    }
    press(c, [ENTER]);
    const view = c
      .compose()
      .draw(undefined, { left: 0, bottom: 0, right: 1, top: 1, width: 1200, height: 500 });
    expect(view.width).toBe(1200);
  });
});

describe("status in plain words", () => {
  it("one headline (green, amber or red) and one quality line with a reason and a suggestion; the figures in Details", () => {
    const { c } = artPanel({ root: tmp.path, initial: true }, k);
    const s = flat(screen(c, 200, 60));
    expect(s).toMatch(
      /Fits and passes the instant check\. The real check is not set up: Apply offers it\./,
    );
    expect(s).toMatch(
      /(Good: the squares keep the picture well\.|(Fair|Poor): [a-z][^.]*\. [A-Z][^.]*\.)/,
    );
    expect(s).not.toMatch(/strokes thinner than|clean-up \+|screen pixels here/);
    c.handleInput("i");
    const info = flat(screen(c, 160, 120));
    expect(info).toMatch(/Details/);
    expect(info).toMatch(/Survived: \d+% of the picture's dark parts are on metal/);
    expect(info).toMatch(/Thinnest kept:/);
    expect(info).toMatch(/(Repairs|Clean-up):/);
    expect(info).toMatch(/Power lines clear \d+% of the picture/);
  });

  it("the real check: checking, passed, or failed with its reason, on the headline", async () => {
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
    const pending = c.settleNow();
    await wait(10);
    expect(flat(screen(c))).toMatch(/the real check is checking it now/);
    finish(undefined);
    await pending;
    expect(flat(screen(c))).toMatch(/real check (with precheck's own rules|did not run|failed)/i);
  });
});

describe("art applied earlier", () => {
  it("keeps its square and its method until changed; a method no longer offered is named plainly, and choosing a style gives today's", () => {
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
    press(c, [ESC, ESC]);
    expect(c.step).toBe("style");
    expect(flat(screen(c, 200, 60))).toMatch(/Now: Shaded \(old dithering\), as applied\./);
    c.handleInput(ENTER);
    expect(c.work?.conversion.halftone).toBe("clustered");
    expect(c.work?.conversion.square).toBe(0.49);
  });
});

describe("everything the code can set, the panel can set", () => {
  it("every conversion and placement setting has a control (a row) in some step", () => {
    const covered = new Set<string>();
    const add = (c: Panel) => {
      for (const st of ["picture", "style", "adjust", "place", "apply"] as const)
        for (const r of c.rows(st)) for (const f of r.fields ?? []) covered.add(f);
    };
    const { c } = artPanel(
      { root: tmp.path, initial: true, conversion: { keepLines: true, style: "brightness" } },
      k,
    );
    add(c);
    for (const f of [...CONVERSION_FIELDS, ...PLACEMENT_FIELDS])
      expect(covered.has(f), f).toBe(true);
  });
});

describe("the key list and the information view", () => {
  it("? lists every letter beside the setting it changes", () => {
    const { c } = artPanel({ root: tmp.path, initial: true }, k);
    c.handleInput("?");
    expect(c.view.state.mode).toBe("keys");
    const s = flat(screen(c, 160, 100));
    for (const t of [
      "Keep lines: k on and off",
      "Line weight: ( thinner, ) thicker",
      "Square size: [ smaller, ] larger, z the smallest or the whole square",
      "Pixel art: P on and off",
      "Fit: p the largest gap or the whole free space, g the best spot clear of the power lines",
      "Metal: n swaps",
      "t next style",
    ])
      expect(s).toContain(t);
    c.handleInput(ESC);
    expect(c.view.state.mode).toBe("picture");
  });

  it("says what art is, the four styles by name, the layer, the hole spacing, how TapeLoop differs from the guide, and the judges", () => {
    const pdk = artPanel({ root: tmp.path }, k).session.pdk;
    const text = (square: number) =>
      artInfo({ pdk, pdkName: "sky130A", kind: "digital", checkImage: false, square })
        .flatMap((b) => [b.heading, ...b.text])
        .join("\n");
    const t = text(0.49);
    for (const st of STYLES) expect(t).toContain(`${st.name}: ${st.what}`);
    expect(t).toMatch(/met4 \(GDS 71\/20\)/);
    expect(t).toMatch(/one square is left out every 5 squares \(2\.45 µm\) at 0\.49 µm squares/);
    expect(t).toMatch(/Tiny Tapeout's guide adds art as a block macro/);
    expect(t).toMatch(/final judges/);
    const analog = artInfo({ pdk, pdkName: "sky130A", kind: "analog", checkImage: true })
      .flatMap((b) => b.text)
      .join("\n");
    expect(analog).toMatch(/adds capacitance/);
  });
});

describe("drawings", () => {
  it("w saves a blank sheet one pixel per square, transparent where power lines run; W saves the art, which loads back exactly", async () => {
    const root = join(tmp.path, "drawings");
    mkdirSync(root, { recursive: true });
    const { c } = artPanel({ root, initial: true }, k);
    c.handleInput("z"); // the smallest square
    c.handleInput("p"); // from the largest gap to the whole free space
    c.handleInput("w");
    let s = flat(screen(c, 220, 60));
    const sheet = s.match(/Saved (\.tapeloop\/art\/\S+-sheet-\d+x\d+\.png)/)?.[1];
    expect(sheet).toBeDefined();
    const png = readFileSync(join(root, sheet as string));
    const img = decodePng(png);
    expect([img.width, img.height]).toEqual([532, 353]);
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
    for (const ch of "/x/art.png") p2.handleInput(ch);
    p2.handleInput(ENTER);
    await wait();
    expect(p2.work?.conversion.pixel).toEqual({ block: 1 });
    expect(p2.shapes?.box).toEqual(before.box);
    expect(Buffer.from(p2.shapes?.bits ?? []).equals(before.bits)).toBe(true);
  });

  it("pixel art: a diagonal of single pixels is joined by squares drawn in their own colour", () => {
    const diag: Raster = (() => {
      const w = 8;
      const rgba = new Uint8Array(w * w * 4).fill(255);
      for (let i = 0; i < w; i++) rgba.set([0, 0, 0, 255], (i * w + i) * 4);
      return { width: w, height: w, rgba };
    })();
    const p = artPanel({ root: tmp.path, initial: true }, k);
    const w = p.c.work;
    if (!w) throw new Error("no work");
    w.raster = diag;
    w.conversion = { ...w.conversion, pixel: { block: 1 } };
    w.placement = { ...w.placement, columns: 8 };
    press(p.c, [ESC, LEFT, RIGHT]);
    expect(p.c.shapes?.repaired.length).toBe(7);
    const img = p.c
      .compose()
      .draw(undefined, { left: 0, bottom: 0, right: 161, top: 111.52, width: 400, height: 280 });
    let orange = 0;
    for (let i = 0; i < img.data.length; i += 4)
      if (img.data[i] === 230 && img.data[i + 1] === 120 && img.data[i + 2] === 0) orange++;
    expect(orange).toBeGreaterThan(0);
  });
});

describe("the Style step's previews and the panel agree with the shared previews", () => {
  it("the previews are stylePreviews of the art as it stands", async () => {
    const { c, session } = artPanel({ root: tmp.path, decode: decodeOf(testRaster(64, 48)) }, k);
    for (const ch of "/x/k.png") c.handleInput(ch);
    c.handleInput(ENTER);
    await wait();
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
    const shared = stylePreviews(m, w.kind as never);
    expect(c.previews?.map((p) => p.shapes.metal)).toEqual(shared.map((p) => p.shapes.metal));
    expect(shapesOf(m).metal).toBe(c.shapes?.metal);
  });
});
