// A terminal model for PTY tests: replays the launcher's raw output into @xterm/headless frame by
// frame, so a test can see what was on screen after each frame pi-tui drew. pi-tui wraps every
// frame in synchronized output (ESC[?2026h … ESC[?2026l), so a frame ends at ESC[?2026l.
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { Terminal } = require("@xterm/headless") as typeof import("@xterm/headless");

const FRAME_END = "\x1b[?2026l";

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Screen {
  rows: string[];
  /** The background of a cell as "mode:colour", or "default". */
  bg(x: number, y: number): string;
}

/** Every frame of `raw`, in order, as the screen looked after it. */
export async function frames(raw: string, cols: number, rows: number): Promise<Screen[]> {
  const t = new Terminal({ cols, rows, allowProposedApi: true });
  const out: Screen[] = [];
  let from = 0;
  for (;;) {
    const end = raw.indexOf(FRAME_END, from);
    if (end < 0) break;
    const chunk = raw.slice(from, end + FRAME_END.length);
    from = end + FRAME_END.length;
    await new Promise<void>((r) => t.write(chunk, r));
    out.push(snapshot(t, rows));
  }
  t.dispose();
  return out;
}

function snapshot(t: InstanceType<typeof Terminal>, rows: number): Screen {
  const buf = t.buffer.active;
  const lines = [...Array(rows).keys()].map((y) => buf.getLine(buf.viewportY + y));
  // Read every cell now: the buffer changes with the next frame.
  const bgs = lines.map((l) => {
    const row: string[] = [];
    for (let x = 0; x < t.cols; x++) {
      const c = l?.getCell(x);
      row.push(!c || c.isBgDefault() ? "default" : `${c.getBgColorMode()}:${c.getBgColor()}`);
    }
    return row;
  });
  return {
    rows: lines.map((l) => l?.translateToString(true) ?? ""),
    bg: (x, y) => bgs[y]?.[x] ?? "default",
  };
}

/**
 * The rectangle of the panel holding `anchor`: the cells around it in the anchor's background, out
 * to where that background ends. Undefined when the anchor is not on screen or has no background.
 */
export function panelAround(s: Screen, anchor: RegExp): Rect | undefined {
  const y = s.rows.findIndex((r) => anchor.test(r));
  if (y < 0) return undefined;
  const x = s.rows[y]?.search(anchor) ?? -1;
  const bg = s.bg(x, y);
  if (bg === "default") return undefined;
  let x0 = x;
  let x1 = x;
  let y0 = y;
  let y1 = y;
  while (x0 > 0 && s.bg(x0 - 1, y) === bg) x0--;
  while (s.bg(x1 + 1, y) === bg) x1++;
  while (y0 > 0 && s.bg(x, y0 - 1) === bg) y0--;
  while (s.bg(x, y1 + 1) === bg) y1++;
  return { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
}
