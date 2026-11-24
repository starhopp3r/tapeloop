---
name: to-spec
description: "Turn the design discussion into the chip's specification in docs/spec.md (pinout table, interface, timing or operating conditions, tile budget, verification plan, decisions and assumptions) and bring info.yaml and docs/info.md in step: synthesis, not another interview."
disable-model-invocation: true
license: MIT
metadata:
  upstream-repository: https://github.com/mattpocock/skills
  upstream-skill: to-spec
  upstream-commit: abeeaf95660ba9e8b7c753eb38f441ca707a8823
---

# To spec

Turn what the conversation (and in full process the glossary and the ADRs) already settles into the design specification. Do not interview the user again: synthesise.

This skill owns the **spec stage**. Its evidence is `docs/spec.md` with every section the stage requires, each with text: TapeLoop checks the file on every `tt_status` call. The stage is advisory, so it never blocks submission, but every later skill works from this file.

## 1. Gather

1. Call `tt_status`: the template, kind (digital or analog), PDK, tile size, and the spec stage's status. If the spec stage is in progress, its reasons name the missing sections.
2. Read the settings and the process as [SETTINGS.md](../setup-tapeloop/SETTINGS.md) says. In full process read the glossary and the ADRs, use the glossary's terms throughout and respect the ADRs.
3. Read any existing `docs/spec.md`. In light process `/grill-with-docs` leaves a draft with only "Decisions and assumptions": those lines are what the conversation agreed. Keep them, and complete the spec around them.
4. Read the project's real files, not your memory of the template: `info.yaml` (pinout, `clock_hz`, `tiles` and the comment listing valid sizes), the top module in `src/` (the fixed port list), and on digital templates `src/config.json` (the harden's timing target, `CLOCK_PERIOD`) and `test/` (how the template's cocotb tests are set up). On analog projects, also `xschem/`, `sim/` and `mag/` if they exist.

## 2. Fill the gaps

List what the conversation agreed, value by value. These are binding: write each exactly as agreed (SETTINGS.md, "Agreed values are binding").

Then find each required section the conversation did not settle (a run clock nobody chose, a `uio` direction left open):

- Settle it with a default and record it under "Decisions and assumptions" as assumed, with a one-line reason, unless the options would give chips the user could tell apart.
- **The test DUT is not a question for a simple digital design.** The tests drive the top module's pins through the template's cocotb testbench; write that in the Verification plan and say so in your report. Propose a submodule as a second DUT only when a behaviour cannot be reached from the pins in a reasonable number of cycles (a one-second tick at the run clock), and then ask. On analog projects the DUT is the schematic in an ngspice testbench, and later the extracted layout.
- Ask the real trade-offs, if any, with the `question` tool in one call, recommended answer first.

If more than two required sections are unsettled, stop and suggest `/grill-with-docs` instead of guessing.

## 3. The clock: run clock and timing target

Two different values, never merged (digital templates):

- **Run clock: `clock_hz` in `info.yaml`.** The frequency the demo board drives `clk` at when someone selects the project: the board's firmware and Tiny Tapeout Commander set the clock from it, and the datasheet prints it as the project's clock. Write the agreed run clock in hertz, exactly. Use 0 only when the design has no use for a clock. It does not change the harden.
- **Timing target: `CLOCK_PERIOD` in `src/config.json`**, in nanoseconds. The harden checks timing against it; it does not set the clock the board drives. Leave the template's value when the run clock is at or below it: meeting a faster target is margin. If the run clock is faster than the target, say so and ask with the `question` tool whether to change the period; never change the settings below the file's "do not change" line.

The spec's Timing section names both, with their values and where each lives.

## 4. Write docs/spec.md

The path is fixed: the spec stage reads `docs/spec.md`. Write it with the template below. The five sections the stage requires must keep these headings (a heading may continue, as in "Timing assumptions"): **Pinout**, **Interface**, **Timing** (analog: **Operating conditions**), **Tile budget**, **Verification**. Without them the stage stays in progress.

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

Supplies used (1.8 V, and 3.3 V if needed), input and output ranges, loads, bias, and the targets each simulation will measure, each with a unit and a bound. Include the analog spec's limits that apply (path resistance, capacitance, current).

## Tile budget

The size in `info.yaml`, the budget from the settings, and why the design is expected to fit. Say that the real area is known only after a harden (digital) or the layout (analog). Plan for a misfit only when the design is large for its tile.

## Verification plan

Each behaviour from the Interface section, the test that will show it, the DUT it drives, and what counts as a pass: values and cycle counts on digital projects, measured quantities with bounds on analog ones. Name the gate-level test (digital) or the post-layout simulation and LVS (analog). Name what will not be simulated and why.

## Out of scope

What this chip deliberately does not do.

## Decisions and assumptions

One line each: the decision, "agreed" (the user chose it) or "assumed" (a default you chose), and a short reason. In full process, link the ADR where there is one.

</spec-template>

Keep only the timing section that fits the project's kind, and drop the "(digital)" or "(analog)" from its heading. Write no RTL, no testbench code and no file paths inside `src/` or `test/` into the spec: they go stale. Describe behaviour.

## 5. Bring info.yaml and docs/info.md in step

The spec, `info.yaml` and the datasheet must say the same thing.

- **info.yaml**: each pinout label matches the Pinout table's label (labels stay short; leave unused pins blank); `description` is the spec's one-line summary; `clock_hz` is the run clock (section 3); `tiles` is the size the spec chose, from the template's valid list. On analog projects, `analog_pins` is the number of `ua` pins used and `uses_vapwr` is true only when the 3.3 V supply is used. Do not change `top_module` or `source_files` here.
- **docs/info.md**: replace the template's placeholder text under "How it works" and "How to test" with text drawn from the Interface and Verification sections, and fill "External hardware" (or say none is needed). Tiny Tapeout's docs check rejects the placeholder text, and this file becomes the shuttle datasheet. A clock it mentions is the run clock.

Then read the three files back and check each agreed value against the list from step 2. Fix any that differs.

## 6. Check the evidence

Call `tt_status` again. Done when the **spec** stage is passed and **info** is still passed. If spec is in progress, its reasons name the missing or empty section: fix it and check again. If info has problems, fix `info.yaml`.

Run `tt_docs_check`, Tiny Tapeout's own docs check and the evidence for the docs stage, when this run changed `info.yaml` or `docs/info.md`, or `tt_status` shows the docs stage stale or not run; otherwise say it is current ([SETTINGS.md](../setup-tapeloop/SETTINGS.md), "Re-running checks"). No question is needed: the tool asks before any download it needs.

## 7. Publish

- **Light**: the spec is the record; nothing else to write.
- **Full**, tracker in the settings: local Markdown needs nothing more. For GitHub Issues, offer with the `question` tool to open one issue titled after the project that links `docs/spec.md` and lists its Verification plan as a checklist. TapeLoop's guard asks the user to confirm the `gh issue create` command before it runs.

Finish with what was written, the assumptions you made, the spec stage's status from `tt_status`, and the next step: `/implement`, or `/to-tickets` first when the build will take more than one session. The spec states targets; nothing in it has been built or checked yet.
