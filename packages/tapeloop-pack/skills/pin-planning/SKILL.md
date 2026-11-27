---
name: pin-planning
description: "Plan which pins a design uses: the ui inputs, uo outputs, uio bidirectional pins (with uio_oe) and, on analog projects, the ua pins, following Tiny Tapeout's recommended Pmod pinouts, then write the labels to info.yaml and the spec's Pinout table so the two agree. Use when the pinout is being decided or changed, when the user asks for help with the pins, when the spec's Pinout is missing, or when tt_status says the pins are not named yet (planned later at creation) or shows info.yaml failing on pins."
license: MIT
metadata:
  origin: tapeloop
  upstream-skill: "(none)"
---

# Pin planning

The pinout is what the user's board, Pmods and test code see: it is an agreed value once chosen, and the first thing worth asking about. The facts about the pins (which exist, their Verilog ports, how `uio_oe` sets a `uio` pin's direction, the analog pins, and the template's electrical limits, each with its source) are in [PINS.md](PINS.md): the same text the Pins step and `/pins` show. Read the section for the project's template; do not restate them from memory.

## 1. What exists

1. Call `tt_status`: the info stage's problems name any pinout error in `info.yaml`. "Pins not named yet" means the user chose to plan them later when the project was created: plan them now, without asking whether to.
2. Read `info.yaml` (`pinout`, and on analog `analog_pins` and `uses_vapwr`), the top module's ports in `src/project.v`, and the spec's Pinout table if there is one.
3. Read the process as [SETTINGS.md](../setup-tapeloop/SETTINGS.md) says.

## 2. Propose a pinout

From the design's signals, and the Pmods or board features it talks to:

- **Follow the recommended pinouts** in [PINOUTS.md](PINOUTS.md) for any interface it lists (UART, SPI, I2C, VGA, audio, QSPI, the gamepad): a design that uses them works with the community's Pmods and the demo board's microcontroller without rewiring.
- **Inputs on `ui`, outputs on `uo`.** Use `uio` for a bus that needs both directions, or when `ui` or `uo` is full; say which direction each `uio` bit takes, bit by bit.
- **`clk` and `rst_n`** get no label.
- **Within the limits** PINS.md gives for the template (voltage, drive, speed): a signal outside them is a problem to raise, not to plan around silently. Where PINS.md has no figures for the template, say so rather than borrowing another PDK's.
- **Unused outputs** are tied to 0 in the design (digital: `uo_out`, `uio_out` and `uio_oe` all driven; analog: unused digital outputs tied to ground in the layout). Unused pins keep an empty label.
- **Analog**: use as few `ua` pins as the circuit needs, in order (PINS.md says why). `uses_vapwr` is true only when the 3.3 V supply is used.

Decide, with a one-line reason, what a beginner cannot judge (which `uio` half a single SPI device goes on). Ask, with the `question` tool and the recommended pinout first, only where the options lead to different boards or wiring the user would notice: in light process one call holding the whole proposal; in full process, rounds until every pin is settled.

## 3. Write it in both places

1. **info.yaml**: set each used pin's label under `pinout`, short and descriptive (the template's comment asks for names such as RX, TX, MOSI, SCL, SEG_A), with `tt_pins`: it writes them through TapeLoop's project model, keeping the file's comments, refuses a pin the template does not have, and says where the info stage stands. Leave unused pins blank; never add or remove a pin key (tt-support-tools rejects any other key and, once `ua[0]` is present, needs all six `ua` keys). The user can also adjust labels in the pin planner, `/pins`.
2. **The spec's Pinout table**, one row per signal: Verilog port bit, `info.yaml` pin and label, direction, meaning (to-spec's table). If the spec does not exist yet, write the table into the reply and say `/to-spec` will carry it.
3. Read both back: every label in the table equals the one in `info.yaml`, and every pin the RTL drives or reads has a row.

## 4. Check

Call `tt_status`: the info stage passes (one named pin is enough for a project whose pins were planned later). Fix any problem it names and check again. A changed label changes `info.yaml`, which the docs check reads: the docs stage goes stale, and `tt_docs_check` runs again only when `tt_status` shows that ([SETTINGS.md](../setup-tapeloop/SETTINGS.md), "Re-running checks").

Agreed pins are binding: to move one later, ask first with the `question` tool, then change `info.yaml`, the spec, the RTL and the tests together.

## Report

The pinout as a table, which pins follow a recommended pinout, which choices were assumed and why, and the info stage's status.
