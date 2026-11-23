# Harden fixtures

Reports from real runs on 2026-11-24, on macOS (arm64) with Docker in Colima. Paths under the home
directory were replaced with `/home/user`, and the project directory with `/home/user/project`.

| Directory | What ran |
|---|---|
| `sky/` | The ttsky-verilog-template at `a42e6662`, hardened with `tt_tool.py --pdk sky130A --create-user-config`, `--harden`, `--print-warnings` and `--print-stats` (tt-support-tools `main` at `7d2d2ef`, LibreLane 3.0.14, sky130 PDK `8afc8346`) |
| `gf/` | The ttgf-verilog-template at `e0d770f2`, the same commands with `--pdk gf180mcuD` (LibreLane 3.0.14, gf180mcu PDK `54435919`) |
| `ihp/` | The ttihp-verilog-template at `4b1204ab`, with `--pdk ihp-sg13cmos5l` (LibreLane 3.1.0.dev4, ihp-sg13 PDK `89d42ee6`), when present |
| `<id>/test/` | `rtl-results.xml` from `cd test && make -B` and `gl-results.xml` from `make -B GATES=yes` after copying `runs/wokwi/final/pnl/tt_um_example.pnl.v` to `test/gate_level_netlist.v` (the guide's gate-level steps). Run in an `ubuntu:24.04` container with apt's Icarus Verilog 12.0 and the template's `test/requirements.txt` |
| `cocotb-fail/` | The sky RTL test with its expected value changed from 50 to 51, so the test fails |
| `docs-check/` | `tt_tool.py --check-docs` on the sky project as created (`fail.txt`) and with `docs/info.md` and one pin label filled in (`pass.txt`) |

The only change to each template before hardening was filling in `title`, `author` and
`description` in `info.yaml`: tt-support-tools refuses to load a project where they are empty
("Project title cannot be empty"), so an unmodified template cannot be hardened. The design
(`src/`, `test/`) is the template's own.

Each run directory keeps only the files TapeLoop's harden summary reads (see
`hardenReportFiles` in `packages/shared/src/eda/digital.ts`), at their real paths under
`runs/wokwi/`, plus the console output (`harden-console.log`). The designs come from Tiny Tapeout's
templates, which are licensed under the Apache License 2.0; each directory keeps the template's
`LICENSE`.
