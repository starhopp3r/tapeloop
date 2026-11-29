# Tracks: the angles and the researcher's brief

## Angles

Pick the ones that matter for this design.

| Angle | Ask | Sources, free first |
|---|---|---|
| Prior art | Who built this already, how big, how fast? Tiles, utilisation and clock where stated. | `tt_web_search` `tinytapeout` (every Tiny Tapeout project, with tiles and clock), `github` and `github-code` for their RTL; then `web` |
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
Out of scope: <the other sub-questions, so tracks do not overlap>.
Budget: the tools stop you at it. Write each verified claim as you go. End with the report your role describes.
```

Never put a key, a settings file, or anything from `~/.tapeloop` in a brief.

## The check of the spec's numbers

One fresh researcher, after the tracks:

```text
Re-check only these numbers against their primary sources, reading the source yourself (not a snippet):
1. <number> — claimed by <source address, page>, quote "<quote>".
…
For each: confirmed (with the quote you read, the page and today's date), different (with what the source says), or not checkable (why).
```
