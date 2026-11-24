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

export const MOCK: { dark: MockColors; light: MockColors } = {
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
