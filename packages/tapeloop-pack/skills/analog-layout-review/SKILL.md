---
name: analog-layout-review
description: "Review an analog layout and its export before pushing: run TapeLoop's checks and give two lists, every check TapeLoop ran with its outcome, and the checklist only a person can confirm, each item marked with whether CI's precheck also catches it. Use on a sky-analog project when the layout or export stage is reached, or when the user asks whether the layout is ready."
license: MIT
metadata:
  origin: tapeloop
  upstream-skill: "(none)"
---

# Analog layout review

A layout drawn by hand meets rules TapeLoop can check and rules only a person can confirm. This review keeps the two apart: what was checked, with its outcome, and what the person must look at, so neither list is mistaken for the other.

## 1. Where things stand

1. Call `tt_status`: the layout, drc, lvs, post-layout-sim and export stages, and which are stale.
2. Read `info.yaml` (`tiles`, `analog_pins`, `uses_vapwr`, the `ua` labels), `src/project.v`, and what exists: `mag/<top_module>.mag`, `gds/<top_module>.gds`, `lef/<top_module>.lef`.
3. Read the process as [SETTINGS.md](../setup-tapeloop/SETTINGS.md) says.

## 2. Run the checks

- `tt_analog_drc` when the drc stage is not passed on the current layout.
- `tt_analog_check` when the export stage is not passed on the current files. It checks what it can even with files missing, and says which are missing.
- `tt_analog_lvs` and post-layout `tt_analog_sim` are the analog-flow skill's (`skill:analog-flow`); report their latest results from `tt_status`, and run them only if the user asks.

Account for every warning and error in each summary as [RESULTS.md](../harden/RESULTS.md) says; a `notes` entry (logic in the Verilog stub) is worth saying, with nothing to account for.

## 3. List one: what TapeLoop checked

One line per check, each with its outcome and the evidence: the tool, and the summary's cited line for a failure.

- From `tt_analog_check`'s `checked`, `errors` and `warnings`: `info.yaml`, the GDS and LEF files and their names, the top cell's name, no metal 5 or via4, hierarchy, the LEF's size and every pin against the DEF template for the tile size and supply, the power stripes, the stub.
- From `tt_analog_drc`: Magic DRC with its count and the rules broken, for the `.mag` and, apart (`exported`), for the exported GDS CI checks; its `notes` when nothing is exported yet or the export is older than a `.mag`.
- From `tt_status`: LVS (and which schematic it compared, `schematicSource`), the simulations' verdicts. A stage not run is listed as not run, never as passed.

## 4. List two: the person's checklist

`tt_analog_check`'s summary gives the checklist (`checklist`), taken from the analog spec page. Give every item, in order, each marked from [CHECKLIST.md](CHECKLIST.md) with whether CI's precheck also catches it, and say what the person does to confirm it. Some evidence exists for a few items: say where (the post-layout simulation's verdicts for the path limits, LVS for wiring) without ticking them for the person.

When a layout exists (`mag/<top_module>.mag` or the GDS), ask with the `question` tool which items the person has confirmed, in one call, with the cautious answer first: "Not all yet" (recommended), then "All confirmed". Record nothing as confirmed unless the person says so. With no layout there is nothing to confirm: give the checklist as what to check once it is drawn, and ask nothing.

## 5. What the review leaves

**Light**: the two lists in the reply, and the person's answer in the spec's "Decisions and assumptions" ("checklist confirmed by the user, <date>") only when they confirm. **Full**: also a comment on the layout ticket if there is one; the guard asks before the `gh` write.

When files are missing (no layout yet, on a fresh project), list one shows which checks could not run and why, list two gives the whole checklist as what to check once the layout is drawn, and the next step is the person's: drawing the layout as the analog-flow skill's [STEPS.md](../analog-flow/STEPS.md) says.

Stop and ask before changing any file; a layout fix is the person's work in Magic. Nothing is committed unless the user asks; the guard confirms the commit.

## Report

The two lists, the stages from `tt_status`, and the next step. These are checks of the drawn layout and its files against Tiny Tapeout's rules, and simulations of the circuit; none of them says how the chip behaves in silicon.
