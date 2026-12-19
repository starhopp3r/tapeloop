---
name: to-spec
description: "Turn the design discussion into the chip's specification in docs/spec.md (pinout table, interface, timing or operating conditions, tile budget, verification plan, decisions and assumptions) and bring info.yaml and docs/info.md in step: synthesis, not another interview."
disable-model-invocation: true
license: MIT
metadata:
  upstream-repository: https://github.com/mattpocock/skills
  upstream-skill: to-spec
  upstream-commit: 349eb107553f051004ac8fb48323ba4e0e804193
---

# To spec

Turn what the conversation (and in full process the glossary and the ADRs) already settles into the design specification. Do not interview the user again: synthesise.

This skill owns the **spec stage**. Its evidence is `docs/spec.md` with every section the stage requires, each with text: TapeLoop checks the file on every `tt_status` call. The stage is advisory, so it never blocks submission, but every later skill works from this file.

## 1. Gather

1. Call `tt_status`: the template, kind (digital or analog), PDK, tile size, and the spec stage's status. If the spec stage is in progress, its reasons name the missing sections.
2. Read the settings and the process as [SETTINGS.md](../setup-tapeloop/SETTINGS.md) says. In full process read the glossary and the ADRs, use the glossary's terms throughout and respect the ADRs.
3. Read any existing `docs/spec.md`. `/grill-with-docs` leaves a draft with only "Decisions and assumptions", each line marked **Agreed**, **Assumed** or **Open**. Keep them and their marks; complete the spec around them. Agreed lines bind; an assumed line changes only by a conflict the user answered; an open line research settled becomes assumed, else stays open under "Research".
4. Read the research brief when `tt_status` says "Research: done" or "older than the spec": the top of `docs/research.md` to the end of its "## Brief" (summary and brief). Read a finding or a source only when a decision rests on it. Conflicts with agreed values were put to the user by deep-research; their answers are in the report's "Conflicts with what we agreed" and are binding like any agreed value.
5. Read the project's real files, not your memory of the template: `info.yaml` (pinout, `clock_hz`, `tiles` and the comment listing valid sizes), the top module in `src/` (the fixed port list), and on digital templates `src/config.json` (the harden's timing target, `CLOCK_PERIOD`) and `test/` (how the template's cocotb tests are set up). On analog projects, also `xschem/`, `sim/` and `mag/` if they exist.

## 2. Fill the gaps

List what the conversation agreed, value by value. These are binding: write each exactly as agreed (SETTINGS.md, "Agreed values are binding").

Then find each required section the conversation did not settle (a run clock nobody chose, a `uio` direction left open):

- Settle it with a default and record it under "Decisions and assumptions" as assumed, with a one-line reason, unless the options would give chips the user could tell apart.
- **The test DUT is not a question for a simple digital design.** The tests drive the top module's pins through the template's cocotb testbench; write that in the Verification plan and say so in your report. Propose a submodule as a second DUT only when a behaviour cannot be reached from the pins in a reasonable number of cycles (a one-second tick at the run clock), and then ask. On analog projects the DUT is the schematic in an ngspice testbench, and later the extracted layout.
- Ask the real trade-offs, if any, with the `question` tool in one call, recommended answer first.

If more than two required sections are unsettled, stop and suggest `/grill-with-docs` instead of guessing. Unnamed pins (below) do not count towards the two.

### When no pin is named yet

The user may have chosen to plan the pins later when the project was created: `tt_status`'s info stage then says "Pins not named yet". The Pinout is then part of this run, without being asked for and without a question of its own:

- Take the pins the conversation agreed. Where it left them open, choose them as the pin-planning skill (`skill:pin-planning`) says, the recommended pinouts first, and record them under "Decisions and assumptions" as assumed, with the reason. Pin names do not change the chip, and the user can change them in `/pins` at any time.
- In light process this adds no question. A pin choice the user would notice on the board joins the one `question` call above, never a call of its own.
- Write the labels in section 5.

## 3. The clock: run clock and timing target

Two different values, never merged (digital templates):

- **Run clock: `clock_hz` in `info.yaml`.** The frequency the demo board drives `clk` at when someone selects the project: the board's firmware and Tiny Tapeout Commander set the clock from it, and the datasheet prints it as the project's clock. Write the agreed run clock in hertz, exactly. Use 0 only when the design has no use for a clock. It does not change the harden.
- **Timing target: `CLOCK_PERIOD` in `src/config.json`**, in nanoseconds. The harden checks timing against it; it does not set the clock the board drives. Leave the template's value when the run clock is at or below it: meeting a faster target is margin. If the run clock is faster than the target, say so and ask with the `question` tool whether to change the period; never change the settings below the file's "do not change" line.

The spec's Timing section names both, with their values and where each lives.

## 4. Write docs/spec.md

The path is fixed: the spec stage reads `docs/spec.md`. Write it with the template in [TEMPLATE.md](TEMPLATE.md). The five sections the stage requires must keep these headings (a heading may continue, as in "Timing assumptions"): **Pinout**, **Interface**, **Timing** (analog: **Operating conditions**), **Tile budget**, **Verification**. Without them the stage stays in progress.

Keep only the timing section that fits the project's kind, and drop the "(digital)" or "(analog)" from its heading. Write no RTL, no testbench code and no file paths inside `src/` or `test/` into the spec: they go stale. Describe behaviour.

Research, when there is a report: **every decision that rests on a finding cites it beside the decision**, by its id with a link: `assumed: TX resets high, so release from reset is not a start bit (research [F3.1](research.md#f3-1))`. When the finding is marked "(claim)" or "(read by OCR)" in the report, the citation says so: `(research [F2.1](research.md#f2-1), a claim)`, `(research [F2.4](research.md#f2-4), read by OCR)`. This includes the decisions the grilling agreed: their wording stays exactly as agreed, and the citation goes after it. A decision with no research behind it cites nothing: no citation for show. The "Research" section names the brief's date; each "Unresolved" or "Open questions" item becomes an open question or a risk there. After writing, `tt_status`'s research line says how many findings the spec cites and any citation to fix (a finding that does not exist, or a claim not said to be one); fix those. Point to findings; never copy them. A figure from research stays a claim until TapeLoop's tools confirm it. When research was skipped, that section says so in one line ("Research: skipped by the user, 2026-11-29").

## 5. Bring info.yaml and docs/info.md in step

The spec, `info.yaml` and the datasheet must say the same thing.

- **info.yaml**: each pinout label matches the Pinout table's label (labels stay short; leave unused pins blank), written with `tt_pins`, which writes them through TapeLoop's project model and says where the info stage stands; `description` is the spec's one-line summary; `clock_hz` is the run clock (section 3); `tiles` is the size the spec chose, from the template's valid list. On analog projects, `analog_pins` is the number of `ua` pins used and `uses_vapwr` is true only when the 3.3 V supply is used. Do not change `top_module` or `source_files` here.
- **docs/info.md**: write it as the project-docs skill (`skill:project-docs`) says, from the Interface and Verification sections: it becomes the shuttle datasheet, and Tiny Tapeout's docs check rejects the template's placeholder text.

Then read the three files back and check each agreed value against the list from step 2. Fix any that differs.

## 6. Check the evidence

Call `tt_status` again. Done when the **spec** stage is passed and **info** is passed (a project whose pins were planned later passes info once a pin is named). If spec is in progress, its reasons name the missing or empty section: fix it and check again. If info has problems, fix `info.yaml`.

Run `tt_docs_check`, Tiny Tapeout's own docs check and the evidence for the docs stage, when this run changed `info.yaml` or `docs/info.md`, or `tt_status` shows the docs stage stale or not run; otherwise say it is current ([SETTINGS.md](../setup-tapeloop/SETTINGS.md), "Re-running checks"). No question is needed: the tool asks before any download it needs.

## 7. Publish

- **Light**: the spec is the record; nothing else to write.
- **Full**, tracker in the settings: local Markdown needs nothing more. For GitHub Issues, offer with the `question` tool to open one issue titled after the project that links `docs/spec.md` and lists its Verification plan as a checklist. TapeLoop's guard asks the user to confirm the `gh issue create` command before it runs.

Finish with what was written, the assumptions you made, the spec stage's status from `tt_status`, and the next step: `/implement`, or `/to-tickets` first when the build will take more than one session. The spec states targets; nothing in it has been built or checked yet.
