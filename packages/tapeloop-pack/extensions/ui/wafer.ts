// The wafer: a grid of square dies, one per stage before submit, drawn with half-block characters so
// each terminal cell holds two square pixels. Passed stages are lit (iridescent: the hue follows a
// smooth field across the wafer and drifts while the wafer moves, with a soft highlight sweeping
// across), a running stage pulses amber, a failed one is red, anything else is dark silicon.
//
// Gaps between dies are thin lines drawn with partial blocks (▕ and ▁) in the cells along die
// edges; those cells give up their two-pixel split for the line. "square" gaps instead leave one
// pixel between dies. Without colour the wafer is drawn with shade characters; with the ASCII glyph
// set, with ASCII.
import type { StageStatus } from "@tapeloop/shared";
import type { UiCaps } from "./caps.ts";
import { hexRgb, hsl, MOCK, mix, painter, type Rgb } from "./palette.ts";

export type DieState = "lit" | "running" | "failed" | "dark" | "blank";

export interface WaferSpec {
  cols: number;
  rows: number;
  /** Row-major, cols * rows long. */
  dies: DieState[];
}

/** One moment of the wafer. `moving` adds the highlight and the amber pulse. */
export interface WaferFrame {
  /** Seconds of animation time; frozen while the wafer is still. */
  t: number;
  moving: boolean;
}

export const STILL: WaferFrame = { t: 0, moving: false };

/** Pixels per die side, and cells per die (each cell is one pixel wide and two tall). */
const DIE_PX = 4;
export const DIE_COLS = DIE_PX;
export const DIE_ROWS = DIE_PX / 2;

/**
 * The closest-to-square grid that fits n dies, never taller than wide: 9 → 3×3, 12 → 4×3.
 * No stages (outside a project) gives 3×3.
 */
export function waferGrid(n: number): { cols: number; rows: number } {
  if (n <= 0) return { cols: 3, rows: 3 };
  const rows = Math.max(1, Math.floor(Math.sqrt(n)));
  return { cols: Math.ceil(n / rows), rows };
}

export function dieState(status: StageStatus): DieState {
  switch (status) {
    case "passed":
      return "lit";
    case "in-progress":
      return "running";
    case "failed":
      return "failed";
    default:
      return "dark";
  }
}

/** A wafer for these stage statuses in order; undefined (outside a project) lights every die. */
export function waferFor(statuses: readonly StageStatus[] | undefined): WaferSpec {
  if (!statuses) return { cols: 3, rows: 3, dies: Array<DieState>(9).fill("lit") };
  const { cols, rows } = waferGrid(statuses.length);
  const dies = statuses.map(dieState);
  while (dies.length < cols * rows) dies.push("blank");
  return { cols, rows, dies };
}

/** Folds a wafer into 2×2 for narrow screens: each die stands for a quarter of the stages. */
export function compactWafer(spec: WaferSpec): WaferSpec {
  const used = spec.dies.filter((d) => d !== "blank");
  const n = used.length;
  const dies: DieState[] = [0, 1, 2, 3].map((i) => {
    const group = used.slice(Math.floor((i * n) / 4), Math.floor(((i + 1) * n) / 4));
    if (group.length === 0) return n === 0 ? "lit" : "blank";
    if (group.includes("failed")) return "failed";
    if (group.includes("running")) return "running";
    return group.every((d) => d === "lit") ? "lit" : "dark";
  });
  return { cols: 2, rows: 2, dies };
}

/** A small deterministic texture value (0..3) per pixel: the die's surface of little squares. */
function texture(x: number, y: number, die: number): number {
  let h = (x * 374761393 + y * 668265263 + die * 2246822519) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return (h ^ (h >>> 16)) & 3;
}

