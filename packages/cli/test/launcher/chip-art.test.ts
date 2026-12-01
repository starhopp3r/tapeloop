// biome-ignore-all lint/suspicious/noControlCharactersInRegex: Kitty graphics commands start with ESC.
// /chip-art in a real terminal (ADR 0013 and ADR 0006, Amendments, 2026-12-02), with the stand-in
// renderer and picture reader (fixtures/fake-klayout.cjs) and a docker that has no images, on
// sky130A, ihp-sg13cmos5l, gf180mcuD and SKY analog:
// - the whole flow with the arrows, Tab, Enter and Esc only: a picture the project has, a style,
//   adjusted, placed, written; going back keeps the settings;
// - one frame on every step: the picture box, the settings column, its help under the rule, the
//   caption, the two status lines and the keys in the same place on every step, at several sizes;
//   labels left and values right-aligned in one column; each style's caption directly under its
//   preview; the panel wholly on screen and the picture only inside its box, every frame;
// - the hints never hold a bare letter, and no status line is cut with "…";
// - reopening as left and removing exactly; a terminal without pictures; a narrow terminal.
// The real tools are in packages/shared/test/integration/art.test.ts and chip-art-live.test.ts.
import {
  chmodSync,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { loadPins, pdkRootFor, STYLES, toolDirs } from "@tapeloop/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createdFixture } from "../../../shared/test/helpers.ts";
import { makeSandbox, type Sandbox } from "../helpers.ts";
import { answerPlain, kittyTerminal, PLACEHOLDER } from "../kitty-terminal.ts";
import { PtySession } from "../pty.ts";
import { LiveScreen, type Screen } from "../screen.ts";

const FAKE = new URL("../fixtures/fake-klayout.cjs", import.meta.url);
const FIX = new URL("../../../shared/test/fixtures/", import.meta.url).pathname;
const settle = (ms = 400) => new Promise((r) => setTimeout(r, ms));

const UP = "\x1b[A";
const DOWN = "\x1b[B";
const RIGHT = "\x1b[C";
const LEFT = "\x1b[D";
const ENTER = "\r";
const ESC = "\x1b";
const TAB = "\t";

const CASES = [
  { template: "sky", pdk: "sky130A", def: "sky", top: "tt_um_octocat_adder" },
  { template: "ihp", pdk: "ihp-sg13cmos5l", def: "ihp", top: "tt_um_octocat_adder" },
  { template: "gf", pdk: "gf180mcuD", def: "gf", top: "tt_um_octocat_adder" },
  { template: "sky-analog", pdk: "sky130A", def: undefined, top: "tt_um_tapeloop_analog" },
] as const;
type Case = (typeof CASES)[number];

interface Project {
  dir: string;
  env: Record<string, string>;
  cell: string;
}

/** A project of a template (hardened, or analog exported), the stand-in tools, a picture in it. */
function project(sb: Sandbox, c: Case = CASES[0]): Project {
  let dir: string;
  if (c.def) {
    dir = createdFixture(c.template, sb.cwd);
    mkdirSync(join(dir, "runs/wokwi/final/gds"), { recursive: true });
    mkdirSync(join(dir, "runs/wokwi/final/def"), { recursive: true });
    writeFileSync(join(dir, `runs/wokwi/final/gds/${c.top}.gds`), "not really a GDS");
    copyFileSync(
      join(FIX, "art", "def", `${c.def}.def`),
      join(dir, `runs/wokwi/final/def/${c.top}.def`),
    );
  } else {
    dir = join(sb.cwd, "analog");
    cpSync(join(FIX, "analog", "project"), dir, { recursive: true });
    mkdirSync(join(dir, ".tapeloop"), { recursive: true });
    writeFileSync(
      join(dir, ".tapeloop/project.json"),
      `${JSON.stringify({ schemaVersion: 1, template: "sky-analog", pdk: "sky130A" }, null, 2)}\n`,
    );
  }
  const dirs = toolDirs(sb.home);
  for (const venv of ["klayout-0.30.8", "pillow-13.0.0"]) {
    const bin = join(dirs.venvs, venv, "bin");
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(bin, "python"), `#!${process.execPath}\n${readFileSync(FAKE, "utf8")}`);
    chmodSync(join(bin, "python"), 0o755);
  }
  const pin = loadPins().templates[c.template];
  if (!pin) throw new Error(c.template);
  const tech = join(pdkRootFor(dirs, pin), c.pdk, "libs.tech", "klayout", "tech");
  mkdirSync(tech, { recursive: true });
  writeFileSync(join(tech, `${c.pdk}.lyp`), "<layer-properties/>\n");
  // A docker that has no images, so nothing real runs; the check image is declined.
  const bin = join(sb.root, "bin");
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, "docker"), "#!/bin/sh\necho 'Error: No such image' >&2\nexit 1\n");
  chmodSync(join(bin, "docker"), 0o755);
  mkdirSync(join(sb.home, ".tapeloop"), { recursive: true });
  writeFileSync(
    join(sb.home, ".tapeloop", "tapeloop.json"),
    JSON.stringify({ art: { checkImage: "declined" } }),
  );
  // A picture in the project, so the Picture step lists it.
  writeFileSync(join(dir, "logo.png"), Buffer.from("89504e470d0a1a0a0000000d49484452", "hex"));
  return {
    dir,
    cell: `${c.top}_art`,
    env: {
      FAKE_KLAYOUT_LOG: join(sb.root, "fake-klayout.log"),
      PATH: `${bin}:${process.env.PATH ?? ""}`,
    },
  };
}

