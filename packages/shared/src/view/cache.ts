/**
 * The picture cache of /view-chip (ADR 0012): `.tapeloop/views/cache/` in the project, git-ignored.
 *
 * A picture's file name is a hash of everything that decides its pixels: the layout file's
 * content, the layer properties file's content, KLayout's version, the region, the pixel size and
 * the hidden layers. The same view of the same layout is therefore read back instead of rendered,
 * and a changed layout never shows an old picture. The cache keeps at most CACHE_LIMIT_BYTES; when
 * it grows past that, the pictures used longest ago go first (a hit touches its file).
 */
import { createHash } from "node:crypto";
import { createReadStream, readdirSync, rmSync, statSync, utimesSync } from "node:fs";
import { join } from "node:path";
import type { Box, PixelSize } from "./geometry.js";

/** The cache's size limit. */
export const CACHE_LIMIT_BYTES = 200 * 1024 * 1024;

export interface PictureKey {
  /** SHA-256 of the layout file. */
  gds: string;
  /** SHA-256 of the layer properties file. */
  lyp: string;
  /** KLayout's version, which draws it. */
  klayout: string;
  box: Box;
  size: PixelSize;
  /** Hidden layers, by "layer/datatype" source. */
  hidden: readonly string[];
}

/** The key's file name: 32 hex characters of SHA-256 and ".png". */
export function pictureName(key: PictureKey): string {
  // Micrometre coordinates to a picometre, so float noise never splits one view into two names.
  const r = (n: number) => Math.round(n * 1e6) / 1e6;
  const text = JSON.stringify({
    gds: key.gds,
    lyp: key.lyp,
    klayout: key.klayout,
    box: [r(key.box.left), r(key.box.bottom), r(key.box.right), r(key.box.top)],
    size: [key.size.width, key.size.height],
    hidden: [...key.hidden].sort(),
  });
  return `${createHash("sha256").update(text).digest("hex").slice(0, 32)}.png`;
}

export function picturePath(dir: string, key: PictureKey): string {
  return join(dir, pictureName(key));
}

/** Marks a cached picture as just used. */
export function touch(path: string, now: Date = new Date()): void {
  try {
    utimesSync(path, now, now);
  } catch {
    // Gone: it is rendered again.
  }
}

/**
 * Removes the pictures used longest ago until the cache holds at most `limit` bytes. Only `.png`
 * files the cache wrote (32 hex characters) are counted or removed. Returns what was removed.
 */
export function pruneCache(dir: string, limit: number = CACHE_LIMIT_BYTES): string[] {
  let files: { path: string; size: number; used: number }[];
  try {
    files = readdirSync(dir)
      .filter((f) => /^[0-9a-f]{32}\.png$/.test(f))
      .flatMap((f) => {
        try {
          const s = statSync(join(dir, f));
          return [{ path: join(dir, f), size: s.size, used: s.mtimeMs }];
        } catch {
          return [];
        }
      });
  } catch {
    return [];
  }
  let total = files.reduce((n, f) => n + f.size, 0);
  const removed: string[] = [];
  for (const f of files.sort((a, b) => a.used - b.used)) {
    if (total <= limit) break;
    try {
      rmSync(f.path, { force: true });
      total -= f.size;
      removed.push(f.path);
    } catch {
      // Left for the next prune.
    }
  }
  return removed;
}

/** The SHA-256 of a file, streamed. */
export function fileHash(path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const h = createHash("sha256");
    createReadStream(path)
      .on("data", (d) => h.update(d))
      .on("error", reject)
      .on("end", () => resolve(h.digest("hex")));
  });
}
