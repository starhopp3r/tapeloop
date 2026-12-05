// Helpers for /chip-art's tests (ADR 0013): a panel at any step, with a stand-in renderer that
// records what it is asked, and the sky DEF fixture's free space.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  type ArtTarget,
  digitalSpace,
  encodePng,
  loadArtData,
  maxSpacing,
  type OpenedLayout,
  parseDefLayer,
  type Raster,
  type Rgba,
  wholeSquare,
} from "@tapeloop/shared";
import { type ArtPanelSession, type ArtWork, chipArtComponent } from "../extensions/ui/chip-art.ts";
import type { Ink } from "../extensions/ui/ink.ts";

const FIXTURE_DEF = (id: string) =>
  join(import.meta.dirname, "..", "..", "shared", "test", "fixtures", "art", "def", `${id}.def`);
export const IHP_DEF = FIXTURE_DEF("ihp");
export const GF_DEF = FIXTURE_DEF("gf");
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

/**
 * A stand-in for KLayout's drawing of a dense layout: rails, wires and cells in the PDK colours the
 * art competes with (magenta, blue, cyan, peach), structured as a layout is, not noise.
 */
export function busyLayout(width: number, height: number): Rgba {
  const data = new Uint8Array(width * height * 4);
  const colours = [
    [255, 0, 255],
    [0, 0, 255],
    [0, 255, 255],
    [255, 230, 191],
    [94, 0, 230],
    [0, 0, 0],
  ] as const;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const rail = y % 23 < 3 ? 0 : -1;
      const wire = x % 17 < 2 ? 1 : -1;
      const cell = ((Math.floor(x / 9) * 7 + Math.floor(y / 11) * 13) % 5) + 1;
      const stipple = (x + 2 * y) % 4 === 0;
      const i = rail >= 0 ? rail : wire >= 0 ? wire : stipple ? cell % 4 : 5;
      const c = colours[i] ?? colours[5];
      data.set([c[0], c[1], c[2], 255], (y * width + x) * 4);
    }
  return { width, height, data };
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
      writeFileSync(r.out, encodePng(busyLayout(r.width, r.height)));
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
  /** The real check's setup offer (/chip-art offers it when the first real check is needed). */
  offer?: NonNullable<ArtPanelSession["check"]["offer"]>;
  pdkName?: "sky130A" | "ihp-sg13cmos5l" | "gf180mcuD";
  exportCommands?: ArtPanelSession["exportCommands"];
  /** The square of the art as left (default: the whole square, as art left before the smaller squares). */
  square?: number;
  /** The art as left is also the project's applied art. */
  applied?: boolean;
  /** The applied art's recorded files (default none). */
  appliedFiles?: { path: string; sha256: string }[];
  /** The art as left: its conversion (default: brightness, cut-off 128, as art made before styles). */
  conversion?: Partial<ArtWork["conversion"]>;
  /** The art as left: where it is (default: the largest gap, at x 24.2, y 30). */
  placement?: Partial<ArtWork["placement"]>;
  /** The terminal places one picture over another (relative placements). Default yes. */
  layers?: boolean;
  /** Real worker threads instead of this thread. */
  workers?: boolean;
}

/** A /chip-art panel on the sky fixture's free space. */
/** The panels `artPanel` opened that are not closed yet. */
const openPanels = new Set<{ dispose(): void }>();

/**
 * Closes every panel `artPanel` opened. Call it after each test (`afterEach(closeArtPanels)`): an
 * open panel's timers, the draft saved 800 ms after a change above all, otherwise write into the
 * project after the test's folder was removed, and the folder comes back (the temporary-folder
 * guard, 2026-12-04). Closing saves the draft at once, while the folder is still there.
 */
export function closeArtPanels(): void {
  for (const c of openPanels) c.dispose();
  openPanels.clear();
}

export function artPanel(o: ArtPanelOptions, ink: () => Ink, done: () => void = () => {}) {
  const data = loadArtData();
  const pdkName = o.pdkName ?? "sky130A";
  const pdk = data.pdks[pdkName];
  if (!pdk) throw new Error(`no ${pdkName} art data`);
  const defFile = { sky130A: SKY_DEF, "ihp-sg13cmos5l": IHP_DEF, gf180mcuD: GF_DEF }[pdkName];
  const def = parseDefLayer(readFileSync(defFile, "utf8"), pdk.layer.lef);
  const space = digitalSpace(def, {
    spacingNm: Math.round(maxSpacing(pdk) * 1000),
    marginNm: 200,
    pinBandNm: 5000,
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
    // Art as left before the smaller squares (ADR 0013, Amendments, 2026-11-30, smaller squares): the whole square,
    // which it keeps; `o.square` for another.
    conversion: {
      threshold: 128,
      invert: false,
      dither: false,
      square: o.square ?? wholeSquare(pdk).size,
      ...o.conversion,
    },
    placement: { x: 24.2, y: 30, columns: 32, angle: 0, fit: "gap", ...o.placement },
  };
  const target: ArtTarget = {
    root: o.root,
    kind: "digital",
    top: "tt_um_example",
    pdk,
    pdkName,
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
      pdk: pdkName,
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
      die: {
        left: def.die.x0 / 1000,
        bottom: def.die.y0 / 1000,
        right: def.die.x1 / 1000,
        top: def.die.y1 / 1000,
      },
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
    layers: o.layers !== false && o.pictures !== false,
    ...(o.workers ? {} : { inThread: true }),
    ...(o.decode ? { decode: o.decode } : {}),
    ...(o.exportCommands ? { exportCommands: o.exportCommands } : {}),
    pillow: "13.0.0",
    run: async () => ({ code: 0, stdout: "", stderr: "" }),
    check: o.check ?? {
      why: "the precheck tools image is not installed",
      ...(o.offer ? { offer: o.offer } : {}),
    },
    ...(o.initial ? { initial: work } : {}),
    ...(o.applied
      ? {
          applied: {
            cell: "tt_um_example_art",
            instance: "art_0",
            image: { name: work.imageName, sha256: work.sha256 },
            conversion: work.conversion,
            placement: work.placement,
            pillow: "13.0.0",
            applied: "2026-11-28T10:00:00.000Z",
            files: o.appliedFiles ?? [],
            insertions: [],
            manual: [],
          },
        }
      : {}),
    now: () => new Date("2026-11-28T10:00:00Z"),
  };
  const c = chipArtComponent(session, tui, ink, done, {
    width: (o.tui?.columns ?? 120) - 2,
    height: (o.tui?.rows ?? 40) - 2,
  });
  openPanels.add(c);
  return { c, server, session, work, written };
}
