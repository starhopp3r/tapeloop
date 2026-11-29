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

### <Sub-question 1>

<Findings with inline links: "the reference build used 212 cells ([TL-UART-1 datasheet, p. 6](https://example.com/tl-uart-1.pdf), read 2026-11-29: "used 212 cells")". A number read by OCR: "(read by OCR)".>

### <Sub-question 2>

…

## Conflicts with what we agreed

<Each conflict with an agreed value, the source's quote, and the user's answer once asked; or "None.">

## Unresolved

<Where sources disagree (both quoted) or data is missing, and what would settle it; or "None.">

## Documents not read

<Each document that could not be read and the reason the tool gave (password-protected, over the size limit, parser not built, Docker not running, a type that failed); or "None.">

## Sources

- <Title> — <address>, read <YYYY-MM-DD><, pages read>
```

A later question adds, before "Conflicts with what we agreed":

```markdown
## Added <YYYY-MM-DD>: <the question>

<Its findings, with inline links.>
```

and the brief is rewritten to include it, and its sources join the list.