/** The panel in one frame: its border rows and columns. */
function panelIn(s: Screen) {
  const title = s.rows.findIndex((r) => r.includes("╭─ Chip art · "));
  if (title < 0) return undefined;
  const bottom = s.rows.findIndex((r, i) => i > title && r.includes("╰"));
  const row = s.rows[title] ?? "";
  return { title, bottom, left: [...row].indexOf("╭"), right: [...row].lastIndexOf("╮") };
}

/** Where everything is in a frame: the rectangles the fixed frame keeps on every step. */
export interface FrameRects {
  box: { x0: number; y0: number; x1: number; y1: number };
  columnX: number;
  ruleY: number;
  captionY: number;
  statusY: number;
  keysY: number;
  stepBarY: number;
  hint: string;
}

const COLUMN = 38;

function rects(s: Screen): FrameRects | undefined {
  const f = panelIn(s);
  if (!f || f.bottom < 0) return undefined;
  const chars = (y: number) => (s.cells[y] ?? []).map((c) => [...c][0] ?? " ");
  let y0 = -1;
  let x0 = -1;
  for (let y = f.title + 1; y < f.bottom && y0 < 0; y++) {
    const c = chars(y);
    const at = c.findIndex((ch, i) => i > f.left + 1 && (ch === "┌" || ch === "+"));
    if (at >= 0 && at < f.left + 6) {
      y0 = y;
      x0 = at;
    }
  }
  if (y0 < 0) return undefined;
  const top = chars(y0);
  let x1 = x0 + 1;
  while (x1 < top.length && top[x1] !== "┐") x1++;
  let y1 = y0 + 1;
  while (y1 < f.bottom && chars(y1)[x0] !== "└") y1++;
  const columnX = x1 + 1 + 3;
  let ruleY = -1;
  for (let y = y0; y <= y1; y++)
    if (
      chars(y)
        .slice(columnX + 1, columnX + COLUMN - 1)
        .join("") === "─".repeat(COLUMN - 2)
    )
      ruleY = y;
  const stepBarY = s.rows.findIndex((r, i) => i > f.title && /[●○] 1 Picture/.test(r));
  const hint = (s.rows[f.title] ?? "").replace(/^.*─ ([^─]+) ─╮.*$/, "$1").trim();
  return {
    box: { x0, y0, x1, y1 },
    columnX,
    ruleY,
    captionY: y1 + 1,
    statusY: y1 + 3,
    keysY: f.bottom - 1,
    stepBarY,
    hint,
  };
}

/** The settings column's rows (between the heading and the rule) in a frame. */
function columnRows(s: Screen, r: FrameRects): string[] {
  const out: string[] = [];
  for (let y = r.box.y0 + 1; y < r.ruleY; y++)
    out.push((s.cells[y] ?? []).slice(r.columnX, r.columnX + COLUMN).join(""));
  return out;
}

