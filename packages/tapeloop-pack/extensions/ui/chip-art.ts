// /chip-art's panel (ADR 0013; ADR 0006 and ADR 0013, Amendments, 2026-12-01): /view-chip's
// picture (chip-view.ts) with the art's five steps, Picture, Style, Adjust, Place and Apply, each
// with the picture and a list of that step's settings (a plain label and its value). ↑↓ choose a
// row, ←→ change it, a number can be typed, Enter goes on, Esc goes back; going back never loses a
// setting. Letter shortcuts stay for people who want them and are listed in the key list (?).
//
// The Style step shows the picture in all four styles at the current size; choosing one takes its
// preview's conversion, so the art is the preview's squares exactly (and the comparison sheet's:
// both come from `stylePreviews`). Style, Adjust and Apply draw metal dark on light by default;
// Place draws the art as TapeLoop's bright overlay over KLayout's layout. A change of the art is one
// new frame; the real check runs when the art stops changing.
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, extname, join, relative } from "node:path";
import { matchesKey } from "@earendil-works/pi-tui";
import {
  type AppliedArt,
  type ArtCheckResult,
  type ArtDraft,
  type ArtModel,
  type ArtPdk,
  type ArtPlan,
  type ArtShapes,
  type ArtStatus,
  type ArtStyle,
  type ArtTarget,
  type ArtView,
  analysePicture,
  applyPlan,
  artDir,
  artGds,
  artPalette,
  artQuality,
  blankSheet,
  type Conversion,
  checkArt,
  clearDraft,
  composeArt,
  type Decoded,
  DRAWING_KEY,
  decodePng,
  defaultConversion,
  describePlan,
  drawingPath,
  drawPicture,
  drawStyleTiles,
  encodePng,
  exact,
  exportedArt,
  type FitMode,
  fileSha256,
  fitRect,
  fitted,
  keptImagePath,
  LINE_WEIGHT_MAX,
  LINE_WEIGHT_MIN,
  leastCleared,
  lineWeight,
  type MetalShade,
  maxSquare,
  metalLabel,
  minSquare,
  mirrored,
  moved as movedBy,
  type NmBox,
  nativeSize,
  type Overlay,
  type PictureKind,
  type Placement,
  type PlacementStatus,
  parseDrawingMeta,
  pictureView,
  pixelMultiple,
  pixelStart,
  placementStatus,
  plainImage,
  planApply,
  planRemove,
  type Raster,
  type RealCheckState,
  type Rgba,
  type Runner,
  repairedBoxes,
  resized,
  resolveDroppedFile,
  retiredMethod,
  runRealCheck,
  STYLES,
  type StylePreview,
  type Survival,
  sha256 as sha,
  shadeWords,
  shapesOf,
  squarePalette,
  styleConversion,
  styleLabel,
  styleOf,
  stylePreviews,
  suggestedConversion,
  survival,
  turned,
  wholeSquare,
  withSquare,
  writeAppliedArt,
  writeComparisonSheet,
  writeDraft,
  writtenFiles,
} from "@tapeloop/shared";
import {
  ART_STEPS,
  type ArtRow,
  type ArtStep,
  angleWords,
  artInfo,
  detailsText,
  diffLines,
  fitForms,
  headlineForms,
  hintForms,
  keyList,
  LIST_BELOW,
  listLines,
  listWindow,
  numbersArea,
  paragraphs,
  pictureAdvice,
  qualityLine,
  SIDE_FROM,
  SIDE_MAX,
  SIDE_MIN,
  STATUS_ROWS,
  scrolled,
  stepBar,
} from "./chip-art-panel.ts";
import { type ChipExtra, chipGeometry, FRAME_COLS, SIDE_GAP } from "./chip-panel.ts";
import {
  type ChipViewSession,
  type ComposeSpec,
  chipViewComponent,
  type TuiLike,
  trace,
} from "./chip-view.ts";
import type { Ink } from "./ink.ts";
import type { Size } from "./panel-host.ts";

/** How long the art must be still before the real check runs. */
export const CHECK_SETTLE_MS = 1200;
/** Where the picture of the art on the layout goes, when the person asks for it after applying. */
export const DOCS_PICTURE = (cell: string) => `docs/${cell}.png`;
/** The long side of that picture, in pixels. */
export const DOCS_PICTURE_SIDE = 2048;
/** Pictures the Picture step lists from the project, at most. */
export const FOUND_MAX = 8;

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
  /** The timing switch (TAPELOOP_ART_TIMING). */
  timing?: import("./art-timing.ts").ArtTiming;
  /** The steps this person has reached before (the purpose line shows only the first time). */
  seen?: { has(step: ArtStep): boolean; mark(step: ArtStep): void };
  now?: () => Date;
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

/** The Place step's View setting: the three layout views and the picture beside its squares. */
export type PlaceView = ArtView | "picture";
export const PLACE_VIEWS: readonly { id: PlaceView; words: string }[] = [
  { id: "dimmed", words: "Art over the dimmed layout" },
  { id: "full", words: "Art over the layout as drawn" },
  { id: "alone", words: "Art only" },
  { id: "picture", words: "Picture beside its squares" },
];

/** The Place step's Fit setting. */
export type FitChoice = "whole" | "gap" | "least";
export const FIT_CHOICES: readonly { id: FitChoice; words: string }[] = [
  { id: "whole", words: "Whole free space" },
  { id: "gap", words: "Largest gap" },
  { id: "least", words: "Best spot clear of the power lines" },
];

