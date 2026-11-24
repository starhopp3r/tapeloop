---
name: diagnosing-bugs
description: "Diagnose a bug: a failing cocotb test, a gate-level test that fails where the RTL test passes, X on the outputs, a simulation measurement out of bounds, a failed stage. Look at the failing test's waveform first; fix at once when the cause is plain, and fall back to a full diagnosis (shrink, ranked hypotheses, probes) when it is not. Use when the user says debug or diagnose, or reports something failing or wrong."
license: MIT
metadata:
  upstream-repository: https://github.com/mattpocock/skills
  upstream-skill: diagnosing-bugs
  upstream-commit: abeeaf95660ba9e8b7c753eb38f441ca707a8823
---

# Diagnosing bugs

Scale the effort to the bug. Most bugs show their cause in the first look at the failing test's waveform; a few need the full discipline. Use the spec's names for pins and signals (in full process, the glossary's).

## 1. A failing test, then the waveform

1. Call `tt_status`: which stage failed, on which inputs, and the run that is its evidence. Read that run's summary and the log lines it cites, not the whole log.
2. Get one failing test: the one that failed, run alone with `tt_test` and `tests` (a narrowed run records no stage), with `waves: "vcd"`. If no test shows the user's symptom, write one at the top module's pins first, the way the project's `test/` files add tests.
3. Read the waveform at once with `tt_wave`: the pins and the registers that drive them, in a window around the failure the test reports.

If the bug arrived with a recent commit, read that diff beside the waveform.

## 2. Fast path

When the failing test, the recent diff or the first look at the waveform points at one cause, state it in one sentence as a hypothesis ("phase 0 reads the duty register before it is updated"), fix it, and run the narrowed test: it passes, or the hypothesis was wrong and you go to the full diagnosis. Then step 4.

## 3. Full diagnosis

Only when the first look does not explain the failure, and always for a gate-level mismatch:

1. **Shrink** the failing test: cut stimulus, cycles and inputs one at a time, re-running after each, until removing anything else makes it pass. Check it still fails the way the user described.
2. **Three to five ranked hypotheses**, each falsifiable: "if X is the cause, changing Y makes the test pass". Show them to the user, and carry on with your ranking if they say nothing.
3. **Probe** one prediction at a time: the waveform first, then cocotb log lines in the test, each starting with one tag such as `[DEBUG-a4f2]` so one search removes them. Keep display calls out of `src/`.

Causes worth a look on Tiny Tapeout designs:

- a register the reset does not reach: X until it is first written;
- an `initial` block or an initial value, which synthesis drops;
- a `uio_oe` bit with the wrong polarity (1 is output);
- a blocking assignment in clocked logic, or a latch from a combinational path that misses an assignment;
- an off-by-one at a counter's wrap;
- the testbench changing inputs on the active clock edge, or starting the clock in an unexpected state.

**Gate-level mismatch** (the RTL test passes, the gate-level test fails): run the same narrowed test both ways with `waves: "vcd"`, `tt_test` and then `tt_gl_test`; each summary names the dump it keeps. `tt_wave` with the RTL dump as `file` and the gate-level dump as `against` shows where each signal first differs. Work back from the first divergence at the pins to the registers that drive it; X in the netlist where the RTL has a value is usually an unreset register or a dropped initial value.

**Analog**: the failing run's `judgements` name the measurement outside its limits (or not produced) and the spec line of its limits. Shrink a copy of the testbench (one operating point, a shorter transient, the block alone) and run it with `testbench` set to the copy and `limitsFrom` set to the declared testbench: it is judged against the same limits and records nothing. Finish with `tt_analog_sim` without `testbench`, which records the stage.

**No failing test possible** (only the bench shows it): stop and say what you tried. A script that walks the person through the bench and records what they see comes from the wizard skill (`skill:wizard`).

## 4. Finish

1. The test that failed now passes. If it did not fail before the fix (you wrote it after reading the waveform), show that it fails on the unfixed design or name the one-line change that makes it fail. The test drives the top module's pins; if the bug can be shown only by reaching past them, say so: the interface hides it.
2. Run `tt_test` without `tests`, which records rtl-test, and `tt_lint` if `src/` changed. Remove tagged log lines and throwaway files.
3. Stop there. A change to `src/` makes the harden and the gate-level test stale: say so. A harden runs only after the user says yes with the `question` tool, and nothing is committed unless the user asks; the guard confirms the commit, whose message states the cause.

Report the cause, the fix, and what ran: evidence about the simulated design, not about the chip in silicon.
