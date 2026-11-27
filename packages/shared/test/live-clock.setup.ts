// Unit tests show live information (ADR 0011) at one fixed time, so "closes in 3 days" and the
// snapshots that show it never drift with the calendar. Both copies of the live module are set:
// the source the shared tests import and the build the pack resolves @tapeloop/shared to.
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setLiveClock as setBuilt, setLiveZone as setBuiltZone } from "@tapeloop/shared";
import { setLiveClock as setSource, setLiveZone as setSourceZone } from "../src/live/live.ts";

/** 27 November 2026, 09:00 UTC: three days before ttsky26d closes (30 November, 20:00 UTC). */
export const LIVE_TEST_NOW = new Date("2026-11-27T09:00:00Z");

setBuilt(() => LIVE_TEST_NOW);
setSource(() => LIVE_TEST_NOW);
// In UTC unless a test names a zone (live.test.ts and live-info.test.ts show others).
setBuiltZone("UTC");
setSourceZone("UTC");

// The startup check's cache stays out of the real ~/.tapeloop: a directory nothing writes.
process.env.TAPELOOP_TEST_LIVE_HOME ??= join(tmpdir(), "tapeloop-unit-live-home-none");
