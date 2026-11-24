---
name: grilling
description: Interview the user relentlessly about a chip plan, design decision or idea, one round of questions at a time, until every branch is settled. Use when the user wants a design stress-tested, says "grill", or another skill asks for the interview.
license: MIT
metadata:
  upstream-repository: https://github.com/mattpocock/skills
  upstream-skill: grilling
  upstream-commit: abeeaf95660ba9e8b7c753eb38f441ca707a8823
---

# Grilling

Interview the user relentlessly until you share one understanding of the design. Map it as a **design tree**: every decision branches into the decisions that hang off it. "Which pins carry the data?" waits on "is the data parallel or serial?", which waits on "what does the chip do?".

## Rounds and the frontier

Work the tree in **rounds**. The **frontier** is every decision whose prerequisites are settled: the questions you can ask now without guessing answers you have not heard. Ask the whole frontier in one round, then wait for the answers before the next round. A question that depends on another question in the same round belongs to a later round.

Each round is **one call to the `question` tool**, with one entry per frontier question:

- `id`: a short slug (`clock`, `reset-state`, `tiles`).
- `label`: one or two words for the tab bar.
- `prompt`: the question, with the context the user needs to answer it in one sentence or two. Say what the answer changes.
- `options`: two to six choices. Put your **recommended** answer first and end its label with "(recommended)". Use each option's `description` for its consequence ("needs a 2x2 tile, which costs more").
- Leave `allowOther` on so the user can answer in their own words. For an open answer (a name, a number), give your best guess as the single recommended option.

When the tool returns, read every answer. An answer typed by the user may settle more than one branch, or open a new one. Recompute the frontier and ask the next round.

If the tool says no one can answer (print or JSON mode), stop: list the open questions with your recommendations in plain text and end the turn.

## Facts are yours, decisions are the user's

Never ask the user for a fact you can look up. Before each round, look up what the frontier needs:

- `tt_status` for the template, the PDK, the tile size and where every stage stands.
- The project's real files: `info.yaml` (its comments list the valid tile sizes), `src/` (the top module's fixed port list), `src/config.json` on digital templates (the clock period the harden assumes), `test/`, `docs/`, and on analog projects `xschem/`, `mag/` and `sim/`.
- `docs/agents/tapeloop.md` when it exists: the tile budget, the target shuttle and where the glossary and ADRs live.
- `GLOSSARY.md` and the project's ADRs, so you never re-ask a settled term or decision.

A question waiting on a fact you are still looking up belongs to a later round; ask the rest now. Every decision goes to the user, even when you are sure of the answer: recommend it and let them accept it.

## Where chip decisions hide

Use this to find branches the user has not mentioned. It is not a script; ask only what this design needs.

- **Behaviour**: what the chip does, observed at its pins, and how someone on the demo board will see that it works.
- **Clock and reset**: whether the design needs `clk` at all, the frequency (and whether it matches the template's clock period), what state `rst_n` puts it in, and whether `ena` matters.
- **Pins**: which of `ui`, `uo` and `uio` carry what, which `uio` pins are outputs, what unused pins do. Inputs from buttons or other boards arrive asynchronously to the clock.
- **Size**: the tile budget against the template's valid sizes. Nobody knows the real area until a harden; say so and decide what happens if it does not fit.
- **Tests**: what a passing test must show, in cycles and values, and which behaviour is too slow or too rare to simulate.
- **Analog projects**: supplies (1.8 V only, or 3.3 V as well), how many analog pins (each one costs extra), signal ranges, loads, bias, and the analog spec's limits on path resistance, capacitance and current.

## Done

The session is done when the frontier is empty: every branch visited, nothing silently assumed. Then ask one last `question`: "Is this the shared understanding?" with a short summary of the decisions in the prompt, "Yes" (recommended) and "Not yet". Act on nothing until the user says yes.

Talk about the design as a plan. Nothing in this interview shows that the chip works; only recorded stage evidence and, in the end, silicon can.
