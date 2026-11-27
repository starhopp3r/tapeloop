/**
 * The arithmetic of /view-chip (ADR 0012): which region of the layout a picture shows, at what
 * scale, and how zooming and panning move it.
 *
 * A view is a centre in micrometres and a scale in micrometres per pixel, the same horizontally and
 * vertically, so a picture is never stretched. The region a picture shows is its pixel size times
 * the scale, around the centre. Zoom steps are powers of √2 from the scale that fits the whole die,
 * and the centre lies on that scale's pixel grid, so the same view always asks the renderer for the
 * same region (the cache key) and a pan moves the picture by whole pixels.
 */

/** A rectangle in micrometres, GDS orientation (y grows upwards). */
export interface Box {
  left: number;
  bottom: number;
  right: number;
  top: number;
}

/** The picture's size in pixels. */
export interface PixelSize {
  width: number;
  height: number;
}

export interface View {
  /** Zoom level: 0 fits the die, each step is √2 closer. */
  level: number;
  /** The centre in pixels of this level's grid, counted from the die's lower-left corner. */
  cx: number;
  cy: number;
}

/** Most zoom steps in from the fitted view (√2 each): 2^20 times closer. */
export const MAX_LEVEL = 40;
/** Steps out from the fitted view: the die at half its fitted size, never smaller. */
export const MIN_LEVEL = -2;
/** Blank space around the die in the fitted view, as a share of the picture on each side. */
export const FIT_MARGIN = 0.02;

export const boxWidth = (b: Box) => b.right - b.left;
export const boxHeight = (b: Box) => b.top - b.bottom;

/** Micrometres per pixel that fit the die in the picture with FIT_MARGIN around it. */
export function fitScale(die: Box, size: PixelSize): number {
  const w = Math.max(1, size.width) * (1 - 2 * FIT_MARGIN);
  const h = Math.max(1, size.height) * (1 - 2 * FIT_MARGIN);
  const s = Math.max(boxWidth(die) / w, boxHeight(die) / h);
  return s > 0 && Number.isFinite(s) ? s : 1;
}

/** Micrometres per pixel at a level. */
export function scaleAt(die: Box, size: PixelSize, level: number): number {
  return fitScale(die, size) / 2 ** (level / 2);
}

/** The view that shows the whole die, centred. */
export function fitView(die: Box, size: PixelSize): View {
  const s = scaleAt(die, size, 0);
  return {
    level: 0,
    cx: Math.round(boxWidth(die) / 2 / s),
    cy: Math.round(boxHeight(die) / 2 / s),
  };
}

/** The centre in micrometres. */
export function centre(die: Box, size: PixelSize, view: View): { x: number; y: number } {
  const s = scaleAt(die, size, view.level);
  return { x: die.left + view.cx * s, y: die.bottom + view.cy * s };
}

/**
 * The region the picture shows: exactly `size.width × scale` by `size.height × scale` micrometres,
 * so a pixel is a square of `scale` micrometres. Its edges lie on the level's pixel grid from the
 * die's lower-left corner (KLayout snaps a region to whole pixels, so an edge between two would move
 * by half a pixel); with an odd pixel count the centre is half a pixel right of or above the middle.
 */
export function regionOf(die: Box, size: PixelSize, view: View): Box {
  const s = scaleAt(die, size, view.level);
  const left = die.left + (view.cx - Math.floor(size.width / 2)) * s;
  const bottom = die.bottom + (view.cy - Math.floor(size.height / 2)) * s;
  return { left, bottom, right: left + size.width * s, top: bottom + size.height * s };
}

/** Keeps the centre over the die, on the level's pixel grid. */
function clampCentre(die: Box, size: PixelSize, view: View): View {
  const s = scaleAt(die, size, view.level);
  const maxX = Math.round(boxWidth(die) / s);
  const maxY = Math.round(boxHeight(die) / s);
  return {
    level: view.level,
    cx: Math.min(maxX, Math.max(0, Math.round(view.cx))),
    cy: Math.min(maxY, Math.max(0, Math.round(view.cy))),
  };
}

/**
 * Zooms by `steps` √2 steps (positive is closer) about a point of the picture, in pixels from its
 * lower-left corner (default: the centre), which stays under the same place on the layout as far
 * as the pixel grid allows.
 */
export function zoom(
  die: Box,
  size: PixelSize,
  view: View,
  steps: number,
  at?: { x: number; y: number },
): View {
  const level = Math.min(MAX_LEVEL, Math.max(MIN_LEVEL, view.level + Math.round(steps)));
  if (level === view.level) return view;
  const s0 = scaleAt(die, size, view.level);
  const s1 = scaleAt(die, size, level);
  const px = at ? at.x - size.width / 2 : 0;
  const py = at ? at.y - size.height / 2 : 0;
  // The layout point under `at`, before and after, stays put: c1 = p - (p - c0) * s1/s0.
  const ux = view.cx * s0 + px * s0;
  const uy = view.cy * s0 + py * s0;
  return clampCentre(die, size, { level, cx: (ux - px * s1) / s1, cy: (uy - py * s1) / s1 });
}

/** Moves the view by whole pixels (positive x is right, positive y is up). */
export function panPixels(die: Box, size: PixelSize, view: View, dx: number, dy: number): View {
  return clampCentre(die, size, { level: view.level, cx: view.cx + dx, cy: view.cy + dy });
}

