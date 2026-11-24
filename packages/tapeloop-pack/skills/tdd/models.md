# What goes on the far side of a pin

A software test mocks at the system boundary. A chip's system boundary is its pins, so the far side of a pin is where a test may put a stand-in.

## Model at the pins only

Put a **behavioural model** in the testbench for things outside the chip:

- an external device on the demo board (a shift register, a display, a sensor, a serial host);
- a person (a button press, a held switch, bouncing contacts);
- time (the clock, cycle counts, a slow real-time rate scaled down only if the spec allows it).

Do not replace:

- the project's own modules with stand-ins, inside a test of the top module;
- anything the spec describes as part of the chip.

## Shape of a good model

- **One model per external device**, driving and reading only the pins that device connects to. A test that uses two devices uses two models.
- **Specific operations**, such as "send byte" or "press button for 5 cycles", rather than one generic "drive pins" helper. Each test then reads as a sequence of events the spec describes.
- **Timing from the device's datasheet or the spec**, stated in the model, never tuned until the test passes.

## Analog

The far side of an analog pin is a source or a load: a voltage source with a series resistance, a current load, a capacitor. Take their values from the spec's Operating conditions, and include the analog spec's path limits when the spec says the signal leaves the chip.
