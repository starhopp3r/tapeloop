// The wafer: decoration beside the wordmark, not a progress meter (progress lives on the flow rail
// and the project card). Always three by three dies, every die lit: a solid square of textured,
// iridescent pixels whose hue follows a smooth field across the wafer and drifts while it moves,
// with a soft highlight sweeping across.
//
// Pixels are square: each terminal cell holds two, one above the other, drawn with half blocks.
// Between dies is one empty pixel in both directions, left at the terminal's own background (no
// background colour is ever set), so the wafer sits on any background and in both themes. There is
// no fill behind the wafer and no border. Narrow screens shrink the dies, never the grid.
import type { UiCaps } from "./caps.ts";
import { hsl, painter, type Rgb } from "./palette.ts";

/** One moment of the wafer. `moving` adds the highlight. */
export interface WaferFrame {
  /** Seconds of animation time; frozen while the wafer is still. */
  t: number;
  moving: boolean;
}

export const STILL: WaferFrame = { t: 0, moving: false };

/** Dies per side, at every width. */
export const DIES = 3;

/** "full": 4×4-pixel dies, a 14-pixel wafer, seven rows. "compact": 2×2-pixel dies, four rows. */
export type WaferSize = "full" | "compact";

export function diePixels(size: WaferSize): number {
  return size === "full" ? 4 : 2;
}

/** The wafer's side in pixels: three dies and two one-pixel gaps. */
export function waferPixels(size: WaferSize): number {
  return DIES * diePixels(size) + DIES - 1;
}

/** The wafer's size in cells. With the ASCII glyph set it is drawn with characters. */
export function waferSize(size: WaferSize, caps: UiCaps): { width: number; height: number } {
  if (caps.glyphs === "ascii") return { width: DIES * 3 - 1, height: DIES * 2 - 1 };
  const px = waferPixels(size);
  return { width: px, height: Math.ceil(px / 2) };
}

/** A small deterministic texture value (0..3) per pixel: the die's surface of little squares. */
function texture(x: number, y: number, die: number): number {
  let h = (x * 374761393 + y * 668265263 + die * 2246822519) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return (h ^ (h >>> 16)) & 3;
}

/** The soft highlight: a broad band that sweeps diagonally, then rests. Peaks at +9 lightness. */
function sweep(x: number, y: number, side: number, t: number): number {
  const period = 4.2;
  const travel = side * 2 + 12;
  const pos = ((t % period) / period) * travel * 1.4 - 6;
  const d = x + y * 0.9 - pos;
  return 9 * Math.exp(-(d * d) / (2 * 2.6 * 2.6));
}

/** An xterm 256-colour index as sRGB, so stepped colours map to themselves exactly. */
export function xterm256(index: number): Rgb {
  if (index >= 232) {
    const v = 8 + (index - 232) * 10;
    return [v, v, v];
  }
  const i = index - 16;
  const level = (n: number) => (n === 0 ? 0 : 55 + n * 40);
  return [level(Math.floor(i / 36)), level(Math.floor(i / 6) % 6), level(i % 6)];
}

/**
 * The stepped palette for 256-colour terminals: the cube cannot hold the soft iridescent hues, so
 * dies take one of eight xterm colours around the hue circle (blue, indigo, violet, magenta, rose,
 * amber, lime, teal), each in a darker and a lighter shade for the texture.
 */
const STEPPED: readonly [number, number][] = [
  [25, 32],
  [61, 62],
  [98, 134],
  [133, 169],
  [168, 204],
  [172, 178],
  [106, 149],
  [30, 37],
];

/** The colour of one die pixel. (x, y) is the pixel on a wafer `side` pixels square. */
export function pixelColor(
  x: number,
  y: number,
  die: number,
  side: number,
  frame: WaferFrame,
  stepped = false,
): Rgb {
  const tex = texture(x, y, die);
  // Thin-film colours: the hue runs across the wafer and drifts slowly while it moves.
  const field = (150 * x) / side + (100 * y) / side + die * 9 + frame.t * 8;
  if (stepped) {
    const band = STEPPED[Math.floor(field / 40) % STEPPED.length] as [number, number];
    const shade = frame.moving && sweep(x, y, side, frame.t) > 4 ? 1 : tex >> 1;
    return xterm256(band[shade] as number);
  }
  const light = 47 + tex * 3 + (frame.moving ? sweep(x, y, side, frame.t) : 0);
  return hsl(195 + field, 66, light);
}

/** Which die a pixel belongs to, or undefined for a gap pixel. */
function dieAt(x: number, y: number, size: WaferSize): number | undefined {
  const pitch = diePixels(size) + 1;
  if (x % pitch === pitch - 1 || y % pitch === pitch - 1) return undefined;
  return Math.floor(y / pitch) * DIES + Math.floor(x / pitch);
}

/** ASCII: each die two characters wide and one row tall, a space or a blank row apart. */
function renderAscii(): string[] {
  const row = Array(DIES).fill("##").join(" ");
  return Array.from({ length: DIES * 2 - 1 }, (_, i) =>
    i % 2 === 0 ? row : " ".repeat(row.length),
  );
}

/**
 * Renders the wafer. Every line is exactly waferSize().width cells wide. Gap pixels are left at
 * the terminal's default background: no background colour is set for them, ever. Without colour
 * the dies are drawn in the default foreground with the same half blocks.
 */
export function renderWafer(size: WaferSize, frame: WaferFrame, caps: UiCaps): string[] {
  if (caps.glyphs === "ascii") return renderAscii();
  const paint = painter(caps.color);
  const side = waferPixels(size);
  const color = (x: number, y: number): Rgb | undefined => {
    if (y >= side) return undefined;
    const die = dieAt(x, y, size);
    return die === undefined ? undefined : pixelColor(x, y, die, side, frame, caps.color === "256");
  };
  const lines: string[] = [];
  for (let cy = 0; cy < Math.ceil(side / 2); cy++) {
    let line = "";
    for (let x = 0; x < side; x++) {
      const top = color(x, cy * 2);
      const bottom = color(x, cy * 2 + 1);
      if (top && bottom) line += caps.color === "none" ? "█" : paint.fgbg(top, bottom, "▀");
      else if (top) line += paint.fg(top, "▀");
      else if (bottom) line += paint.fg(bottom, "▄");
      else line += " ";
    }
    lines.push(line);
  }
  return lines;
}

/** The two-cell wafer mark of the compact header. Its hues drift while the wafer moves. */
export function waferMark(caps: UiCaps, appearance: "dark" | "light", frame: WaferFrame): string {
  if (caps.glyphs === "ascii") return "::";
  if (caps.color === "none") return "▞▚";
  const paint = painter(caps.color);
  const l = appearance === "dark" ? 66 : 42;
  const drift = frame.t * 8;
  return paint.fg(hsl(320 + drift, 80, l), "▞") + paint.fg(hsl(150 + drift, 70, l - 4), "▚");
}
