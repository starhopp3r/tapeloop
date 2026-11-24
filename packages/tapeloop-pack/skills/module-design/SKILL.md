---
name: module-design
description: Shared vocabulary for designing deep RTL modules with clean interfaces. Use when deciding how to split a design into modules, what a module's ports and protocol should be, where a test seam goes, or when another skill needs the deep-module vocabulary.
license: MIT
metadata:
  upstream-repository: https://github.com/mattpocock/skills
  upstream-skill: codebase-design
  upstream-commit: abeeaf95660ba9e8b7c753eb38f441ca707a8823
---

# Module design

Design **deep modules**: a lot of behaviour behind a small interface, placed at a clean seam, testable through that interface. Use this language wherever RTL is split up or restructured. The aim is leverage for whoever instantiates a module, locality for whoever changes it, and tests that survive rewrites.

## Glossary

Use these terms exactly. Do not substitute "block", "component" or "boundary": one word per idea is the point.

**Module**: anything with an interface and an implementation, at any scale: a Verilog module, a group of modules, or the whole design behind the top module. _Avoid_: block, unit, component.

**Interface**: everything an instantiating module or a testbench must know to use the module correctly: its ports and their widths, but also what each port means in which cycle, the reset values, the handshake or protocol (who waits for whom), the latency in cycles, and what happens on illegal input. _Avoid_: port list (too narrow: it names only the wires).

**Implementation**: the logic inside. Distinct from **adapter**: a small adapter can have a large implementation, and the other way round.

**Depth**: how much behaviour a caller or test reaches per unit of interface it has to learn. **Deep**: a small interface over a lot of behaviour. **Shallow**: the interface is nearly as complex as the logic (a module whose ports are its internal registers).

**Seam**: the place where behaviour can be observed or changed without editing inside: the module's ports, where a testbench attaches. Where a seam goes is a decision of its own. _Avoid_: boundary.

**Adapter**: a module that satisfies an interface at a seam by translation. On Tiny Tapeout the **top module is an adapter**: it maps the template's fixed pins (`ui_in`, `uo_out`, `uio_*`, `clk`, `rst_n`, `ena`) onto the named ports of the design behind it.

**Leverage**: what instantiating modules and tests get from depth: more behaviour per port they learn.

**Locality**: what maintainers get from depth: a change, a bug or a timing fix lives in one module instead of across many.

## Deep and shallow

```text
Deep                               Shallow
┌──────────────────────┐           ┌──────────────────────────────────┐
│ few ports, one        │           │ many ports, exposed internal     │
│ protocol              │           │ registers, several protocols     │
├──────────────────────┤           ├──────────────────────────────────┤
│                       │           │ thin logic that passes through   │
│ most of the logic     │           └──────────────────────────────────┘
│                       │
└──────────────────────┘
```

When designing an interface, ask: can it have fewer ports? one protocol instead of two? can more of the logic, and its corner cases, sit inside?

## Principles

- **Depth is a property of the interface.** A deep module can contain several small modules; they are not part of its interface.
- **The deletion test.** Imagine deleting the module and inlining it into every instance. If complexity reappears in several places, it earned its keep. If nothing changes, it was a pass-through.
- **The interface is the test surface.** Tests and instantiating modules cross the same seam. If a test must peek past the ports to check something, the module has the wrong shape.
- **One adapter is a hypothetical seam; two make it real.** A seam earns its place when two things sit on it: the top module and a testbench, or the Tiny Tapeout top module and an FPGA wrapper.

## Designing for testability in RTL

1. **Keep the top module thin.** It adapts pins to a deep core and does little else; then the core's ports can carry the glossary's names and the tests read like the spec.
2. **Give the interface one protocol.** A valid-and-ready handshake, a one-cycle strobe, or a level with a stated latency, chosen once and named in the spec.
3. **Make reset values part of the interface.** Every output has a defined value after `rst_n`, stated in the spec.
4. **Bring long counts to a seam the test can reach.** When a behaviour takes millions of cycles (a one-second tick at the full clock), put the count limit where the spec can name it, and decide with the user how the tests reach it; never let a test change the design it claims to check.

## Relationships

- A module has one interface; depth is measured against it.
- A seam is where an interface lives; an adapter sits at a seam.
- Depth gives leverage to instantiating modules and tests, and locality to maintainers.

## Going deeper

- Deepening several shallow modules given what they depend on: [DEEPENING.md](DEEPENING.md).
- Comparing alternative interfaces before choosing one: [DESIGN-IT-TWICE.md](DESIGN-IT-TWICE.md).
