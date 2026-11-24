# Phase boundaries

A **phase** is a chunk of work inside a session: the interview, writing the spec, building one ticket, a harden and its fixes. It ends when you think "that part is done".

The **boundary** between two phases is the only place to decide how to carry on. In the middle of a phase, carry on.

## The options

| Option | What it does |
|---|---|
| **Continue** | Stay in this session. |
| **`/handoff`, then a fresh session** | Write a handoff document (the stages, what was decided, what is open, the next step), then start the next session with `tapeloop @<file>`. |
| **`/new`** | Start a fresh session. The old one stays in Pi's session list (`/resume`). |
| **`/compact`** | Compress this session and continue from the summary. |

## Choosing

Work top to bottom; the first yes wins.

**1. Can you continue?** Yes when the next phase needs this one verbatim, or the session has room left. Interview to spec is the standard yes: the spec should build on what was said, not on a summary of it. Continuing costs nothing and loses nothing, so rule it out first.

**2. Is this session's context irrelevant to what comes next?** Then `/new`. Each `/implement` of a ticket is the standard case: the ticket, the spec, the glossary and the ADRs carry everything it needs, and the project's files and `tt_status` hold the rest.

**3. Does the next session need this one's thread, but not all of it?** Open work, a bug half diagnosed, decisions not yet written down, or a break before carrying on: `/handoff`, then a fresh session from its file. The handoff points to the evidence and the documents and holds only what they do not.

The cost of a wrong `/new` is one-way: the reasons behind a decision that was never written down are gone. Before `/new`, make sure every decision that matters is in the spec, an ADR or a ticket.

**4. Otherwise, `/compact`.** The context matters and you need to stay in the loop. Tell it what the next phase needs: `/compact keep the pin decisions and the open timing question`.

## Primary and secondary sources

Every option except Continue replaces the session as it happened with a summary of it: `/compact`'s, a handoff, or the documents alone. That trade is worth it only when staying costs more than it saves. TapeLoop's evidence is not affected by any of these: stage results live in the project, and `tt_status` reads them in any session.
