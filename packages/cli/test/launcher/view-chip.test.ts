// /view-chip in a real terminal (ADR 0012), with a stand-in renderer (fixtures/fake-klayout.cjs)
// that speaks the render server's protocol: the panel opens, keeps its size and position through
// zooming, panning, the layer list and the information view, keeps one blank row above and below
// its drawing area, follows a resize, and closes leaving no image on screen, no image in the
// terminal's memory and no renderer process. A terminal that does not answer Kitty's query gets the
// message and never a picture. Print and JSON modes write the whole chip to a file. The real
// renderer is tested in packages/shared/test/integration/view-fidelity.test.ts.
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createdFixture } from "../../../shared/test/helpers.ts";
import { FAUX_ARGS, makeSandbox, runLauncher, type Sandbox, snapshotTree } from "../helpers.ts";
import {
  answerKitty,
  answerPlain,
  deletions,
  kittyTerminal,
  PLACEHOLDER,
  pictures,
  pngSize,
} from "../kitty-terminal.ts";
import { PtySession } from "../pty.ts";
import { frames, LiveScreen, type Screen } from "../screen.ts";

const FAKE = new URL("../fixtures/fake-klayout.cjs", import.meta.url);
const TOP = "tt_um_octocat_adder";
const settle = (ms = 500) => new Promise((r) => setTimeout(r, ms));

interface Project {
  dir: string;
  log: string;
}

/** A sky project with a layout, the stand-in renderer and a PDK layer file in the sandbox. */
function project(sb: Sandbox, { gds = true } = {}): Project {
  const dir = createdFixture("sky", sb.cwd);
  if (gds) {
    mkdirSync(join(dir, "runs/wokwi/final/gds"), { recursive: true });
    writeFileSync(join(dir, `runs/wokwi/final/gds/${TOP}.gds`), "not really a GDS");
  }
  const tools = join(sb.home, ".tapeloop", "toolchain");
  const bin = join(tools, "venvs", "klayout-0.30.8", "bin");
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, "python"), `#!${process.execPath}\n${readFileSync(FAKE, "utf8")}`);
  chmodSync(join(bin, "python"), 0o755);
  const tech = join(tools, "pdk", "librelane-3.0.14", "sky130A", "libs.tech", "klayout", "tech");
  mkdirSync(tech, { recursive: true });
  writeFileSync(join(tech, "sky130A.lyp"), "<layer-properties/>\n");
  return { dir, log: join(sb.root, "fake-klayout.log") };
}

const hasPicture = (s: Screen) => s.rows.some((r) => r.includes(PLACEHOLDER));

/** A row's cells: each visible character with the combining marks that follow it. */
function cellsOf(row: string): string[] {
  const out: string[] = [];
  for (const ch of row) {
    if (/\p{M}/u.test(ch) && out.length > 0) out[out.length - 1] += ch;
    else out.push(ch);
  }
  return out;
}

/** The panel in one frame: its border rows and columns, its keys row and its drawing rows. */
function panelIn(s: Screen) {
  const title = s.rows.findIndex((r) => r.includes("╭─ Chip · "));
  if (title < 0) return undefined;
  const bottom = s.rows.findIndex((r, i) => i > title && r.includes("╰"));
  const cells = cellsOf(s.rows[title] ?? "");
  const left = cells.indexOf("╭");
  const right = cells.lastIndexOf("╮");
  const drawn = s.rows.flatMap((r, i) => (r.includes(PLACEHOLDER) ? [i] : []));
  return { title, bottom, left, right, keys: bottom - 1, drawn };
}

/** Every placeholder cell on a screen, as [row, column]. */
function pictureCells(s: Screen): [number, number][] {
  return s.rows.flatMap((r, y) =>
    cellsOf(r).flatMap((c, x) => (c.startsWith(PLACEHOLDER) ? [[y, x] as [number, number]] : [])),
  );
}

/** The renders the stand-in logged: size and region. */
function renders(log: string): { w: number; h: number; box: number[] }[] {
  return [...readFileSync(log, "utf8").matchAll(/^render (\d+)x(\d+) ([-\d.,]+)/gm)].map((m) => ({
    w: Number(m[1]),
    h: Number(m[2]),
    box: (m[3] ?? "").split(",").map(Number),
  }));
}

/** Renderer processes still running: the stand-in logs "start <pid>" and "exit". */
function liveRenderers(log: string): number[] {
  if (!existsSync(log)) return [];
  const pids = [...readFileSync(log, "utf8").matchAll(/^start (\d+)/gm)].map((m) => Number(m[1]));
  return pids.filter((pid) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  });
}

