# GLOSSARY.md format

## Structure

```md
# {Project title}

{One or two sentences: what the chip does and for whom.}

## Language

**Lap time**:
The time between two presses of the lap button, shown on the display until the next press.
_Unit_: centiseconds, 0 to 9999
_Lives in_: the `lap` register, shown on `uo[6:0]`
_Avoid_: split, interval

**Centisecond tick**:
A one-cycle pulse every 10 ms of real time, from which every time count advances.
_Unit_: pulses; one per 100 000 cycles at 10 MHz
_Avoid_: tick (alone), strobe

**Running mode**:
The mode in which the time count advances on every centisecond tick.
_Avoid_: on, active
```

## Rules

- **Be opinionated.** When several words name one concept, pick the best and list the rest under `_Avoid_`.
- **Keep definitions tight.** One or two sentences: what it is, not how the RTL computes it.
- **Give units and ranges.** Every quantity says its unit and range or width. Analog quantities say their unit and the condition (supply, temperature, load) they hold under.
- **Say where it lives** only when the user talks about the pin or register by name: `_Lives in_` names a pin (`ui[3]`), a bus or a register, never a line of code.
- **Only this project's concepts.** General hardware words (flip-flop, mux, reset synchroniser, bias current) do not belong, even when the design uses them a lot. Tiny Tapeout's own words (tile, shuttle, `top_module`) do not either.
- **Group terms under subheadings** (Timekeeping, Display, Inputs) when natural clusters form.
