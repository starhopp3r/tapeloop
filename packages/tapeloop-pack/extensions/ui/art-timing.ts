// biome-ignore-all lint/suspicious/noControlCharactersInRegex: Kitty graphics commands start with ESC.
// /chip-art's timing switch (ADR 0013 and ADR 0006, Amendments, 2026-12-02): with
// TAPELOOP_ART_TIMING naming a file, every interaction with the panel is measured at the
// application's side and written to that file as one tab-separated line:
//
//   the time, the step, what the interaction was, how many keys it took (a held key counts each
//   repeat), the longest time from a key to the first change written to the terminal, the time
//   from the last key to the last picture (or picture move) written, the bytes written, how many of
//   them were text, how many pictures were sent and how many were moved, and the longest piece of
//   work that held the panel up, with its name.
//
// An interaction starts with a key and ends when nothing has been written for QUIET_MS and no work
// the panel announced is still pending (a picture being drawn, the previews being worked out). The
// writes are counted where pi-tui and the picture code meet the terminal (`wrapWrite`), so text
// frames, pictures, placements and deletions are all seen; the work is named by the code that does
// it (`block`, `begin`/`end`).
import { appendFileSync, writeFileSync } from "node:fs";

/** Quiet time after the last write before an interaction is summed up. */
export const QUIET_MS = 600;

export const TIMING_HEADER = [
  "time",
  "step",
  "interaction",
  "keys",
  "first_change_ms",
  "final_picture_ms",
  "bytes",
  "text_bytes",
  "pictures",
  "moves",
  "ahead_bytes",
  "blocked_ms",
  "blocked_by",
].join("\t");

/** What a write to the terminal was. */
export type WriteKind = "text" | "picture" | "move" | "delete";

/** Sorts a terminal write by what it carries (Kitty graphics commands, or text). */
export function writeKind(data: string): WriteKind {
  if (!data.includes("\x1b_G")) return "text";
  if (/\x1b_G[^;\x1b]*a=[Tt]/.test(data)) return "picture";
  if (/\x1b_G[^;\x1b]*a=p/.test(data)) return "move";
  if (/\x1b_G[^;\x1b]*a=d/.test(data)) return "delete";
  return "text";
}

/** One interaction's figures, as written to the file. */
export interface Interaction {
  at: number;
  step: string;
  label: string;
  keys: number;
  /** The longest time from one of its keys to the first write after that key. */
  firstChangeMs?: number;
  /** From the last key to the last picture or move written. */
  finalPictureMs?: number;
  bytes: number;
  textBytes: number;
  pictures: number;
  moves: number;
  /** Bytes of pictures made ahead for the steps next to this one, while nothing else happened. */
  aheadBytes: number;
  blockedMs: number;
  blockedBy: string;
}

export interface ArtTiming {
  readonly on: boolean;
  /** A key arrived (before it is handled). */
  key(step: string): void;
  /** What the current interaction is ("place: move the art"); the first label given wins. */
  label(text: string): void;
  /** A write to the terminal, as it is made. */
  write(data: string): void;
  /** A piece of work done now; its time counts as blocking. */
  block<T>(name: string, fn: () => T): T;
  /** Work that runs later (a picture being drawn): the interaction waits for it. On or off. */
  begin(name: string): void;
  end(name: string): void;
  /** Writes made inside `fn` are pictures made ahead: counted apart, never as the key's answer. */
  ahead<T>(fn: () => T): T;
  /** For tests: the interactions summed up so far. */
  readonly done: readonly Interaction[];
  /** Sums up the open interaction now. */
  flush(): void;
  /** Wraps a terminal's write so every write is counted; returns the function that undoes it. */
  wrapWrite(terminal: { write(data: string): void }): () => void;
}

const OFF: ArtTiming = {
  on: false,
  key() {},
  label() {},
  write() {},
  block: (_n, fn) => fn(),
  begin() {},
  end() {},
  ahead: (fn) => fn(),
  done: [],
  flush() {},
  wrapWrite: () => () => {},
};

/**
 * The timing switch. Off (and costing nothing) unless `file` is given; `now` and the timers are
 * injectable for tests.
 */
