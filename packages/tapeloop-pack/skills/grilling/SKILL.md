---
name: grilling
description: "Interview the user about a chip plan, design decision or idea until every decision is settled: map every decision first (tt_decisions), confirm what the project already answers in one batch per topic, ask each judgment alone with its options and costs, follow up on new decisions and conflicts, and stop when the user says that's enough, marking the rest assumed. Use when the user wants a design stress-tested, says \"grill\", or another skill asks for the interview."
license: MIT
metadata:
  upstream-repository: https://github.com/mattpocock/skills
  upstream-skill: grilling
  upstream-commit: 349eb107553f051004ac8fb48323ba4e0e804193
---

# Grilling

Reach one shared understanding of the design with the user, until every decision the spec needs is settled: agreed by the user, or assumed and marked so. Decisions hang off each other: "Which pins carry the data?" waits on "is the data parallel or serial?", which waits on "what does the chip do?"; order the map that way.

Read the process (light or full) and the rules for deciding and asking in [SETTINGS.md](../setup-tapeloop/SETTINGS.md). Scale the map to the design, never the thoroughness: every decision is settled, and the batches keep what the project already answers to one question per topic.

## Facts are yours

Never ask the user for a fact you can look up. Before asking anything, look up:

- `tt_status` for the template, the PDK, the tile size and where every stage stands.
- The project's real files: `info.yaml` (its comments list the valid tile sizes), `src/` (the top module's fixed port list), `src/config.json` on digital templates (the harden's timing target, `CLOCK_PERIOD`), `test/`, `docs/`, and on analog projects `xschem/`, `mag/` and `sim/`.
- `docs/spec.md`, and in full process `GLOSSARY.md` and the ADRs, so you never re-ask a settled term or decision.

Look these up yourself, before the map and between questions, not through sub-agents: they are a few reads, and the next question needs them in front of you. Facts that need the web are for research, after the grilling: make them open decisions.

## Map every decision first

Before asking anything, work out every decision the spec will need for this design and call `tt_decisions` with `action: map`. Group them into topics, in this order unless the design needs another: purpose and use; inputs, outputs and pins; behaviour and protocol; clock and reset; speed; area and tile size; how it will be tested; how it will be shown working on the demo board; risks and unknowns; out of scope. Add a topic the design needs; drop one only with a one-line reason (`dropped`). The tool refuses a map that leaves a default topic out without one.

Each decision is one of two kinds:

- **Known**: the project's files or Tiny Tapeout's documents already answer it (the top module's ports, the tile sizes, the reset style the template uses, the test driver). Give the answer as `proposal` and where it comes from as `source`. These are put to the user once per topic, together: "I will assume these; say if any is wrong".
- **Judgment**: it needs the user's judgment, because the options lead to chips the user would tell apart. Give two to five options, recommended first, each with what it costs (area, speed, pins, extra hardware, effort, what is given up). These are asked one at a time.

A known decision is one decision (at most 240 characters), sourced by the file or page that answers it. A choice you propose (an encoding, a bus protocol, a demo plan) is a judgment, however sure you are: give its options and costs. Only what a beginner cannot judge and any sensible answer handles, as SETTINGS.md lists, goes in a batch as your default, sourced "default: <reason>". The tool refuses a known decision sourced as a design assumption or a proposal, or one that bundles several decisions. Never raise a problem the design plainly does not have. Size the map to the design: a PWM generator has a decision or two per topic; a CPU has several per topic (instruction set, registers, memory, program source, address width, demo).

## Ask through the map

Call `tt_decisions` with `action: next` again and again. It asks the next thing (a topic's batch of known decisions, or one judgment decision), shows where the interview is ("Topic 3 of 8: Clock and reset, 2 decisions left here, 9 in all") and offers two ways out on every question: "Not sure: research it first" (the decision stays open for research, its recommendation standing as an assumption) and "That's enough: decide the rest".

After each answer:

- **A typed correction to a batch**: record each with `action: revise`; the items it did not name stand as agreed.
- **An answer that opens a new decision, or conflicts with an earlier answer**: add it with `action: add` (`after` or `conflicts` names the earlier decision). It is asked next. A conflict is always asked, never settled by you.
- **"That's enough"**: the tool decides every remaining decision with its proposal and marks it assumed, not agreed. Ask nothing more.

When `next` says every topic is settled and every fact is looked up, call `action: finish`. Show the user its summary (agreed, assumed, and the open questions handed to research) and write its lines as they are where decisions live.

## Light and full

The interview is the same in both processes. What differs is the paper trail: light writes the decisions into `docs/spec.md`; full also keeps `GLOSSARY.md` and offers an ADR for each hard-to-reverse decision (domain-modeling has the formats), and ends with one "Is this the shared understanding?" question before acting.

## The question tool

`tt_decisions` builds its own questions. Use the `question` tool directly only outside a grilling (another skill's one question).

Each entry of a `question` call has:

- `id`: a short slug (`clock`, `reset-state`, `tiles`).
- `label`: one or two words for the tab bar.
- `prompt`: the question, with the context the user needs in one sentence or two, and what the answer changes.
- `options`: two to six choices. Put your **recommended** answer first and end its label with "(recommended)". Use each option's `description` for its consequence ("needs a 2x2 tile, which costs more").
- Leave `allowOther` on so the user can answer in their own words.

If a tool says no one can answer (print or JSON mode), stop: list the assumptions and the open questions with your recommendations in plain text and end the turn.

## Where chip decisions hide

Use this to find branches; it is not a script.

- **Behaviour**: what the chip does at its pins, and how someone at the demo board sees that it works.
- **Clock**: two separate values. The **run clock** is the frequency the demo board drives `clk` at when someone selects the project; it becomes `clock_hz` in `info.yaml` and the datasheet's clock. The **timing target** is the harden's `CLOCK_PERIOD` in `src/config.json`; it changes only when the run clock is faster than it. A design with no use for a clock has run clock 0.
- **Reset and enable**: what `rst_n` puts into a known state, in the template's reset style unless the behaviour needs otherwise; whether `ena` matters.
- **Pins**: which of `ui`, `uo` and `uio` carry what, which `uio` pins are outputs, what unused pins do. Inputs from switches or other boards arrive asynchronously; synchronise them (an assumption, not a question).
- **Size**: the tile budget. Raise what happens if the harden does not fit only when the design is large for its tile (memories, wide multipliers, many registers), or an earlier harden came close.
- **Tests**: what a passing test must show, in cycles and values. For a simple digital design, the tests drive the top module's pins: an assumption.
- **Analog projects**: supplies (1.8 V only, or 3.3 V as well), how many analog pins (each one costs extra), signal ranges, loads, bias, and the analog spec's limits on path resistance, capacitance and current. These are mostly trade-offs.

