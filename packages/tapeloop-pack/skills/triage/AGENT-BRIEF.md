# Agent briefs

An agent brief is a comment posted on an issue when it moves to `ready-for-agent`. It is the contract an agent builds from, perhaps days later, without asking anyone: the issue's body and discussion are context, the brief is what counts.

## Principles

**Durable.** The RTL will change before the issue is picked up. Describe behaviour at the pins, ports and their protocol, register and mode names from the spec, and the evidence that shows it done. Leave out file paths and line numbers: they go stale.

**Behaviour, not procedure.** Say what the chip does, not how to write it.

- Good: "While `ena` is high and the duty code is 0, `uo_out[0]` stays low for the whole frame."
- Bad: "In the always block of the PWM module, add a check for zero."

**Acceptance criteria as evidence.** Each criterion is checked by a tool result: a named cocotb test passing in `tt_test`, a stage passed in `tt_status`, a measurement inside its bound in `tt_analog_sim`. Never "works on the chip".

**Explicit scope.** Say what not to change: the agreed pinout, the run clock, the tile size, other behaviours.

**Agreed values exactly.** A brief that touches a value the user agreed quotes it exactly as the spec does.

## Template

```markdown
## Agent brief

**Category:** bug / enhancement
**Summary:** one line: what needs to happen

**Now:** what the chip does at its pins today (for a bug, the wrong behaviour and how it shows: the test, the cycle, the value).

**Wanted:** what it should do afterwards, with the edge cases (reset, enable, the top and bottom codes).

**Interface:** the ports, registers or modes involved, by the spec's names, and any that change.

**Acceptance criteria:**
- [ ] a named test showing <behaviour> passes in tt_test
- [ ] rtl-test passes with every earlier test still passing
- [ ] tt_lint reports no new warning

**Out of scope:**
- what must not change
```

## A good brief (bug)

```markdown
## Agent brief

**Category:** bug
**Summary:** Duty code 255 leaves the output low for one clock per frame

**Now:** With ena high and the duty code 255 on ui_in, uo_out[0] is high for 255 clocks and low for 1 in every 256-clock frame. Confirmed with a narrowed tt_test run.

**Wanted:** The spec's Decisions and assumptions say code 255 means always on: uo_out[0] stays high for the whole frame. Codes 1 to 254 are unchanged.

**Interface:** No port changes. The duty code is still sampled at the start of each frame.

**Acceptance criteria:**
- [ ] a test holding code 255 sees uo_out[0] high on every clock of two whole frames
- [ ] the existing tests for codes 0, 1, 128 and 254 still pass
- [ ] rtl-test passes; tt_lint reports no new warning

**Out of scope:**
- the meaning of code 0
- the frame length (256 clocks, agreed)
```

## A bad brief

```markdown
**Summary:** fix the PWM bug
Look at src/pwm.v around line 40, the compare is wrong.
```

No category, no behaviour, a path and a line number that will move, no acceptance criteria, no scope.