describe("/view-chip in a terminal", () => {
  let sb: Sandbox;
  beforeEach(() => {
    sb = makeSandbox();
  });
  afterEach(() => sb.cleanup());

  it("opens, keeps its size through zoom, pan, layers and information, and closes leaving no image behind", async () => {
    const p = project(sb);
    const before = snapshotTree(p.dir);
    const cols = 120;
    const rows = 40;
    const s = new PtySession(
      { ...sb, cwd: p.dir },
      [],
      { FAKE_KLAYOUT_LOG: p.log },
      { cols, rows },
    );
    const stop = answerKitty(s);
    try {
      await s.waitForText("Chip design harness for Tiny Tapeout");
      await s.command("/view-chip");
      await s.waitForText("q close", 30_000);
      await settle();
      for (const key of ["+", "+", "\x1b[C", "\x1b[A", "l", " ", "\x1b", "i", "\x1b", "f"]) {
        s.write(key);
        await settle(400);
      }
      const open = await frames(s.raw, cols, rows);
      const withPanel = open.map(panelIn).filter((x) => x !== undefined);
      expect(withPanel.length).toBeGreaterThan(5);
      const first = withPanel[0];
      for (const f of withPanel) {
        // The same rectangle in every frame: it never changes size or moves.
        expect({ title: f.title, bottom: f.bottom, left: f.left }).toEqual({
          title: first?.title,
          bottom: first?.bottom,
          left: first?.left,
        });
        if (f.drawn.length > 0) {
          // One blank row between the title border and the drawing area, and between it and the keys.
          expect(f.drawn[0]).toBe(f.title + 2);
          expect(f.keys - (f.drawn.at(-1) ?? 0)).toBe(2);
          expect((f.drawn.at(-1) ?? 0) - (f.drawn[0] ?? 0) + 1).toBe(f.drawn.length);
        }
      }
      // The blank rows never hold a picture, in any frame.
      for (const sc of open) {
        const f = panelIn(sc);
        if (!f) continue;
        expect(sc.rows[f.title + 1]).not.toContain(PLACEHOLDER);
        expect(sc.rows[f.keys - 1]).not.toContain(PLACEHOLDER);
      }
      const log = readFileSync(p.log, "utf8");
      // Every picture was rendered at the drawing area's pixel size: 108 × 10 by 31 × 20.
      for (const m of log.matchAll(/^render (\d+)x(\d+)/gm))
        expect([m[1], m[2]]).toEqual(["1080", "620"]);
      expect(log).toMatch(/hidden=0$/m);
      for (const pic of pictures(s.raw)) {
        expect([pic.cols, pic.rows]).toEqual([108, 31]);
        expect(pngSize(pic.png)).toEqual({ width: 1080, height: 620 });
      }

      s.write("q");
      await settle(800);
      const closed = await frames(s.raw, cols, rows);
      expect(hasPicture(closed.at(-1) as Screen)).toBe(false);
      expect(closed.at(-1)?.rows.join("\n")).not.toContain("Chip · ");
      const sent = pictures(s.raw).map((x) => x.id);
      expect(sent.length).toBeGreaterThanOrEqual(4);
      expect(new Set(deletions(s.raw))).toEqual(new Set(sent));
      expect(liveRenderers(p.log)).toEqual([]);
      // A viewer: no stage evidence, no project file changed (pictures go to .tapeloop/views/).
      // Files only: creating .tapeloop/views/ changes .tapeloop/'s own time.
      const files = (t: Record<string, string>) =>
        Object.fromEntries(
          Object.entries(t).filter(
            ([k]) => !k.endsWith("/") && !k.startsWith(join(p.dir, ".tapeloop", "views")),
          ),
        );
      expect(files(snapshotTree(p.dir))).toEqual(files(before));
    } finally {
      stop();
      await s.quit();
    }
  }, 90_000);

  it("through changes of size and cell size, larger and smaller and in quick succession: always on screen, the picture inside its area, sharp at the new pixel size once settled, the same centre and zoom", async () => {
    const p = project(sb);
    const s = new PtySession(
      { ...sb, cwd: p.dir },
      ["--tui-mode", "fullscreen", ...FAUX_ARGS],
      { FAKE_KLAYOUT_LOG: p.log },
      { cols: 120, rows: 40, raw: true },
    );
    const term = kittyTerminal(s, { width: 10, height: 20 });
    const live = new LiveScreen(120, 40);
    const problems: string[] = [];
    /** Checks every frame since the last call; returns the last. */
    const check = async (at: string): Promise<Screen | undefined> => {
      const all = await live.feed(s.raw);
      for (const [i, sc] of all.entries()) {
        const f = panelIn(sc);
        const where = `${at}, frame ${i}`;
        const room = /needs (more )?room/i.test(sc.rows.join(" ").replace(/\s+/g, " "));
        if (!f) continue;
        if (f.title < 0 || f.bottom < 0 || f.bottom >= live.rows)
          problems.push(`${where}: rows ${f.title}–${f.bottom} on ${live.rows}`);
        if (f.left < 0 || f.right < 0 || f.right >= live.cols)
          problems.push(`${where}: columns ${f.left}–${f.right} on ${live.cols}`);
        for (const [y, x] of pictureCells(sc))
          if (y < f.title + 2 || y > f.keys - 2 || x < f.left + 3 || x > f.right - 3)
            problems.push(
              `${where}: picture at ${y},${x} outside the area (${f.title + 2}–${f.keys - 2}, ${f.left + 3}–${f.right - 3})`,
            );
        if (room) problems.push(`${where}: the panel and the room message at once`);
      }
      return all.at(-1);
    };
    const SETTLED = 1100;
    try {
      await s.waitForText("Chip design harness for Tiny Tapeout");
      await s.command("/view-chip");
      await s.waitForText("q close", 30_000);
      await settle();
      // Zoomed in and panned, so a resize keeps the view rather than fitting again.
      for (const key of ["+", "+", "\x1b[C"]) {
        s.write(key);
        await settle(400);
      }
      await check("opened");
      const base = renders(p.log).at(-1);
      if (!base) throw new Error("no render");
      const scaleOf = (r: { w: number; box: number[] }) =>
        ((r.box[2] ?? 0) - (r.box[0] ?? 0)) / r.w;
      const centreOf = (r: { w: number; h: number; box: number[] }) => ({
        x: (r.box[0] ?? 0) + Math.floor(r.w / 2) * scaleOf(r),
        y: (r.box[1] ?? 0) + Math.floor(r.h / 2) * scaleOf(r),
      });
      const scale0 = scaleOf(base);
      const centre0 = centreOf(base);
      const steps: {
        cols: number;
        rows: number;
        cell?: { width: number; height: number };
        quick?: boolean;
      }[] = [
        { cols: 100, rows: 34, cell: { width: 12, height: 24 } },
        { cols: 80, rows: 26, cell: { width: 15, height: 30 } },
        { cols: 90, rows: 30, quick: true },
        { cols: 110, rows: 36, quick: true },
        { cols: 96, rows: 32, cell: { width: 12, height: 25 } },
        { cols: 70, rows: 22, cell: { width: 17, height: 34 } },
        { cols: 30, rows: 12 },
        { cols: 140, rows: 40, cell: { width: 9, height: 18 } },
        { cols: 120, rows: 40, cell: { width: 10, height: 20 } },
      ];
      for (const step of steps) {
        await check(`before ${step.cols}×${step.rows}`);
        live.resize(step.cols, step.rows);
        term.resize(step.cols, step.rows, step.cell ?? term.cell);
        if (step.quick) {
          await settle(60);
          continue;
        }
        await settle(SETTLED);
        const last = await check(`${step.cols}×${step.rows}`);
        if (!last) throw new Error("no frame");
        const f = panelIn(last);
        if (step.cols === 30) {
          expect(f).toBeUndefined();
          expect(last.rows.join(" ").replace(/\s+/g, " ")).toMatch(/needs (more )?room/i);
          expect(pictureCells(last)).toEqual([]);
          continue;
        }
        if (!f) throw new Error(`no panel at ${step.cols}×${step.rows}`);
        if (process.env.VIEW_CHIP_DEBUG)
          console.log(`${step.cols}×${step.rows}`, JSON.stringify(f), "\n" + last.rows.map((r) => r.replace(/\u{10EEEE}[^\u{10EEEE}│]*/gu, "#")).join("\n"));
        const columns = f.right - f.left + 1 - 6;
        const rows = f.drawn.length;
        expect(f.drawn[0]).toBe(f.title + 2);
        expect(f.keys - (f.drawn.at(-1) ?? 0)).toBe(2);
        // Sharp at the drawing area's exact new pixel size: the last picture sent is that size,
        // placed on that area (rendered now, or read back from the cache).
        const want = [columns * term.cell.width, rows * term.cell.height];
        const sent = pictures(s.raw).at(-1);
        expect(sent && [sent.cols, sent.rows]).toEqual([columns, rows]);
        expect(sent && pngSize(sent.png)).toEqual({ width: want[0], height: want[1] });
        const r = renders(p.log)
          .reverse()
          .find((x) => x.w === want[0] && x.h === want[1]);
        // The same zoom and the same centre (to a pixel).
        if (!r) continue;
        // The stand-in logs regions to 0.001 µm: equal to that.
        expect(scaleOf(r) / scale0).toBeCloseTo(1, 4);
        const c = centreOf(r);
        expect(Math.abs(c.x - centre0.x)).toBeLessThanOrEqual(scale0 + 0.002);
        expect(Math.abs(c.y - centre0.y)).toBeLessThanOrEqual(scale0 + 0.002);
      }
      expect(problems).toEqual([]);
      s.write("q");
      await settle(800);
      const closed = await check("closed");
      expect(closed && hasPicture(closed)).toBe(false);
      expect(new Set(deletions(s.raw))).toEqual(new Set(pictures(s.raw).map((x) => x.id)));
      expect(s.raw).toContain("\x1b[?2048l");
      expect(liveRenderers(p.log)).toEqual([]);
    } finally {
      term.stop();
      live.dispose();
      await s.quit();
    }
  }, 120_000);

  it("in a terminal that does not answer Kitty's query, says so and offers the alternatives, never a picture", async () => {
    const p = project(sb);
    const s = new PtySession(
      { ...sb, cwd: p.dir },
      [],
      { FAKE_KLAYOUT_LOG: p.log },
      { cols: 120, rows: 40 },
    );
    const stop = answerPlain(s);
    try {
      await s.waitForText("Chip design harness for Tiny Tapeout");
      await s.command("/view-chip");
      await s.waitForText("This terminal cannot display images", 30_000);
      await s.waitForText("Open the layout in KLayout");
      expect(s.text()).toContain("Save the whole chip as an image and open it in the image viewer");
      expect(s.raw).not.toContain(PLACEHOLDER);
      expect(pictures(s.raw)).toEqual([]);
      s.write("\x1b");
      await settle(800);
      expect(liveRenderers(p.log)).toEqual([]);
    } finally {
      stop();
      await s.quit();
    }
  }, 60_000);

  it("without a layout, says how to get one and opens nothing", async () => {
    const p = project(sb, { gds: false });
    const s = new PtySession(
      { ...sb, cwd: p.dir },
      [],
      { FAKE_KLAYOUT_LOG: p.log },
      { cols: 120, rows: 40 },
    );
    const stop = answerKitty(s);
    try {
      await s.waitForText("Chip design harness for Tiny Tapeout");
      await s.command("/view-chip");
      await s.waitForText("There is no layout yet", 20_000);
      expect(s.text()).toContain("Harden the design first");
      expect(s.text()).not.toContain("Chip · ");
      expect(existsSync(p.log)).toBe(false);
    } finally {
      stop();
      await s.quit();
    }
  }, 60_000);
});