/** One pan key's step: a quarter of the picture. */
export function panStep(size: PixelSize): { x: number; y: number } {
  return {
    x: Math.max(1, Math.round(size.width / 4)),
    y: Math.max(1, Math.round(size.height / 4)),
  };
}

/** A scale bar: a round length in micrometres and its length in whole pixels. */
export interface ScaleBar {
  um: number;
  px: number;
  label: string;
}

/**
 * The longest bar of 1, 2 or 5 times a power of ten micrometres that is at most `maxPx` pixels
 * long at `umPerPx`. Its pixel length is that length divided by the scale, rounded to whole pixels.
 */
export function scaleBar(umPerPx: number, maxPx: number): ScaleBar {
  const maxUm = Math.max(0, maxPx) * umPerPx;
  let best = 0;
  if (maxUm > 0) {
    const p = 10 ** Math.floor(Math.log10(maxUm));
    for (const m of [5, 2, 1]) {
      if (m * p <= maxUm * (1 + 1e-9)) {
        best = m * p;
        break;
      }
    }
  }
  const um = Number(best.toPrecision(12));
  return { um, px: um === 0 ? 0 : Math.round(um / umPerPx), label: formatLength(um) };
}

/** A length for people: "50 µm", "2 µm", "500 nm", "1 mm". */
export function formatLength(um: number): string {
  if (um >= 1000) return `${trim(um / 1000)} mm`;
  if (um >= 1) return `${trim(um)} µm`;
  return `${trim(um * 1000)} nm`;
}

/** Micrometres per pixel for people: "0.137 µm", "4.2 nm". */
export function formatPixel(umPerPx: number): string {
  if (umPerPx >= 1) return `${sig(umPerPx)} µm`;
  return umPerPx >= 0.001 ? `${sig(umPerPx * 1000)} nm` : `${sig(umPerPx * 1e6)} pm`;
}

/** A coordinate in micrometres with two decimals: "80.50". */
export function formatCoord(um: number): string {
  return (Math.round(um * 100) / 100).toFixed(2);
}

function trim(n: number): string {
  return String(Number(n.toPrecision(6)));
}

function sig(n: number): string {
  return String(Number(n.toPrecision(3)));
}

/** A scale bar drawn in whole terminal cells. */
export interface CellBar {
  cells: number;
  um: number;
  label: string;
}

/**
 * A scale bar of whole cells under a picture rendered at `cellWidthPx` pixels per cell. The bar is
 * `cells × cellWidthPx` picture pixels long, so its length is exactly `cells × cellWidthPx × scale`
 * micrometres, which the label states to three significant figures. A round length (1, 2 or 5 times
 * a power of ten) is chosen when one falls on a whole number of cells to within 0.1 %, so the label
 * is that round length; otherwise the bar is `maxCells` long and the label its exact length.
 */
export function scaleBarCells(umPerPx: number, cellWidthPx: number, maxCells: number): CellBar {
  const perCell = umPerPx * cellWidthPx;
  const max = Math.max(1, Math.floor(maxCells));
  if (!(perCell > 0) || !Number.isFinite(perCell)) return { cells: 0, um: 0, label: "" };
  const top = Math.floor(Math.log10(max * perCell));
  for (let k = top; k >= top - 2; k--) {
    for (const m of [5, 2, 1]) {
      const um = m * 10 ** k;
      const n = um / perCell;
      const whole = Math.round(n);
      if (whole >= 3 && whole <= max && Math.abs(n - whole) <= 0.001 * n) {
        const exact = Number(um.toPrecision(12));
        return { cells: whole, um: exact, label: formatLength(exact) };
      }
    }
  }
  const um = max * perCell;
  return { cells: max, um, label: formatLength(Number(um.toPrecision(3))) };
}

/** A scale bar drawn in eighths of a cell, with a round length. */
export interface EighthsBar {
  /** Length in eighths of a cell. */
  eighths: number;
  um: number;
  label: string;
}

/**
 * The longest round length (1, 2 or 5 times a power of ten micrometres) whose bar is at most
 * `maxCells` cells and at least 3, drawn to the nearest eighth of a cell. A cell is `cellWidthPx`
 * picture pixels, so the drawn bar is within a sixteenth of a cell of the length it states: under
 * one picture pixel whenever a cell is less than 16 pixels wide.
 */
export function scaleBarEighths(
  umPerPx: number,
  cellWidthPx: number,
  maxCells: number,
): EighthsBar {
  const perCell = umPerPx * cellWidthPx;
  if (!(perCell > 0) || !Number.isFinite(perCell) || maxCells < 3)
    return { eighths: 0, um: 0, label: "" };
  const top = Math.floor(Math.log10(maxCells * perCell));
  for (let k = top; k >= top - 3; k--) {
    for (const m of [5, 2, 1]) {
      const um = Number((m * 10 ** k).toPrecision(12));
      const cells = um / perCell;
      if (cells <= maxCells && cells >= 3)
        return { eighths: Math.round(cells * 8), um, label: formatLength(um) };
    }
  }
  return { eighths: 0, um: 0, label: "" };
}

/** The bar's characters: full blocks and one left-aligned partial block. */
export function eighthsBar(eighths: number): string {
  const partial = ["", "▏", "▎", "▍", "▌", "▋", "▊", "▉"];
  return "█".repeat(Math.floor(eighths / 8)) + (partial[eighths % 8] ?? "");
}
