# Precheck's checks

tt-support-tools `precheck/precheck.py` at `7d2d2ef5261eb1df16d0bc342834d48a8a276881` (read 2026-11-25), with the checks added by `53ac72e47ea11d042505263ca35e0a7683d12a86` (read 2026-12-05: Magic LEF read, Special CL check, and Magic DRC failing on a GDS Magic cannot read), run by tt-gds-action's `precheck` action as `precheck.py --gds tt_submission/*.gds --tech $PDK` in its Nix environment. CI checks tt-support-tools out at `main`, which may have moved. Checks that do not apply to the PDK are left out of the table.

Before any check it finds `info.yaml` ("info.yaml not found") and asserts the GDS file's name equals `top_module`; "Projects with VAPWR power need at least one analog pin" also stops it. Then no report is written.

| Check | PDKs | What it checks | Failure text |
|---|---|---|---|
| Magic DRC | sky130A | Magic `drc(full)`, Euclidean, on the top cell | `Magic DRC failed`; `Magic could not read the GDS: …` (a shape Magic skipped); a log hint `No sky130 devices present - was the design flattened?` |
| Magic LEF read | sky130A, gf180mcuD | Magic reads the PDK's tech LEF, then the submitted LEF; an `(Error)` line in its output fails it, as it would fail the shuttle build | `Magic could not read the LEF: LEF read, Line N (Error): …`; `Magic LEF read failed` |
| KLayout FEOL | sky130A | the front-end-of-line rules of the sky130A deck | `Klayout feol failed with N DRC violations` |
| KLayout BEOL | sky130A | the back-end-of-line rules (metals, vias) | `Klayout beol failed with N DRC violations` |
| KLayout offgrid | sky130A | vertices off the 0.005 µm grid, angles other than 45° | `Klayout offgrid failed with N DRC violations` |
| KLayout pin label overlapping drawing | all | a pin or label shape not over drawn metal of its layer | `Klayout pin_label_purposes_overlapping_drawing failed …` |
| KLayout SG13CMOS5L DRC | ihp-sg13cmos5l | the PDK's own deck | `Klayout sg13cmos5l failed …` |
| KLayout GF180MCU DRC, Antenna check | gf180mcuD | the PDK deck without density (fill is added later), then its antenna deck | `Klayout gf180mcuD failed …`, `Klayout antenna failed …` |
| KLayout zero area | all | shapes with zero area | `Klayout zero_area failed …` |
| KLayout Checks | all | the top cell's name; no forbidden layer (sky130A metal 5, IHP sg13cmos5l TopMetal1, GF Metal5); a boundary layer present | `Top macro name mismatch: expected X, got Y`; `Forbidden layer met5.drawing found in …`; `prBoundary.boundary … layer not found` |
| Pin check | all | the LEF against the tile's DEF template: origin, size, every pin's layer and rectangle; power pins on the power layer (sky130A met4), wide enough (1.2 µm on sky130A), within 10 µm of the bottom and the top; no overlapping pins; each port on its `.pin` layer in the GDS | `Inconsistent die area between LEF and template DEF`; `Port X has wrong layer`; `Port X has too small width`; `Port X is too far from bottom edge of module`; `Some ports are missing or have wrong dimensions, see N LEF errors and M GDS errors above` |
| Boundary check | all | one top cell, its bounding box exactly the die, and a top-level boundary rectangle of that size | `GDS top level not unique`; `Shapes outside project area`; `Missing top-level prBoundary rectangle with right size` |
| Power pin check | sky130A, gf180mcuD | VGND and VDPWR in the Verilog stub and the LEF, VAPWR exactly when `uses_vapwr`, and `USE POWER`/`USE GROUND` in the LEF | `Verilog doesn't contain VDPWR`; `LEF contains VAPWR`; `VGND does not have a corresponding 'USE GROUND ;'` |
| Layer check | all | every GDS layer is a valid one for the PDK | `Invalid layers in GDS: {…}` |
| Cell name check | all | cell names use only A–Z, a–z, 0–9, `_`, `$` and `-` | `Invalid characters in cell names: […]` |
| urpm/nwell, hvtp/nwell, lvtn/nwell check | sky130A | nwell spacing and enclosure rules the main deck does not cover | `Klayout nwell_urpm failed …` (and hvtp, lvtn) |
| Special CL check | sky130A | the foundry's extra rules: hvi width 0.84 µm, hvntm spacing 0.7 µm with p-taps cut out, diff and tap together (cfom) 0.17 µm wide | `Klayout special_cl failed with N DRC violations` |
| Analog pin check | analog projects (`analog_pins` > 0) | each `ua[n]` touches metal or a via exactly when `n` < `analog_pins` and its pinout label is set | "Analog pin `ua[2]` is connected to some metal but `analog_pins` is set to 2 in `info.yaml`. …" |
| Verilog syntax check | all | the submitted Verilog reads with Yosys | `Verilog syntax check failed` |

The log's table, also in `results.md` and `results.xml` in the `precheck_reports` artifact:

    | Check | Result |
    | Magic DRC | ✅ |
    | <name> | ❌ Fail: <reason> |

ending "In case of failure, please reach out on [discord](https://tinytapeout.com/discord) for assistance." The FAQ says nothing about precheck.

Where TapeLoop covers a check locally (ADR 0004): the digital harden runs Magic DRC and LVS (its KLayout DRC is off, `RUN_KLAYOUT_DRC: 0`); `tt_analog_drc` runs Magic `drc(full)`; `tt_analog_check` checks the pins and power stripes against the DEF template, metal 5 and via4, the top cell's name, the stub and `info.yaml`. Precheck's boundary, layer, cell-name and analog pin rules have no local counterpart.
