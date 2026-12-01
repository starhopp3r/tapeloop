// biome-ignore-all lint/suspicious/noControlCharactersInRegex: these patterns match terminal escape sequences.
// /view-chip's panel (ADR 0012): its size and spacing in many boxes, its text, and the controller's
// rendering, caching, keys, mouse, resizes and closing, with a fake terminal and a fake renderer. The
// real renderer is in the integration tests; the real terminal in the PTY tests.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { stripTerminalSequences } from "@earendil-works/pi-tui";
import { centre, fitView, PLACEHOLDER, regionOf, zoom } from "@tapeloop/shared";
import { afterEach, describe, expect, it } from "vitest";
import { tempDir } from "../../shared/test/helpers.ts";
import type { UiCaps } from "../extensions/ui/caps.ts";
import {
  AREA_GAP_X,
  AREA_GAP_Y,
  CHIP_SIZING,
  type ChipViewState,
  chipGeometry,
  chipPanel,
  keysLine,
  noteCount,
  pictureSize,
} from "../extensions/ui/chip-panel.ts";
import {
  CELL_WAIT_MS,
  chipViewComponent,
  probeTerminal,
  SETTLE_MS,
  type TuiLike,
} from "../extensions/ui/chip-view.ts";
import { ink } from "../extensions/ui/ink.ts";
import { PANEL_PAD_X, PANEL_PAD_Y } from "../extensions/ui/panel.ts";
import { panelBox, type Size } from "../extensions/ui/panel-host.ts";
import { loadTheme } from "../extensions/ui/themes.ts";
import { bgCells, panelProblems } from "./panel-geometry.ts";

const caps: UiCaps = { color: "truecolor", glyphs: "unicode" };
const k = (theme: "tapeloop-dark" | "tapeloop-light" = "tapeloop-dark", c: UiCaps = caps) =>
  ink(loadTheme(theme), c);
const die = { left: 0, bottom: 0, right: 161, top: 111.52 };
const layers = [
  {
    index: 0,
    name: "prBoundary.boundary - 235/4",
    source: "235/4@1",
    layer: 235,
    datatype: 4,
    fill: "#ccccd9",
    frame: "#ccccd9",
    dither: 54,
    visible: true,
    used: true,
  },
  {
    index: 1,
    name: "nwell.drawing - 64/20",
    source: "64/20@1",
    layer: 64,
    datatype: 20,
    fill: "#00cc66",
    frame: "#00cc66",
    dither: 67,
    visible: true,
    used: true,
  },
  {
    index: 2,
    name: "met5.drawing - 72/20",
    source: "72/20@1",
    layer: 72,
    datatype: 20,
    fill: "#ff00ff",
    frame: "#ff00ff",
    dither: 1,
    visible: true,
    used: false,
  },
];
const opened = { top: "tt_um_example", tops: ["tt_um_example"], dbu: 0.001, die, layers };
const cell = { widthPx: 10, heightPx: 20, source: "cell" as const };
const CURRENT = {
  origin: "harden of 2026-11-26 01:06, passed",
  current: "The design has not changed since this harden.",
};
const STALE = {
  origin: "harden of …",
  stale: "Stale: the design changed since this harden (src/project.v changed).",
};

/** The panel's box on a screen, as the host gives it. */
function boxOn(columns: number, rows: number): Size {
  const b = panelBox({ width: columns, height: rows }, CHIP_SIZING);
  if (!b) throw new Error(`no box on ${columns}×${rows}`);
  return b;
}

