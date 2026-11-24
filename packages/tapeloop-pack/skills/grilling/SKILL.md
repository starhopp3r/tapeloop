---
name: grilling
description: Interview the user about a chip plan, design decision or idea until every branch of the design is settled, by the user's answer or by a stated default. Light process proposes defaults in one bundle and asks only real trade-offs; full process interviews thoroughly. Use when the user wants a design stress-tested, says "grill", or another skill asks for the interview.
license: MIT
metadata:
  upstream-repository: https://github.com/mattpocock/skills
  upstream-skill: grilling
  upstream-commit: abeeaf95660ba9e8b7c753eb38f441ca707a8823
---

# Grilling

Reach one shared understanding of the design with the user. Map it as a **design tree**: every decision branches into the decisions that hang off it. "Which pins carry the data?" waits on "is the data parallel or serial?", which waits on "what does the chip do?".

Read the process (light or full) and the rules for deciding and asking in [SETTINGS.md](../setup-tapeloop/SETTINGS.md). Scale the interview to the design: an 8-bit PWM generator needs a handful of decisions, not a questionnaire.

## Facts are yours

Never ask the user for a fact you can look up. Before asking anything, look up:

- `tt_status` for the template, the PDK, the tile size and where every stage stands.
- The project's real files: `info.yaml` (its comments list the valid tile sizes), `src/` (the top module's fixed port list), `src/config.json` on digital templates (the harden's timing target, `CLOCK_PERIOD`), `test/`, `docs/`, and on analog projects `xschem/`, `mag/` and `sim/`.
- `docs/spec.md`, and in full process `GLOSSARY.md` and the ADRs, so you never re-ask a settled term or decision.

Look these up yourself, between rounds, not through sub-agents: they are a few reads, and the next question needs them in front of you.

## Settle every branch

Every branch ends settled, in one of two ways, and nothing is silently assumed:

- **Decided by the user**: you asked, recommended an answer, and the user chose.
- **Assumed**: you chose a sensible default and said so with a one-line reason. The user sees every assumption and can change it.

Decide yourself, with a one-line reason, anything a beginner cannot judge and any sensible answer handles, as SETTINGS.md lists. Never raise a problem the design plainly does not have. Ask only where the options lead to different chips the user would notice.

## Light process

1. Draft the whole tree yourself from the idea, the template's files and common practice. Settle every branch with a default.
2. Sort the branches. A **trade-off** is a branch where the options give chips the user would tell apart (a pin plan that needs a serial protocol, what the top code means, a second tile). Everything else is an **assumption**.
3. Ask once, in **one call to the `question` tool**:
   - First entry, the bundle: "Here is what I will assume; change anything you like." List every assumption in the prompt, one short line each, numbered. Options: "Use these (recommended)" and "Change something" (the user types the change).
   - Then one entry per trade-off, recommended option first. A design the size of an 8-bit PWM generator has at most two.
4. Apply the answers. If a change opens a new trade-off, ask that one alone. Otherwise the accepted bundle and the answers are the shared understanding: do not ask for it again.

## Full process

Work the tree in **rounds**. The **open questions** are the decisions whose prerequisites are settled: the ones you can ask now without guessing answers you have not heard. Ask them all in one round, then wait. A question that depends on another in the same round belongs to a later round. Settle the rest by stated assumptions, and show them in the round's prompt so the user can overrule them.

When no question is open, ask one last `question`: "Is this the shared understanding?", with a short summary of the decisions and the assumptions in the prompt, "Yes" (recommended) and "Not yet". Act on nothing until the user says yes.

## The question tool

Each entry of a `question` call has:

- `id`: a short slug (`clock`, `reset-state`, `tiles`).
- `label`: one or two words for the tab bar.
- `prompt`: the question, with the context the user needs in one sentence or two, and what the answer changes.
- `options`: two to six choices. Put your **recommended** answer first and end its label with "(recommended)". Use each option's `description` for its consequence ("needs a 2x2 tile, which costs more").
- Leave `allowOther` on so the user can answer in their own words.

Read every answer: a typed answer may settle more than one branch, or open a new one. If the tool says no one can answer (print or JSON mode), stop: list the assumptions and the open questions with your recommendations in plain text and end the turn.

## Where chip decisions hide

Use this to find branches; it is not a script.

- **Behaviour**: what the chip does at its pins, and how someone at the demo board sees that it works.
- **Clock**: two separate values. The **run clock** is the frequency the demo board drives `clk` at when someone selects the project; it becomes `clock_hz` in `info.yaml` and the datasheet's clock. The **timing target** is the harden's `CLOCK_PERIOD` in `src/config.json`; it changes only when the run clock is faster than it. A design with no use for a clock has run clock 0.
- **Reset and enable**: what `rst_n` puts into a known state, in the template's reset style unless the behaviour needs otherwise; whether `ena` matters.
- **Pins**: which of `ui`, `uo` and `uio` carry what, which `uio` pins are outputs, what unused pins do. Inputs from switches or other boards arrive asynchronously; synchronise them (an assumption, not a question).
- **Size**: the tile budget. Raise what happens if the harden does not fit only when the design is large for its tile (memories, wide multipliers, many registers), or an earlier harden came close.
- **Tests**: what a passing test must show, in cycles and values. For a simple digital design, the tests drive the top module's pins: an assumption.
- **Analog projects**: supplies (1.8 V only, or 3.3 V as well), how many analog pins (each one costs extra), signal ranges, loads, bias, and the analog spec's limits on path resistance, capacitance and current. These are mostly trade-offs.

Talk about the design as a plan. Nothing in this interview shows that the chip works; only recorded stage evidence and, in the end, silicon can.
