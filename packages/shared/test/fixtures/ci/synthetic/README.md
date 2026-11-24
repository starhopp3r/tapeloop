# Constructed CI fixtures

These files were **not** recorded from a real run. The scratch repository's precheck job never failed, so the precheck failures TapeLoop must recognise were written by hand from the code that prints them: tt-support-tools `precheck/precheck.py` at commit `7d2d2ef5261eb1df16d0bc342834d48a8a276881` (2026-11-24).

- Log lines use gh's `--log-failed` prefix (`<job>\t<step>\t<timestamp> `) and the runner's sub-step markers, as in the recorded logs in `../scratch/logs/`.
- `precheck.py` logs with `format="%(levelname)s: %(message)s"`. When any check fails it logs `Precheck failed for <gds>! 😭`, `See <reports> for more details` and `Markdown report:` followed by the table it also writes to `results.md`, one `| <check> | ✅ |` or `| <check> | ❌ Fail: <exception text> |` row per check, then exits 1.
- The check names are the sky130A list from `precheck.py` (`checks`), in its order. The failure texts are the exceptions it raises: `Magic DRC failed`, `Klayout {check} failed with {n} DRC violations`.
- `precheck-before-checks.failed.log` is a failure raised in `main()` before the checks run (`info.yaml not found`), so there is no table.
- `precheck-results-drc-failed.xml` follows the JUnit file `precheck.py` writes (`<testcase>` with an `<error message=…>` child for a failed check); the passing one recorded in `../scratch/artifacts/precheck_reports/results.xml` shows the real layout.
