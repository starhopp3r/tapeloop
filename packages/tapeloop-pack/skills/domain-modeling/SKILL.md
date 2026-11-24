---
name: domain-modeling
description: Build and sharpen a chip project's glossary of signals, registers, units and modes, and record hard-to-reverse design decisions as ADRs. Use when a design term is fuzzy or overloaded, when writing GLOSSARY.md, or when recording or editing an ADR.
license: MIT
metadata:
  upstream-repository: https://github.com/mattpocock/skills
  upstream-skill: domain-modeling
  upstream-commit: abeeaf95660ba9e8b7c753eb38f441ca707a8823
---

# Domain modeling

Actively build the project's shared language while the design is discussed: challenge terms, invent edge cases, and write the glossary and the decisions down the moment they settle. Reading `GLOSSARY.md` for vocabulary is a habit every skill has; this skill is for changing the model.

## Where the files live

`docs/agents/tapeloop.md` names them when `/setup-tapeloop` has run. Otherwise:

```text
<project>/
├── GLOSSARY.md          the project's language
├── docs/adr/            the project's decisions, 0001-slug.md upwards
├── docs/spec.md         the design specification (the spec stage reads it)
├── info.yaml
└── src/
```

Create a file only when you have something to write in it: `GLOSSARY.md` when the first term is settled, `docs/adr/` when the first ADR is needed. The project's `docs/adr/` is the user's, separate from any ADRs of the tools.

## During the session

### Challenge against the glossary

When the user uses a term that conflicts with `GLOSSARY.md`, say so at once: "The glossary defines a *tick* as one cycle of the 1 kHz enable, but you mean a clock cycle. Which is it?"

### Sharpen fuzzy language

Chip projects are full of overloaded words. Propose one precise term:

- "count" as a value, as a register, or as an event?
- "period" in clock cycles, in microseconds, or as a register setting?
- "reset": `rst_n`, a soft clear from a pin, or the power-on state?
- "high": a logic level, an active-high signal, or the upper byte?
- on analog projects, "output": a pin, a node, a voltage or a current?

### State units and widths

Every quantity in the glossary has a unit (cycles, Hz, ns, V, µA, codes) and every register or bus a width. "The threshold is 8 bits, in ADC codes" settles what "threshold 200" means.

### Discuss concrete scenarios

Stress the model with specific cases: the counter at its maximum, an input that changes during reset, a button held for one cycle, two requests in the same cycle, the supply at its lowest. Make the user decide what happens at each boundary.

### Cross-reference with the files

When the user says how something works, check the files. `info.yaml` pin labels, `src/` signal names, `test/` assertions and `docs/spec.md` should all use the glossary's words. Surface contradictions: "`info.yaml` labels `uo[0]` as *led*, but you call it the *alarm* output. Which name wins?"

### Update GLOSSARY.md inline

When a term settles, write it in `GLOSSARY.md` right away, in the format in [GLOSSARY-FORMAT.md](GLOSSARY-FORMAT.md). In an interview that means after each round's answers and before the next round's questions, not once at the end: a session that stops halfway still leaves the terms it settled. A glossary entry may say which pin or register a term lives in, because that is part of the shared language; the logic that produces it belongs in the spec and the RTL.

### Offer ADRs sparingly

Offer an ADR only when all three hold:

1. **Hard to reverse.** On a chip, everything is permanent once the shuttle closes; before that, the hard changes are the ones that ripple through pins, tile size, tests and the datasheet.
2. **Surprising without context.** A reader would ask "why did they do it this way?"
3. **A real trade-off.** There were genuine alternatives.

Ask with the `question` tool ("Record this as an ADR?", "Yes" recommended, "No"). Use the format in [ADR-FORMAT.md](ADR-FORMAT.md).
