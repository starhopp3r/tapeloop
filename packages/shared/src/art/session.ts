/**
 * Placing art (ADR 0013): the first placement, fitting, moving, resizing and turning, as pure
 * functions of the settings. Positions snap to the grid the PDK allows (the top Magic cell's unit
 * for analog). Resizing changes how many squares there are, never a square's size; turning re-makes
 * the squares from the turned picture; both keep the art's centre where it was.
 */
import {
  type ArtShapes,
  type Conversion,
  convert,
  forbiddenSquares,
  gridSize,
  type NmBox,
  nativeSize,
  type Placement,
  pictureBits,
  type Raster,
} from "./convert.js";
import { type ArtPdk, maxSquare, minSquare, slotLimit, squareRules } from "./rules.js";
import type { FitMode } from "./settings.js";
import { type FreeSpace, fitInside, largestGap, snapDown, snapUp } from "./space.js";

export interface ArtModel {
  raster: Raster;
  conversion: Conversion;
  placement: Placement & { fit: FitMode };
  pdk: ArtPdk;
  /** Free space, when a harden (or export) gives it. */
  space?: FreeSpace;
  /** The tile's outline when free space is not known. */
  outline?: NmBox;
  /** The positions' grid in nm. */
  gridNm: number;
}

export const DEFAULT_THRESHOLD = 128;
export const MAX_COLUMNS = 2000;

export function defaultConversion(pdk: ArtPdk): Conversion {
  return {
    threshold: DEFAULT_THRESHOLD,
    invert: false,
    dither: false,
    square: minSquare(pdk).size,
    halftone: "clustered",
  };
}

/** The squares of the art as it stands. */
export function shapesOf(m: ArtModel): ArtShapes {
  const limit = slotLimit(m.pdk);
  return convert(m.raster, m.conversion, m.placement, {
    keepouts: m.space?.keepouts ?? [],
    ...(limit !== undefined ? { slotLimit: limit } : {}),
    rules: squareRules(m.pdk, m.conversion.square),
  });
}

const sqNm = (c: Conversion) => Math.round(c.square * 1000);

/** Pixel art's turned picture size, in picture pixels. */
function pixelTurned(m: Pick<ArtModel, "raster" | "conversion">, angle: number) {
  const n = nativeSize(m.raster, m.conversion);
  const quarter = ((Math.round(angle / 90) % 4) + 4) % 4;
  return quarter % 2 ? { width: n.height, height: n.width } : n;
}

/** Pixel art: the multiple (squares per picture pixel) of a placement. */
export function pixelMultiple(m: Pick<ArtModel, "raster" | "conversion">, p: Placement): number {
  return Math.max(1, Math.floor(p.columns / pixelTurned(m, p.angle).width));
}

/** The rectangle a fit mode fills: the largest unbroken gap, or the whole free space. */
export function fitRect(m: Pick<ArtModel, "space" | "outline">, mode: FitMode): NmBox | undefined {
  if (m.space) return mode === "gap" ? (largestGap(m.space) ?? m.space.room) : m.space.room;
  return m.outline;
}

/** The art fitted to a mode's rectangle, centred, at the current angle and squares. */
export function fitted(m: ArtModel, mode: FitMode): Placement & { fit: FitMode } {
  const rect = fitRect(m, mode);
  const angle = m.placement.angle;
  if (!rect) return { ...m.placement, fit: mode };
  if (m.conversion.pixel) {
    // Pixel art: the largest whole multiple that fits, centred.
    const t = pixelTurned(m, angle);
    const sq = sqNm(m.conversion);
    const mult = Math.floor(
      Math.min((rect.x1 - rect.x0) / (t.width * sq), (rect.y1 - rect.y0) / (t.height * sq)),
    );
    if (mult < 1) return { ...m.placement, angle, fit: mode };
    const w = t.width * mult * sq;
    const h = t.height * mult * sq;
    const x = snapDown(rect.x0 + Math.floor((rect.x1 - rect.x0 - w) / 2), m.gridNm);
    const y = snapDown(rect.y0 + Math.floor((rect.y1 - rect.y0 - h) / 2), m.gridNm);
    return {
      ...m.placement,
      x: Math.max(x, snapUp(rect.x0, m.gridNm)) / 1000,
      y: Math.max(y, snapUp(rect.y0, m.gridNm)) / 1000,
      columns: t.width * mult,
      angle,
      fit: mode,
    };
  }
  const rowsFor = (cols: number) => gridSize(m.raster, cols, angle).rows;
  const f = fitInside(rect, sqNm(m.conversion), m.gridNm, rowsFor);
  if (!f) return { ...m.placement, fit: mode };
  return {
    ...m.placement,
    x: f.x / 1000,
    y: f.y / 1000,
    columns: Math.min(MAX_COLUMNS, f.columns),
    angle,
    fit: mode,
  };
}