/** Problems with the column's alignment: every value ends in the same column. */
function alignment(rows: readonly string[]): string[] {
  const bad: string[] = [];
  for (const row of rows) {
    const inner = row.replace(/[▌▐]/g, " ");
    const m = /^ {2}(\S.*?\S|\S)( {2,})(\S.*?)( ›)?\s*$/.exec(inner);
    if (!m) continue;
    const end = (m[1]?.length ?? 0) + 2 + (m[2]?.length ?? 0) + (m[3]?.length ?? 0) - 1;
    if (end !== COLUMN - 5) bad.push(`value ends at ${end}: "${row}"`);
  }
  return bad;
}

/** Each style preview's caption is on the row right under its frame. */
function captionsUnderPreviews(s: Screen, r: FrameRects): string[] {
  const bad: string[] = [];
  let found = 0;
  for (let y = r.box.y0 + 1; y < r.box.y1; y++) {
    const c = (s.cells[y] ?? []).map((ch) => [...ch][0] ?? " ");
    for (let x = r.box.x0 + 1; x < r.box.x1; x++) {
      if (c[x] !== "└" && c[x] !== "╚") continue;
      found++;
      const under = (s.cells[y + 1] ?? []).slice(x, x + 30).join("");
      if (!STYLES.some((st) => under.trim().startsWith(st.name.split(" ")[0] ?? "")))
        bad.push(`no caption under the frame at ${x},${y}: "${under}"`);
    }
  }
  if (found === 0) bad.push("no preview frames");
  return bad;
}

/** The hints row (the last text row inside the panel). */
function hintsRow(s: Screen): string {
  const f = panelIn(s);
  if (!f || f.bottom < 1) return "";
  return (s.rows[f.bottom - 1] ?? "").replace(/^[\s│]+|[\s│]+$/g, "");
}

/** A bare letter in the hints. */
function bare(hint: string): boolean {
  return hint.split(" · ").some((part) => {
    const t = part.trim().split(/\s+/);
    return t.some((tok, i) => /^[A-Za-z]$/.test(tok) && !(tok === "a" && i > 0));
  });
}

/** Waits for text that appears after this point of the session. */
async function fresh(s: PtySession, needle: string, timeoutMs = 30_000): Promise<void> {
  const from = s.text().length;
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (s.text().slice(from).includes(needle)) return;
    await settle(50);
  }
  throw new Error(`"${needle}" did not appear`);
}

async function keys(s: PtySession, list: readonly string[], ms = 150): Promise<void> {
  for (const k of list) {
    s.write(k);
    await settle(ms);
  }
}

/** A session with the live screen model and the checks every frame gets. */
function watch(s: PtySession, cols: number, rows: number) {
  const live = new LiveScreen(cols, rows);
  const problems: string[] = [];
  let last: Screen | undefined;
  const look = async (at: string): Promise<Screen | undefined> => {
    const all = await live.feed(s.raw);
    last = all.at(-1) ?? last;
    for (const [i, sc] of all.entries()) {
      const f = panelIn(sc);
      if (!f) continue;
      if (f.title < 0 || f.bottom < 0 || f.bottom >= live.rows)
        problems.push(`${at} ${i}: rows ${f.title}–${f.bottom}`);
      if (f.left < 0 || f.right >= live.cols)
        problems.push(`${at} ${i}: columns ${f.left}–${f.right}`);
      const r = rects(sc);
      for (const [y, row] of sc.rows.entries()) {
        if (!row.includes(PLACEHOLDER)) continue;
        const xs = (sc.cells[y] ?? []).flatMap((ch, x) => (ch.startsWith(PLACEHOLDER) ? [x] : []));
        if (!r || y <= r.box.y0 || y >= r.box.y1 || xs.some((x) => x <= r.box.x0 || x >= r.box.x1))
          problems.push(
            `${at} ${i}: picture outside its box at row ${y} (box ${JSON.stringify(r?.box)}, cells ${xs[0]}–${xs.at(-1)})\n${sc.rows.join("\n")}`,
          );
      }
      const h = hintsRow(sc);
      if (bare(h)) problems.push(`${at} ${i}: a bare letter in "${h}"`);
      if (r)
        for (const y of [r.statusY, r.statusY + 1])
          if ((sc.rows[y] ?? "").includes("…")) problems.push(`${at} ${i}: cut "${sc.rows[y]}"`);
    }
    return last;
  };
  const until = async (re: RegExp, at: string, ms = 20_000): Promise<Screen> => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const sc = await look(at);
      if (sc && re.test(sc.rows.join("\n"))) return sc;
      await settle(100);
    }
    throw new Error(`${at}: ${re} not on screen:\n${(last?.rows ?? []).join("\n")}`);
  };
  return { live, problems, look, until, last: () => last };
}

