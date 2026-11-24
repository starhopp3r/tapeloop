---
name: diagnosing-bugs
description: "Diagnose a hard bug: a failing cocotb test, a gate-level test that fails where the RTL test passes, X on the outputs, a simulation measurement out of bounds, a failed stage. Build a loop that fails on the bug, shrink it, rank falsifiable hypotheses, probe one at a time, then fix with a regression test. Use when the user says debug or diagnose, or reports something failing or wrong."
license: MIT
metadata:
  upstream-repository: https://github.com/mattpocock/skills
  upstream-skill: diagnosing-bugs
  upstream-commit: abeeaf95660ba9e8b7c753eb38f441ca707a8823
---

# Diagnosing bugs

A discipline for hard bugs. Skip a phase only with a stated reason.

Call `tt_status` first: which stage failed, on which inputs, and the run that is its evidence. Read that run's summary and the log lines it cites, not the whole log. Use the spec's names for pins and signals (in full process, the glossary's) and respect its decisions.

## Phase 1: a loop that fails on this bug

**This is the skill.** With a **tight** loop that fails on this bug and passes once it is fixed, the cause will be found; without one, reading RTL will not find it. Spend the effort here.

Ways to build one, roughly in this order:

1. **The failing test, narrowed**: `tt_test` with `tests` naming only that test. A narrowed run records no stage, so it is safe to repeat.
2. **A new test at the top module's pins** that shows the user's exact symptom (the wrong count on `uo_out` after reset, the missing pulse), when no test shows it yet. Add it the way the project's `test/` files add tests.
3. **RTL against gate level**, when the RTL test passes and the gate-level test fails: see "Gate-level only" below.
4. **Bisection**, when it passed at an earlier commit: with a clean working tree, `git bisect` by hand, a narrowed `tt_test` at each step.
5. **A person in the loop**, when only the bench shows it (the demo board, a PMOD): build a script with the wizard skill (`skill:wizard`) that tells the person what to set and records what they see.

Tighten it: one test, the fewest cycles that show the symptom, a fixed value where the test uses random ones (the log names the seed).

**Done when** you can name one tool call you have already run, with its output, that fails on **the user's symptom**, gives the same verdict every run, and takes seconds. No such call, no Phase 2. If you cannot build one, stop: say what you tried and ask the user for what would let you (a bench observation, a log, a waveform), with the `question` tool.

## Phase 2: reproduce and shrink

Run the loop. Check that it fails the way the user described, not with a nearby failure. Then shrink: cut stimulus, cycles and inputs one at a time, re-running after each cut, until removing anything else makes it pass. The small case narrows the hypotheses and becomes the regression test.

## Phase 3: hypotheses

Write **3 to 5 ranked hypotheses** before testing any. One exception: when the bug arrived with a known commit and its diff points at one line, one hypothesis is enough; say that this is why, and test it. Each is falsifiable: "If <X> is the cause, then <changing Y> makes the test pass, and <Z> moves the failure." A hypothesis with no prediction is a guess: sharpen or drop it. Show the list to the user before probing; they may know which one is already ruled out. Carry on with your ranking if they say nothing.

Causes worth a hypothesis on Tiny Tapeout designs: a register with no reset (X until written); an `initial` block, which synthesis ignores; a blocking assignment in clocked logic; a latch from a combinational path that misses an assignment; a `uio_oe` bit the wrong way; an off-by-one at a counter's wrap; the testbench changing inputs on the active clock edge or starting the clock in an unexpected state.

## Phase 4: probe

Each probe tests one prediction; change one thing at a time.

1. **The waveform first.** Re-run the narrowed test with `waves: "vcd"` and read the signals around the failure with `tt_wave` (a time window, signals by name). It is the debugger.
2. **Tagged log lines** when the waveform cannot show it: a cocotb log line in the test, each starting with one tag such as `[DEBUG-a4f2]`, so one search finds them all at the end. Leave `src/` free of display calls.

## Gate-level only

The RTL test passes and the gate-level test fails: the netlist differs from the RTL in what the test sees.

1. Run the same narrowed test both ways with `waves: "vcd"`: `tt_test`, then `tt_gl_test`. Each summary names the kept dump in its run directory.
2. `tt_wave` with the RTL dump as `file` and the gate-level dump as `against`: where each signal first differs.
3. Work back from the first divergence at the pins toward the registers that drive it. X in the netlist where the RTL has a value usually means a register the reset does not reach, or an `initial` value synthesis dropped.

## Analog

The loop is the testbench with the measurement out of bounds, run with `tt_analog_sim`. Shrink it: fewer sources, one operating point, a shorter transient, the block alone. Compare each measurement with its bound from the spec. Each run records the simulation stage, so run the full testbench last, after the fix.

## Phase 5: fix and regression test

1. Turn the shrunk case into a test at the top module's pins (or the testbench measurement, on analog). If the bug can only be shown by reaching past the ports, record that as a finding: the design's interface hides it (the module-design skill has the terms).
2. Watch it fail.
3. Fix the design.
4. Watch it pass. Then run the original loop, and the full `tt_test` without `tests`, which records the rtl-test stage.
5. Run `tt_lint` if `src/` changed, and stop there. A change to `src/` makes the harden and the gate-level test stale: say so in the report. A harden runs only after the user says yes to it with the `question` tool, as for any harden; a diagnosis never starts one on its own.

## Phase 6: clean up

- The original loop no longer fails.
- The regression test passes, or the missing test point is written down.
- No tagged lines are left: search for the tag.
- Throwaway files are deleted.
- The cause that proved right is stated in the report and, when the work is committed, in the commit message.

Report what ran and what it showed. A passing simulation is evidence about the model of the design, not about the chip.
