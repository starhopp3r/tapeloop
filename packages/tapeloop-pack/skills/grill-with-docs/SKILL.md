---
name: grill-with-docs
description: "Settle the chip plan (behaviour, clock, reset, pins, tiles, tests) with the user: light process proposes defaults in one bundle and asks only real trade-offs; full process interviews thoroughly and records the glossary and ADRs."
disable-model-invocation: true
license: MIT
metadata:
  upstream-repository: https://github.com/mattpocock/skills
  upstream-skill: grill-with-docs
  upstream-commit: abeeaf95660ba9e8b7c753eb38f441ca707a8823
---

# Grill with docs

Settle the plan for the chip the user wants to build, scaled to its size. A small design gets one bundle of defaults and a question or two; a large one gets a full interview with a paper trail.

## Start

1. Call `tt_status`. Note the template, its kind (digital or analog), the PDK, the tile size and where the spec stage stands. If there is no project, stop and say that `/new-project` creates one.
2. Read the settings and the process as [SETTINGS.md](../setup-tapeloop/SETTINGS.md) says. If the settings file is missing, carry on in light process with the defaults, and say in one line, in your first reply, that `/setup-tapeloop` records the settings. Do not stop or ask about it.
3. Read what already exists: `info.yaml`, `docs/spec.md`, `docs/info.md`, and in full process `GLOSSARY.md` and the project's ADRs. Settled terms and decisions are not re-asked.

## Interview

Load the grilling skill (`skill:grilling`) and follow its light or full process; every question goes through the `question` tool, as grilling describes. In full process also load the domain-modeling skill (`skill:domain-modeling`) to sharpen terms as they settle.

The plan is settled when every branch below is decided by the user or assumed with a stated reason. Branches that do not apply to this design are assumed away in one line ("no external hardware: none needed").

**Digital (ihp, sky, gf):**

- What the chip does and how someone at the demo board sees it work.
- The run clock (`clock_hz`, what the demo board drives) and the timing target (`CLOCK_PERIOD` in `src/config.json`), as grilling describes. Keep them apart.
- Reset: what `rst_n` puts into a known state, and whether `ena` matters.
- Pins: each signal's pin, the direction of every `uio` pin, and what unused pins do.
- Inputs from outside (switches, other boards): synchronised, and debounced only when the behaviour needs it. Decide this yourself with a one-line reason.
- Size: the tile budget against the sizes in the template's `info.yaml` comment.
- The test plan: which behaviours a cocotb test must show, in cycles and values, driven at the top module's pins unless a behaviour cannot be reached from them.

**Analog (sky-analog):**

- What the circuit does, its inputs and outputs as voltages or currents.
- Supplies: 1.8 V only, or the 3.3 V supply as well.
- Analog pins: how many (each costs extra), and which `ua` pin carries what; digital pins it also uses.
- Operating conditions: signal ranges, loads, bias, and the analog spec's limits on path resistance, capacitance and current.
- Size: 1x2 or 2x2 tiles.
- The verification plan: which simulations, what each measures, and the bound that counts as a pass.

An analog design is a reason to suggest full process (SETTINGS.md), in one line, if the project is in light.

## Leave

When the shared understanding is reached:

- **Light**: write a draft `docs/spec.md`, or add to the one there: the project title as its heading, a one-line summary, and a `## Decisions and assumptions` section with one line per decision, marked "agreed" (the user chose it) or "assumed" (a default you chose), each with a short reason, as to-spec's template has it. Write nothing else: the spec stage stays in progress until `/to-spec` writes the other sections.
- **Full**: write `GLOSSARY.md` once, now, with every term the interview settled, and an ADR for each decision the user agreed to record (domain-modeling has the formats).
- In both: nothing in `src/`, `test/` or `info.yaml` has changed, and `docs/spec.md` holds no section but the decisions. This skill plans; it does not build.

Finish with a short list: the decisions the user made, the assumptions you made (one line each, with the reason), and the files you wrote. Say that nothing has been built or checked yet.

## Hand over to research

Then load the deep-research skill (`skill:deep-research`) on the design just agreed, in this same turn. Its plan dialog is the only question it asks: the user can go, edit the list or skip. After it (or after a skip), suggest `/to-spec`. A design that already has a current `docs/research.md` (`tt_status` says "Research: done") goes straight to `/to-spec`.
