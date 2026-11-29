# The spec template

The template `/to-spec` writes `docs/spec.md` from ([SKILL.md](SKILL.md), step 4). Keep only the timing section that fits the project's kind.

<spec-template>

# {Project title}

{Two or three sentences: what the chip does, for whom, and how someone at the demo board sees it work.}

## Pinout

A table with one row per pin the design uses, with these columns: **Verilog port bit** (`ui_in[0]`, `uo_out[3]`, `uio_in[2]` or `uio_out[2]`, `ua[0]`, `clk`, `rst_n`), **info.yaml pin** (`ui[0]`, `uo[3]`, `uio[2]`, `ua[0]`; a dash for `clk` and `rst_n`, which have no entry), **label** (exactly as written in `info.yaml`), **direction**, and **meaning** (active level, unit, range). The two names are the same pin: the RTL uses the first, the datasheet and the demo board the second. List `uio` pins with the direction the design sets through `uio_oe`. Then one line saying what unused inputs and outputs do.

## Interface

How the chip behaves at its pins: what `rst_n` resets and to what, whether `ena` matters, each mode, each register or control the user sets through the pins, and what each output shows when. Write it as observable behaviour, the way a datasheet would.

## Timing assumptions (digital)

The run clock (`clock_hz`) and the timing target (`CLOCK_PERIOD`), each with its value; what is counted in cycles and what that gives at the run clock (an output frequency, a tick); how long reset is held; which inputs arrive asynchronously and how the design treats them; any latency from input to output, in cycles. These are assumptions for the harden and the tests to meet, not results.

## Operating conditions (analog)

Supplies used (1.8 V, and 3.3 V if needed), input and output ranges, loads, bias, and what each simulation measures, in words. Include the analog spec's limits that apply (path resistance, capacitance, current). The pass limits themselves go only in the Verification section's limits table.

## Tile budget

The size in `info.yaml`, the budget from the settings, and why the design is expected to fit. Say that the real area is known only after a harden (digital) or the layout (analog). Plan for a misfit only when the design is large for its tile.

## Verification plan

Each behaviour from the Interface section, the test that will show it, the DUT it drives, and what counts as a pass: values and cycle counts on digital projects, measured quantities with limits on analog ones. Name the gate-level test (digital) or the post-layout simulation and LVS (analog). Name what will not be simulated and why.

Analog: end the section with the limits table, one row per measured quantity, as [limits.md](../tdd/limits.md) describes: the one place the limits are written, with the agreed values exactly.

## Out of scope

What this chip deliberately does not do.

## Research

One line: "Brief of <date> in docs/research.md", or "skipped by the user, <date>", or "none". Then the open questions and risks from the report's "Unresolved", one line each. Findings are not copied here.

## Decisions and assumptions

One line each: the decision, "agreed" (the user chose it) or "assumed" (a default you chose), and a short reason. In full process, link the ADR where there is one. A decision that rests on a research finding ends with `(research [F<q>.<n>](research.md#f<q>-<n>))`, adding ", a claim" or ", read by OCR" when the report marks the finding so; a decision with none cites nothing.

</spec-template>