export function artTiming(
  file: string | undefined,
  o: { now?: () => number; quietMs?: number; schedule?: typeof setTimeout } = {},
): ArtTiming {
  if (!file) return OFF;
  const now = o.now ?? (() => performance.now());
  const quiet = o.quietMs ?? QUIET_MS;
  const schedule = o.schedule ?? setTimeout;
  const done: Interaction[] = [];
  let cur:
    | (Interaction & {
        lastKey: number;
        /** Keys whose first change has not been written yet. */
        waiting: number[];
        pending: Set<string>;
        lastWrite: number;
      })
    | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let aheadDepth = 0;
  try {
    writeFileSync(file, `${TIMING_HEADER}\n`, { flag: "a" });
  } catch {
    // A file that cannot be written: the figures are still kept for done.
  }

  const close = () => {
    timer = undefined;
    const c = cur;
    if (!c) return;
    if (c.pending.size > 0 || now() - Math.max(c.lastWrite, c.lastKey) < quiet - 1) {
      arm();
      return;
    }
    cur = undefined;
    const it: Interaction = {
      at: c.at,
      step: c.step,
      label: c.label,
      keys: c.keys,
      ...(c.firstChangeMs !== undefined ? { firstChangeMs: c.firstChangeMs } : {}),
      ...(c.finalPictureMs !== undefined ? { finalPictureMs: c.finalPictureMs } : {}),
      bytes: c.bytes,
      textBytes: c.textBytes,
      pictures: c.pictures,
      moves: c.moves,
      aheadBytes: c.aheadBytes,
      blockedMs: c.blockedMs,
      blockedBy: c.blockedBy,
    };
    done.push(it);
    const ms = (v: number | undefined) => (v === undefined ? "-" : v.toFixed(1));
    try {
      appendFileSync(
        file,
        `${[
          new Date(Date.now()).toISOString(),
          it.step,
          it.label || "(key)",
          it.keys,
          ms(it.firstChangeMs),
          ms(it.finalPictureMs),
          it.bytes,
          it.textBytes,
          it.pictures,
          it.moves,
          it.aheadBytes,
          it.blockedMs.toFixed(1),
          it.blockedBy || "-",
        ].join("\t")}\n`,
      );
    } catch {
      // Kept in done.
    }
  };
  const arm = () => {
    if (timer) clearTimeout(timer);
    timer = schedule(close, quiet);
    (timer as { unref?: () => void }).unref?.();
  };

  const t: ArtTiming = {
    on: true,
    done,
    key(s: string) {
      const at = now();
      if (!cur)
        cur = {
          at,
          step: s,
          label: "",
          keys: 0,
          bytes: 0,
          textBytes: 0,
          pictures: 0,
          moves: 0,
          aheadBytes: 0,
          blockedMs: 0,
          blockedBy: "",
          lastKey: at,
          waiting: [],
          pending: new Set(),
          lastWrite: at,
        };
      cur.keys++;
      cur.lastKey = at;
      cur.waiting.push(at);
      arm();
    },
    label(text: string) {
      if (cur && !cur.label) cur.label = text;
    },
    write(data: string) {
      const c = cur;
      if (!c) return;
      const at = now();
      const kind = writeKind(data);
      if (aheadDepth > 0) {
        c.aheadBytes += data.length;
        c.lastWrite = at;
        arm();
        return;
      }
      c.bytes += data.length;
      if (kind === "text") c.textBytes += data.length;
      if (kind === "picture") c.pictures += (data.match(/\x1b_G[^;\x1b]*a=[Tt]/g) ?? []).length;
      if (kind === "move") c.moves++;
      if (kind !== "delete") {
        for (const k of c.waiting) c.firstChangeMs = Math.max(c.firstChangeMs ?? 0, at - k);
        c.waiting = [];
      }
      if (kind === "picture" || kind === "move") c.finalPictureMs = at - c.lastKey;
      c.lastWrite = at;
      arm();
    },
    block<T>(name: string, fn: () => T): T {
      const a = now();
      try {
        return fn();
      } finally {
        const ms = now() - a;
        if (cur && ms > cur.blockedMs) {
          cur.blockedMs = ms;
          cur.blockedBy = name;
        }
      }
    },
    begin(name: string) {
      cur?.pending.add(name);
    },
    end(name: string) {
      if (!cur) return;
      cur.pending.delete(name);
      arm();
    },
    ahead<T>(fn: () => T): T {
      aheadDepth++;
      try {
        return fn();
      } finally {
        aheadDepth--;
      }
    },
    flush() {
      if (timer) clearTimeout(timer);
      if (cur) {
        // Sum it up as it stands.
        cur.pending.clear();
        cur.lastWrite = now() - quiet;
        cur.lastKey = Math.min(cur.lastKey, cur.lastWrite);
      }
      close();
    },
    wrapWrite(terminal) {
      const own = Object.hasOwn(terminal, "write");
      const raw = terminal.write;
      const wrapped = (data: string) => {
        const a = now();
        raw.call(terminal, data);
        const ms = now() - a;
        t.write(data);
        // A write that blocks (the terminal taking a picture) holds the panel up too.
        if (cur && ms > cur.blockedMs && ms > 1) {
          cur.blockedMs = ms;
          cur.blockedBy = `terminal write (${writeKind(data)}, ${data.length} bytes)`;
        }
      };
      terminal.write = wrapped;
      return () => {
        if (terminal.write !== wrapped) return;
        if (own) terminal.write = raw;
        else delete (terminal as { write?: unknown }).write;
      };
    },
  };
  return t;
}
