# The person's steps

What a person does by hand in the analog flow, and how. Give the user the step they are at, with the project's own names filled in (`<top>` is `top_module` from `info.yaml`). xschem and Magic open windows, so they run on the person's computer; TapeLoop never installs them (the wizard skill, `skill:wizard`, can walk the person through an install). Sources, read 2026-11-25: https://tinytapeout.com/specs/analog/ (the spec page), the xschem manual (https://xschem.sourceforge.io/stefan/xschem_man/xschem_man.html), the Magic command reference (http://opencircuitdesign.com/magic/), and tt-support-tools `tech/sky130A/def/analog/` at `7d2d2ef`.

## 1. The schematic in xschem

1. **Set up** `xschem/xschemrc` to use the PDK's: the sky130 tutorial's one line, `source` of `$PDK_ROOT/$PDK/libs.tech/xschem/xschemrc` (the PDK's file reads `PDK_ROOT` and `PDK` from the environment). Add `set local_netlist_dir 1`, so netlists go to `xschem/simulation/`, where most real projects keep them. Start xschem in `xschem/`.
2. **Draw** `xschem/<top>.sch`: the devices of `netlist/<top>.spice`, one by one, from the PDK's symbols. Pins with `ipin.sym`, `opin.sym` or `iopin.sym`, named exactly as the top module's ports the circuit uses (`ua[0]`, `VDPWR`, `VGND`; a bus pin `ua[1:0]` stands for `ua[1]` and `ua[0]`).
3. **Make the symbol**: the `a` key makes `xschem/<top>.sym` from the schematic's pins.
4. **Export the netlist for LVS**: turn on "Simulation → LVS netlist: top level is a subckt" (otherwise the top level is written as a commented-out `.subckt`), then the Netlist button or the `n` key. The file is `xschem/simulation/<top>.spice`. From a shell, the manual's options give `xschem -n -s -q -x --tcl 'set lvs_netlist 1' -o xschem/simulation -N <top>.spice xschem/<top>.sch`.
5. Tell TapeLoop the schematic exists. `tt_analog_lvs` then compares the layout with xschem's netlist instead of `netlist/<top>.spice`, and the hand-written file can be replaced by the export, as its first lines say.

## 2. The layout in Magic

1. **Start Magic** in `mag/` with the PDK's startup file: `magic -rcfile $PDK_ROOT/$PDK/libs.tech/magic/$PDK.magicrc`. "Make sure the version of Magic matches the PDK" (the spec page); CI's precheck uses Magic 8.3.568.
2. **Begin from the pin template** for the tile size and supply: `tt_analog_1x2.def` or `tt_analog_2x2.def`, the `_3v3` variant when `uses_vapwr` is true. The spec page's quick start is tt-support-tools' `magic_init_project.tcl`: set its cell name to `<top>` and its template, then `source magic_init_project.tcl`. It reads the DEF (`def read`), renames the cell, draws the VDPWR and VGND stripes on met4 from 5 µm to 220.76 µm with their ports (`port make`, `port use power` or `ground`), and saves `<top>.mag`.
3. **Rules while drawing**: the template's pins stay where they are ("Do not change the pin sizes or positions"); power stripes are vertical met4, at least 1.2 µm wide, from within 10 µm of the bottom to within 10 µm of the top; no metal 5; use `ua` pins in order from `ua[0]`, only as many as `analog_pins`; tie unused `uo_out`, `uio_out` and `uio_oe` pins to ground ("Do not leave any floating digital output pins in your design"); keep the cell hierarchical ("do not flatten the .mag file").
4. Save `mag/<top>.mag` and tell TapeLoop. `tt_analog_drc` and `tt_analog_lvs` run on it.

## 3. The extraction for post-layout simulation

In Magic, on the finished layout, from `mag/`: `extract all`, then `ext2spice lvs` (which sets LVS options, including no parasitics), then `ext2spice cthresh 0.1` (keep capacitances above 0.1 fF), then `ext2spice -o ../sim/<top>.pex.spice`. The netlist is a `.subckt <top>` whose ports follow the layout's port order, so the post-layout testbench's `X` line follows that `.subckt` line, not the schematic's pin order. When several ports share one net (outputs tied to ground), run `ext2spice short resistor` first, so each keeps its pin.

This extracts parasitic capacitance only. Full resistance-and-capacitance extraction takes different commands in different Magic versions, and Magic's current how-to describes a newer version than CI's 8.3.568: do not give its steps from memory.

The post-layout testbench is a copy of the simulation testbench that includes the extracted file instead of `netlist/<top>.spice`; its rows in the limits table have Stage `post-layout-sim`.

## 4. The export

In Magic, in `mag/`, with the finished cell loaded: `gds write ../gds/<top>.gds` and `lef write ../lef/<top>.lef -pinonly` (the spec page's commands; tt-support-tools' script also passes `-hide`). "The file names must match your `top_module` property." Commit `gds/` and `lef/`: the template's `gds` workflow packages them. `tt_analog_check` then checks them.
