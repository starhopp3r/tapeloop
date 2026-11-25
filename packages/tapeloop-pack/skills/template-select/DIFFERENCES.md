# What differs between the templates

Each line names its source; read 2026-11-25. Give the user only what bears on their idea. Where a fact exists only for SkyWater, say so rather than assume it holds for IHP or GlobalFoundries.

## The four templates

| Template | Kind | PDK | Notes |
|---|---|---|---|
| `sky` | digital | sky130A (SkyWater 130 nm) | The I/O and clock limits below are stated for its pads. |
| `sky-analog` | analog and mixed signal | sky130A | The only analog template TapeLoop offers. Tiles 1x2 or 2x2; analog pins are paid for per pin. |
| `ihp` | digital | ihp-sg13cmos5l (IHP 130 nm) | Designs may use Metal1 to Metal4; TopMetal1 is the chip's power grid. |
| `gf` | digital | gf180mcuD (GlobalFoundries 180 nm) | TT targets a 3.3 V supply. The die is bonded to the board. |

Sources: the PDK in each template's `.github/workflows/gds.yaml`; IHP metal: tt-support-tools `tech.py` ("Projects may use up to Metal4, TopMetal1 is reserved for the chip-level power grid"); GF supply: tt-support-tools `tech.py` ("TT targets a 3.3V supply"); GF packaging: https://tinytapeout.com/specs/pcb-etr/ ("For TTGF shuttles, the die itself is wire bonded and epoxied to the breakout board and therefore cannot be removed").

## Tiles

- **Sizes** each template offers: the `tiles` comment in its `info.yaml`. The tile's dimensions differ by PDK; quote the figure in that comment ("about 167x108 uM" for SKY).
- **Capacity**: "about 1000 digital logic gates, depending on their size", for the SkyWater tiles of TT04 to TT10 (https://tinytapeout.com/faq/, "How big can my design be?"); "about 320 DFFs (40 bytes of memory) in a single tile", no PDK named (https://tinytapeout.com/specs/memory/). No source gives an IHP or GF figure.
- **Trying a size costs nothing**: "You can experiment with different tile sizes without purchasing them. Just update the info.yaml and see if the GDS action passes." Near a deadline: "There are often no tiles available near the submission deadline" (https://tinytapeout.com/faq/).

## I/O and clock (SkyWater pads only)

From https://tinytapeout.com/specs/gpio/ and https://tinytapeout.com/specs/clock/, both for `sky130_ef_io_gpiov2_pad`: "Maximum output frequency 33 MHz", "Maximum input frequency 66 MHz", "Drive strength (source/sink) 4 mA", inputs "not 5V tolerant", and a clock "between 1 Hz and 66.5 MHz". No page states limits for IHP or GF pads.

## Memory

https://tinytapeout.com/specs/memory/: "IHP has several variations of SRAM macros which can be used in shuttles which they will manufacture", "Integrating the IHP SRAM macro at this stage is not trivial", and "For SkyWater shuttles, the density of memory macros is significantly lower." Its IHP tables are for sg13g2, not the pinned sg13cmos5l.

## Price

Digital tile prices are only on the calculator, https://app.tinytapeout.com/calculator (linked from https://tinytapeout.com/faq/, "What is the price?"). Analog on sky130A: "each tile is 70€", plus a price per analog pin "attributable to a given customer (rather than project) on a given shuttle" (https://tinytapeout.com/specs/analog/, "Pricing - sky130A"). Prices change: give the link with any figure.
