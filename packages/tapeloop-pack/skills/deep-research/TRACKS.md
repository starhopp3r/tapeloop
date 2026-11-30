# Tracks: the angles and the researcher's brief

## Angles

Pick the ones that matter for this design.

| Angle | Ask | Sources, free first |
|---|---|---|
| Prior art | Who built this already, how big, how fast? Tiles, logic cells, utilisation and timing at its own clock. | `tt_web_search` `tinytapeout` (every shuttle and PDK, ten results, this PDK first, each with its PDK, tiles and clock), then `tt_prior_figures` with the shuttle and top module for each close design (its published stats and its layout measured, at a recorded commit); `github` and `github-code` for their RTL and configuration; then `web` |
| Architecture | Which ways to build it, and what each costs in area and timing? | Prior art's RTL through `github-code`, `arxiv`, then `web` |
| Standards | What exactly must it meet? The protocol, datasheet or specification. | The primary document: `pdf` or `web` to find it, `tt_web_read` to read it a few pages at a time |
| Limits | What do this PDK and Tiny Tapeout allow that bears on it? | TapeLoop first (`tt_status`, the template's files, the skills' reference files); the web only for what TapeLoop does not know |
| Verification | How did others test it? Reference models, test vectors. | `github-code` for testbenches, then `web` |
| Pitfalls | What went wrong for others? | `github-issues`, errata in datasheets, then `web` |

## A researcher's brief

One task per sub-question, in the `subagent` call's `task`:

```text
Research question: <the sub-question>
Angle: <angle>. Sources: <the kind of source, free first: …>.
Project: <top module> on <PDK>, <tiles> tile(s), run clock <clock>; timing target CLOCK_PERIOD <ns>.
Agreed in the grilling (do not argue with these; report a source that contradicts one as a conflict, with its quote): <values>.
Decisions waiting on this track, most important first: <the open spec decisions and the facts they need>.
Priorities: spend steps first on what a spec decision depends on and is not yet known (the decisions above). A standard fact (<one from this question, e.g. 8N1 sends the least significant bit first>) gets one primary source and one step, then move on.
Out of scope: <the other sub-questions, so tracks do not overlap>.
Two sources: a claim a decision rests on needs two independent sources (different owners or sites) wherever two exist; say when only one exists.
Budget: the tools stop you at it. Write each verified claim as you go. End with the report your role describes.
```

A Deep run's round 2 or 3 brief adds the gap or contradiction the track settles, what the earlier rounds found (with links), and, for a single-source finding, the kind of second source to look for ([DEEP.md](DEEP.md)).

Never put a key, a settings file, or anything from `~/.tapeloop` in a brief.

## The follow-up pass's brief

One researcher, `pass: followup`, after `tt_research followup` opened the pass:

```text
Follow-up pass: these unresolved items, in this order, and nothing else. Steps are shared with the lead (the tools stop you).
1. <item> — settles <the decision>. Known so far: <what the tracks found, with links>.
…
For each: settled (with the quote, link, page and date), or still open (what you tried and what would settle it).
```

## The check of the spec's numbers

One fresh researcher, `pass: check`, after `tt_research check` opened the pass:

```text
Re-check only these numbers against their primary sources, reading the source yourself (not a snippet):
1. <number> — claimed by <source address, page>, quote "<quote>".
…
For each: confirmed (with the quote you read, the page and today's date), different (with what the source says), or not checkable (why).
```
