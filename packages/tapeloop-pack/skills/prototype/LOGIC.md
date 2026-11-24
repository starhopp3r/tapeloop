# Logic prototype

A Python model of the logic in question, stepped one clock cycle at a time through the cases that are hard to reason about on paper. It answers behaviour questions: does the state machine handle a press during reset; what does the output show when the duty code changes mid-frame; can the serial protocol lose a bit when enable drops.

## 1. State the question

Before writing code, write down the behaviour and the question in one paragraph, as the first comment of `prototype/<name>/model.py`. A model that answers the wrong question is wasted.

## 2. The model: one step function

Put the logic in one pure function: `step(state, inputs) -> (state, outputs)`, called once per rising clock edge. `state` holds the registers the question is about, by the spec's names; `inputs` and `outputs` use the pin names from the spec's Pinout. No printing or scenario logic inside it.

- Model what the registers hold, not how the RTL will be written.
- Reset is an input: when `rst_n` is low, `step` returns the reset state the spec gives.
- Standard library only, so it runs with any `python3`.

## 3. The driver: scenarios as cycle tables

Below the model, a list of named **scenarios**: each a short description of what it sets up and what to watch, and a list of inputs per cycle. The driver resets, runs each scenario and prints a table: cycle, inputs, the state, outputs, with a mark on rows where something changed. Choose scenarios that show the awkward cases:

- the plain case the spec describes;
- the edges the spec names (the top code, a counter wrapping, a zero-length pulse);
- two things in the same cycle (an input change on the cycle a counter wraps);
- reset or enable changing mid-operation;
- something that should be impossible, to see what the model does.

`python3 prototype/<name>/model.py` runs every scenario; `python3 prototype/<name>/model.py <scenario>` runs one.

## 4. Show it to the user

Run it and show the tables for the scenarios that matter to the question. The useful moments are "wait, that should not happen" and "I expected something else there": those are flaws in the idea, which is what the prototype is for. Add a scenario when the user asks "what if".

## 5. Capture

The answer goes into the spec as the prototype skill says. The step function may guide the RTL's structure, but the tests still take their expected values from the spec: a test computed from the model would pass whatever the model got wrong.
