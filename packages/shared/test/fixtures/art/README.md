# Art fixtures (ADR 0013)

| Path | What it is |
|---|---|
| `def/<id>.def` | Excerpts of `runs/wokwi/final/def/<top>.def` from real hardens on 2026-11-27 (chip-art stage 1) of the sky, ihp and gf templates with a small counter design: the header, `DIEAREA`, `PINS`, and only the power stripes on the art layer from `SPECIALNETS`. Hardened with tt-support-tools `7d2d2ef`/`21568ef` and LibreLane 3.0.14 (sky, gf) or 3.1.0.dev4 (ihp). The pins and stripes come from each template's tile DEF and LibreLane's power grid; the templates are licensed under the Apache License 2.0 (`LICENSE-<id>`). |
| `reports/sky-bad-*` | precheck's Magic DRC (`magic_drc.tcl`) and KLayout BEOL reports for a test picture drawn with 0.25 µm squares on sky130A met4: too small on purpose. Run in the precheck tools (Magic 8.3.568, KLayout 0.30.8) on the PDK at `0536d02d`. |
| `reports/gf-corner.xml` | The gf180mcuD deck's report for two minimum squares touching only at a corner (PDK `e8daeda7`). |
