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
  gridSize,
  type NmBox,
  type Placement,
  type Raster,
} from "./convert.js";
import { type ArtPdk, maxSquare, minSquare, slotLimit } from "./rules.js";
import type { FitMode } from "./settings.js";
import { type FreeSpace, fitInside, largestGap, snapDown } from "./space.js";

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
  };
}

/** The squares of the art as it stands. */
export function shapesOf(m: ArtModel): ArtShapes {
  const limit = slotLimit(m.pdk);
  return convert(m.raster, m.conversion, m.placement, {
    keepouts: m.space?.keepouts ?? [],
    ...(limit !== undefined ? { slotLimit: limit } : {}),
  });
}

const sqNm = (c: Conversion) => Math.round(c.square * 1000);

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
  const rowsFor = (cols: number) => gridSize(m.raster, cols, angle).rows;
  const f = fitInside(rect, sqNm(m.conversion), m.gridNm, rowsFor);
  if (!f) return { ...m.placement, fit: mode };
  return {
    x: f.x / 1000,
    y: f.y / 1000,
    columns: Math.min(MAX_COLUMNS, f.columns),
    angle,
    fit: mode,
  };
}

/** The art's box in nm for a placement. */
export function placedBox(m: Pick<ArtModel, "raster" | "conversion">, p: Placement): NmBox {
  const { columns, rows } = gridSize(m.raster, p.columns, p.angle);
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
  const { columns, rows } = gridSize(m.raster, next.columns, next.angle);
  const s = sqNm(m.conversion);
  const x = snapDown(Math.round(cx - (columns * s) / 2), m.gridNm);
  const y = snapDown(Math.round(cy - (rows * s) / 2), m.gridNm);
  return { ...next, x: x / 1000, y: y / 1000, fit: m.placement.fit };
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
  const columns = Math.max(1, Math.min(MAX_COLUMNS, m.placement.columns + deltaColumns));
  return keepCentre(m, { columns, angle: m.placement.angle });
}

/** Turned by degrees clockwise (one degree a press, fifteen with shift), about the centre. */
export function turned(m: ArtModel, degrees: number): Placement & { fit: FitMode } {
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
  const columns =
    v.width === undefined
      ? m.placement.columns
      : Math.max(1, Math.min(MAX_COLUMNS, Math.floor((v.width * 1000) / s)));
  const x =
    v.x === undefined
      ? Math.round(m.placement.x * 1000)
      : snapDown(Math.round(v.x * 1000), m.gridNm);
  const y =
    v.y === undefined
      ? Math.round(m.placement.y * 1000)
      : snapDown(Math.round(v.y * 1000), m.gridNm);
  const angle = v.angle === undefined ? m.placement.angle : Math.round(v.angle * 10) / 10;
  return { x: x / 1000, y: y / 1000, columns, angle, fit: m.placement.fit };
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
