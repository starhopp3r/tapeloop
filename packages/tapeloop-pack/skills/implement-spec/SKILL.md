---
name: implement-spec
description: "Build the whole spec from its Build checklist or tickets with implementer sub-agents in their own working copies, several at once, integrating each with one commit the guard confirms; then one harden, the gate-level test and one design review."
disable-model-invocation: true
license: MIT
metadata:
  upstream-repository: https://github.com/mattpocock/skills
  upstream-skill: implement-spec
  upstream-commit: abeeaf95660ba9e8b7c753eb38f441ca707a8823
---

# Implement spec

Build every item of the spec's Build checklist (light process) or every ticket (full process) on one **integration branch**, with `implementer` sub-agents doing the building and you integrating, recording the evidence and reviewing.

The items are not a list of steps but a graph with blocking edges: at any time some items are **ready** (open, with every blocker done). Ready items can be built at the same time.

## 1. Start

1. Read the settings and the process as [SETTINGS.md](../setup-tapeloop/SETTINGS.md) says. Call `tt_status`.
2. Read `docs/spec.md` and its Build checklist (light), or fetch the tickets from the tracker (full). With neither, stop and suggest `/to-tickets`.
3. Working copies start from commits, so uncommitted changes to the spec, `info.yaml` or `docs/info.md` would not reach the implementers. Commit them by name first (`git add -- <files> && git commit -m "<message>"`): TapeLoop's guard shows the files and asks, and that is the only confirmation; do not ask with the `question` tool as well.
4. Note the **integration branch**. Light: the current branch. Full: make `tapeloop/<spec-slug>` from the current commit. Note that commit too: it is the review's base commit.
5. Run `tt_test` once here, before any sub-agent starts. Any tool download is asked about now, while you can answer; sub-agents cannot answer. Every test that passes now must still pass after each integration.

## 2. Build in waves

A **wave** is one `subagent` call with one `implementer` task per ready item: `base` is the integration branch's current commit, `allow` is `["git-commit"]`. At most 8 tasks per call; the user's setting caps how many run at once.

- Each task gives pointers, not copies: "Build item <n> of the Build checklist in docs/spec.md, '<title>'. The behaviour is in the spec's <section>; agreed values are in Decisions and assumptions. Base: <commit>." Add any value the user agreed in this session that the spec does not hold yet.
- Items that change the same logic (the same module's always block) go in different waves. Items that only add to the same file (two new tests in one test module) may share a wave; you resolve the overlap when integrating.

## 3. Integrate each finished task

As each task finishes, read its report: Built, Files changed, Tests, Lint, Commit, Open questions.

1. An open question, a failing test or no commit: stop and ask the user with the `question` tool before integrating it.
2. Bring it in with one command: `git merge --squash <its branch> && git commit -m "<item title>: <behaviours built>"`. TapeLoop's guard shows the files and asks: one dialog per item, and the only confirmation. If the merge conflicts, resolve it here, run `tt_test`, then commit the same way.
3. If the user declines the commit, leave the changes staged, stop and ask how to continue.
4. Run `tt_test` on the integration branch: it records the rtl-test stage. A sub-agent's own results are working evidence only.
5. Light: tick the item's checklist line. Full: note the ticket for closing at the end.
6. If items are now ready, start the next wave from the new commit.

## 4. Finish

When every item is integrated:

1. `tt_lint`. Every warning is explained from the log, fixed, or put to the user.
2. Ask with the `question` tool before hardening ("Harden now" recommended when the tests pass; several minutes). Then `tt_harden`. Account for every warning in its summary the way `/implement` does: explained from the cited step log and its details, fixed and re-run, or put to the user. A harden with an unexplained warning is not finished.
3. `tt_gl_test`.
4. Load the design-review skill (`skill:design-review`) with the base commit noted in Start; it hands the review to a reviewer sub-agent. Fix every violation here, in this context, and re-run the tools the fixes affect.
5. Commit the ticked checklist lines and any review fixes in one commit, by name; the guard asks. The work is not finished while the ticks are uncommitted.
6. Remove the working copies: `subagent` with `cleanup` set to the run id, and list what it removed.
7. Full: close each ticket with a comment citing its evidence (the guard asks before each `gh` write; say how many to expect). Report the integration branch; merging it and `/ship` are the user's.

Do not push.

## 5. Report

Per item: what was built, its commit, its tests. Then the stages from `tt_status`, the harden's numbers quoted from its summary, each warning and what was done about it, the review's findings and fixes, and each sub-agent's tokens and cost with the total. Say which stages are not run or stale. Say nothing about how the chip will behave in silicon.

## Without sub-agents

If the `subagent` tool is not available (plain Pi, or you are a sub-agent), build the items one at a time here, test-first with the tdd skill (`skill:tdd`), and say so in the report's first line.
