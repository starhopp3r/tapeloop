---
name: tdd
description: Test-first chip design. Write the failing testbench before the RTL or the circuit, then just enough design to pass it. Use when building or fixing a behaviour test-first, when the user mentions red-green or test-first, or when writing cocotb tests or ngspice testbenches.
license: MIT
metadata:
  upstream-repository: https://github.com/mattpocock/skills
  upstream-skill: tdd
  upstream-commit: 349eb107553f051004ac8fb48323ba4e0e804193
---

# Test-first chip design

The loop: a test that fails for the right reason, then the least design that makes it pass. This skill is the reference that makes the loop produce tests worth keeping. Consult every section before and during each cycle.

Use the spec's names for pins, signals and modes in test names (in full process, the glossary's), and respect the project's decisions ([SETTINGS.md](../setup-tapeloop/SETTINGS.md)).

## Where it starts and what it leaves

- **Starts from**: a behaviour in `docs/spec.md`, a ticket or a build checklist item. Call `tt_status` first; if the spec stage is not passed, say so and work from what the user has agreed. When the research brief names reference test vectors or a reference model, read that finding in `docs/research.md` and use it as a test's expected values, citing it; a vector from research is a claim until the test runs against it.
- **Leaves**: a recorded test result. On digital templates, a passing `tt_test` (the rtl-test stage). On analog projects, a passing `tt_analog_sim` run of the declared testbenches (the simulation stage), every measurement judged inside its limits.
- **Stops and asks** (with the `question` tool) when the spec does not decide what a test should expect, when a test fails for a reason the spec does not explain, or before changing anything outside `src/`, `test/`, `sim/` and `xschem/`.

Expected values are the agreed values, written exactly: a spec that says 256 cycles per frame gets a test that counts 256, not a number that happens to pass.

## What a good test is

A test checks behaviour at the DUT's ports, the way someone outside the design sees it: values on the pins after a number of clock cycles, or a measured voltage under stated conditions. It survives a rewrite of the logic inside. "Three presses of the count button show 3 on the display" says what exists; "the press counter register increments" says how. See [tests.md](tests.md) for the difference, and [models.md](models.md) for what to put on the far side of a pin.

## The DUT: what the testbench drives

The **DUT** (device under test) is the module the testbench instantiates and drives through its ports. Take it from the spec's Verification plan; do not ask again what the spec settled.

- **Digital**: the default DUT is the top module, through the template's own testbench. Read the real `test/` files (the Makefile, the Verilog testbench wrapper and the Python test module) and add tests the way they are set up there. A submodule is a second DUT only when a behaviour needs too many cycles to reach from the pins.
- **Analog**: the DUT is the circuit in an ngspice testbench in `sim/`, with sources and loads from the spec's Operating conditions. Write testbenches as SPICE files: an xschem testbench needs xschem installed, which TapeLoop never runs in a container.

Ask with the `question` tool only when neither the spec nor the ticket names a DUT and there is a real choice. When the shape of an interface itself is in question, load the module-design skill (`skill:module-design`).

## The loop

### Digital (ihp, sky, gf)

1. **Fail first.** Write one test for one behaviour. Run `tt_test`. It must fail, and for the right reason: an assertion about the behaviour, not a syntax error or a missing file. A compile error is not a failing test; fix it and run again.
2. **Pass.** Write the least RTL that passes it. Run `tt_test` until it passes. If `src/` gained a file, list it in `info.yaml` `source_files` and in the test Makefile's source list.
3. Next behaviour. One DUT, one test, one minimal change per cycle: add exactly one new test before each `tt_test` run.

**Lint** with `tt_lint` when the RTL has changed since the last lint and the tests pass, and before any harden; not after every cycle. tdd ends there: a harden, and the gate-level test that needs its netlist, take several minutes and run only after the user's yes. When they are stale or missing, say so and ask; `tt_gl_test` refusing for want of a netlist is not a reason to harden unasked. A warning about width, an unused or undriven signal, or a latch is a design question: fix it, or explain it from what you read.

**A new test that passes on its first run never failed.** Either the behaviour already exists, or the test cannot fail. Before moving on, show it can fail: name the earlier RTL or the one-line change to the expected value that makes it fail, and say which. Keep a list of the tests that never failed and give it in your report.

`tt_test` passes only when every test passed; its summary names each test. Quote it.

### Analog (sky-analog)

The limits are declared once, in the limits table at the end of the spec's Verification section ([limits.md](limits.md)); `tt_analog_sim` judges every measurement against it. A testbench holds `.meas` lines only, never a limit.

1. **Declare.** If the table lacks the rows for this behaviour, add them with the agreed values, exactly. A row with `-` on both sides is "ran, not judged" and never passes the stage.
2. **Fail first.** Write the testbench: the sources, the load, the analysis, one `.meas` per row, named as the row's Measurement, and the PDK models included with the line the tool's summary gives as `modelsInclude` (TapeLoop keeps the link it points through; never write an absolute path or a link of your own). ngspice reads every path in a testbench from the testbench's own directory, not the project's: from `sim/`, the models are `../.tapeloop/pdk/…` and the circuit `../netlist/<top_module>.spice`. Before the first run has given `modelsInclude`, write the line that way. When the summary has a `docsNote`, add its two lines to `sim/README.md`: they say how to run a testbench without TapeLoop. Run `tt_analog_sim` without `testbench`. With the circuit missing or incomplete it fails: a measurement outside its limits or not produced.
3. **Pass.** Draw or change the schematic until the run passes.
4. **Quote the verdict.** The summary's `judgements` list each measurement, its value, its limits and its verdict, with the spec line it came from: quote them, and account for every name in `unjudged` (a `.meas` with no row).

A run with `testbench` named, or with `record: false`, records nothing: use it for a throwaway check, never as the result.

## Anti-patterns

- **Probing internals**: peeking at internal signals the spec never names, or asserting on a state register's encoding. The test breaks when the logic is rewritten although the pins behave the same.
- **Tautological**: the expected value is computed the way the RTL computes it, so the test can never disagree with the design. Expected values come from the spec, a worked example or a hand calculation.
- **Model drift**: a testbench model on the far side of a pin (a serial peer, an external sensor, a SPICE load) behaves differently from the real device or the spec, so the test passes against behaviour that does not exist. Take every model's timing, polarity and protocol from the spec or datasheet.
- **Testbench first, all of it**: writing every test, then all the RTL. Build one feature at a time: one test, one change, repeat.
- **Unbounded waiting**: a test that waits for a condition with no cycle limit hangs instead of failing. Every wait has a limit taken from the spec.

## Rules of the loop

- A test fails before the design passes it. Only enough design to pass the test in front of you.
- Reset the design at the start of every test, as the spec's Interface says.
- Change inputs away from the active clock edge; check outputs after it.
- Restructuring the RTL is not part of the loop. It belongs to review (the design-review skill, `skill:design-review`).
- Report what ran: the tests, their results and the stage status from `tt_status`. Passing simulations are evidence about the model of the design, not about the chip.
