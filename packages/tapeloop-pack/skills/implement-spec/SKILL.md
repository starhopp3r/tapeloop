---
name: implement-spec
description: "Build every item of the spec's Build checklist (or every ticket) in order, test-first, then harden once, review once and commit. Light process ends in one commit; items run in parallel only when they touch different files and the project is in full process or you ask."
disable-model-invocation: true
license: MIT
metadata:
  upstream-repository: https://github.com/mattpocock/skills
  upstream-skill: implement-spec
  upstream-commit: e4d08bbd9e963d9c2ffabefe892a6b2e7f3d1ed1
---

# Implement spec

Build the whole design the spec describes: every open item of its Build checklist (light process) or every ticket (full process), each test-first, then one harden, one review and the commit. Talk to the user about the design and its checklist items.

## 1. Start

1. Read the settings and the process as [SETTINGS.md](../setup-tapeloop/SETTINGS.md) says. Call `tt_status`. Read the research brief (`docs/research.md` from the top to the end of its "## Brief") when `tt_status` shows research; an implementer's task points to it, never copies it.
2. Read `docs/spec.md` and its Build checklist (light), or fetch the tickets from the tracker (full). With neither, stop and suggest `/to-tickets`. Take the items in dependency order: an item is ready when every item blocking it is done.
3. Note the current commit: it is the review's base commit.
4. Load the tdd skill (`skill:tdd`). Take each item's DUT and expected behaviour from the spec; what the spec settled is settled.

## 2. One after another, or in parallel

Build the items **one after another, here**. A Tiny Tapeout design usually lives in one top module and one test module, so items built at the same time would collide in the same files.

Build ready items in parallel only when all of these hold:

- the `subagent` tool is available;
- the project is in full process, or the user asked for parallel work;
- the items touch different files: list the files each item would change (RTL modules, test modules, `info.yaml`, `test/Makefile`) from the spec and the current design, and check that no file appears twice.

When items overlap, say in one line why they are built one after another ("both items change the output logic in `src/project.v`").

## 3. Build each item

For each item in order:

1. A failing test, then the least RTL that passes it, then `tt_test` until it passes, as tdd describes. Keep `info.yaml` `source_files` and the test Makefile's source list in step with `src/`.
2. `tt_lint` when the RTL changed and the tests pass. Explain every warning from the log, fix it, or put it to the user.
3. **Light**: tick the item's checklist line and go on; nothing is committed yet. **Full**: commit the item's files by name with a message naming the behaviour; the guard asks, and the user may allow commits for the rest of the run.

Stop and ask with the `question` tool when a test fails for a reason the spec does not settle, or building shows an agreed value is wrong. Never write a value different from the one agreed.

## 4. Parallel items (only when step 2 allows it)

Mechanics for you, not for the user: tell the user which items are being built at the same time, and leave out working copies and branches.

1. The working copies start from a commit: commit any uncommitted spec, `info.yaml` or `docs/info.md` changes by name first (the guard asks).
2. Run `tt_test` once here, so any tool download is asked about while someone can answer.
3. One `subagent` call, one `implementer` task per ready item, `base` the current commit, `allow` `["git-commit"]`. Each task points to the item and the spec sections, and adds any value agreed in this session that the spec does not hold yet.
4. As each finishes, read its report. An open question or a failing test: ask the user before using it. Otherwise bring it in with `git merge --squash <branch> && git commit -m "<item>: <behaviour>"` in one command (the guard asks), run `tt_test` here (sub-agent results are not evidence), and tick or note the item.
5. When all are in, remove the working copies with `subagent` and `cleanup`.

## 5. Finish

1. `tt_test` (it records rtl-test) and `tt_lint`, if not already current.
2. Ask with the `question` tool before hardening ("Harden now" recommended when the tests pass; several minutes). Then `tt_harden`. Read its summary as [RESULTS.md](../harden/RESULTS.md) says and account for every warning; a harden with an unexplained warning is not finished. Area or placement problems go to the area-fit skill (`skill:area-fit`), negative slack to the timing-closure skill (`skill:timing-closure`).
3. `tt_gl_test`. Failing where rtl-test passes: the gate-level-debug skill (`skill:gate-level-debug`).
4. Load the design-review skill (`skill:design-review`) with the base commit from step 1. Fix every violation here, and re-run the tools the fixes affect.
5. Commit. **Light**: one commit for the whole run, naming every file it changed (RTL, tests, `info.yaml`, the spec's ticked checklist), with a message naming the items built; the guard's dialog is the run's one confirmation. **Full**: commit the review fixes, then close each ticket with a comment citing its evidence (the guard asks before each `gh` write).

Do not push: the user pushes with `/ship`.

## 6. Report

Per item: what was built and its tests. Then the stages from `tt_status`, the harden's numbers quoted from its summary, each warning and what was done about it, the review's findings and fixes, the commit, and each sub-agent's tokens and cost if any ran. Say which stages are not run or stale. The evidence is about simulations and checks, not the chip in silicon.
