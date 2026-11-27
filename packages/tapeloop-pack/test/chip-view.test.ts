// biome-ignore-all lint/suspicious/noControlCharactersInRegex: these patterns match terminal escape sequences.
// /view-chip's panel (ADR 0012): its size and spacing at many terminal sizes, its text, and the
// controller's rendering, caching, keys, mouse, resize and closing, with a fake terminal and a fake
// renderer. The real renderer is in the integration tests; the real terminal in the PTY tests.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { fitView, PLACEHOLDER, regionOf, scaleAt, zoom } from "@tapeloop/shared";
import { afterEach, describe, expect, it } from "vitest";
import { tempDir } from "../../shared/test/helpers.ts";
import type { UiCaps } from "../extensions/ui/caps.ts";
import {
  AREA_GAP_X,
  AREA_GAP_Y,
  type ChipViewState,
  chipGeometry,
  chipPanel,
  keysLine,
  MIN_TERMINAL,
  pictureSize,
  tooSmallPanel,
} from "../extensions/ui/chip-panel.ts";
import { chipViewComponent, probeTerminal, type TuiLike } from "../extensions/ui/chip-view.ts";
import { ink } from "../extensions/ui/ink.ts";
import { PANEL_PAD_X, PANEL_PAD_Y } from "../extensions/ui/panel.ts";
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

