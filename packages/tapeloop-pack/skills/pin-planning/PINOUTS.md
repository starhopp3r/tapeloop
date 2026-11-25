# Recommended pinouts

From https://tinytapeout.com/specs/pinouts/, read 2026-11-25: "The use of common pinouts is not mandatory, but is recommended since TT is a community shuttle." If a design uses an interface not listed, the page asks for a proposal on the Discord server; pick pins freely and say so.

## On the dedicated pins

| Interface | Pins |
|---|---|
| UART to the demo board's microcontroller (USB) | `ui_in[3]` RX and `uo_out[4]` TX, or `ui_in[1]` RX and `uo_out[0]` TX |
| VGA (Tiny VGA Pmod) | `uo_out[0]` R1, `[1]` G1, `[2]` B1, `[3]` vsync, `[4]` R0, `[5]` G0, `[6]` B0, `[7]` hsync |
| Audio (TT Audio Pmod) | `uio_out[7]` or `uo_out[7]`; for stereo, pins 6 and 7 are left and right |
| Gamepad Pmod | `ui_in[4]` LATCH, `ui_in[5]` CLOCK, `ui_in[6]` DATA (3 inputs) |

## On the bidirectional pins

The top row is `uio[0..3]`, the bottom row `uio[4..7]` in the same order; a design with two devices uses both rows.

| Interface | `uio[0]` / `[4]` | `uio[1]` / `[5]` | `uio[2]` / `[6]` | `uio[3]` / `[7]` |
|---|---|---|---|---|
| SPI | CS | MOSI | MISO | SCK |
| UART Pmod | (CTS) | TXD | RXD | (RTS) |
| I2C | (INT) | (RESET) | SCL | SDA |

- SPI that only sends or only receives may leave out MOSI or MISO.
- SPI RAM emulated by the board's microcontroller: `uio[0]` CS, `[1]` MOSI, `[2]` MISO, `[3]` SCK.
- Dual or quad SPI: `uio[0]` CS, `[1]` MOSI, `[2]` MISO, `[3]` SCK, `[4]` NC, `[5]` RST, `[6]` WP, `[7]` HLD.
- QSPI Flash/PSRAM Pmod: `uio[0]` CS0 (flash), `[1]` SD0/MOSI, `[2]` SD1/MISO, `[3]` SCK, `[4]` SD2, `[5]` SD3, `[6]` CS1 (RAM A), `[7]` CS2 (RAM B).

## Pin facts

- `uio_oe`: "active high: 0=input, 1=output"; `rst_n`: "low to reset"; unused outputs: "If not used, assign to 0" (the template's `src/project.v` comments).
- "Internally, both the clk and rst_n pins are handled like any other input pins. However, they have special meaning to the Tiny Tapeout devkit." (https://tinytapeout.com/specs/gpio/)
- A design that is not selected has "`clk`, `rst_n`, `ui_in`, `uio_in` ... all tied to zero" (tt-support-tools `docs/typst/chapters/tt-multiplexer.typ`).
- SkyWater pads: "Maximum output frequency 33 MHz", "Maximum input frequency 66 MHz", "Drive strength (source/sink) 4 mA", inputs not 5 V tolerant (https://tinytapeout.com/specs/gpio/). No page gives IHP or GF figures.
- The demo board has DIP switches and a 7-segment display; no page found says which `ui_in` bit each switch drives or which `uo_out` bit lights each segment. Do not state a mapping.
- Analog: "if you purchased two analog pins, only ua[0] and ua[1] will be connected", and "Do not leave any floating digital output pins in your design. Connect any unused uo_out, uio_out and uio_oe pins to GND." (https://tinytapeout.com/specs/analog/)