type OverlayKind = "offer" | "diff" | "removal" | "export" | "message";
interface PanelOverlay {
  kind: OverlayKind;
  title: string;
  /** The text in the drawing area's place (inked lines). */
  text: (width: number, ink: Ink) => string[];
  rows: ArtRow[];
  cursor: number;
  scroll: number;
  level?: "info" | "warning" | "error";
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

/** How the Style step lays out its four previews in the drawing area's cells. */
export interface TileLayout {
  mode: "row" | "grid" | "one";
  /** Each tile's cells: [column, row, columns, rows] within the drawing area. */
  tiles: [number, number, number, number][];
}

/** Label rows each layout needs: under the row and the single tile; above and under the grid. */
export const LABEL_ROWS = {
  row: { top: 0, below: 1 },
  grid: { top: 1, below: 1 },
  one: { top: 0, below: 1 },
};

/** The tiles for a drawing area: four in a row, two by two, or one at a time, whichever is largest. */
export function tileLayout(
  columns: number,
  rows: number,
  cell: { widthPx: number; heightPx: number },
  aspect: number,
  n = 4,
): TileLayout {
  const size = (cw: number, ch: number) => {
    const w = cw * cell.widthPx;
    const h = ch * cell.heightPx;
    return Math.min(w, h * aspect) * Math.min(h, w / aspect);
  };
  const minLabel = 24;
  const cands: TileLayout[] = [];
  const rowW = Math.floor(columns / n);
  if (rowW >= minLabel)
    cands.push({
      mode: "row",
      tiles: Array.from(
        { length: n },
        (_, i) => [i * rowW, 0, rowW, rows] as [number, number, number, number],
      ),
    });
  const gw = Math.floor(columns / 2);
  const gh = Math.floor(rows / 2);
  if (gw >= minLabel && gh >= 3)
    cands.push({
      mode: "grid",
      tiles: Array.from(
        { length: n },
        (_, i) =>
          [(i % 2) * gw, Math.floor(i / 2) * gh, gw, gh] as [number, number, number, number],
      ),
    });
  const best = cands.reduce<TileLayout | undefined>((a, b) => {
    if (!a) return b;
    const sa = size(a.tiles[0]?.[2] ?? 0, a.tiles[0]?.[3] ?? 0);
    const sb = size(b.tiles[0]?.[2] ?? 0, b.tiles[0]?.[3] ?? 0);
    return sb > sa ? b : a;
  }, undefined);
  return best ?? { mode: "one", tiles: [[0, 0, columns, rows]] };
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
  let step: ArtStep = "picture";
  let work: ArtWork | undefined;
  let shapes: ArtShapes | undefined;
  let status: ArtStatus | undefined;
  let placeStatus: PlacementStatus | undefined;
  let survived: Survival | undefined;
  let applied = s.applied;
  let input = "";
  let inputError = "";
  let reading = false;
  let panning = false;
  /** The settings that are about the panel, not the art. */
  let placeView: PlaceView = "dimmed";
  let shade: MetalShade = "dark";
  let placeFocus: "art" | "list" = "art";
  let fitChoice: FitChoice | "custom" = "whole";
  let editing: { id: string; text: string; error?: string | undefined } | undefined;
  let overlay: PanelOverlay | undefined;
  let notice: { forms: string[]; level: "info" | "error" } | undefined;
  /** Each step's chosen row, by id, so going back finds it where it was. */
  const cursorId: Partial<Record<ArtStep, string | undefined>> = {};
  /** The Style step's chosen preview. */
  let styleSel = 0;
  let previews: StylePreview[] | undefined;
  let previewsKey = "";
  /** The step whose purpose line is shown: the first time each is reached. */
  let purposeFor: ArtStep | undefined;
  const seenHere = new Set<ArtStep>();
  let offeredThisSession = false;
  let check: {
    state: "absent" | "pdk" | "setup" | "idle" | "running" | "done" | "stale";
    result?: ArtCheckResult;
    forKey?: string;
    why?: string;
    ms?: number;
  } = !s.check.image
    ? { state: "absent", ...(s.check.why ? { why: s.check.why } : {}) }
    : !s.check.pdkRoot
      ? { state: "pdk", ...(s.check.why ? { why: s.check.why } : {}) }
      : { state: "idle" };
  let checkTimer: NodeJS.Timeout | undefined;
  let draftTimer: NodeJS.Timeout | undefined;
  let closed = false;
  /** Pictures found in the project, for the Picture step's list. */
  const found = findPictures(root, [
    ...(applied?.files.map((f) => f.path) ?? []),
    DOCS_PICTURE(s.cell),
  ]);
  /** Applied art made by an older TapeLoop differs from what this one makes from its settings. */
  let olderFile: boolean | undefined;
  const fitCache = new Map<string, number>();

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

  const realState = (): RealCheckState => {
    if (!work) return { state: "none" };
    if (check.state === "running") return { state: "running" };
    if (check.state === "done" && check.forKey === artKey(work) && check.result?.ran)
      return check.result.clean ? { state: "clean" } : { state: "dirty", line: check.result.line };
    return { state: "none" };
  };

  const recompute = () => {
    const m = model();
    if (!m || !work) {
      shapes = undefined;
      status = undefined;
      placeStatus = undefined;
      survived = undefined;
      return;
    }
    const t = Date.now();
    const tm = s.timing;
    shapes = tm ? tm.block("making the squares", () => shapesOf(m)) : shapesOf(m);
    const sh = shapes;
    status = checkArt(sh, s.pdk, s.space, s.gridNm);
    survived = survival(work.raster, work.conversion, work.placement, sh);
    if (check.state === "done" && check.forKey !== artKey(work)) check = { state: "stale" };
    placeStatus = placementStatus(shapes, s.pdk, s.space, realState(), s.gridNm);
    if (
      applied &&
      olderFile === undefined &&
      s.target.kind === "digital" &&
      JSON.stringify([applied.conversion, applied.placement]) ===
        JSON.stringify([work.conversion, work.placement])
    ) {
      const rec = applied.files.find((f) => f.path === `macros/${s.cell}.gds`);
      if (rec) olderFile = sha(artGds(s.cell, shapes, s.pdk)) !== rec.sha256;
    }
    trace("recomputed", `${Date.now() - t} ms`);
  };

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

  const clipToDie = (b: NmBox): NmBox | undefined => {
    const die = s.space?.die ?? s.outline;
    if (!die) return b;
    const c = {
      x0: Math.max(b.x0, die.x0),
      y0: Math.max(b.y0, die.y0),
      x1: Math.min(b.x1, die.x1),
      y1: Math.min(b.y1, die.y1),
    };
    return c.x1 > c.x0 && c.y1 > c.y0 ? c : undefined;
  };

  const layoutOverlay = (withArt: boolean): Overlay => ({
    rects: withArt && shapes ? shapes.rects : [],
    ...(withArt && shapes && work?.conversion.pixel
      ? {
          repaired: repairedBoxes(shapes),
          ...(shapes.cleanup ? { removed: repairedBoxes(shapes, shapes.cleanup.removed) } : {}),
        }
      : {}),
    corridors: (s.space?.keepouts ?? []).flatMap((k) => {
      const c = clipToDie(k);
      return c ? [c] : [];
    }),
    ...(s.space ? { room: s.space.room } : {}),
    ...(!s.space && s.outline ? { tile: s.outline } : {}),
  });

  /** Which picture a step shows. */
  const shownKind = (): "none" | "original" | "styles" | "picture" | "layout" => {
    if (overlay) return "none";
    if (!work || !shapes) return step === "picture" ? "none" : "layout";
    if (step === "picture") return "original";
    if (step === "style") return "styles";
    if (step === "adjust" || step === "apply") return "picture";
    return placeView === "picture" ? "picture" : "layout";
  };

  /** The label that always says which colour is metal. */
  const metalWords = (): string => {
    const k = shownKind();
    if (k === "original") return "your picture";
    if (k === "layout") {
      if (placeView === "alone") return metalLabel(shade);
      return metalLabel("overlay");
    }
    return metalLabel(shade);
  };

  /** Every picture is drawn by TapeLoop itself (over KLayout's layout in the Place step). */
  const compose = (): ComposeSpec => {
    const appearance = ink().appearance;
    const k = shownKind();
    const w = work;
    const sh = shapes;
    if (k === "original" && w)
      return {
        key: JSON.stringify(["original", w.sha256, shade]),
        layout: false,
        draw: (_l, region) => {
          const p = squarePalette(shade);
          const img = plainImage(region.width, region.height, p.ground);
          drawPicture(
            img,
            { x0: 0, y0: 0, x1: region.width, y1: region.height },
            w.raster,
            p.ground,
          );
          return img;
        },
      };
    if (k === "styles" && w && previews) {
      const ps = previews;
      const sel = styleSel;
      return {
        key: JSON.stringify([
          "styles",
          previewsKey,
          sel,
          shade,
          view.state.geometry.imageColumns,
          view.state.geometry.imageRows,
        ]),
        layout: false,
        draw: (_l, region) => {
          const g = view.state.geometry;
          const cw = region.width / g.imageColumns;
          const ch = region.height / g.imageRows;
          const lay = tileLayout(
            g.imageColumns,
            g.imageRows,
            { widthPx: cw, heightPx: ch },
            aspectOf(w),
          );
          const order = lay.mode === "one" ? [sel] : ps.map((_, i) => i);
          const tiles = lay.tiles.map((t, i) => {
            const p = ps[order[i] ?? 0] as StylePreview;
            return {
              box: {
                x0: Math.round(t[0] * cw),
                y0: Math.round(t[1] * ch),
                x1: Math.round((t[0] + t[2]) * cw),
                y1: Math.round((t[1] + t[3]) * ch),
              },
              shapes: p.shapes,
            };
          });
          const back =
            ink().appearance === "light" ? ([235, 235, 235] as const) : ([40, 40, 40] as const);
          const r = drawStyleTiles(region, tiles, lay.mode === "one" ? 0 : sel, shade, back);
          noteScreen(Math.min(...r.squarePx));
          return r.image;
        },
      };
    }
    if (k === "picture" && w && sh)
      return {
        key: JSON.stringify(["picture", artKey(w), shade]),
        layout: false,
        draw: (_layout, region) => {
          const pv = pictureView(w.raster, sh, region, shade, Boolean(w.conversion.pixel));
          noteScreen(pv.squarePx);
          return pv.image;
        },
      };
    if (k === "none")
      return {
        key: JSON.stringify(["blank", appearance]),
        layout: false,
        draw: (_l, region) =>
          plainImage(region.width, region.height, artPalette(appearance, "alone").plain),
      };
    const withArt = Boolean(w && sh);
    const o = layoutOverlay(withArt);
    const v = placeView === "picture" ? "dimmed" : placeView;
    return {
      key: JSON.stringify([withArt && w ? artKey(w) : "none", v, appearance, shade]),
      layout: v !== "alone",
      draw: (layout, region) => {
        if (sh) noteScreen((region.width * sh.squareNm) / ((region.right - region.left) * 1000));
        return composeArt(layout, region, o, v, appearance, v === "alone" ? shade : undefined)
          .image;
      },
    };
  };

  const aspectOf = (w: ArtWork) => {
    const n = nativeSize(w.raster, w.conversion);
    const sh = shapes;
    return sh ? sh.columns / sh.rows : n.width / n.height;
  };

  /** Screen pixels a square gets in the frame just drawn (for Details). */
  let screenPx: number | undefined;
  const noteScreen = (px: number) => {
    const before = screenPx;
    screenPx = px;
    if (before === undefined || Math.abs(before - px) > 0.05) tui.requestRender();
  };

  const view = chipViewComponent(
    s,
    tui,
    ink,
    () => {
      closeArt();
      done();
    },
    first,
    {
      pictures: s.pictures,
      ...(s.timing ? { timing: s.timing } : {}),
      compose,
      extra: (box) => extra(box),
      onKey: (data, mode) => onKey(data, mode),
    },
  );

  /** After a change of the art: one new frame now, the real check once the art is still. */
  const changed = () => {
    recompute();
    saveDraftSoon();
    view.refresh();
    scheduleCheck();
  };

  // ---- the real check ----------------------------------------------------------------------------

  const runCheck = async (): Promise<ArtCheckResult | undefined> => {
    if (!work || !shapes || !s.check.image || !s.check.pdkRoot) return undefined;
    const key = artKey(work);
    const dir = join(root, ".tapeloop", "art", "check");
    mkdirSync(dir, { recursive: true });
    const gds = join(dir, `${s.cell}.gds`);
    writeFileSync(gds, artGds(s.cell, shapes, s.pdk, s.target.kind === "digital"));
    check = { state: "running", forKey: key };
    recompute();
    tui.requestRender();
    trace("check-start");
    const t = Date.now();
    const result = await runRealCheck({
      run: s.run,
      image: s.check.image,
      pdk: s.target.pdkName,
      pdkRoot: s.check.pdkRoot,
      gds,
      cell: s.cell,
      out: join(dir, "reports"),
      root,
    });
    trace("check-end", result.line);
    if (closed) return result;
    check =
      work && artKey(work) === key
        ? { state: "done", result, forKey: key, ms: Date.now() - t }
        : { state: "stale" };
    recompute();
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
      title: o.title,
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
          act: () => void acceptOffer(),
        },
        { id: "offer-no", label: "Not now", kind: "action", verb: "close", act: declineOffer },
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
      // The first real check is needed now: offer its setup once the art is still, unless the
      // person said no before (then the Apply step offers it).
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
    const r = await offer.run();
    if (closed) return;
    if (r.image) s.check.image = r.image;
    if (r.pdkRoot) s.check.pdkRoot = r.pdkRoot;
    if (checkReady()) {
      check = { state: "idle" };
      scheduleCheck();
    } else check = { state: s.check.image ? "pdk" : "absent", why: r.line };
    say([r.line], r.ok ? "info" : "error");
    tui.requestRender();
  };

