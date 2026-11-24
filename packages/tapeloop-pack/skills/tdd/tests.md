# Good and bad tests

Examples are in plain words, not code: read the project's own `test/` files for how its tests are written.

## Good tests

**Through the pins, in the spec's terms.**

```text
test: three presses of the count button show 3 on the display
  reset for 10 cycles
  press the count button three times, each held 20 cycles, 20 cycles apart
  wait 5 cycles
  expect the display pins to show the segments for 3
```

What makes it good:

- It drives and reads only the pins the spec's Pinout table names.
- The expected value (the segments for 3) comes from the spec's table, not from re-running the logic.
- It survives a rewrite of the counter, the decoder or the state encoding.
- Its name says what the chip does, not how.
- It checks one behaviour.

**Boundaries the spec names.** The count at 9 wrapping to 0, a press shorter than the debounce time, a press during reset, the enable dropping mid-press. Each is its own test.

**Analog: a measurement against a bound.**

```text
testbench: output swing at the specified load
  supply 1.8 V, load 10 kΩ to ground, input sweep 0 to 1.8 V
  measure: the output's minimum and maximum
  pass when: minimum < 0.1 V and maximum > 1.7 V (spec, Operating conditions)
```

## Bad tests

**Coupled to the implementation.**

```text
test: counter register increments
  peek at the internal counter
  expect it to be 1 after one cycle
```

Red flags:

- It reads internal signals the spec never names.
- It breaks when the logic changes but the pins behave the same.
- Its name says how, not what.

**Tautological.**

```text
test: display matches the count
  compute expected segments with the same lookup table the RTL uses
  expect display == expected
```

It passes by construction and can never catch a wrong table entry. Use a value worked out from the spec.

**Waiting forever.**

```text
test: display eventually shows 1
  press the count button
  wait until the display shows 1
```

With the bug present it hangs instead of failing. Wait at most the number of cycles the spec allows, then fail.
