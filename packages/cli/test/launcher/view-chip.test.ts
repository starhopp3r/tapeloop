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
  PLACEHOLDER,
  pictures,
  pngSize,
} from "../kitty-terminal.ts";
import { PtySession } from "../pty.ts";
import { frames, type Screen } from "../screen.ts";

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

/** The panel's title row, bottom row and left column, and its drawing rows, in one frame. */
function panelIn(s: Screen) {
  const title = s.rows.findIndex((r) => r.includes("╭─ Chip · "));
  if (title < 0) return undefined;
  const bottom = s.rows.findIndex((r, i) => i > title && r.includes("╰"));
  const drawn = s.rows.flatMap((r, i) => (r.includes(PLACEHOLDER) ? [i] : []));
  const scale = s.rows.findIndex((r) => /1 px = /.test(r));
  return { title, bottom, left: s.rows[title]?.indexOf("╭") ?? -1, drawn, scale };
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
      await s.waitForText("1 px =", 30_000);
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
          // One blank row between the title border and the drawing area, and between it and the scale.
          expect(f.drawn[0]).toBe(f.title + 2);
          expect(f.scale - (f.drawn.at(-1) ?? 0)).toBe(2);
          expect((f.drawn.at(-1) ?? 0) - (f.drawn[0] ?? 0) + 1).toBe(f.drawn.length);
        }
      }
      // The blank rows never hold a picture, in any frame.
      for (const sc of open) {
        const f = panelIn(sc);
        if (!f) continue;
        expect(sc.rows[f.title + 1]).not.toContain(PLACEHOLDER);
        if (f.scale > 0) expect(sc.rows[f.scale - 1]).not.toContain(PLACEHOLDER);
      }
      const log = readFileSync(p.log, "utf8");
      // Every picture was rendered at the drawing area's pixel size: 108 × 10 by 28 × 20.
      for (const m of log.matchAll(/^render (\d+)x(\d+)/gm))
        expect([m[1], m[2]]).toEqual(["1080", "560"]);
      expect(log).toMatch(/hidden=0$/m);
      for (const pic of pictures(s.raw)) {
        expect([pic.cols, pic.rows]).toEqual([108, 28]);
        expect(pngSize(pic.png)).toEqual({ width: 1080, height: 560 });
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

  it("follows a resize, keeps its spacing, says when the terminal is too small, and recovers", async () => {
    const p = project(sb);
    const s = new PtySession(
      { ...sb, cwd: p.dir },
      [],
      { FAKE_KLAYOUT_LOG: p.log },
      { cols: 120, rows: 40 },
    );
    const stop = answerKitty(s);
    const last = async (cols: number, rows: number) =>
      (await frames(s.raw, cols, rows)).at(-1) as Screen;
    try {
      await s.waitForText("Chip design harness for Tiny Tapeout");
      await s.command("/view-chip");
      await s.waitForText("1 px =", 30_000);
      await settle();
      s.resize(90, 30);
      await settle(1200);
      let f = panelIn(await last(90, 30));
      expect(f?.drawn[0]).toBe((f?.title ?? 0) + 2);
      expect((f?.scale ?? 0) - (f?.drawn.at(-1) ?? 0)).toBe(2);
      expect(f?.drawn).toHaveLength(30 - 2 - 10);
      expect(readFileSync(p.log, "utf8")).toMatch(/^render 780x360/m);

      s.resize(30, 14);
      await settle(1200);
      const small = await last(30, 14);
      expect(hasPicture(small)).toBe(false);
      expect(small.rows.join(" ").replace(/\s+/g, " ")).toContain("needs at least");

      s.resize(100, 30);
      await settle(1200);
      f = panelIn(await last(100, 30));
      expect(f?.drawn.length).toBeGreaterThan(0);
      expect(f?.drawn[0]).toBe((f?.title ?? 0) + 2);
      s.write("q");
      await settle(800);
      expect(hasPicture(await last(100, 30))).toBe(false);
      expect(liveRenderers(p.log)).toEqual([]);
    } finally {
      stop();
      await s.quit();
    }
  }, 90_000);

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
