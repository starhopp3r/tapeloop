# A Deep run

The standard a Deep run meets (ADR 0014, Amendments, 2026-11-30). `tt_research` enforces the budgets, the rounds, the stop reason, the check and the report's shape; the rest is yours.

## Breadth

- All six angles are considered; one is left out only with a reason the dialog shows.
- Five to eight tracks, each with 20 steps (`research.deepTrackSteps`): enough to follow a thread to its primary source.
- Prior art searches every shuttle, not only this PDK: `tt_web_search` with `tinytapeout-all`, then `github-code` for the RTL.

## Rounds

After each round, read every report as a whole and write down:

1. **Gaps**: what a decision still needs and no source gave. Each names its decision.
2. **Contradictions**: where two sources disagree on something a decision rests on. Both are quoted in the report; neither is smoothed over.
3. **Single sources**: a finding a decision rests on with one origin, where a second could exist.

Call `tt_research` `action: round` with the gaps and contradictions and at most four tracks aimed at them (10 steps each, `research.deepRoundSteps`). Each round-2 or round-3 brief names the gap it settles, what the earlier rounds found (with links), and the second source a single-source finding needs. Up to three rounds. The gathering stops when no gap that matters to a decision remains, or the budget ends (the run's cap, 300 by default, `research.deepCreditCap`), or after round 3, or when the user runs `/stop-research`; `round` says which, and the report's Method says it in the tool's words.

## Depth

- Follow citations back to the primary source: the datasheet, the standard, the project's own repository at a commit, not a blog that quotes them.
- Read the relevant sections of the actual datasheet or standard with `tt_web_read` `pages` or `find`, never a whole long document.
- For prior designs, read their source, configuration (`info.yaml`, `src/config.json`) and published results (the shuttle's project page, a GDS action summary or the README), and fill the comparison table: size in tiles, cell count, utilisation and clock, where stated; "not stated" otherwise. A declared `clock_hz` is the run clock the author asked for, not a measured speed.

## Sources

- **Target**: 30 distinct sources read (`research.deepMinSources`). A source counts as read when `tt_web_read` returned its own text: a page, a repository file, or pages of a document; not a search snippet, a refused or failed read, or an error page. Below the target, finish records the research as partial.
- **Two sources**: every finding a decision rests on is marked "(decision: <the decision>)" and cites two independent sources (different GitHub owners or different sites) wherever two exist. Where only one exists (a project's own repository is the only record of it), mark it "(one source: <why no second exists>)". `finish` refuses a decision finding with one origin and no reason.

## Checking

After the rounds, `tt_research` `action: check` with every figure the spec will depend on; one fresh researcher with `pass: check` re-reads each source itself (12 steps in all, `research.checkSteps`). The report's "## Checks" lists each figure with its verdict: confirmed, different (with what the source says), or not checked (why).

## Progress and stopping

The status line below the editor shows the depth, the round, the tracks, sources read against the target, their origins and the credits. `tt_research` `action: status` gives the same with searches, reads, documents and refusals: the Method section's figures. `/stop-research` ends the gathering at once; the report is written from what was verified and recorded as partial.