function state(columns: number, rows: number, extra: Partial<ChipViewState> = {}): ChipViewState {
  const geometry = chipGeometry(columns, rows);
  if (!geometry) throw new Error("too small");
  const size = pictureSize(geometry, cell);
  const view = fitView(die, size);
  return {
    layout: opened,
    file: { rel: "runs/wokwi/final/gds/tt_um_example.gds" },
    provenance: { origin: "harden of 2026-11-26 01:06, passed" },
    pdk: "sky130A",
    renderer: "KLayout 0.30.8",
    geometry,
    cell,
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

const SIZES: [number, number][] = [
  [MIN_TERMINAL.columns, MIN_TERMINAL.rows],
  [60, 20],
  [80, 24],
  [100, 30],
  [120, 40],
  [200, 60],
  [400, 400],
];

/** Row indices of the title border, the drawing area and the scale line. */
function landmarks(lines: readonly string[]) {
  const plain = lines.map((l) => stripTerminalSequences(l));
  const title = plain.findIndex((l) => l.includes("╭"));
  const drawn = plain.flatMap((l, i) => (l.includes(PLACEHOLDER) ? [i] : []));
  const scale = plain.findIndex((l) => /\d (µm|nm|mm)\s+1 px =/.test(l));
  return { plain, title, first: drawn[0] ?? -1, last: drawn.at(-1) ?? -1, drawn, scale };
}

describe("the panel's size and spacing", () => {
  it("uses the shared spacing rule: the drawing area's gaps are the panel's padding", () => {
    expect(AREA_GAP_Y).toBe(PANEL_PAD_Y);
    expect(AREA_GAP_X).toBe(PANEL_PAD_X);
  });

  for (const [columns, rows] of SIZES)
    for (const theme of ["tapeloop-dark", "tapeloop-light"] as const)
      it(`at ${columns}×${rows} (${theme}), the drawing area is exactly one row from the title border and from the scale line, and the same distance from both side borders`, () => {
        const s = state(columns, rows);
        const lines = chipPanel(s, k(theme));
        const g = s.geometry;
        expect(lines).toHaveLength(g.height);
        expect(panelProblems(lines, { width: g.width, padX: PANEL_PAD_X, filled: true })).toEqual(
          [],
        );
        const m = landmarks(lines);
        expect(m.drawn).toHaveLength(g.imageRows);
        expect(m.last - m.first + 1).toBe(g.imageRows);
        // Exactly one row between the title border and the drawing area, and between it and the scale.
        expect(m.first - m.title).toBe(1 + AREA_GAP_Y);
        expect(m.scale - m.last).toBe(1 + AREA_GAP_Y);
        // Those rows are blank inside the border, in the panel's background, with no picture.
        for (const r of [m.title + 1, m.last + 1]) {
          const inner = m.plain[r]?.slice(PANEL_PAD_X + 1, g.width - PANEL_PAD_X - 1) ?? "x";
          expect(inner.trim()).toBe("");
          expect(m.plain[r]).not.toContain(PLACEHOLDER);
          expect(bgCells(lines[r] as string).every((c) => c.bg)).toBe(true);
        }
        // Every drawing row: the same gap left and right of exactly imageColumns placeholder cells.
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

  it("keeps one row above and below the drawing area when the cell-size note takes a row of its own", () => {
    for (const [columns, rows] of SIZES.slice(1)) {
      const estimated = { widthPx: 9, heightPx: 18, source: "estimated" as const };
      const geometry = chipGeometry(columns, rows, 1);
      if (!geometry) throw new Error("size");
      const size = pictureSize(geometry, estimated);
      const view = fitView(die, size);
      const lines = chipPanel(
        state(columns, rows, {
          geometry,
          cell: estimated,
          view,
          shown: { id: 7, view, columns: geometry.imageColumns, rows: geometry.imageRows, size },
        }),
        k(),
      );
      expect(lines).toHaveLength(geometry.height);
      const m = landmarks(lines);
      expect(m.drawn).toHaveLength(geometry.imageRows);
      expect(m.first - m.title).toBe(2);
      expect(m.scale - m.last).toBe(2);
      expect(m.plain.join("\n")).toContain("Cell size estimated");
    }
  });

  it("keeps its size and spacing in every mode and while the first picture renders", () => {
    for (const [columns, rows] of [
      [80, 24],
      [120, 40],
    ] as [number, number][]) {
      const g = chipGeometry(columns, rows);
      if (!g) throw new Error("size");
      for (const extra of [
        { shown: undefined, rendering: true },
        { mode: "layers" as const },
        { mode: "info" as const },
        { note: { text: "Saved .tapeloop/views/saved/x.png", level: "info" as const } },
        {
          provenance: {
            origin: "harden of …",
            stale: "Stale: the design changed since this harden (src/project.v changed).",
          },
        },
      ]) {
        const lines = chipPanel(state(columns, rows, extra as Partial<ChipViewState>), k());
        expect(lines).toHaveLength(g.height);
        expect(panelProblems(lines, { width: g.width, padX: PANEL_PAD_X, filled: true })).toEqual(
          [],
        );
        const plain = lines.map((l) => stripTerminalSequences(l));
        const title = plain.findIndex((l) => l.includes("╭"));
        expect(plain[title + 1]?.slice(PANEL_PAD_X + 1, g.width - PANEL_PAD_X - 1).trim()).toBe("");
        expect(
          plain[title + 1 + g.imageRows + 1]
            ?.slice(PANEL_PAD_X + 1, g.width - PANEL_PAD_X - 1)
            .trim(),
        ).toBe("");
      }
    }
  });

  it("renders the picture at the drawing area's exact pixel size", () => {
    const g = chipGeometry(120, 40);
    if (!g) throw new Error("size");
    expect(pictureSize(g, cell)).toEqual({ width: g.imageColumns * 10, height: g.imageRows * 20 });
    expect(pictureSize(g, { widthPx: 7.5, heightPx: 16.25, source: "textArea" })).toEqual({
      width: Math.round(g.imageColumns * 7.5),
      height: Math.round(g.imageRows * 16.25),
    });
  });

  it("is too small below the minimum, and says what size it needs", () => {
    expect(chipGeometry(MIN_TERMINAL.columns - 1, 40)).toBeUndefined();
    expect(chipGeometry(120, MIN_TERMINAL.rows - 1)).toBeUndefined();
    expect(chipGeometry(MIN_TERMINAL.columns, MIN_TERMINAL.rows)).toBeDefined();
    const lines = tooSmallPanel(30, 12, k());
    expect(lines.every((l) => visibleWidth(l) === 28)).toBe(true);
    expect(
      lines
        .map((l) => stripTerminalSequences(l).trim())
        .join(" ")
        .replace(/\s+/g, " "),
    ).toContain(`needs at least ${MIN_TERMINAL.columns}×${MIN_TERMINAL.rows}`);
  });

  it("caps the drawing area at the protocol's 297 cells a side", () => {
    const g = chipGeometry(1000, 1000);
    expect(g?.imageColumns).toBe(297);
    expect(g?.imageRows).toBe(297);
  });
});

describe("the panel's text", () => {
  it("shows the scale, the pixel, the centre, the die, the top module, the PDK and where the file came from", () => {
    const text = chipPanel(state(120, 40), k())
      .map((l) => stripTerminalSequences(l))
      .join("\n");
    expect(text).toContain("Chip · tt_um_example");
    expect(text).toContain("sky130A");
    expect(text).toMatch(/█+[▏▎▍▌▋▊▉]? \d+ (µm|nm) {3}1 px = /);
    expect(text).toContain("die 161.00 × 111.52 µm");
    expect(text).toMatch(/centre 80\.\d\d, 55\.\d\d µm/);
    expect(text).toContain(
      "runs/wokwi/final/gds/tt_um_example.gds · harden of 2026-11-26 01:06, passed",
    );
    expect(text).toContain("Matches the design.");
    expect(text).toContain(keysLine("picture", false, 200));
  });

  it("says plainly when the layout is stale, and when the cell size was estimated", () => {
    const stale = chipPanel(
      state(120, 40, {
        provenance: {
          origin: "harden …",
          stale: "Stale: the design changed since this harden (src/project.v changed).",
        },
        cell: { widthPx: 10, heightPx: 20, source: "estimated" },
      }),
      k(),
    )
      .map((l) => stripTerminalSequences(l))
      .join("\n");
    expect(stale).toContain("Stale: the design changed since this harden (src/project.v changed).");
    expect(stale).toContain("Cell size estimated: the terminal did not report it");
  });

  it("shows the keys in the hint line, the mouse too where it reaches the panel, and a rendering mark", () => {
    expect(keysLine("picture", true, 200)).toBe(
      "scroll zoom · drag pan · +/- zoom · ←↑↓→ pan · f fit · l layers · s save · i info · q close",
    );
    expect(keysLine("picture", false, 50)).toBe(
      "+- zoom ←↑↓→ pan f fit l layers s save i info q close",
    );
    const busy = chipPanel(state(120, 40, { rendering: true }), k())
      .map((l) => stripTerminalSequences(l))
      .join("\n");
    expect(busy).toContain("rendering…");
  });

  it("lists the layers with shapes, their colour and whether they are shown", () => {
    const lines = chipPanel(
      state(120, 40, { mode: "layers", hidden: new Set(["64/20"]), cursor: 1 }),
      k(),
    );
    const text = lines.map((l) => stripTerminalSequences(l)).join("\n");
    expect(text).toContain("Layers with shapes: 2 · 1 hidden");
    expect(text).toContain("☑ ██ prBoundary.boundary - 235/4");
    expect(text).toContain("› ☐ ██ nwell.drawing - 64/20");
    expect(text).not.toContain("met5");
    expect(lines.join("")).toContain("\x1b[38;2;0;204;102m██");
  });

  it("explains in its information view that CI's picture uses different colours, and why", () => {
    const text = chipPanel(state(200, 80, { mode: "info" }), k())
      .map((l) => stripTerminalSequences(l))
      .join(" ")
      .replace(/\s+/g, " ");
    expect(text).toContain("CI's picture looks different");
    expect(text).toContain("gdstk's own colours, not the PDK's");
    expect(text).toContain("sky130A PDK's KLayout layer properties file");
  });

  it("works in plain ASCII without colour", () => {
    const plain = chipPanel(state(100, 30), k("tapeloop-dark", { color: "none", glyphs: "ascii" }));
    const text = plain.join("\n");
    expect(text).toMatch(/=+ \d+(\.\d+)? (µm|nm)/);
    // The picture's placeholder cells keep their colour: it is the image id, not decoration.
    expect(text).toContain(PLACEHOLDER);
  });
});

// ── The controller ──────────────────────────────────────────────────────────────────────────────

class FakeTui implements TuiLike {
  writes: string[] = [];
  renders = 0;
  listeners: ((d: string) => { consume?: boolean; data?: string } | undefined)[] = [];
  terminal = {
    columns: 120,
    rows: 40,
    write: (d: string) => {
      this.writes.push(d);
    },
  };
  requestRender() {
    this.renders++;
  }
  addInputListener(l: (d: string) => { consume?: boolean; data?: string } | undefined) {
    this.listeners.push(l);
    return () => {
      this.listeners = this.listeners.filter((x) => x !== l);
    };
  }
  send(d: string) {
    return this.listeners.map((l) => l(d));
  }
  transmitted(): number[] {
    return [...this.writes.join("").matchAll(/\x1b_Ga=T,[^;]*i=(\d+),c=(\d+),r=(\d+)/g)].map((m) =>
      Number(m[1]),
    );
  }
  deleted(): number[] {
    return [...this.writes.join("").matchAll(/\x1b_Ga=d,d=I,i=(\d+)/g)].map((m) => Number(m[1]));
  }
}

class FakeServer {
  calls: {
    box: { left: number; bottom: number; right: number; top: number };
    width: number;
    height: number;
    hidden: readonly number[];
    out: string;
  }[] = [];
  async render(req: FakeServer["calls"][number]) {
    this.calls.push(req);
    mkdirSync(dirname(req.out), { recursive: true });
    writeFileSync(req.out, `png ${req.width}x${req.height} ${JSON.stringify(req.box)}`);
    return { ms: 1 };
  }
  stop() {}
}

const settle = () => new Promise((r) => setTimeout(r, 20));

describe("the panel's controller", () => {
  let t: ReturnType<typeof tempDir>;
  afterEach(() => t?.cleanup());

  function start(tui = new FakeTui()) {
    t = tempDir();
    const server = new FakeServer();
    let closed = 0;
    const g = chipGeometry(tui.terminal.columns, tui.terminal.rows);
    if (!g) throw new Error("size");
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
        provenance: { origin: "harden of …, passed" },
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
      g,
    );
    return { tui, server, c, g, closed: () => closed };
  }

  it("renders the fitted whole chip at the drawing area's pixel size and transmits it for that area", async () => {
    const { tui, server, g } = start();
    await settle();
    const size = pictureSize(g, cell);
    expect(server.calls).toHaveLength(1);
    expect(server.calls[0]).toMatchObject({ width: size.width, height: size.height, hidden: [] });
    expect(server.calls[0]?.box).toEqual(regionOf(die, size, fitView(die, size)));
    expect(tui.writes.join("")).toContain(`c=${g.imageColumns},r=${g.imageRows}`);
  });

  it("shows exactly the renderer's file: the bytes sent to the terminal are the picture it wrote", async () => {
    const { tui, server, c } = start();
    await settle();
    c.handleInput("+");
    await settle();
    const raw = tui.writes.join("");
    const sent: Buffer[] = [];
    let cur = "";
    for (const m of raw.matchAll(/\x1b_G([^;\x1b]*);([^\x1b]*)\x1b\\/g)) {
      if (!(m[1] ?? "").includes("a=T") && !(m[1] ?? "").startsWith("m=")) continue;
      cur += m[2] ?? "";
      if (!(m[1] ?? "").includes("m=1")) {
        sent.push(Buffer.from(cur, "base64"));
        cur = "";
      }
    }
    expect(sent.map((b) => b.toString())).toEqual(
      server.calls.map((r) => `png ${r.width}x${r.height} ${JSON.stringify(r.box)}`),
    );
  });

  it("zooms by rendering the smaller region, keeps the old picture until the new one is sent, then deletes it", async () => {
    const { tui, server, c, g } = start();
    await settle();
    const first = tui.transmitted()[0];
    c.handleInput("+");
    expect(c.state.rendering).toBe(true);
    expect(c.state.shown?.id).toBe(first);
    await settle();
    const size = pictureSize(g, cell);
    expect(server.calls[1]?.box).toEqual(
      regionOf(die, size, zoom(die, size, fitView(die, size), 1)),
    );
    expect(scaleAt(die, size, c.state.view.level)).toBeCloseTo(
      scaleAt(die, size, 0) / Math.SQRT2,
      12,
    );
    expect(c.state.shown?.id).not.toBe(first);
    await new Promise((r) => setTimeout(r, 300));
    expect(tui.deleted()).toEqual([first]);
  });

  it("reads a view it has rendered before from the cache instead of rendering it again", async () => {
    const { tui, server, c } = start();
    await settle();
    c.handleInput("+");
    await settle();
    c.handleInput("f");
    await settle();
    expect(server.calls).toHaveLength(2);
    expect(tui.transmitted()).toHaveLength(3);
  });

  it("hides a layer from the list and renders without it", async () => {
    const { server, c } = start();
    await settle();
    c.handleInput("l");
    expect(c.state.mode).toBe("layers");
    c.handleInput("\x1b[B");
    c.handleInput(" ");
    await settle();
    expect(server.calls.at(-1)?.hidden).toEqual([1]);
    c.handleInput("a");
    await settle();
    expect(c.state.hidden.size).toBe(0);
    c.handleInput("\x1b");
    expect(c.state.mode).toBe("picture");
  });

  it("pans by a quarter of the picture per arrow key", async () => {
    const { server, c, g } = start();
    await settle();
    c.handleInput("+");
    await settle();
    c.handleInput("\x1b[C");
    await settle();
    const size = pictureSize(g, cell);
    const s = scaleAt(die, size, c.state.view.level);
    const [a, b] = server.calls.slice(-2);
    expect(((b?.box.left ?? 0) - (a?.box.left ?? 0)) / s).toBeCloseTo(
      Math.round(size.width / 4),
      6,
    );
  });

  it("zooms with the wheel at the pointer and pans by dragging", async () => {
    const { c, g } = start();
    await settle();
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
    expect(c.handleMouse(wheel)).toEqual({ handled: true });
    expect(c.state.view.level).toBe(1);
    // Outside the drawing area the wheel is not the panel's.
    expect(c.handleMouse({ ...wheel, x: 0, y: 0 })).toBeUndefined();
    const before = c.state.view;
    expect(c.handleMouse({ ...wheel, type: "press", button: "left" })).toEqual({ capture: true });
    c.handleMouse({ ...wheel, type: "drag", button: "left", x: wheel.x + 2 });
    c.handleMouse({ ...wheel, type: "release", button: "left", x: wheel.x + 2 });
    expect(c.state.view.cx).toBe(before.cx - 2 * cell.widthPx);
  });

  it("follows a resize: a new panel size, the same place on the chip, a new render at the new pixel size", async () => {
    const { tui, server, c } = start();
    await settle();
    c.handleInput("+");
    await settle();
    tui.terminal.columns = 90;
    tui.terminal.rows = 30;
    c.render(90);
    await settle();
    const g2 = chipGeometry(90, 30);
    if (!g2) throw new Error("size");
    expect(c.state.geometry.width).toBe(g2.width);
    const size2 = pictureSize(g2, cell);
    expect(server.calls.at(-1)).toMatchObject({ width: size2.width, height: size2.height });
    // The nearest scale: within half a zoom step of the one before.
    const before = scaleAt(die, pictureSize(chipGeometry(120, 40) as never, cell), 1);
    const after = scaleAt(die, size2, c.state.view.level);
    expect(Math.abs(Math.log2(after / before))).toBeLessThanOrEqual(0.25);
    const lines = c.render(90);
    expect(lines).toHaveLength(g2.height);
    expect(landmarks(lines).first - landmarks(lines).title).toBe(2);
  });

  it("says when the terminal becomes too small, and recovers", async () => {
    const { tui, c } = start();
    await settle();
    tui.terminal.columns = 20;
    const small = c
      .render(20)
      .map((l) => stripTerminalSequences(l))
      .join(" ");
    expect(small).toContain("needs at least");
    expect(small).not.toContain(PLACEHOLDER);
    tui.terminal.columns = 120;
    await settle();
    expect(c.render(120).join("")).toContain(PLACEHOLDER);
  });

  it("saves the view on screen to .tapeloop/views/saved/", async () => {
    const { c } = start();
    await settle();
    c.handleInput("s");
    expect(c.state.note?.text).toMatch(
      /^Saved \.tapeloop\/views\/saved\/tt_um_example-\d{8}-\d{6}\.png \(\d+×\d+ px\)$/,
    );
  });

  it("closing deletes every image it sent and ends the panel", async () => {
    const { tui, c, closed } = start();
    await settle();
    c.handleInput("+");
    await settle();
    c.handleInput("q");
    expect(closed()).toBe(1);
    expect(new Set(tui.deleted())).toEqual(new Set(tui.transmitted()));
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
    // The cell size reply goes on to pi-tui as well.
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
