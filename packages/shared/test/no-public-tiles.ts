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

/**
 * The 2026-12-04 cache with what TapeLoop read from tt-gds-action and the templates' gds.yaml on
 * 2026-12-05 (ADR 0004, Amendments, 2026-12-05, "templates that need newer tools wait"): the sky
 * template's HEAD names ttsky27a and the ihp template's ttihp27a, both at c3bc88b5, which installs
 * LibreLane 3.0.17 (3.1.0.dev8 and the PDK e73adb40 for ihp-sg13cmos5l). The sky-analog
 * template is pinned at its HEAD (d774a89a, ADR 0005, Amendments, 2026-12-05), so no gds.yaml of
 * it is read. Stamped an hour before
 * NO_PUBLIC_TILES_NOW, so fresh with the rest.
 */
export function templatesWaitSources(): LiveSources {
  const at = new Date(NO_PUBLIC_TILES_NOW.getTime() - 3_600_000).toISOString();
  const base = noPublicTileSources();
  const tag = "d".repeat(40);
  const pinned = "df73a1e7b52e940423ff55f9354b2b8140d38cb7";
  const skyHead = "1".repeat(40);
  const ihpHead = "2".repeat(40);
  return {
    ...base,
    heads: {
      ...base.heads,
      "TinyTapeout/ttsky-verilog-template": { at, data: skyHead },
      "TinyTapeout/ttihp-verilog-template": { at, data: ihpHead },
    },
    gdsTags: {
      at,
      data: {
        ttgf26c: pinned,
        ttihp27a: tag,
        ttsky26d: pinned,
        ttsky26e: pinned,
        ttsky27a: "c3bc88b5690120c76e1dbd802544452cd36fa40c",
        ttsky27b: tag,
      },
    },
    workflowTags: {
      [skyHead]: { at, data: "ttsky27b" },
      [ihpHead]: { at, data: "ttihp27a" },
    },
    gdsAction: {
      [tag]: {
        at,
        data: {
          librelane: { "ihp-sg13cmos5l": "3.2.0", sky130A: "3.0.18", gf180mcuD: "3.0.18" },
          precheckPdk: {
            "ihp-sg13cmos5l": "f".repeat(40),
            sky130A: "0536d02d875c8f67dd7cca3902ac457e62f20005",
            gf180mcuD: "e8daeda73ca8f5814dbc0b11d1d05802251a3750",
          },
        },
      },
    },
  };
}
