**GitHub Issues** in {owner/repo}, through the `gh` CLI. TapeLoop's guard asks the user before every `gh` command that writes (its `gh-write` rule); in print and JSON modes those commands are blocked unless the run passes `--tapeloop-allow gh-write`.

- **Create an issue**: `gh issue create --title "…" --body-file <file>`. Write the body to a temporary file first.
- **Read an issue**: `gh issue view <number> --json number,title,body,labels,comments`.
- **List issues**: `gh issue list --state open --limit 1000 --json number,title,labels` (without `--limit` it stops at 30).
- **Sub-issue of a parent**: put `Part of #<parent>` on the first line of the child's body.
- **Blocking**: put `Blocked by: #<n>, #<n>` on the first line of the body. A ticket is unblocked when every issue it lists is closed.
- **Comment**: `gh issue comment <number> --body-file <file>`.
- **Labels**: `gh issue edit <number> --add-label "<label>"` and `--remove-label "<label>"`, with the label strings from the Triage labels section.
- **Close**: comment with the evidence first, then `gh issue close <number>`.

File issues only in the user's own repository. Before the first `gh issue create` of a session, check the target with `gh repo view --json nameWithOwner` and confirm it with the user when it is not theirs (a fork can default to its parent).

**When a skill says "publish to the issue tracker"**: create a GitHub issue.
**When a skill says "fetch the ticket"**: read it with `gh issue view`.