/** The soft highlight: a broad band that sweeps diagonally, then rests. Peaks at +9 lightness. */
function sweep(x: number, y: number, w: number, h: number, t: number): number {
  const period = 4.2;
  const travel = w + h + 12;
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
 * lit dies take one of eight xterm colours around the hue circle (blue, indigo, violet, magenta,
 * rose, amber, lime, teal), each in a darker and a lighter shade for the texture.
 */
const STEPPED_LIT: readonly [number, number][] = [
  [25, 32],
  [61, 62],
  [98, 134],
  [133, 169],
  [168, 204],
  [172, 178],
  [106, 149],
  [30, 37],
];
const STEPPED = {
  running: [172, 214] as const,
  runningBright: [178, 220] as const,
  failed: [124, 160] as const,
  dark: [235, 237] as const,
  blank: [234, 235] as const,
};

/** The colour of one wafer pixel. (w, h) is the wafer's size in pixels. */
export function pixelColor(
  state: DieState,
  x: number,
  y: number,
  die: number,
  w: number,
  h: number,
  frame: WaferFrame,
  stepped = false,
): Rgb {
  const tex = texture(x, y, die);
  // Thin-film colours: the hue runs across the wafer and drifts slowly while it moves.
  const field = (150 * x) / w + (100 * y) / h + die * 9 + frame.t * 8;
  if (stepped) {
    const shade = tex >> 1;
    switch (state) {
      case "lit": {
        const band = STEPPED_LIT[Math.floor(field / 40) % STEPPED_LIT.length] as [number, number];
        const lit = frame.moving && sweep(x, y, w, h, frame.t) > 4 ? 1 : shade;
        return xterm256(band[lit] as number);
      }
      case "running": {
        const bright = frame.moving && Math.sin((frame.t * 2 * Math.PI) / 1.4) > 0;
        return xterm256((bright ? STEPPED.runningBright : STEPPED.running)[shade] as number);
      }
      default:
        return xterm256(STEPPED[state][shade] as number);
    }
  }
  switch (state) {
    case "lit": {
      const light = 47 + tex * 3 + (frame.moving ? sweep(x, y, w, h, frame.t) : 0);
      return hsl(195 + field, 66, light);
    }
    case "running": {
      const pulse = frame.moving ? 9 * (0.5 + 0.5 * Math.sin((frame.t * 2 * Math.PI) / 1.4)) : 4;
      return hsl(40, 90, 36 + tex * 3 + pulse);
    }
    case "failed":
      return hsl(2, 70, 40 + tex * 3);
    case "dark":
      return hsl(230, 9, 17 + tex * 2);
    default:
      return hsl(230, 6, 12 + tex);
  }
}

/** The wafer's size in cells for a gap style. */
export function waferSize(
  spec: Pick<WaferSpec, "cols" | "rows">,
  caps: UiCaps,
  gaps: "thin" | "square",
): { width: number; height: number } {
  if (caps.color === "none" || caps.glyphs === "ascii") {
    return { width: spec.cols * 4 - 1, height: spec.rows * 2 - 1 };
  }
  if (gaps === "square") {
    const hPx = spec.rows * DIE_PX + spec.rows - 1;
    return { width: spec.cols * DIE_PX + spec.cols - 1, height: Math.ceil(hPx / 2) };
  }
  return { width: spec.cols * DIE_COLS, height: spec.rows * DIE_ROWS };
}

const PLAIN: Record<"unicode" | "ascii", Record<DieState, string>> = {
  unicode: { lit: "█", running: "▒", failed: "╳", dark: "░", blank: " " },
  ascii: { lit: "#", running: "~", failed: "x", dark: ".", blank: " " },
};

/** Without colour: each die three characters wide, one row tall, one space apart. */
function renderPlain(spec: WaferSpec, glyphs: "unicode" | "ascii"): string[] {
  const lines: string[] = [];
  for (let r = 0; r < spec.rows; r++) {
    if (r > 0) lines.push(" ".repeat(spec.cols * 4 - 1));
    const cells = Array.from({ length: spec.cols }, (_, c) =>
      PLAIN[glyphs][spec.dies[r * spec.cols + c] ?? "blank"].repeat(3),
    );
    lines.push(cells.join(" "));
  }
  return lines;
}

/** Renders the wafer. Every line is exactly waferSize().width cells wide. */
export function renderWafer(
  spec: WaferSpec,
  frame: WaferFrame,
  caps: UiCaps,
  gaps: "thin" | "square" = "thin",
): string[] {
  if (caps.color === "none" || caps.glyphs === "ascii") return renderPlain(spec, caps.glyphs);
  const paint = painter(caps.color);
  const gap = caps.color === "256" ? xterm256(233) : hexRgb(MOCK.waferGap);
  const square = gaps === "square";
  const pitch = square ? DIE_PX + 1 : DIE_PX;
  const wPx = spec.cols * pitch - (square ? 1 : 0);
  const hPx = spec.rows * pitch - (square ? 1 : 0);

  /** The colour at a pixel, or the gap colour, or undefined below the wafer. */
  const at = (x: number, y: number): Rgb | undefined => {
    if (y >= hPx) return undefined;
    const dc = Math.floor(x / pitch);
    const dr = Math.floor(y / pitch);
    if (square && (x % pitch === DIE_PX || y % pitch === DIE_PX)) return gap;
    const die = dr * spec.cols + dc;
    return pixelColor(spec.dies[die] ?? "blank", x, y, die, wPx, hPx, frame, caps.color === "256");
  };

  const lines: string[] = [];
  for (let cy = 0; cy < Math.ceil(hPx / 2); cy++) {
    let line = "";
    for (let cx = 0; cx < wPx; cx++) {
      const top = at(cx, cy * 2) as Rgb;
      const bottom = at(cx, cy * 2 + 1);
      const vLine = !square && cx % DIE_COLS === DIE_COLS - 1 && cx < wPx - 1;
      const hLine = !square && cy % DIE_ROWS === DIE_ROWS - 1 && cy < spec.rows * DIE_ROWS - 1;
      if (vLine || hLine) {
        // An edge cell: one colour for its two pixels, and the thin line in the gap colour. Where
        // the lines cross, the vertical one is kept: it is the longer of the two breaks to avoid.
        const body = mix(top, bottom ?? top, 0.5);
        line += paint.fgbg(gap, body, vLine ? "▕" : "▁");
      } else {
        line += paint.fgbg(top, bottom, "▀");
      }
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