/**
 * The placement moved the least whole grid steps that put the art's box inside the free space (or
 * the tile's outline), keeping its size; fitted to the free space again when it is larger. Used
 * wherever the art starts or reopens, so it always starts inside (ADR 0013, Amendments, 2026-12-02):
 * art carried from an older free space, or from another square size, may lie a little outside it.
 */
export function keepInside(m: ArtModel): Placement & { fit: FitMode } {
  const room = m.space?.room ?? m.outline;
  if (!room) return m.placement;
  const b = placedBox(m, m.placement);
  const w = b.x1 - b.x0;
  const h = b.y1 - b.y0;
  if (w > room.x1 - room.x0 || h > room.y1 - room.y0) return fitted(m, "whole");
  let x = b.x0;
  let y = b.y0;
  if (x < room.x0) x = snapUp(room.x0, m.gridNm);
  else if (x + w > room.x1) x = snapDown(room.x1 - w, m.gridNm);
  if (y < room.y0) y = snapUp(room.y0, m.gridNm);
  else if (y + h > room.y1) y = snapDown(room.y1 - h, m.gridNm);
  if (x === b.x0 && y === b.y0) return m.placement;
  return { ...m.placement, x: x / 1000, y: y / 1000 };
}

/** The art's box in nm for a placement. */
export function placedBox(m: Pick<ArtModel, "raster" | "conversion">, p: Placement): NmBox {
  const { columns, rows } = m.conversion.pixel
    ? (() => {
        const t = pixelTurned(m, p.angle);
        const mult = pixelMultiple(m, p);
        return { columns: t.width * mult, rows: t.height * mult };
      })()
    : gridSize(m.raster, p.columns, p.angle);
  const s = sqNm(m.conversion);
  const x0 = Math.round(p.x * 1000);
  const y0 = Math.round(p.y * 1000);
  return { x0, y0, x1: x0 + columns * s, y1: y0 + rows * s };
}

/** A new placement with the same centre (snapped to the grid). */
function keepCentre(m: ArtModel, next: Omit<Placement, "x" | "y">): Placement & { fit: FitMode } {
  const old = placedBox(m, m.placement);
  const cx = (old.x0 + old.x1) / 2;
  const cy = (old.y0 + old.y1) / 2;
  const nb = placedBox(m, { ...next, x: 0, y: 0 });
  const x = snapDown(Math.round(cx - (nb.x1 - nb.x0) / 2), m.gridNm);
  const y = snapDown(Math.round(cy - (nb.y1 - nb.y0) / 2), m.gridNm);
  return {
    ...(m.placement.mirror ? { mirror: true } : {}),
    ...next,
    x: x / 1000,
    y: y / 1000,
    fit: m.placement.fit,
  };
}

/** Moves by whole squares (one square a key press, ten with shift). */
export function moved(
  m: ArtModel,
  dxSquares: number,
  dySquares: number,
): Placement & { fit: FitMode } {
  const s = sqNm(m.conversion);
  const x = Math.round(m.placement.x * 1000) + dxSquares * s;
  const y = Math.round(m.placement.y * 1000) + dySquares * s;
  return { ...m.placement, x: x / 1000, y: y / 1000 };
}

/** More or fewer columns, keeping the picture's proportions and its centre. */
export function resized(m: ArtModel, deltaColumns: number): Placement & { fit: FitMode } {
  if (m.conversion.pixel) {
    // Pixel art: whole multiples only; any step is one multiple.
    const t = pixelTurned(m, m.placement.angle);
    const mult = Math.max(1, pixelMultiple(m, m.placement) + Math.sign(deltaColumns));
    return keepCentre(m, { columns: t.width * mult, angle: m.placement.angle });
  }
  const columns = Math.max(1, Math.min(MAX_COLUMNS, m.placement.columns + deltaColumns));
  return keepCentre(m, { columns, angle: m.placement.angle });
}

/** Mirrored left to right (pixel art), in place. */
export function mirrored(m: ArtModel): Placement & { fit: FitMode } {
  return { ...m.placement, mirror: !m.placement.mirror };
}

/** Turned by degrees clockwise (one degree a press, fifteen with shift), about the centre. */
export function turned(m: ArtModel, degrees: number): Placement & { fit: FitMode } {
  if (m.conversion.pixel) {
    // Pixel art: quarter turns only, keeping the multiple.
    const mult = pixelMultiple(m, m.placement);
    const q = (((Math.round(m.placement.angle / 90) + Math.sign(degrees)) % 4) + 4) % 4;
    const deg = q * 90 > 180 ? q * 90 - 360 : q * 90;
    return keepCentre(m, { columns: pixelTurned(m, deg).width * mult, angle: deg });
  }
  let angle = (m.placement.angle + degrees) % 360;
  if (angle > 180) angle -= 360;
  if (angle <= -180) angle += 360;
  return keepCentre(m, { columns: m.placement.columns, angle: Math.round(angle * 10) / 10 });
}

