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
  /** Each row as one string per cell (a cell's combining marks stay in it). */
  cells: string[][];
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
  // xterm.js 5.5's Unicode tables give U+0487 (a row number in Kitty's placeholder diacritics, row
  // 34) a cell of its own; the protocol, pi-tui and Ghostty count it as combining. It is joined back
  // to the cell before it, and the row shifted, so the model shows what the terminal shows.
  const cells = lines.map((l) => {
    const row: string[] = [];
    for (let x = 0; x < t.cols; x++) {
      const ch = l?.getCell(x)?.getChars() || " ";
      if (ch.startsWith("\u0487") && row.length > 0) row[row.length - 1] += ch;
      else row.push(ch);
    }
    while (row.length < t.cols) row.push(" ");
    return row;
  });
  return {
    cells,
    rows: cells.map((r) => r.join("").replace(/\s+$/, "")),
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

/** The terminal after a program exited: what is on screen, and the modes it was left in. */
export interface AfterExit {
  /** The visible rows, trailing spaces removed. */
  rows: string[];
  /** Rows with any text. */
  text: string[];
  /** "normal", or "alternate" when the program left the alternate screen on. */
  buffer: string;
  bracketedPaste: boolean;
  mouse: string;
  focusEvents: boolean;
  /** The cursor was shown after it was last hidden. */
  cursorVisible: boolean;
  /** A character written now would have default colours and no style. */
  plainText: boolean;
  /** The title saved at start (CSI 22;0t) was restored (CSI 23;0t) after the last title change. */
  titleRestored: boolean;
}

export async function afterExit(raw: string, cols: number, rows: number): Promise<AfterExit> {
  const t = new Terminal({ cols, rows, allowProposedApi: true });
  await new Promise<void>((r) => t.write(raw, r));
  const buf = t.buffer.active;
  const lines = [...Array(rows).keys()].map(
    (y) => buf.getLine(buf.viewportY + y)?.translateToString(true) ?? "",
  );
  const modes = t.modes;
  const after = {
    buffer: buf.type,
    bracketedPaste: modes.bracketedPasteMode,
    mouse: modes.mouseTrackingMode,
    focusEvents: modes.sendFocusMode,
  };
  // Write one character where the cursor is and look at its attributes.
  const x = buf.cursorX;
  const y = buf.cursorY;
  await new Promise<void>((r) => t.write("Z", r));
  const cell = t.buffer.active.getLine(t.buffer.active.viewportY + y)?.getCell(x);
  const plainText = Boolean(
    cell?.isFgDefault() &&
      cell.isBgDefault() &&
      !cell.isBold() &&
      !cell.isDim() &&
      !cell.isItalic() &&
      !cell.isUnderline() &&
      !cell.isInverse(),
  );
  t.dispose();
  const lastTitle = Math.max(raw.lastIndexOf("\x1b]0;"), raw.lastIndexOf("\x1b]2;"));
  return {
    rows: lines,
    text: lines.filter((l) => l.trim() !== ""),
    ...after,
    cursorVisible: raw.lastIndexOf("\x1b[?25h") > raw.lastIndexOf("\x1b[?25l"),
    plainText,
    titleRestored: raw.lastIndexOf("\x1b[23;0t") > lastTitle && raw.indexOf("\x1b[22;0t") >= 0,
  };
}

/**
 * A terminal model that follows a session through resizes: feed it the output so far, resize it
 * when the pseudo-terminal is resized, and it gives the screen after every frame since the last feed.
 */
export class LiveScreen {
  private readonly t: InstanceType<typeof Terminal>;
  private at = 0;
  private pending = "";

  constructor(cols: number, rows: number) {
    this.t = new Terminal({ cols, rows, allowProposedApi: true });
  }

  get cols(): number {
    return this.t.cols;
  }

  get rows(): number {
    return this.t.rows;
  }

  /** The screens after each frame in the output since the last feed. */
  async feed(raw: string): Promise<Screen[]> {
    this.pending += raw.slice(this.at);
    this.at = raw.length;
    const out: Screen[] = [];
    for (;;) {
      const end = this.pending.indexOf(FRAME_END);
      if (end < 0) break;
      const chunk = this.pending.slice(0, end + FRAME_END.length);
      this.pending = this.pending.slice(end + FRAME_END.length);
      await new Promise<void>((r) => this.t.write(chunk, r));
      out.push(snapshot(this.t, this.t.rows));
    }
    return out;
  }

  /** Resizes the model; call it when the pseudo-terminal is resized, after feeding what came before. */
  resize(cols: number, rows: number): void {
    this.t.resize(cols, rows);
  }

  dispose(): void {
    this.t.dispose();
  }
}