function state(box: Size, extra: Partial<ChipViewState> = {}): ChipViewState {
  const c = extra.cell ?? cell;
  const provenance = extra.provenance ?? CURRENT;
  const geometry = chipGeometry(
    box,
    noteCount({ provenance, cell: c, ...(extra.note ? { note: extra.note } : {}) }),
  );
  if (!geometry) throw new Error("too small");
  const size = pictureSize(geometry, c);
  const view = fitView(die, size);
  return {
    layout: opened,
    file: { rel: "runs/wokwi/final/gds/tt_um_example.gds" },
    provenance,
    pdk: "sky130A",
    renderer: "KLayout 0.30.8",
    geometry,
    cell: c,
    view,
    shown: { id: 0x123456, view, columns: geometry.imageColumns, rows: geometry.imageRows, size },
    rendering: false,
    mode: "picture",
    layers: layers.filter((l) => l.used).map((l) => ({ ...l, key: `${l.layer}/${l.datatype}` })),
    hidden: new Set(),
    cursor: 0,
    infoScroll: 0,
    mouse: false,
    ...extra,
  };
}

const SCREENS: [number, number][] = [
  [CHIP_SIZING.min.width + 2, CHIP_SIZING.min.height + 2],
  [50, 18],
  [60, 20],
  [80, 24],
  [100, 30],
  [120, 40],
  [200, 60],
  [400, 400],
];

/** Row indices of the title border, the drawing area and the keys. */
function landmarks(lines: readonly string[]) {
  const plain = lines.map((l) => stripTerminalSequences(l));
  const title = plain.findIndex((l) => l.includes("╭"));
  const drawn = plain.flatMap((l, i) => (l.includes(PLACEHOLDER) ? [i] : []));
  // The keys are the last row inside the card.
  const keys = plain.findIndex((l) => l.includes("╰")) - 1;
  return { plain, title, first: drawn[0] ?? -1, last: drawn.at(-1) ?? -1, drawn, keys };
}

const inside = (line: string | undefined, width: number) =>
  (line ?? "x").slice(PANEL_PAD_X + 1, width - PANEL_PAD_X - 1);