/** Exact values typed by the person: lower-left corner and width in µm, angle in degrees clockwise. */
export function exact(
  m: ArtModel,
  v: { x?: number; y?: number; width?: number; angle?: number },
): Placement & { fit: FitMode } {
  const s = sqNm(m.conversion);
  let columns =
    v.width === undefined
      ? m.placement.columns
      : Math.max(1, Math.min(MAX_COLUMNS, Math.floor((v.width * 1000) / s)));
  let angleIn = v.angle;
  if (m.conversion.pixel) {
    // Pixel art: the nearest quarter turn, and the width to a whole multiple (at least one).
    if (angleIn !== undefined) {
      const q = ((Math.round(angleIn / 90) % 4) + 4) % 4;
      angleIn = q * 90 > 180 ? q * 90 - 360 : q * 90;
    }
    const tw = pixelTurned(m, angleIn ?? m.placement.angle).width;
    columns = tw * Math.max(1, Math.round(columns / tw));
  }
  const x =
    v.x === undefined
      ? Math.round(m.placement.x * 1000)
      : snapDown(Math.round(v.x * 1000), m.gridNm);
  const y =
    v.y === undefined
      ? Math.round(m.placement.y * 1000)
      : snapDown(Math.round(v.y * 1000), m.gridNm);
  const angle = angleIn === undefined ? m.placement.angle : Math.round(angleIn * 10) / 10;
  return {
    ...(m.placement.mirror ? { mirror: true } : {}),
    x: x / 1000,
    y: y / 1000,
    columns,
    angle,
    fit: m.placement.fit,
  };
}

/**
 * The art at another square size, keeping its physical width and centre (`z`, ADR 0013,
 * Amendments, 2026-11-30, smaller squares). Pixel art keeps whole multiples: the multiple nearest the old width.
 */
export function withSquare(
  m: ArtModel,
  square: number,
): { conversion: Conversion; placement: Placement & { fit: FitMode } } {
  const conversion = { ...m.conversion, square };
  const old = placedBox(m, m.placement);
  const widthNm = old.x1 - old.x0;
  const next: ArtModel = { ...m, conversion };
  let columns: number;
  if (m.conversion.pixel) {
    const tw = pixelTurned(m, m.placement.angle).width;
    columns = tw * Math.max(1, Math.round(widthNm / (tw * sqNm(conversion))));
  } else columns = Math.max(1, Math.min(MAX_COLUMNS, Math.round(widthNm / sqNm(conversion))));
  const cx = (old.x0 + old.x1) / 2;
  const cy = (old.y0 + old.y1) / 2;
  const nb = placedBox(next, { ...m.placement, columns, x: 0, y: 0 });
  return {
    conversion,
    placement: {
      ...m.placement,
      columns,
      x: snapDown(Math.round(cx - (nb.x1 - nb.x0) / 2), m.gridNm) / 1000,
      y: snapDown(Math.round(cy - (nb.y1 - nb.y0) / 2), m.gridNm) / 1000,
    },
  };
}

/** Pixel art at a given multiple, centred in a fit mode's rectangle (or where it is, without one). */
export function atMultiple(
  m: ArtModel,
  multiple: number,
  mode: FitMode,
): Placement & { fit: FitMode } {
  const t = pixelTurned(m, m.placement.angle);
  const rect = fitRect(m, mode);
  const sq = sqNm(m.conversion);
  const w = t.width * multiple * sq;
  const h = t.height * multiple * sq;
  if (!rect) return { ...m.placement, columns: t.width * multiple, fit: mode };
  const x = snapDown(rect.x0 + Math.floor((rect.x1 - rect.x0 - w) / 2), m.gridNm);
  const y = snapDown(rect.y0 + Math.floor((rect.y1 - rect.y0 - h) / 2), m.gridNm);
  return {
    ...m.placement,
    x: Math.max(x, snapUp(rect.x0, m.gridNm)) / 1000,
    y: Math.max(y, snapUp(rect.y0, m.gridNm)) / 1000,
    columns: t.width * multiple,
    fit: mode,
  };
}

