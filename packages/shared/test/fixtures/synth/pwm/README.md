# Synthesis reports from TapeLoop's PWM test project

`stat.json` is Yosys's stat report from the `Yosys.Synthesis` step of a local harden (LibreLane 3.0.14, sky130A) of the 8-bit PWM generator TapeLoop's skills sessions built in a project created from ttsky-verilog-template (`~/tapeloop-live/pwm-light-2026-11-24`, 2026-11-24, removed before 2026-12-05 (gone from that morning's listing; who removed it is not recorded); this report and `config.json` are what is kept of that harden), at `runs/wokwi/06-yosys-synthesis/reports/stat.json`. The `invocation` field's local path was replaced with placeholders.

`config.json` keeps three keys of that step's `config.json`: the design name, `DIE_AREA` (the 1x1 tile, from tt-support-tools as tt_tool.py wrote it into the run) and `CLOCK_PERIOD`.

The design is TapeLoop's own test design, not template code. Used only by `packages/shared/test/eda-digital.test.ts`.
