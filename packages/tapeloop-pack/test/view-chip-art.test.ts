// biome-ignore-all lint/suspicious/noControlCharactersInRegex: these patterns match terminal escape sequences.
// /view-chip with a project's art (ADR 0012, Amendments, 2026-11-30): the faithful drawing stays the
// default; v cycles TapeLoop's art view, labelled on screen; the layer list's only-this and hide-all
// keys; s saves exactly the picture on screen; ? lists every key when the hints are shortened.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { stripTerminalSequences } from "@earendil-works/pi-tui";
import { decodePng, encodePng } from "@tapeloop/shared";
import { afterEach, describe, expect, it } from "vitest";
import { tempDir } from "../../shared/test/helpers.ts";
import { CHIP_SIZING, keysLine } from "../extensions/ui/chip-panel.ts";
import { chipViewComponent, type TuiLike } from "../extensions/ui/chip-view.ts";
import { ink } from "../extensions/ui/ink.ts";
import { hostComponent, hostOverlayOptions } from "../extensions/ui/panel-host.ts";
import { loadTheme } from "../extensions/ui/themes.ts";
import { artViewHooks } from "../extensions/ui/view-chip-command.ts";
import { busyLayout } from "./chip-art-helpers.ts";

const theme = loadTheme("tapeloop-dark");
const caps = { color: "truecolor", glyphs: "unicode" } as const;
const k = () => ink(theme, caps);
const wait = (ms = 60) => new Promise((r) => setTimeout(r, ms));