/** Whether pixel art fits a fit mode's rectangle at a multiple. */
export function fitsAtMultiple(m: ArtModel, multiple: number, mode: FitMode): boolean {
  const t = pixelTurned(m, m.placement.angle);
  const rect = fitRect(m, mode);
  if (!rect) return true;
  const sq = sqNm(m.conversion);
  return (
    t.width * multiple * sq <= rect.x1 - rect.x0 && t.height * multiple * sq <= rect.y1 - rect.y0
  );
}

/**
 * Pixel art's first size (ADR 0013, Amendments, 2026-11-30, smaller squares): one square per pixel when the drawing
 * is already legal there, so the clean-up changes nothing (an artist's two-pixel strokes); otherwise
 * two squares per pixel, which keeps every pixel, and `changedAtOne` says how many pixels one per
 * pixel would change. When two does not fit, one, with the changes shown.
 */
export function pixelStart(m: ArtModel): {
  multiple: number;
  placement: Placement & { fit: FitMode };
  changedAtOne: number;
} {
  const one = atMultiple(m, 1, "whole");
  const s = shapesOf({ ...m, placement: one });
  const changedAtOne = s.cleanup ? s.cleanup.added.length + s.cleanup.removed.length : 0;
  if (changedAtOne === 0 || !fitsAtMultiple(m, 2, "whole"))
    return { multiple: 1, placement: one, changedAtOne };
  return { multiple: 2, placement: atMultiple(m, 2, "whole"), changedAtOne };
}

/** A larger or smaller square, never below the rules' smallest, in grid steps. */
export function squareStep(
  m: Pick<ArtModel, "conversion" | "pdk" | "gridNm">,
  steps: number,
): Conversion {
  const min = Math.round(minSquare(m.pdk).size * 1000);
  const max = Math.round(maxSquare(m.pdk) * 1000);
  const step = Math.max(m.gridNm, 10);
  const next = Math.min(max, Math.max(min, sqNm(m.conversion) + steps * step));
  return { ...m.conversion, square: Math.ceil(next / m.gridNm) * (m.gridNm / 1000) };
}

/**
 * Where the power lines (or, on analog, the layout's own metal) clear the least of the picture: the
 * art at its size and angle, moved through the free space in whole squares; of the positions that
 * clear the least, the nearest. Returns the share cleared now and there, and that placement.
 */
export function leastCleared(m: ArtModel): {
  now: number;
  best: number;
  placement: Placement & { fit: FitMode };
} {
  const space = m.space;
  const share = (cleared: number, wanted: number) => (wanted > 0 ? cleared / wanted : 0);
  const { bits, columns: cols, rows } = pictureBits(m.raster, m.conversion, m.placement);
  const wanted = bits.reduce((n, b) => n + b, 0);
  const s = sqNm(m.conversion);
  const box0 = placedBox(m, m.placement);
  const costAt = (x0: number, y0: number) => {
    const f = forbiddenSquares(
      { x0, y0, x1: x0 + cols * s, y1: y0 + rows * s },
      cols,
      rows,
      s,
      space?.keepouts ?? [],
    );
    let n = 0;
    for (let k = 0; k < bits.length; k++) if (bits[k] && f[k]) n++;
    return n;
  };
  const nowCleared = costAt(box0.x0, box0.y0);
  const now = share(nowCleared, wanted);
  if (!space || wanted === 0 || nowCleared === 0) return { now, best: now, placement: m.placement };
  const room = space.room;
  const w = cols * s;
  const h = rows * s;
  // Whole squares from where the art is, every position that keeps it in the room; at most about
  // 120 positions a direction (larger steps beyond), so a layout with many shapes stays quick.
  const range = (from: number, lo: number, hi: number): number[] => {
    const out: number[] = [];
    const n = Math.floor((hi - lo) / s);
    const step = Math.max(1, Math.ceil(n / 120));
    for (let i = -Math.floor((from - lo) / s); from + i * s <= hi; i += step)
      if (from + i * s >= lo) out.push(from + i * s);
    return out.length > 0 ? out : [from];
  };
  const xs = range(box0.x0, room.x0, room.x1 - w);
  // Digital power stripes' corridors run the die's full height: only across matters there.
  const ys = space.keepoutKind === "power" ? [box0.y0] : range(box0.y0, room.y0, room.y1 - h);
  let best = nowCleared;
  let at = { x: box0.x0, y: box0.y0 };
  let dist = 0;
  for (const x of xs)
    for (const y of ys) {
      const c = costAt(x, y);
      const d = Math.hypot(x - box0.x0, y - box0.y0);
      if (c < best || (c === best && d < dist)) {
        best = c;
        at = { x, y };
        dist = d;
      }
    }
  return {
    now,
    best: share(best, wanted),
    placement: {
      ...m.placement,
      x: snapDown(at.x, m.gridNm) / 1000,
      y: snapDown(at.y, m.gridNm) / 1000,
    },
  };
}
