---
name: handoff
description: "Write a handoff for the next session: where the chip stands, what was decided, what to do next and which skills to load. Start the next session with tapeloop @<file>."
disable-model-invocation: true
license: MIT
metadata:
  upstream-repository: https://github.com/mattpocock/skills
  upstream-skill: handoff
  upstream-commit: 349eb107553f051004ac8fb48323ba4e0e804193
---

# Handoff

Write a handoff document so a fresh session can carry on the work. If the user passed text, it says what the next session is for: shape the document for that.

## 1. Gather

Make these tool calls together, in one batch:

- `tt_status`: every stage's status and its evidence.
- The process, as [SETTINGS.md](../setup-tapeloop/SETTINGS.md) says.
- `git status --short --branch`, `git log --oneline -10` and `git worktree list` (sub-agent working copies under `.tapeloop/worktrees/` still there).
- For each tool this session ran, its latest run directory under `.tapeloop/runs/`: the summary (`run.json`) and the log it cites. Note paths; do not read logs whole.
- The documents the work lives in: `docs/spec.md` (Decisions and assumptions, Build checklist), and in full process the ADRs, `GLOSSARY.md` and the tickets this session touched.
- `docs/research.md`, when `tt_status` has a research line other than "none": its date and its brief (the top of the file, to the end of "## Brief").

## 2. Write

Write `.tapeloop/handoffs/<UTC time as YYYYMMDDTHHMMSSZ>.md`. If `.tapeloop/handoffs/.gitignore` does not exist, write it first with the one line `*`: handoffs stay out of git, and unlike the temporary directory this folder is not cleared by the system.

Start the document with the UTC date and time you wrote it, and tell the next session that every claim was true then but may have moved on: check `tt_status`, git state and open issues before acting on it.

Sections, each short. Point to files, commits, tickets and run logs; do not copy what they already hold.

- **Purpose**: what the next session is for.
- **Where the chip stands**: one line per stage from `tt_status`: its status and the run directory or CI run that is its evidence. Failed and stale stages first.
- **This session**: what was built, fixed or decided, one line each, with the commit, spec line or ticket that holds it.
- **Not written anywhere yet**: values the user agreed in this session that no file holds, exactly as agreed. If there are none, say so.
- **Open**: unfinished work, failing tests by name, open questions, uncommitted files, working copies left.
- **Next step**: the one thing to do first, as a command or a tool call. When files are uncommitted and the work goes to CI, the first step is committing them (the guard asks), then `/ship`, which refuses a working tree with changes.
- **Research**: when there is a report, its path and date, whether it is older than the spec, its brief copied in as it stands (at most a page), and its "Unresolved" (or, in a Deep report, "Open questions") items. The next session reads this instead of the whole report.
- **Suggested skills**: what the next session should type or load, each with why (`/implement` for checklist item 3; `skill:diagnosing-bugs` for the failing test).

Leave out secrets: tokens, passwords, and personal details the project's files do not already hold.

## 3. Tell the user

Give the path, and how to start the next session from the project directory: `tapeloop @.tapeloop/handoffs/<file>.md`. The file becomes the first message of that session.
