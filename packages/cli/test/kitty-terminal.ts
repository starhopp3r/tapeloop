// biome-ignore-all lint/suspicious/noControlCharactersInRegex: these patterns match terminal escape sequences.
// A pseudo-terminal that answers Kitty's graphics query as a Kitty-protocol terminal with 10×20
// pixel cells would, and readers for the pictures and deletions a run sent (ADR 0012).
import type { PtySession } from "./pty.ts";

export const PLACEHOLDER = "\u{10EEEE}";

/** Starts answering the probe; returns a function that stops. */
export function answerKitty(s: PtySession, cell = { width: 10, height: 20 }): () => void {
  let at = 0;
  const timer = setInterval(() => {
    const raw = s.raw.slice(at);
    at = s.raw.length;
    for (const m of raw.matchAll(/\x1b_Gi=(\d+),s=1,v=1,a=q/g)) s.write(`\x1b_Gi=${m[1]};OK\x1b\\`);
    for (const m of raw.matchAll(/\x1b_Ga=q,i=(\d+),e=T,U=1/g))
      s.write(`\x1b_Gi=${m[1]},e=T,U=1;OK\x1b\\`);
    if (raw.includes("\x1b[16t")) s.write(`\x1b[6;${cell.height};${cell.width}t`);
    if (raw.includes("\x1b[c")) s.write("\x1b[?62;22c");
  }, 20);
  return () => clearInterval(timer);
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
