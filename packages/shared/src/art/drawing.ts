/**
 * Drawing for the chip (ADR 0013, Amendments, 2026-11-30): two PNG files the person draws on and
 * loads back as pixel art, one picture pixel per square.
 *
 * - The blank sheet: exactly as many pixels as the chosen space (the largest unbroken gap or the
 *   whole free space) has squares, white, with the squares the power lines' corridors take left
 *   transparent: an image editor shows them as its checkerboard, and transparency never becomes
 *   metal.
 * - The art as it is: one pixel per square, black where there is metal, white elsewhere.
 *
 * Each carries a tEXt chunk, `tapeloop-art`, saying where its top-left square goes (PDK, square
 * size, the lower-left corner in nm and the grid size), so loading it back in pixel-art mode puts
 * every pixel on the square it came from: an untouched export gives the same squares.
 */
import { join } from "node:path";
import { type ArtShapes, forbiddenSquares, type NmBox } from "./convert.js";
import { encodePng, type Rgba } from "./png.js";
import type { FreeSpace } from "./space.js";

export const DRAWING_KEY = "tapeloop-art";

export interface DrawingMeta {
  pdk: string;
  /** Square side in nm. */
  square: number;
  /** Lower-left corner of the sheet's box in nm. */
  x: number;
  y: number;
  columns: number;
  rows: number;
}

export function drawingMetaText(m: DrawingMeta): string {
  return JSON.stringify(m);
}

/** The metadata of a drawing sheet or export, or undefined when it is not one or is malformed. */
export function parseDrawingMeta(text: string | undefined): DrawingMeta | undefined {
  if (!text) return undefined;
  try {
    const v = JSON.parse(text) as Record<string, unknown>;
    const n = (k: string) => typeof v[k] === "number" && Number.isFinite(v[k]);
    if (typeof v.pdk !== "string" || !["square", "x", "y", "columns", "rows"].every(n))
      return undefined;
    return {
      pdk: v.pdk,
      square: v.square as number,
      x: v.x as number,
      y: v.y as number,
      columns: v.columns as number,
      rows: v.rows as number,
    };
  } catch {
    return undefined;
  }
}

/** The blank sheet for a rectangle of the free space, in whole squares from its lower-left corner. */
export function blankSheet(
  rect: NmBox,
  squareNm: number,
  space: Pick<FreeSpace, "keepouts"> | undefined,
  pdk: string,
): { png: Buffer; columns: number; rows: number; meta: DrawingMeta } {
  const columns = Math.max(1, Math.floor((rect.x1 - rect.x0) / squareNm));
  const rows = Math.max(1, Math.floor((rect.y1 - rect.y0) / squareNm));
  const box = {
    x0: rect.x0,
    y0: rect.y0,
    x1: rect.x0 + columns * squareNm,
    y1: rect.y0 + rows * squareNm,
  };
  const forbidden = forbiddenSquares(box, columns, rows, squareNm, space?.keepouts ?? []);
  const data = new Uint8Array(columns * rows * 4);
  for (let k = 0; k < columns * rows; k++) {
    data.set([255, 255, 255, forbidden[k] ? 0 : 255], k * 4);
  }
  const meta = { pdk, square: squareNm, x: box.x0, y: box.y0, columns, rows };
  const img: Rgba = { width: columns, height: rows, data };
  return {
    png: encodePng(img, { level: 9, text: { [DRAWING_KEY]: drawingMetaText(meta) } }),
    columns,
    rows,
    meta,
  };
}

/** The art at one pixel per square: black metal on white. */
export function exportedArt(s: ArtShapes, pdk: string): { png: Buffer; meta: DrawingMeta } {
  const data = new Uint8Array(s.columns * s.rows * 4);
  for (let k = 0; k < s.columns * s.rows; k++) {
    const v = s.bits[k] ? 0 : 255;
    data.set([v, v, v, 255], k * 4);
  }
  const meta = {
    pdk,
    square: s.squareNm,
    x: s.box.x0,
    y: s.box.y0,
    columns: s.columns,
    rows: s.rows,
  };
  return {
    png: encodePng(
      { width: s.columns, height: s.rows, data },
      { level: 9, channels: "grey", text: { [DRAWING_KEY]: drawingMetaText(meta) } },
    ),
    meta,
  };
}

/** Where the drawings are saved: .tapeloop/art/ (git-ignored), named by kind and size. */
export function drawingPath(
  artDirectory: string,
  kind: "sheet" | "art",
  cell: string,
  m: DrawingMeta,
): string {
  return join(artDirectory, `${cell}-${kind}-${m.columns}x${m.rows}.png`);
}