  // ---- steps -------------------------------------------------------------------------------------

  /** Whether a picture fits the free space at one square per picture pixel. */
  const fitsAtOne = (width: number, height: number) => {
    const rect = s.space?.room ?? s.outline;
    if (!rect) return true;
    const sq = Math.round(defaultConversion(s.pdk).square * 1000);
    return width * sq <= rect.x1 - rect.x0 && height * sq <= rect.y1 - rect.y0;
  };

  /**
   * The first placement for a conversion: pixel art by pixelStart (one square per pixel when that
   * is already legal, else two, with a line saying why); anything else the whole free space.
   */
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
    if (!conversion.pixel) return { placement: fitted(base, "whole") };
    const st = pixelStart(base);
    if (st.multiple === 2)
      return {
        placement: st.placement,
        note: `Two squares a pixel: at one, the clean-up would change ${st.changedAtOne} pixels. Size in Place goes to one, with the changes shown.`,
      };
    if (st.changedAtOne > 0)
      return {
        placement: st.placement,
        note: `One square a pixel (two does not fit): the clean-up changes ${st.changedAtOne} pixels, shown in colour.`,
      };
    return { placement: st.placement };
  };

  /** The square size, keeping the art's size and centre. */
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
    work.placement = next.placement;
    changed();
  };

  /** z: the smallest square and the whole square, keeping the art's size. */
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
    // A drawing TapeLoop saved (w or W) goes back on the squares it came from.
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
    if (drawing)
      work.placement = {
        x: drawing.x / 1000,
        y: drawing.y / 1000,
        columns: drawing.columns,
        angle: 0,
        fit: "whole",
      };
    const start = drawing ? undefined : startPlacement(d.raster, conversion);
    if (start) work.placement = start.placement;
    say(
      drawing
        ? ["A drawing TapeLoop saved: every pixel goes back on the square it came from."]
        : start?.note
          ? [start.note]
          : [
              `Taken for ${kind.why}: ${conversion.pixel ? "pixel art" : STYLES.find((x) => x.id === styleOf(conversion))?.name} is suggested.`,
              `${conversion.pixel ? "Pixel art" : STYLES.find((x) => x.id === styleOf(conversion))?.name} is suggested.`,
            ],
    );
    inputError = "";
    input = "";
    olderFile = false;
    recompute();
    saveDraftSoon();
    goTo("style");
  };

  /** The art as it was left: decoded by the command before the panel opened. */
  const reopen = () => {
    if (s.initial) {
      work = s.initial;
      kindOf(work);
      fitChoice = work.placement.fit === "gap" ? "gap" : "whole";
      recompute();
      const notes: string[] = [];
      if (applied && retiredMethod(work.conversion))
        notes.push(
          `${styleLabel(work.conversion)}, as applied: its file stays as it is until you apply again; choosing a style gives today's method.`,
        );
      const min = minSquare(s.pdk).size;
      if (applied && work.conversion.square > min + 1e-9)
        notes.push(
          `Applied at ${work.conversion.square} µm squares; Square size in Adjust goes down to ${min} µm. Nothing changes until you apply again.`,
        );
      if (notes.length > 0) say([notes.join(" "), notes[0] as string]);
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
    step = next;
    if (next === "place") placeFocus = "art";
    // Apply: the one confirmation is Enter, on Write; the copy is asked just above it.
    if (next === "apply") cursorId.apply = "write";
    if (next === "style" && work) {
      const cur = styleOf(work.conversion);
      styleSel = Math.max(
        0,
        STYLES.findIndex((x) => x.id === cur),
      );
      if (retiredMethod(work.conversion)) styleSel = STYLES.findIndex((x) => x.id === "shaded");
      cursorId.style = STYLES[styleSel]?.id;
    }
    const isNew = !seenHere.has(next) && !(s.seen?.has(next) ?? false);
    purposeFor = isNew ? next : undefined;
    if (isNew) {
      seenHere.add(next);
      s.seen?.mark(next);
    }
    if (next !== "picture") scheduleCheck();
    view.refresh();
  };

  const removalWords = (removal: boolean) =>
    removal ? "Removing the art changes" : "Applying the art writes";

  const openOverlay = (o: Omit<PanelOverlay, "cursor" | "scroll">) => {
    overlay = { ...o, cursor: 0, scroll: 0 };
    editing = undefined;
    view.refresh();
  };
  const closeOverlay = () => {
    overlay = undefined;
    view.refresh();
  };

  let planCache: { key: string; plan: ArtPlan } | undefined;
  const planFor = (): ArtPlan | undefined => {
    if (!work || !shapes) return undefined;
    const key = JSON.stringify([artKey(work), work.keepCopy, applied?.applied ?? ""]);
    if (planCache?.key === key) return planCache.plan;
    const plan = planApply(s.target, settingsOf(work), shapes, s.space?.keepouts ?? [], {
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
      title: "Apply the art: these changes",
      text: (_w, k) => [
        k.fg("accent", "Apply the art: these changes"),
        k.fg(
          "muted",
          `${removalWords(false)} ${s.target.kind === "digital" ? "macros/, src/config.json, the Verilog and test/Makefile" : "the top cell and one new cell"}. Nothing is committed: the guard asks as usual when you commit.`,
        ),
        "",
        ...text,
      ],
      rows: [],
    });
  };

  const openRemoval = () => {
    if (!applied) return;
    const plan = planRemove({ root }, applied);
    const text = diffLines(describePlan(plan), ink());
    openOverlay({
      kind: "removal",
      title: "Remove the art: these changes",
      text: (_w, k) => [k.fg("accent", "Remove the art: these changes"), ...text],
      rows: [
        {
          id: "remove",
          label: "Remove the art",
          kind: "action",
          verb: "remove",
          act: () => writeRemoval(plan),
        },
      ],
    });
  };

  /** The export offer follows a removal: the exported files still hold the art. */
  let exportRemoves = false;

  /** Said once per project: CI's picture will not show the art. */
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
      title: level === "error" ? "Not written" : "Done",
      level,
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
      title: "Export the layout now?",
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
          act: () => void runExport(),
        },
        {
          id: "export-no",
          label: "Not now",
          kind: "action",
          verb: "close",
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

  /** Write: legal art only, after the real check when it can run, then the files. */
  const doWrite = () => {
    if (!work || !shapes || !status) return;
    if (!status.legal) {
      say(
        [
          `Nothing is written: ${placeStatus?.line ?? status.line}`,
          "Nothing is written: it does not fit yet.",
        ],
        "error",
      );
      return;
    }
    if (check.state === "done" && check.result?.ran && !check.result.clean) {
      say(
        [`Nothing is written: ${check.result.line}`, "Nothing is written: the real check failed."],
        "error",
      );
      return;
    }
    if (checkReady() && !(check.state === "done" && check.forKey === artKey(work))) {
      if (checkTimer) clearTimeout(checkTimer);
      void runCheck().then((r) => {
        if (!closed && step === "apply" && !overlay && r?.clean) {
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
      // The draft stays: it holds the picture's path on this computer, so the art reopens as left.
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
                label: `Save a picture of the art on your layout to ${DOCS_PICTURE(s.cell)}`,
                kind: "action",
                verb: "save",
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

  /** TapeLoop's picture of the art over the whole layout (dimmed), saved into the project. */
  const saveDocsPicture = async () => {
    if (!applied || !shapes) return;
    const die = s.opened.die;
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
      await view.exclusive(() => s.server.render({ box: die, ...px, hidden: [], out }));
      const layout = decodePng(readFileSync(out));
      const region = { ...die, width: px.width, height: px.height };
      const img = composeArt(layout, region, { rects: shapes.rects }, "dimmed", "dark").image;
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

  // ---- drawings and the comparison sheet ---------------------------------------------------------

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
          `Saved ${relative(root, path)}: ${sheet.columns} × ${sheet.rows} pixels, one per square of ${fit === "gap" ? "the largest gap" : "the free space"}, transparent where power lines run. Draw on it and open it here.`,
          `Saved ${relative(root, path)}.`,
          "Saved the blank sheet.",
        ]);
      } else if (shapes) {
        const e = exportedArt(shapes, s.target.pdkName);
        const path = drawingPath(dir, "art", s.cell, e.meta);
        writeFileSync(path, e.png);
        say([
          `Saved ${relative(root, path)}: the art at one pixel per square (${shapes.columns} × ${shapes.rows}). Touch it up and open it here: it goes back exactly where it was.`,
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
    if (!m || !work) return;
    try {
      const r = writeComparisonSheet(join(artDir(root), "sheets"), m, kindOf(work), shade, {
        pictureName: work.imageName,
        pdkName: s.target.pdkName,
      });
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

  /** Pixel art on or off. */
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
            `Too large for one square per pixel: ${n.width} × ${n.height} squares, more than the free space holds. Draw it smaller, or save a blank sheet the size of the space (Picture step).`,
            "Too large for one square per pixel.",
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
    setConversion(
      styleConversion(work.raster, kind, style === "shaded" && pixel ? "brightness" : style, {
        square: minSquare(s.pdk).size,
        invert: false,
        ...(pixel ? { pixel } : {}),
      }),
    );
    say(["Back to the suggested settings for this style.", "Reset."]);
  };

  /** How much of the picture the power lines clear for each fit, at the current size (cached). */
  const fitShare = (choice: FitChoice): number | undefined => {
    const m = model();
    if (!m || !s.space) return undefined;
    const key = JSON.stringify([
      choice,
      work?.sha256,
      m.conversion,
      m.placement.columns,
      m.placement.angle,
      m.placement.mirror ?? false,
      choice === "least" ? [m.placement.x, m.placement.y] : 0,
    ]);
    const hit = fitCache.get(key);
    if (hit !== undefined) return hit;
    let v: number;
    if (choice === "least") v = leastCleared(m).best;
    else v = leastCleared({ ...m, placement: fitted(m, choice) }).now;
    fitCache.set(key, v);
    return v;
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
        view.refresh();
        return;
      }
      setPlacement(l.placement, "least");
      return;
    }
    const next = fitted({ ...m, placement: { ...work.placement, fit: choice } }, choice);
    setPlacement(next, choice);
  };

  const num = (t: string, lo: number, hi: number, what: string, whole = false): number | string => {
    const v = Number(t);
    if (t.trim() === "" || !Number.isFinite(v)) return `${what} must be a number.`;
    if (whole && !Number.isInteger(v)) return `${what} must be a whole number.`;
    if (v < lo || v > hi) return `${what} must be from ${lo} to ${hi}.`;
    return v;
  };

  const pct = (v: number | undefined) => (v === undefined ? "" : `${Math.round(v * 100)}%`);

  /** Each step's rows. */
  /** `all`: every row a step can have, for the key list, whatever the state. */
  const rowsFor = (st: ArtStep, all = false): ArtRow[] => {
    const w = work;
    const c = w?.conversion;
    const m = model();
    const rows: ArtRow[] = [];
    if (st === "picture") {
      if (w)
        rows.push({
          id: "current",
          label: "This picture",
          value: w.imageName,
          kind: "action",
          verb: "next",
          act: () => goTo("style"),
        });
      rows.push({
        id: "path",
        label: w ? "Another picture" : "Path",
        value: input === "" ? "type or drop a path" : input,
        kind: "text",
        verb: "open",
        act: () => {
          const r = resolveDroppedFile(input, { cwd: root });
          if (!r.ok) inputError = r.problem;
          else void loadPicture(r.path);
        },
      });
      for (const p of found)
        if (!w || p !== w.imagePath)
          rows.push({
            id: `found:${p}`,
            label: relative(root, p),
            kind: "action",
            verb: "open",
            act: () => void loadPicture(p),
          });
      rows.push({
        id: "blank-sheet",
        label: "Save a blank sheet to draw on",
        kind: "action",
        verb: "save",
        keys: ["w saves it"],
        act: () => saveDrawing("sheet"),
        ...(s.space || s.outline ? {} : { disabled: "needs the free space (harden first)" }),
      });
      if (applied || all)
        rows.push({
          id: "remove",
          label: "Remove the art from this project",
          kind: "action",
          verb: "open",
          keys: ["x (with the path empty) shows what removing changes"],
          act: openRemoval,
        });
      return rows;
    }
    if (!w || !c || !m) return rows;
    if (st === "style") {
      const ps = previews ?? [];
      STYLES.forEach((info, i) => {
        const p = ps[i];
        rows.push({
          id: info.id,
          label: info.name,
          value: p
            ? `${p.quality.word}${p.suggested ? " · suggested" : ""}${p.unavailable ? " · not for pixel art" : ""}`
            : "",
          kind: "choice",
          keys: i === 0 ? ["t next style", "d Shaded (clustered dots) on and off"] : [],
          fields: ["style", "dither", "halftone", "threshold", "keepLines", "weight"],
          ...(p?.unavailable ? { disabled: p.unavailable } : {}),
        });
      });
      const sel = ps[styleSel];
      if (sel) rows.push({ id: "what", label: STYLES[styleSel]?.what ?? "", kind: "note" });
      if (retiredMethod(c))
        rows.push({ id: "was", label: `Now: ${styleLabel(c)}, as applied.`, kind: "note" });
      rows.push({
        id: "sheet",
        label: "Save a comparison sheet",
        kind: "action",
        verb: "save",
        act: saveSheet,
      });
      return rows;
    }
    if (st === "adjust") {
      const style = styleOf(c);
      rows.push({
        id: "threshold",
        label: "Cut-off",
        value: `${c.threshold}${style === "shaded" ? " (lighter or darker)" : ""}`,
        kind: "number",
        keys: ["← → on this row (shift: ten)"],
        fields: ["threshold"],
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
        label: "Metal",
        value: c.invert ? "Light parts" : "Dark parts",
        kind: "choice",
        keys: ["n swaps"],
        fields: ["invert"],
        change: () => setConversion({ ...c, invert: !c.invert }),
      });
      if (all || (!c.pixel && (style !== "shaded" || c.keepLines)))
        rows.push({
          id: "keepLines",
          label: "Keep lines",
          value: c.keepLines ? "On" : "Off",
          kind: "choice",
          keys: ["k on and off"],
          fields: ["keepLines"],
          change: () => setConversion({ ...c, keepLines: !c.keepLines }),
        });
      if (all || (!c.pixel && c.keepLines)) {
        const wgt = c.weight ?? 0;
        const lw = lineWeight(wgt);
        rows.push({
          id: "weight",
          label: "Line weight",
          value: `${wgt > 0 ? "+" : ""}${wgt}: ${lw.grow > 0 ? `widened ${lw.grow} square${lw.grow > 1 ? "s" : ""}` : `kept from ${Math.round(lw.share * 100)}% of a square`}`,
          kind: "number",
          signed: true,
          keys: ["( thinner", ") thicker"],
          fields: ["weight"],
          change: (d) =>
            setConversion({
              ...c,
              keepLines: true,
              weight: Math.max(LINE_WEIGHT_MIN, Math.min(LINE_WEIGHT_MAX, wgt + d)),
            }),
          set: (t) => {
            const v = num(t, LINE_WEIGHT_MIN, LINE_WEIGHT_MAX, "The line weight", true);
            if (typeof v === "string") return v;
            setConversion({ ...c, keepLines: true, weight: v });
            return undefined;
          },
        });
      }
      const min = minSquare(s.pdk).size;
      const whole = wholeSquare(s.pdk).size;
      const max = maxSquare(s.pdk);
      rows.push({
        id: "square",
        label: "Square size",
        value: `${c.square} µm${Math.abs(c.square - min) < 1e-9 ? ", the smallest" : Math.abs(c.square - whole) < 1e-9 ? ", every shape legal on its own" : ""}`,
        kind: "number",
        keys: ["[ smaller", "] larger", "z the smallest or the whole square"],
        fields: ["square"],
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
      rows.push({
        id: "pixel",
        label: "Pixel art",
        value: c.pixel
          ? `On: each picture pixel ${pixelMultiple(m, w.placement)} × ${pixelMultiple(m, w.placement)} squares`
          : "Off",
        kind: "choice",
        keys: ["P on and off"],
        fields: ["pixel"],
        change: () => setPixel(!c.pixel),
      });
      rows.push({
        id: "shade",
        label: "Drawn as",
        value: shadeWords(shade),
        kind: "choice",
        change: () => {
          shade = shade === "dark" ? "bright" : "dark";
          view.refresh();
        },
      });
      rows.push({
        id: "reset",
        label: "Reset to suggested",
        kind: "action",
        verb: "reset",
        keys: ["r"],
        act: resetSuggested,
      });
      return rows;
    }
    if (st === "place") {
      const sh = shapes;
      const pixel = Boolean(c.pixel);
      rows.push({
        id: "move",
        label: "Move the art",
        value: "arrows",
        kind: "action",
        verb: "move",
        keys: ["←↑↓→ while moving (shift: ten squares)", "tab pans the view instead"],
        fields: ["x", "y"],
        act: () => {
          placeFocus = "art";
        },
      });
      if (sh) {
        rows.push({
          id: "size",
          label: "Size",
          value: `${sh.columns} × ${sh.rows} squares (${((sh.box.x1 - sh.box.x0) / 1000).toFixed(2)} × ${((sh.box.y1 - sh.box.y0) / 1000).toFixed(2)} µm)`,
          kind: "number",
          keys: pixel
            ? ["[ ] one whole multiple smaller or larger"]
            : ["[ ] one square", "{ } ten squares"],
          fields: ["columns"],
          change: (d, big) => setPlacement(resized(m, d * (big ? 10 : 1))),
          set: (t) => {
            const v = num(t, 1, 2000, "The width in squares", true);
            if (typeof v === "string") return v;
            setPlacement(exact(m, { width: (v * Math.round(c.square * 1000)) / 1000 }));
            return undefined;
          },
        });
        rows.push({
          id: "angle",
          label: "Angle",
          value: angleWords(w.placement.angle),
          kind: "number",
          signed: true,
          keys: pixel ? [", . a quarter turn"] : [", . one degree", "< > fifteen degrees"],
          fields: ["angle"],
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
          value: w.placement.mirror ? "On" : "Off",
          kind: "choice",
          keys: ["m on and off"],
          fields: ["mirror"],
          change: () => setPlacement(mirrored(m), fitChoice),
        });
        const cur = fitChoice;
        rows.push({
          id: "fit",
          label: "Fit",
          value:
            cur === "custom"
              ? `Where you put it · power lines clear ${pct(survived?.power)}`
              : `${FIT_CHOICES.find((f) => f.id === cur)?.words} · power lines clear ${pct(cur === "least" ? (survived?.power ?? fitShare("least")) : fitShare(cur))}`,
          kind: "choice",
          keys: [
            "p the largest gap or the whole free space",
            "g the best spot clear of the power lines",
          ],
          fields: ["fit"],
          change: (d) => {
            const i = FIT_CHOICES.findIndex((f) => f.id === cur);
            const next = FIT_CHOICES[
              (i < 0 ? 0 : i + d + FIT_CHOICES.length) % FIT_CHOICES.length
            ] as (typeof FIT_CHOICES)[number];
            applyFit(next.id);
          },
          ...(s.space ? {} : { disabled: "the free space is unknown until a harden" }),
        });
        rows.push({
          id: "x",
          label: "Left edge",
          value: `${(sh.box.x0 / 1000).toFixed(2)} µm`,
          kind: "number",
          keys: ["e types the exact position"],
          fields: ["x"],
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
          value: `${(sh.box.y0 / 1000).toFixed(2)} µm`,
          kind: "number",
          fields: ["y"],
          change: (d, big) => setPlacement(movedBy(m, 0, d * (big ? 10 : 1))),
          set: (t) => {
            const v = num(t, -1000, 1000, "The bottom edge");
            if (typeof v === "string") return v;
            setPlacement(exact(m, { y: v }));
            return undefined;
          },
        });
      }
      rows.push({
        id: "view",
        label: "View",
        value: PLACE_VIEWS.find((v) => v.id === placeView)?.words ?? "",
        kind: "choice",
        keys: ["v the next view", "b the picture beside its squares"],
        change: (d) => {
          const i = PLACE_VIEWS.findIndex((v) => v.id === placeView);
          placeView = (
            PLACE_VIEWS[
              (i + d + PLACE_VIEWS.length) % PLACE_VIEWS.length
            ] as (typeof PLACE_VIEWS)[number]
          ).id;
          view.refresh();
        },
      });
      rows.push({
        id: "drawing",
        label: "Save the art as a drawing",
        kind: "action",
        verb: "save",
        keys: ["W saves it"],
        act: () => saveDrawing("art"),
      });
      return rows;
    }
    // apply
    rows.push({
      id: "keepCopy",
      label: "Keep a copy of the picture",
      value: w.keepCopy ? "Yes" : "No",
      kind: "choice",
      keys: ["y keep a copy", "n don't"],
      change: () => {
        w.keepCopy = !w.keepCopy;
        saveDraftSoon();
      },
    });
    rows.push({
      id: "copy-why",
      label: w.keepCopy
        ? `A copy goes to ${keptImagePath(s.target, s.cell, w.imagePath)}, so the art can be made again later; the repository is usually public.`
        : "Without a copy, only the picture's name and fingerprint are recorded.",
      kind: "note",
    });
    const plan = shapes ? planFor() : undefined;
    if (plan)
      rows.push({
        id: "files",
        label: `Writes ${[...plan.files.map((f) => f.path), ...plan.edits.map((e) => e.path)].join(", ")}. Nothing is committed.`,
        kind: "note",
      });
    rows.push({
      id: "changes",
      label: "See the changes",
      kind: "action",
      verb: "open",
      act: openDiff,
    });
    if (all || (!checkReady() && s.check.offer))
      rows.push({
        id: "real-check",
        label: "Set up the real check",
        kind: "action",
        verb: "set up",
        keys: ["R runs or sets up the real check"],
        act: () => {
          offerCheck();
        },
      });
    rows.push({
      id: "write",
      label: applied ? "Write the art (replaces the applied art)" : "Write the art",
      kind: "action",
      verb: "write",
      act: doWrite,
      ...(status && !status.legal
        ? { disabled: "it does not fit yet: see the line under the picture" }
        : check.state === "done" && check.result?.ran && !check.result.clean
          ? { disabled: "the real check failed" }
          : {}),
    });
    return rows;
  };

  const rowsNow = (): ArtRow[] => (overlay ? overlay.rows : rowsFor(step));

  const cursorOf = (rows: readonly ArtRow[]): number => {
    if (overlay) return Math.min(overlay.cursor, Math.max(0, rows.length - 1));
    const id = step === "style" ? (cursorId.style ?? STYLES[styleSel]?.id) : cursorId[step];
    const i = rows.findIndex((r) => r.id === id && r.kind !== "note");
    if (i >= 0) return i;
    if (step === "style") return Math.min(styleSel, rows.length - 1);
    const first = rows.findIndex((r) => r.kind !== "note" && !r.disabled);
    return Math.max(first, 0);
  };

  const moveCursor = (d: -1 | 1) => {
    const rows = rowsNow();
    let i = cursorOf(rows);
    for (let n = 0; n < rows.length; n++) {
      i = (i + d + rows.length) % rows.length;
      const r = rows[i];
      if (r && r.kind !== "note") break;
    }
    if (overlay) overlay.cursor = i;
    else if (step === "style") {
      if (i < STYLES.length) styleSel = i;
      cursorId.style = rows[i]?.id;
      if (i < STYLES.length) view.refresh();
    } else cursorId[step] = rows[i]?.id;
  };

  /** The Style step's previews, computed for the art as it stands. */
  const ensurePreviews = () => {
    const m = model();
    if (!m || !work) {
      previews = undefined;
      return;
    }
    const key = JSON.stringify([work.sha256, m.conversion, m.placement]);
    if (key === previewsKey && previews) return;
    const w = work;
    previews = s.timing
      ? s.timing.block("the four style previews", () => stylePreviews(m, kindOf(w)))
      : stylePreviews(m, kindOf(w));
    previewsKey = key;
  };

  /** Enter in the Style step: the chosen style's preview becomes the art. */
  const confirmStyle = () => {
    if (!work) return;
    ensurePreviews();
    const p = previews?.[styleSel];
    if (!p) return;
    if (p.unavailable) {
      say([p.unavailable]);
      return;
    }
    if (!p.current) {
      work.conversion = p.conversion;
      changed();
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

  /** Letter shortcuts: each changes the setting it is listed beside in the key list. */
  const shortcut = (data: string): boolean => {
    if (!work) return false;
    const c = work.conversion;
    const m = model() as ArtModel;
    const conv = step === "style" || step === "adjust";
    switch (data) {
      case "t":
        if (!conv || c.pixel) return false;
        if (step !== "style") goTo("style");
        moveCursor(1);
        if (styleSel >= STYLES.length) styleSel = 0;
        return true;
      case "d": {
        if (!conv || c.pixel) return false;
        ensurePreviews();
        const target = styleOf(c) === "shaded" ? "brightness" : "shaded";
        const p = previews?.find((x) => x.style === target);
        if (p) setConversion(p.conversion);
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
          return true;
        }
        if (!conv) return false;
        setConversion({ ...c, invert: !c.invert });
        return true;
      case "y":
        if (step !== "apply") return false;
        work.keepCopy = true;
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
        placeFocus = "list";
        cursorId.place = "x";
        editing = { id: "x", text: "" };
        return true;
      case "v":
        if (step !== "place") return false;
        placeView = (
          PLACE_VIEWS[
            (PLACE_VIEWS.findIndex((v) => v.id === placeView) + 1) % 3
          ] as (typeof PLACE_VIEWS)[number]
        ).id;
        view.refresh();
        return true;
      case "b":
        if (step !== "place") return false;
        placeView = placeView === "picture" ? "dimmed" : "picture";
        view.refresh();
        return true;
      case "w":
        saveDrawing("sheet");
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
      case "x":
        if (!applied) return false;
        openRemoval();
        return true;
      default:
        return false;
    }
  };

  const onKey = (data: string, mode: string): boolean | "close" => {
    if (mode !== "picture") return false;
    const shift = (k: string) => matchesKey(data, `shift+${k}` as never);
    const arrow = (k: "left" | "right" | "up" | "down") => matchesKey(data, k) || shift(k);
    const esc = matchesKey(data, "escape");
    const enter = matchesKey(data, "enter");
    notice = undefined;

    // A number being typed.
    if (editing) {
      const e = editing;
      if (esc) {
        editing = undefined;
        return true;
      }
      if (matchesKey(data, "backspace")) {
        e.text = e.text.slice(0, -1);
        e.error = undefined;
        return true;
      }
      if (enter) {
        const row = rowsNow().find((r) => r.id === e.id);
        const err = row?.set?.(e.text);
        if (err) e.error = err;
        else editing = undefined;
        return true;
      }
      if (/^[-0-9.]$/.test(data)) {
        e.text += data;
        e.error = undefined;
        return true;
      }
      return true;
    }

    // Overlays: the offer, the changes, removal, export, messages.
    if (overlay) {
      const o = overlay;
      if (o.kind === "diff" || o.kind === "removal") {
        if (matchesKey(data, "up")) o.scroll = Math.max(0, o.scroll - 1);
        else if (matchesKey(data, "down")) o.scroll++;
        else if (matchesKey(data, "pageUp")) o.scroll = Math.max(0, o.scroll - 10);
        else if (matchesKey(data, "pageDown")) o.scroll += 10;
        else if (esc || (enter && o.kind === "diff")) {
          // After the changes, the next Enter is the one confirmation: Write is chosen.
          if (o.kind === "diff") cursorId.apply = "write";
          closeOverlay();
        } else if (enter) o.rows[0]?.act?.();
        return true;
      }
      if (matchesKey(data, "up")) moveCursor(-1);
      else if (matchesKey(data, "down")) moveCursor(1);
      else if (enter) o.rows[cursorOf(o.rows)]?.act?.();
      else if (esc) {
        if (o.kind === "offer") declineOffer();
        else (o.rows.at(-1)?.act ?? closeOverlay)();
      } else if (o.kind === "offer" && data === "y") void acceptOffer();
      else if (o.kind === "offer" && data === "n") declineOffer();
      return true;
    }

    // The Picture step: typing goes to the path.
    if (step === "picture") {
      if (matchesKey(data, "f1")) return false;
      if (esc) return "close";
      if (matchesKey(data, "up")) {
        moveCursor(-1);
        return true;
      }
      if (matchesKey(data, "down")) {
        moveCursor(1);
        return true;
      }
      const rows = rowsFor("picture");
      const row = rows[cursorOf(rows)];
      if (enter) {
        if (row?.id === "path" && input === "" && work) goTo("style");
        else if (!row?.disabled) row?.act?.();
        return true;
      }
      if (matchesKey(data, "backspace")) {
        input = input.slice(0, -1);
        cursorId.picture = "path";
        return true;
      }
      if (data === "x" && input === "" && applied && row?.id !== "path") {
        openRemoval();
        return true;
      }
      if (data === "w" && input === "" && row?.id !== "path") {
        saveDrawing("sheet");
        return true;
      }
      const text = printable(data);
      if (text !== undefined) {
        input += text;
        inputError = "";
        cursorId.picture = "path";
        return true;
      }
      return true;
    }
    if (!work) return false;

    // The Place step, moving the art: the arrows move it directly.
    if (step === "place" && placeFocus === "art") {
      if (matchesKey(data, "tab")) {
        panning = !panning;
        return true;
      }
      if (panning) {
        if (esc) {
          panning = false;
          return true;
        }
        return false;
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
        placeFocus = "list";
        if (!cursorId.place || cursorId.place === "move") cursorId.place = "size";
        return true;
      }
      if (esc) {
        goTo("adjust");
        return true;
      }
      return shortcut(data);
    }

    const rows = rowsFor(step);
    const ci = cursorOf(rows);
    const row = rows[ci];
    if (matchesKey(data, "up") || (step === "style" && matchesKey(data, "left"))) {
      moveCursor(-1);
      return true;
    }
    if (matchesKey(data, "down") || (step === "style" && matchesKey(data, "right"))) {
      moveCursor(1);
      return true;
    }
    if (step !== "style" && (arrow("left") || arrow("right"))) {
      if (row?.change && !row.disabled) {
        const d = arrow("left") ? -1 : 1;
        row.change(d, shift(arrow("left") ? "left" : "right"));
      }
      return true;
    }
    if (enter) {
      if (step === "style") {
        if (row && row.kind === "action") row.act?.();
        else confirmStyle();
        return true;
      }
      if (row?.kind === "action" && !row.disabled) {
        row.act?.();
        return true;
      }
      if (row?.kind === "action" && row.disabled) {
        if (row.id === "write") doWrite();
        else say([`Not now: ${row.disabled}.`, "Not now."]);
        return true;
      }
      if (step === "adjust") goTo("place");
      else if (step === "place") goTo("apply");
      else if (step === "apply") doWrite();
      return true;
    }
    if (esc) {
      if (step === "place") placeFocus = "art";
      else goTo(step === "style" ? "picture" : step === "adjust" ? "style" : "place");
      return true;
    }
    // A number typed on a number row.
    if (
      row?.kind === "number" &&
      row.set &&
      !row.disabled &&
      (/^[0-9]$/.test(data) || (row.signed && data === "-") || data === ".")
    )
      if (/^[0-9]$/.test(data) || row.signed) {
        editing = { id: row.id, text: data };
        return true;
      }
    if (step === "place" && matchesKey(data, "tab")) {
      placeFocus = "art";
      panning = true;
      return true;
    }
    return shortcut(data);
  };

  // ---- drawing -----------------------------------------------------------------------------------

  /** Whether the list goes beside the picture, and how wide it is, for a panel box. */
  const sideWidth = (box: Size): number => {
    const content = box.width - FRAME_COLS;
    if (content < SIDE_FROM) return 0;
    return Math.max(SIDE_MIN, Math.min(SIDE_MAX, Math.round(content * 0.3)));
  };

  const listFor = (width: number, k: Ink) => {
    const rows = rowsNow();
    const cursor = cursorOf(rows);
    const active = !(step === "place" && placeFocus === "art" && !overlay);
    return listLines(rows, cursor, active, width, k, editing);
  };

  const labelsFor = (
    box: Size,
    side: number,
    top: number,
    notes: number,
    k: Ink,
  ): { above: string; below: string } | undefined => {
    if (!work || !previews || step !== "style" || overlay) return undefined;
    const g = chipGeometry(box, notes, { top, side: side ? side + SIDE_GAP : 0 });
    if (!g) return undefined;
    const lay = tileLayout(g.imageColumns, g.imageRows, view.state.cell, aspectOf(work));
    const label = (i: number, width: number): string => {
      const p = previews?.[i];
      if (!p) return " ".repeat(width);
      const here = i === styleSel;
      const mark = here ? (k.caps.glyphs === "ascii" ? "> " : "› ") : "  ";
      const forms = [
        `${mark}${p.name} · ${p.quality.word}${p.suggested ? " · suggested" : ""}`,
        `${mark}${p.name} · ${p.quality.word}`,
        `${mark}${p.name}`,
      ];
      const t = fitForms(forms, width - 1);
      const pad = Math.max(0, Math.floor((width - [...t].length) / 2));
      const text = `${" ".repeat(pad)}${t}`;
      return (
        (here ? k.fg("accent", text) : k.fg(p.unavailable ? "dim" : "text", text)) +
        " ".repeat(Math.max(0, width - pad - [...t].length))
      );
    };
    if (lay.mode === "row")
      return { above: "", below: lay.tiles.map((t, i) => label(i, t[2])).join("") };
    if (lay.mode === "grid") {
      const w0 = lay.tiles[0]?.[2] ?? 0;
      return { above: label(0, w0) + label(1, w0), below: label(2, w0) + label(3, w0) };
    }
    const p = previews[styleSel];
    const one = p
      ? fitForms(
          [
            `‹ ${p.name} · ${p.quality.word}${p.suggested ? " · suggested" : ""} › ${styleSel + 1} of ${STYLES.length}`,
            `‹ ${p.name} · ${p.quality.word} ›`,
            p.name,
          ],
          g.imageColumns,
        )
      : "";
    return { above: "", below: k.fg("accent", one) };
  };

  const extra = (box: Size): ChipExtra => {
    const k = ink();
    if (step === "style") ensurePreviews();
    const side = sideWidth(box);
    const content = box.width - FRAME_COLS;
    const width = side > 0 ? content - side - SIDE_GAP : content;
    // Above the picture: the step bar, the step's purpose the first time, the grid's top labels.
    const top: string[] = [stepBar(step, content, k)];
    if (purposeFor === step && !overlay)
      top.push(
        k.fg("muted", fitForms(ART_STEPS.find((x) => x.id === step)?.purpose ?? [""], content)),
      );
    // Under the picture: tile labels, the headline, the quality line, a notice; the list when narrow.
    const rows: string[] = [];
    const headline = headlineForms({
      hasPicture: Boolean(work),
      ...(placeStatus ? { status: placeStatus } : {}),
      check: { state: check.state, ...(check.result ? { result: check.result } : {}) },
    });
    const q =
      survived && shapes && work ? artQuality(survived, shapes, work.conversion) : undefined;
    const statusRows = [
      k.fg(headline.level, fitForms(headline.forms, width)),
      step === "picture" && !work
        ? k.fg(
            "muted",
            fitForms([`Free space from ${s.space?.source ?? "the tile's outline"}.`, ""], width),
          )
        : qualityLine(q, width, k),
    ];
    if (inputError && step === "picture")
      statusRows[1] = k.fg(
        "error",
        fitForms([inputError, "The picture could not be opened."], width),
      );
    if (reading && step === "picture") statusRows[1] = k.fg("dim", "Reading the picture.");
    const noticeRow = notice
      ? [k.fg(notice.level === "error" ? "error" : "success", fitForms(notice.forms, width))]
      : [];
    // Labels need the geometry, which needs the rows: count them first.
    const belowCount =
      side > 0 ? 0 : Math.min(LIST_BELOW, Math.max(1, listFor(content, k).lines.length));
    const labelCount = step === "style" && previews && !overlay ? 1 : 0;
    const gridTop = (() => {
      if (!labelCount || !work) return 0;
      const g = chipGeometry(box, STATUS_ROWS + noticeRow.length + belowCount + 1, {
        top: top.length + 1,
        side: side ? side + SIDE_GAP : 0,
      });
      if (!g) return 0;
      return tileLayout(g.imageColumns, g.imageRows, view.state.cell, aspectOf(work)).mode ===
        "grid"
        ? 1
        : 0;
    })();
    const belowHead = side === 0 && step === "place" && !overlay ? 1 : 0;
    const notesCount = STATUS_ROWS + noticeRow.length + belowCount + belowHead + labelCount;
    const labels = labelsFor(box, side, top.length + gridTop, notesCount, k);
    if (gridTop) top.push(labels?.above ?? "");
    if (labelCount) rows.push(labels?.below ?? "");
    rows.push(...statusRows, ...noticeRow);
    if (side === 0) {
      const l = listFor(content, k);
      // Place: what the arrows do, said above the list here too.
      const head =
        step === "place" && !overlay
          ? [
              k.fg(
                "accent",
                fitForms(
                  placeFocus === "art"
                    ? ["Arrows move the art. Enter: its settings.", "Arrows move the art."]
                    : ["Arrows choose a setting. Esc: move the art.", "Arrows choose a setting."],
                  content,
                ),
              ),
            ]
          : [];
      rows.push(...listWindow(l.lines, l.focus, belowCount + head.length, content, k, head));
    }
    const rowsNowList = rowsNow();
    const row = rowsNowList[cursorOf(rowsNowList)];
    const keys = hintForms({
      step,
      ...(row ? { row } : {}),
      ...(overlay ? { overlay: overlay.kind } : {}),
      placeFocus: step === "place" ? placeFocus : "list",
      editing: Boolean(editing),
      first: !work,
    });
    const metal = metalWords();
    const area = areaFor();
    const shownNow = shownKind();
    return {
      title: `Chip art · ${s.target.top}`,
      hint: [
        `${s.target.pdkName} · ${s.pdk.layer.name} · ${shownNow === "none" && !work ? "no picture yet" : metal}`,
        `${s.target.pdkName} · ${metal}`,
        metal,
      ],
      top,
      rows,
      keys,
      keysPlain: true,
      ...(area ? { area } : {}),
      ...(side > 0
        ? {
            side: {
              width: side,
              rows: (h: number, ink2: Ink) => {
                const l = listFor(side, ink2);
                const head =
                  step === "place" && !overlay
                    ? [
                        ink2.fg(
                          "accent",
                          fitForms(
                            placeFocus === "art"
                              ? [
                                  "Arrows move the art. Enter: its settings.",
                                  "Arrows move the art.",
                                ]
                              : [
                                  "Arrows choose a setting. Esc: move the art.",
                                  "Arrows choose a setting.",
                                ],
                            side,
                          ),
                        ),
                        "",
                      ]
                    : overlay
                      ? [ink2.fg("accent", fitForms([overlay.title], side)), ""]
                      : [];
                return listWindow(l.lines, l.focus, h, side, ink2, head);
              },
            },
          }
        : {}),
      info: artInfo({
        pdk: s.pdk,
        pdkName: s.target.pdkName,
        kind: s.target.kind,
        checkImage: Boolean(s.check.image),
        ...(work ? { square: work.conversion.square } : {}),
        ...(work?.kind ? { picture: work.kind } : {}),
        view: placeView === "picture" ? "dimmed" : placeView,
        ...(shapes && survived && work
          ? {
              details: [
                ...(work
                  ? [
                      `Style: ${work.conversion.pixel ? "Pixel art" : styleLabel(work.conversion)}${applied && olderFile ? "; the applied file was made by an older TapeLoop and stays as it is until you apply again" : ""}.`,
                    ]
                  : []),
                ...detailsText({
                  shapes,
                  survival: survived,
                  ...(s.space?.keepoutKind ? { kind: s.space.keepoutKind } : {}),
                  ...(screenPx !== undefined ? { screenPx } : {}),
                  ...(check.result
                    ? {
                        check: {
                          line: `${check.result.line}${check.ms !== undefined ? ` (${(check.ms / 1000).toFixed(1)} s)` : ""}`,
                        },
                      }
                    : {}),
                  pixel: Boolean(work.conversion.pixel),
                }),
              ],
            }
          : {}),
      }),
      ...(view.state.mode === "keys"
        ? {
            allKeys: keyList(
              (["picture", "style", "adjust", "place", "apply"] as ArtStep[]).map((st) => ({
                step: st,
                rows: rowsFor(st, true),
              })),
              [
                "View: + and - zoom · f fits the view · l lists the layers (o only this, h hide all, a show all) · s saves the picture on screen.",
                "Place: tab pans the view with the arrows; tab again moves the art.",
              ],
            ),
          }
        : {}),
    };
  };

  const areaFor = (): ChipExtra["area"] => {
    if (overlay) {
      const o = overlay;
      return (w, h, k) => {
        const lines = o.text(w, k);
        if (o.kind === "diff" || o.kind === "removal")
          o.scroll = Math.min(o.scroll, Math.max(0, lines.length - Math.max(1, h - 2)));
        return scrolled(lines, o.kind === "diff" || o.kind === "removal" ? o.scroll : 0, h, w, k);
      };
    }
    if (step === "picture" && !work)
      return (w, h, k) =>
        scrolled(
          [
            k.fg("accent", "The picture"),
            "",
            ...paragraphs(
              [
                "Type its path, or drop the file onto the terminal (PNG, JPEG or BMP); or pick one from the list.",
              ],
              k,
              w,
              "muted",
            ),
            "",
            ...paragraphs(pictureAdvice(s.space, defaultConversion(s.pdk).square), k, w, "muted"),
            ...(applied
              ? [
                  "",
                  ...paragraphs(
                    [
                      `This project has art (${applied.cell}). Give its picture again to change it, or remove it from the list.`,
                    ],
                    k,
                    w,
                    "muted",
                  ),
                ]
              : []),
          ],
          0,
          h,
          w,
          k,
        );
    if (!s.pictures && work && shapes)
      return (w, h, k) =>
        numbersArea(
          [
            "This terminal cannot show pictures, so the art is shown in numbers:",
            "",
            `${shapes?.columns ?? 0} × ${shapes?.rows ?? 0} squares of ${work?.conversion.square} µm at x ${((shapes?.box.x0 ?? 0) / 1000).toFixed(2)}, y ${((shapes?.box.y0 ?? 0) / 1000).toFixed(2)} µm`,
            `angle ${angleWords(work?.placement.angle ?? 0)}`,
            "",
            "s saves a picture of the art over the layout to .tapeloop/views/saved/.",
          ],
          k,
          w,
          h,
        );
    return undefined;
  };

  // ---- life --------------------------------------------------------------------------------------

  const closeArt = () => {
    if (closed) return;
    closed = true;
    if (checkTimer) clearTimeout(checkTimer);
    if (draftTimer) {
      clearTimeout(draftTimer);
      saveDraft();
    }
  };

  /** s in a terminal without pictures: the picture the panel would show, saved to a file. */
  const saveNumbers = async () => {
    const dir = join(root, ".tapeloop", "views", "saved");
    mkdirSync(dir, { recursive: true });
    const p = (n: number) => String(n).padStart(2, "0");
    const d = now();
    const out = join(
      dir,
      `${s.target.top}-art-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.png`,
    );
    const r = view.region();
    const spec = compose();
    let layout: Rgba | undefined;
    if (spec.layout) {
      const cache = join(root, ".tapeloop", "views", "cache");
      mkdirSync(cache, { recursive: true });
      const tmp = join(cache, "chip-art-numbers-layout.png");
      await view.renderTo(tmp);
      layout = decodePng(readFileSync(tmp));
    }
    const img = spec.draw(layout, { ...r.box, width: r.px.width, height: r.px.height });
    writeFileSync(out, encodePng(img, { channels: "rgb", filter: 1, level: 6 }));
    say([
      `Saved ${relative(root, out)} (${r.px.width}×${r.px.height} px).`,
      `Saved ${relative(root, out)}.`,
      `Saved ${basename(out)}.`,
      "Saved the picture.",
    ]);
    tui.requestRender();
  };

  /** What a key does now, in words, for the timing switch. */
  const describeKey = (data: string): string => {
    const k = (n: string) =>
      matchesKey(data, n as never) || matchesKey(data, `shift+${n}` as never);
    if (view.state.mode !== "picture") return `${view.state.mode} view`;
    if (overlay) return `${overlay.kind}: a key`;
    if (matchesKey(data, "enter")) return `${step}: enter`;
    if (matchesKey(data, "escape")) return `${step}: esc`;
    if (step === "place" && placeFocus === "art" && ["left", "right", "up", "down"].some(k))
      return "place: move the art";
    const rows = rowsFor(step);
    const row = rows[cursorOf(rows)];
    if (step === "style" && (k("left") || k("right") || k("up") || k("down")))
      return "style: choose a preview";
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
      return shapes;
    },
    get status() {
      return status;
    },
    get placement() {
      return placeStatus;
    },
    get survival() {
      return survived;
    },
    get check() {
      return check;
    },
    get placeView() {
      return placeView;
    },
    get placeFocus() {
      return placeFocus;
    },
    get shade() {
      return shade;
    },
    get overlay() {
      return overlay?.kind;
    },
    get previews() {
      ensurePreviews();
      return previews;
    },
    get styleSel() {
      return styleSel;
    },
    get editing() {
      return editing;
    },
    /** The chosen row's id in the list now. */
    get cursorRow() {
      const rows = rowsNow();
      return rows[cursorOf(rows)]?.id;
    },
    get notice() {
      return notice;
    },
    /** The rows of a step (the current one by default), for tests. */
    rows(st: ArtStep = step) {
      return rowsFor(st);
    },
    /** The hints line's forms now, for tests. */
    hints(box: Size = first): string[] {
      return [...(extra(box).keys ?? [])];
    },
    /** The picture the panel draws now (its spec), for tests. */
    compose,
    view,
    extra,
    render(box: Size) {
      return view.render(box);
    },
    handleInput(data: string) {
      s.timing?.key(step);
      if (s.timing?.on) s.timing.label(describeKey(data));
      if (
        !s.pictures &&
        data === "s" &&
        step !== "picture" &&
        !editing &&
        view.state.mode === "picture"
      ) {
        void saveNumbers();
        return;
      }
      view.handleInput(data);
    },
    handleMouse(e: never) {
      return view.handleMouse(e);
    },
    invalidate() {},
    dispose() {
      closeArt();
      view.close();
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
  };
}
