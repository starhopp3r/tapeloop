# A Deep run

The standard a Deep run meets (ADR 0014, Amendments, 2026-11-30). `tt_research` enforces the budgets, the rounds, the stop reason, the check and the report's shape; the rest is yours.

## Breadth

- All six angles are considered; one is left out only with a reason the dialog shows.
- Five to eight tracks, each with 20 steps (`research.deepTrackSteps`): enough to follow a thread to its primary source.
- Prior art searches every shuttle and PDK: `tt_web_search` `tinytapeout` (each result names its PDK), then `github-code` for the RTL and configuration.

## Rounds

After each round, read every report as a whole, then write the draft `docs/research.md` in the Deep shape: every part, the tables filled as far as the round got. Start one `research-reviewer` sub-agent on it. Its task names the draft, REPORT.md's "A Deep report", `docs/spec.md` and `.tapeloop/grilling.json`, and says nothing about how the research went: it has not seen it, and judges the draft alone. It records its verdict with `tt_research_verdict`. Then write down your own:

1. **Gaps**: what a decision still needs and no source gave. Each names its decision.
2. **Contradictions**: where two sources disagree on something a decision rests on. Both are quoted in the report; neither is smoothed over.
3. **Single sources**: a finding a decision rests on with one origin, where a second could exist.

Call `tt_research` `action: round` with them and at most four tracks aimed at the reviewer's gaps and yours (10 steps each, `research.deepRoundSteps`). `round` adds the reviewer's gaps that matter and every **thin part** of the draft: a required part that is empty or only "None.", or a Prior designs table with no cell count or utilisation for half its designs or more. Each round-2 or round-3 brief names the gap it settles, what the earlier rounds found (with links), and the second source a single-source finding needs. Up to three rounds. The gathering stops when the reviewer finds no gap that matters (and no part is thin), or the budget ends (the run's cap, 300 by default, `research.deepCreditCap`), or after round 3, or when the user runs `/stop-research`; `round` says which.

**A gap public sources cannot close** is closed in the report, not by leaving it: the part says, in a paragraph that begins "Not published", what was tried (two addresses or searches at least) and why it failed, and where else the figures could come from. For a prior design, "Not published" is allowed only after `tt_prior_figures` checked both the shuttle repository's stats folder and its layout, and the paragraph says so with their addresses; the figures could then come from a harden here (`/harden-prior`) or the author. The reviewer accepts such a paragraph; an unexplained "not stated" is a gap.

## Depth

- Follow citations back to the primary source: the datasheet, the standard, the project's own repository at a commit, not a blog that quotes them.
- Read the relevant sections of the actual datasheet or standard with `tt_web_read` `pages` or `find`, never a whole long document.
- For prior designs, `tt_prior_figures` gives each one's figures from Tiny Tapeout's shuttle repository at a recorded commit: the harden's published stats (logic cells, utilisation, timing at its own `CLOCK_PERIOD`), and its layout measured with the pinned KLayout as a cross-check, or for the figures when there are no stats. Put its row in the table as it is, label and link included. Read their source and configuration for how they are built. A declared `clock_hz` is the run clock the author asked for, not a measured speed.

## Sources

- **Target**: 30 distinct sources read (`research.deepMinSources`). A source counts as read when `tt_web_read` returned its own text: a page, a repository file, or pages of a document; not a search snippet, a refused or failed read, or an error page. Below the target, finish records the research as partial.
- **Two sources**: every finding a decision rests on is marked "(decision: <the decision>)" and cites two independent sources (different GitHub owners or different sites) wherever two exist. Where only one exists (a project's own repository is the only record of it), mark it "(one source: <why no second exists>)". `finish` refuses a decision finding with one origin and no reason.

## Method and sources

The report's Method says the rounds and tracks, the sources read and their origins, the credits used and **left** (`tt_research status`), why the gathering stopped in `round`'s words, and what the **reviewer** said at the end. Its Sources list every source read, grouped by sub-question, each with the date read: `tt_research` `action: sources` gives it; finish refuses a report that leaves one out.

## Checking

After the rounds, `tt_research` `action: check` with every figure the spec will depend on; one fresh researcher with `pass: check` re-reads each source itself (12 steps in all, `research.checkSteps`). The report's "## Checks" lists each figure with its verdict: confirmed, different (with what the source says), or not checked (why).

## Progress and stopping

The status line below the editor shows the depth, the round, the tracks, sources read against the target, their origins and the credits. `tt_research` `action: status` gives the same with searches, reads, documents and refusals: the Method section's figures. `/stop-research` ends the gathering at once; the report is written from what was verified and recorded as partial.