class Tui implements TuiLike {
  writes: string[] = [];
  terminal = { columns: 140, rows: 44, write: (d: string) => void this.writes.push(d) };
  requestRender() {}
  addInputListener() {
    return () => {};
  }
  pictures() {
    const out: ReturnType<typeof decodePng>[] = [];
    let cur = "";
    for (const m of this.writes.join("").matchAll(/\x1b_G([^;\x1b]*);([^\x1b]*)\x1b\\/g)) {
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
}

const layers = ["met1.drawing - 68/20", "met2.drawing - 69/20", "met4.drawing - 71/20"].map(
  (name, index) => ({
    index,
    name,
    source: `${68 + index}/20@1`,
    layer: 68 + index,
    datatype: 20,
    fill: "#ff00ff",
    frame: "#ff00ff",
    dither: 1,
    visible: true,
    used: true,
  }),
);

describe("/view-chip with the project's art", () => {
  let t: ReturnType<typeof tempDir>;
  afterEach(() => t?.cleanup());

  function start() {
    t = tempDir();
    const tui = new Tui();
    const calls: { out: string }[] = [];
    const server = {
      async render(r: { out: string; width: number; height: number }) {
        calls.push(r);
        mkdirSync(dirname(r.out), { recursive: true });
        writeFileSync(r.out, encodePng(busyLayout(r.width, r.height)));
        return { ms: 1 };
      },
      stop() {},
    };
    let inner: ReturnType<typeof chipViewComponent> | undefined;
    const art = {
      rects: [{ x0: 30000, y0: 20000, x1: 60000, y1: 50000 }],
      cell: "tt_um_example_art",
    };
    const box = { width: 138, height: 42 };
    inner = chipViewComponent(
      {
        root: t.path,
        layout: {
          found: true,
          gds: "/p/a.gds",
          rel: "runs/wokwi/final/gds/a.gds",
          top: "tt_um_example",
          pdk: "sky130A",
          lyp: "/a.lyp",
          written: new Date(),
        },
        provenance: { origin: "harden", current: "current" },
        server: server as never,
        renderer: "KLayout 0.30.8",
        opened: {
          top: "tt_um_example",
          tops: ["tt_um_example"],
          dbu: 0.001,
          die: { left: 0, bottom: 0, right: 161, top: 111.52 },
          layers,
        },
        gdsHash: "a".repeat(64),
        lypHash: "b".repeat(64),
        support: {
          graphics: true,
          placeholders: true,
          cell: { widthPx: 10, heightPx: 20, source: "cell" },
          complete: true,
        },
        mouse: false,
      },
      tui,
      k,
      () => {},
      box,
      artViewHooks(art, "tt_um_example", "sky130A", k, () => inner),
    );
    const screen = (cols = 140, rows = 44) => {
      const host = hostComponent(
        "view-chip",
        CHIP_SIZING,
        inner as never,
        { terminal: { columns: cols, rows }, requestRender() {} },
        theme as never,
        caps as never,
      );
      const o = hostOverlayOptions(CHIP_SIZING, () => ({
        terminal: { columns: cols, rows },
        requestRender() {},
      }))();
      return host
        .render(o.width)
        .map((l) => stripTerminalSequences(l))
        .join("\n");
    };
    return { tui, c: inner, calls, screen, root: t.path };
  }

  it("keeps the faithful drawing as the default, offers the art view, and labels it as TapeLoop's drawing", async () => {
    const { tui, c, screen } = start();
    screen();
    await wait();
    expect(screen()).toMatch(
      /This project has art \(tt_um_example_art\): v shows it as TapeLoop draws it/,
    );
    const faithful = tui.pictures().at(-1);
    // The faithful picture is KLayout's file as it is: no white art pixels.
    expect(
      faithful?.data.some(
        (v, i) =>
          i % 4 === 0 && v === 255 && faithful.data[i + 1] === 255 && faithful.data[i + 2] === 255,
      ),
    ).toBe(false);
    c.handleInput("v");
    await wait();
    expect(screen()).toMatch(
      /Art view: the art drawn by TapeLoop over the layout, dimmed, not the PDK's colours/,
    );
    const art = tui.pictures().at(-1);
    let white = 0;
    for (let i = 0; i < (art?.data.length ?? 0); i += 4)
      if (art?.data[i] === 255 && art.data[i + 1] === 255 && art.data[i + 2] === 255) white++;
    expect(white).toBeGreaterThan(1000);
    c.handleInput("v");
    await wait();
    expect(screen()).toMatch(/over the layout, not the PDK's colours/);
    c.handleInput("v");
    await wait();
    expect(screen()).toMatch(/alone, not the PDK's colours/);
    c.handleInput("v");
    await wait();
    expect(screen()).toMatch(/v shows it as TapeLoop draws it/);
  });

  it("s saves exactly the picture on screen", async () => {
    const { tui, c, screen, root } = start();
    screen();
    await wait();
    c.handleInput("v");
    await wait();
    c.handleInput("s");
    const dir = join(root, ".tapeloop", "views", "saved");
    const file = readdirSync(dir)[0] as string;
    const saved = decodePng(readFileSync(join(dir, file)));
    const last = tui.pictures().at(-1);
    expect(Buffer.from(saved.data).equals(Buffer.from(last?.data ?? []))).toBe(true);
  });

  it("the layer list: o shows only the highlighted layer, h hides them all, a shows them all", async () => {
    const { c, calls, screen } = start();
    screen();
    await wait();
    c.handleInput("l");
    expect(screen()).toMatch(/o only this · h hide all · a show all/);
    c.handleInput("\x1b[B");
    c.handleInput("o");
    expect([...c.state.hidden].sort()).toEqual(["68/20", "70/20"]);
    c.handleInput("h");
    expect(c.state.hidden.size).toBe(3);
    c.handleInput("a");
    expect(c.state.hidden.size).toBe(0);
    await wait();
    expect(calls.length).toBeGreaterThan(1);
  });

  it("never drops keys silently: a shortened line ends with ? before the way out, and ? lists every key", () => {
    const narrow = keysLine("picture", false, 40);
    expect(narrow).toMatch(/\? (all )?keys.*\bq( close)?$/);
    expect(keysLine("picture", false, 200)).not.toMatch(/\?/);
    const { c, screen } = start();
    c.handleInput("?");
    expect(c.state.mode).toBe("keys");
    const s = screen();
    expect(s).toMatch(/All keys/);
    expect(s).toMatch(/v art view/);
    c.handleInput("\x1b");
    expect(c.state.mode).toBe("picture");
  });
});
