# Reading tool results

How to read a chip tool's summary and account for every warning in it. `/harden`, `/implement` and `/implement-spec` all follow this file; it applies to every tool summary (`tt_lint`, `tt_harden`, a test run's problems, the analog checks), with the harden's fields below.

## The harden summary

Each figure comes from LibreLane's reports and cites where it was read. Quote it; never round it into a claim.

| Field | What it is |
|---|---|
| `passed`, `failedAt` | Whether the flow finished; when it did not, the LibreLane step it stopped in. |
| `utilisationPct` | The placed cells' area as a share of the core's free area, cited at global placement's `GPL-0019` line (the figure tt-support-tools' `--print-stats` shows). Over 100 % stops the harden in global placement. |
| `cells`, `instances` | Standard cells without fill and tap cells, and every instance. |
| `setupWorstSlackNs`, `holdWorstSlackNs` | Worst slack against the timing target, `CLOCK_PERIOD`. Negative is a violation; `setupViolations` and `holdViolations` count them. |
| `drc` (`magic`, `klayout`, `route`) | Design-rule errors found by each. A check the configuration skips has no count: say it did not run. |
| `lvsErrors`, `antennaViolations` | Layout against netlist differences, and antenna rule violations. |
| `warnings`, `errors` | Each with a cited path and line in the run's `reports/`, and `details`: the lines the tool printed after it. |
| `gds`, `gateLevelNetlist` | The layout and the netlist `tt_gl_test` uses. |

The run's `reports/` holds copies of every cited log, so a later harden cannot overwrite them; `run.json` has the whole summary.

## Every warning is accounted for

Every warning in a tool summary ends in one of three ways, and the report says which for each:

- **Explained**, from evidence you read: the cited log line and what produced it. A harden warning cites the step log that printed it, and its `details` are the lines the tool printed after it, which usually name the nets, pins or cells a count is about ("found 2 floating nets": `VGND`, `VPWR`). When a warning still gives a count without names, read the cited log around that line. A warning that a check was skipped is explained by the setting that skipped it (read `src/config.json`), and the report says that check did not run. "Probably harmless" is not an explanation.
- **Fixed**, and the tool run again to show it is gone.
- **Put to the user** with the `question` tool, when you cannot explain it or fixing it changes the design.

A harden with an unexplained warning is not finished: do not move on to the review or the commit.

Explain from the summary and the cited lines. Do not search the harden's working directory (`runs/`) or the netlist for names the summary already gives; the next harden overwrites them.

## Warnings every Tiny Tapeout harden prints

Seen in real hardens of the templates (LibreLane 3.0.14 and 3.1.0.dev4, 2026-11-24 and 2026-11-25). Each still needs its explanation confirmed in this run's cited lines; the list says where to look, not what to conclude.

| Warning | Explained by |
|---|---|
| `'PNR_SDC_FILE'` (and `'SIGNOFF_SDC_FILE'`) `is not defined. Using generic fallback SDC` | tt-support-tools gives no constraints file, so LibreLane's generic one applies: inputs and outputs at 20 % of `CLOCK_PERIOD` from the edge (the timing-closure skill has the details). |
| `klayout__drc_error__count not reported. KLayout.DRC may have been skipped.` | `RUN_KLAYOUT_DRC: 0` in `src/config.json` ("Save some time"): the KLayout DRC did not run; Magic DRC did, and CI's precheck runs KLayout's checks. |
| `[RSZ-0020] found N floating nets.` | the `details` name the nets; on the templates they are `VGND` and `VPWR`. |
| `Bterm VPWR is declared as a 'POWER' pin. It will be ignored.` (and VGND) | printed by `Odb.ApplyDEFTemplate` when it applies the tile's pin template; no source states more. |
| `Threshold for Threshold-surpassing long wires is not set.` | `WIRE_LENGTH_THRESHOLD` is unset, so that checker is skipped. |
| `'VSRC_LOC_FILES' was not given a value` | the message says to ignore it unless integrating a top-level chip. |
| `input pin(s) without antenna gate information`, `output pin(s) without antenna diffusion information` | the counts match the top module's unused inputs and its tied or undriven outputs: check them against the RTL. |
| `[CTS-0083] No clock nets have been found.` | `clk` drives no register: right only for a design with none. |
| `[GPL-0302] Target density … is too low for the available free area.` | utilisation above `PL_TARGET_DENSITY_PCT`; the area-fit skill reads it. |
| `Setup violations found in the following corners:` | setup slack is negative at those corners; only a typical (`tt`) corner fails the harden. The timing-closure skill reads it. |
| Max slew or max capacitance violations (counted per corner in the timing step's `summary.rpt`) | they never fail a harden (LibreLane's checkers only warn). LibreLane's timing closure guide: "Violating maximum capacitance and maximum transition constraints are OK if you don't have setup/hold violations. It is always good to check them as they are indicators of design issues." Say which corners have them and whether setup and hold are clean. |

A setup or hold violation, a DRC, LVS or antenna count, or a warning not in this table is never passed over: trace it from its cited lines.
