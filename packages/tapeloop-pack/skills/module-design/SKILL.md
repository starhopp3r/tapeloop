---
name: module-design
description: Shared vocabulary for splitting RTL into modules with narrow interfaces. Use when deciding how to split a design into modules, what a module's ports and protocol should be, which module a testbench drives as its DUT, or when another skill needs the module-design vocabulary.
license: MIT
metadata:
  upstream-repository: https://github.com/mattpocock/skills
  upstream-skill: codebase-design
  upstream-commit: e4d08bbd9e963d9c2ffabefe892a6b2e7f3d1ed1
---

# Module design

Design modules with a **narrow interface**: a lot of behaviour behind few ports and one protocol, testable through those ports. Use this language wherever RTL is split up or restructured. The aim is a module that is easy to instantiate, a change or a timing fix that stays inside one module, and tests that survive rewrites.

## Vocabulary

Use these terms exactly; one word per idea is the point.

**Module**: anything with an interface and an implementation, at any level of the hierarchy: a Verilog module, a group of modules, or the whole design behind the top module. _Avoid_: block, unit, component.

**Interface**: everything an instantiating module or a testbench must know to use the module correctly: its ports and their widths, but also what each port means in which cycle, the reset values, the handshake or protocol (who waits for whom), the latency in cycles, and what happens on illegal input. _Avoid_: port list (too narrow: it names only the wires).

**Implementation**: the logic inside.

**Narrow interface**: few ports and one protocol over a lot of behaviour. **Wide interface**: the interface is nearly as complex as the logic, for example a module whose ports expose its internal registers.

**DUT** (device under test): the module a testbench instantiates and drives through its ports. Which module is the DUT is a decision of its own.

**Wrapper** and **core**: on Tiny Tapeout the top module is a **wrapper**. It maps the template's fixed pins (`ui_in`, `uo_out`, `uio_*`, `clk`, `rst_n`, `ena`) onto the named ports of the **core** behind it, and does little else.

## Narrow and wide

```text
Narrow                             Wide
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

- **Narrowness is a property of the interface.** A module with a narrow interface can contain several small modules; they are not part of its interface.
- **The flatten test.** Imagine flattening the module into every place that instantiates it. If complexity reappears in several places, the module earned its keep. If nothing changes, it was a pass-through.
- **The interface is the test surface.** Tests and instantiating modules use the same ports. If a test must probe past the ports to check something, the module has the wrong shape.
- **A port boundary earns its place when two things use it**: the wrapper and a testbench, or the Tiny Tapeout wrapper and an FPGA wrapper. Do not add a port or a parameter for a variation nothing uses.

## Designing for testability in RTL

1. **Keep the wrapper thin.** It maps pins to the core and does little else; then the core's ports can carry the spec's names and the tests read like the spec.
2. **Give the interface one protocol.** A valid-and-ready handshake, a one-cycle strobe, or a level with a stated latency, chosen once and named in the spec.
3. **Make reset values part of the interface.** Every output has a defined value after `rst_n`, stated in the spec.
4. **Bring long counts within the test's reach.** When a behaviour takes millions of cycles (a one-second tick at the run clock), put the count limit where the spec can name it, and settle with the user how the tests reach it; never let a test change the design it claims to check.

## Going further

- Merging several small modules with wide interfaces into one with a narrow interface: [MERGING.md](MERGING.md).
- Comparing alternative interfaces before choosing one: [DESIGN-IT-TWICE.md](DESIGN-IT-TWICE.md).
