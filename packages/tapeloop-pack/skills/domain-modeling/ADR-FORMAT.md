# ADR format

ADRs are written in full process only. They live in the project's `docs/adr/` (or where the project settings say) and are numbered in order: `0001-slug.md`, `0002-slug.md`. Find the highest number there and add one. Create the directory only when the first ADR is needed.

## Template

```md
# {Short title of the decision}

{One to three sentences: the context, what was decided, and why.}
```

That is enough. An ADR records that a decision was made and why; it does not need sections.

## Optional sections

Add these only when they carry something:

- **Considered options**: when the rejected options are worth remembering.
- **Consequences**: when a downstream effect is not obvious (a test that now runs for a million cycles, a pin the datasheet must explain).

## When a decision changes

The RTL, `info.yaml` and the spec say *what* the chip does and stay the source of truth for it; an ADR adds *why*. When the design moves on from an ADR (a pin moved, a second tile taken, the clock divided inside after all), write a new ADR for the new decision, name the old approach under Considered options ("we did this, and dropped it, because …"), and delete the old ADR: git keeps it. Delete too any ADR that no longer meets the test below.

## When to offer an ADR

All three must hold: hard to reverse, surprising without context, and the result of a real trade-off. Chip decisions that usually qualify:

- **Pin assignment.** Which signals use `ui`, `uo` and `uio`, and which `uio` pins are outputs. The demo board, the datasheet and the tests all depend on it.
- **Clock frequency and clocking.** A run clock (`clock_hz`) chosen for what it shows at the pins, a timing target (`CLOCK_PERIOD`) changed from the template's, needing no clock at all, or dividing the clock internally instead of taking a slower one.
- **Tile count.** A larger tile costs more; a smaller one may not fit.
- **Reset and start-up behaviour.** What the chip does before and after `rst_n`, and whether `ena` is honoured.
- **Treatment of asynchronous inputs.** Synchronising button and board inputs, debouncing in logic or not.
- **Deliberate deviations.** Anything a reader would "fix": a deliberately unregistered output, an unused input, a count that wraps on purpose.
- **Analog choices.** Using the 3.3 V supply, the number of analog pins (each costs extra), a topology picked over an obvious alternative, a margin left against the analog spec's limits.
- **Rejected options that will come up again.** "We considered SPI and chose a parallel bus because the demo board has no SPI host."

A decision that is easy to change before tapeout (a counter's internal name, a test's structure) gets no ADR.
