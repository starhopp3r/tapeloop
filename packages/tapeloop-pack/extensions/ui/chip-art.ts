// /chip-art's panel (ADR 0013; ADR 0006, ADR 0012 and ADR 0013, Amendments, 2026-12-02): five steps,
// Picture, Style, Adjust, Place and Apply, in one frame that is identical on every step
// (chip-art-frame.ts): the picture area, the settings column with the selected row's help at its
// foot, the caption, two status lines and the keys.
//
// Keys: ↑↓ choose a row, ←→ change it, Enter goes to the next step (on an action row, does it), Esc
// goes back, ? is help, and on Style and Place Tab moves between the picture and the column. Letter
// shortcuts stay and are listed in the help.
//
// Speed: the panel's thread only handles keys and writes to the terminal. Making the squares,
// checking them and drawing and encoding the pictures run in a worker thread (`ArtWorker`), the four
// style previews in a second one, so a key is answered at once and held keys never queue (the newest
// request replaces any waiting). Every picture sent is kept in the terminal under a key that says
// what it shows (`PictureStore`), so going back to a step sends no picture. On Place and Apply the
// art is its own picture placed over the background where the terminal can (relative placements,
// asked when the panel opens): moving the art moves its placement and never sends the background
// again. The timing switch (TAPELOOP_ART_TIMING) measures all of it.
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, extname, join, relative } from "node:path";
import { matchesKey, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import {
  type AppliedArt,
  type ArtCheckResult,
  type ArtDraft,
  type ArtModel,
  type ArtPdk,
  type ArtPlan,
  type ArtQuality,
  type ArtShapes,
  type ArtStatus,
  type ArtStyle,
  type ArtTarget,
  ArtWorker,
  analysePicture,
  applyPlan,
  artDir,
  artGds,
  artLayer,
  artLef,
  blankSheet,
  CELL_QUERY,
  type Conversion,
  cellFromResize,
  checkArt,
  clearDraft,
  compositeLayers,
  type Decoded,
  DRAWING_KEY,
  decodePng,
  defaultConversion,
  describePlan,
  drawingPath,
  encodePng,
  exact,
  exportedArt,
  type FitMode,
  fileSha256,
  fitRect,
  fitted,
  fitView,
  IN_BAND_RESIZE_OFF,
  IN_BAND_RESIZE_ON,
  type JobPicture,
  type JobShapes,
  keepInside,
  keptImagePath,
  type LayerView,
  LINE_WEIGHT_MAX,
  LINE_WEIGHT_MIN,
  layerBackground,
  layerGround,
  leastCleared,
  type MetalShade,
  maxSquare,
  minSquare,
  mirrored,
  moved as movedBy,
  type NmBox,
  nativeSize,
  type PictureKey,
  type PictureKind,
  type Placement,
  type PlacementStatus,
  type PreviewResult,
  parseDrawingMeta,
  parseReplies,
  picturePath,
  pixelMultiple,
  pixelStart,
  placedBox,
  placementStatus,
  planApply,
  planRemove,
  pruneCache,
  qualityForms,
  type Raster,
  type RealCheckState,
  type Region,
  type Rgba,
  type Runner,
  regionOf,
  resized,
  resolveDroppedFile,
  retiredMethod,
  runRealCheck,
  STYLES,
  type Survival,
  sha256 as sha,
  shapesOf,
  squarePalette,
  styleConversion,
  styleLabel,
  styleOf,
  suggestedConversion,
  touch,
  turned,
  type View,
  wholeSquare,
  withSquare,
  writeAppliedArt,
  writeComparisonSheet,
  writeDraft,
  writtenFiles,
  zoom,
} from "@tapeloop/shared";
import type { ArtTiming } from "./art-timing.ts";
import {
  type ArtGeometry,
  artGeometry,
  CHIP_ART_SIZING,
  type ColumnRow,
  columnLines,
  fitForms,
  frameRows,
} from "./chip-art-frame.ts";
import {
  ART_STEPS,
  type ArtRow,
  type ArtStep,
  angleWords,
  artInfo,
  detailsText,
  diffLines,
  helpLines,
  hintForms,
  lineWeightWords,
  numbersArea,
  paragraphs,
  pictureAdvice,
  scrolled,
  squareWords,
} from "./chip-art-panel.ts";
import { type Held, PictureStore, pictureRow } from "./chip-art-pictures.ts";
import {
  type ChipViewSession,
  cacheDir,
  cellSizeFrom,
  listedLayers,
  type TuiLike,
  trace,
} from "./chip-view.ts";
import { type Ink, onColour } from "./ink.ts";
import { needsRoomPanel, type Size } from "./panel-host.ts";

export { CHIP_ART_SIZING };

/** How long the art must be still before the real check runs. */
export const CHECK_SETTLE_MS = 1200;
/** Where the picture of the art on the layout goes, when the person asks for it after applying. */
export const DOCS_PICTURE = (cell: string) => `docs/${cell}.png`;
/** The long side of that picture, in pixels. */
export const DOCS_PICTURE_SIDE = 2048;
/** Pictures the Picture step offers from the project, at most. */
export const FOUND_MAX = 8;
/** A picture not ready after this long gets the "updating" mark. */
export const UPDATING_MS = 150;
/** The quiet time after a resize before pictures are drawn for the new size. */
export const SETTLE_MS = 250;
/** Pictures for the neighbouring steps are made once no key has come for this long. */
export const AHEAD_QUIET_MS = 400;
/** Margin, in pixels, around the squares and the picture on Adjust. */
const ADJUST_MARGIN = 8;

/**
 * The real check's setup, offered when the first real check is needed (ADR 0013, Amendments,
 * 2026-11-30): the precheck tools image and, if missing, the PDK at precheck's version.
 */
export interface CheckOffer {
  title: string;
  text: string[];
  /** The commands, as shown. */
  commands: string[];
  /** Declined before: not offered by itself again, only from Apply (or R). */
  declined: boolean;
  decline(): void;
  /** Runs the setup; resolves with what is ready now. */
  run(): Promise<{ ok: boolean; line: string; image?: string; pdkRoot?: string }>;
}

export interface ArtPanelSession extends ChipViewSession {
  target: ArtTarget;
  cell: string;
  instance: string;
  pdk: ArtPdk;
  /** Free space, when a harden (or export) gives it; else the tile's outline. */
  space?: import("@tapeloop/shared").FreeSpace;
  spaceWhy?: string;
  outline?: NmBox;
  gridNm: number;
  /** False in a terminal without pictures. */
  pictures: boolean;
  /**
   * The terminal places one picture relative to another's placeholder cells (asked when the panel
   * opens): the art is then its own picture on Place and Apply.
   */
  layers?: boolean;
  /** Reads a picture (Pillow); undefined when its environment is not ready. */
  decode?: (path: string) => Promise<Decoded>;
  pillow: string;
  run: Runner;
  check: { image?: string; pdkRoot?: string; why?: string; offer?: CheckOffer };
  applied?: AppliedArt;
  draft?: ArtDraft;
  /** Runs the analog export after applying; undefined for digital or when Magic cannot run. */
  exportCommands?: { shown: string[]; run: () => Promise<{ ok: boolean; line: string }> };
  /** The art as it was left (the draft, else the applied art), its picture already read. */
  initial?: ArtWork;
  /** Why the art as it was left could not be opened. */
  initialWhy?: string;
  /** Called after art is applied or removed, so the views refresh. */
  changed?: () => void;
  now?: () => Date;
  /** The timing switch (TAPELOOP_ART_TIMING). */
  timing?: ArtTiming;
  /** The workers' work on this thread (tests that step the panel by hand). */
  inThread?: boolean;
}

/** One state of the art: what decides its squares. */
export interface ArtWork {
  imagePath: string;
  imageName: string;
  sha256: string;
  keepCopy: boolean;
  raster: Raster;
  conversion: Conversion;
  placement: Placement & { fit: FitMode };
  /** What the picture was taken for, and the conversion it suggested. */
  kind?: PictureKind;
}

export function artKey(w: Pick<ArtWork, "sha256" | "conversion" | "placement">): string {
  return JSON.stringify([w.sha256, w.conversion, w.placement]);
}

/** The Place step's View setting. */
export const PLACE_VIEWS: readonly { id: LayerView; words: string }[] = [
  { id: "faint", words: "art over the layout" },
  { id: "full", words: "art over the layout as drawn" },
  { id: "alone", words: "art alone" },
];

/** The Place step's Fit setting. */
export type FitChoice = "whole" | "gap" | "least";
export const FIT_CHOICES: readonly { id: FitChoice; words: string }[] = [
  { id: "whole", words: "whole free space" },
  { id: "gap", words: "largest gap" },
  { id: "least", words: "best spot" },
];

type OverlayKind = "offer" | "diff" | "removal" | "export" | "message";
interface PanelOverlay {
  kind: OverlayKind;
  heading: string;
  /** The text in the picture area's place (inked lines). */
  text: (width: number, ink: Ink) => string[];
  rows: ArtRow[];
  cursor: number;
  scroll: number;
}

const PICTURE_EXT = new Set([".png", ".jpg", ".jpeg", ".bmp"]);
const SKIP_DIRS = new Set(["node_modules", "runs", "tt", "gds", "lef", "macros", "test", "src"]);

/** Pictures in the project a person may mean: its root and the folders one below, not TapeLoop's. */
export function findPictures(root: string, exclude: readonly string[] = []): string[] {
  const out: string[] = [];
  const skip = new Set(exclude.map((p) => join(root, p)));
  const look = (dir: string, depth: number) => {
    let names: string[];
    try {
      names = readdirSync(dir).sort();
    } catch {
      return;
    }
    for (const n of names) {
      if (out.length >= FOUND_MAX) return;
      if (n.startsWith(".")) continue;
      const p = join(dir, n);
      let st: ReturnType<typeof statSync>;
      try {
        st = statSync(p);
      } catch {
        continue;
      }
      if (st.isDirectory()) {
        if (depth < 1 && !SKIP_DIRS.has(n)) look(p, depth + 1);
      } else if (PICTURE_EXT.has(extname(n).toLowerCase()) && !skip.has(p)) out.push(p);
    }
  };
  look(root, 0);
  return out;
}

/** The Style step's previews in the area: two by two, each in its frame with its caption under it. */
export interface StyleTiles {
  mode: "grid" | "one";
  /** Each tile's frame in area cells: [column, row, columns, rows] (the frame included). */
  tiles: [number, number, number, number][];
  /** The picture's cells inside a frame. */
  inner: { columns: number; rows: number };
}

/** The tiles for an area: two by two when each gets at least 3 rows and 10 columns, else one. */
export function styleTiles(columns: number, rows: number): StyleTiles {
  const tw = Math.floor((columns - 3) / 2);
  const th = Math.floor((rows - 6) / 2);
  if (th >= 3 && tw - 2 >= 10)
    return {
      mode: "grid",
      tiles: [0, 1, 2, 3].map(
        (i) =>
          [(i % 2) * (tw + 3), Math.floor(i / 2) * (th + 3), tw, th + 2] as [
            number,
            number,
            number,
            number,
          ],
      ),
      inner: { columns: tw - 2, rows: th },
    };
  return {
    mode: "one",
    tiles: [[0, 0, columns, rows - 1]],
    inner: { columns: columns - 2, rows: rows - 3 },
  };
}

type Rgb = readonly [number, number, number];

/** A picture the area shows: its key, the job that makes it, and where it goes. */
interface Need {
  key: string;
  slot: string;
  /** Area cells it covers: [column, row, columns, rows]. */
  block: [number, number, number, number];
  worker: "art" | "previews";
  picture?: JobPicture;
  layer?: boolean;
}

/** The panel's component, inside the panel host. */
export function chipArtComponent(
  session: ArtPanelSession,
  tui: TuiLike,
  ink: () => Ink,
  done: () => void,
  first: Size,
) {
  const s = session;
  const root = s.root;
  const now = s.now ?? (() => new Date());
  const tm = s.timing;
  const die = s.opened.die;
  let step: ArtStep = "picture";
  let work: ArtWork | undefined;
  /** The squares, and the art they belong to (they arrive from the worker). */
  let shapes: ArtShapes | undefined;
  let shapesKey = "";
  let status: ArtStatus | undefined;
  let survived: Survival | undefined;
  let quality: ArtQuality | undefined;
  let best: { now: number; best: number } | undefined;
  let applied = s.applied;
  let inputError = "";
  let reading = false;
  /** Settings about the panel, not the art. */
  let placeView: LayerView = "faint";
  let shade: MetalShade = "dark";
  let fitChoice: FitChoice | "custom" = "whole";
  const focus: Record<ArtStep, "picture" | "column"> = {
    picture: "column",
    style: "picture",
    adjust: "column",
    place: "picture",
    apply: "column",
  };
  let editing: { id: string; text: string; error?: string | undefined } | undefined;
  let pathField: { text: string; found: number } | undefined;
  let overlay: PanelOverlay | undefined;
  let mode: "main" | "help" | "layers" = "main";
  let helpScroll = 0;
  let layerCursor = 0;
  const hidden = new Set<string>();
  let notice: { forms: string[]; level: "info" | "error" } | undefined;
  /** Each step's chosen row, by id, so going back finds it where it was. */
  const cursorId: Partial<Record<ArtStep, string>> = {};
  /** The Style step's chosen preview. */
  let styleSel = 0;
  let previews: PreviewResult[] | undefined;
  let previewsFor = "";
  let offeredThisSession = false;
  let check: {
    state: "absent" | "pdk" | "setup" | "idle" | "running" | "done" | "stale";
    result?: ArtCheckResult;
    forKey?: string;
    ms?: number;
  } = !s.check.image
    ? { state: "absent" }
    : !s.check.pdkRoot
      ? { state: "pdk" }
      : { state: "idle" };
  let checkTimer: NodeJS.Timeout | undefined;
  let checkSeq = 0;
  let checkAbort: AbortController | undefined;
  let styleMode: "grid" | "one" = "grid";
  let draftTimer: NodeJS.Timeout | undefined;
  let closed = false;
  const found = findPictures(root, [
    ...(applied?.files.map((f) => f.path) ?? []),
    DOCS_PICTURE(s.cell),
  ]);
  let olderFile: boolean | undefined;
  /** Place's zoom: undefined is the whole chip, fitted. */
  let placeZoom: View | undefined;

  // ---- the terminal ------------------------------------------------------------------------------

  const writeOut = (data: string) => tui.terminal.write(data);
  const store = new PictureStore(writeOut);
  if (tm) store.aheadWrap = (fn) => tm.ahead(fn);
  const cell = cellSizeFrom(s.support);
  const cellPx = () => ({
    widthPx: Math.max(1, Math.round(cell.widthPx)),
    heightPx: Math.max(1, Math.round(cell.heightPx)),
  });
  let lastBox: Size = first;
  let geometry: ArtGeometry | undefined = artGeometry(first);
  /** Until the size has been still for SETTLE_MS, no picture is drawn for the new size. */
  let settling = false;
  let settleTimer: NodeJS.Timeout | undefined;
  const layers = Boolean(s.layers) && s.pictures;
  const artWorker = new ArtWorker(s.inThread ? { inThread: true } : {});
  const previewWorker = new ArtWorker(s.inThread ? { inThread: true } : {});

  writeOut(IN_BAND_RESIZE_ON);
  const offInput = tui.addInputListener((data) => {
    const replies = parseReplies(data);
    if (replies.length === 0) return undefined;
    let ours = true;
    for (const r of replies) {
      if (r.kind === "resize") {
        const c = cellFromResize(r);
        if (c) Object.assign(cell, c, { source: "cell" as const });
        settleSoon();
      } else if (r.kind === "cell") {
        Object.assign(cell, { widthPx: r.widthPx, heightPx: r.heightPx, source: "cell" as const });
        ours = false;
      } else ours = false;
    }
    if (ours) tui.requestRender();
    return ours ? { consume: true } : undefined;
  });
  const settleSoon = () => {
    settling = true;
    if (settleTimer) clearTimeout(settleTimer);
    settleTimer = setTimeout(() => {
      settleTimer = undefined;
      settling = false;
      if (!closed) {
        writeOut(CELL_QUERY);
        refresh();
        settleLayer();
      }
    }, SETTLE_MS);
    settleTimer.unref?.();
  };

  const model = (w: ArtWork | undefined = work): ArtModel | undefined =>
    w
      ? {
          raster: w.raster,
          conversion: w.conversion,
          placement: w.placement,
          pdk: s.pdk,
          ...(s.space ? { space: s.space } : {}),
          ...(s.outline ? { outline: s.outline } : {}),
          gridNm: s.gridNm,
        }
      : undefined;

  const kindOf = (w: ArtWork): PictureKind => {
    w.kind ??= analysePicture(w.raster, fitsAtOne);
    return w.kind;
  };

  /** The squares for the art as it stands, made here when the worker has not sent them yet. */
  const shapesNow = (): ArtShapes | undefined => {
    if (!work) return undefined;
    const key = artKey(work);
    if (shapes && shapesKey === key) return shapes;
    shapes = shapesOf(model() as ArtModel);
    shapesKey = key;
    status = checkArt(shapes, s.pdk, s.space, s.gridNm);
    return shapes;
  };

  const realState = (): RealCheckState => {
    if (!work) return { state: "none" };
    if (check.state === "running") return { state: "running" };
    if (check.state === "done" && check.forKey === artKey(work) && check.result?.ran)
      return check.result.clean ? { state: "clean" } : { state: "dirty", line: check.result.line };
    return { state: "none" };
  };

  /** Whether the art fits, from the latest squares (the current art's once they arrive). */
  const placeStatus = (): PlacementStatus | undefined =>
    shapes ? placementStatus(shapes, s.pdk, s.space, realState(), s.gridNm) : undefined;

  const settingsOf = (w: ArtWork) => ({
    cell: s.cell,
    instance: s.instance,
    image: {
      name: w.imageName,
      sha256: w.sha256,
      ...(w.keepCopy ? { kept: keptImagePath(s.target, s.cell, w.imagePath) } : {}),
    },
    conversion: w.conversion,
    placement: w.placement,
    pillow: s.pillow,
  });

  const saveDraft = () => {
    if (!work) return;
    try {
      writeDraft(root, {
        settings: settingsOf(work),
        imagePath: work.imagePath,
        keepCopy: work.keepCopy,
        saved: now().toISOString(),
      });
    } catch {
      // A draft that cannot be written only means /chip-art starts from the applied art.
    }
  };
  const saveDraftSoon = () => {
    if (draftTimer) clearTimeout(draftTimer);
    draftTimer = setTimeout(saveDraft, 800);
    draftTimer.unref?.();
  };

  const say = (forms: string[], level: "info" | "error" = "info") => {
    notice = { forms, level };
  };

  // ---- the pictures ------------------------------------------------------------------------------

  /** The picture area in pixels. */
  const areaPx = (g: ArtGeometry | undefined = geometry) => {
    const c = cellPx();
    return g
      ? { width: g.areaColumns * c.widthPx, height: g.areaRows * c.heightPx }
      : { width: 0, height: 0 };
  };

  /** Place's region of the chip: the whole die fitted to the area, or the zoomed view. */
  const placeRegion = (): Region | undefined => {
    const px = areaPx();
    if (px.width <= 0 || px.height <= 0) return undefined;
    const v = placeZoom ?? fitView(die, px);
    return { ...regionOf(die, px, v), width: px.width, height: px.height };
  };

  const clipToDie = (b: NmBox): NmBox | undefined => {
    const d = s.space?.die ?? s.outline;
    if (!d) return b;
    const c = {
      x0: Math.max(b.x0, d.x0),
      y0: Math.max(b.y0, d.y0),
      x1: Math.min(b.x1, d.x1),
      y1: Math.min(b.y1, d.y1),
    };
    return c.x1 > c.x0 && c.y1 > c.y0 ? c : undefined;
  };
  const markers = () => ({
    corridors: (s.space?.keepouts ?? []).flatMap((k) => {
      const c = clipToDie(k);
      return c ? [c] : [];
    }),
    ...(s.space ? { room: s.space.room } : {}),
    ...(!s.space && s.outline ? { tile: s.outline } : {}),
  });

  /** KLayout's drawing of the layout for Place's region: a file in the cache, made once. */
  const layoutFiles = new Map<string, "ready" | "pending" | "failed">();
  let renderLock: Promise<unknown> = Promise.resolve();
  const layoutFor = (r: Region): string | undefined => {
    if (!s.layout.gds) return undefined;
    const key: PictureKey = {
      gds: s.gdsHash,
      lyp: s.lypHash,
      klayout: s.renderer,
      box: { left: r.left, bottom: r.bottom, right: r.right, top: r.top },
      size: { width: r.width, height: r.height },
      hidden: [...hidden].sort(),
    };
    const dir = cacheDir(root);
    const out = picturePath(dir, key);
    const known = layoutFiles.get(out);
    if (known === "pending" || known === "failed") return undefined;
    if (known === "ready" || existsSync(out)) {
      if (known !== "ready") touch(out);
      layoutFiles.set(out, "ready");
      return out;
    }
    // While the size settles, no layout is drawn for a size that may last a moment.
    if (settling) return undefined;
    layoutFiles.set(out, "pending");
    tm?.begin("layout");
    const hiddenIdx = s.opened.layers
      .filter((l) => hidden.has(`${l.layer}/${l.datatype}`))
      .map((l) => l.index);
    const run = renderLock.then(() =>
      s.server.render({ box: key.box, ...key.size, hidden: hiddenIdx, out }),
    );
    renderLock = run.catch(() => undefined);
    run.then(
      () => {
        layoutFiles.set(out, "ready");
        pruneCache(dir);
        tm?.end("layout");
        if (!closed) {
          refresh();
          aheadSoon();
        }
      },
      (e) => {
        layoutFiles.set(out, "failed");
        tm?.end("layout");
        if (!closed) {
          say(
            [
              `The layout could not be drawn: ${e instanceof Error ? e.message : String(e)}`,
              "The layout could not be drawn.",
            ],
            "error",
          );
          tui.requestRender();
        }
      },
    );
    return undefined;
  };

  const regionKey = (r: Region) =>
    JSON.stringify([r.left, r.bottom, r.right, r.top, r.width, r.height]);

  /** The art's grid in squares as it stands. */
  const gridOf = (w: ArtWork): [number, number] => {
    const b = placedBox(model(w) as ArtModel, w.placement);
    const sq = Math.round(w.conversion.square * 1000);
    return [Math.round((b.x1 - b.x0) / sq), Math.round((b.y1 - b.y0) / sq)];
  };

  const previewsKeyOf = () =>
    work
      ? JSON.stringify([
          work.sha256,
          work.conversion,
          work.placement.columns,
          work.placement.angle,
          work.placement.mirror ?? false,
        ])
      : "";

  /** The pictures a step shows now. */
  const needsFor = (st: ArtStep): Need[] => {
    const g = geometry;
    if (!g || !s.pictures || mode !== "main" || overlay || !work) return [];
    const c = cellPx();
    const A = g.areaColumns;
    const R = g.areaRows;
    const px = (cols: number, rows: number) => ({
      width: cols * c.widthPx,
      height: rows * c.heightPx,
    });
    const w = work;
    if (st === "picture") {
      const size = px(A, R);
      return [
        {
          key: JSON.stringify(["original", w.sha256, size, shade]),
          slot: "picture",
          block: [0, 0, A, R],
          worker: "art",
          picture: { id: "original", kind: "original", ...size, shade },
        },
      ];
    }
    if (st === "style") {
      const t = styleTiles(A, R);
      styleMode = t.mode;
      const size = px(t.inner.columns, t.inner.rows);
      const pk = previewsKeyOf();
      return [0, 1, 2, 3].map((i) => {
        const tile: [number, number, number, number] =
          t.mode === "grid" ? (t.tiles[i] ?? [0, 0, 0, 0]) : [0, 0, 0, 0];
        return {
          key: JSON.stringify(["preview", pk, i, size, shade]),
          slot: `preview:${i}`,
          block: [tile[0] + 1, tile[1] + 1, t.inner.columns, t.inner.rows] as [
            number,
            number,
            number,
            number,
          ],
          worker: "previews" as const,
          picture: { id: "previews", kind: "previews", ...size, shade } as JobPicture,
        };
      });
    }
    if (st === "adjust") {
      const L = Math.floor(A / 2);
      const left = px(L, R);
      const right = px(A - L, R);
      const pixel = Boolean(w.conversion.pixel);
      return [
        {
          key: JSON.stringify(["left", w.sha256, gridOf(w), left, right, shade]),
          slot: "left",
          block: [0, 0, L, R],
          worker: "art",
        },
        {
          key: JSON.stringify(["right", artKey(w), right, shade, pixel]),
          slot: "right",
          block: [L, 0, A - L, R],
          worker: "art",
          picture: {
            id: "adjust",
            kind: "adjust",
            right,
            left,
            margin: ADJUST_MARGIN,
            shade,
            repairs: pixel,
          },
        },
      ];
    }
    // Place and Apply: the chip.
    const r = placeRegion();
    if (!r) return [];
    const layout = placeView === "alone" ? undefined : layoutFor(r);
    const ready = placeView === "alone" || !s.layout.gds || layout !== undefined;
    const base = {
      ...(layout ? { layout } : {}),
      region: r,
      overlay: markers(),
      view: placeView,
      shade,
    };
    if (layers)
      return [
        {
          key: JSON.stringify(["background", layout ?? "", regionKey(r), placeView, shade]),
          slot: "chip",
          block: [0, 0, A, R],
          worker: "art",
          ...(ready ? { picture: { id: "background", kind: "background", ...base } } : {}),
        },
        {
          key: JSON.stringify(["layer", artKey(w), regionKey(r), placeView, shade]),
          slot: "layer",
          block: [0, 0, A, R],
          worker: "art",
          layer: true,
          picture: { id: "layer", kind: "layer", region: r, view: placeView, shade },
        },
      ];
    return [
      {
        key: JSON.stringify(["composite", artKey(w), layout ?? "", regionKey(r), placeView, shade]),
        slot: "chip",
        block: [0, 0, A, R],
        worker: "art",
        ...(ready ? { picture: { id: "composite", kind: "composite", ...base } } : {}),
      },
    ];
  };

  /** The last picture each slot showed, kept on screen until the new one is ready. */
  const lastIn = new Map<string, Held>();
  /** What each layer picture was drawn for: its pixel in the region and the art's box then. */
  const layerAt = new Map<number, { x: number; y: number; box: NmBox }>();
  /** The requests in flight, by the keys they will answer. */
  const asked = { art: "", previews: "" };
  /** Pictures asked for ahead of time, once each. */
  const aheadAsked = new Set<string>();
  /** Layer keys whose art covered no visible pixel (artLayer returned undefined). */
  const emptyLayers = new Set<string>();
  const hasPicture = (key: string) => store.has(key) || emptyLayers.has(key);
  let lastKeyAt = 0;
  let aheadTimer: NodeJS.Timeout | undefined;
  let waitingSince: number | undefined;
  let currentNeeds: Need[] = [];

  const jobModel = (w: ArtWork) => ({
    sha: w.sha256,
    conversion: w.conversion,
    placement: w.placement,
    pdk: s.pdk,
    ...(s.space ? { space: s.space } : {}),
    ...(s.outline ? { outline: s.outline } : {}),
    gridNm: s.gridNm,
  });

  /** Puts what an answer drew into the terminal, under the keys it was asked for. */
  const takeImages = (
    a: JobShapes,
    keys: Record<string, string>,
    blocks: Record<string, [number, number, number, number]>,
    stale: boolean,
    ahead = false,
  ) => {
    const keep = [...lastIn.values()].map((h) => h.key);
    if (keys.layer && !a.images.layer && !stale) {
      emptyLayers.delete(keys.layer);
      emptyLayers.add(keys.layer);
      if (emptyLayers.size > 64) emptyLayers.delete(emptyLayers.keys().next().value as string);
    }
    for (const [id, img] of Object.entries(a.images)) {
      const key = keys[id];
      if (!key) continue;
      // A stale answer's large pictures are not sent: the newest request's are on their way.
      if (stale && (id === "composite" || id === "background")) continue;
      if (id === "layer") {
        emptyLayers.delete(key);
        const h = store.putLayer(
          key,
          img.png,
          { width: img.width, height: img.height, x: img.x ?? 0, y: img.y ?? 0 },
          keep,
          ahead,
        );
        if (a.shapes) layerAt.set(h.id, { x: img.x ?? 0, y: img.y ?? 0, box: a.shapes.box });
      } else {
        const b = blocks[id] ?? [0, 0, 1, 1];
        store.put(key, img.png, b[2], b[3], { width: img.width, height: img.height }, keep, ahead);
      }
    }
  };

  /** Asks the workers for what the step shows and the terminal does not have yet. */
  const refresh = () => {
    if (closed) return;
    currentNeeds = needsFor(step);
    // While the size settles, the area is laid out for it at once; its pictures come once settled.
    if (!settling) request(currentNeeds, false);
    tui.requestRender();
  };

  const request = (needs: Need[], prefetch: boolean) => {
    const w = work;
    if (!w) return;
    for (const which of ["art", "previews"] as const) {
      const worker = which === "art" ? artWorker : previewWorker;
      const missing = needs.filter(
        (n) =>
          n.worker === which &&
          n.picture &&
          !hasPicture(n.key) &&
          !(prefetch && aheadAsked.has(n.key)),
      );
      if (missing.length === 0) continue;
      const pics = new Map<string, JobPicture>();
      const keys: Record<string, string> = {};
      const blocks: Record<string, [number, number, number, number]> = {};
      for (const n of missing) {
        const p = n.picture as JobPicture;
        if (p.kind === "adjust") {
          keys["adjust:right"] = n.key;
          blocks["adjust:right"] = n.block;
          const left = needs.find((x) => x.slot === "left");
          if (left && !store.has(left.key)) {
            keys["adjust:left"] = left.key;
            blocks["adjust:left"] = left.block;
            pics.set(p.id, p);
          } else {
            const { left: _left, ...rest } = p;
            pics.set(p.id, rest);
          }
        } else if (p.kind === "previews") {
          pics.set(p.id, p);
          for (const x of needs.filter((y) => y.slot.startsWith("preview:"))) {
            keys[x.slot] = x.key;
            blocks[x.slot] = x.block;
          }
        } else {
          pics.set(p.id, p);
          keys[p.id] = n.key;
          blocks[p.id] = n.block;
        }
      }
      const sig = JSON.stringify(Object.values(keys).sort());
      if (asked[which] === sig) continue;
      if (prefetch && worker.pending) continue;
      if (prefetch) for (const k2 of Object.values(keys)) aheadAsked.add(k2);
      asked[which] = sig;
      worker.setRaster(w.sha256, w.raster);
      const pictures = [...pics.values()];
      const shapeless = pictures.every((p) => p.kind === "original" || p.kind === "background");
      const chip = step === "place" || step === "apply";
      if (!prefetch) tm?.begin(which);
      if (!prefetch && waitingSince === undefined) waitingSince = Date.now();
      const forKey = artKey(w);
      const kind = which === "previews" ? kindOf(w) : undefined;
      worker.request(
        {
          model: jobModel(w),
          ...(kind ? { kind } : {}),
          pictures,
          ...(which === "art" && chip && !shapeless ? { best: true } : {}),
          ...(which === "art" && shapeless && !chip ? { noShapes: true } : {}),
        },
        {
          shapes: (a, stale) => {
            if (closed) return;
            if (!worker.pending || !stale) tm?.end(which);
            if (asked[which] === sig) asked[which] = "";
            if (which === "previews" && a.previews) {
              if (!stale) {
                previews = a.previews;
                previewsFor = JSON.parse(sig).length ? previewsKeyOfFor(forKey) : previewsFor;
              }
              const images = Object.fromEntries(
                a.previews.map((p, i) => [`preview:${i}`, p.image]),
              );
              const take = () => takeImages({ ...a, images }, keys, blocks, false, prefetch);
              if (tm && prefetch) tm.ahead(take);
              else take();
            } else {
              if (a.shapes && work && forKey === artKey(work)) {
                shapes = a.shapes;
                shapesKey = forKey;
                if (a.status) status = a.status;
                if (check.state === "done" && check.forKey !== forKey) check = { state: "stale" };
                noteOlder();
              } else if (a.shapes && !stale && (!work || shapesKey !== artKey(work))) {
                // An older art's squares still say roughly where it is until the newest arrive.
                shapes = a.shapes;
                shapesKey = forKey;
              }
              const take = () => takeImages(a, keys, blocks, stale, prefetch);
              if (tm && prefetch) tm.ahead(take);
              else if (tm) tm.block("sending the pictures", take);
              else take();
            }
            if (!worker.pending || !stale) waitingSince = undefined;
            settleLayer();
            tui.requestRender();
            if (!stale && !closed) {
              const again = needsFor(step);
              currentNeeds = again;
              if (again.some((n) => n.picture && !hasPicture(n.key))) request(again, false);
              else aheadSoon();
            }
          },
          figures: (f) => {
            if (closed || !work || forKey !== artKey(work)) return;
            if (f.survival) survived = f.survival;
            if (f.quality) quality = f.quality;
            if (f.best) best = { now: f.best.now, best: f.best.best };
            tui.requestRender();
          },
          error: (why) => {
            if (closed) return;
            tm?.end(which);
            asked[which] = "";
            waitingSince = undefined;
            say([`A picture could not be drawn: ${why}`, "A picture could not be drawn."], "error");
            tui.requestRender();
          },
        },
      );
    }
  };
  /** The previews' key for the art a request was made for (the art may have changed since). */
  const previewsKeyOfFor = (forKey: string) =>
    work && forKey === artKey(work) ? previewsKeyOf() : "";

  /** The neighbouring steps' pictures, once no key has come for AHEAD_QUIET_MS. */
  const aheadSoon = () => {
    if (aheadTimer) clearTimeout(aheadTimer);
    const wait = Math.max(0, AHEAD_QUIET_MS - (Date.now() - lastKeyAt));
    aheadTimer = setTimeout(() => {
      aheadTimer = undefined;
      if (closed) return;
      if (Date.now() - lastKeyAt < AHEAD_QUIET_MS) aheadSoon();
      else prefetchNext();
    }, wait);
    aheadTimer.unref?.();
  };

  /** When the step's pictures are in and the workers idle: the neighbouring steps' pictures. */
  const prefetchNext = () => {
    const order: ArtStep[] = ["picture", "style", "adjust", "place", "apply"];
    const i = order.indexOf(step);
    const next = order[i + 1];
    const back = order[i - 1];
    const needs = [...(next ? needsFor(next) : []), ...(back ? needsFor(back) : [])];
    if (needs.length > 0) request(needs, true);
  };

  /** Places the art layer where the art is now: its latest picture, shifted if drawn elsewhere. */
  const settleLayer = () => {
    if (!layers) return;
    const show =
      (step === "place" || step === "apply") && mode === "main" && !overlay && Boolean(work);
    const bgNeed = currentNeeds.find((n) => n.slot === "chip");
    const layerNeed = currentNeeds.find((n) => n.slot === "layer");
    const bg = bgNeed ? (store.get(bgNeed.key) ?? lastIn.get("chip")) : undefined;
    if (!show || !bg || !layerNeed || !work || emptyLayers.has(layerNeed.key)) {
      store.hideLayer();
      return;
    }
    const exactLayer = store.get(layerNeed.key);
    const l = exactLayer ?? lastIn.get("layer");
    if (!l) return;
    if (exactLayer) lastIn.set("layer", exactLayer);
    const at = layerAt.get(l.id);
    const r = placeRegion();
    if (!at || !r) return;
    // Shifted by the move since it was drawn: the exact picture follows from the worker.
    const box = placedBox(model() as ArtModel, work.placement);
    const sc = (r.right - r.left) / r.width;
    const dx = Math.round((box.x0 - at.box.x0) / 1000 / sc);
    const dy = Math.round(-(box.y1 - at.box.y1) / 1000 / sc);
    store.placeLayer(l, bg, at.x + dx, at.y + dy, areaPx(), cellPx());
  };

  // ---- the picture area --------------------------------------------------------------------------

  const ground = (): Rgb =>
    step === "place" || step === "apply"
      ? layerGround(placeView, shade)
      : squarePalette(shade).ground;

  /** Pads a line of text (never placeholder cells) to exactly `width` columns. */
  const fitTo = (l: string, width: number) => {
    const w = visibleWidth(l);
    return w >= width ? l : l + " ".repeat(width - w);
  };

  const previewCaption = (p: PreviewResult, width: number) =>
    fitForms(
      [
        `${p.name} · ${p.quality.word}${p.suggested ? " · suggested" : ""}${p.unavailable ? " · not for pixel art" : ""}`,
        `${p.name} · ${p.quality.word}`,
        p.name,
        `${p.name.split(" ")[0]} · ${p.quality.word}`,
        p.name.split(" ")[0] ?? "",
        "",
      ],
      width,
    );

  const numbersText = () => {
    const b = work ? placedBox(model() as ArtModel, work.placement) : undefined;
    const sq = work ? work.conversion.square * 1000 : 1;
    return [
      "This terminal cannot show pictures, so the art is described in numbers:",
      "",
      b && work
        ? `${Math.round((b.x1 - b.x0) / sq)} × ${Math.round((b.y1 - b.y0) / sq)} squares of ${work.conversion.square} µm at x ${(b.x0 / 1000).toFixed(2)}, y ${(b.y0 / 1000).toFixed(2)} µm`
        : "",
    ];
  };

  /** The picture area's rows: placeholder cells, or text where there is no picture. */
  const areaRows = (g: ArtGeometry, k: Ink): string[] => {
    const A = g.areaColumns;
    const R = g.areaRows;
    const blank = (n: number) => " ".repeat(Math.max(0, n));
    const textArea = (lines: string[]) => {
      const out = lines.slice(0, R).map((l) => fitTo(l, A));
      while (out.length < R) out.push(blank(A));
      return out;
    };
    if (mode === "help") return textArea(helpArea(A, R, k));
    if (mode === "layers") return textArea(layerArea(A, R, k));
    if (overlay) {
      const o = overlay;
      const lines = o.text(A - 2, k).map((l) => ` ${l}`);
      const scrolls = o.kind === "diff" || o.kind === "removal";
      if (scrolls) o.scroll = Math.min(o.scroll, Math.max(0, lines.length - (R - 2)));
      return textArea(scrolled(lines, scrolls ? o.scroll : 0, R, A, k));
    }
    if (!work)
      return textArea(
        [
          "",
          ...paragraphs(
            [
              "Choose a picture: type its path or drop the file onto the terminal (PNG, JPEG or BMP), or pick one the project has.",
              ...pictureAdvice(s.space, defaultConversion(s.pdk).square),
            ],
            k,
            A - 2,
            "muted",
          ),
        ].map((l) => ` ${l}`),
      );
    if (!s.pictures) return textArea(numbersArea(numbersText(), k, A, R));
    const gr = ground();
    const paint = (t: string) => onColour(k.caps, gr, t);
    // Each row is built from segments, left to right: text on the ground, or a picture's cells.
    const segs: { at: number; text: string; width: number }[][] = Array.from(
      { length: R },
      () => [],
    );
    const put = (row: number, at: number, text: string, width: number) => {
      if (row < 0 || row >= R || width <= 0) return;
      // Text never reaches past its width (placeholder cells are made to their width already).
      const t =
        text.includes("\u{10EEEE}") || visibleWidth(text) <= width
          ? text
          : truncateToWidth(text, width, "");
      segs[row]?.push({ at, text: t, width });
    };
    const slotPicture = (n: Need): Held | undefined => {
      const h = store.get(n.key);
      if (h) {
        lastIn.set(n.slot, h);
        return h;
      }
      const old = lastIn.get(n.slot);
      return old && old.columns > 0 ? old : undefined;
    };
    if (step === "style") {
      const t = styleTiles(A, R);
      styleMode = t.mode;
      const order = t.mode === "one" ? [styleSel] : [0, 1, 2, 3];
      const ascii = k.caps.glyphs === "ascii";
      order.forEach((i, j) => {
        const [x, y, w, h] = t.tiles[j] as [number, number, number, number];
        const sel = i === styleSel;
        const f = ascii
          ? { tl: "+", tr: "+", bl: "+", br: "+", h: sel ? "=" : "-", v: sel ? "#" : "|" }
          : sel
            ? { tl: "╔", tr: "╗", bl: "╚", br: "╝", h: "═", v: "║" }
            : { tl: "┌", tr: "┐", bl: "└", br: "┘", h: "─", v: "│" };
        const colour = (x2: string) =>
          sel ? k.fg(focus.style === "picture" ? "accent" : "warning", x2) : k.fg("dim", x2);
        put(y, x, paint(colour(f.tl + f.h.repeat(w - 2) + f.tr)), w);
        put(y + h - 1, x, paint(colour(f.bl + f.h.repeat(w - 2) + f.br)), w);
        const need = currentNeeds.find((n) => n.slot === `preview:${i}`);
        const held = need ? slotPicture(need) : undefined;
        for (let r = 1; r < h - 1; r++) {
          put(y + r, x, paint(colour(f.v)), 1);
          put(y + r, x + 1, held ? pictureRow(held, r - 1, w - 2) : paint(blank(w - 2)), w - 2);
          put(y + r, x + w - 1, paint(colour(f.v)), 1);
        }
        const p = previews?.[i];
        const cap = p ? previewCaption(p, w - 1) : (STYLES[i]?.name ?? "");
        const text = t.mode === "one" ? [`‹ ${cap} ›  ${i + 1} of 4`, cap] : [cap];
        const capLine = fitForms(text, w - 1);
        put(
          y + h,
          x,
          paint(
            ` ${k.fg(sel ? "accent" : "text", capLine)}${blank(w - 1 - visibleWidth(capLine))}`,
          ),
          w,
        );
      });
    } else {
      for (const n of currentNeeds) {
        if (n.layer) continue;
        const held = slotPicture(n);
        const [x, y, w, h] = n.block;
        for (let r = 0; r < h; r++)
          put(y + r, x, held ? pictureRow(held, r, w) : paint(blank(w)), w);
      }
    }
    return segs.map((row) => {
      row.sort((a, b) => a.at - b.at);
      let out = "";
      let at = 0;
      for (const sg of row) {
        if (sg.at < at) continue;
        if (sg.at > at) out += paint(blank(sg.at - at));
        out += sg.text;
        at = sg.at + sg.width;
      }
      if (at < A) out += paint(blank(A - at));
      return out;
    });
  };

  // ---- the real check ----------------------------------------------------------------------------

  const runCheck = async (): Promise<ArtCheckResult | undefined> => {
    if (!work || !s.check.image || !s.check.pdkRoot) return undefined;
    const sh = shapesNow();
    if (!sh) return undefined;
    const key = artKey(work);
    const seq = ++checkSeq;
    checkAbort?.abort();
    const ac = new AbortController();
    checkAbort = ac;
    const dir = join(root, ".tapeloop", "art", "check");
    mkdirSync(dir, { recursive: true });
    const gds = join(dir, `${s.cell}.gds`);
    const digital = s.target.kind === "digital";
    writeFileSync(gds, artGds(s.cell, sh, s.pdk, digital));
    // The LEF CI's Magic LEF read would read: digital art's own macro LEF, as Apply writes it; on
    // analog, Magic writes the art cell's LEF as the export does (ADR 0013, Amendments, 2026-12-05).
    const lef = join(dir, `${s.cell}.lef`);
    if (digital) writeFileSync(lef, artLef(s.cell, sh, s.pdk, s.space?.keepouts ?? []));
    check = { state: "running", forKey: key };
    tui.requestRender();
    trace("check-start");
    const t = Date.now();
    let result: ArtCheckResult;
    try {
      result = await runRealCheck({
        run: s.run,
        image: s.check.image,
        pdk: s.target.pdkName,
        pdkRoot: s.check.pdkRoot,
        gds,
        cell: s.cell,
        out: join(dir, "reports"),
        lef: digital ? { file: lef } : { export: true },
        root,
        signal: ac.signal,
      });
    } catch (e) {
      if (closed || seq !== checkSeq) return undefined;
      check = { state: "idle" };
      say([`Real check failed: ${e instanceof Error ? e.message : String(e)}`], "error");
      tui.requestRender();
      return undefined;
    }
    trace("check-end", result.line);
    if (closed || seq !== checkSeq) return result;
    check =
      work && artKey(work) === key
        ? { state: "done", result, forKey: key, ms: Date.now() - t }
        : { state: "stale" };
    tui.requestRender();
    return result;
  };

  const checkReady = () => Boolean(s.check.image && s.check.pdkRoot);

  /** Offers the real check's setup: the first time it is needed, or from Apply (or R). */
  const offerCheck = (): boolean => {
    const o = s.check.offer;
    if (!o) return false;
    offeredThisSession = true;
    openOverlay({
      kind: "offer",
      heading: "THE REAL CHECK",
      text: (w, k) => [
        k.fg("accent", o.title),
        "",
        ...paragraphs(o.text, k, w),
        "",
        k.fg("muted", "It will run these commands:"),
        ...o.commands.map((c) => k.fg("accent", `  $ ${c}`)),
        "",
        ...paragraphs(
          [
            "Not now keeps the instant check; the Apply step offers this again whenever you want it.",
          ],
          k,
          w,
          "muted",
        ),
      ],
      rows: [
        {
          id: "offer-yes",
          label: "Set it up",
          kind: "action",
          verb: "set up",
          help: ["Builds the check's tools with the commands shown."],
          act: () => void acceptOffer(),
        },
        {
          id: "offer-no",
          label: "Not now",
          kind: "action",
          verb: "close",
          help: ["Keeps the instant check; Apply offers this again."],
          act: declineOffer,
        },
      ],
    });
    return true;
  };

  const declineOffer = () => {
    s.check.offer?.decline();
    if (s.check.offer) s.check.offer.declined = true;
    closeOverlay();
  };

  const scheduleCheck = () => {
    if (checkTimer) clearTimeout(checkTimer);
    checkTimer = undefined;
    if (!checkReady()) {
      if (
        s.check.offer &&
        !s.check.offer.declined &&
        !offeredThisSession &&
        check.state !== "setup"
      ) {
        checkTimer = setTimeout(() => {
          checkTimer = undefined;
          if (!overlay && step !== "picture" && !closed) {
            offerCheck();
            tui.requestRender();
          }
        }, CHECK_SETTLE_MS);
        checkTimer.unref?.();
      }
      return;
    }
    // A check already done for the art as it stands is kept; only a change runs it again.
    if (check.state === "done" && work && check.forKey === artKey(work)) return;
    if (check.state !== "running") check = { state: "idle" };
    checkTimer = setTimeout(() => {
      checkTimer = undefined;
      if (step !== "picture") void runCheck();
    }, CHECK_SETTLE_MS);
    checkTimer.unref?.();
  };

  const acceptOffer = async () => {
    const offer = s.check.offer;
    closeOverlay();
    if (!offer) return;
    check = { state: "setup" };
    tui.requestRender();
    let r: { ok: boolean; line: string; image?: string; pdkRoot?: string };
    try {
      r = await offer.run();
    } catch (e) {
      if (closed) return;
      check = { state: s.check.image ? "pdk" : "absent" };
      say([`Setup failed: ${e instanceof Error ? e.message : String(e)}`], "error");
      tui.requestRender();
      return;
    }
    if (closed) return;
    if (r.image) s.check.image = r.image;
    if (r.pdkRoot) s.check.pdkRoot = r.pdkRoot;
    if (checkReady()) {
      check = { state: "idle" };
      scheduleCheck();
    } else check = { state: s.check.image ? "pdk" : "absent" };
    say([r.line], r.ok ? "info" : "error");
    tui.requestRender();
  };

  // ---- changes -----------------------------------------------------------------------------------

  /** After a change of the art: the text now, the pictures from the worker, the check once still. */
  const changed = () => {
    if (!work) return;
    survived = undefined;
    quality = undefined;
    best = undefined;
    planCache = undefined;
    saveDraftSoon();
    refresh();
    settleLayer();
    scheduleCheck();
  };

  const noteOlder = () => {
    if (!applied || olderFile !== undefined || s.target.kind !== "digital" || !work || !shapes)
      return;
    if (
      JSON.stringify([applied.conversion, applied.placement]) !==
      JSON.stringify([work.conversion, work.placement])
    )
      return;
    const rec = applied.files.find((f) => f.path === `macros/${s.cell}.gds`);
    if (rec) olderFile = sha(artGds(s.cell, shapes, s.pdk)) !== rec.sha256;
    // The obstructions changed on 2026-12-03 (ADR 0013, Amendments): art whose box reaches into the
    // pin band keeps its applied LEF, and is told so, until it is applied again.
    const lef = applied.files.find((f) => f.path === `macros/${s.cell}.lef`);
    if (lef && !olderFile)
      olderFile =
        sha(Buffer.from(artLef(s.cell, shapes, s.pdk, s.space?.keepouts ?? []))) !== lef.sha256;
  };

  /** Whether a picture fits the free space at one square per picture pixel. */
  const fitsAtOne = (width: number, height: number) => {
    const rect = s.space?.room ?? s.outline;
    if (!rect) return true;
    const sq = Math.round(defaultConversion(s.pdk).square * 1000);
    return width * sq <= rect.x1 - rect.x0 && height * sq <= rect.y1 - rect.y0;
  };

  /** The first placement for a conversion: always inside the free space. */
  const startPlacement = (
    raster: Raster,
    conversion: Conversion,
  ): { placement: Placement & { fit: FitMode }; note?: string } => {
    const base: ArtModel = {
      raster,
      conversion,
      placement: { x: 0, y: 0, columns: 1, angle: 0, fit: "whole" },
      pdk: s.pdk,
      ...(s.space ? { space: s.space } : {}),
      ...(s.outline ? { outline: s.outline } : {}),
      gridNm: s.gridNm,
    };
    const inside = (p: Placement & { fit: FitMode }) => keepInside({ ...base, placement: p });
    if (!conversion.pixel) return { placement: inside(fitted(base, "whole")) };
    const st = pixelStart(base);
    if (st.multiple === 2)
      return {
        placement: inside(st.placement),
        note: `Two squares a pixel: at one, the clean-up would change ${st.changedAtOne} pixels. Size in Place goes to one, with the changes shown.`,
      };
    if (st.changedAtOne > 0)
      return {
        placement: inside(st.placement),
        note: `One square a pixel, as two does not fit: the clean-up changes ${st.changedAtOne} pixels, shown in colour.`,
      };
    return { placement: inside(st.placement) };
  };

  /** The square size, keeping the art's size and centre, then inside the free space. */
  const setSquare = (to: number): void => {
    if (!work) return;
    const min = minSquare(s.pdk).size;
    const max = maxSquare(s.pdk);
    const g = s.gridNm;
    const nm = Math.min(
      Math.round(max * 1000),
      Math.max(Math.round(min * 1000), Math.ceil((to * 1000) / g) * g),
    );
    const next = withSquare(model() as ArtModel, nm / 1000);
    work.conversion = next.conversion;
    work.placement = keepInside({
      ...(model() as ArtModel),
      conversion: next.conversion,
      placement: next.placement,
    });
    changed();
  };

  const switchSquare = (): void => {
    if (!work) return;
    const min = minSquare(s.pdk).size;
    const whole = wholeSquare(s.pdk).size;
    setSquare(Math.abs(work.conversion.square - min) < 1e-9 ? whole : min);
  };

  const loadPicture = async (path: string) => {
    if (!s.decode) {
      inputError =
        "The picture reader (Pillow) is not set up: close the panel and run /chip-art again to set it up.";
      tui.requestRender();
      return;
    }
    reading = true;
    tui.requestRender();
    const d = await s.decode(path);
    reading = false;
    if (closed) return;
    if (!d.ok) {
      inputError = d.why;
      tui.requestRender();
      return;
    }
    const kind = analysePicture(d.raster, fitsAtOne);
    const meta = parseDrawingMeta(d.text?.[DRAWING_KEY]);
    const minNm = Math.round(minSquare(s.pdk).size * 1000);
    const drawing =
      meta &&
      meta.pdk === s.target.pdkName &&
      meta.square >= minNm &&
      meta.square % s.gridNm === 0 &&
      meta.columns === d.raster.width &&
      meta.rows === d.raster.height
        ? meta
        : undefined;
    const conversion: Conversion = drawing
      ? {
          ...defaultConversion(s.pdk),
          square: drawing.square / 1000,
          threshold: 128,
          style: "brightness",
          pixel: { block: 1 },
        }
      : suggestedConversion(d.raster, kind, s.pdk);
    work = {
      imagePath: path,
      imageName: basename(path),
      sha256: d.sha256,
      keepCopy: false,
      raster: d.raster,
      conversion,
      placement: { x: 0, y: 0, columns: 1, angle: 0, fit: "whole" },
      kind,
    };
    fitChoice = "whole";
    let note: string | undefined;
    if (drawing)
      work.placement = {
        x: drawing.x / 1000,
        y: drawing.y / 1000,
        columns: drawing.columns,
        angle: 0,
        fit: "whole",
      };
    else {
      const start = startPlacement(d.raster, conversion);
      work.placement = start.placement;
      note = start.note;
    }
    shapes = undefined;
    shapesKey = "";
    previews = undefined;
    const name = conversion.pixel
      ? "Pixel art"
      : (STYLES.find((x) => x.id === styleOf(conversion))?.name ?? "");
    say(
      drawing
        ? ["A drawing TapeLoop saved: every pixel goes back on the square it came from."]
        : note
          ? [note]
          : [
              `${name} suits this picture: it was taken for ${kind.why}.`,
              `${name} suits this picture.`,
            ],
    );
    inputError = "";
    pathField = undefined;
    olderFile = false;
    cursorId.picture = "use";
    saveDraftSoon();
    refresh();
    aheadSoon();
  };

  /** The art as it was left: decoded by the command before the panel opened; inside the space. */
  const reopen = () => {
    if (s.initial) {
      work = s.initial;
      kindOf(work);
      fitChoice = work.placement.fit === "gap" ? "gap" : "whole";
      const inside = keepInside(model() as ArtModel);
      const notes: string[] = [];
      if (inside !== work.placement) {
        work.placement = inside;
        notes.push(
          "The art was moved inside the free space, which has changed since it was placed.",
        );
      }
      if (applied && retiredMethod(work.conversion))
        notes.push(
          `${styleLabel(work.conversion)}, as applied: its file stays as it is until you apply again.`,
        );
      const min = minSquare(s.pdk).size;
      if (applied && work.conversion.square > min + 1e-9)
        notes.push(
          `Applied at ${work.conversion.square} µm squares; Square size in Adjust goes down to ${min} µm.`,
        );
      if (notes.length > 0) say([notes.join(" "), notes[0] as string]);
      cursorId.picture = "use";
      goTo("place");
      return;
    }
    if (applied)
      inputError =
        s.initialWhy ??
        `The art's picture (${applied.image.name}) is not in the project and not where it was on this computer: give it again to change the art, or remove the art.`;
  };

  const goTo = (next: ArtStep) => {
    editing = undefined;
    pathField = undefined;
    step = next;
    if (next === "place") focus.place = "picture";
    if (next === "style") {
      focus.style = "picture";
      if (work) {
        const cur = styleOf(work.conversion);
        styleSel = Math.max(
          0,
          STYLES.findIndex((x) => x.id === cur),
        );
        if (retiredMethod(work.conversion)) styleSel = STYLES.findIndex((x) => x.id === "shaded");
      }
    }
    if (next === "apply") cursorId.apply = "write";
    if (next !== "picture") scheduleCheck();
    refresh();
    settleLayer();
  };

  const openOverlay = (o: Omit<PanelOverlay, "cursor" | "scroll">) => {
    overlay = { ...o, cursor: 0, scroll: 0 };
    editing = undefined;
    store.hideLayer();
    refresh();
  };
  const closeOverlay = () => {
    overlay = undefined;
    refresh();
    settleLayer();
  };

  let planCache: { key: string; plan: ArtPlan } | undefined;
  const planFor = (): ArtPlan | undefined => {
    if (!work) return undefined;
    const sh = shapesNow();
    if (!sh) return undefined;
    const key = JSON.stringify([artKey(work), work.keepCopy, applied?.applied ?? ""]);
    if (planCache?.key === key) return planCache.plan;
    const plan = planApply(s.target, settingsOf(work), sh, s.space?.keepouts ?? [], {
      ...(work.keepCopy
        ? {
            imageCopy: {
              from: work.imagePath,
              to: keptImagePath(s.target, s.cell, work.imagePath),
            },
          }
        : {}),
      ...(applied ? { previous: applied } : {}),
    });
    planCache = { key, plan };
    return plan;
  };

  const openDiff = () => {
    const plan = planFor();
    if (!plan) return;
    const text = diffLines(describePlan(plan), ink());
    openOverlay({
      kind: "diff",
      heading: "THE CHANGES",
      text: (_w, k) => [
        k.fg("accent", "Apply the art: these changes"),
        k.fg(
          "muted",
          `Applying writes ${s.target.kind === "digital" ? "macros/, src/config.json, the Verilog and test/Makefile" : "the top cell and one new cell"}. Nothing is committed: the guard asks as usual when you commit.`,
        ),
        "",
        ...text,
      ],
      rows: [
        {
          id: "back",
          label: "Back to Apply",
          kind: "action",
          verb: "back",
          help: ["Back to the summary, where Write the art writes these changes."],
          act: closeOverlay,
        },
      ],
    });
  };

  const openRemoval = () => {
    if (!applied) return;
    const plan = planRemove({ root }, applied);
    const text = diffLines(describePlan(plan), ink());
    openOverlay({
      kind: "removal",
      heading: "REMOVE THE ART",
      text: (_w, k) => [k.fg("accent", "Remove the art: these changes"), ...text],
      rows: [
        {
          id: "remove",
          label: "Remove the art",
          kind: "action",
          verb: "remove",
          help: ["Undoes exactly what applying wrote. Nothing is committed."],
          act: () => writeRemoval(plan),
        },
        {
          id: "keep",
          label: "Keep the art",
          kind: "action",
          verb: "back",
          help: ["Back, with nothing changed."],
          act: closeOverlay,
        },
      ],
    });
  };

  let exportRemoves = false;

  const ciNotice = (): string[] => {
    if (s.target.kind !== "digital") return [];
    const mark = join(artDir(root), "ci-picture-notice");
    if (existsSync(mark)) return [];
    try {
      writeFileSync(mark, `${now().toISOString()}\n`);
    } catch {
      // Then it is said again next time.
    }
    return [
      "The picture CI renders (gds_render.png) will not show the art: Tiny Tapeout's renderer draws the standard cells over it. That comes from Tiny Tapeout's tools, not from your art.",
    ];
  };

  const message = (
    lines: string[],
    level: "info" | "warning" | "error",
    after: ArtStep,
    extraRows: ArtRow[] = [],
  ) => {
    openOverlay({
      kind: "message",
      heading: level === "error" ? "NOT WRITTEN" : "DONE",
      text: (w, k) =>
        paragraphs(
          lines,
          k,
          w,
          level === "error" ? "error" : level === "warning" ? "warning" : "text",
        ),
      rows: [
        ...extraRows,
        {
          id: "continue",
          label: "Continue",
          kind: "action",
          verb: "continue",
          help: ["Back to the steps."],
          act: () => {
            overlay = undefined;
            goTo(after === "place" && !work ? "picture" : after);
          },
        },
      ],
    });
  };

  const exportOverlay = () => {
    const after: ArtStep = exportRemoves ? "picture" : "place";
    openOverlay({
      kind: "export",
      heading: "EXPORT",
      text: (w, k) => [
        k.fg("accent", "Export the layout now?"),
        "",
        ...paragraphs(
          [
            exportRemoves
              ? "The art is removed from the Magic cells, but gds/ and lef/, which CI checks, still hold it. TapeLoop can run the analog spec's two export commands:"
              : "The art is in the Magic cells, not yet in gds/ and lef/, which CI checks. TapeLoop can run the analog spec's two export commands:",
          ],
          k,
          w,
        ),
        "",
        ...(s.exportCommands?.shown ?? []).map((c) => k.fg("accent", `  ${c}`)),
      ],
      rows: [
        {
          id: "export-yes",
          label: "Export now",
          kind: "action",
          verb: "export",
          help: ["Runs the two commands shown, with Magic."],
          act: () => void runExport(),
        },
        {
          id: "export-no",
          label: "Not now",
          kind: "action",
          verb: "close",
          help: ["Shows the commands to run yourself."],
          act: () =>
            message(
              [
                exportRemoves
                  ? "Removed from the Magic cells; the exported files still hold the art. Run these from your project, then the precheck:"
                  : "The art is not yet in the exported files. Run these from your project, then the precheck:",
                ...(s.exportCommands?.shown ?? []),
              ],
              "warning",
              after,
            ),
        },
      ],
    });
  };

  /** Why the art cannot be written now, with the step to go back to; undefined when it can. */
  const cannotWrite = (): string | undefined => {
    if (!work) return "There is no art yet: go back to Picture.";
    const st = placeStatus();
    if (st && !st.okay)
      return `${st.status.replace(/\.$/, "")}: go back to ${/Adjust|style|cut-off/.test(st.advice) ? "Adjust" : "Place"}.`;
    if (check.state === "done" && check.result?.ran && !check.result.clean)
      return "The real check failed: go back to Adjust or Place and change the art.";
    return undefined;
  };

  const doWrite = () => {
    if (!work) return;
    const sh = shapesNow();
    if (!sh) return;
    status = checkArt(sh, s.pdk, s.space, s.gridNm);
    const why = cannotWrite();
    if (why || !status.legal) {
      say([`Nothing is written. ${why ?? status.line}`, "Nothing is written."], "error");
      return;
    }
    if (checkReady() && !(check.state === "done" && check.forKey === artKey(work))) {
      if (checkTimer) clearTimeout(checkTimer);
      const checkedKey = artKey(work);
      void runCheck().then((r) => {
        if (
          !closed &&
          step === "apply" &&
          !overlay &&
          r?.clean &&
          work &&
          artKey(work) === checkedKey
        ) {
          writeApply();
          tui.requestRender();
        }
      });
      return;
    }
    writeApply();
  };

  const writeApply = () => {
    const plan = planFor();
    if (!plan || !work) return;
    if (plan.problems.length > 0) {
      message(["Nothing is written:", ...plan.problems], "error", "place");
      return;
    }
    try {
      applyPlan(root, plan);
      const rec: AppliedArt = {
        ...settingsOf(work),
        applied: now().toISOString(),
        files: writtenFiles(plan),
        insertions: plan.insertions,
        manual: plan.manual,
      };
      writeAppliedArt(root, [rec]);
      applied = rec;
      olderFile = false;
      saveDraft();
      s.changed?.();
      if (s.target.kind === "analog" && s.exportCommands) {
        exportRemoves = false;
        exportOverlay();
        return;
      }
      message(
        [
          "Applied.",
          ...(plan.manual.length > 0
            ? [
                "Some edits could not be made with certainty: add the lines listed in the changes by hand.",
              ]
            : []),
          "The harden's evidence is now stale, as after any design change. Next: harden, then the gate-level test, then the precheck (CI runs it when you push).",
          "Nothing was committed.",
          ...ciNotice(),
        ],
        "info",
        "place",
        s.target.kind === "digital"
          ? [
              {
                id: "docs-picture",
                label: "Save a picture into docs/",
                kind: "action",
                verb: "save",
                help: [`Saves the art over your layout to ${DOCS_PICTURE(s.cell)}.`],
                act: () => void saveDocsPicture(),
              },
            ]
          : [],
      );
    } catch (e) {
      message([`Writing failed: ${e instanceof Error ? e.message : String(e)}`], "error", "place");
    }
  };

  const writeRemoval = (plan: ArtPlan) => {
    if (plan.problems.length > 0) {
      message(["Nothing is written:", ...plan.problems], "error", "picture");
      return;
    }
    try {
      applyPlan(root, plan);
      writeAppliedArt(root, []);
      applied = undefined;
      clearDraft(root);
      s.changed?.();
      if (s.target.kind === "analog" && s.exportCommands && plan.manual.length === 0) {
        exportRemoves = true;
        exportOverlay();
        return;
      }
      message(
        [
          "Removed: TapeLoop's files and lines are gone and every edited file is as it was.",
          ...(plan.manual.length > 0
            ? ["Some lines were added by hand: remove them yourself (listed in the changes)."]
            : []),
          s.target.kind === "digital"
            ? "The harden's evidence is stale again: harden, then run the gate-level test and the precheck."
            : "Export the layout again (gds/ and lef/) so the art leaves the exported files too.",
        ],
        "info",
        "picture",
      );
    } catch (e) {
      message(
        [`Writing failed: ${e instanceof Error ? e.message : String(e)}`],
        "error",
        "picture",
      );
    }
  };

  /** TapeLoop's picture of the art over the whole layout, saved into the project. */
  const saveDocsPicture = async () => {
    const sh = shapesNow();
    if (!applied || !sh) return;
    const w = die.right - die.left;
    const h = die.top - die.bottom;
    const scale = Math.max(w, h) / DOCS_PICTURE_SIDE;
    const px = {
      width: Math.max(1, Math.round(w / scale)),
      height: Math.max(1, Math.round(h / scale)),
    };
    const dir = join(root, ".tapeloop", "views", "cache");
    mkdirSync(dir, { recursive: true });
    const out = join(dir, "chip-art-docs-layout.png");
    try {
      await s.server.render({ box: die, ...px, hidden: [], out });
      const layout = decodePng(readFileSync(out));
      const region = { ...die, width: px.width, height: px.height };
      const bg = layerBackground(layout, region, markers(), "faint", "dark");
      const l = artLayer(region, { rects: sh.rects }, "faint", "dark", sh.box);
      const img = compositeLayers(bg, l);
      const rel = DOCS_PICTURE(s.cell);
      mkdirSync(join(root, "docs"), { recursive: true });
      writeFileSync(join(root, rel), encodePng(img, { channels: "rgb", filter: 1, level: 9 }));
      const rec: AppliedArt = {
        ...applied,
        files: [
          ...applied.files.filter((f) => f.path !== rel),
          { path: rel, sha256: fileSha256(join(root, rel)) },
        ],
      };
      writeAppliedArt(root, [rec]);
      applied = rec;
      message(
        [
          `Saved ${rel} (${px.width} × ${px.height} px): the art over your layout, drawn by TapeLoop. Removing the art removes it too, unless you change it.`,
        ],
        "info",
        "place",
      );
    } catch (e) {
      message(
        [`The picture could not be saved: ${e instanceof Error ? e.message : String(e)}`],
        "error",
        "place",
      );
    }
    tui.requestRender();
  };

  const runExport = async () => {
    if (!s.exportCommands) return;
    const after: ArtStep = exportRemoves ? "picture" : "place";
    message(["Exporting with Magic: this takes a few seconds."], "info", after);
    tui.requestRender();
    const r = await s.exportCommands.run();
    message(
      r.ok
        ? [
            ...(exportRemoves ? ["Removed, and exported without the art."] : []),
            r.line,
            "Next: run the analog checks and the precheck in CI. Nothing was committed.",
          ]
        : [r.line, "Run the export by hand:", ...s.exportCommands.shown],
      r.ok ? "info" : "error",
      after,
    );
    s.changed?.();
    tui.requestRender();
  };

  // ---- drawings, the comparison sheet and saving what is on screen ------------------------------

  const saveDrawing = (kind: "sheet" | "art") => {
    const dir = artDir(root);
    try {
      if (kind === "sheet") {
        const fit: FitMode = work?.placement.fit ?? "whole";
        const rect =
          fitRect(
            {
              ...(s.space ? { space: s.space } : {}),
              ...(s.outline ? { outline: s.outline } : {}),
            },
            fit,
          ) ?? shapes?.box;
        if (!rect) return;
        const sq = Math.round((work?.conversion.square ?? minSquare(s.pdk).size) * 1000);
        const sheet = blankSheet(rect, sq, s.space, s.target.pdkName);
        const path = drawingPath(dir, "sheet", s.cell, sheet.meta);
        writeFileSync(path, sheet.png);
        say([
          `Saved ${relative(root, path)}: ${sheet.columns} × ${sheet.rows} pixels, one a square. Draw on it and open it here.`,
          `Saved ${relative(root, path)}.`,
          "Saved the blank sheet.",
        ]);
      } else {
        const sh = shapesNow();
        if (!sh) return;
        const e = exportedArt(sh, s.target.pdkName);
        const path = drawingPath(dir, "art", s.cell, e.meta);
        writeFileSync(path, e.png);
        say([
          `Saved ${relative(root, path)}: the art at one pixel a square (${sh.columns} × ${sh.rows}). Touch it up and open it here.`,
          `Saved ${relative(root, path)}.`,
          "Saved the art as a drawing.",
        ]);
      }
    } catch (e) {
      say(
        [`Could not save: ${e instanceof Error ? e.message : String(e)}`, "Could not save."],
        "error",
      );
    }
  };

  const saveSheet = () => {
    const m = model();
    const w = work;
    if (!m || !w) return;
    say(["Saving the comparison sheet."]);
    tui.requestRender();
    setImmediate(() => {
      if (closed) return;
      try {
        const write = () =>
          writeComparisonSheet(join(artDir(root), "sheets"), m, kindOf(w), shade, {
            pictureName: w.imageName,
            pdkName: s.target.pdkName,
          });
        const r = tm ? tm.block("the comparison sheet", write) : write();
        say([
          `Saved the comparison sheet: ${relative(root, r.page)} (open it in a browser).`,
          `Saved ${relative(root, r.page)}.`,
          "Saved the comparison sheet.",
        ]);
      } catch (e) {
        say(
          [`Could not save: ${e instanceof Error ? e.message : String(e)}`, "Could not save."],
          "error",
        );
      }
      tui.requestRender();
    });
  };

  /** s: the picture area as it is on screen, as one PNG. */
  const saveShown = () => {
    const g = geometry;
    if (!g || !work) return;
    const px = areaPx(g);
    const gr = ground();
    let img: Rgba = {
      width: px.width,
      height: px.height,
      data: new Uint8Array(px.width * px.height * 4),
    };
    for (let k = 0; k < px.width * px.height; k++) img.data.set([gr[0], gr[1], gr[2], 255], k * 4);
    const c = cellPx();
    for (const n of currentNeeds) {
      const h = n.layer ? (store.get(n.key) ?? lastIn.get("layer")) : lastIn.get(n.slot);
      if (!h) continue;
      const src = decodePng(Buffer.from(h.png));
      if (n.layer) {
        const at = layerAt.get(h.id);
        const r = placeRegion();
        if (!at || !r) continue;
        const box = placedBox(model() as ArtModel, work.placement);
        const sc = (r.right - r.left) / r.width;
        img = compositeLayers(img, {
          x: at.x + Math.round((box.x0 - at.box.x0) / 1000 / sc),
          y: at.y + Math.round(-(box.y1 - at.box.y1) / 1000 / sc),
          image: src,
          mask: new Uint8Array(0),
        });
        continue;
      }
      const ox = n.block[0] * c.widthPx;
      const oy = n.block[1] * c.heightPx;
      for (let y = 0; y < src.height; y++)
        for (let x = 0; x < src.width; x++) {
          const tx = ox + x;
          const ty = oy + y;
          if (tx < 0 || ty < 0 || tx >= img.width || ty >= img.height) continue;
          const so = (y * src.width + x) * 4;
          img.data.set(
            [src.data[so] ?? 0, src.data[so + 1] ?? 0, src.data[so + 2] ?? 0, 255],
            (ty * img.width + tx) * 4,
          );
        }
    }
    const savedDir = join(root, ".tapeloop", "views", "saved");
    mkdirSync(savedDir, { recursive: true });
    const p = (n: number) => String(n).padStart(2, "0");
    const d = now();
    const name = `${s.target.top}-art-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.png`;
    writeFileSync(join(savedDir, name), encodePng(img, { channels: "rgb", filter: 1, level: 6 }));
    say([
      `Saved .tapeloop/views/saved/${name} (${px.width}×${px.height} px).`,
      `Saved ${name}.`,
      "Saved the picture.",
    ]);
  };

  // ---- the settings ------------------------------------------------------------------------------

  const setConversion = (c: Conversion) => {
    if (!work) return;
    work.conversion = c;
    changed();
  };
  const setPlacement = (
    p: Placement & { fit: FitMode },
    choice: FitChoice | "custom" = "custom",
  ) => {
    if (!work) return;
    work.placement = p;
    fitChoice = choice;
    changed();
  };

  const setPixel = (on: boolean): void => {
    if (!work || Boolean(work.conversion.pixel) === on) return;
    const kind = kindOf(work);
    if (!on) {
      const style: ArtStyle = kind.kind === "pixel" ? "brightness" : kind.style;
      work.conversion = styleConversion(work.raster, { keepLines: kind.keepLines }, style, {
        square: work.conversion.square,
        invert: work.conversion.invert,
      });
    } else {
      const n = nativeSize(work.raster, { pixel: { block: kind.block } });
      if (!fitsAtOne(n.width, n.height)) {
        say(
          [
            `Too large for one square a pixel: ${n.width} × ${n.height} squares, more than the free space holds.`,
            "Too large for one square a pixel.",
          ],
          "error",
        );
        return;
      }
      const style: ArtStyle = styleOf(work.conversion) === "colour" ? "colour" : "brightness";
      work.conversion = styleConversion(work.raster, { keepLines: false }, style, {
        square: minSquare(s.pdk).size,
        invert: work.conversion.invert,
        pixel: { block: kind.block },
      });
    }
    const start = startPlacement(work.raster, work.conversion);
    work.placement = start.placement;
    fitChoice = "whole";
    if (start.note) say([start.note]);
    changed();
  };

  const resetSuggested = () => {
    if (!work) return;
    const kind = kindOf(work);
    const style = styleOf(work.conversion);
    const pixel = work.conversion.pixel;
    work.conversion = styleConversion(
      work.raster,
      kind,
      style === "shaded" && pixel ? "brightness" : style,
      {
        square: minSquare(s.pdk).size,
        invert: false,
        ...(pixel ? { pixel } : {}),
      },
    );
    work.placement = keepInside(model() as ArtModel);
    changed();
    say(["Back to the suggested settings for this style.", "Reset."]);
  };

  const applyFit = (choice: FitChoice) => {
    const m = model();
    if (!m || !work) return;
    if (choice === "least") {
      const l = leastCleared(m);
      if (l.best >= l.now) {
        say([
          l.now === 0
            ? "The power lines clear none of the picture here."
            : "No position nearby clears less of the picture at this size.",
          "Nothing clears less nearby.",
        ]);
        fitChoice = "least";
        tui.requestRender();
        return;
      }
      setPlacement(l.placement, "least");
      return;
    }
    setPlacement(fitted({ ...m, placement: { ...work.placement, fit: choice } }, choice), choice);
  };

  const num = (t: string, lo: number, hi: number, what: string, whole = false): number | string => {
    const v = Number(t);
    if (t.trim() === "" || !Number.isFinite(v)) return `${what} must be a number.`;
    if (whole && !Number.isInteger(v)) return `${what} must be a whole number.`;
    if (v < lo || v > hi) return `${what} must be from ${lo} to ${hi}.`;
    return v;
  };
  const pct = (v: number | undefined) => (v === undefined ? "" : `${Math.round(v * 100)}%`);

  /** Each step's rows; `all`: every row it can have, for the help view. */
  const rowsFor = (st: ArtStep, all = false): ArtRow[] => {
    const w = work;
    const c = w?.conversion;
    const m = model();
    const rows: ArtRow[] = [];
    const gap = (): ArtRow => ({ id: "gap", label: "", kind: "blank", help: [] });
    if (st === "picture") {
      rows.push({
        id: "file",
        label: "File",
        value: [w?.imageName ?? "none yet"],
        kind: "setting",
        passive: true,
        help: [],
      });
      if (w)
        rows.push({
          id: "size",
          label: "Size",
          value: [`${w.raster.width} × ${w.raster.height} px`],
          kind: "setting",
          passive: true,
          help: [],
        });
      rows.push(gap());
      if (w)
        rows.push({
          id: "use",
          label: "Use this picture",
          kind: "action",
          verb: "next",
          help: [`Continue with ${w.imageName}.`],
          act: () => goTo("style"),
        });
      rows.push({
        id: "choose",
        label: w ? "Choose another picture…" : "Choose a picture…",
        kind: "action",
        verb: "open",
        help: [
          "Type or drop the path of a PNG, JPEG or BMP; the up and down arrows go through the project's pictures.",
        ],
        act: () => {
          pathField = { text: "", found: -1 };
          inputError = "";
        },
      });
      rows.push({
        id: "blank-sheet",
        label: "Save a blank sheet to draw on",
        kind: "action",
        verb: "save",
        keys: ["w saves it"],
        help: [
          "Saves a white sheet with one pixel for every square of the free space, to draw on and open here.",
        ],
        act: () => saveDrawing("sheet"),
        ...(s.space || s.outline
          ? {}
          : { disabled: "The free space is known once the design is hardened." }),
      });
      if (applied || all)
        rows.push({
          id: "remove",
          label: "Remove the art from this project",
          kind: "action",
          verb: "open",
          keys: ["x shows what removing changes"],
          help: ["Shows what removing the art changes, then removes it when you say so."],
          act: openRemoval,
        });
      return rows;
    }
    if (!w || !c || !m) return rows;
    if (st === "style") {
      const p = previews?.[styleSel];
      const info = STYLES[styleSel];
      rows.push({
        id: "style",
        label: info?.name ?? "",
        value: [p?.suggested ? "suggested" : ""],
        kind: "setting",
        passive: true,
        help: [],
        keys: ["t next style", "d Shaded (clustered dots) on and off"],
        fields: ["style", "dither", "halftone", "threshold", "keepLines", "weight"],
      });
      rows.push({
        id: "quality",
        label: "Quality",
        value: [p?.unavailable ? "not for pixel art" : (p?.quality.word ?? "working")],
        kind: "setting",
        passive: true,
        help: [],
      });
      rows.push(gap());
      rows.push({
        id: "sheet",
        label: "Save a comparison sheet",
        kind: "action",
        verb: "save",
        help: ["Saves the four styles side by side as a page to open in a browser."],
        act: saveSheet,
      });
      return rows;
    }
    if (st === "adjust") {
      const style = styleOf(c);
      rows.push({
        id: "threshold",
        label: "Cut-off",
        value: [String(c.threshold)],
        kind: "setting",
        keys: ["←→ on this row (shift: ten)"],
        fields: ["threshold"],
        help:
          style === "shaded"
            ? ["Makes the whole picture lighter or darker: every dot grows or shrinks."]
            : ["How dark a part of the picture must be to become metal."],
        change: (d, big) =>
          setConversion({
            ...c,
            threshold: Math.max(0, Math.min(255, c.threshold + d * (big ? 10 : 1))),
          }),
        set: (t) => {
          const v = num(t, 0, 255, "The cut-off", true);
          if (typeof v === "string") return v;
          setConversion({ ...c, threshold: v });
          return undefined;
        },
      });
      rows.push({
        id: "invert",
        label: "Metal is",
        value: [c.invert ? "light parts" : "dark parts"],
        kind: "setting",
        keys: ["n swaps"],
        fields: ["invert"],
        help: ["Which parts of the picture become metal: the dark ones or the light ones."],
        change: () => setConversion({ ...c, invert: !c.invert }),
      });
      if (all || (!c.pixel && (style !== "shaded" || c.keepLines)))
        rows.push({
          id: "keepLines",
          label: "Keep lines",
          value: [c.keepLines ? "on" : "off"],
          kind: "setting",
          keys: ["k on and off"],
          fields: ["keepLines"],
          help: ["Keeps strokes thinner than a square as lines one square wide."],
          change: () => setConversion({ ...c, keepLines: !c.keepLines }),
        });
      if (all || (!c.pixel && c.keepLines)) {
        const wgt = c.weight ?? 0;
        rows.push({
          id: "weight",
          label: "Line weight",
          value: [lineWeightWords(wgt)],
          kind: "setting",
          keys: ["( thinner", ") heavier"],
          fields: ["weight"],
          help: ["How faint a stroke can be and still be kept: heavier keeps fainter strokes."],
          change: (d) =>
            setConversion({
              ...c,
              keepLines: true,
              weight: Math.max(LINE_WEIGHT_MIN, Math.min(LINE_WEIGHT_MAX, wgt + d)),
            }),
        });
      }
      const min = minSquare(s.pdk).size;
      const whole = wholeSquare(s.pdk).size;
      const max = maxSquare(s.pdk);
      rows.push({
        id: "square",
        label: "Square size",
        value: squareWords(c.square, min, whole),
        kind: "setting",
        keys: ["[ smaller", "] larger", "z the smallest or the whole square"],
        fields: ["square"],
        help: [
          "The size of each metal square: smaller shows more detail, larger is legal on its own.",
        ],
        change: (d, big) => {
          if (big) switchSquare();
          else setSquare(c.square + (d * Math.max(s.gridNm, 10)) / 1000);
        },
        set: (t) => {
          const v = num(t, min, max, "The square size");
          if (typeof v === "string") return v;
          setSquare(v);
          return undefined;
        },
      });
      const mult = c.pixel ? pixelMultiple(m, w.placement) : 0;
      rows.push({
        id: "pixel",
        label: "Pixel art",
        value: c.pixel ? [`on, ${mult} square${mult === 1 ? "" : "s"} a pixel`, "on"] : ["off"],
        kind: "setting",
        keys: ["P on and off"],
        fields: ["pixel"],
        help: [
          "Each picture pixel becomes whole squares, nothing resampled: for pictures drawn at the chip's size.",
        ],
        change: () => setPixel(!c.pixel),
      });
      rows.push({
        id: "shade",
        label: "Drawn as",
        value: [shade === "dark" ? "dark on light" : "bright on dark"],
        kind: "setting",
        help: [
          "How metal is drawn on every step: dark on a light ground, or bright on a dark one.",
        ],
        change: () => {
          shade = shade === "dark" ? "bright" : "dark";
          refresh();
          settleLayer();
        },
      });
      rows.push(gap());
      rows.push({
        id: "reset",
        label: "Reset to suggested",
        kind: "action",
        verb: "reset",
        keys: ["r"],
        help: ["Back to this style's suggested settings for this picture."],
        act: resetSuggested,
      });
      return rows;
    }
    if (st === "place") {
      const pixel = Boolean(c.pixel);
      const b = placedBox(m, w.placement);
      const sq = Math.round(c.square * 1000);
      const um = (v: number) => (v / 1000).toFixed(1);
      rows.push({
        id: "size",
        label: "Size",
        value: [`${Math.round((b.x1 - b.x0) / sq)} × ${Math.round((b.y1 - b.y0) / sq)} squares`],
        second: `${um(b.x1 - b.x0)} × ${um(b.y1 - b.y0)} µm`,
        kind: "setting",
        keys: pixel
          ? ["[ ] one whole multiple smaller or larger"]
          : ["[ ] one square", "{ } ten squares"],
        fields: ["columns"],
        help: pixel
          ? ["How many squares each picture pixel takes."]
          : ["How many squares across: the side arrows change it by one, shift by ten."],
        change: (d, big) => setPlacement(resized(m, d * (big ? 10 : 1))),
        set: (t) => {
          const v = num(t, 1, 2000, "The width in squares", true);
          if (typeof v === "string") return v;
          setPlacement(exact(m, { width: (v * sq) / 1000 }));
          return undefined;
        },
      });
      rows.push({
        id: "angle",
        label: "Angle",
        value: [angleWords(w.placement.angle)],
        kind: "setting",
        signed: true,
        keys: pixel ? [", . a quarter turn"] : [", . one degree", "< > fifteen degrees"],
        fields: ["angle"],
        help: pixel
          ? ["Quarter turns: pixel art keeps its pixels square."]
          : ["Turns the picture before it becomes squares: one degree, or fifteen with shift."],
        change: (d, big) => setPlacement(turned(m, d * (pixel ? 90 : big ? 15 : 1))),
        set: (t) => {
          const v = num(t, -360, 360, "The angle");
          if (typeof v === "string") return v;
          setPlacement(exact(m, { angle: v }));
          return undefined;
        },
      });
      rows.push({
        id: "mirror",
        label: "Mirror",
        value: [w.placement.mirror ? "on" : "off"],
        kind: "setting",
        keys: ["m on and off"],
        fields: ["mirror"],
        help: ["Flips the picture left to right."],
        change: () => setPlacement(mirrored(m), fitChoice),
      });
      rows.push({
        id: "fit",
        label: "Fit",
        value: [
          fitChoice === "custom"
            ? "where you put it"
            : (FIT_CHOICES.find((f) => f.id === fitChoice)?.words ?? ""),
        ],
        kind: "setting",
        keys: [
          "p the largest gap or the whole free space",
          "g the best spot clear of the power lines",
        ],
        fields: ["fit"],
        help: [
          "Which space the art fills: the whole free space, the largest gap, or the best spot.",
        ],
        change: (d) => {
          const i = FIT_CHOICES.findIndex((f) => f.id === fitChoice);
          const next = FIT_CHOICES[
            (i < 0 ? 0 : i + d + FIT_CHOICES.length) % FIT_CHOICES.length
          ] as (typeof FIT_CHOICES)[number];
          applyFit(next.id);
        },
        ...(s.space ? {} : { disabled: "The free space is known once the design is hardened." }),
      });
      rows.push({
        id: "x",
        label: "Left edge",
        value: [`${(b.x0 / 1000).toFixed(2)} µm`],
        kind: "setting",
        keys: ["e types the exact position"],
        fields: ["x"],
        help: ["Where the art's left edge is: one square a press, ten with shift, or type it."],
        change: (d, big) => setPlacement(movedBy(m, d * (big ? 10 : 1), 0)),
        set: (t) => {
          const v = num(t, -1000, 1000, "The left edge");
          if (typeof v === "string") return v;
          setPlacement(exact(m, { x: v }));
          return undefined;
        },
      });
      rows.push({
        id: "y",
        label: "Bottom edge",
        value: [`${(b.y0 / 1000).toFixed(2)} µm`],
        kind: "setting",
        fields: ["y"],
        help: ["Where the art's bottom edge is: one square a press, ten with shift, or type it."],
        change: (d, big) => setPlacement(movedBy(m, 0, d * (big ? 10 : 1))),
        set: (t) => {
          const v = num(t, -1000, 1000, "The bottom edge");
          if (typeof v === "string") return v;
          setPlacement(exact(m, { y: v }));
          return undefined;
        },
      });
      rows.push({
        id: "view",
        label: "View",
        value: [
          PLACE_VIEWS.find((v) => v.id === placeView)?.words ?? "",
          placeView === "full" ? "layout as drawn" : placeView === "alone" ? "art alone" : "layout",
        ],
        kind: "setting",
        keys: ["v the next view", "+ and - zoom on the art", "f the whole chip", "l the layers"],
        help: ["What is drawn behind the art: the layout faint, the layout as drawn, or nothing."],
        change: (d) => {
          const i = PLACE_VIEWS.findIndex((v) => v.id === placeView);
          placeView = (
            PLACE_VIEWS[
              (i + d + PLACE_VIEWS.length) % PLACE_VIEWS.length
            ] as (typeof PLACE_VIEWS)[number]
          ).id;
          refresh();
          settleLayer();
        },
      });
      rows.push(gap());
      rows.push({
        id: "drawing",
        label: "Save the art as a drawing",
        kind: "action",
        verb: "save",
        keys: ["W saves it"],
        help: ["Saves the art with one pixel a square, to touch up and open here."],
        act: () => saveDrawing("art"),
      });
      return rows;
    }
    // apply
    const b = placedBox(m, w.placement);
    const um = (v: number) => (v / 1000).toFixed(1);
    const plan = shapes && shapesKey === artKey(w) ? planFor() : undefined;
    const nFiles = plan ? plan.files.length + plan.edits.length : 0;
    const checkWords =
      check.state === "done" && check.forKey === artKey(w)
        ? check.result?.ran
          ? check.result.clean
            ? "passed"
            : "failed"
          : "did not run"
        : check.state === "running"
          ? "running"
          : check.state === "setup"
            ? "being set up"
            : check.state === "absent" || check.state === "pdk"
              ? "not set up"
              : "not run yet";
    const info = (id: string, label: string, value: string): ArtRow => ({
      id,
      label,
      value: [value],
      kind: "setting",
      passive: true,
      help: [],
    });
    rows.push(info("a-picture", "Picture", w.imageName));
    rows.push(info("a-style", "Style", c.pixel ? "Pixel art" : styleLabel(c)));
    rows.push(info("a-size", "Size", `${um(b.x1 - b.x0)} × ${um(b.y1 - b.y0)} µm`));
    rows.push(info("a-power", "Power lines clear", survived ? pct(survived.power) : "working"));
    rows.push(info("a-check", "Check", checkWords));
    rows.push({
      id: "keepCopy",
      label: "Keep a copy of the picture",
      value: [w.keepCopy ? "yes" : "no"],
      kind: "setting",
      keys: ["y keep a copy", "n don't"],
      help: w.keepCopy
        ? [
            `A copy goes to ${keptImagePath(s.target, s.cell, w.imagePath)}; the repository is usually public.`,
          ]
        : ["Without a copy, only the picture's name and fingerprint are recorded."],
      change: () => {
        w.keepCopy = !w.keepCopy;
        planCache = undefined;
        saveDraftSoon();
      },
    });
    rows.push(gap());
    rows.push({
      id: "changes",
      label: nFiles > 0 ? `See the ${nFiles} files and the changes` : "See the files and changes",
      kind: "action",
      verb: "open",
      help: ["Shows every file applying writes and every line it changes."],
      act: openDiff,
    });
    if (all || (!checkReady() && s.check.offer))
      rows.push({
        id: "real-check",
        label: "Set up the real check",
        kind: "action",
        verb: "set up",
        keys: ["R runs or sets up the real check"],
        help: ["Sets up CI precheck's own rules so they check the art here."],
        act: () => void offerCheck(),
      });
    const why = cannotWrite();
    rows.push({
      id: "write",
      label: "Write the art",
      kind: "action",
      verb: "write",
      help: why
        ? [why]
        : applied
          ? ["Replaces the art applied earlier.", "Nothing is committed."]
          : ["Writes the art into the project.", "Nothing is committed."],
      act: doWrite,
      ...(why ? { disabled: why } : {}),
    });
    return rows;
  };

  const rowsNow = (): ArtRow[] => (overlay ? overlay.rows : rowsFor(step));
  const selectable = (r: ArtRow | undefined) => Boolean(r && r.kind !== "blank" && !r.passive);

  const cursorOf = (rows: readonly ArtRow[]): number => {
    if (overlay) return Math.min(overlay.cursor, Math.max(0, rows.length - 1));
    const id = cursorId[step];
    const i = rows.findIndex((r) => r.id === id && selectable(r));
    if (i >= 0) return i;
    return Math.max(
      0,
      rows.findIndex((r) => selectable(r)),
    );
  };

  const moveCursor = (d: -1 | 1) => {
    const rows = rowsNow();
    let i = cursorOf(rows);
    let j = i + d;
    while (j >= 0 && j < rows.length && !selectable(rows[j])) j += d;
    if (j < 0 || j >= rows.length) return;
    i = j;
    if (overlay) overlay.cursor = i;
    else cursorId[step] = rows[i]?.id ?? "";
  };

  /** Enter in the Style step: the chosen style's preview becomes the art. */
  const confirmStyle = () => {
    if (!work) return;
    const p = previews?.[styleSel];
    if (p?.unavailable) {
      say([p.unavailable]);
      return;
    }
    if (p && previewsFor === previewsKeyOf()) {
      if (!p.current) {
        work.conversion = p.conversion;
        changed();
      }
    } else {
      // The previews are not ready: the style's defaults, which is what its preview shows.
      const style = STYLES[styleSel]?.id;
      if (style && (style !== styleOf(work.conversion) || retiredMethod(work.conversion)))
        setConversion(
          styleConversion(work.raster, kindOf(work), style, {
            square: work.conversion.square,
            invert: work.conversion.invert,
            ...(work.conversion.pixel ? { pixel: work.conversion.pixel } : {}),
          }),
        );
    }
    goTo("adjust");
  };

  // ---- keys --------------------------------------------------------------------------------------

  const printable = (data: string): string | undefined => {
    // biome-ignore lint/suspicious/noControlCharactersInRegex: the paste markers are escape sequences.
    const text = data.replace(/\x1b\[20[01]~/g, "");
    // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are not text.
    return text.length > 0 && !/[\x00-\x1f\x7f]/.test(text) ? text : undefined;
  };

  /** Letter shortcuts: each does what the setting it is listed beside in the help does. */
  const shortcut = (data: string): boolean => {
    if (data === "w") {
      saveDrawing("sheet");
      return true;
    }
    if (data === "x" && applied) {
      openRemoval();
      return true;
    }
    if (!work) return false;
    const c = work.conversion;
    const m = model() as ArtModel;
    const conv = step === "style" || step === "adjust";
    switch (data) {
      case "t":
        if (!conv || c.pixel) return false;
        if (step !== "style") goTo("style");
        styleSel = (styleSel + 1) % STYLES.length;
        return true;
      case "d": {
        if (!conv || c.pixel) return false;
        const target: ArtStyle = styleOf(c) === "shaded" ? "brightness" : "shaded";
        const p = previews?.find((x) => x.style === target);
        setConversion(
          p && previewsFor === previewsKeyOf()
            ? p.conversion
            : styleConversion(work.raster, kindOf(work), target, {
                square: c.square,
                invert: c.invert,
              }),
        );
        return true;
      }
      case "k":
        if (!conv || c.pixel) return false;
        setConversion({ ...c, keepLines: !c.keepLines });
        return true;
      case "(":
      case ")":
        if (!conv || c.pixel) return false;
        setConversion({
          ...c,
          keepLines: true,
          weight: Math.max(
            LINE_WEIGHT_MIN,
            Math.min(LINE_WEIGHT_MAX, (c.weight ?? 0) + (data === ")" ? 1 : -1)),
          ),
        });
        return true;
      case "n":
        if (step === "apply") {
          work.keepCopy = false;
          planCache = undefined;
          return true;
        }
        if (!conv) return false;
        setConversion({ ...c, invert: !c.invert });
        return true;
      case "y":
        if (step !== "apply") return false;
        work.keepCopy = true;
        planCache = undefined;
        saveDraftSoon();
        return true;
      case "P":
        if (!conv) return false;
        setPixel(!c.pixel);
        return true;
      case "z":
        if (!conv && step !== "place") return false;
        switchSquare();
        return true;
      case "r":
        if (!conv && step !== "place") return false;
        resetSuggested();
        return true;
      case "[":
      case "]":
        if (conv) setSquare(c.square + ((data === "]" ? 1 : -1) * Math.max(s.gridNm, 10)) / 1000);
        else if (step === "place") setPlacement(resized(m, data === "]" ? 1 : -1));
        else return false;
        return true;
      case "{":
      case "}":
        if (step !== "place") return false;
        setPlacement(resized(m, data === "}" ? 10 : -10));
        return true;
      case ",":
      case ".":
      case "<":
      case ">": {
        if (step !== "place") return false;
        const deg = data === "." ? 1 : data === "," ? -1 : data === ">" ? 15 : -15;
        setPlacement(turned(m, c.pixel ? Math.sign(deg) * 90 : deg));
        return true;
      }
      case "m":
        if (step !== "place") return false;
        setPlacement(mirrored(m), fitChoice);
        return true;
      case "p":
        if (step !== "place") return false;
        applyFit(fitChoice === "gap" ? "whole" : "gap");
        return true;
      case "g":
        if (step !== "place") return false;
        applyFit("least");
        return true;
      case "e":
        if (step !== "place") return false;
        focus.place = "column";
        cursorId.place = "x";
        editing = { id: "x", text: "" };
        return true;
      case "v":
        if (step !== "place") return false;
        placeView = (
          PLACE_VIEWS[
            (PLACE_VIEWS.findIndex((v) => v.id === placeView) + 1) % PLACE_VIEWS.length
          ] as (typeof PLACE_VIEWS)[number]
        ).id;
        refresh();
        settleLayer();
        return true;
      case "+":
      case "=":
      case "-":
      case "_":
      case "f": {
        if (step !== "place" && step !== "apply") return false;
        const px = areaPx();
        const base = placeZoom ?? fitView(die, px);
        if (data === "f") placeZoom = undefined;
        else {
          // Zoom on the art's centre: its pixel in the current view.
          const b = placedBox(m, work.placement);
          const at = {
            x: ((b.x0 + b.x1) / 2000 - die.left) / base.scale - base.cx + px.width / 2,
            y: ((b.y0 + b.y1) / 2000 - die.bottom) / base.scale - base.cy + px.height / 2,
          };
          placeZoom = zoom(die, px, base, data === "+" || data === "=" ? 1 : -1, at);
        }
        store.hideLayer();
        refresh();
        settleLayer();
        return true;
      }
      case "l":
        if (step !== "place" && step !== "apply") return false;
        mode = "layers";
        store.hideLayer();
        return true;
      case "s":
        saveShown();
        return true;
      case "W":
        saveDrawing("art");
        return true;
      case "R":
        if (checkReady()) {
          if (checkTimer) clearTimeout(checkTimer);
          void runCheck();
        } else if (!offerCheck())
          say(
            [
              `The real check cannot be set up here: ${s.check.why ?? "its tools are missing"}.`,
              "The real check cannot be set up here.",
            ],
            "error",
          );
        return true;
      default:
        return false;
    }
  };

  const openHelp = (atInfo: boolean) => {
    mode = "help";
    helpScroll = 0;
    store.hideLayer();
    if (atInfo) {
      const g = geometry;
      const lines = g ? helpText(g.areaColumns - 2, ink()) : [];
      helpScroll = Math.max(
        0,
        lines.findIndex((l) => l.includes("INFORMATION")),
      );
    }
  };
  const closeHelp = () => {
    mode = "main";
    refresh();
    settleLayer();
  };

  const onKey = (data: string): boolean | "close" => {
    const shift = (k: string) => matchesKey(data, `shift+${k}` as never);
    const arrow = (k: "left" | "right" | "up" | "down") => matchesKey(data, k) || shift(k);
    const esc = matchesKey(data, "escape");
    const enter = matchesKey(data, "enter");
    const tab = matchesKey(data, "tab");
    notice = undefined;

    if (mode === "help") {
      if (esc || data === "?" || data === "q" || data === "i" || matchesKey(data, "f1"))
        closeHelp();
      else if (matchesKey(data, "up")) helpScroll = Math.max(0, helpScroll - 1);
      else if (matchesKey(data, "down")) helpScroll++;
      else if (matchesKey(data, "pageUp")) helpScroll = Math.max(0, helpScroll - 10);
      else if (matchesKey(data, "pageDown")) helpScroll += 10;
      return true;
    }
    if (mode === "layers") {
      const ls = listedLayers(s.opened);
      if (esc || data === "l") closeHelp();
      else if (matchesKey(data, "up")) layerCursor = Math.max(0, layerCursor - 1);
      else if (matchesKey(data, "down")) layerCursor = Math.min(ls.length - 1, layerCursor + 1);
      else if (data === " " || enter) {
        const l = ls[layerCursor];
        if (l) {
          if (hidden.has(l.key)) hidden.delete(l.key);
          else hidden.add(l.key);
        }
      } else if (data === "a") hidden.clear();
      else if (data === "h") for (const l of ls) hidden.add(l.key);
      else if (data === "o") {
        const l = ls[layerCursor];
        hidden.clear();
        for (const x of ls) if (x.key !== l?.key) hidden.add(x.key);
      }
      return true;
    }
    // A number being typed.
    if (editing) {
      const e = editing;
      if (esc) editing = undefined;
      else if (matchesKey(data, "backspace")) {
        e.text = e.text.slice(0, -1);
        e.error = undefined;
      } else if (enter) {
        const row = rowsNow().find((r) => r.id === e.id);
        const err = row?.set?.(e.text);
        if (err) e.error = err;
        else editing = undefined;
      } else if (/^[-0-9.]$/.test(data)) {
        e.text += data;
        e.error = undefined;
      }
      return true;
    }
    // The path field (Picture).
    if (pathField) {
      const f = pathField;
      if (esc) {
        pathField = undefined;
        inputError = "";
      } else if (matchesKey(data, "backspace")) f.text = f.text.slice(0, -1);
      else if (matchesKey(data, "up") || matchesKey(data, "down")) {
        if (found.length > 0) {
          const d = matchesKey(data, "down") ? 1 : -1;
          f.found =
            f.found < 0
              ? d > 0
                ? 0
                : found.length - 1
              : (f.found + d + found.length) % found.length;
          f.text = relative(root, found[f.found] as string);
          inputError = "";
        }
      } else if (enter) {
        const r = resolveDroppedFile(f.text, { cwd: root });
        if (!r.ok) inputError = r.problem;
        else void loadPicture(r.path);
      } else {
        const t = printable(data);
        if (t !== undefined) {
          f.text += t;
          inputError = "";
        }
      }
      return true;
    }
    // Overlays: the offer, the changes, removal, export, messages.
    if (overlay) {
      const o = overlay;
      const scrolls = o.kind === "diff" || o.kind === "removal";
      if (scrolls && (matchesKey(data, "pageUp") || matchesKey(data, "pageDown"))) {
        o.scroll = Math.max(0, o.scroll + (matchesKey(data, "pageDown") ? 10 : -10));
        return true;
      }
      if (o.kind === "diff" && (matchesKey(data, "up") || matchesKey(data, "down"))) {
        o.scroll = Math.max(0, o.scroll + (matchesKey(data, "down") ? 1 : -1));
        return true;
      }
      if (matchesKey(data, "up")) moveCursor(-1);
      else if (matchesKey(data, "down")) moveCursor(1);
      else if (enter) o.rows[cursorOf(o.rows)]?.act?.();
      else if (esc) {
        if (o.kind === "offer") declineOffer();
        else if (o.kind === "message") (o.rows.at(-1)?.act ?? closeOverlay)();
        else closeOverlay();
      } else if (o.kind === "offer" && data === "y") void acceptOffer();
      else if (o.kind === "offer" && data === "n") declineOffer();
      return true;
    }
    if (data === "?") {
      openHelp(false);
      return true;
    }
    if (data === "i" || matchesKey(data, "f1")) {
      openHelp(true);
      return true;
    }
    if (data === "q") return "close";
    // A dropped file (bracketed paste, or a path typed from / or ~) on Picture: the path field.
    if (
      step === "picture" &&
      (data.startsWith("\x1b[200~") || data.startsWith("/") || data.startsWith("~"))
    ) {
      const t = printable(data);
      if (t !== undefined) {
        pathField = { text: t.trim(), found: -1 };
        cursorId.picture = "choose";
        inputError = "";
        return true;
      }
    }
    if (esc) {
      if (step === "picture") return "close";
      goTo(
        step === "style"
          ? "picture"
          : step === "adjust"
            ? "style"
            : step === "place"
              ? "adjust"
              : "place",
      );
      return true;
    }
    if (tab && (step === "style" || step === "place")) {
      focus[step] = focus[step] === "picture" ? "column" : "picture";
      return true;
    }
    if (!work && step !== "picture") return false;

    // The picture takes the keys.
    if ((step === "style" || step === "place") && focus[step] === "picture") {
      if (step === "style") {
        if (arrow("left") || arrow("right")) {
          if (styleMode === "one") {
            styleSel = (styleSel + (arrow("right") ? 1 : 3)) % 4;
          } else {
            styleSel = styleSel % 2 === 0 ? styleSel + 1 : styleSel - 1;
          }
          return true;
        }
        if (arrow("up") || arrow("down")) {
          styleSel = (styleSel + 2) % 4;
          return true;
        }
        if (enter) {
          confirmStyle();
          return true;
        }
        return shortcut(data);
      }
      const m = model() as ArtModel;
      const dirs: ["left" | "right" | "up" | "down", number, number][] = [
        ["left", -1, 0],
        ["right", 1, 0],
        ["up", 0, 1],
        ["down", 0, -1],
      ];
      for (const [k, dx, dy] of dirs)
        if (arrow(k)) {
          const n = shift(k) ? 10 : 1;
          setPlacement(movedBy(m, dx * n, dy * n));
          return true;
        }
      if (enter) {
        goTo("apply");
        return true;
      }
      return shortcut(data);
    }

    // The column takes the keys.
    const rows = rowsFor(step);
    const row = rows[cursorOf(rows)];
    if (matchesKey(data, "up")) {
      moveCursor(-1);
      return true;
    }
    if (matchesKey(data, "down")) {
      moveCursor(1);
      return true;
    }
    if (arrow("left") || arrow("right")) {
      if (row?.change && !row.disabled)
        row.change(arrow("left") ? -1 : 1, shift(arrow("left") ? "left" : "right"));
      return true;
    }
    if (enter) {
      if (row?.kind === "action") {
        if (row.disabled) say([row.disabled]);
        else row.act?.();
        return true;
      }
      if (step === "style") confirmStyle();
      else if (step === "adjust") goTo("place");
      else if (step === "place") goTo("apply");
      return true;
    }
    if (
      row?.kind === "setting" &&
      row.set &&
      !row.disabled &&
      (/^[0-9]$/.test(data) || (row.signed && data === "-"))
    ) {
      editing = { id: row.id, text: data };
      return true;
    }
    if (shortcut(data)) return true;
    if (step === "picture") {
      // Typing on Picture starts a path.
      const t = printable(data);
      if (t !== undefined) {
        pathField = { text: t, found: -1 };
        cursorId.picture = "choose";
      }
      return true;
    }
    return false;
  };

  // ---- the text ----------------------------------------------------------------------------------

  const helpText = (width: number, k: Ink): string[] => {
    const info = artInfo({
      pdk: s.pdk,
      pdkName: s.target.pdkName,
      kind: s.target.kind,
      checkImage: Boolean(s.check.image),
      ...(work ? { square: work.conversion.square } : {}),
      ...(work?.kind ? { picture: work.kind } : {}),
      ...(shapes && survived && work
        ? {
            details: [
              `Style: ${work.conversion.pixel ? "Pixel art" : styleLabel(work.conversion)}${applied && olderFile ? "; the applied file was made by an older TapeLoop and stays as it is until you apply again" : ""}.`,
              ...detailsText({
                shapes,
                survival: survived,
                ...(s.space?.keepoutKind ? { kind: s.space.keepoutKind } : {}),
                ...(check.result
                  ? {
                      check: {
                        line: `${check.result.line}${check.ms !== undefined ? ` (${(check.ms / 1000).toFixed(1)} s)` : ""}`,
                      },
                    }
                  : {}),
                pixel: Boolean(work.conversion.pixel),
              }),
              `Pictures are made in ${artWorker.where === "worker" ? "a worker thread" : "the panel's own thread"}; ${layers ? "the art is its own picture placed over the layout, so moving it sends only its placement" : "the art and the layout are sent as one picture, as this terminal did not say it can place one picture over another"}.`,
            ],
          }
        : {}),
    });
    const lines: string[] = [k.fg("accent", "KEYS")];
    for (const l of helpLines(
      (["picture", "style", "adjust", "place", "apply"] as ArtStep[]).map((st) => ({
        step: st,
        rows: rowsFor(st, true),
      })),
      [
        "Anywhere: w saves a blank sheet, W the art as a drawing, s the picture on screen, i opens the information below, q closes.",
      ],
    ))
      lines.push(...paragraphs([l], k, width));
    lines.push("", k.fg("accent", "INFORMATION"));
    for (const b of info) {
      lines.push("", k.fg("accent", b.heading));
      for (const p of b.text) lines.push(...paragraphs([p], k, width));
    }
    return lines;
  };

  const helpArea = (A: number, R: number, k: Ink): string[] => {
    const lines = helpText(A - 2, k).map((l) => ` ${l}`);
    helpScroll = Math.min(helpScroll, Math.max(0, lines.length - (R - 2)));
    return scrolled(lines, helpScroll, R, A, k);
  };

  const layerArea = (A: number, R: number, k: Ink): string[] => {
    const ls = listedLayers(s.opened);
    const ascii = k.caps.glyphs === "ascii";
    const lines = [
      ` ${k.fg("accent", `Layers with shapes: ${ls.length}${hidden.size ? `, ${hidden.size} hidden` : ""}`)}`,
      "",
      ...ls.map((l, i) => {
        const on = !hidden.has(l.key);
        const here = i === layerCursor;
        const box = ascii ? (on ? "[x]" : "[ ]") : on ? "☑" : "☐";
        return ` ${here ? k.fg("accent", ascii ? ">" : "›") : " "} ${box} ${k.fg(here ? "accent" : on ? "text" : "dim", l.name || l.source)}`;
      }),
      "",
      ` ${k.fg("dim", "a shows all · h hides all · o shows only this one")}`,
    ];
    return scrolled(lines, Math.max(0, layerCursor - Math.floor(R / 2)), R, A, k);
  };

  const columnFor = (g: ArtGeometry, k: Ink): string[] => {
    const rows = rowsNow();
    const cursor = cursorOf(rows);
    const pictureActive =
      !overlay && (step === "style" || step === "place") && focus[step] === "picture";
    const heading = overlay
      ? overlay.heading
      : step === "adjust" && work
        ? `ADJUST · ${work.conversion.pixel ? "Pixel art" : styleLabel(work.conversion)}`
        : (ART_STEPS.find((x) => x.id === step)?.name ?? "").toUpperCase();
    const cr: ColumnRow[] = rows.map((r) => {
      const field = pathField && r.id === "choose";
      const typing = editing && editing.id === r.id;
      return {
        id: r.id,
        kind: r.kind,
        label: field ? "Path" : r.label,
        ...(r.value ? { value: r.value.filter((v) => v !== "") } : {}),
        ...(r.second ? { second: r.second } : {}),
        changeable: Boolean(r.change),
        dimmed: Boolean(r.disabled),
        passive: Boolean(r.passive),
        ...(typing
          ? {
              editing: {
                text: editing?.text ?? "",
                ...(editing?.error ? { error: editing.error } : {}),
              },
            }
          : field
            ? { editing: { text: pathField?.text ?? "" } }
            : {}),
      };
    });
    let help: string[];
    let helpColour: "text" | "warning" | "error" = "text";
    if (pictureActive && step === "style") help = [STYLES[styleSel]?.what ?? ""];
    else if (pictureActive)
      help =
        survived && survived.power === 0
          ? ["The power lines clear none of the picture here."]
          : survived && best
            ? [
                `Power lines clear ${pct(survived.power)} of the picture.${best.best < best.now - 0.005 ? ` The best spot clears ${pct(best.best)}.` : " No spot nearby clears less."}`,
              ]
            : survived
              ? [`Power lines clear ${pct(survived.power)} of the picture.`]
              : ["The arrows move the art one square; with shift, ten."];
    else {
      const r = rows[cursor];
      help = r?.help ?? [];
      if (r?.disabled) helpColour = "warning";
      if (pathField && r?.id === "choose" && inputError) {
        help = [inputError];
        helpColour = "error";
      }
    }
    return columnLines({
      heading,
      rows: cr,
      cursor,
      active: !pictureActive,
      help,
      helpColour,
      height: g.columnRows,
      ink: k,
    });
  };

  /** The caption under the picture, with the "updating" mark while a picture is late. */
  const captionFor = (g: ArtGeometry, k: Ink): string => {
    const A = g.areaColumns;
    const late = waitingSince !== undefined && Date.now() - waitingSince > UPDATING_MS;
    const muted = (forms: string[], width = A) => {
      const markForms = late ? [" · updating", ""] : [""];
      for (const f of forms)
        for (const m of markForms)
          if (visibleWidth(f + m) <= width) return k.fg("muted", f) + (m ? k.fg("warning", m) : "");
      return k.fg("muted", fitForms(forms, width));
    };
    if (mode === "help") return muted(["Help and information.", "Help."]);
    if (mode === "layers") return muted(["The layers drawn behind the art.", "The layers."]);
    if (overlay) return "";
    if (!work) return muted([reading ? "Reading the picture." : "No picture yet.", ""]);
    const [cols, rws] = gridOf(work);
    if (step === "picture")
      return muted([
        `${work.imageName} · ${work.raster.width} × ${work.raster.height} px`,
        work.imageName,
        "",
      ]);
    if (step === "style")
      return muted([
        `At ${cols} × ${rws} squares of ${work.conversion.square.toFixed(2)} µm.`,
        `${cols} × ${rws} squares.`,
        "",
      ]);
    if (step === "adjust") {
      const L = Math.floor(A / 2);
      const left = fitForms(["Your picture", "Picture", ""], L - 1);
      const right = fitForms([`On the chip · ${cols} × ${rws} squares`, "On the chip", ""], A - L);
      return (
        k.fg("muted", left + " ".repeat(Math.max(1, L - visibleWidth(left))) + right) +
        (late && visibleWidth(right) + 11 <= A - L ? k.fg("warning", " · updating") : "")
      );
    }
    const v = PLACE_VIEWS.find((x) => x.id === placeView)?.words ?? "";
    if (step === "place")
      return muted([`On the chip: ${v}${placeZoom ? ", zoomed in" : ""}.`, "On the chip.", ""]);
    return muted([`As it will sit on the chip: ${v}.`, "As it will sit on the chip.", ""]);
  };

  /** The two status lines: only what matters on this step. */
  const statusFor = (width: number, k: Ink): [string, string] => {
    const line = (c: Parameters<Ink["fg"]>[0], forms: string[]) => k.fg(c, fitForms(forms, width));
    const quiet = (q: ArtQuality | undefined): [string, string] => {
      if (!q) return [line("dim", ["Working out the quality."]), ""];
      const c = q.level === "good" ? "success" : q.level === "fair" ? "warning" : "error";
      const f = qualityForms(q);
      return [line(c, [f[1] ?? f[0] ?? ""]), q.suggestion ? line("muted", [q.suggestion]) : ""];
    };
    let out: [string, string];
    if (step === "picture") {
      if (inputError && !pathField)
        out = [line("error", [inputError, "The picture could not be opened."]), ""];
      else if (reading) out = [line("muted", ["Reading the picture."]), ""];
      else
        out = [
          line("muted", [
            work
              ? `Taken for ${work.kind?.why ?? "a picture"}.`
              : "Choose a picture to put on your chip.",
            work ? "Taken for a picture." : "Choose a picture.",
          ]),
          line("muted", [
            "Black-and-white drawings work best, with strokes two squares thick.",
            "Black-and-white drawings work best.",
          ]),
        ];
    } else if (!work) out = ["", ""];
    else {
      const ps = placeStatus();
      if (step === "style") {
        const p = previews?.[styleSel];
        out = p ? quiet(p.quality) : [line("dim", ["Working out the four styles."]), ""];
      } else if (ps && !ps.okay)
        out = [
          line(ps.level === "warning" ? "warning" : "error", [ps.status]),
          line("muted", [ps.advice]),
        ];
      else if (
        check.state === "done" &&
        check.forKey === artKey(work) &&
        check.result?.ran &&
        !check.result.clean
      )
        out = [
          line("error", [
            `The real check failed: ${check.result.line.replace(/\.$/, "")}.`,
            "The real check failed.",
          ]),
          line("muted", ["Change the art and it runs again."]),
        ];
      else if (step === "adjust") out = quiet(quality);
      else if (!ps) out = [line("dim", ["Working out the squares."]), ""];
      else if (step === "place")
        out = [
          line("success", [ps.status]),
          quality && quality.level !== "good" ? quiet(quality)[0] : "",
        ];
      else
        out = [
          line("success", [ps.status]),
          checkReady()
            ? ""
            : line("muted", [
                "The real check is not set up: the harden and CI will judge the art.",
                "The real check is not set up.",
              ]),
        ];
    }
    // A notice from the last action takes the second line.
    if (notice) out[1] = line(notice.level === "error" ? "error" : "success", notice.forms);
    return out;
  };

  const keysFor = (width: number, k: Ink): string => {
    const rows = rowsNow();
    const row = rows[cursorOf(rows)];
    const forms = hintForms({
      step,
      focus: (step === "style" || step === "place") && !overlay ? focus[step] : "column",
      ...(row ? { row } : {}),
      ...(editing ? { editing: "number" as const } : pathField ? { editing: "path" as const } : {}),
      ...(overlay ? { overlay: overlay.kind === "removal" ? "message" : overlay.kind } : {}),
      ...(mode !== "main" ? { view: mode } : {}),
    });
    return k.fg("dim", fitForms(forms, width));
  };

  const render = (box: Size): string[] => {
    const k = ink();
    if (box.width !== lastBox.width || box.height !== lastBox.height) {
      lastBox = box;
      geometry = artGeometry(box);
      settleSoon();
      currentNeeds = needsFor(step);
      // The pictures on screen stay, cut to the new area, until the new size's arrive: the art over
      // its old background is still where it was on it.
      settleLayer();
    }
    const g = geometry;
    if (!g) return needsRoomPanel(box, CHIP_ART_SIZING.min, k);
    const draw = () => {
      const [st1, st2] = statusFor(g.content - 1, k);
      return frameRows(
        g,
        {
          title: `Chip art · ${s.target.top}`,
          hint: `${s.target.pdkName} · ${s.pdk.layer.name}`,
          step: ART_STEPS.findIndex((x) => x.id === step),
          area: areaRows(g, k),
          areaActive:
            !overlay &&
            mode === "main" &&
            (step === "style" || step === "place") &&
            focus[step] === "picture",
          column: columnFor(g, k),
          caption: captionFor(g, k),
          status: st1,
          advice: st2,
          keys: keysFor(g.content - 1, k),
        },
        k,
      );
    };
    return tm ? tm.block("drawing the frame", draw) : draw();
  };

  // ---- life --------------------------------------------------------------------------------------

  const closeArt = () => {
    if (closed) return;
    closed = true;
    if (checkTimer) clearTimeout(checkTimer);
    checkAbort?.abort();
    if (settleTimer) clearTimeout(settleTimer);
    if (aheadTimer) clearTimeout(aheadTimer);
    if (draftTimer) {
      clearTimeout(draftTimer);
      saveDraft();
    }
    void artWorker.close();
    void previewWorker.close();
    offInput();
    store.clear();
    writeOut(IN_BAND_RESIZE_OFF);
  };

  /** What a key does now, in words, for the timing switch. */
  const describeKey = (data: string): string => {
    const k = (n: string) =>
      matchesKey(data, n as never) || matchesKey(data, `shift+${n}` as never);
    if (mode !== "main") return `${mode} view`;
    if (overlay) return `${overlay.kind}: a key`;
    if (matchesKey(data, "enter")) return `${step}: enter`;
    if (matchesKey(data, "escape")) return `${step}: esc`;
    if (matchesKey(data, "tab")) return `${step}: tab`;
    if (pathField) return "picture: typing a path";
    const pic = (step === "style" || step === "place") && focus[step] === "picture";
    const arrows = ["left", "right", "up", "down"].some(k);
    if (pic && step === "place" && arrows) return "place: move the art";
    if (pic && step === "style" && arrows) return "style: choose a preview";
    const rows = rowsFor(step);
    const row = rows[cursorOf(rows)];
    if (k("up") || k("down")) return `${step}: move through the list`;
    if (k("left") || k("right")) return `${step}: change ${row?.label ?? "a row"}`;
    return `${step}: key ${JSON.stringify(data)}`;
  };

  reopen();
  if (!s.initial) goTo("picture");

  return {
    get step() {
      return step;
    },
    get work() {
      return work;
    },
    get shapes() {
      return shapesNow();
    },
    get status() {
      shapesNow();
      return status;
    },
    get placement() {
      shapesNow();
      return placeStatus();
    },
    get survival() {
      return survived;
    },
    get quality() {
      return quality;
    },
    get check() {
      return check;
    },
    get placeView() {
      return placeView;
    },
    get focus() {
      return step === "style" || step === "place" ? focus[step] : "column";
    },
    get shade() {
      return shade;
    },
    get overlay() {
      return overlay?.kind;
    },
    get mode() {
      return mode;
    },
    get previews() {
      return previews;
    },
    get styleSel() {
      return styleSel;
    },
    get editing() {
      return editing;
    },
    get pathField() {
      return pathField;
    },
    get cursorRow() {
      const rows = rowsNow();
      return rows[cursorOf(rows)]?.id;
    },
    get notice() {
      return notice;
    },
    get geometry() {
      return geometry;
    },
    get store() {
      return store;
    },
    /** True when the art is its own picture over the layout. */
    get layered() {
      return layers;
    },
    /** The pictures the step shows now, and whether each is in the terminal. */
    get needs() {
      return currentNeeds.map((n) => ({
        key: n.key,
        slot: n.slot,
        ready: store.has(n.key),
        block: n.block,
      }));
    },
    /** True while a picture is being made. */
    get busy() {
      return artWorker.pending || previewWorker.pending;
    },
    rows(st: ArtStep = step) {
      return rowsFor(st);
    },
    hints(box: Size = lastBox): string[] {
      const g = artGeometry(box);
      return [keysFor(g ? g.content - 1 : 200, ink())];
    },
    render,
    handleInput(data: string) {
      lastKeyAt = Date.now();
      tm?.key(step);
      if (tm?.on) tm.label(describeKey(data));
      const r = tm ? tm.block("handling the key", () => onKey(data)) : onKey(data);
      if (r === "close") {
        closeArt();
        done();
        return;
      }
      tui.requestRender();
    },
    handleMouse() {
      return undefined;
    },
    invalidate() {},
    dispose() {
      closeArt();
    },
    /** For tests: what waits for the art to be still happens now (the real check, or its offer). */
    async settleNow() {
      if (checkTimer) {
        clearTimeout(checkTimer);
        checkTimer = undefined;
        if (checkReady()) await runCheck();
        else if (
          s.check.offer &&
          !s.check.offer.declined &&
          !offeredThisSession &&
          step !== "picture"
        )
          offerCheck();
      }
    },
    /** For tests: waits until no picture is being made and the size has settled. */
    async idle(ms = 30_000) {
      const end = Date.now() + ms;
      for (;;) {
        await new Promise((r) => setTimeout(r, 2));
        if (!artWorker.pending && !previewWorker.pending && !settling) {
          await new Promise((r) => setTimeout(r, 5));
          if (!artWorker.pending && !previewWorker.pending && !settling) return;
        }
        if (Date.now() > end) throw new Error("the pictures were not made in time");
      }
    },
  };
}
