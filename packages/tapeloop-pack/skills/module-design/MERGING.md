# Merging modules

How to merge several small RTL modules with wide interfaces into one module with a narrow interface, safely, given what they depend on. Uses the vocabulary in [SKILL.md](SKILL.md): module, interface, DUT, wrapper.

## What the modules depend on

Classify each dependency. The class decides how the merged module is tested as a DUT.

### 1. Inside the clock domain

Combinational logic, registers and state machines on `clk`. Always mergeable: merge the modules and test through the new interface. Nothing extra is needed.

### 2. Asynchronous inputs

Signals from pins that change without regard to `clk`: buttons, another board's outputs. The synchroniser belongs at the edge of the merged module, inside it, so every user gets the same treatment and the tests drive the input at arbitrary times.

### 3. External devices across the pins

A display, a shift register, a serial host on the demo board. The merged module owns the protocol; the testbench supplies a behavioural model of the device at the pins (see the tdd skill's `models.md`). The real device and the model both use the same ports, which is what makes that interface worth having.

### 4. Time

Real-time rates (a 1 Hz tick from a 10 MHz run clock). The merged module owns the divider. Settle with the user, and record in the spec, how tests reach slow behaviour: a smaller count set where the spec names it, or long tests that run rarely.

## Port discipline

- **Do not add a port or a parameter for a variation nothing uses.** A port boundary is real when two things use it.
- **Internal ports stay internal.** A merged module can contain submodules with their own tests; do not bring their ports out to the top just because a test uses them.

## Tests: replace, do not layer

- Once tests at the merged module's interface exist, the old tests of its parts are waste; remove them.
- New tests drive the merged module's ports, as the tdd skill describes.
- Tests assert on behaviour at the ports, not on internal registers.
