// The state of 2026-12-04, when no shuttle had a tile for the public (ADR 0011, Amendments,
// 2026-12-05): the live cache TapeLoop wrote that day (fixtures/live/cases/live-info-2026-12-04.json),
// read at 20:30 in Singapore, a few minutes after it was written, so every value is fresh.
import { fileURLToPath } from "node:url";
import { type LiveSources, readLiveCache } from "../src/live/live.ts";

/** 2026-12-04 20:30 in Singapore: three days before the gf shuttles close (7 December, 20:00 UTC). */
export const NO_PUBLIC_TILES_NOW = new Date("2026-12-04T12:30:00Z");

/** The cache's sources: TTSKY26d and e closed, TTGF26c and d full, TTGF26e and f held for workshops. */
export function noPublicTileSources(): LiveSources {
  return readLiveCache(
    fileURLToPath(new URL("fixtures/live/cases/live-info-2026-12-04.json", import.meta.url)),
  );
}
