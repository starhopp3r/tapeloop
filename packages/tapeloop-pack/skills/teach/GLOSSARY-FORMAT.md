# learning/GLOSSARY.md

The teaching workspace's own language: lessons, exercises and records use its terms. Writing a term down tightly is itself evidence the user understands it. In full process the project also has a `GLOSSARY.md` for the design; this one is for the learner, and uses the same names where they overlap.

## Structure

```md
# {Topic} glossary

{One or two sentences on what the glossary covers.}

## Terms

**Run clock**:
The frequency the demo board drives `clk` at when the project is selected: `clock_hz` in `info.yaml`.
_Avoid_: system clock, board speed

**Timing target**:
The clock period the harden checks timing against: `CLOCK_PERIOD` in `src/config.json`.
_Avoid_: clock speed, max frequency

**DUT**:
The module a testbench drives through its ports.
_Avoid_: unit under test, the design
```

## Rules

- **Add a term only once the user understands it.** The glossary records what they know; it is not a dictionary to learn from.
- **One word per idea.** Where several words exist, pick one and list the rest under _Avoid_. Prefer the project's spec names and the words chip designers use.
- **Tight definitions**: one or two sentences saying what the term is.
- **Use glossary terms inside definitions**, once they are in it.
- **Group under subheadings** when clusters appear (`## Testing`, `## Hardening`, `## Analog`).
- **Settle loose terms**: "Here, 'tile' always means Tiny Tapeout's unit of area."
- **Revise in place** as understanding deepens.
