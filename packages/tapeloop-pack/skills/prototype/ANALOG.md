# Analog prototype

A throwaway SPICE testbench that answers one question about a circuit before it goes into the schematic: does this topology reach the output range, is this bias current enough, does a divider ratio hold under the load. sky-analog projects only.

## 1. State the question

The quantity in doubt, the condition it is measured under, and the value from the spec's Operating conditions that would settle it. Put the question as the first comment line of the testbench.

## 2. The testbench

Write `prototype/<name>/tb.spice`: the circuit as a subcircuit or inline devices, the sources and load from the spec's Operating conditions, one analysis, and one `.meas` per quantity. Include the PDK models from the summary's `models` path, written relative to `prototype/<name>/` (`.lib ../../.tapeloop/pdk/…/sky130.lib.spice tt`); run once without a circuit to get it. No polish: no sweeps or corners nobody asked about.

## 3. Simulate

Run `tt_analog_sim` with `testbench` set to the file. A named testbench records nothing, so the simulation stage and its evidence stay as they were. The prototype is not in the spec's limits table, so the run reports "not judged": read the values from the summary's `measurements` and compare each with the spec's value by hand, saying which you compared.

Change one thing per run (a width, a resistor, the bias) and show the measurement after each, so the user sees what moved it.

## 4. Back to work

The answer is a decision for the spec (the prototype skill says where). The circuit itself is rebuilt in the schematic test-first with the tdd skill, whose testbench in `sim/` and rows in the limits table become the evidence; the prototype's testbench never moves into `sim/`.
