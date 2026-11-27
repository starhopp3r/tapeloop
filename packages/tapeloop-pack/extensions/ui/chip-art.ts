// /chip-art's panel (ADR 0013): /view-chip's picture (chip-view.ts) with the art drawn over the
// layout, and four steps: the picture, its conversion to squares, placing it, and applying it.
//
// While a key is held, each step draws a quick frame: the art's squares painted onto the last
// picture KLayout rendered without the art. Once the keys stop, KLayout renders the sharp picture
// with the art. Both are placed as one image in the same drawing area, so nothing flashes and no
// fragment of an earlier frame stays. The real check runs when the art stops changing.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join, relative } from "node:path";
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
  type ArtTarget,
  applyPlan,
  artGds,
  type Conversion,
  checkArt,
  clearDraft,
  type Decoded,
  decodePng,
  defaultConversion,
  describePlan,
  encodePng,
  exact,
  type FitMode,
  fitted,
  keptImagePath,
  moved as movedBy,
  type NmBox,
  type Placement,
  planApply,
  planRemove,
  type Raster,
  type Rgba,
  type Runner,
  resized,
  resolveDroppedFile,
  runRealCheck,
  shapesOf,
  squareStep,
  turned,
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
  scrolled,
  statusRow,
  valuesRow,
} from "./chip-art-panel.ts";
import type { ChipExtra } from "./chip-panel.ts";
import { type ChipViewSession, chipViewComponent, type TuiLike } from "./chip-view.ts";
import type { Ink } from "./ink.ts";
import type { Size } from "./panel-host.ts";

/** How long the keys must be still before the sharp picture is rendered. */
export const ART_SETTLE_MS = 150;
/** How long the art must be still before the real check runs. */
export const CHECK_SETTLE_MS = 1200;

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
  check: { image?: string; pdkRoot?: string; why?: string };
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
}

export function artKey(w: Pick<ArtWork, "sha256" | "conversion" | "placement">): string {
  return JSON.stringify([w.sha256, w.conversion, w.placement]);
}

type Field = "x" | "y" | "width" | "angle";
const FIELDS: Field[] = ["x", "y", "width", "angle"];

