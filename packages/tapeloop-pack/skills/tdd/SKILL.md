---
name: tdd
description: Test-first chip design. Write the failing testbench before the RTL or the circuit, then just enough design to pass it. Use when building or fixing a behaviour test-first, when the user mentions red-green, or when writing cocotb tests or ngspice testbenches.
license: MIT
metadata:
  upstream-repository: https://github.com/mattpocock/skills
  upstream-skill: tdd
  upstream-commit: abeeaf95660ba9e8b7c753eb38f441ca707a8823
---

# Test-first chip design

The loop is red, then green: a test that fails for the right reason, then the least design that makes it pass. This skill is the reference that makes the loop produce tests worth keeping. Consult every section before and during each cycle.

Read `GLOSSARY.md` (or where `docs/agents/tapeloop.md` says) so test names use the project's words, and respect the project's ADRs.

## Where it starts and what it leaves

- **Starts from**: a behaviour in `docs/spec.md` or a ticket. Call `tt_status` first; if the spec stage is not passed, say so and work from what the user has agreed.
- **Leaves**: a recorded test result. On digital templates, a passing `tt_test` (the rtl-test stage). On analog projects, a `tt_analog_sim` run (the simulation stage) and each measurement compared with its bound.
- **Stops and asks** (with the `question` tool) when the spec does not decide what a test should expect, when a test fails for a reason the spec does not explain, or before changing anything outside `src/`, `test/`, `sim/` and `xschem/`.

## What a good test is

A test checks behaviour at a seam, the way someone outside the design sees it: values on the pins after a number of clock cycles, or a measured voltage under stated conditions. It survives a rewrite of the logic behind the seam. "Three presses of the count button show 3 on the display" says what exists; "the press counter register increments" says how. See [tests.md](tests.md) for the difference, and [models.md](models.md) for what to put on the far side of a pin.

## Seams: where tests go

A **seam** is the boundary a test drives and observes. Test only at seams agreed with the user. Ask with the `question` tool, one question per proposed seam, each with a line on what it catches and what it misses.

- **Digital**: the highest seam is the top module's pins, through the template's own testbench. Read the real `test/` files (the Makefile, the Verilog testbench wrapper and the Python test module) and add tests the way they are set up there. A submodule's ports are a second seam only when a behaviour needs too many cycles to reach from the pins.
- **Analog**: the seam is the circuit's ports in an ngspice testbench in `sim/` (or an xschem testbench schematic), with sources and loads from the spec's Operating conditions.

When the shape of the interface itself is in question, load the module-design skill (`skill:module-design`) for its vocabulary.

## The loop

### Digital (ihp, sky, gf)

1. **Red.** Write one test for one behaviour. Run `tt_test`. It must fail, and for the right reason: an assertion about the behaviour, not a syntax error or a missing file. A compile error is not red; fix it and run again.
2. **Green.** Write the least RTL that passes it. Run `tt_test` until it passes. If `src/` gained a file, list it in `info.yaml` `source_files` and in the test Makefile's source list.
3. **Lint.** Run `tt_lint` after RTL changes. A warning about width, an unused or undriven signal, or a latch is a design question: fix it or record why it stays.
4. Next behaviour. One seam, one test, one minimal change per cycle: add exactly one new test before each `tt_test` run.

**A new test that passes on its first run was never red.** Either the behaviour already exists, or the test cannot fail. Before moving on, show it can fail: name the earlier RTL or the one-line change to the expected value that makes it fail, and say which. Keep a list of the tests that were never red and give it in your report.

`tt_test` passes only when every test passed; its summary names each test. Quote it.

### Analog (sky-analog)

1. **Red.** Write the testbench first: the sources, the load, the analysis, and one `.meas` per quantity the spec bounds. Run `tt_analog_sim` with that testbench. With the circuit missing or incomplete it fails or measures out of bounds.
2. **Green.** Draw or change the schematic until each measurement is inside its bound.
3. **Compare explicitly.** `tt_analog_sim` passes when ngspice runs without errors; it reports the measurements but does not judge them. After each run, list each measurement, its bound from the spec and whether it is inside. That comparison is the result, not the stage's status.

## Anti-patterns

- **Implementation-coupled**: peeking at internal signals the spec never names, or asserting on a state register's encoding. The test breaks when the logic is rewritten although the pins behave the same.
- **Tautological**: the expected value is computed the way the RTL computes it, so the test can never disagree with the design. Expected values come from the spec, a worked example or a hand calculation.
- **Horizontal slicing**: writing every test first, then all the RTL. Work in vertical slices: one test, one change, repeat.
- **Unbounded waiting**: a test that waits for a condition with no cycle limit hangs instead of failing. Every wait has a limit taken from the spec.

## Rules of the loop

- Red before green. Only enough design to pass the test in front of you.
- Reset the design at the start of every test, as the spec's Interface says.
- Change inputs away from the active clock edge; check outputs after it.
- Refactoring is not part of the loop. It belongs to review (the design-review skill, `skill:design-review`).
- Report what ran: the tests, their results and the stage status from `tt_status`. Passing simulations are evidence about the model of the design, not about the chip.
