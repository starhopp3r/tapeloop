# Not yet verified with real tools

TapeLoop's tests run every tool path with recorded or fake tool output, and most paths have also run for real (integration tests and live runs, recorded in the ADRs). The paths below have **not** run with the real tool yet. Each is built from the tool's own documentation or source, and each says so where it matters. If you use one, check its result by hand the first time, and please report what you see.

Checked 2026-11-25 on the development machine (macOS, arm64), where none of xschem, KLayout, Magic, netgen, ngspice, OpenROAD or Icarus Verilog is installed: the analog tools and the simulator have run only in TapeLoop's containers.

| Path | Why it is unverified | What was checked instead |
|---|---|---|
| `tt_analog_lvs` netlisting an xschem schematic (`xschem -n -s -q -x --tcl 'set lvs_netlist 1' …`) | xschem is not installed here and never runs in a container (it needs a window). | xschem's `src/options.c`, `src/xschem.help` and `src/xinit.c` at 3.4.7 and `master`: `--tcl` runs after xschemrc and `lvs_netlist` selects the LVS netlist. The LVS summary notes it (ADR 0004, Amendments, chip session 2). |
| `tt_analog_sim` on an xschem `.sch` testbench (netlisted with xschem first) | The same: no xschem. | The tool's unit tests with a fake xschem. Write testbenches as SPICE files to avoid the path. |
| Magic, netgen and ngspice installed locally ("runs locally") | None is installed here; every real run used `tapeloop-analog`. | Unit tests of the runner choice; the commands are the same in both modes. A local Magic other than CI's 8.3.568 gets a doctor note. |
| `tt_analog_drc` and `tt_analog_lvs` on a layout with devices | The only real layout is the integration fixture: the pin template and power stripes, no devices. Property errors were checked with netlists, not an extraction. | netgen 1.5.316's report on two netlists that differ in one width (fixture `lvs-property-error.rpt`); Magic DRC on the fixture and on a deliberate sliver. |
| Post-layout simulation from a person's extraction | No live run has reached a drawn layout. The extraction is a manual step in Magic, capacitance only (`analog-flow/STEPS.md`). | The judging and recording are the same code as pre-layout simulation, which ran live. |
| `tt_view` with a local KLayout, or the OpenROAD GUI on Linux | KLayout and OpenROAD are not installed here; the GUI path needs Linux with a display. | Unit tests of the command it builds. |
| `tt_render` (`tt_tool.py --create-png`) | No run of it is recorded in TapeLoop's tests or the surviving live-run transcripts. | Unit tests with a fake runner; `rsvg-convert` and `pngquant` are installed here. |
| Gate-level tests with CI's Icarus Verilog 13.0 | CI's gate-level job installs Tiny Tapeout's 13.0 build (amd64 only); TapeLoop's simulation image has Ubuntu's 12.0, as the template's RTL test workflow does. | `tapeloop doctor --check-pins` reports both versions. A gate-level result that differs between TapeLoop and CI may come from this. |
| The terminal UI in Terminal.app, iTerm2 and Ghostty | Seen only in xterm.js replays. | `docs/terminal-checklist.md` lists the checks; none confirmed yet. |
