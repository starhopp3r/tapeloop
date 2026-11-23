# Analog fixtures

Made on 2026-11-24 from the ttsky-analog-template at `301590bc`. Paths under the home directory
were replaced with `/home/user`.

`project/` is the template with `title`, `author`, `description` and `top_module`
(`tt_um_tapeloop_analog`) filled in, and a layout made the way https://tinytapeout.com/specs/analog/
starts one: Magic 8.3.623 (from the LibreLane 3.0.14 image) read tt-support-tools'
`tech/sky130A/def/analog/tt_analog_1x2.def` (tt-support-tools `main` at `7d2d2ef`), drew VDPWR and
VGND as 2 µm met4 stripes from y = 5 to 220.76 µm, saved `mag/tt_um_tapeloop_analog.mag`, and wrote
`gds/tt_um_tapeloop_analog.gds` and `lef/tt_um_tapeloop_analog.lef` (`lef write -hide -pinonly`).
The DEF template itself is not copied here; tests build the pin template they compare against from
the LEF.

`reports/`:

| File | What ran |
|---|---|
| `drc-clean.rpt` | TapeLoop's Magic DRC script (`MAGIC_DRC_TCL` in `packages/shared/src/eda/analog.ts`) on the layout above, with the sky130A PDK `8afc8346` |
| `drc-bad.rpt` | The same on a copy with a 0.05 µm wide met1 sliver added |
| `tt_um_tapeloop_analog.layout.spice` | TapeLoop's Magic extraction script on the layout |
| `lvs-empty-layout.rpt` | netgen 1.5.316 comparing that extraction with a schematic of the same pins and no devices: netgen does not check an empty cell |
| `lvs-mismatch.rpt` | netgen on the sky harden (`../harden/sky`), with LibreLane's own LVS script and one `xor2` cell deleted from the powered netlist |
| `ngspice-rc.log`, `ngspice-broken.log` | ngspice (Ubuntu 24.04 package) in batch mode on `rc.spice` and `broken.spice`, which TapeLoop wrote |

The template files are licensed under the Apache License 2.0; `LICENSE` is the template's.
