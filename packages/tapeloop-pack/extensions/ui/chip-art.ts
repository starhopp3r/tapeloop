// /chip-art's panel (ADR 0013): /view-chip's picture (chip-view.ts) with the art drawn over the
// layout, and its steps: the picture, its conversion to squares, placing it, and applying it.
//
// The art is TapeLoop's own overlay (ADR 0012 and ADR 0013, Amendments, 2026-11-30): KLayout draws
// the layout once per view, TapeLoop paints the art over it in a solid bright fill. A change of the
// art is one new frame, drawn at once; there is no separate quick and sharp picture, so nothing
// changes when the keys stop. The real check runs when the art stops changing.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join, relative } from "node:path";
import { matchesKey } from "@earendil-works/pi-tui";
import {
  type AppliedArt,
  ART_STYLES,
  ART_VIEWS,
  type ArtCheckResult,
  type ArtDraft,
  type ArtModel,
  type ArtPdk,
  type ArtPlan,
  type ArtShapes,
  type ArtStatus,
  type ArtTarget,
  type ArtView,
  analysePicture,
  applyPlan,
  artDir,
  artGds,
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
  planApply,
  planRemove,
  type Raster,
  type RealCheckState,
  type Rgba,
  type Runner,
  repairedBoxes,
  resized,
  resolveDroppedFile,
  runRealCheck,
  type Survival,
  shapesOf,
  squareStep,
  startingThreshold,
  styleOf,
  survival,
  turned,
  wholeSquare,
  withSquare,
  writeAppliedArt,
  writeDraft,
  writtenFiles,
} from "@tapeloop/shared";
import {
  ART_ROWS,
  type ArtStep,
  angleWords,
  artInfo,
  artKeys,
  checkRow,
  conversionRow,
  diffLines,
  fieldRows,
  numbersArea,
  paragraphs,
  pictureAdvice,
  powerRow,
  screenRow,
  scrolled,
  sizeRow,
  statusRow,
  survivalRow,
  valuesRow,
} from "./chip-art-panel.ts";
import type { ChipExtra } from "./chip-panel.ts";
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

/**
 * The real check's setup, offered when the first real check is needed (ADR 0013, Amendments,
 * 2026-11-30): the precheck tools image and, if missing, the PDK at precheck's version.
 */
export interface CheckOffer {
  title: string;
  text: string[];
  /** The commands, as shown. */
  commands: string[];
  /** Declined before: not offered by itself again, only with R. */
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

type Field = "x" | "y" | "width" | "angle";
const FIELDS: Field[] = ["x", "y", "width", "angle"];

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
  let least: { now: number; best: number; placement: Placement & { fit: FitMode } } | undefined;
  let applied = s.applied;
  let input = "";
  let inputError = "";
  let reading = false;
  let panning = false;
  /** The layout view (v) and whether the picture view (b) is shown instead. */
  let artView: ArtView = "dimmed";
  let showPicture = false;
  let review: { plan: ArtPlan; removal: boolean; text: string[]; scroll: number } | undefined;
  let message:
    | { lines: string[]; level: "info" | "warning" | "error"; after: ArtStep; offerDocs?: boolean }
    | undefined;
  let exactForm: { values: Record<Field, string>; field: Field; error: string } | undefined;
  /** Where the offer step returns to. */
  let offerFrom: ArtStep = "place";
  let offeredThisSession = false;
  let check: {
    state: "absent" | "pdk" | "setup" | "idle" | "running" | "done" | "stale";
    result?: ArtCheckResult;
    forKey?: string;
    why?: string;
  } = !s.check.image
    ? { state: "absent", ...(s.check.why ? { why: s.check.why } : {}) }
    : !s.check.pdkRoot
      ? { state: "pdk", ...(s.check.why ? { why: s.check.why } : {}) }
      : { state: "idle" };
  let checkTimer: NodeJS.Timeout | undefined;
  let draftTimer: NodeJS.Timeout | undefined;
  let closed = false;

