// The colours of the approved mock (docs/design/ui-reference.html), and how TapeLoop paints raw
// colours at each depth. The tapeloop-dark and tapeloop-light themes carry the same values; a test
// checks that they agree.
import { backgroundAnsi, foregroundAnsi, rgbColor } from "@earendil-works/pi-tui";
import type { ColorDepth } from "./caps.ts";

export interface MockColors {
  bg: string;
  fg: string;
  dim: string;
  green: string;
  red: string;
  yellow: string;
  blue: string;
  /** The wordmark: near-white on dark, near-black on light. */
  logo: string;
}

export const MOCK: { dark: MockColors; light: MockColors; waferGap: string } = {
  dark: {
    bg: "#17181c",
    fg: "#c9ccd3",
    dim: "#6f7480",
    green: "#7fd6a1",
    red: "#e8817f",
    yellow: "#e0b96a",
    blue: "#7fb1e8",
    logo: "#eceef3",
  },
  light: {
    bg: "#F1EFE8",
    fg: "#2C2C2A",
    dim: "#888780",
    green: "#3B6D11",
    red: "#A32D2D",
    yellow: "#854F0B",
    blue: "#185FA5",
    logo: "#2C2C2A",
  },
  /** The lines between dies: the wafer's own colour, the same on both themes. */
  waferGap: "#0e0f12",
};

export type Rgb = readonly [number, number, number];

export function hexRgb(hex: string): Rgb {
  const h = hex.replace("#", "");
  return [
    Number.parseInt(h.slice(0, 2), 16),
    Number.parseInt(h.slice(2, 4), 16),
    Number.parseInt(h.slice(4, 6), 16),
  ];
}

/** HSL (degrees, percent, percent) to sRGB, as CSS defines it. */
export function hsl(h: number, s: number, l: number): Rgb {
  const hue = ((h % 360) + 360) % 360;
  const sat = Math.max(0, Math.min(100, s)) / 100;
  const lig = Math.max(0, Math.min(100, l)) / 100;
  const k = (n: number) => (n + hue / 30) % 12;
  const a = sat * Math.min(lig, 1 - lig);
  const f = (n: number) => lig - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1));
  return [Math.round(f(0) * 255), Math.round(f(8) * 255), Math.round(f(4) * 255)];
}

export function mix(a: Rgb, b: Rgb, t: number): Rgb {
  return [
    Math.round(a[0] + (b[0] - a[0]) * t),
    Math.round(a[1] + (b[1] - a[1]) * t),
    Math.round(a[2] + (b[2] - a[2]) * t),
  ];
}

/** Paints raw colours at a colour depth. With "none", text passes through unchanged. */
export interface Painter {
  depth: ColorDepth;
  fg(c: Rgb, text: string): string;
  fgbg(fg: Rgb, bg: Rgb | undefined, text: string): string;
}

const RESET_FG = "\x1b[39m";
const RESET_BG = "\x1b[49m";

export function painter(depth: ColorDepth): Painter {
  if (depth === "none") return { depth, fg: (_c, t) => t, fgbg: (_f, _b, t) => t };
  const mode = depth === "truecolor" ? "truecolor" : "256color";
  const fgCode = (c: Rgb) => foregroundAnsi(rgbColor(c[0], c[1], c[2]), mode);
  const bgCode = (c: Rgb) => backgroundAnsi(rgbColor(c[0], c[1], c[2]), mode);
  return {
    depth,
    fg: (c, t) => `${fgCode(c)}${t}${RESET_FG}`,
    fgbg: (f, b, t) => `${fgCode(f)}${b ? bgCode(b) : ""}${t}${RESET_FG}${b ? RESET_BG : ""}`,
  };
}
