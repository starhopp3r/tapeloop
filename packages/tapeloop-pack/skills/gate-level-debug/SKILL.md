---
name: gate-level-debug
description: "Find why the gate-level test fails where the RTL test passes: run the same failing test on the RTL and on the hardened netlist with VCD, find where the two runs first differ with tt_wave, and work back to the register or testbench step that causes it. Use when tt_gl_test fails, or shows X on the outputs, while tt_test passes."
license: MIT
metadata:
  origin: tapeloop
  upstream-skill: "(none)"
---

# Gate-level debug

The gate-level test runs the project's own testbench against the netlist the harden made, real standard cells instead of the RTL; the template's GDS action runs the same test in CI. When it fails and the RTL test passes, the netlist and the RTL disagree, or the testbench depends on something the RTL simulation hides. Use the spec's names for pins and signals (in full process, the glossary's; [SETTINGS.md](../setup-tapeloop/SETTINGS.md)).

## 1. The netlist and the failure

1. Call `tt_status`. This skill fits when rtl-test is passed and gl-test failed. If harden is stale, the netlist is older than the RTL and the failure may be old: say so, and ask with the `question` tool before hardening again ("Harden now" recommended; several minutes).
2. Read the failing `tt_gl_test` run's summary: which tests failed and the assertion lines it cites. When research has a pitfalls finding, look there for this failure first ([CAUSES.md](CAUSES.md) is checked either way).

## 2. The same test, both ways, with waves

1. Run the failing test alone on the RTL, `tt_test` with `tests` and `waves: "vcd"`, then on the netlist, `tt_gl_test` with the same `tests` and `waves: "vcd"`. A narrowed run records no stage. Each summary names the dump it keeps.
2. `tt_wave` with the RTL dump as `file` and the gate-level dump as `against`, for the top module's outputs (`uo_out`, `uio_out`, `uio_oe`): where each first differs.
3. Work back from the earliest divergence at the pins to the registers that drive it: their values in each dump around that time (`tt_wave` with `signals`). The netlist renames and flattens internal signals, so compare at the pins first, and inside only signals `tt_wave` lists for the gate-level dump.

The first divergence is the evidence: its signal, its time, the RTL value and the netlist value. Explain it before changing anything.

## 3. Causes, most common first

[CAUSES.md](CAUSES.md) lists the causes seen on Tiny Tapeout designs, each with what it looks like in the two dumps and where the fix goes. Match the divergence against it; state one cause as a hypothesis ("`acc` is X in the netlist until the first write: the reset does not reach it"), with the check that would show it wrong.

When none fits, rank three to five hypotheses, each falsifiable, and probe one at a time with the two dumps; the diagnosing-bugs skill (`skill:diagnosing-bugs`) has the discipline.

## 4. Fix and show it

- **In the RTL** (a reset that reaches every register, no reliance on initial values): `tt_test` without `tests` (it records rtl-test), `tt_lint`, then the harden is stale. A harden runs only after the user's yes with the `question` tool; then `tt_gl_test` without `tests`.
- **In the testbench** (when it samples or drives where the netlist's cell delays make the result differ): run the narrowed test both ways again, then `tt_test` and `tt_gl_test` without `tests`, which record rtl-test and gl-test. A test change leaves the harden current.

Agreed values stay as agreed ([SETTINGS.md](../setup-tapeloop/SETTINGS.md)): if the fix would change behaviour at the pins, stop and ask first. Nothing is committed unless the user asks; the guard confirms the commit, whose message states the cause.

**Light**: the cause goes in the reply. **Full**: when the cause is a design rule worth keeping ("every register is reset"), offer to record it as an ADR.

## 5. Report

The first divergence, the cause, the fix, and what ran with its result. A harden left stale by the fix is said to be stale. Evidence is about the simulated netlist, not the chip in silicon.
