# Causes of a gate-level mismatch

Each cause says what the first divergence looks like and where the fix goes. Match on evidence from the two dumps; a cause that only fits by assumption is a hypothesis to check, not an answer.

## How the gate-level test differs from the RTL test

From the template's `test/Makefile` and the PDK's cell models (read 2026-11-25):

- The netlist replaces the RTL; the testbench is the same. For sky and gf the Makefile defines `GL_TEST`, `FUNCTIONAL`, `USE_POWER_PINS`, `SIM` and `UNIT_DELAY=#1`; IHP's has no `USE_POWER_PINS`, because "IHP models don't have power pins and therefore use the unpowered netlist" (https://tinytapeout.com/guides/local-hardening/).
- `FUNCTIONAL` picks each cell's functional model: flip-flops are primitives with no timing checks; on sky130 each flip-flop's output changes one time unit (`UNIT_DELAY`, 1 ns in the cell file's timescale) after its clock edge. GF's cell file does not use `UNIT_DELAY`.
- `USE_POWER_PINS` gives every cell power ports, which `test/tb.v` connects under `GL_TEST`. A sky130 cell's power-good primitive outputs X unless its supply is 1 and its ground 0.
- The sky130 primitives have no `initial` blocks: a flip-flop is X until a clock edge loads it or a reset reaches it.
- In CI the gl_test job runs the same `make` with the harden's own PDK version and Tiny Tapeout's Icarus Verilog 13.0 build (tt-gds-action `gl_test/action.yml`); TapeLoop's simulation container builds the same Icarus Verilog for gate-level runs (`/opt/tt-iverilog`), while a locally installed Icarus Verilog may be another version. A difference seen only in CI may come from the PDK version or, with a local simulator, from that.

## The causes

| Cause | In the two dumps | Fix |
|---|---|---|
| A register the reset does not reach | X in the netlist from the start until the register is first written; the RTL run may show X too, but a comparison or `if` treats it as a value | the RTL: reset it, or make sure the test writes it before reading |
| An `initial` block or a declared initial value | the RTL starts at the value, the netlist at X | the RTL: synthesis drops initial values; reset instead (https://tinytapeout.com/hdl/fpga_vs_asic/: "Initial statements are not allowed, so you must use an explicit reset.") |
| X hidden by the RTL | the RTL takes one branch of an `if` or `case` on an X select, the netlist propagates X | the RTL: give the select a known value (a reset, a default) |
| The test samples on the clock edge | outputs equal, but the netlist's change one time unit later, so the test reads the old value | the testbench: read outputs after the edge has settled (a falling edge, or a short wait), as the RTL run would not show |
| The clock starts high, or inputs change on the active edge | the first edge or the first input differs between the runs | the testbench: start the clock low and change inputs away from the rising edge |
| Power pins not connected | every output X in the netlist from time 0 | `test/tb.v`: keep the template's `GL_TEST` power connections (sky and gf) and the top module's name |
| A stale netlist | the netlist's ports or behaviour are an older design's; harden is stale in `tt_status` | harden again, after the user's yes |
| `uio_oe` polarity | `uio_out` as expected but `uio_oe` inverted, or the reverse | the RTL: 1 makes a pin an output |
| A combinational loop or a latch | X or oscillation in the netlist on a path the RTL resolves | the RTL: break the loop; assign every signal on every path |

The X-propagation and testbench-timing causes follow from the cell models above; the reset and initial-value causes are also on the diagnosing-bugs skill's list. No tinytapeout.com page or FAQ entry covers gate-level failures beyond "Gate Level testing can expose some bugs or issues that weren't exposed by HDL simulation." (https://tinytapeout.com/hdl/testing/).
