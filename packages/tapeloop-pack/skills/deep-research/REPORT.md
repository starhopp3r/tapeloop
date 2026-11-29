# docs/research.md: the shape

`tt_research` with `action: finish` checks these headings. Keep the order; the brief comes early so later skills read the top of the file and stop at "Findings".

```markdown
# Research: <the design or question, one line>

Researched <YYYY-MM-DD> for <top module>, <PDK>, <tiles> tile(s), run clock <clock>. Based on: <what the grilling recorded, e.g. the decisions in docs/spec.md>.

## Summary

<Two sentences: what was found, and what it means for this design.>

## Brief

<At most one page. What was found and what it means here: the choices it supports, the numbers the spec may use (each still a claim until TapeLoop's tools confirm it), the risks to plan for. Later skills read this section by default.>

Claims, not evidence: <the figures above that only the web or a document says, until tt_synth, tt_harden or tt_test confirms them>.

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
