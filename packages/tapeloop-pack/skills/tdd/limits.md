# Analog limits

The pass limits of every analog measurement are written once, in a table at the end of the Verification section of `docs/spec.md`. `tt_analog_sim` reads this table and nothing else; testbenches hold `.meas` lines, never a limit, so the spec and a testbench cannot disagree.

| Column | What goes in it |
|---|---|
| Testbench | The project-relative testbench in `sim/` (it need not exist yet). Every testbench named here is a declared testbench: only a run of all of them records the stage. |
| Stage | `simulation`, or `post-layout-sim` for a testbench that uses the extracted layout. |
| Measurement | The `.meas` name the testbench uses (matched ignoring case). |
| Min, Max | Numbers in the row's unit; SPICE suffixes work (`850m`, `10u`, `4meg`; `m` is milli). `—` leaves that side open. |
| Unit | V, A, s, Hz, ohm, as the numbers are written. |

- The heading stays `Verification` (it may continue, as in "Verification plan"); the table's header row has exactly these six column names, in any order.
- Values are agreed values, written exactly as agreed.
- A row with `—` on both sides declares the measurement without judging it. A run whose rows all have limits and fall inside them passes; any open row makes the run "ran, not judged", which never passes the stage.
- The table stands alone: a project whose spec has only this section can still pass simulation.
- Changing the table makes the simulation stages stale; editing the rest of the spec does not.
