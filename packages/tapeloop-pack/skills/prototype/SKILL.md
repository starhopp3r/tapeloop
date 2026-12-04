---
name: prototype
description: "Build a throwaway prototype that answers one design question before the design commits to it: a Python model to step a state machine, protocol or counter scheme through awkward cases, or rough RTL synthesised with tt_synth to see whether it fits a tile. Use when the user is unsure the logic behaves right, or which tile size a design needs."
license: MIT
metadata:
  upstream-repository: https://github.com/mattpocock/skills
  upstream-skill: prototype
  upstream-commit: e4d08bbd9e963d9c2ffabefe892a6b2e7f3d1ed1
---

# Prototype

A prototype is **throwaway work that answers one question**. The question decides its shape. Call `tt_status` first: the template's kind and the tile size frame the question.

## Pick a branch

- **"Does this logic behave right?"** A state machine, a protocol on the pins, a counter scheme, what happens when two inputs change in the same cycle. Build a Python model and step it through the awkward cases: [LOGIC.md](LOGIC.md).
- **"Will it fit?"** Which tile size, whether a memory or a multiplier is affordable. Synthesise rough RTL with `tt_synth` (digital templates): [AREA.md](AREA.md).
- **"Does this circuit topology do it?"** (analog). A throwaway SPICE testbench simulated with `tt_analog_sim`, which records nothing for it: [ANALOG.md](ANALOG.md).

The branches give very different results, so a wrong branch wastes the prototype. If the question could be either, ask which with the `question` tool; if no one can answer, pick the one that fits the question's words (behaviour or size), and say which at the top of the prototype.

## Rules for both

1. **Throwaway, and marked so.** A logic model or an analog testbench lives in `prototype/<name>/` at the project root, never in `src/`, `test/` or `sim/`, with the question as its first comment. Rough RTL for an area estimate lives only on a throwaway git branch, `prototype/<name>`.
2. **One command to run.** `python3 prototype/<name>/model.py`, one `tt_synth` call, or one `tt_analog_sim` call with `testbench`.
3. **Show the state.** After every step, print the whole state the question is about, so the user sees what changed.
4. **No polish.** No tests, no error handling beyond what makes it run, no parameters for cases nobody asked about. The point is to learn something fast.
5. **The spec decides, not the model.** A prototype helps the user choose; the choice is written in the spec, and the real tests take their expected values from the spec, never from the model's output.

## Capture the answer

When the prototype has answered its question:

1. Write the answer as a decision: a line in the spec's "Decisions and assumptions" (light: "agreed" when the user chose it, "assumed" with the reason otherwise), or an ADR (full; the domain-modeling skill has the format). Read the process as [SETTINGS.md](../setup-tapeloop/SETTINGS.md) says.
2. Keep the prototype out of the main branch. A logic model or analog testbench stays untracked in `prototype/<name>/`: say in one line that it can be deleted, or kept on a throwaway branch if the user asks. Rough RTL is committed on its throwaway branch (AREA.md); the guard's dialog is the one confirmation.
3. Report the question, the answer, and the case that settled it. A prototype shows how a model behaves, not the chip.
