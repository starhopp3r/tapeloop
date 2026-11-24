# Design it twice

When the user wants to explore alternative interfaces for a module, design it several radically different ways before choosing. Based on Ousterhout's "design it twice": the first idea is rarely the best. Uses the vocabulary in [SKILL.md](SKILL.md).

## 1. Frame the problem

Write a short explanation for the user:

- the constraints any interface must meet: the spec's pinout and timing, the clock, the reset behaviour, the tile budget;
- what the module depends on, by the classes in [MERGING.md](MERGING.md);
- a rough block sketch in plain text to make the constraints concrete, not a proposal.

## 2. Draft three designs

Draft each design in turn, each under a different constraint, and keep them apart: finish one before starting the next.

1. **Fewest ports.** One protocol, the smallest interface that covers the spec.
2. **Most flexible.** Supports the variations the spec hints at (other widths, other modes).
3. **Simplest common case.** Makes the behaviour used most often trivial to drive and test.

Add a fourth only when an external device is involved: **designed around the device's own protocol**.

For each design give:

1. the interface: ports, widths, the protocol, reset values, latency, behaviour on illegal input;
2. how the top module and a testbench would use it, in words or a plain-text timing sketch;
3. what the implementation hides;
4. its dependencies, and what wraps or models it;
5. its trade-offs: where the interface is narrow and where it widens, and anything that may cost area.

## 3. Compare and recommend

Present the designs one after another, then compare them in prose by how narrow each interface is, how well a change stays inside one module, and which module the tests drive as their DUT. Recommend one, or a hybrid, and say why. Then ask with the `question` tool which design to take ("{your recommendation} (recommended)", the others, or type a hybrid).
