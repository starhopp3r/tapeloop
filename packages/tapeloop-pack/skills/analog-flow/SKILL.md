---
name: analog-flow
description: "Take a sky-analog project through its stages in order: the limits in the spec, a testbench and a hand-written SPICE circuit simulated with tt_analog_sim, then the steps a person does by hand (the xschem schematic, the Magic layout, the export), then DRC, LVS, post-layout simulation and the export check. Use on an analog project when the user asks how to build, continue or finish it, or what comes next."
license: MIT
metadata:
  origin: tapeloop
  upstream-skill: "(none)"
---

# Analog flow

The analog flow, one stage at a time: what TapeLoop runs, what a person does by hand, and the evidence each stage takes. TapeLoop simulates and checks; a person draws the schematic and the layout. The skill stops wherever a person takes over and says exactly what to do.

## Start

1. Call `tt_status`. Its stages are the map; work on the first one not passed, and say which stages are stale. When it shows research, read the brief: prior circuits and their measured figures are claims, and a limit in the spec's table is written only as the user agreed it.
2. Read `docs/spec.md` (Operating conditions and the Verification section's limits table), `info.yaml` (`tiles`, `analog_pins`, `uses_vapwr`, the `ua` labels), `src/project.v`, and what exists in `netlist/`, `sim/`, `xschem/`, `mag/`, `gds/` and `lef/`.
3. Read the process as [SETTINGS.md](../setup-tapeloop/SETTINGS.md) says. An analog project is a reason to suggest full process, once.

## The stages

| Stage | TapeLoop does | The person does | Evidence |
|---|---|---|---|
| spec (advisory) | `/to-spec` writes it; simulation needs only the limits table | agrees the limits | the spec stage |
| simulation | the limits rows, the testbench in `sim/`, the circuit in `netlist/`, then `tt_analog_sim` without `testbench` | | every row inside its limits |
| schematic | nothing | draws `xschem/<top_module>.sch` and its symbol, exports its netlist ([STEPS.md](STEPS.md), 1) | the files exist |
| layout | nothing | draws `mag/<top_module>.mag` on the pin template ([STEPS.md](STEPS.md), 2) | the cell exists |
| drc | `tt_analog_drc` | fixes the layout | Magic DRC clean |
| lvs | `tt_analog_lvs` | fixes the layout or the schematic | netgen matches |
| post-layout-sim | `tt_analog_sim` with stage `post-layout-sim` | extracts the layout with parasitics ([STEPS.md](STEPS.md), 3) | every post-layout row inside |
| export | `tt_analog_check` | writes `gds/` and `lef/` from Magic ([STEPS.md](STEPS.md), 4) | the spec's mechanical rules |
| docs | the project-docs skill (`skill:project-docs`) | | `tt_docs_check` |
| precheck, viewer | the precheck skill (`skill:precheck`) after the user's `/ship` | | the template's CI |

Each tool summary's warnings are accounted for as [RESULTS.md](../harden/RESULTS.md) says.

## Simulation: the circuit, test-first

Load the tdd skill (`skill:tdd`) and build each block as it says: the rows in the limits table first (agreed values, written exactly), the testbench with `.meas` lines and the `modelsInclude` line, a run that fails, then the circuit, then a full run of the declared testbenches that passes. If a value the user gave is approximate ("about 0.9 V"), ask the limits with the `question` tool, recommending a band around it.

- **The circuit** is a SPICE subcircuit named after the top module, in `netlist/<top_module>.spice` (its own folder: xschem writes its own netlists in `xschem/`), which the testbench includes and `tt_analog_lvs` uses when there is no `.sch`. Its first two lines say `* Written by hand: the circuit until its xschem schematic is drawn.` and `* Replace this file with xschem's export of xschem/<top_module>.sch.` Its ports follow the top module's analog ports: the `ua` pins it uses, `VDPWR`, `VGND` (and `VAPWR` only with `uses_vapwr`).
- Never hand-write an xschem `.sch` or a Magic `.mag`: drawing them is a person's step, and until they exist the schematic and layout stages stay not started. Say so in the report.
- **`src/project.v`** is the Verilog stub the analog spec uses to blackbox the design: rename the module to the top module and leave it a declaration. Unused digital outputs are tied to ground in the layout, which is what is made.
- A "ran, not judged" result means rows without limits: ask before leaving them so.

## Where the person takes over

When simulation passes, stop and hand over, in this order:

1. **The schematic**: what to draw (the circuit in `netlist/<top_module>.spice`, device by device), where, and how to export its netlist ([STEPS.md](STEPS.md), 1). Once the export exists, `tt_analog_lvs` compares the layout with it instead of the hand-written file.
2. **The layout**: the cell name (`mag/<top_module>.mag`), the pin template for the tile size and supply, and the rules that apply: the pins and power stripes stay where the template puts them, no metal 5, the cell stays hierarchical ([STEPS.md](STEPS.md), 2).
3. **The extraction for post-layout simulation**, once the layout passes DRC and LVS: a manual step in Magic, parasitic capacitance only, with the commands in [STEPS.md](STEPS.md), 3. TapeLoop has no extraction tool, and full resistance-and-capacitance extraction is not covered (it differs in CI's Magic 8.3.568). Say this in the hand-over, so the person knows the post-layout simulation sees capacitance and not wire resistance.

Name each step and stop. Continue when the user says the files are there: run `tt_status` and take the next stage.

## After the layout

1. `tt_analog_drc`; then `tt_analog_lvs`, whose summary says which schematic it compared (`schematicSource`).
2. Post-layout simulation: the rows with Stage `post-layout-sim`, and their testbench, which includes the person's extracted netlist instead of the hand-written circuit ([STEPS.md](STEPS.md), 3). Run `tt_analog_sim` with stage `post-layout-sim` and no `testbench`.
3. `tt_analog_check` once `gds/` and `lef/` exist. Its checklist is for the person: the analog-layout-review skill (`skill:analog-layout-review`) turns it and the checks into the review.

Stop and ask with the `question` tool when a measurement fails for a reason the spec does not settle, or the layout disagrees with the spec (a pin, a supply).

## Report

Stage by stage from `tt_status`: what ran, each measurement with its limits and verdict from `tt_analog_sim`'s `judgements`, DRC and LVS results, the export check, and the person's next step with its file names. Nothing is committed unless the user asks; when it is, the guard confirms. The evidence is about simulations and checks of the circuit and its layout, not the chip in silicon.
