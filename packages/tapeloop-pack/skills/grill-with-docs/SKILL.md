---
name: grill-with-docs
description: Interview the user about the chip plan (clock, reset, pins, tiles, test plan) and record the terms in the glossary and the decisions in ADRs as they settle.
disable-model-invocation: true
license: MIT
metadata:
  upstream-repository: https://github.com/mattpocock/skills
  upstream-skill: grill-with-docs
  upstream-commit: abeeaf95660ba9e8b7c753eb38f441ca707a8823
---

# Grill with docs

A relentless interview about the chip the user wants to build, which leaves a paper trail: a glossary of the design's language and ADRs for the decisions that are hard to reverse.

## Start

1. Call `tt_status`. Note the template, its kind (digital or analog), the PDK, the tile size and where the spec stage stands. If there is no project, stop and say that `/new-project` creates one.
2. Read `docs/agents/tapeloop.md`. If it is missing, carry on with the defaults (`GLOSSARY.md`, `docs/adr/`) and mention once that `/setup-tapeloop` records the tile budget and the issue tracker.
3. Read what already exists: `info.yaml`, `docs/spec.md`, `GLOSSARY.md`, the project's ADRs and `docs/info.md`. Settled terms and decisions are not re-asked.

## Interview

Load the grilling skill (`skill:grilling`) and the domain-modeling skill (`skill:domain-modeling`), and run them together: grilling drives the rounds through the `question` tool, domain-modeling sharpens each term and writes it down as it settles. After each round, update `GLOSSARY.md` with the terms that round settled before asking the next round.

The plan is settled when the design tree covers at least these branches. Skip a branch only when the user decides it does not apply, and record why.

**Digital (ihp, sky, gf):**

- What the chip does and how someone at the demo board sees it work.
- The clock: needed or not, its frequency, and how it relates to the template's clock period in `src/config.json`.
- Reset: what `rst_n` puts into a known state, and whether `ena` matters.
- Pins: each signal's pin, the direction of every `uio` pin, and what unused pins do.
- Inputs from outside (buttons, other boards): synchronised or not, debounced or not.
- Size: the tile budget against the sizes in the template's `info.yaml` comment, and what happens if the harden does not fit.
- The test plan: which behaviours a cocotb test must show, in cycles and values.

**Analog (sky-analog):**

- What the circuit does, its inputs and outputs as voltages or currents.
- Supplies: 1.8 V only, or the 3.3 V supply as well.
- Analog pins: how many (each costs extra), and which `ua` pin carries what; digital pins it also uses.
- Operating conditions: signal ranges, loads, bias, and the analog spec's limits on path resistance, capacitance and current.
- Size: 1x2 or 2x2 tiles.
- The verification plan: which simulations, what each measures, and the bound that counts as a pass.

## Leave

When the user confirms the shared understanding:

- `GLOSSARY.md` holds every term the interview settled.
- An ADR exists for each decision the user agreed to record.
- Nothing in `src/`, `test/` or `info.yaml` has changed: this skill plans, it does not build.

Finish with a short list of the decisions and the files you wrote, and suggest `/to-spec` to turn them into the design specification. Say that nothing has been built or checked yet.
