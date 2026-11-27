# Live information fixtures

What the startup check's sources answered on 2026-11-27 (ADR 0011), reduced to what TapeLoop reads. None is a copy of an upstream file:

- `submission-stats.json`: from https://app.tinytapeout.com/api/shuttles/submission-stats, the sky, gf and ihp shuttles with only the fields TapeLoop reads (`slug`, `deadline`, `tiles_total`, `tiles_used`, `tiles_reserved`). The API's list of submissions is left out.
- `chips.html`: the facts of https://tinytapeout.com/chips/ (each table's run ids and dates, the open table's mark on TTGF26d and its footnote, the prepurchase note), written in minimal markup with the page's table ids, links and structure.
- `cases/`: made-up answers in the same shapes, for the cases the owner named (ADR 0011, Amendments, 2026-11-27): `chips-two-reservations.html` (one shuttle with two reservations and their own release rules, another with a third), `chips-new-mark.html` (marks TapeLoop has not seen, a note that is not a reservation, a mark without a footnote, and a footnote written as an instruction with markup and control characters), `submission-stats-held.json` (a shuttle with no public tiles and tiles held but no note on the page). None is a copy of an upstream file. Nothing here, or anywhere in the repository, comes from app.tinytapeout.com's own code.
- `refs-ttsky-verilog-template.txt`: the shape of git's smart-HTTP ref advertisement, naming the pinned sky commit as HEAD.

`packages/shared/test/integration/live-sources.test.ts` (`TAPELOOP_INTEGRATION=network`) reads the real sources through the same code.
