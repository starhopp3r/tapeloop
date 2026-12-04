# The map and its operations

## The map's sections

The whole effort at low resolution, read once per session. Open tickets are not listed here: they are found by looking for ready tickets.

```markdown
## Destination

What reaching the end looks like: the spec, decision or change. One or two lines.

## Notes

The template and tile budget, skills every session should load, standing preferences for this effort.

## Decisions so far

- <resolved ticket title, as a link to it>: one-line gist of the answer

## Not yet specified

Questions you can see coming but cannot yet state sharply.

## Out of scope

- <what>: why it lies beyond the destination (link to the closed ticket, if any)
```

## Light process: a section of the spec

The map is `## Wayfinder map` at the end of `docs/spec.md`, with the sections above as `###` headings and one more, `### Tickets`. Each ticket is one line:

`- [ ] W3 (grilling) **Which pins carry the sample clock?** Blocked by: W1. Claimed: no.`

- **Create**: add the line, numbered `W1`, `W2` … in the order written.
- **Block**: `Blocked by:` lists ticket numbers, or `none`. Ready when every one listed is ticked.
- **Claim**: set `Claimed: yes` and save before any work.
- **Resolve**: tick the line, put the answer on an indented line under it, and add the line to Decisions so far. A research ticket's answer carries its cited addresses.

The spec stage reads only its own sections, so the map does not change its status.

## Full process, GitHub Issues

- **Map**: one issue labelled `wayfinder:map` with the sections above as its body: `gh issue create --label wayfinder:map --title "<effort>" --body-file <file>`. Create the label first if the repository lacks it (`gh label create`).
- **Ticket**: a child issue with `Part of #<map>` on the first line of its body and the question under `## Question`, labelled `wayfinder:<type>` (`research`, `prototype`, `grilling` or `task`). These are the only labels a map and its tickets carry; triage labels are for build work.
- **Block**: `Blocked by: #<n>, #<n>` on the second line of the body. Write it in the second pass, with real numbers: a placeholder `#<n>` links to an unrelated issue.
- **Ready**: list open issues with `gh issue list --state open --limit 1000 --json number,title,body,assignees` (without `--limit` it stops at 30), keep those whose body starts with `Part of #<map>`, and drop any with an assignee or an open issue in its `Blocked by:` line; first in map order wins.
- **Claim**: `gh issue edit <n> --add-assignee @me`, the session's first write.
- **Resolve**: `gh issue comment <n> --body-file <file>` with the answer, `gh issue close <n>`, then edit the map's Decisions so far.

Research findings that need more than a comment go in `docs/research/<slug>.md`, as the research skill writes them, linked from the ticket.

## Full process, local tracker

- **Map**: `.scratch/<effort>/map.md`.
- **Ticket**: `.scratch/<effort>/issues/<NN>-<slug>.md`, numbered from `01`, with `Type:`, `Status:` (`open`, `claimed` or `resolved`) and `Blocked by:` lines at the top and the question under `## Question`.
- **Ready**: `open` tickets whose `Blocked by:` tickets are all `resolved`; lowest number wins.
- **Claim**: set `Status: claimed` and save before any work.
- **Resolve**: the answer under `## Answer`, `Status: resolved`, then the line in the map's Decisions so far.