describe("the panel's size and spacing", () => {
  it("uses the shared spacing rule: the drawing area's gaps are the panel's padding", () => {
    expect(AREA_GAP_Y).toBe(PANEL_PAD_Y);
    expect(AREA_GAP_X).toBe(PANEL_PAD_X);
  });

  for (const [columns, rows] of SCREENS)
    for (const theme of ["tapeloop-dark", "tapeloop-light"] as const)
      it(`on a ${columns}×${rows} screen (${theme}), the drawing area is exactly one row from the title border and from the key hints, and the same distance from both side borders`, () => {
        const box = boxOn(columns, rows);
        const s = state(box);
        const lines = chipPanel(s, k(theme));
        const g = s.geometry;
        expect(g.width).toBeLessThanOrEqual(box.width);
        expect(g.height).toBeLessThanOrEqual(box.height);
        expect(lines).toHaveLength(g.height);
        expect(panelProblems(lines, { width: g.width, padX: PANEL_PAD_X, filled: true })).toEqual(
          [],
        );
        const m = landmarks(lines);
        expect(m.drawn).toHaveLength(g.imageRows);
        expect(m.last - m.first + 1).toBe(g.imageRows);
        expect(m.first - m.title).toBe(1 + AREA_GAP_Y);
        expect(m.keys - m.last).toBe(1 + AREA_GAP_Y);
        for (const r of [m.title + 1, m.last + 1]) {
          expect(inside(m.plain[r], g.width).trim()).toBe("");
          expect(bgCells(lines[r] as string).every((c) => c.bg)).toBe(true);
        }
        for (const r of m.drawn) {
          const cells = bgCells(lines[r] as string).map((c) => c.ch);
          const left = cells.indexOf("│");
          const right = cells.lastIndexOf("│");
          const firstPic = cells.findIndex((c) => c.startsWith(PLACEHOLDER));
          const lastPic =
            cells.length - 1 - [...cells].reverse().findIndex((c) => c.startsWith(PLACEHOLDER));
          expect(firstPic - left - 1).toBe(AREA_GAP_X);
          expect(right - lastPic - 1).toBe(AREA_GAP_X);
          expect(lastPic - firstPic + 1).toBe(g.imageColumns);
          expect(firstPic).toBe(g.areaX);
        }
        expect(m.first).toBe(g.areaY);
      });

  it("puts a stale note, and an estimated cell size, between the gap and the keys, taking rows from the picture", () => {
    for (const [columns, rows] of SCREENS) {
      const box = boxOn(columns, rows);
      const plain = state(box);
      const estimated = { widthPx: 9, heightPx: 18, source: "estimated" as const };
      const both = state(box, { provenance: STALE, cell: estimated });
      expect(both.geometry.notes).toBe(2);
      expect(both.geometry.imageRows).toBe(
        Math.min(297, plain.geometry.imageRows) - (plain.geometry.imageRows === 297 ? 0 : 2),
      );
      const lines = chipPanel(both, k());
      expect(lines).toHaveLength(both.geometry.height);
      const m = landmarks(lines);
      expect(m.first - m.title).toBe(2);
      expect(inside(m.plain[m.last + 1], both.geometry.width).trim()).toBe("");
      expect(m.plain[m.last + 2]).toMatch(/Stale/);
      expect(m.plain[m.last + 2]).not.toContain("…");
      expect(m.plain[m.last + 3]).toContain("Cell size estimated");
      expect(m.plain[m.last + 3]).not.toContain("…");
      expect(m.keys).toBe(m.last + 4);
    }
  });

  it("keeps its size and spacing in every mode and while the first picture renders", () => {
    for (const [columns, rows] of [
      [80, 24],
      [120, 40],
    ] as [number, number][]) {
      const box = boxOn(columns, rows);
      for (const extra of [
        { shown: undefined, rendering: true },
        { mode: "layers" as const },
        { mode: "info" as const },
      ]) {
        const s = state(box, extra as Partial<ChipViewState>);
        const lines = chipPanel(s, k());
        expect(lines).toHaveLength(s.geometry.height);
        expect(
          panelProblems(lines, { width: s.geometry.width, padX: PANEL_PAD_X, filled: true }),
        ).toEqual([]);
        const plain = lines.map((l) => stripTerminalSequences(l));
        const title = plain.findIndex((l) => l.includes("╭"));
        expect(inside(plain[title + 1], s.geometry.width).trim()).toBe("");
        expect(inside(plain[title + 1 + s.geometry.imageRows + 1], s.geometry.width).trim()).toBe(
          "",
        );
      }
    }
  });

  it("renders the picture at the drawing area's exact pixel size", () => {
    const g = chipGeometry(boxOn(120, 40));
    if (!g) throw new Error("size");
    expect(pictureSize(g, cell)).toEqual({ width: g.imageColumns * 10, height: g.imageRows * 20 });
    expect(pictureSize(g, { widthPx: 7.5, heightPx: 16.25 })).toEqual({
      width: Math.round(g.imageColumns * 7.5),
      height: Math.round(g.imageRows * 16.25),
    });
  });

  it("has no box below its minimum, and caps the drawing area at the protocol's 297 cells a side", () => {
    expect(panelBox({ width: CHIP_SIZING.min.width + 1, height: 40 }, CHIP_SIZING)).toBeUndefined();
    expect(
      panelBox({ width: 120, height: CHIP_SIZING.min.height + 1 }, CHIP_SIZING),
    ).toBeUndefined();
    const g = chipGeometry(boxOn(1000, 1000));
    expect(g?.imageColumns).toBe(297);
    expect(g?.imageRows).toBe(297);
  });
});

