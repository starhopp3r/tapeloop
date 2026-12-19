---
name: pr
description: "Use when writing a pull request body for a chip project: summary, test and harden evidence, the layout render, and the merge danger."
license: MIT
metadata:
  upstream-repository: https://github.com/mattpocock/skills
  upstream-skill: pr
  upstream-commit: 349eb107553f051004ac8fb48323ba4e0e804193
  credits: The upstream skill's Summary section follows Dex Horthy's show-me skill (HumanLayer).
---

# Pull request body

Use this template:

```markdown
## Summary

<the smallest view that makes the change clear>

## Evidence

<tests, harden numbers, the layout render, CI>

## Merge danger

**Reversible before tapeout:** <yes or no>

<optional: why>

**Affects:** <one or two words>

<optional: what it could affect>
```

Skip preambles and keep prose short. Use the spec's names (the glossary's, in full process).

## Summary

Pick the smallest view that shows the point, and place it next to the sentence it supports:

- **Pin changes**: a before-and-after of the spec's Pinout rows, as a `diff` block.
- **Module structure**: a short tree of modules, with the top module as the wrapper over the core.
- **Behaviour**: a state machine or sequence in plain-text pseudocode, or a timing sketch in cycles.
- **Analog**: the block's ports and the measurement targets that changed.

Use one, sometimes two. Do not paste RTL.

## Evidence

Gather it from TapeLoop's records, never from memory. Call `tt_status` first: quote only results that are current for the change, and mark anything stale or not run as such.

- **Tests**: the rtl-test result from the latest `tt_test` (tests by name, passed of total) and the gate-level result from `tt_gl_test`. For a bug fix, the test that failed before and passes now.
- **Harden numbers** (digital): from the summary of the latest passing `tt_harden` on these inputs: utilisation, cell count, worst setup and hold slack, DRC and LVS counts. Name the run directory. If the harden is stale or missing, say "not hardened on this change".
- **Layout render**: run `tt_render` after a harden to see it yourself; a PR body cannot embed a local file, so link the CI's `gds_render` artifact or the GitHub Pages viewer from `tt_ci_status` once CI has run.
- **Analog**: each measurement against its bound from the latest `tt_analog_sim` runs, the DRC and LVS results, and `tt_analog_check`.
- **CI**: the jobs from `tt_ci_status` for the pushed commit, by stage.

Evidence shows what was simulated and checked. Do not write that the chip works.

## Merge danger

**Reversible before tapeout.** Yes when the change is easy to walk back before the shuttle closes: internal logic, tests, docs. No when it reaches what others build on: the pinout, the tile count, the top module's name, or anything submitted to a shuttle.

**Affects.** What the change could affect: the demo-board wiring, the datasheet, the gate-level test, timing at the clock, area in the tile, the analog pins.

## Opening the pull request

The branch must be on GitHub first; the user pushes with `/ship`, or the guard asks before any `git push`. Write the body to a temporary file and create the pull request with `gh pr create --body-file <file>`. TapeLoop's guard asks the user to confirm that command before it runs.
