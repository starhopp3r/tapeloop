---
name: implement
description: "Build the chip from its spec, a ticket or a checklist item, test-first: tests, RTL or schematic, lint, the stage tools, every tool warning accounted for, a design review, then a commit the guard confirms with the user."
disable-model-invocation: true
license: MIT
metadata:
  upstream-repository: https://github.com/mattpocock/skills
  upstream-skill: implement
  upstream-commit: 349eb107553f051004ac8fb48323ba4e0e804193
---

# Implement

Build the work described in the spec, the ticket or the build checklist item the user names.

## Start

1. Read the settings as [SETTINGS.md](../setup-tapeloop/SETTINGS.md) says. If the user passed a ticket, fetch it (and the spec it belongs to, if any) from the tracker (full process) or find the item in the spec's Build checklist (light), and state its title. If the reference is ambiguous, ask with the `question` tool.
2. Call `tt_status`. Read `docs/spec.md`, the research brief (`docs/research.md` from the top to the end of its "## Brief") when `tt_status` shows research (prior designs, pitfalls, reference test vectors), and in full process the glossary and the ADRs. If the spec stage is not passed and there is no ticket, ask with the `question` tool whether to write the spec first with `/to-spec` (recommended) or to build from what the user describes now.
3. Read the real files you will change: `info.yaml`, the top module in `src/`, `src/config.json`, and `test/` (digital) or `netlist/`, `sim/`, `xschem/` and `mag/` (analog).
4. Note the commit you start from (`git rev-parse HEAD`): the review's base commit.
5. Load the tdd skill (`skill:tdd`). Take the test DUT and the behaviours to test from the spec's Verification plan. What the spec settled is settled: do not ask the user to agree it again.

## Build

Build one feature at a time, as tdd describes: a test that fails, the least design that passes it, then the next.

**Digital (ihp, sky, gf):**

1. For each behaviour: a failing test, then the RTL, then `tt_test` until it passes. Keep `info.yaml` `source_files` and the test Makefile's source list in step with `src/`.
2. **Lint at the right times**: run `tt_lint` when the RTL in `src/` has changed since the last lint and the tests pass, and always before a harden. A test-only change needs no lint.
3. When every behaviour in scope passes, call `tt_status`: rtl and rtl-test should be passed. Fix rtl's reasons if it is not.
4. Ask with the `question` tool whether to harden now ("Harden now" recommended when the tests pass; it takes several minutes and may first need TapeLoop's tool downloads, which the tool asks about itself). Then `tt_harden`, and read its summary as [RESULTS.md](../harden/RESULTS.md) says. Utilisation over the tile or a placement failure: load the area-fit skill (`skill:area-fit`). Negative setup or hold slack: load the timing-closure skill (`skill:timing-closure`). DRC, LVS or antenna counts above zero: report them and ask how to proceed.
5. After a passing harden, `tt_gl_test`. Failing where rtl-test passes: load the gate-level-debug skill (`skill:gate-level-debug`).

**Analog (sky-analog):** load the analog-flow skill (`skill:analog-flow`) and follow it stage by stage: the limits rows, the testbench and the hand-written circuit test-first, then the stop where a person draws the schematic and the layout, then DRC, LVS, post-layout simulation and the export check. Continue past a stop when the user says the files are there.

## Every warning is accounted for

Read every tool summary (`tt_lint`, `tt_harden`, a test run's problems, the analog checks) as [RESULTS.md](../harden/RESULTS.md) says: each warning ends explained from the cited lines, fixed and re-run, or put to the user with the `question` tool, and the report says which. A harden with an unexplained warning is not finished: do not move on to the review or the commit.

## Agreed values

Values the user agreed (the run clock, pins, widths, tile size, reset behaviour) are binding, as SETTINGS.md says. If building shows one is wrong or impossible, stop and ask before writing anything different.

Stop and ask, with the `question` tool, when a test fails for a reason the spec does not settle, when the spec and the existing design disagree, or before changing anything the spec does not cover.

## Review

Load the design-review skill (`skill:design-review`) with the base commit from Start so it reviews all commits and changes made in this session; it hands the review to a reviewer sub-agent with a fresh context. Fix every violation it reports here; for each judgement call, fix it or say why not. Re-run the tools the fixes affect.

## Commit

1. If the work came from the spec's Build checklist, tick the lines whose evidence is now recorded.
2. Show the user a short summary of what changed, one line per file. Leave out the `tt/` checkout and anything a tool generated.
3. Commit those files by name, in one command (`git add -- <files> && git commit -m "<message>"`), with a message that names the behaviours built. TapeLoop's guard shows the user the files the commit would take and asks; that is the only confirmation, so do not ask separately with the `question` tool.
4. If the guard reports that the user declined, leave the changes uncommitted and say so. In print and JSON modes the guard blocks the commit unless the run allows `git-commit`; say that too.

Do not push: the user pushes with `/ship`.

## Report

Stage by stage from `tt_status`, what ran and what it showed: tests by name with their result, the harden's numbers quoted from its summary, each warning and what was done about it, analog measurements with their limits and verdicts from `tt_analog_sim`'s summary. Say which stages are not run or stale, and whether the work was committed. Say nothing about how the chip will behave in silicon; the evidence is about simulations and checks.