describe("the panel's text", () => {
  const text = (s: ChipViewState) =>
    chipPanel(s, k())
      .map((l) => stripTerminalSequences(l))
      .join("\n");

  it("shows the top module, the PDK and the die size in the title when they fit, and the key hints at the bottom", () => {
    const t = text(state(boxOn(120, 40)));
    expect(t).toContain("Chip · tt_um_example");
    expect(t).toContain("sky130A · 161.00 × 111.52 µm");
    expect(t).toContain(keysLine("picture", false, 200));
  });

  it("drops the die size from the title before crowding it", () => {
    const t = text(state(boxOn(50, 30)));
    expect(t).toContain("sky130A");
    expect(t).not.toContain("161.00 × 111.52");
  });

  it("has no scale bar, pixel size, file, harden or 'current' line: those are in the information view", () => {
    const t = text(state(boxOn(120, 40)));
    for (const gone of [
      "1 px =",
      "runs/wokwi/final/gds",
      "harden of",
      "has not changed",
      "Matches the design",
      "centre ",
      "█",
    ])
      expect(t).not.toContain(gone);
  });

  it("says plainly when the layout is stale, in the warning colour, and nothing when it is current", () => {
    const lines = chipPanel(state(boxOn(120, 40), { provenance: STALE }), k());
    expect(lines.join("\n")).toContain(k().fg("warning", STALE.stale));
    expect(noteCount(state(boxOn(120, 40)))).toBe(0);
  });

  it("gives the file, the harden, the die and what one pixel covers in its information view", () => {
    const t = text(state(boxOn(200, 80), { mode: "info" })).replace(/[\s│]+/g, " ");
    expect(t).toContain(
      "File: runs/wokwi/final/gds/tt_um_example.gds, harden of 2026-11-26 01:06, passed.",
    );
    expect(t).toContain("The design has not changed since this harden.");
    expect(t).toContain("Die: 161.00 × 111.52 µm. One pixel covers ");
    expect(t).toContain("CI's picture looks different");
    expect(t).toContain("gdstk's own colours, not the PDK's");
    expect(t).toContain("sky130A PDK's KLayout layer properties file");
  });

  it("lists the layers with shapes, their colour and whether they are shown", () => {
    const lines = chipPanel(
      state(boxOn(120, 40), { mode: "layers", hidden: new Set(["64/20"]), cursor: 1 }),
      k(),
    );
    const t = lines.map((l) => stripTerminalSequences(l)).join("\n");
    expect(t).toContain("Layers with shapes: 2 · 1 hidden");
    expect(t).toContain("☑ ██ prBoundary.boundary - 235/4");
    expect(t).toContain("› ☐ ██ nwell.drawing - 64/20");
    expect(t).not.toContain("met5");
    expect(lines.join("")).toContain("\x1b[38;2;0;204;102m██");
  });

  it("scrolls a long layer list with a sign, the highlighted layer in view", () => {
    const many = Array.from({ length: 40 }, (_, i) => ({
      ...layers[0],
      index: i,
      layer: i,
      name: `layer${i}.drawing - ${i}/20`,
      key: `${i}/20`,
    }));
    const t = text(state(boxOn(80, 24), { mode: "layers", layers: many as never, cursor: 30 }));
    expect(t).toContain("layer30.drawing");
    expect(t).toMatch(/↑ \d+ more/);
    expect(t).toMatch(/↓ \d+ more/);
  });

  it("works in plain ASCII without colour, keeping the picture's cells", () => {
    const t = chipPanel(
      state(boxOn(100, 30)),
      k("tapeloop-dark", { color: "none", glyphs: "ascii" }),
    ).join("\n");
    expect(t).toContain(PLACEHOLDER);
  });
});

// ── The controller ──────────────────────────────────────────────────────────────────────────────

class FakeTui implements TuiLike {
  writes: string[] = [];
  listeners: ((d: string) => { consume?: boolean; data?: string } | undefined)[] = [];
  /** The cell size this terminal reports when asked; undefined: it does not answer. */
  reports: { widthPx: number; heightPx: number } | undefined = { widthPx: 10, heightPx: 20 };
  terminal = {
    columns: 120,
    rows: 40,
    write: (d: string) => {
      this.writes.push(d);
      if (d.includes("\x1b[16t") && this.reports) {
        const r = this.reports;
        setTimeout(() => this.send(`\x1b[6;${r.heightPx};${r.widthPx}t`), 5);
      }
    },
  };
  requestRender() {}
  addInputListener(l: (d: string) => { consume?: boolean; data?: string } | undefined) {
    this.listeners.push(l);
    return () => {
      this.listeners = this.listeners.filter((x) => x !== l);
    };
  }
  send(d: string) {
    return this.listeners.map((l) => l(d));
  }
  placements(): { id: number; c: number; r: number }[] {
    return [...this.writes.join("").matchAll(/\x1b_Ga=T,[^;]*i=(\d+),c=(\d+),r=(\d+)/g)].map(
      (m) => ({ id: Number(m[1]), c: Number(m[2]), r: Number(m[3]) }),
    );
  }
  deleted(): number[] {
    return [...this.writes.join("").matchAll(/\x1b_Ga=d,d=I,i=(\d+)/g)].map((m) => Number(m[1]));
  }
}

