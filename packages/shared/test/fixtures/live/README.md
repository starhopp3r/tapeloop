# Live information fixtures

What the startup check's sources answered on 2026-11-27 (ADR 0011), reduced to what TapeLoop reads. None is a copy of an upstream file:

- `submission-stats.json`: from https://app.tinytapeout.com/api/shuttles/submission-stats, the sky, gf and ihp shuttles with only the fields TapeLoop reads (`slug`, `deadline`, `tiles_total`, `tiles_used`, `tiles_reserved`). The API's list of submissions is left out.
- `chips.html`: the facts of https://tinytapeout.com/chips/ (each table's run ids and dates, the reserved mark), written in minimal markup with the page's table ids and structure.
- `refs-ttsky-verilog-template.txt`: the shape of git's smart-HTTP ref advertisement, naming the pinned sky commit as HEAD.

`packages/shared/test/integration/live-sources.test.ts` (`TAPELOOP_INTEGRATION=network`) reads the real sources through the same code.