/** The art panel's component, inside the panel host. */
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
  let applied = s.applied;
  let input = "";
  let inputError = "";
  let reading = false;
  let panning = false;
  let review: { plan: ArtPlan; removal: boolean; text: string[]; scroll: number } | undefined;
  let message: { lines: string[]; level: "info" | "warning" | "error"; after: ArtStep } | undefined;
  let exactForm: { values: Record<Field, string>; field: Field; error: string } | undefined;
  let check: {
    state: "absent" | "pdk" | "idle" | "running" | "done" | "stale";
    result?: ArtCheckResult;
    forKey?: string;
    why?: string;
  } = !s.check.image
    ? { state: "absent", ...(s.check.why ? { why: s.check.why } : {}) }
    : !s.check.pdkRoot
      ? { state: "pdk", ...(s.check.why ? { why: s.check.why } : {}) }
      : { state: "idle" };
  let settleTimer: NodeJS.Timeout | undefined;
  let checkTimer: NodeJS.Timeout | undefined;
  let draftTimer: NodeJS.Timeout | undefined;
  let closed = false;
  /** The picture without the art, for quick frames. */
  let bg: { key: string; img: Rgba; box: NmBox; scaleNm: number; height: number } | undefined;
  let bgPending = false;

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

  const recompute = () => {
    const m = model();
    if (!m) {
      shapes = undefined;
      status = undefined;
      return;
    }
    shapes = shapesOf(m);
    status = checkArt(shapes, s.pdk, s.space, s.gridNm);
    if (check.state === "done" && check.forKey !== artKey(m as unknown as ArtWork))
      check = { state: "stale" };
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

  const overlayRequest = (withArt: boolean) => {
    const toUm = (b: NmBox): [number, number, number, number] => [
      b.x0 / 1000,
      b.y0 / 1000,
      b.x1 / 1000,
      b.y1 / 1000,
    ];
    const die = s.space?.die ?? s.outline;
    const clip = (b: NmBox): NmBox | undefined => {
      if (!die) return b;
      const c = {
        x0: Math.max(b.x0, die.x0),
        y0: Math.max(b.y0, die.y0),
        x1: Math.min(b.x1, die.x1),
        y1: Math.min(b.y1, die.y1),
      };
      return c.x1 > c.x0 && c.y1 > c.y0 ? c : undefined;
    };
    const corridors =
      s.space?.keepoutKind === "power"
        ? s.space.keepouts.flatMap((k) => (clip(k) ? [toUm(clip(k) as NmBox)] : []))
        : [];
    return {
      layer: s.pdk.layer.gds,
      rects: withArt && shapes ? shapes.rects.map(toUm) : [],
      corridors,
      outline: !s.space && s.outline ? [toUm(s.outline)] : [],
      room: s.space ? [toUm(s.space.room)] : [],
    };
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
      key: () => (work && step !== "picture" ? artKey(work) : "no-art"),
      prepare: async () => {
        await s.server.overlay(overlayRequest(step !== "picture"));
      },
      extra: () => extra(),
      onKey: (data, mode) => onKey(data, mode),
    },
  );

  const hiddenKey = () => [...view.state.hidden].sort().join(",");

  /** Renders the layout without the art, once per view, for quick frames. */
  const ensureBackground = () => {
    if (!s.pictures || bgPending || closed) return;
    const r = view.region();
    const key = JSON.stringify([r.box, r.px, hiddenKey()]);
    if (bg?.key === key) return;
    bgPending = true;
    const dir = join(root, ".tapeloop", "views", "cache");
    mkdirSync(dir, { recursive: true });
    const out = join(dir, "chip-art-background.png");
    const hidden = s.opened.layers
      .filter((l) => view.state.hidden.has(`${l.layer}/${l.datatype}`))
      .map((l) => l.index);
    void view
      .exclusive(async () => {
        await s.server.overlay(overlayRequest(false));
        await s.server.render({ box: r.box, ...r.px, hidden, out });
      })
      .then(() => {
        if (closed) return;
        const img = decodePng(readFileSync(out));
        bg = {
          key,
          img,
          box: {
            x0: r.box.left * 1000,
            y0: r.box.bottom * 1000,
            x1: r.box.right * 1000,
            y1: r.box.top * 1000,
          },
          scaleNm: r.view.scale * 1000,
          height: img.height,
        };
      })
      .catch(() => undefined)
      .finally(() => {
        bgPending = false;
      });
  };

  /** The art layer's colour in the PDK's layer file, for quick frames. */
  const artColour = (() => {
    const l = s.opened.layers.find(
      (x) => x.layer === s.pdk.layer.gds[0] && x.datatype === s.pdk.layer.gds[1],
    );
    const n = Number.parseInt((l?.fill ?? "#ffd34d").replace("#", ""), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255] as const;
  })();

  /** Paints the art's squares onto the background and shows that now. */
  const quickFrame = () => {
    if (!s.pictures || !shapes) return;
    const r = view.region();
    const key = JSON.stringify([r.box, r.px, hiddenKey()]);
    if (!bg || bg.key !== key) {
      ensureBackground();
      return;
    }
    const img: Rgba = {
      width: bg.img.width,
      height: bg.img.height,
      data: Uint8Array.from(bg.img.data),
    };
    const [cr, cg, cb] = artColour;
    for (const rect of shapes.rects) {
      const x0 = Math.max(0, Math.floor((rect.x0 - bg.box.x0) / bg.scaleNm));
      const x1 = Math.min(img.width, Math.ceil((rect.x1 - bg.box.x0) / bg.scaleNm));
      const y0 = Math.max(0, Math.floor((bg.box.y1 - rect.y1) / bg.scaleNm));
      const y1 = Math.min(img.height, Math.ceil((bg.box.y1 - rect.y0) / bg.scaleNm));
      for (let y = y0; y < y1; y++)
        for (let x = x0; x < x1; x++) {
          const o = (y * img.width + x) * 4;
          img.data[o] = (cr * 3 + (img.data[o] ?? 0)) >> 2;
          img.data[o + 1] = (cg * 3 + (img.data[o + 1] ?? 0)) >> 2;
          img.data[o + 2] = (cb * 3 + (img.data[o + 2] ?? 0)) >> 2;
          img.data[o + 3] = 255;
        }
    }
    view.showFrame(encodePng(img));
  };

  /** After a change of the art: the quick frame now, the sharp picture and the real check later. */
  const changed = () => {
    recompute();
    saveDraftSoon();
    quickFrame();
    if (settleTimer) clearTimeout(settleTimer);
    settleTimer = setTimeout(() => {
      settleTimer = undefined;
      view.refresh();
      ensureBackground();
    }, ART_SETTLE_MS);
    settleTimer.unref?.();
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
    tui.requestRender();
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
    if (closed) return result;
    check =
      work && artKey(work) === key ? { state: "done", result, forKey: key } : { state: "stale" };
    tui.requestRender();
    return result;
  };

  const scheduleCheck = () => {
    if (!s.check.image || !s.check.pdkRoot) return;
    if (checkTimer) clearTimeout(checkTimer);
    if (check.state !== "running") check = { state: "idle" };
    checkTimer = setTimeout(() => {
      checkTimer = undefined;
      if (step === "convert" || step === "place") void runCheck();
    }, CHECK_SETTLE_MS);
    checkTimer.unref?.();
  };

  // ---- steps ------------------------------------------------------------------------------------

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
    const conversion = settings?.conversion ?? defaultConversion(s.pdk);
    work = {
      imagePath: path,
      imageName: basename(path),
      sha256: d.sha256,
      keepCopy: keepCopy ?? false,
      raster: d.raster,
      conversion,
      placement: settings?.placement ?? { x: 0, y: 0, columns: 1, angle: 0, fit: "gap" },
    };
    if (!settings) {
      const m = model() as ArtModel;
      work.placement = fitted(m, "gap");
    }
    inputError = "";
    step = keepCopy === undefined ? "keep" : "place";
    changed();
  };

  /** The art as it was left: decoded by the command before the panel opened. */
  const reopen = () => {
    if (s.initial) {
      work = s.initial;
      input = work.imagePath;
      step = "place";
      recompute();
      return;
    }
    if (applied)
      inputError =
        s.initialWhy ??
        `The art's picture (${applied.image.name}) is not in the project and not where it was on this computer: give it again to change the art, or press x to remove it.`;
  };

  const openReview = (removal: boolean) => {
    if (removal) {
      if (!applied) return;
      const plan = planRemove({ root }, applied);
      review = { plan, removal, text: diffLines(describePlan(plan), ink()), scroll: 0 };
      step = "review";
      return;
    }
    if (!work || !shapes || !status) return;
    if (!status.legal) {
      message = { lines: [`Nothing is written: ${status.line}`], level: "error", after: "place" };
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

  const removalWords = (removal: boolean) =>
    removal ? "Removing the art changes" : "Applying the art writes";
  const checkWords = () =>
    check.state === "done" && check.result?.clean
      ? check.result.line
      : check.state === "absent" || check.state === "pdk"
        ? "The real check has not run (its tools are not installed): the instant check passed; the harden and CI are the judges."
        : "The real check has not finished for this art: the instant check passed; the harden and CI are the judges.";

  /** The export offer follows a removal: the exported files still hold the art. */
  let exportRemoves = false;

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
            s.target.kind === "digital"
              ? "The harden's evidence is now stale, as after any design change. Next: harden, then the gate-level test, then the precheck (CI runs it when you push)."
              : "The art is not yet in the exported files: export the layout from Magic (gds/ and lef/), then the precheck.",
            "Nothing was committed.",
          ],
          level: "info",
          after: "place",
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

  const onKey = (data: string, mode: string): boolean | "close" => {
    if (mode !== "picture") return false;
    const shift = (k: string) => matchesKey(data, `shift+${k}` as never);
    switch (step) {
      case "picture": {
        if (matchesKey(data, "f1")) return false;
        if (matchesKey(data, "escape")) {
          if (!work) return "close";
          step = "place";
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
      case "keep":
        if (data === "y" || data === "n") {
          if (work) work.keepCopy = data === "y";
          step = "convert";
          saveDraftSoon();
          return true;
        }
        if (matchesKey(data, "escape")) step = "picture";
        return true;
      case "convert": {
        if (!work) return false;
        const c = work.conversion;
        let next: Conversion | undefined;
        if (shift("left")) next = { ...c, threshold: Math.max(0, c.threshold - 10) };
        else if (shift("right")) next = { ...c, threshold: Math.min(255, c.threshold + 10) };
        else if (matchesKey(data, "left")) next = { ...c, threshold: Math.max(0, c.threshold - 1) };
        else if (matchesKey(data, "right"))
          next = { ...c, threshold: Math.min(255, c.threshold + 1) };
        else if (data === "n") next = { ...c, invert: !c.invert };
        else if (data === "d") next = { ...c, dither: !c.dither };
        else if (data === "]") next = squareStep(model() as ArtModel, 1);
        else if (data === "[") next = squareStep(model() as ArtModel, -1);
        else if (matchesKey(data, "enter")) {
          step = "place";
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
        if (data === "p") {
          const mode2: FitMode = work.placement.fit === "gap" ? "whole" : "gap";
          return set(fitted({ ...m(), placement: { ...work.placement, fit: mode2 } }, mode2));
        }
        if (data === "r") {
          work.conversion = defaultConversion(s.pdk);
          return set(
            fitted(
              {
                ...m(),
                conversion: work.conversion,
                placement: { ...work.placement, angle: 0, fit: "gap" },
              },
              "gap",
            ),
          );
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
          return true;
        }
        if (data === "x" && applied) {
          openReview(true);
          return true;
        }
        if (matchesKey(data, "enter")) {
          if (
            s.check.image &&
            s.check.pdkRoot &&
            !(check.state === "done" && check.forKey === artKey(work))
          ) {
            void runCheck().then(() => {
              if (!closed && step === "place") {
                openReview(false);
                tui.requestRender();
              }
            });
            return true;
          }
          openReview(false);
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
      case "review": {
        const r = review;
        if (!r) return true;
        if (matchesKey(data, "escape")) {
          step = r.removal && !work ? "picture" : "place";
          review = undefined;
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
        if (matchesKey(data, "enter") || matchesKey(data, "escape")) {
          step = message?.after ?? "place";
          if (step === "place" && !work) step = "picture";
          message = undefined;
        }
        return true;
    }
    return false;
  };

  // ---- drawing -----------------------------------------------------------------------------------

  const info = artInfo({
    pdk: s.pdk,
    pdkName: s.target.pdkName,
    kind: s.target.kind,
    checkImage: Boolean(s.check.image),
  });

  const extra = (): ChipExtra => {
    const k = ink();
    const rows: string[] = [];
    if (work && shapes && status && step !== "picture" && step !== "keep") {
      rows.push(
        k.fg(
          "text",
          step === "convert"
            ? conversionRow(work.conversion, s.pdk)
            : valuesRow(shapes, work.placement),
        ),
      );
      rows.push(statusRow(status, work.placement.fit, k));
      rows.push(
        status.densityNote && step === "convert"
          ? k.fg("warning", status.densityNote)
          : checkRow(check, k),
      );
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
    return {
      title: `Chip art · ${s.target.top}`,
      hint: [`${s.target.pdkName} · ${s.pdk.layer.name}`, s.target.pdkName],
      rows: rows.slice(0, ART_ROWS),
      keys: artKeys(step, { panning, applied: Boolean(applied), pictures: s.pictures }),
      ...(area ? { area } : {}),
      info,
    };
  };

  const areaFor = (st: ArtStep): ChipExtra["area"] => {
    if (st === "picture")
      return (w, h, k) =>
        scrolled(
          [
            k.fg("accent", "The picture"),
            ...paragraphs(
              ["Type its path, or drop the file onto the terminal. PNG, JPEG or BMP."],
              k,
              w,
              "muted",
            ),
            "",
            ...fieldRows("Path", input, true, k, w),
            ...(reading ? ["", k.fg("dim", "Reading the picture…")] : []),
            ...(inputError ? ["", ...paragraphs([inputError], k, w, "error")] : []),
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
    if (st === "keep")
      return (w, h, k) =>
        scrolled(
          [
            k.fg("accent", "Keep a copy of the picture in the project?"),
            "",
            ...paragraphs(
              [
                "With a copy in the project, the art can be made again later, here or on another computer.",
                "The project's repository is usually public: the picture will be in it for anyone to see. Without a copy, only its name and a fingerprint are recorded.",
              ],
              k,
              w,
            ),
          ],
          0,
          h,
          w,
          k,
        );
    if (st === "exact" && exactForm) {
      const f = exactForm;
      const labels: Record<Field, string> = {
        x: "x, the left edge (µm)",
        y: "y, the bottom edge (µm)",
        width: "Width (µm): the height follows the picture",
        angle: "Angle (degrees, clockwise; negative is anticlockwise)",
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
    for (const t of [settleTimer, checkTimer]) if (t) clearTimeout(t);
    if (draftTimer) {
      clearTimeout(draftTimer);
      saveDraft();
    }
  };

  const saveNumbers = async () => {
    const dir = join(root, ".tapeloop", "views", "saved");
    mkdirSync(dir, { recursive: true });
    const p = (n: number) => String(n).padStart(2, "0");
    const d = now();
    const out = join(
      dir,
      `${s.target.top}-art-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.png`,
    );
    const r = await view.renderTo(out);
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
    get check() {
      return check;
    },
    view,
    render(box: Size) {
      const rows = view.render(box);
      // Once the sharp picture is idle, the picture without the art is made ready for quick frames.
      if (work && (step === "place" || step === "convert") && !view.state.rendering)
        ensureBackground();
      return rows;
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
    /** For tests: a full settle, the sharp picture and the check now. */
    async settleNow() {
      if (settleTimer) {
        clearTimeout(settleTimer);
        settleTimer = undefined;
        view.refresh();
      }
      if (checkTimer) {
        clearTimeout(checkTimer);
        checkTimer = undefined;
        await runCheck();
      }
    },
  };
}
