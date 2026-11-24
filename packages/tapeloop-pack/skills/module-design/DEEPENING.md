# Deepening

How to merge a cluster of shallow RTL modules into a deep one safely, given what it depends on. Uses the vocabulary in [SKILL.md](SKILL.md): module, interface, seam, adapter.

## What the cluster depends on

Classify each dependency. The class decides how the deepened module is tested across its seam.

### 1. Inside the clock domain

Combinational logic, registers and state machines on `clk`. Always deepenable: merge the modules and test through the new interface. No adapter needed.

### 2. Asynchronous inputs

Signals from pins that change without regard to `clk`: buttons, another board's outputs. The synchroniser belongs at the edge of the deep module, inside it, so every user gets the same treatment and the tests drive the input at arbitrary times.

### 3. External devices across the pins

A display, a shift register, a serial host on the demo board. The deep module owns the protocol; the testbench supplies a behavioural model of the device at the pin seam (see the tdd skill's `models.md`). Two adapters (the real device and the model) make the seam real.

### 4. Time

Real-time rates (a 1 Hz tick from a 10 MHz clock). The deep module owns the divider. Decide with the user, and record in the spec, how tests reach slow behaviour: a smaller count set where the spec names it, or long tests that run rarely.

## Seam discipline

- **One adapter means a hypothetical seam; two make it real.** Do not add a port or a parameter for a variation nothing uses.
- **Internal seams stay internal.** A deep module can contain submodules with their own tests; do not bring their ports out to the top just because a test uses them.

## Tests: replace, do not layer

- Once tests at the deepened module's interface exist, the old tests of its shallow parts are waste; remove them.
- New tests go through the deepened module's ports, as the tdd skill describes.
- Tests assert on behaviour at the ports, not on internal registers.
