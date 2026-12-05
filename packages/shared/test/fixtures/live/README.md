# Live information fixtures

What the startup check's sources answered on 2026-11-27 (ADR 0011), reduced to what TapeLoop reads. None is a copy of an upstream file:

- `submission-stats.json`: from https://app.tinytapeout.com/api/shuttles/submission-stats, the sky, gf and ihp shuttles with only the fields TapeLoop reads (`slug`, `deadline`, `tiles_total`, `tiles_used`, `tiles_reserved`). The API's list of submissions is left out.
- `chips.html`: the facts of https://tinytapeout.com/chips/ (each table's run ids and dates, the open table's mark on TTGF26d and its footnote, the prepurchase note), written in minimal markup with the page's table ids, links and structure.
- `cases/`: made-up answers in the same shapes, for the cases the owner named (ADR 0011, Amendments, 2026-11-27): `chips-two-reservations.html` (one shuttle with two reservations and their own release rules, another with a third), `chips-new-mark.html` (marks TapeLoop has not seen, a note that is not a reservation, a mark without a footnote, and a footnote written as an instruction with markup and control characters), `submission-stats-held.json` (a shuttle with no public tiles and tiles held but no note on the page). None is a copy of an upstream file. Nothing here, or anywhere in the repository, comes from app.tinytapeout.com's own code.
- `cases/live-info-2026-12-04.json`: the live cache TapeLoop itself wrote on 2026-12-04 (its own `~/.tapeloop/live-info.json`, version 1, already reduced and validated), when no shuttle had a tile for the public: TTSKY26d and TTSKY26e had closed, TTGF26c and TTGF26d were full (TTGF26d still marked † reserved on the chips page), TTGF26e and TTGF26f held 90 and 110 tiles for workshops (ADR 0011, Amendments, 2026-12-05). The tests read it at 2026-12-04 20:30 in Singapore.
- `refs-ttsky-verilog-template.txt`: the shape of git's smart-HTTP ref advertisement, naming the pinned sky commit as HEAD.

`packages/shared/test/integration/live-sources.test.ts` (`TAPELOOP_INTEGRATION=network`) reads the real sources through the same code.
