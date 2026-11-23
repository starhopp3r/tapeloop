# Architecture Decision Records

An ADR records one significant decision: what we chose, why, and what it costs. Write an ADR when a decision would be expensive to reverse, when it picks between real alternatives, or when CLAUDE.md says it needs one.

## Files

- One decision per file, named `NNNN-short-title.md`, with a four-digit number that is never reused (`0001-wrap-pi-as-tapeloop-cli.md`).
- Numbers go up in the order decisions are made. `0001` is reserved for the mechanism TapeLoop uses to wrap and brand Pi.
- Do not rewrite an accepted ADR. To change a decision, write a new ADR and set the old one's status to `Superseded by NNNN`.
- To correct a fact in an accepted ADR without changing its decision, add a dated entry to a `## Corrections` section at the end of that ADR. Leave the original text as it is. A changed decision still needs a new ADR.

## Template

```markdown
# NNNN. Title in the imperative ("Wrap Pi with a branded launcher")

- Status: Proposed | Accepted | Superseded by NNNN | Deprecated
- Date: YYYY-MM-DD

## Context
The problem, the constraints, and the facts it rests on. Cite each fact's source
(Pi docs/ or examples/ file, template repo and commit, tinytapeout.com URL).

## Options
Each option considered, with its main trade-off.

## Decision
What we chose, stated in one or two sentences.

## Consequences
What becomes easier, what becomes harder, and what we must now maintain or watch.
```