type Req = {
  box: { left: number; bottom: number; right: number; top: number };
  width: number;
  height: number;
  hidden: readonly number[];
  out: string;
};
class FakeServer {
  calls: Req[] = [];
  async render(req: Req) {
    this.calls.push(req);
    mkdirSync(dirname(req.out), { recursive: true });
    writeFileSync(req.out, `png ${req.width}x${req.height} ${JSON.stringify(req.box)}`);
    return { ms: 1 };
  }
  stop() {}
}

const wait = (ms = 20) => new Promise((r) => setTimeout(r, ms));
const SETTLED = SETTLE_MS + CELL_WAIT_MS + 80;

describe("the panel's controller", () => {
  let t: ReturnType<typeof tempDir>;
  afterEach(() => t?.cleanup());

  function start(tui = new FakeTui()) {
    t = tempDir();
    const server = new FakeServer();
    let closed = 0;
    const box = () => boxOn(tui.terminal.columns, tui.terminal.rows);
    const c = chipViewComponent(
      {
        root: t.path,
        layout: {
          found: true,
          gds: "/p/a.gds",
          rel: "runs/wokwi/final/gds/a.gds",
          top: "tt_um_example",
          pdk: "sky130A",
          lyp: "/pdk/a.lyp",
          written: new Date(),
        },
        provenance: CURRENT,
        server: server as never,
        renderer: "KLayout 0.30.8",
        opened,
        gdsHash: "a".repeat(64),
        lypHash: "b".repeat(64),
        support: { graphics: true, placeholders: true, cell, complete: true },
        mouse: true,
      },
      tui,
      () => k(),
      () => {
        closed++;
      },
      box(),
    );
    const draw = () => c.render(box());
    draw();
    return { tui, server, c, draw, box, closed: () => closed };
  }

  it("renders the fitted whole chip at the drawing area's pixel size and places it on that area", async () => {
    const { tui, server, c } = start();
    await wait();
    const g = c.state.geometry;
    const size = pictureSize(g, cell);
    expect(server.calls).toHaveLength(1);
    expect(server.calls[0]).toMatchObject({ width: size.width, height: size.height, hidden: [] });
    expect(server.calls[0]?.box).toEqual(regionOf(die, size, fitView(die, size)));
    expect(tui.placements()).toEqual([
      { id: c.state.shown?.id, c: g.imageColumns, r: g.imageRows },
    ]);
  });

  it("turns in-band resize reports on while open, and off when it closes", () => {
    const { tui, c } = start();
    expect(tui.writes.join("")).toContain("\x1b[?2048h");
    c.handleInput("q");
    expect(tui.writes.join("")).toContain("\x1b[?2048l");
  });

  it("shows exactly the renderer's file: the bytes sent to the terminal are the picture it wrote", async () => {
    const { tui, server, c } = start();
    await wait();
    c.handleInput("+");
    await wait();
    const sent: string[] = [];
    let cur = "";
    for (const m of tui.writes.join("").matchAll(/\x1b_G([^;\x1b]*);([^\x1b]*)\x1b\\/g)) {
      if (!(m[1] ?? "").includes("a=T") && !(m[1] ?? "").startsWith("m=")) continue;
      cur += m[2] ?? "";
      if (!(m[1] ?? "").includes("m=1")) {
        sent.push(Buffer.from(cur, "base64").toString());
        cur = "";
      }
    }
    expect(sent).toEqual(
      server.calls.map((r) => `png ${r.width}x${r.height} ${JSON.stringify(r.box)}`),
    );
  });

  it("zooms by rendering the smaller region, keeps the old picture until the new one is sent, then deletes it", async () => {
    const { tui, server, c } = start();
    await wait();
    const first = c.state.shown?.id;
    c.handleInput("+");
    expect(c.state.rendering).toBe(true);
    expect(c.state.shown?.id).toBe(first);
    await wait();
    const size = pictureSize(c.state.geometry, cell);
    expect(server.calls[1]?.box).toEqual(
      regionOf(die, size, zoom(die, size, fitView(die, size), 1)),
    );
    expect(c.state.shown?.id).not.toBe(first);
    await wait(300);
    expect(tui.deleted()).toEqual([first]);
  });

  it("reads a view it has rendered before from the cache instead of rendering it again", async () => {
    const { tui, server, c } = start();
    await wait();
    c.handleInput("+");
    await wait();
    c.handleInput("f");
    await wait();
    expect(server.calls).toHaveLength(2);
    expect(tui.placements()).toHaveLength(3);
  });

  it("hides a layer from the list and renders without it", async () => {
    const { server, c } = start();
    await wait();
    c.handleInput("l");
    c.handleInput("\x1b[B");
    c.handleInput(" ");
    await wait();
    expect(server.calls.at(-1)?.hidden).toEqual([1]);
    c.handleInput("a");
    await wait();
    expect(c.state.hidden.size).toBe(0);
    c.handleInput("\x1b");
    expect(c.state.mode).toBe("picture");
  });

  it("zooms with the wheel at the pointer and pans by dragging", async () => {
    const { c } = start();
    await wait();
    const g = c.state.geometry;
    const wheel = {
      type: "wheel" as const,
      button: "none" as const,
      x: g.areaX + 3,
      y: g.areaY + 2,
      screenX: 0,
      screenY: 0,
      width: g.width,
      height: g.height,
      shift: false,
      alt: false,
      ctrl: false,
      wheelDelta: -1,
    };
    const s0 = c.state.view.scale;
    expect(c.handleMouse(wheel)).toEqual({ handled: true });
    expect(c.state.view.scale).toBeCloseTo(s0 / Math.SQRT2, 12);
    expect(c.handleMouse({ ...wheel, x: 0, y: 0 })).toBeUndefined();
    const before = c.state.view;
    expect(c.handleMouse({ ...wheel, type: "press", button: "left" })).toEqual({ capture: true });
    c.handleMouse({ ...wheel, type: "drag", button: "left", x: wheel.x + 2 });
    c.handleMouse({ ...wheel, type: "release", button: "left", x: wheel.x + 2 });
    expect(c.state.view.cx).toBe(before.cx - 2 * cell.widthPx);
  });

  it("on a resize, lays out at once, places the same picture on the new area, and renders sharp once settled, keeping centre and zoom", async () => {
    const { tui, server, c, draw } = start();
    await wait();
    c.handleInput("+");
    c.handleInput("+");
    c.handleInput("\x1b[C");
    await wait();
    const before = c.state.view;
    const at = centre(die, { width: 1, height: 1 }, before);
    const calls = server.calls.length;
    // A font size change: fewer, larger cells.
    tui.terminal.columns = 90;
    tui.terminal.rows = 30;
    tui.reports = { widthPx: 13, heightPx: 26 };
    let lines = draw();
    const g = c.state.geometry;
    expect(g.width).toBeLessThanOrEqual(boxOn(90, 30).width);
    expect(lines).toHaveLength(g.height);
    expect(c.settling).toBe(true);
    expect(server.calls).toHaveLength(calls);
    expect(lines.filter((l) => l.includes(PLACEHOLDER)).length).toBeLessThanOrEqual(g.imageRows);
    await wait(100);
    // Placed again for the new area, from the same file, before anything is rendered.
    expect(tui.placements().at(-1)).toMatchObject({ c: g.imageColumns, r: g.imageRows });
    expect(server.calls).toHaveLength(calls);
    await wait(SETTLED);
    lines = draw();
    expect(c.state.cell).toMatchObject({ widthPx: 13, heightPx: 26 });
    expect(server.calls.at(-1)).toMatchObject({
      width: g.imageColumns * 13,
      height: g.imageRows * 26,
    });
    expect(c.state.view.scale).toBe(before.scale);
    expect(centre(die, { width: 1, height: 1 }, c.state.view)).toEqual(at);
    expect(lines.filter((l) => l.includes(PLACEHOLDER))).toHaveLength(g.imageRows);
  });

  it("several quick resizes render once, after the last", async () => {
    const { tui, server, draw } = start();
    await wait();
    const calls = server.calls.length;
    for (const [cols, rows] of [
      [110, 36],
      [100, 33],
      [90, 30],
      [130, 44],
    ] as [number, number][]) {
      tui.terminal.columns = cols;
      tui.terminal.rows = rows;
      draw();
      await wait(40);
    }
    expect(server.calls).toHaveLength(calls);
    await wait(SETTLED);
    draw();
    expect(server.calls).toHaveLength(calls + 1);
  });

  it("re-fits after a resize when it was fitted", async () => {
    const { tui, c, draw } = start();
    await wait();
    tui.terminal.columns = 80;
    tui.terminal.rows = 24;
    draw();
    await wait(SETTLED);
    const size = pictureSize(c.state.geometry, c.state.cell);
    expect(c.state.view).toEqual(fitView(die, size));
    expect(c.fitted).toBe(true);
  });

  it("takes the cell size from an in-band resize report", async () => {
    const { tui, c } = start();
    await wait();
    expect(tui.send("\x1b[48;40;120;1000;1440t")).toEqual([{ consume: true }]);
    expect(c.state.cell).toMatchObject({ widthPx: 12, heightPx: 25, source: "cell" });
    expect(c.settling).toBe(true);
  });

  it("saves the view on screen to .tapeloop/views/saved/", async () => {
    const { c } = start();
    await wait();
    c.handleInput("s");
    expect(c.state.note?.text).toMatch(
      /^Saved \.tapeloop\/views\/saved\/tt_um_example-\d{8}-\d{6}\.png \(\d+×\d+ px\)\.$/,
    );
  });

  it("closing deletes every image it sent and ends the panel", async () => {
    const { tui, c, closed } = start();
    await wait();
    c.handleInput("+");
    await wait();
    c.handleInput("q");
    expect(closed()).toBe(1);
    expect(new Set(tui.deleted())).toEqual(new Set(tui.placements().map((p) => p.id)));
  });
});

describe("asking the terminal", () => {
  it("takes its own replies from the input and gives the cell size", async () => {
    const tui = new FakeTui();
    const p = probeTerminal(tui, 1000);
    const probe = tui.writes.join("");
    const q = Number(/_Gi=(\d+),s=1/.exec(probe)?.[1]);
    const f = Number(/a=q,i=(\d+),e=T/.exec(probe)?.[1]);
    expect(tui.send(`\x1b_Gi=${q};OK\x1b\\`)).toEqual([{ consume: true }]);
    tui.send(`\x1b_Gi=${f},e=T,U=1;OK\x1b\\`);
    expect(tui.send("\x1b[6;20;10t")).toEqual([undefined]);
    tui.send("\x1b[?62;22c");
    const s = await p;
    expect(s).toMatchObject({
      graphics: true,
      placeholders: true,
      cell: { widthPx: 10, heightPx: 20 },
    });
  });

  it("leaves other input alone", async () => {
    const tui = new FakeTui();
    const p = probeTerminal(tui, 50);
    expect(tui.send("q")).toEqual([undefined]);
    expect((await p).graphics).toBe(false);
  });
});
