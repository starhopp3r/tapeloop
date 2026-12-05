# Precheck reports from the checks added at tt-support-tools `53ac72e`

Recorded on 2026-12-05 for ADR 0013's amendment of that day, from real runs of `precheck/precheck.py` at tt-support-tools `53ac72e47ea11d042505263ca35e0a7683d12a86` (tt-support-tools `main` when checked, which CI's precheck checks out), in CI's tools: Magic 8.3.568 and KLayout 0.30.8 from `precheck/default.nix`, with Python 3.11 and `precheck/requirements.txt` beside them, as `precheck/action.yml` installs them. The project is the SKY analog end-to-end project with art (`tt_um_tapeloop_analog`), its `tt_submission/` arranged as tt-gds-action's `custom_gds` does, on the sky130A PDK at `0536d02d`. Each run has one control (`~/tapeloop-live/precheck-new-checks-2026-12-05/tools/precheck.sh`); the same project without a control passes all 19 checks.

| File | What it is |
|---|---|
| `lef-read-failed.*` | The submitted LEF's first obstruction rectangle given three values: only "Magic LEF read" fails. |
| `special-cl-failed.*` | An hvi rectangle 0.70 µm wide (hvi.width is 0.84 µm) added to the top cell: only "Special CL check" fails. |
| `magic-read-failed.*` | Recorded later the same day for the amendment on GDS read errors (`~/tapeloop-live/magic-read-errors-2026-12-05/tools/precheck.sh`, image `tapeloop-precheck-full:magic-read`, deleted afterwards): a met4.blockage (71/10) rectangle 0.70 by 3.00 µm added to the top cell, a layer precheck's layer check accepts and the sky130A tech file's cifinput does not map. Magic skips it and exits 0, and only "Magic DRC" fails ("Magic could not read the GDS: …", `precheck.py:93-97`); its timestamps start at 10:15. |
| `*.results.xml` | `reports/results.xml` as `precheck.py` wrote it (the `precheck_reports` artifact's file), unedited. |
| `*.failed.log` | The end of `precheck.py`'s output, from its `ERROR: Precheck failed for …` line to the last line, unedited, each line prefixed as `gh run view --log-failed` prefixes a job's lines (`precheck<TAB>Run Tiny Tapeout Precheck<TAB><timestamp> `, the timestamps made up). The earlier lines are KLayout's progress output. |

These were not read from GitHub: no CI run has failed these checks for TapeLoop (docs/unverified.md).
