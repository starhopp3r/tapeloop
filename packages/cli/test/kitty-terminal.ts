// biome-ignore-all lint/suspicious/noControlCharactersInRegex: these patterns match terminal escape sequences.
// A pseudo-terminal that answers Kitty's graphics query as a Kitty-protocol terminal with 10×20
// pixel cells would, and readers for the pictures and deletions a run sent (ADR 0012).
import type { PtySession } from "./pty.ts";

export const PLACEHOLDER = "\u{10EEEE}";

/** Starts answering the probe; returns a function that stops. */
export function answerKitty(s: PtySession, cell = { width: 10, height: 20 }): () => void {
  return kittyTerminal(s, cell).stop;
}

/**
 * A Kitty-protocol terminal: answers the probe and the cell size with `cell` (change it to model a
 * font size change), and, once in-band resize reports are turned on (mode 2048), sends one on
 * resize(), as Ghostty does.
 */
export function kittyTerminal(s: PtySession, cell = { width: 10, height: 20 }, relative = true) {
  let at = 0;
  let reports = false;
  const timer = setInterval(() => {
    const raw = s.raw.slice(at);
    at = s.raw.length;
    for (const m of raw.matchAll(/\x1b_Gi=(\d+),s=1,v=1,a=q/g)) s.write(`\x1b_Gi=${m[1]};OK\x1b\\`);
    for (const m of raw.matchAll(/\x1b_Ga=q,i=(\d+),e=T,U=1/g))
      s.write(`\x1b_Gi=${m[1]},e=T,U=1;OK\x1b\\`);
    // Relative placements to a virtual placement (Ghostty 1.4.0 has them): OK to the probe.
    if (relative)
      for (const m of raw.matchAll(
        /\x1b_Ga=p,i=(\d+),p=(\d+),P=\d+,Q=\d+[^\x1b]*q=0[^\x1b]*\x1b\\/g,
      ))
        s.write(`\x1b_Gi=${m[1]},p=${m[2]};OK\x1b\\`);
    if (raw.includes("\x1b[16t")) s.write(`\x1b[6;${cell.height};${cell.width}t`);
    if (raw.includes("\x1b[c")) s.write("\x1b[?62;22c");
    if (raw.includes("\x1b[?2048h")) reports = true;
    if (raw.includes("\x1b[?2048l")) reports = false;
  }, 20);
  return {
    cell,
    stop: () => clearInterval(timer),
    /** Resizes the pseudo-terminal with this cell size, and reports it when asked to. */
    resize(cols: number, rows: number, next = cell) {
      Object.assign(cell, next);
      s.resize(cols, rows);
      if (reports) s.write(`\x1b[48;${rows};${cols};${rows * cell.height};${cols * cell.width}t`);
    },
  };
}

/** Answers only the device attributes, as Terminal.app does. */
export function answerPlain(s: PtySession): () => void {
  let at = 0;
  const timer = setInterval(() => {
    const raw = s.raw.slice(at);
    at = s.raw.length;
    if (raw.includes("\x1b[c")) s.write("\x1b[?1;2c");
  }, 20);
  return () => clearInterval(timer);
}

export interface Picture {
  id: number;
  cols: number;
  rows: number;
  png: Buffer;
}

/** Every picture transmitted, in order, with its PNG bytes. */
export function pictures(raw: string): Picture[] {
  const out: Picture[] = [];
  let cur: { id: number; cols: number; rows: number; data: string } | undefined;
  for (const m of raw.matchAll(/\x1b_G([^;\x1b]*);([^\x1b]*)\x1b\\/g)) {
    const keys = Object.fromEntries((m[1] ?? "").split(",").map((kv) => kv.split("=")));
    if (keys.a === "T") {
      cur = { id: Number(keys.i), cols: Number(keys.c), rows: Number(keys.r), data: m[2] ?? "" };
      if (keys.m !== "1") {
        out.push({ ...cur, png: Buffer.from(cur.data, "base64") });
        cur = undefined;
      }
    } else if (cur && keys.m !== undefined) {
      cur.data += m[2] ?? "";
      if (keys.m === "0") {
        out.push({ ...cur, png: Buffer.from(cur.data, "base64") });
        cur = undefined;
      }
    }
  }
  return out;
}

/** Image ids deleted with their data. */
export function deletions(raw: string): number[] {
  return [...raw.matchAll(/\x1b_Ga=d,d=I,i=(\d+)/g)].map((m) => Number(m[1]));
}

/** A PNG's size from its header. */
export function pngSize(png: Buffer): { width: number; height: number } {
  return { width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
}

/** A picture as transmitted, by id: its PNG. Virtual placements are by placeholder text. */
interface Sent {
  id: number;
  png: Buffer;
  cols?: number;
  rows?: number;
}

/** Every picture transmitted (with `a=T` or `a=t`), last one per id. */
export function transmitted(raw: string): Map<number, Sent> {
  const out = new Map<number, Sent>();
  let cur: { id: number; cols?: number; rows?: number; data: string } | undefined;
  for (const m of raw.matchAll(/\x1b_G([^;\x1b]*);([^\x1b]*)\x1b\\/g)) {
    const keys = Object.fromEntries((m[1] ?? "").split(",").map((kv) => kv.split("=")));
    if (keys.a === "T" || keys.a === "t") {
      cur = {
        id: Number(keys.i),
        ...(keys.c ? { cols: Number(keys.c), rows: Number(keys.r) } : {}),
        data: m[2] ?? "",
      };
      if (keys.m !== "1") {
        out.set(cur.id, { ...cur, png: Buffer.from(cur.data, "base64") });
        cur = undefined;
      }
    } else if (cur && keys.m !== undefined) {
      cur.data += m[2] ?? "";
      if (keys.m === "0") {
        out.set(cur.id, { ...cur, png: Buffer.from(cur.data, "base64") });
        cur = undefined;
      }
    }
  }
  return out;
}

/** The last relative placement in the output still in place: its image, parent and position. */
export interface Placed {
  id: number;
  parent: number;
  /** Pixels from the parent's top-left cell. */
  x: number;
  y: number;
  source?: { x: number; y: number; width: number; height: number };
}

export function lastPlacement(
  raw: string,
  cell: { width: number; height: number },
): Placed | undefined {
  let last: Placed | undefined;
  for (const m of raw.matchAll(/\x1b_G([^;\x1b]*)\x1b\\/g)) {
    const keys = Object.fromEntries((m[1] ?? "").split(",").map((kv) => kv.split("=")));
    if (keys.a === "p" && keys.P && keys.q !== "0")
      last = {
        id: Number(keys.i),
        parent: Number(keys.P),
        x: Number(keys.H) * cell.width + Number(keys.X ?? 0),
        y: Number(keys.V) * cell.height + Number(keys.Y ?? 0),
        ...(keys.w
          ? {
              source: {
                x: Number(keys.x),
                y: Number(keys.y),
                width: Number(keys.w),
                height: Number(keys.h),
              },
            }
          : {}),
      };
    else if (
      keys.a === "d" &&
      last &&
      Number(keys.i) === last.id &&
      (keys.d === "i" || keys.d === "I")
    )
      last = undefined;
  }
  return last;
}
