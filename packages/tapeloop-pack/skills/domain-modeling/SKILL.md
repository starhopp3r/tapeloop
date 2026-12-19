---
name: domain-modeling
description: Build and sharpen a chip project's vocabulary of signals, registers, units and modes, and record hard-to-reverse design decisions. In full process it writes GLOSSARY.md and ADRs; in light process the names go into docs/spec.md. Use when a design term is fuzzy or overloaded, when writing GLOSSARY.md, or when recording or editing an ADR.
license: MIT
metadata:
  upstream-repository: https://github.com/mattpocock/skills
  upstream-skill: domain-modeling
  upstream-commit: 349eb107553f051004ac8fb48323ba4e0e804193
---

# Domain modeling

Build the project's shared language while the design is discussed: challenge terms, invent edge cases, and write the vocabulary and the decisions down. Reading the project's names before writing is a habit every skill has; this skill is for changing them.

## Where it goes

The process in the project settings decides ([SETTINGS.md](../setup-tapeloop/SETTINGS.md)):

- **Light**: no `GLOSSARY.md` and no ADR files. A term lives in the spec, as a name in the Pinout table or the Interface section; a decision is a line in the spec's "Decisions and assumptions" section.
- **Full**: `GLOSSARY.md` and ADRs, where the settings file says (default `GLOSSARY.md` and `docs/adr/` at the project root). Create a file only when there is something to write in it. The project's `docs/adr/` is the user's, separate from any ADRs of the tools.

## During the session

### Challenge against the names already settled

When the user uses a term that conflicts with the glossary or the spec, say so at once: "The spec calls a *tick* one cycle of the 1 kHz enable, but you mean a clock cycle. Which is it?"

### Sharpen fuzzy language

Chip projects are full of overloaded words. Propose one precise term:

- "count" as a value, as a register, or as an event?
- "period" in clock cycles, in microseconds, or as a register setting?
- "reset": `rst_n`, a soft clear from a pin, or the power-on state?
- "high": a logic level, an active-high signal, or the upper byte?
- "clock": the run clock the demo board drives (`clock_hz`) or the harden's timing target (`CLOCK_PERIOD`)?
- on analog projects, "output": a pin, a node, a voltage or a current?

### State units and widths

Every quantity has a unit (cycles, Hz, ns, V, µA, codes) and every register or bus a width. "The threshold is 8 bits, in ADC codes" settles what "threshold 200" means.

### Discuss concrete scenarios

Stress the model with specific cases: the counter at its maximum, an input that changes during reset, a button held for one cycle, two requests in the same cycle, the supply at its lowest. Settle what happens at each boundary: ask where the user would notice the difference, state an assumption where they would not.

### Cross-reference with the files

When the user says how something works, check the files. `info.yaml` pin labels, `src/` signal names, `test/` assertions and `docs/spec.md` should all use the same words. Surface contradictions: "`info.yaml` labels `uo[0]` as *led*, but you call it the *alarm* output. Which name wins?"

### When to write the glossary (full)

Write `GLOSSARY.md` once at the end of an interview, with every term it settled, in the format in [GLOSSARY-FORMAT.md](GLOSSARY-FORMAT.md). Between interviews, update an entry at once when a term's meaning changes. A glossary entry may say which pin or register a term lives in, because that is part of the shared language; the logic that produces it belongs in the spec and the RTL.

### Offer ADRs sparingly (full)

Offer an ADR only when all three hold:

1. **Hard to reverse.** On a chip, everything is permanent once the shuttle closes; before that, the hard changes are the ones that ripple through pins, tile size, tests and the datasheet.
2. **Surprising without context.** A reader would ask "why did they do it this way?"
3. **A real trade-off.** There were genuine alternatives.

Ask with the `question` tool ("Record this as an ADR?", "Yes" recommended, "No"), all candidate ADRs in one call at the end of the interview. Use the format in [ADR-FORMAT.md](ADR-FORMAT.md). In light process the same decision is one line in the spec's "Decisions and assumptions"; no question is needed.
