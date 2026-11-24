---
name: to-spec
description: "Turn the design discussion into the chip's specification in docs/spec.md (pinout table, interface, timing or operating conditions, tile budget, verification plan) and bring info.yaml and docs/info.md in step: synthesis, not another interview."
disable-model-invocation: true
license: MIT
metadata:
  upstream-repository: https://github.com/mattpocock/skills
  upstream-skill: to-spec
  upstream-commit: abeeaf95660ba9e8b7c753eb38f441ca707a8823
---

# To spec

Turn what the conversation, the glossary and the ADRs already settle into the design specification. Do not interview the user again: synthesise. Ask only where step 2 says to.

This skill owns the **spec stage**. Its evidence is `docs/spec.md` with every section the stage requires, each with text: TapeLoop checks the file on every `tt_status` call. The stage is advisory, so it never blocks submission, but every later skill works from this file.

## 1. Gather

1. Call `tt_status`: the template, kind (digital or analog), PDK, tile size, and the spec stage's status. If the spec stage is in progress, its reasons name the missing sections.
2. Read `docs/agents/tapeloop.md` (the tile budget, the tracker, the glossary and ADR locations). If it is missing, use the defaults and mention `/setup-tapeloop` once.
3. Read the glossary, the project's ADRs, and any existing `docs/spec.md`. Use the glossary's terms throughout; respect the ADRs.
4. Read the project's real files, not your memory of the template: `info.yaml` (pinout, `clock_hz`, `tiles` and the comment listing valid sizes), the top module in `src/` (the fixed port list), and on digital templates `src/config.json` (the clock period the harden uses) and `test/` (how the template's cocotb tests are set up). On analog projects, also `xschem/`, `sim/` and `mag/` if they exist.

## 2. Check the seams and the gaps

The **seam** is where the tests attach. Propose the highest one that works: on digital templates, the top module's pins, driven by the template's cocotb testbench; a submodule's ports only when a behaviour cannot be reached from the pins in a reasonable number of cycles. On analog projects, the seam is the schematic's ports in an ngspice testbench, and later the extracted layout.

Ask with the `question` tool, in one call:

- whether the proposed seams match the user's expectation (one question per seam, each with a line on what it catches and what it misses);
- one question for each required section the discussion did not settle (a clock frequency nobody chose, a `uio` direction left open). Recommend an answer for each.

If more than two sections are unsettled, stop and suggest `/grill-with-docs` instead of guessing.

## 3. Write docs/spec.md

The path is fixed: the spec stage reads `docs/spec.md`. Write it with the template below. The five sections the stage requires must keep these headings (a heading may continue, as in "Timing assumptions"): **Pinout**, **Interface**, **Timing** (analog: **Operating conditions**), **Tile budget**, **Verification**. Without them the stage stays in progress.

<spec-template>

# {Project title}

{Two or three sentences: what the chip does, for whom, and how someone at the demo board sees it work.}

## Pinout

A table with one row per pin the design uses: pin (`ui[0]`, `uo[3]`, `uio[2]`, `ua[0]`), name (the glossary's word, and the label in `info.yaml`), direction, and meaning (active level, unit, range). List `uio` pins with the direction the design drives through `uio_oe`. Then one line saying what unused inputs and outputs do.

## Interface

How the chip behaves at its pins: what `rst_n` resets and to what, whether `ena` matters, each mode, each register or control the user sets through the pins, and what each output shows when. Write it as observable behaviour, the way a datasheet would.

## Timing assumptions (digital)

The clock frequency and how it relates to the template's clock period; what is counted in cycles; how long reset is held; which inputs arrive asynchronously and how the design treats them; any latency from input to output, in cycles. These are assumptions for the harden and the tests to meet, not results.

## Operating conditions (analog)

Supplies used (1.8 V, and 3.3 V if needed), input and output ranges, loads, bias, and the targets each simulation will measure, each with a unit and a bound. Include the analog spec's limits that apply (path resistance, capacitance, current).

## Tile budget

The size in `info.yaml`, the budget from `docs/agents/tapeloop.md`, and why the design is expected to fit. Say plainly that the real area is known only after a harden (digital) or the layout (analog), and what the plan is if it does not fit.

## Verification plan

Each behaviour from the Interface section, the test that will show it, at which seam, and what counts as a pass: values and cycle counts on digital projects, measured quantities with bounds on analog ones. Name the gate-level test (digital) or the post-layout simulation and LVS (analog). Name what will not be simulated and why.

## Out of scope

What this chip deliberately does not do.

## Decisions

One line per decision that shaped the spec, linking its ADR where there is one.

</spec-template>

Keep only the timing section that fits the project's kind, and drop the "(digital)" or "(analog)" from its heading. Write no RTL, no testbench code and no file paths inside `src/` or `test/` into the spec: they go stale. Describe behaviour.

## 4. Bring info.yaml and docs/info.md in step

The spec, `info.yaml` and the datasheet must say the same thing.

- **info.yaml**: each pinout label matches the Pinout table's name (labels stay short; leave unused pins blank); `description` is the spec's one-line summary; `clock_hz` is the clock frequency in hertz (0 when the design has no clock); `tiles` is the size the spec chose, from the template's valid list. On analog projects, `analog_pins` is the number of `ua` pins used and `uses_vapwr` is true only when the 3.3 V supply is used. Do not change `top_module` or `source_files` here.
- **docs/info.md**: replace the template's placeholder text under "How it works" and "How to test" with text drawn from the Interface and Verification sections, and fill "External hardware" (or say none is needed). Tiny Tapeout's docs check rejects the placeholder text, and this file becomes the shuttle datasheet.

If the clock in the spec differs from the template's clock period in `src/config.json`, say so and ask with the `question` tool whether to change that period now; never change the settings below the file's "do not change" line.

## 5. Check the evidence

Call `tt_status` again. Done when the **spec** stage is passed and **info** is still passed. If spec is in progress, its reasons name the missing or empty section: fix it and check again. If info has problems, fix `info.yaml`.

Offer `tt_docs_check` with the `question` tool ("Run it now" or "Later"): it is Tiny Tapeout's own docs check, the evidence for the docs stage, and the first run may need TapeLoop's tool environment.

## 6. Publish

Read the tracker from `docs/agents/tapeloop.md`.

- **Local Markdown**: the spec file is the record; nothing else to write.
- **GitHub Issues**: offer, with the `question` tool, to open one issue titled after the project that links `docs/spec.md` and lists its Verification plan as a checklist. TapeLoop's guard will ask the user to confirm the `gh issue create` command before it runs.

Finish with what was written, the spec stage's status from `tt_status`, and the next step: `/to-tickets` when the build will take more than one session, else `/implement`. The spec states targets; nothing in it has been built or checked yet.
