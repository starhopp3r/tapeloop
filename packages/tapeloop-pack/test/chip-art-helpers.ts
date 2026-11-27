// Helpers for /chip-art's tests (ADR 0013): a panel at any step, with a stand-in renderer that
// records what it is asked, and the sky DEF fixture's free space.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  type ArtTarget,
  digitalSpace,
  encodePng,
  loadArtData,
  type OpenedLayout,
  parseDefLayer,
  type Raster,
} from "@tapeloop/shared";
import { type ArtPanelSession, type ArtWork, chipArtComponent } from "../extensions/ui/chip-art.ts";
import type { Ink } from "../extensions/ui/ink.ts";

export const SKY_DEF = join(
  import.meta.dirname,
  "..",
  "..",
  "shared",
  "test",
  "fixtures",
  "art",
  "def",
  "sky.def",
);

/** A picture: a ring with a dot, opaque, dark on light. */
export function testRaster(w = 32, h = 24): Raster {
  const rgba = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const d = Math.hypot(x - w / 2, y - h / 2);
      const dark = (d > h / 3 && d < h / 2.2) || d < 2;
      rgba.set(dark ? [0, 0, 0, 255] : [255, 255, 255, 255], (y * w + x) * 4);
    }
  return { width: w, height: h, rgba };
}

export interface FakeServer {
  calls: { op: string; [k: string]: unknown }[];
  overlay(r: Record<string, unknown>): Promise<{ shapes: number }>;
  render(r: { out: string; width: number; height: number }): Promise<{ ms: number }>;
  stop(): void;
}

export function fakeServer(): FakeServer {
  const calls: FakeServer["calls"] = [];
  return {
    calls,
    async overlay(r) {
      calls.push({ op: "overlay", ...r });
      return { shapes: Array.isArray(r.rects) ? r.rects.length : 0 };
    },
    async render(r) {
      calls.push({ op: "render", ...r });
      mkdirSync(dirname(r.out), { recursive: true });
      const data = new Uint8Array(r.width * r.height * 4).fill(40);
      writeFileSync(r.out, encodePng({ width: r.width, height: r.height, data }));
      return { ms: 1 };
    },
    stop() {},
  };
}

export const SKY_LAYERS: OpenedLayout["layers"] = [
  {
    index: 0,
    name: "met4.drawing - 71/20",
    source: "71/20@1",
    layer: 71,
    datatype: 20,
    fill: "#c0c0ff",
    frame: "#c0c0ff",
    dither: 1,
    visible: true,
    used: true,
  },
  {
    index: 1,
    name: "met1.drawing - 68/20",
    source: "68/20@1",
    layer: 68,
    datatype: 20,
    fill: "#0000ff",
    frame: "#0000ff",
    dither: 5,
    visible: true,
    used: true,
  },
];

export interface ArtPanelOptions {
  root: string;
  initial?: boolean;
  pictures?: boolean;
  check?: ArtPanelSession["check"];
  tui?: { columns: number; rows: number; written?: string[] };
  target?: Partial<ArtTarget>;
  decode?: ArtPanelSession["decode"];
  exportCommands?: ArtPanelSession["exportCommands"];
}

/** A /chip-art panel on the sky fixture's free space. */
export function artPanel(o: ArtPanelOptions, ink: () => Ink, done: () => void = () => {}) {
  const data = loadArtData();
  const pdk = data.pdks.sky130A;
  if (!pdk) throw new Error("no sky130A art data");
  const def = parseDefLayer(readFileSync(SKY_DEF, "utf8"), "met4");
  const space = digitalSpace(def, {
    spacingNm: 400,
    marginNm: 200,
    pinBandNm: 10000,
    source: "runs/wokwi/final/def/tt_um_example.def",
  });
  const server = fakeServer();
  const written = o.tui?.written ?? [];
  const tui = {
    terminal: {
      columns: o.tui?.columns ?? 120,
      rows: o.tui?.rows ?? 40,
      write: (d: string) => void written.push(d),
    },
    requestRender() {},
    addInputListener: () => () => {},
  };
  const raster = testRaster();
  const work: ArtWork = {
    imagePath: join(o.root, "logo.png"),
    imageName: "logo.png",
    sha256: "c".repeat(64),
    keepCopy: false,
    raster,
    conversion: { threshold: 128, invert: false, dither: false, square: 0.49 },
    placement: { x: 24.2, y: 30, columns: 32, angle: 0, fit: "gap" },
  };
  const target: ArtTarget = {
    root: o.root,
    kind: "digital",
    top: "tt_um_example",
    pdk,
    pdkName: "sky130A",
    ...(o.target?.kind === "analog" ? {} : { verilog: "src/project.v" }),
    ...o.target,
  };
  const session: ArtPanelSession = {
    root: o.root,
    layout: {
      found: true,
      gds: "/p/a.gds",
      rel: "runs/wokwi/final/gds/tt_um_example.gds",
      top: "tt_um_example",
      pdk: "sky130A",
      lyp: "/pdk/a.lyp",
      written: new Date(),
    },
    provenance: { origin: "harden of …", current: "The design has not changed since this harden." },
    server: server as never,
    renderer: "KLayout 0.30.8",
    opened: {
      top: "tt_um_example",
      tops: ["tt_um_example"],
      dbu: 0.001,
      die: { left: 0, bottom: 0, right: 161, top: 111.52 },
      layers: SKY_LAYERS,
    },
    gdsHash: "a".repeat(64),
    lypHash: "b".repeat(64),
    support: {
      graphics: o.pictures !== false,
      placeholders: o.pictures !== false,
      cell: { widthPx: 10, heightPx: 20, source: "cell" },
      complete: true,
    },
    mouse: false,
    target,
    cell: "tt_um_example_art",
    instance: "art_0",
    pdk,
    space,
    gridNm: 5,
    pictures: o.pictures !== false,
    ...(o.decode ? { decode: o.decode } : {}),
    ...(o.exportCommands ? { exportCommands: o.exportCommands } : {}),
    pillow: "13.0.0",
    run: async () => ({ code: 0, stdout: "", stderr: "" }),
    check: o.check ?? { why: "the precheck tools image is not installed" },
    ...(o.initial ? { initial: work } : {}),
    now: () => new Date("2026-11-28T10:00:00Z"),
  };
  const c = chipArtComponent(session, tui, ink, done, {
    width: (o.tui?.columns ?? 120) - 2,
    height: (o.tui?.rows ?? 40) - 2,
  });
  return { c, server, session, work, written };
}