describe("/view-chip in print and JSON modes", () => {
  let sb: Sandbox;
  beforeEach(() => {
    sb = makeSandbox();
  });
  afterEach(() => sb.cleanup());

  for (const mode of [[], ["--mode", "json"]])
    it(`writes the whole chip to a file and gives its path${mode.length ? " (JSON)" : ""}`, async () => {
      const p = project(sb);
      const r = await runLauncher(
        { ...sb, cwd: p.dir },
        [...FAUX_ARGS, "--no-session", ...mode, "-p", "/view-chip"],
        {
          FAKE_KLAYOUT_LOG: p.log,
        },
      );
      expect(r.stderr).toContain(`Rendered the whole chip of runs/wokwi/final/gds/${TOP}.gds`);
      expect(r.stderr).toContain(`to .tapeloop/views/${TOP}.png (2048×1419 px, 1 px = `);
      const png = readFileSync(join(p.dir, ".tapeloop/views", `${TOP}.png`));
      expect(pngSize(png)).toEqual({ width: 2048, height: 1419 });
      expect(liveRenderers(p.log)).toEqual([]);
    }, 60_000);

  it("without a layout, says how to get one", async () => {
    const p = project(sb, { gds: false });
    const r = await runLauncher({ ...sb, cwd: p.dir }, [
      ...FAUX_ARGS,
      "--no-session",
      "-p",
      "/view-chip",
    ]);
    expect(r.stderr).toContain(
      `There is no layout yet: runs/wokwi/final/gds/${TOP}.gds does not exist.`,
    );
    expect(existsSync(join(p.dir, ".tapeloop/views"))).toBe(false);
  }, 60_000);
});
