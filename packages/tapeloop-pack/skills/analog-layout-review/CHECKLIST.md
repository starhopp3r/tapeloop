# The person's checklist, against precheck

`tt_analog_check` returns the checklist from https://tinytapeout.com/specs/analog/. This file says, for each item, whether tt-support-tools' precheck (`precheck/precheck.py` at `7d2d2ef5261eb1df16d0bc342834d48a8a276881`, read 2026-11-25; CI runs its current `main`) also catches it in the template's GitHub Actions, and how the person confirms it. The checklist's wording comes from the tool's summary; match items by their subject.

| Checklist item | Precheck in CI | How the person confirms it |
|---|---|---|
| Unused `uo_out`, `uio_out` and `uio_oe` connected to ground ("Do not leave any floating digital output pins in your design.") | No check | In Magic, each unused output pin is wired to VGND (or a conb cell's low output). The Verilog stub does not count: the layout is what is made. |
| Undriven, floating pins tied to ground or conb cells | Only the analog pin rule below, which looks at metal next to `ua` pins | Each pin the circuit does not drive is tied in the layout. |
| The path from each used `ua` pin stays within the sky130A limits (< 500 Ω, < 5 pF, < 4 mA) | No check | The post-layout simulation measures them, when the limits table has rows for them; otherwise from the layout's wire lengths and the circuit's current. |
| The design tolerates the supply drop (about 0.1 V at 20 mA) | No check | The circuit's current from simulation, and a simulation with the supply lowered by the drop. |
| Magic's version matches the PDK | No check; CI's own Magic is 8.3.568 | `magic --version` where the layout was drawn. TapeLoop's image uses CI's version. |
| Every paid-for `ua` pin is wired, and no other `ua` pin touches metal | Yes, the "Analog pin check": metal next to `ua[n]`, or a via inside it, must exist exactly when `n` < `analog_pins` and its label is set | Already caught in CI; the person checks it before pushing to save a run. The check sees metal next to the pin, not whether it reaches the circuit. |
| Simulated with the shuttle's PDK, after extraction (post-layout simulation) | No check | `tt_status`: post-layout-sim passed on the current layout, with the PDK TapeLoop pins. |

Rules from the spec page that precheck does catch, and which TapeLoop already checks locally (`tt_analog_check`, `tt_analog_drc`): the pins against the DEF template ("Pin check"), the power stripes' layer, width and reach ("Pin check") and their `USE POWER`/`USE GROUND` ("Power pin check"), no metal 5 ("KLayout Checks"), the top cell's name ("KLayout Checks"), and Magic DRC. Precheck also checks what TapeLoop does not: a top-level boundary rectangle of exactly the die ("Boundary check"), valid layers ("Layer check"), cell-name characters ("Cell name check"), and the KLayout decks. A layout passing every local check can still fail those in CI.

Hierarchy ("do not flatten the .mag file") has no precheck row; precheck only hints "No sky130 devices present - was the design flattened?" after a Magic DRC failure. `tt_analog_check` warns about a flattened top cell.

Precheck treats a project as analog only when `analog_pins` is above 0; with 0 it compares the layout with the digital block template.