describe("/chip-art in a terminal", () => {
  let sb: Sandbox;
  beforeEach(() => {
    sb = makeSandbox();
  });
  afterEach(() => sb.cleanup());

  for (const c of CASES)
    it(`${c.template} (${c.pdk}): the whole flow with the arrows, Tab, Enter and Esc; one frame on every step, aligned, the captions under their previews, the help in its place; back keeps the settings`, async () => {
      const p = project(sb, c);
      const cols = 150;
      const rows = 46;
      const s = new PtySession({ ...sb, cwd: p.dir }, ["--tui-mode", "fullscreen"], p.env, {
        cols,
        rows,
        raw: true,
      });
      const term = kittyTerminal(s);
      const w = watch(s, cols, rows);
      const sent: string[] = [];
      const press = async (...ks: string[]) => {
        for (const k of ks) sent.push(k);
        await keys(s, ks);
      };
      const frameAt: Record<string, FrameRects> = {};
      const steady = async (re: RegExp, at: string) => {
        await settle(500);
        const sc = await w.until(re, at);
        const r = rects(sc);
        if (!r) throw new Error(`${at}: no frame:\n${sc.rows.join("\n")}`);
        frameAt[at] = r;
        if (process.env.SHOW_FRAMES)
          process.stdout.write(
            `\n== ${at} ${JSON.stringify(r)}\n${sc.cells.map((l) => l.map((ch) => (ch.startsWith(PLACEHOLDER) ? "#" : ch)).join("")).join("\n")}\n`,
          );
        expect(alignment(columnRows(sc, r)), at).toEqual([]);
        expect(r.ruleY, `${at}: the rule`).toBe(r.box.y1 - 3);
        expect(r.hint, `${at}: the title's right side`).toBe(
          `${c.pdk} · ${c.pdk === "sky130A" ? "met4" : "Metal4"}`,
        );
        return { sc, r };
      };
      try {
        await s.waitForText("Chip design harness for Tiny Tapeout");
        await s.command("/chip-art");
        await steady(/● 1 Picture[\s\S]*PICTURE/, "picture, none yet");
        // "Choose a picture…" is chosen: Enter opens the path field, ↓ the picture the project has.
        await press(ENTER, DOWN);
        await w.until(/logo\.png/, "the path field");
        await press(ENTER);
        await steady(/Use this picture/, "picture");
        await press(ENTER);
        const st = await steady(/● 2 Style[\s\S]*STYLE/, "style");
        await settle(800);
        const st2 = (await w.look("style captions")) ?? st.sc;
        expect(captionsUnderPreviews(st2, st.r)).toEqual([]);
        // The arrows choose a style; Tab to the settings and back.
        await press(RIGHT, DOWN, TAB, TAB, LEFT, UP, ENTER);
        await steady(/● 3 Adjust[\s\S]*ADJUST/, "adjust");
        const cutoff = async () =>
          Number(
            (((await w.look("cut-off"))?.rows ?? []).join("\n").match(/Cut-off\s+‹?\s*(\d+)/) ??
              [])[1],
          );
        const before = await cutoff();
        await press(RIGHT);
        await w.until(new RegExp(`Cut-off\\s+‹ ${before + 1}`), "cut-off changed");
        // Back to the picture and forward again: the setting is kept.
        await press(ESC, ESC);
        await w.until(/● 1 Picture/, "back to the picture");
        await press(ENTER, ENTER);
        await w.until(/● 3 Adjust/, "forward to adjust");
        await w.until(new RegExp(`Cut-off\\s+‹ ${before + 1}`), "cut-off kept");
        await press(ENTER);
        await steady(/● 4 Place[\s\S]*PLACE/, "place");
        const left = async () =>
          (((await w.look("left edge"))?.rows ?? [])
            .join("\n")
            .match(/Left edge\s+(-?[\d.]+) µm/) ?? [])[1];
        const x0 = await left();
        expect(x0).toBeDefined();
        await press(LEFT);
        const end = Date.now() + 10_000;
        while ((await left()) === x0 && Date.now() < end) await settle(100);
        expect(await left()).not.toBe(x0);
        // Tab gives the arrows to the settings, and back to the art.
        await press(TAB, DOWN, UP, TAB);
        await press(ENTER);
        await steady(/● 5 Apply[\s\S]*APPLY/, "apply");
        await w.until(/Keep a copy of the picture/, "the copy asked");
        // Every step's frame in the same place.
        const all = Object.entries(frameAt);
        for (const [at, r] of all) expect(r, at).toEqual(all[0]?.[1]);
        await press(ENTER);
        await w.until(/Applied\.|Export the layout now\?/, "applied");
        await press(ESC);
        await settle(500);
        if (c.def) expect(existsSync(join(p.dir, `macros/${p.cell}.gds`))).toBe(true);
        else expect(existsSync(join(p.dir, `mag/${p.cell}.mag`))).toBe(true);
        const art = JSON.parse(readFileSync(join(p.dir, ".tapeloop/project.json"), "utf8")).art;
        expect(art[0].conversion.threshold).toBe(before + 1);
        expect(JSON.stringify(art)).not.toContain(sb.root);
        for (const k of sent) expect([UP, DOWN, LEFT, RIGHT, ENTER, ESC, TAB]).toContain(k);
        expect(w.problems.slice(0, 5).join("\n")).toBe("");
      } finally {
        term.stop();
        await s.quit();
      }
    }, 240_000);

  it("one frame at several sizes: on every step the same rectangles, aligned, in view", async () => {
    const p = project(sb);
    const s = new PtySession({ ...sb, cwd: p.dir }, ["--tui-mode", "fullscreen"], p.env, {
      cols: 150,
      rows: 46,
      raw: true,
    });
    const term = kittyTerminal(s);
    const w = watch(s, 150, 46);
    try {
      await s.waitForText("Chip design harness for Tiny Tapeout");
      await s.command("/chip-art");
      await w.until(/● 1 Picture/, "opened", 60_000);
      await keys(s, [ENTER, DOWN]);
      await w.until(/logo\.png/, "listed");
      await keys(s, [ENTER]);
      await w.until(/Use this picture/, "read");
      for (const [cols, rows] of [
        [200, 56],
        [120, 40],
        [90, 30],
        [150, 46],
      ] as const) {
        w.live.resize(cols, rows);
        term.resize(cols, rows);
        await settle(900);
        const seen: [string, FrameRects][] = [];
        const marks: [string, RegExp][] = [
          ["picture", /● 1 Picture/],
          ["style", /● 2 Style/],
          ["adjust", /● 3 Adjust/],
          ["place", /● 4 Place/],
          ["apply", /● 5 Apply/],
        ];
        for (const [i, [name, re]] of marks.entries()) {
          if (i > 0) await keys(s, [ENTER]);
          await settle(600);
          const sc = await w.until(re, `${name} at ${cols}×${rows}`);
          const r = rects(sc);
          expect(r, `${name} at ${cols}×${rows}`).toBeDefined();
          if (!r) continue;
          expect(alignment(columnRows(sc, r)), `${name} at ${cols}×${rows}`).toEqual([]);
          if (name === "style") expect(captionsUnderPreviews(sc, r)).toEqual([]);
          seen.push([name, r]);
        }
        for (const [name, r] of seen) expect(r, `${name} at ${cols}×${rows}`).toEqual(seen[0]?.[1]);
        await keys(s, [ESC, ESC, ESC, ESC]);
        await w.until(/● 1 Picture/, `back at ${cols}×${rows}`);
      }
      expect(w.problems.slice(0, 5).join("\n")).toBe("");
      await keys(s, ["q"]);
    } finally {
      term.stop();
      await s.quit();
    }
  }, 240_000);

  it("reopens the art as it was left, and removes it exactly with the arrows and Enter", async () => {
    const p = project(sb);
    const original = ["src/config.json", "src/project.v", "test/Makefile"].map((f) =>
      readFileSync(join(p.dir, f), "utf8"),
    );
    const s = new PtySession({ ...sb, cwd: p.dir }, [], p.env, { cols: 150, rows: 46 });
    const term = kittyTerminal(s);
    try {
      await s.waitForText("Chip design harness for Tiny Tapeout");
      await s.command("/chip-art");
      await s.waitForText("● 1 Picture", 60_000);
      await keys(s, [ENTER, DOWN, ENTER]);
      await s.waitForText("Use this picture");
      await keys(s, [ENTER]);
      await s.waitForText("● 2 Style");
      await keys(s, [ENTER, ENTER, ENTER]);
      await s.waitForText("● 5 Apply");
      await settle(800);
      await keys(s, [ENTER]);
      await s.waitForText("Applied.");
      await keys(s, [ESC, "q"]);
      await settle(800);
      expect(existsSync(join(p.dir, `macros/${p.cell}.gds`))).toBe(true);
      const reopened = fresh(s, "● 4 Place", 60_000);
      await s.command("/chip-art");
      await reopened;
      await settle(600);
      const listed = fresh(s, "Remove the art from this project");
      await keys(s, [ESC, ESC, ESC]);
      await listed;
      await keys(s, [DOWN, DOWN, DOWN, DOWN]);
      const shown = fresh(s, "Remove the art: these changes");
      await keys(s, [ENTER]);
      await shown;
      const removed = fresh(s, "Removed:");
      await keys(s, [ENTER]);
      await removed;
      await keys(s, [ESC, ESC]);
      await settle(800);
      expect(
        ["src/config.json", "src/project.v", "test/Makefile"].map((f) =>
          readFileSync(join(p.dir, f), "utf8"),
        ),
      ).toEqual(original);
      expect(existsSync(join(p.dir, "macros"))).toBe(false);
      expect(
        JSON.parse(readFileSync(join(p.dir, ".tapeloop/project.json"), "utf8")).art,
      ).toBeUndefined();
    } finally {
      term.stop();
      await s.quit();
    }
  }, 180_000);

  it("in a narrow terminal asks for room, keeping the way out; ? opens the help with every key", async () => {
    const p = project(sb);
    const s = new PtySession({ ...sb, cwd: p.dir }, [], p.env, { cols: 70, rows: 34 });
    const term = kittyTerminal(s);
    try {
      await s.waitForText("Chip design harness for Tiny Tapeout");
      await s.command("/chip-art");
      await s.waitForText("more room", 60_000);
      term.resize(100, 34);
      await settle(800);
      await s.waitForText("● 1 Picture");
      await keys(s, ["?"]);
      await s.waitForText("KEYS");
      await keys(s, [ESC, "i"]);
      await s.waitForText("INFORMATION");
      await keys(s, [ESC, "q"]);
    } finally {
      term.stop();
      await s.quit();
    }
  }, 120_000);

  it("without relative placements the art and the layout come as one picture", async () => {
    const p = project(sb);
    const s = new PtySession({ ...sb, cwd: p.dir }, [], p.env, { cols: 150, rows: 46 });
    const term = kittyTerminal(s, { width: 10, height: 20 }, false);
    try {
      await s.waitForText("Chip design harness for Tiny Tapeout");
      await s.command("/chip-art");
      await s.waitForText("● 1 Picture", 60_000);
      await keys(s, [ENTER, DOWN, ENTER]);
      await s.waitForText("Use this picture");
      await keys(s, [ENTER, ENTER, ENTER]);
      await s.waitForText("● 4 Place");
      await settle(1500);
      await keys(s, [LEFT]);
      await settle(1500);
      expect(s.raw).not.toMatch(/\x1b_Ga=p,i=\d+,p=7,/);
      await keys(s, ["q"]);
    } finally {
      term.stop();
      await s.quit();
    }
  }, 120_000);

  it("in a terminal without pictures gives the numbers and the same steps, and s saves a picture", async () => {
    const p = project(sb);
    const s = new PtySession({ ...sb, cwd: p.dir }, [], p.env, { cols: 120, rows: 40 });
    const stop = answerPlain(s);
    try {
      await s.waitForText("Chip design harness for Tiny Tapeout");
      await s.command("/chip-art");
      await s.waitForText("Picture", 30_000);
      await keys(s, [ENTER, DOWN, ENTER]);
      await s.waitForText("cannot show pictures");
      await keys(s, [ENTER, ENTER, ENTER]);
      const saved = fresh(s, "Saved ");
      await keys(s, ["s"]);
      await saved;
      expect(s.raw).not.toContain(PLACEHOLDER);
      await keys(s, ["q"]);
    } finally {
      stop();
      await s.quit();
    }
  }, 120_000);
});