  const model = (): ArtModel | undefined =>
    work
      ? {
          raster: work.raster,
          conversion: work.conversion,
          placement: work.placement,
          pdk: s.pdk,
          ...(s.space ? { space: s.space } : {}),
          ...(s.outline ? { outline: s.outline } : {}),
          gridNm: s.gridNm,
        }
      : undefined;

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
      least = undefined;
      return;
    }
    const t = Date.now();
    shapes = shapesOf(m);
    status = checkArt(shapes, s.pdk, s.space, s.gridNm);
    survived = survival(work.raster, work.conversion, work.placement, shapes);
    least = shapes.cleared > 0 && step === "place" ? leastCleared(m) : undefined;
    if (check.state === "done" && check.forKey !== artKey(work)) check = { state: "stale" };
    placeStatus = placementStatus(shapes, s.pdk, s.space, realState(), s.gridNm);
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

  // ---- the picture -----------------------------------------------------------------------------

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

  const overlay = (withArt: boolean): Overlay => ({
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

  /** The art panel draws every picture itself, over KLayout's layout (or the picture view). */
  const compose = (): ComposeSpec => {
    const appearance = ink().appearance;
    const picture = work && shapes && (showPicture || step === "reviewArt");
    if (picture && work && shapes) {
      const w = work;
      const sh = shapes;
      return {
        key: JSON.stringify(["picture", artKey(w), appearance]),
        layout: false,
        draw: (_layout, region) => {
          const pv = pictureView(w.raster, sh, region, appearance, Boolean(w.conversion.pixel));
          noteScreen(pv.squarePx);
          return pv.image;
        },
      };
    }
    const withArt = Boolean(work && shapes && step !== "picture");
    const o = overlay(withArt);
    const v = artView;
    return {
      key: JSON.stringify([withArt && work ? artKey(work) : "none", v, appearance]),
      layout: v !== "alone",
      draw: (layout, region) => {
        if (shapes)
          noteScreen((region.width * shapes.squareNm) / ((region.right - region.left) * 1000));
        return composeArt(layout, region, o, v, appearance).image;
      },
    };
  };

  /** Screen pixels a square gets in the frame just drawn (the screen row, ADR 0013, 2026-12-01). */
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
      compose,
      extra: () => extra(),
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

  // ---- the real check --------------------------------------------------------------------------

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
      work && artKey(work) === key ? { state: "done", result, forKey: key } : { state: "stale" };
    recompute();
    tui.requestRender();
    return result;
  };

  const checkReady = () => Boolean(s.check.image && s.check.pdkRoot);

  /** Offers the real check's setup: the first time it is needed, or with R. */
  const offerCheck = (from: ArtStep) => {
    if (!s.check.offer) return false;
    offerFrom = from;
    offeredThisSession = true;
    step = "offer";
    tui.requestRender();
    return true;
  };

  const scheduleCheck = () => {
    if (checkTimer) clearTimeout(checkTimer);
    checkTimer = undefined;
    if (!checkReady()) {
      // The first real check is needed now: offer its setup once the art is still, unless the
      // person said no before (then only R offers it).
      if (
        s.check.offer &&
        !s.check.offer.declined &&
        !offeredThisSession &&
        check.state !== "setup"
      ) {
        checkTimer = setTimeout(() => {
          checkTimer = undefined;
          if (step === "convert" || step === "place") offerCheck(step);
        }, CHECK_SETTLE_MS);
        checkTimer.unref?.();
      }
      return;
    }
    if (check.state !== "running") check = { state: "idle" };
    checkTimer = setTimeout(() => {
      checkTimer = undefined;
      if (step === "convert" || step === "place") void runCheck();
    }, CHECK_SETTLE_MS);
    checkTimer.unref?.();
  };

  const acceptOffer = async () => {
    const offer = s.check.offer;
    step = offerFrom;
    view.refresh();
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
    view.state.note = { text: r.line, level: r.ok ? "info" : "error" };
    tui.requestRender();
  };

  // ---- steps ------------------------------------------------------------------------------------

  /** Whether a picture fits the free space at one square per picture pixel. */
  const fitsAtOne = (width: number, height: number) => {
    const rect = s.space?.room ?? s.outline;
    if (!rect) return true;
    const sq = Math.round(defaultConversion(s.pdk).square * 1000);
    return width * sq <= rect.x1 - rect.x0 && height * sq <= rect.y1 - rect.y0;
  };

  /** The starting conversion for a picture: what it was taken for (ADR 0013, Amendments). */
  const startConversion = (kind: PictureKind): Conversion => ({
    ...defaultConversion(s.pdk),
    threshold: kind.threshold,
    dither: kind.style === "shaded",
    style: kind.style,
    ...(kind.keepLines ? { keepLines: true } : {}),
    ...(kind.kind === "pixel" ? { pixel: { block: kind.block } } : {}),
  });

  /**
   * The first placement for a conversion: pixel art by pixelStart (one square per pixel when that
   * is already legal, else two, with a line saying why); anything else the whole free space.
   */
  const startPlacement = (
    raster: ArtModel["raster"],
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
        note: `Started at two squares per pixel: at one, the clean-up would change ${st.changedAtOne} pixels (shapes smaller than the rules allow). [ goes to one square per pixel, with the changes shown.`,
      };
    if (st.changedAtOne > 0)
      return {
        placement: st.placement,
        note: `One square per pixel, since two does not fit: the clean-up changes ${st.changedAtOne} pixels (orange added, red removed).`,
      };
    return { placement: st.placement };
  };

  /** z: the smallest square and the whole square, keeping the art's size (ADR 0013, 2026-12-01). */
  const switchSquare = (): boolean => {
    if (!work) return false;
    const min = minSquare(s.pdk).size;
    const whole = wholeSquare(s.pdk).size;
    const to = Math.abs(work.conversion.square - min) < 1e-9 ? whole : min;
    const next = withSquare(model() as ArtModel, to);
    work.conversion = next.conversion;
    work.placement = next.placement;
    view.state.note = {
      text:
        to === min
          ? `Squares of ${min} µm, the smallest: legal after clean-up, which removes lone dots and fills small holes. z goes back to ${whole} µm.`
          : `Squares of ${whole} µm: every shape is legal on its own, nothing is cleaned up. z goes to ${min} µm.`,
      level: "info",
    };
    changed();
    return true;
  };

  const loadPicture = async (
    path: string,
    keepCopy: boolean | undefined,
    settings?: { conversion: Conversion; placement: Placement & { fit: FitMode } },
  ) => {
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
    const conversion: Conversion =
      settings?.conversion ??
      (drawing
        ? {
            ...defaultConversion(s.pdk),
            square: drawing.square / 1000,
            threshold: 128,
            style: "brightness",
            pixel: { block: 1 },
          }
        : startConversion(kind));
    work = {
      imagePath: path,
      imageName: basename(path),
      sha256: d.sha256,
      keepCopy: keepCopy ?? false,
      raster: d.raster,
      conversion,
      placement: settings?.placement ?? { x: 0, y: 0, columns: 1, angle: 0, fit: "whole" },
      kind,
    };
    if (!settings) {
      if (drawing)
        work.placement = {
          x: drawing.x / 1000,
          y: drawing.y / 1000,
          columns: drawing.columns,
          angle: 0,
          fit: "whole",
        };
      // No clever first placement: the whole free space, centred; pixel art one or two squares a
      // pixel (ADR 0013, Amendments, 2026-11-30 and 2026-12-01).
      const start = drawing ? undefined : startPlacement(d.raster, conversion);
      if (start) work.placement = start.placement;
      view.state.note = {
        text: drawing
          ? "A drawing TapeLoop saved: every pixel goes back on the square it came from."
          : `Taken for ${kind.why}: started ${conversion.pixel ? "as pixel art (P turns it off)" : `with the ${styleOf(conversion)} style${conversion.keepLines ? " and keep lines" : ""} (t and k change them)`}.${start?.note ? ` ${start.note}` : ""}`,
        level: "info",
      };
    }
    inputError = "";
    step = "convert";
    showPicture = true;
    changed();
  };

  /** The art as it was left: decoded by the command before the panel opened. */
  const reopen = () => {
    if (s.initial) {
      work = s.initial;
      if (!work.kind) work.kind = analysePicture(work.raster, fitsAtOne);
      input = work.imagePath;
      step = "place";
      // Art keeps the square it was applied at; the smaller square is offered, never imposed.
      const min = minSquare(s.pdk).size;
      if (applied && work.conversion.square > min + 1e-9) {
        const was = work.conversion.square;
        const gain = (was / min) ** 2;
        view.state.note = {
          text: `This art was applied at ${was} µm squares. Smaller squares are possible now (${min} µm, ${gain.toFixed(1)}× as many in the same space): z tries them. The applied art changes only when you apply again.`,
          level: "info",
        };
      }
      recompute();
      return;
    }
    if (applied)
      inputError =
        s.initialWhy ??
        `The art's picture (${applied.image.name}) is not in the project and not where it was on this computer: give it again to change the art, or press x to remove it.`;
  };

  const removalWords = (removal: boolean) =>
    removal ? "Removing the art changes" : "Applying the art writes";
  const checkWords = () =>
    check.state === "done" && check.result?.clean
      ? check.result.line
      : check.state === "absent" || check.state === "pdk"
        ? "The real check has not run (its tools are not set up): the instant check passed; the harden and CI are the judges."
        : "The real check has not finished for this art: the instant check passed; the harden and CI are the judges.";

  const openReview = (removal: boolean) => {
    if (removal) {
      if (!applied) return;
      const plan = planRemove({ root }, applied);
      review = { plan, removal, text: diffLines(describePlan(plan), ink()), scroll: 0 };
      step = "review";
      return;
    }
    if (!work || !shapes || !status) return;
    const settings = settingsOf(work);
    const plan = planApply(s.target, settings, shapes, s.space?.keepouts ?? [], {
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
    const head = [
      `${removalWords(false)} ${s.target.kind === "digital" ? "macros/, src/config.json, the Verilog and test/Makefile" : "the top cell and one new cell"}. Nothing is committed: the guard asks as usual when you commit.`,
      checkWords(),
      "",
    ];
    review = {
      plan,
      removal: false,
      text: [...head.map((l) => ink().fg("muted", l)), ...diffLines(describePlan(plan), ink())],
      scroll: 0,
    };
    step = "review";
  };

  /** Apply: legal art only, then the art itself (and whether to keep a copy), then the files. */
  const startApply = () => {
    if (!work || !shapes || !status) return;
    if (!status.legal) {
      message = {
        lines: [`Nothing is written: ${placeStatus?.line ?? status.line}`],
        level: "error",
        after: "place",
      };
      step = "message";
      return;
    }
    if (check.state === "done" && check.result?.ran && !check.result.clean) {
      message = {
        lines: [`Nothing is written: ${check.result.line}`],
        level: "error",
        after: "place",
      };
      step = "message";
      return;
    }
    step = "reviewArt";
    view.refresh();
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

  const writeReview = () => {
    if (!review) return;
    const r = review;
    if (r.plan.problems.length > 0) {
      message = {
        lines: ["Nothing is written:", ...r.plan.problems],
        level: "error",
        after: r.removal ? "picture" : "place",
      };
      step = "message";
      return;
    }
    try {
      applyPlan(root, r.plan);
      if (r.removal) {
        writeAppliedArt(root, []);
        applied = undefined;
        clearDraft(root);
        if (s.target.kind === "analog" && s.exportCommands && r.plan.manual.length === 0) {
          exportRemoves = true;
          message = undefined;
          step = "export";
          s.changed?.();
          return;
        }
        message = {
          lines: [
            "Removed: TapeLoop's files and lines are gone and every edited file is as it was.",
            ...(r.plan.manual.length > 0
              ? ["Some lines were added by hand: remove them yourself (listed above)."]
              : []),
            s.target.kind === "digital"
              ? "The harden's evidence is stale again: harden, then run the gate-level test and the precheck."
              : "Export the layout again (gds/ and lef/) so the art leaves the exported files too.",
          ],
          level: "info",
          after: "picture",
        };
      } else if (work) {
        const rec: AppliedArt = {
          ...settingsOf(work),
          applied: now().toISOString(),
          files: writtenFiles(r.plan),
          insertions: r.plan.insertions,
          manual: r.plan.manual,
        };
        writeAppliedArt(root, [rec]);
        applied = rec;
        // The draft stays: it holds the picture's path on this computer, so the art reopens as left.
        saveDraft();
        const manual =
          r.plan.manual.length > 0
            ? [
                "Some edits could not be made with certainty: add the lines listed in the review by hand.",
              ]
            : [];
        if (s.target.kind === "analog" && s.exportCommands) {
          exportRemoves = false;
          message = undefined;
          step = "export";
          s.changed?.();
          return;
        }
        message = {
          lines: [
            "Applied.",
            ...manual,
            "The harden's evidence is now stale, as after any design change. Next: harden, then the gate-level test, then the precheck (CI runs it when you push).",
            "Nothing was committed.",
            ...ciNotice(),
            `y saves TapeLoop's picture of the art on your layout to ${DOCS_PICTURE(s.cell)}, for your README or datasheet; removing the art removes it too.`,
          ],
          level: "info",
          after: "place",
          offerDocs: true,
        };
      }
      step = "message";
      s.changed?.();
    } catch (e) {
      message = {
        lines: [`Writing failed: ${e instanceof Error ? e.message : String(e)}`],
        level: "error",
        after: "place",
      };
      step = "message";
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
      message = {
        lines: [
          `Saved ${rel} (${px.width} × ${px.height} px): the art over your layout, drawn by TapeLoop. Removing the art removes it too, unless you change it.`,
        ],
        level: "info",
        after: "place",
      };
    } catch (e) {
      message = {
        lines: [`The picture could not be saved: ${e instanceof Error ? e.message : String(e)}`],
        level: "error",
        after: "place",
      };
    }
    tui.requestRender();
  };

  const runExport = async () => {
    if (!s.exportCommands) return;
    const after = exportRemoves ? "picture" : "place";
    message = { lines: ["Exporting with Magic…"], level: "info", after };
    step = "message";
    tui.requestRender();
    const r = await s.exportCommands.run();
    message = {
      lines: r.ok
        ? [
            ...(exportRemoves ? ["Removed, and exported without the art."] : []),
            r.line,
            "Next: run the analog checks and the precheck in CI. Nothing was committed.",
          ]
        : [r.line, "Run the export by hand:", ...s.exportCommands.shown],
      level: r.ok ? "info" : "error",
      after,
    };
    s.changed?.();
    tui.requestRender();
  };

  // ---- drawings ---------------------------------------------------------------------------------

  const saveDrawing = (kind: "sheet" | "art") => {
    const m = model();
    if (!m || !shapes) return;
    const dir = artDir(root);
    try {
      if (kind === "sheet") {
        const rect = fitRect(m, m.placement.fit) ?? shapes.box;
        const sq = Math.round(m.conversion.square * 1000);
        const sheet = blankSheet(rect, sq, s.space, s.target.pdkName);
        const path = drawingPath(dir, "sheet", s.cell, sheet.meta);
        writeFileSync(path, sheet.png);
        view.state.note = {
          text: `Saved ${relative(root, path)}: ${sheet.columns} × ${sheet.rows} pixels, one per square of ${m.placement.fit === "gap" ? "the largest gap" : "the free space"}, transparent where power lines run. Draw on it and open it here.`,
          level: "info",
        };
      } else {
        const e = exportedArt(shapes, s.target.pdkName);
        const path = drawingPath(dir, "art", s.cell, e.meta);
        writeFileSync(path, e.png);
        view.state.note = {
          text: `Saved ${relative(root, path)}: the art at one pixel per square (${shapes.columns} × ${shapes.rows}). Touch it up and open it here: it goes back exactly where it was.`,
          level: "info",
        };
      }
    } catch (e) {
      view.state.note = {
        text: `Could not save: ${e instanceof Error ? e.message : String(e)}`,
        level: "error",
      };
    }
  };

  /** Pixel art on or off (P). */
  const togglePixel = (): boolean => {
    if (!work) return false;
    const kind = work.kind ?? analysePicture(work.raster, fitsAtOne);
    if (work.conversion.pixel) {
      const style = kind.kind === "pixel" ? "brightness" : kind.style;
      const { pixel: _pixel, ...rest } = work.conversion;
      work.conversion = {
        ...rest,
        style,
        dither: style === "shaded",
        threshold: startingThreshold(work.raster, style),
        ...(kind.keepLines || kind.kind === "pixel" ? { keepLines: true } : {}),
      };
    } else {
      const n = nativeSize(work.raster, { pixel: { block: kind.block } });
      if (!fitsAtOne(n.width, n.height)) {
        view.state.note = {
          text: `Too large for one square per pixel: ${n.width} × ${n.height} squares; the free space holds less. Draw it smaller, or use w for a blank sheet the size of the space.`,
          level: "error",
        };
        return true;
      }
      const style = styleOf(work.conversion) === "colour" ? "colour" : "brightness";
      work.conversion = {
        ...defaultConversion(s.pdk),
        threshold: startingThreshold(work.raster, style),
        style,
        pixel: { block: kind.block },
      };
    }
    const start = startPlacement(work.raster, work.conversion);
    work.placement = start.placement;
    if (start.note) view.state.note = { text: start.note, level: "info" };
    changed();
    return true;
  };

  // ---- keys --------------------------------------------------------------------------------------

  const typing = (data: string): boolean => {
    if (matchesKey(data, "backspace")) {
      input = input.slice(0, -1);
      return true;
    }
    // Printable text, including a whole pasted or dropped path at once (bracketed paste's markers
    // removed).
    // biome-ignore lint/suspicious/noControlCharactersInRegex: the paste markers are escape sequences.
    const text = data.replace(/\x1b\[20[01]~/g, "");
    // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are not text.
    if (text.length > 0 && !/[\x00-\x1f\x7f]/.test(text)) {
      input += text;
      return true;
    }
    return false;
  };

  /** Keys the convert and place steps share: views, drawings, the real check. */
  const commonKey = (data: string): boolean => {
    if (data === "v") {
      artView = ART_VIEWS[(ART_VIEWS.indexOf(artView) + 1) % ART_VIEWS.length] as ArtView;
      showPicture = false;
      view.refresh();
      return true;
    }
    if (data === "b") {
      showPicture = !showPicture;
      view.refresh();
      return true;
    }
    if (data === "w") {
      saveDrawing("sheet");
      return true;
    }
    if (data === "W") {
      saveDrawing("art");
      return true;
    }
    if (data === "R") {
      if (checkReady()) {
        if (checkTimer) clearTimeout(checkTimer);
        void runCheck();
      } else if (!offerCheck(step))
        view.state.note = {
          text: `The real check cannot be set up here: ${s.check.why ?? "its tools are missing"}.`,
          level: "error",
        };
      return true;
    }
    return false;
  };

  const onKey = (data: string, mode: string): boolean | "close" => {
    if (mode !== "picture") return false;
    const shift = (k: string) => matchesKey(data, `shift+${k}` as never);
    switch (step) {
      case "picture": {
        if (matchesKey(data, "f1")) return false;
        if (matchesKey(data, "escape")) {
          if (!work) return "close";
          step = "place";
          view.refresh();
          return true;
        }
        if (matchesKey(data, "enter")) {
          const r = resolveDroppedFile(input, { cwd: root });
          if (!r.ok) inputError = r.problem;
          else void loadPicture(r.path, undefined);
          return true;
        }
        if (data === "x" && input === "" && applied) {
          openReview(true);
          return true;
        }
        inputError = "";
        return typing(data) || true;
      }
      case "offer":
        if (data === "y" || matchesKey(data, "enter")) {
          void acceptOffer();
          return true;
        }
        if (data === "n" || matchesKey(data, "escape")) {
          s.check.offer?.decline();
          if (s.check.offer) s.check.offer.declined = true;
          step = offerFrom;
          view.refresh();
          return true;
        }
        return true;
      case "convert": {
        if (!work) return false;
        if (commonKey(data)) return true;
        const c = work.conversion;
        let next: Conversion | undefined;
        if (shift("left")) next = { ...c, threshold: Math.max(0, c.threshold - 10) };
        else if (shift("right")) next = { ...c, threshold: Math.min(255, c.threshold + 10) };
        else if (matchesKey(data, "left")) next = { ...c, threshold: Math.max(0, c.threshold - 1) };
        else if (matchesKey(data, "right"))
          next = { ...c, threshold: Math.min(255, c.threshold + 1) };
        else if (data === "n") next = { ...c, invert: !c.invert };
        else if (data === "t" && !c.pixel) {
          const st =
            ART_STYLES[(ART_STYLES.indexOf(styleOf(c)) + 1) % ART_STYLES.length] ?? "brightness";
          next = {
            ...c,
            style: st,
            dither: st === "shaded",
            threshold: startingThreshold(work.raster, st),
          };
        } else if (data === "d" && !c.pixel) {
          // d, dithering's key before styles, still switches to and from "shaded".
          const st = styleOf(c) === "shaded" ? "brightness" : "shaded";
          next = { ...c, style: st, dither: st === "shaded" };
        } else if (data === "k" && !c.pixel) next = { ...c, keepLines: !c.keepLines };
        else if ((data === "(" || data === ")") && !c.pixel) {
          const w = Math.max(
            LINE_WEIGHT_MIN,
            Math.min(LINE_WEIGHT_MAX, (c.weight ?? 0) + (data === ")" ? 1 : -1)),
          );
          next = { ...c, keepLines: true, weight: w };
        } else if (data === "P") return togglePixel();
        else if (data === "z") return switchSquare();
        else if (data === "]") next = squareStep(model() as ArtModel, 1);
        else if (data === "[") next = squareStep(model() as ArtModel, -1);
        else if (matchesKey(data, "enter")) {
          step = "place";
          showPicture = false;
          changed();
          return true;
        } else if (matchesKey(data, "escape")) {
          step = "picture";
          input = work.imagePath;
          return true;
        } else return false;
        work.conversion = next;
        changed();
        return true;
      }
      case "place": {
        if (!work) return false;
        if (matchesKey(data, "tab")) {
          panning = !panning;
          return true;
        }
        const m = () => model() as ArtModel;
        const set = (p: Placement & { fit: FitMode }): true => {
          if (work) {
            work.placement = p;
            changed();
          }
          return true;
        };
        if (panning) {
          if (matchesKey(data, "escape")) {
            panning = false;
            return true;
          }
          return false;
        }
        if (commonKey(data)) return true;
        const arrows: [string, number, number][] = [
          ["left", -1, 0],
          ["right", 1, 0],
          ["up", 0, 1],
          ["down", 0, -1],
        ];
        for (const [k, dx, dy] of arrows) {
          if (shift(k)) return set(movedBy(m(), dx * 10, dy * 10));
          if (matchesKey(data, k as never)) return set(movedBy(m(), dx, dy));
        }
        if (data === "]") return set(resized(m(), 1));
        if (data === "[") return set(resized(m(), -1));
        if (data === "}") return set(resized(m(), 10));
        if (data === "{") return set(resized(m(), -10));
        if (data === ".") return set(turned(m(), 1));
        if (data === ",") return set(turned(m(), -1));
        if (data === ">") return set(turned(m(), 15));
        if (data === "<") return set(turned(m(), -15));
        if (data === "m" && work.conversion.pixel) return set(mirrored(m()));
        if (data === "z") return switchSquare();
        if (data === "g") {
          const l = leastCleared(m());
          if (l.best < l.now) return set(l.placement);
          view.state.note = {
            text:
              l.now === 0
                ? "The power lines clear none of the picture here."
                : "No position nearby clears less of the picture at this size.",
            level: "info",
          };
          return true;
        }
        if (data === "p") {
          const mode2: FitMode = work.placement.fit === "gap" ? "whole" : "gap";
          const next = fitted({ ...m(), placement: { ...work.placement, fit: mode2 } }, mode2);
          if (
            work.conversion.pixel &&
            next.columns === work.placement.columns &&
            next.x === work.placement.x
          )
            view.state.note = {
              text: `Pixel art at one square per pixel does not fit ${mode2 === "gap" ? "the largest gap" : "the free space"} any larger or smaller than this: it stays as it is.`,
              level: "info",
            };
          return set(next);
        }
        if (data === "r") {
          const kind = work.kind ?? analysePicture(work.raster, fitsAtOne);
          work.conversion = startConversion(kind);
          return set(startPlacement(work.raster, work.conversion).placement);
        }
        if (data === "e") {
          const box = shapes?.box;
          exactForm = {
            field: "x",
            error: "",
            values: {
              x: box ? (box.x0 / 1000).toString() : "",
              y: box ? (box.y0 / 1000).toString() : "",
              width: box ? ((box.x1 - box.x0) / 1000).toString() : "",
              angle: String(work.placement.angle),
            },
          };
          step = "exact";
          return true;
        }
        if (data === "c" || matchesKey(data, "escape")) {
          step = "convert";
          showPicture = true;
          view.refresh();
          return true;
        }
        if (data === "x" && applied) {
          openReview(true);
          return true;
        }
        if (matchesKey(data, "enter")) {
          if (checkReady() && !(check.state === "done" && check.forKey === artKey(work))) {
            if (checkTimer) clearTimeout(checkTimer);
            void runCheck().then(() => {
              if (!closed && step === "place") {
                startApply();
                tui.requestRender();
              }
            });
            return true;
          }
          startApply();
          return true;
        }
        return false;
      }
      case "exact": {
        const f = exactForm;
        if (!f || !work) return true;
        if (matchesKey(data, "escape")) {
          step = "place";
          return true;
        }
        if (matchesKey(data, "tab") || matchesKey(data, "down")) {
          f.field = FIELDS[(FIELDS.indexOf(f.field) + 1) % FIELDS.length] as Field;
          return true;
        }
        if (matchesKey(data, "shift+tab") || matchesKey(data, "up")) {
          f.field = FIELDS[(FIELDS.indexOf(f.field) + FIELDS.length - 1) % FIELDS.length] as Field;
          return true;
        }
        if (matchesKey(data, "backspace")) {
          f.values[f.field] = f.values[f.field].slice(0, -1);
          return true;
        }
        if (matchesKey(data, "enter")) {
          const nums = Object.fromEntries(FIELDS.map((k) => [k, Number(f.values[k])])) as Record<
            Field,
            number
          >;
          const bad = FIELDS.find((k) => f.values[k].trim() === "" || !Number.isFinite(nums[k]));
          if (bad) {
            f.error = `${bad} must be a number`;
            return true;
          }
          if (nums.width <= 0) {
            f.error = "the width must be more than 0";
            return true;
          }
          work.placement = exact(model() as ArtModel, nums);
          step = "place";
          changed();
          return true;
        }
        if (/^[-0-9.]$/.test(data)) {
          f.values[f.field] += data;
          f.error = "";
        }
        return true;
      }
      case "reviewArt": {
        if (!work) return true;
        if (data === "v") {
          commonKey("b");
          return commonKey("v");
        }
        if (data === "y" || data === "n") {
          work.keepCopy = data === "y";
          saveDraftSoon();
          openReview(false);
          return true;
        }
        if (matchesKey(data, "escape")) {
          step = "place";
          view.refresh();
        }
        return true;
      }
      case "review": {
        const r = review;
        if (!r) return true;
        if (matchesKey(data, "escape")) {
          step = r.removal ? (work ? "place" : "picture") : "reviewArt";
          review = undefined;
          view.refresh();
          return true;
        }
        if (matchesKey(data, "up")) r.scroll = Math.max(0, r.scroll - 1);
        else if (matchesKey(data, "down")) r.scroll++;
        else if (matchesKey(data, "pageUp")) r.scroll = Math.max(0, r.scroll - 10);
        else if (matchesKey(data, "pageDown")) r.scroll += 10;
        else if (matchesKey(data, "enter")) writeReview();
        return true;
      }
      case "export":
        if (matchesKey(data, "enter")) void runExport();
        else if (matchesKey(data, "escape")) {
          message = {
            lines: [
              exportRemoves
                ? "Removed from the Magic cells; the exported files still hold the art. Run these from your project, then the precheck:"
                : "The art is not yet in the exported files. Run these from your project, then the precheck:",
              ...(s.exportCommands?.shown ?? []),
            ],
            level: "warning",
            after: exportRemoves ? "picture" : "place",
          };
          step = "message";
        }
        return true;
      case "message":
        if (data === "y" && message?.offerDocs) {
          message = { lines: ["Saving the picture…"], level: "info", after: "place" };
          void saveDocsPicture();
          return true;
        }
        if (matchesKey(data, "enter") || matchesKey(data, "escape")) {
          step = message?.after ?? "place";
          if (step === "place" && !work) step = "picture";
          message = undefined;
          view.refresh();
        }
        return true;
    }
    return false;
  };

  // ---- drawing -----------------------------------------------------------------------------------

  const extra = (): ChipExtra => {
    const k = ink();
    const rows: string[] = [];
    const pixel = Boolean(work?.conversion.pixel);
    const ready = work && shapes && status && placeStatus && survived;
    if (ready && work && shapes && placeStatus && survived && step === "convert") {
      rows.push(k.fg("text", conversionRow(work.conversion, s.pdk)));
      rows.push(survivalRow(survived, work.conversion, shapes.repaired.length, k, shapes.cleanup));
      rows.push(k.fg("muted", sizeRow(shapes, s.space)));
      rows.push(statusRow(placeStatus, work.placement.fit, k));
      rows.push(checkRow(check, k));
      rows.push(screenRow(screenPx, k));
    } else if (ready && work && shapes && placeStatus && survived && step === "reviewArt") {
      rows.push(
        k.fg(
          "accent",
          `This is what will be written: ${shapes.columns} × ${shapes.rows} squares, ${shapes.rects.length} rectangles on ${s.pdk.layer.name}.`,
        ),
      );
      rows.push(survivalRow(survived, work.conversion, shapes.repaired.length, k, shapes.cleanup));
      rows.push(
        k.fg(
          "text",
          "Keep a copy of the picture in the project? With a copy the art can be made again later; the repository is usually public. Without one, only its name and a fingerprint are recorded.",
        ),
      );
      rows.push(statusRow(placeStatus, work.placement.fit, k));
      rows.push(checkRow(check, k));
      rows.push(screenRow(screenPx, k));
    } else if (ready && work && shapes && placeStatus && survived && step !== "picture") {
      const mult = pixel ? pixelMultiple(model() as ArtModel, work.placement) : undefined;
      rows.push(k.fg("text", valuesRow(shapes, work.placement, mult)));
      rows.push(statusRow(placeStatus, work.placement.fit, k));
      rows.push(survivalRow(survived, work.conversion, shapes.repaired.length, k, shapes.cleanup));
      rows.push(powerRow(s.space?.keepoutKind, survived.power, least?.best, k));
      rows.push(checkRow(check, k));
      rows.push(screenRow(screenPx, k));
    } else {
      rows.push(k.fg("dim", s.space ? `Free space from ${s.space.source}.` : (s.spaceWhy ?? "")));
      rows.push(
        applied
          ? k.fg(
              "muted",
              `This project has art: ${applied.cell}, applied ${applied.applied.slice(0, 10)}.`,
            )
          : "",
      );
      rows.push(checkRow(check, k));
    }
    while (rows.length < ART_ROWS) rows.push("");
    const area = areaFor(step);
    const viewWord =
      showPicture || step === "reviewArt"
        ? "the picture"
        : artView === "dimmed"
          ? "art over the layout, dimmed"
          : artView === "full"
            ? "art over the layout"
            : "art alone";
    return {
      title: `Chip art · ${s.target.top}`,
      hint: [
        `${s.target.pdkName} · ${s.pdk.layer.name} · ${viewWord}`,
        `${s.target.pdkName} · ${s.pdk.layer.name}`,
        s.target.pdkName,
      ],
      rows: rows.slice(0, ART_ROWS),
      keys: artKeys(step, {
        panning,
        applied: Boolean(applied),
        pictures: s.pictures,
        pixel,
        offerDocs: Boolean(message?.offerDocs),
      }),
      ...(area ? { area } : {}),
      info: artInfo({
        pdk: s.pdk,
        pdkName: s.target.pdkName,
        kind: s.target.kind,
        checkImage: Boolean(s.check.image),
        ...(work ? { square: work.conversion.square } : {}),
        ...(work?.kind ? { picture: work.kind } : {}),
        view: artView,
      }),
    };
  };

  const areaFor = (st: ArtStep): ChipExtra["area"] => {
    if (st === "picture")
      return (w, h, k) =>
        scrolled(
          [
            k.fg("accent", "The picture"),
            ...fieldRows("Path", input, true, k, w),
            ...paragraphs(
              ["Type its path, or drop the file onto the terminal. PNG, JPEG or BMP."],
              k,
              w,
              "muted",
            ),
            ...(reading ? ["", k.fg("dim", "Reading the picture…")] : []),
            ...(inputError ? ["", ...paragraphs([inputError], k, w, "error")] : []),
            "",
            ...paragraphs(pictureAdvice(s.space, defaultConversion(s.pdk).square), k, w, "muted"),
            ...(applied
              ? [
                  "",
                  ...paragraphs(
                    [
                      `This project has art (${applied.cell}). Give its picture again to change it, or press x (with the path empty) to remove it.`,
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
    if (st === "offer" && s.check.offer) {
      const o = s.check.offer;
      return (w, h, k) =>
        scrolled(
          [
            k.fg("accent", o.title),
            "",
            ...paragraphs(o.text, k, w),
            "",
            k.fg("muted", "It will run these commands:"),
            ...o.commands.map((c) => k.fg("accent", `  $ ${c}`)),
            "",
            ...paragraphs(
              ["Not now keeps the instant check; R offers this again whenever you want it."],
              k,
              w,
              "muted",
            ),
          ],
          0,
          h,
          w,
          k,
        );
    }
    if (st === "exact" && exactForm) {
      const f = exactForm;
      const labels: Record<Field, string> = {
        x: "x, the left edge (µm)",
        y: "y, the bottom edge (µm)",
        width: work?.conversion.pixel
          ? "Width (µm): rounded to a whole multiple of the picture's pixels"
          : "Width (µm): the height follows the picture",
        angle: work?.conversion.pixel
          ? "Angle (degrees): rounded to a quarter turn"
          : "Angle (degrees, clockwise; negative is anticlockwise)",
      };
      return (w, h, k) => {
        const head = [
          k.fg("accent", "Exact values"),
          ...paragraphs(
            [`Positions snap to the ${s.gridNm / 1000} µm grid; the width becomes whole squares.`],
            k,
            w,
            "muted",
          ),
        ];
        const lines = [...head];
        let focus = 0;
        for (const fl of FIELDS) {
          lines.push("");
          if (f.field === fl) focus = lines.length + 1;
          lines.push(...fieldRows(labels[fl], f.values[fl], f.field === fl, k, w));
        }
        if (f.error) lines.push("", k.fg("error", f.error));
        const room = Math.max(1, h - 2);
        return scrolled(lines, Math.max(0, focus - room + 2), h, w, k);
      };
    }
    if (st === "review" && review) {
      const r = review;
      return (w, h, k) => {
        const lines = r.text.flatMap((l) => (l === "" ? [""] : [l]));
        r.scroll = Math.min(r.scroll, Math.max(0, lines.length - Math.max(1, h - 2)));
        return scrolled(
          [
            k.fg(
              "accent",
              r.removal ? "Remove the art: these changes" : "Apply the art: these changes",
            ),
            ...lines,
          ],
          r.scroll,
          h,
          w,
          k,
        );
      };
    }
    if (st === "export")
      return (w, h, k) =>
        scrolled(
          [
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
          0,
          h,
          w,
          k,
        );
    if (st === "message" && message) {
      const m = message;
      return (w, h, k) =>
        scrolled(
          paragraphs(
            m.lines,
            k,
            w,
            m.level === "error" ? "error" : m.level === "warning" ? "warning" : "text",
          ),
          0,
          h,
          w,
          k,
        );
    }
    if (!s.pictures && work && shapes)
      return (w, h, k) =>
        numbersArea(
          [
            "This terminal cannot show pictures, so the art is shown in numbers:",
            "",
            shapes
              ? valuesRow(shapes, work?.placement ?? { x: 0, y: 0, columns: 0, angle: 0 })
              : "",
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
    view.state.note = {
      text: `Saved ${relative(root, out)} (${r.px.width}×${r.px.height} px)`,
      level: "info",
    };
    tui.requestRender();
  };

  reopen();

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
    get artView() {
      return artView;
    },
    get showPicture() {
      return showPicture;
    },
    /** The picture the panel draws now (its spec), for tests. */
    compose,
    view,
    render(box: Size) {
      return view.render(box);
    },
    handleInput(data: string) {
      if (
        !s.pictures &&
        data === "s" &&
        step !== "picture" &&
        step !== "exact" &&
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
        else if (s.check.offer && !s.check.offer.declined && !offeredThisSession) offerCheck(step);
      }
    },
  };
}
