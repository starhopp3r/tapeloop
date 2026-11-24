---
name: implement
description: "Build the chip from its spec or a ticket, test-first: tests, RTL or schematic, lint, the stage tools, then a design review."
disable-model-invocation: true
license: MIT
metadata:
  upstream-repository: https://github.com/mattpocock/skills
  upstream-skill: implement
  upstream-commit: abeeaf95660ba9e8b7c753eb38f441ca707a8823
---

# Implement

Build the work described in the spec or the ticket the user names.

## Start

1. If the user passed a ticket, fetch it from the tracker in `docs/agents/tapeloop.md` and state its title. If the reference is ambiguous, ask with the `question` tool.
2. Call `tt_status`. Read `docs/spec.md`, the glossary and the ADRs. If the spec stage is not passed and there is no ticket, ask with the `question` tool whether to write the spec first with `/to-spec` (recommended) or to build from what the user describes now.
3. Read the real files you will change: `info.yaml`, the top module in `src/`, and `test/` (digital) or `xschem/`, `sim/` and `mag/` (analog).
4. Agree the test seams before any test: load the tdd skill (`skill:tdd`), which asks.

## Build

Work in tdd's vertical slices, one behaviour at a time.

**Digital (ihp, sky, gf):**

1. For each behaviour: a failing test, then the RTL, then `tt_test` until it passes, then `tt_lint`. Keep `info.yaml` `source_files` and the test Makefile's source list in step with `src/`.
2. When every behaviour in scope passes, call `tt_status`: rtl and rtl-test should be passed. Fix rtl's reasons if it is not.
3. Ask with the `question` tool whether to harden now ("Harden now" recommended when the tests pass; it takes several minutes and may first need TapeLoop's tool downloads, which the tool asks about itself). Then `tt_harden`, and read its summary: utilisation, worst setup and hold slack, DRC and LVS counts, warnings. Negative slack, a failed DRC or LVS, or utilisation too high for the tile is a stop: report the numbers and ask how to proceed.
4. After a passing harden, `tt_gl_test`.

**Analog (sky-analog):**

1. For each block: the testbench with its bounds, then the schematic, then `tt_analog_sim` until every measurement is inside its bound, compared explicitly.
2. The layout is drawn by a person in Magic. When the schematic stage is done, stop and say so: what to draw, the cell name the top module requires (`mag/<top_module>.mag` by convention), and that the pin template and metal 5 rules apply. Continue when the user says the layout is there.
3. Then `tt_analog_drc`, `tt_analog_lvs`, post-layout `tt_analog_sim` with stage `post-layout-sim`, and `tt_analog_check` for the export.

Stop and ask, with the `question` tool, when a test fails for a reason the spec does not settle, when the spec and the existing design disagree, or before changing anything the spec does not cover.

## Review

Load the design-review skill (`skill:design-review`) with the fixed point set to the commit before this work began. Fix every violation it reports; for each judgement call, fix it or say why not. Re-run the tools the fixes affect.

## Finish

Commit the work to the current branch with a message that names the behaviours built. Do not push: the user pushes with `/ship`.

Report, stage by stage from `tt_status`, what ran and what it showed: tests by name with their result, the harden's numbers quoted from its summary, analog measurements against their bounds. Say which stages are not run or stale. Say nothing about how the chip will behave in silicon; the evidence is about simulations and checks.
