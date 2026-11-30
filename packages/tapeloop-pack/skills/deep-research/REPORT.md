# docs/research.md: the shape

`tt_research` with `action: finish` checks these headings (Quick and Standard; a Deep report's shape is below). Keep the order; the brief comes early so later skills read the top of the file and stop at the end of "## Brief".

```markdown
# Research: <the design or question, one line>

Researched <YYYY-MM-DD> for <top module>, <PDK>, <tiles> tile(s), run clock <clock>. Based on: <what the grilling recorded, e.g. the decisions in docs/spec.md>.

## Summary

<Two sentences: what was found, and what it means for this design.>

## Brief

<At most one page. What was found and what it means here: the choices it supports, the numbers the spec may use (each still a claim until TapeLoop's tools confirm it), the risks to plan for. Later skills read this section by default.>

Claims, not evidence: <the figures above that only the web or a document says, until tt_synth, tt_harden or tt_test confirms them>.

## Prior designs

<Only when the research covered prior art: the table and the /harden-prior line exactly as in "A Deep report" below.>

## Findings

### F1. <Sub-question 1>

- <a id="f1-1"></a>**F1.1** (claim) The reference build used 212 cells ([TL-UART-1 datasheet, p. 6](https://example.com/tl-uart-1.pdf), read 2026-11-29: "used 212 cells").
- <a id="f1-2"></a>**F1.2** The line idles high between frames ([source](https://example.com/framing), read 2026-11-29: "idles high").

### F2. <Sub-question 2>

…

## Follow-up pass

<What it tried (each item, the decision it settles, the searches and reads) and what it settled, with the finding ids it added; "Skipped: no unresolved item a decision depends on."; or "None: the run was stopped first.">

## Conflicts with what we agreed

<Each conflict with an agreed value, the source's quote, and the user's answer once asked; or "None.">

## Unresolved

<Where sources disagree (both quoted) or data is missing, and what would settle it; or "None.">

## Angles left out

- <angle>: <the one-line reason, as in the plan dialog>

<Every angle of the six (prior art, architecture, standards, limits, verification, pitfalls) that no sub-question covered; "None." when all six were researched.>

## Documents not read

<Each document that could not be read and the reason the tool gave (password-protected, over the size limit, parser not built, Docker not running, a type that failed); or "None.">

## Sources

- <Title> — <address>, read <YYYY-MM-DD><, pages read>
```

**Every finding has an id** (`F<sub-question>.<n>`, with the anchor `<a id="f<q>-<n>"></a>` so `research.md#f1-2` reaches it): `/to-spec` cites a decision's finding by it. Mark a finding **(claim)** when it carries a figure from the web or a document that TapeLoop's tools have not confirmed, and **(read by OCR)** when its figure came from OCR text; both may apply. A finding with no figure (a fact about framing, a pitfall) carries no mark. `tt_research` refuses a report whose findings have no ids.

A later question adds, before "Conflicts with what we agreed":

```markdown
## Added <YYYY-MM-DD>: <the question>

<Its findings, numbered on from the last sub-question (`**F5.1**` …), with inline links.>
```

and the brief is rewritten to include it, and its sources join the list.

## A Deep report

A Deep run's report is thorough. `tt_research` `finish` checks these headings, in this order, each with text ("None." when there is nothing), and the checks after the block.

```markdown
# Research: <the design or question, one line>

Researched <YYYY-MM-DD> (Deep) for <top module>, <PDK>, <tiles> tile(s), run clock <clock>. Based on: <the decisions in docs/spec.md and .tapeloop/grilling.json>.

## Summary
<Two sentences.>

## Brief
<At most one page: what later skills read. The recommendation, the numbers the spec may use (claims), the risks.>

## Prior designs
| Design | Shuttle, PDK | Tile size | Logic cells | Utilisation | Timing at its clock | Figures from |
|---|---|---|---|---|---|---|
<one row per design, as tt_prior_figures gives it>

Harden one locally for a like-for-like comparison: `/harden-prior owner/repo@commit` (asks once; never run unasked).

## Options
| Option | Area | Speed | Pins | Effort | Risk |
|---|---|---|---|---|---|
Recommendation: <one option and why, citing findings>.

## Requirements checklist
- [ ] <what the standard, datasheet or Tiny Tapeout requires, each with its source>

## Limits
<The PDK's, the board's and Tiny Tapeout's limits that apply, each cited.>

## Testing
<How to test it, and the sources of test vectors and reference models, linked.>

## Pitfalls
## Risks
## Findings
<By sub-question and round, each with its id; "(decision: …)" on a finding a decision rests on, with two independent sources or "(one source: …)".>

## Checks
<Each figure the spec depends on: confirmed, different or not checked, from the check pass.>

## Conflicts with what we agreed
## Open questions
## Angles left out
## Documents not read
## Method
<Rounds, tracks, searches, reads, distinct sources read and their origins, documents, credits used and left, minutes; why the gathering stopped, in tt_research's words: "the reviewer found no gap that matters to a decision", "the budget ended", "the 3 rounds are done" or "stopped by the user"; and what the reviewer said at the end, with each round's gaps.>

## Sources
### <sub-question 1>
- <address> — read <YYYY-MM-DD> (page | repository file | document)
### <sub-question 2>
…
```

A part public sources cannot fill keeps its place and says so in a paragraph that begins "Not published": what was tried (two addresses or searches at least), why it failed, and where else the figures could come from.

Checks beyond the headings: no required part (Prior designs, Options, Requirements checklist, Limits, Testing) is empty or thin unless it says "Not published" as above; "Prior designs" is a table naming tiles and clock, with cells and utilisation for at least half its designs; "Options" is a table with a recommendation; "Requirements checklist" is a checklist or a table; "Testing" links its sources; "Method" says the rounds, tracks, sources, credits used and left, the stop reason and what the reviewer said; "Sources" lists every source the run read (all depths); every "(decision: …)" finding cites two origins or says "(one source: …)". A Deep report has "Open questions" instead of "Unresolved" and no "Follow-up pass": its rounds replace it.

## The prior-designs table (every depth)

Columns: Design | Shuttle, PDK | Tile size | Logic cells | Utilisation | Timing at its clock | Figures from. Each row comes from `tt_prior_figures` and says where its figures came from: "published in the shuttle repository's stats" (the harden's own metrics), "measured from the published layout" (TapeLoop's KLayout measurement; no timing: "not available from the layout"), "hardened locally" (`/harden-prior`), or "a published claim" (a web page or README), with the link, the commit and the date. A design on another PDK says so and that its figures are not directly comparable. Logic cells leave out fill, decap, tap, endcap and antenna cells; utilisation is logic area over core area. None of these figures is evidence for any stage of this design. Below the table, one line offers `/harden-prior owner/repo@commit` for the closest design in the table, with that design's own repository and commit (`tt_prior_figures` gives them: "Its own repository"). The brief names the figures that bear on whether this design will fit (the closest designs' tile size, logic cells and utilisation). `tt_research finish` checks the columns, a label on every row and the /harden-prior line.
