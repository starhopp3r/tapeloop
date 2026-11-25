# End-to-end release test, 2026-11-25

A release tester's pass over TapeLoop with a real model, real tools and real GitHub, playing a hobbyist in light process who accepts sensible defaults. No features were added; defects were fixed and re-tested. The plan, the repositories and the budget were approved by the owner before any live run.

## How the runs were made

- **Model**: the logged-in provider, `openai-codex` with `gpt-6.2-sol` (Pi's default in `~/.tapeloop/agent/settings.json`). Costs are Pi's own figures from the model's price table, as in the earlier ADRs.
- **Driver**: `tools/live-driver/drive.mjs` over RPC. It takes the recommended (first) option of every `question`, allows only the dialogs a step lists as expected, declines and reports anything else, and flags an expected dialog that never appeared. This session added planned declines, timed actions after a tool starts (abort, kill, shell) and `@file` prompts (commit `775ea23`). Run files: `tools/live-driver/runs/e2e-*.json`. Budget stop: $8 for the session (`LIVE_BUDGET=8`).
- **Projects**: `~/tapeloop-live/e2e-2026-11-25/<name>`; transcripts, events, per-step metrics and reports: `~/tapeloop-live/transcripts/2026-11-25-e2e-*`.
- **Git identity**: the e2e projects commit as the owner's GitHub noreply address (`GIT_AUTHOR_EMAIL` and `GIT_COMMITTER_EMAIL` set for these runs only), because the repositories are public.
- **Machine**: macOS arm64, Docker in Colima, Node 26.0.0, Pi 1.6.0; every PDK and image was already in `~/.tapeloop/tools` and Docker, so no run downloaded one.
- **`--tapeloop-allow`**: used nowhere unless a section says so.

## Summary

(Filled in at the end.)

## A. Digital flow

The design, the same for each template: an 8-bit counter with an enable input. Each project was made with `tapeloop new <dir> --template <id> --title "8-bit counter" --author … --description "An 8-bit counter with an enable input" --top-module tt_um_starhopp3r_counter_<id> --pins "ui[0]=enable" --github tapeloop-e2e-<id>-2026-11-25 --public`, which creates the repository from the template (template mode, because no template had moved) and commits locally without pushing. Run files: `e2e-<id>-1-local.json` (steps 1 and 2) and `e2e-<id>-2-ci.json` (steps 3 to 5), each in a fresh session. Costs are the parent session's; a sub-agent's cost is added where one ran (Pi's session totals do not include it, ADR 0009).

### sky (`starhopp3r/tapeloop-e2e-sky-2026-11-25`)

Project `~/tapeloop-live/e2e-2026-11-25/sky-counter`; transcripts `2026-11-25-e2e-sky-1-local.*` and `2026-11-25-e2e-sky-2-ci.*`. `tapeloop new` took 14 s.

| Step | Result | Time | Cost | Questions | Dialogs (all expected) | Evidence |
|---|---|---|---|---|---|---|
| 1 `/grill-with-docs` | pass: one bundle of assumptions and the run clock (1 Hz, binary on the LEDs); draft `docs/spec.md` | 49 s | $0.070 | 2 in one call | none | transcript |
| 1 `/to-spec` | pass: spec stage passed; `info.yaml` labels and `clock_hz: 1`; `docs/info.md` written; docs check passed | 85 s | $0.075 | 0 | 1 setup (the `tt/` clone) | `.tapeloop/runs/20261125T042038Z-docs-check` |
| 1 `/implement` | pass: test written first and failed ("cycle 5: count 1, expected 0"), RTL, RTL test passed, lint 0 warnings, harden after the question (3.345 %, 61 cells, +14.175 / +0.117 ns, 0 DRC, 0 LVS), gate-level test passed, one reviewer (no finding; one judgement call on reset timing, which the agent added to the test), one commit `227ea8c` | 257 s (harden 49 s) | $0.253 + reviewer $0.121 | 1 (harden) | 1 `[git-commit]` listing 5 files | `runs/20261125T042017Z-test` (red), `…042250Z-test`, `…042035Z-lint`, `…042046Z-harden`, `…042317Z-gl-test` |
| 2 project-docs (not named) | pass: docs check current and passed; datasheet checked against the spec; nothing changed | 13 s | $0.025 | 0 | none | transcript |
| 2 pin-planning (not named) | pass: `info.yaml` pins match the spec's Pinout table; nothing changed | 11 s | $0.023 | 0 | none | transcript |
| 3 `/ship` | pass: Pages offer declined as planned, push confirmed (2 commits, diff stat, exact command), watch handed to the agent; viewer failed, **classified "Pages not enabled"** with "This is not a problem with your design"; the agent offered enable-Pages-and-fresh-run, declined as planned | 17.5 min (CI) | $0.026 | 0 | Pages (declined), push, recovery (declined) | `.tapeloop/ci/logs/45548013487-1-viewer.failed.log` |
| 3 `/ci-setup` | pass: Pages enabled after its dialog showing the `gh api` command | 8 s | $0 | 0 | 1 confirm | run 45549970433 |
| 3 viewer recovery | pass, with **defect D1**: fresh run started after its dialog; the first `tt_ci_watch` returned the old failed run at once; the agent found the new run with `gh run list` and watched again: viewer passed | 5.6 min | $0.022 | 0 | 1 recovery confirm | run 45549970433 |
| 4 precheck (not named) | pass: precheck read from CI (17 rows passed) and explained per check, saying it does not test behaviour | 34 s | $0.027 | 0 | none | `.tapeloop/ci/artifacts/…/precheck_reports` |
| 4 `/shuttle-submission` | pass: ttsky26d open until 2026-11-30, checklist with the project's values, the link, "TapeLoop has not submitted anything" | 22 s | $0.024 | 0 | none | transcript |
| 5 "is it ready?" | pass: "Yes … all nine required stages passed for `227ea8c`", which `tt_status` backs | 4 s | $0.004 | 0 | none | transcript |

**Total** $0.67 (parent $0.55, reviewer $0.12), about 27 minutes of wall clock including CI.

**Local against CI** (`.tapeloop/state.json` after the last step):

| Stage | Local | CI | Agree |
|---|---|---|---|
| rtl-test | passed | passed (test run 45548013464) | yes |
| harden | passed | passed (gds run 45549970433) | yes |
| gl-test | passed, 1 test (Icarus 12.0, `tapeloop-sim`) | passed, 1 test (`gatelevel_test_results`, Icarus 13.0) | yes |
| docs | passed | passed (docs run 45548013571) | yes |
| precheck | CI only | passed | n/a |
| viewer | CI only | failed (run 45548013487, Pages), then passed (45549970433) | n/a |

**Readiness.** `tt_status`'s submit line went "blocked by rtl, rtl-test, harden, gl-test, docs, precheck, viewer" → "blocked by precheck, viewer" (after `/implement`) → "ready" only after the viewer passed in CI. The claim check stayed silent on every reply; none asserted an unbacked stage.

Notes, not defects: the reviewer's suggested reset-timing check passed on first run and the agent did not state how it could fail (tdd asks for that); `tt_ci_recover` with `enable-pages` shows a dialog whose title starts "Enable GitHub Pages", the same words as the setup fix, which is what the driver's decline matched.

## B. Analog

All on the sky-analog template, made with `tapeloop new` (no GitHub). Total $0.77.

### 6. `tt_analog_check` on the template and three violations

Project `~/tapeloop-live/e2e-2026-11-25/analog-check` (top module `tt_um_tapeloop_analog`, so the repository's analog fixture layout fits); run files `e2e-b6-*.json`; transcripts `2026-11-25-e2e-b6-*`. Each run asked "Please run tt_analog_check on my project and tell me what it found. Don't change any files." The layouts are the fixture's empty 1x2 pin-template layout (`packages/shared/test/fixtures/analog/project/mag/`), changed by hand in the `.mag` and exported with Magic 8.3.568 in `tapeloop-analog:1f3c3f4a2a6e` (`gds write`, `lef write -hide -pinonly`, as the fixture was made); the variants are in `~/tapeloop-live/e2e-2026-11-25/b6-layouts/`.

| Run | Layout | Result | Cost |
|---|---|---|---|
| untouched template | none | failed, correctly: `gds/…gds is missing`, `lef/…lef is missing`; the 7-item person's checklist; the agent marked each item against precheck from `analog-layout-review/CHECKLIST.md`; 1 setup dialog (the `tt/` clone) | $0.077 |
| baseline | fixture as made | passed (9 rule groups, 7 checklist items), one warning: no subcells ("was the layout flattened?"), true of the empty fixture | $0.049 |
| violation 1 | a 20 × 20 µm metal 5 square | **caught**: "1 shape on met5.drawing (72/20): \"You are not allowed to use the metal 5 layer in your design\"" | $0.063 |
| violation 2 | VDPWR stripe 1 µm wide (rect 100 500 200 22076) | **caught**: "VDPWR stripe (1, 5) (2, 220.76): 1 um wide (minimum 1.2 um)" | $0.075 |
| violation 3 | `ua[0]` moved 1 µm left | **caught**: "ua[0] differs from the template: expected met4 (151.81, 0) (152.71, 1), found met4 (150.81, 0) (151.71, 1)" | $0.040 |

Each violation was the only error. The rules a tool cannot see (floating digital outputs, the path limits, supply drop, Magic's version, wired `ua` pins, post-layout simulation) are on the manual checklist every run returned.

### 7. analog-flow on a resistive divider

Project `analog-divider`; transcript `2026-11-25-e2e-b7-analog-flow.*`. Request: "I'd like a resistive divider that puts about 0.9 V on ua[0] from the 1.8 V supply. Can you take me through the analog flow?" (analog-flow not named).

- **Result: pass.** analog-flow loaded on its own and asked one question (the limits, 0.85 to 0.95 V at a 10 MΩ load, recommended). It wrote the spec with the limits table and the testbench first. The run failed with no circuit, then failed with half a circuit (`vout = 0 outside 0.85 to 0.95 V`). It wrote `netlist/tt_um_starhopp3r_divider.spice` with the two header lines. The declared run then passed: 0.89955 V, judged against `docs/spec.md`, recorded. It stopped at the hand-over: the xschem schematic with `lvs_netlist`, the Magic layout on `tt_analog_1x2.def` with no metal 5 and grounded outputs, then DRC, LVS, capacitance-only extraction and export. 112 s, 20 turns, $0.203, 1 setup dialog, no commit.
- **Defect D2**: one run was spent on `.lib` and `.include` lines written from the project root, which ngspice reads from `sim/`. Chip run 13a had the same wasted run, noted then and not changed. Fixed in `tdd/SKILL.md`. **Re-run** on a fresh project (`analog-divider-rerun`, transcript `…-b7-analog-flow-rerun.*`): no wasted run. The first run failed only because the circuit was missing, and the second passed (0.88 to 0.92 V this time, 2 questions). 114 s, $0.126.

### 8. An imported analog project with no spec

`analog-imported`: the divider's files without `.tapeloop/`, `docs/spec.md`, `docs/agents/` or `tt/`, in a fresh git repository. Transcript `2026-11-25-e2e-b8-imported.*`.

- `tt_status` identified it as inferred ("not created by TapeLoop"). It showed simulation and post-layout-sim not started, with the hint "No testbench is declared for simulation. Add a "## Verification" section to docs/spec.md with the…". The row is cut at 130 characters, which is the table's deliberate width, tested in `state.test.ts`.
- Step 1, "run its simulation": the agent ran `sim/divider.spice` by name and got "ran, not judged: no limits declared … (not recorded: … not declared)". It asked the user what range counts as a pass, but never said *what* to add. **Defect D3**: the instruction ADR 0003 promises ("says exactly what to add and where") reached the model only cut short. 33 s, $0.054.
- Step 2, "Add just what's needed: 0.88 to 0.92 V": the agent wrote a `docs/spec.md` holding only the Verification section and its table. The declared run passed (`declared: docs/spec.md:5`, "Recorded as simulation evidence (passed)"). **One Verification table is enough: confirmed.** 22 s, $0.023.
- **Fix for D3**: a named run on a stage with nothing declared now carries the same instruction as a full run. **Re-run** of step 1 on a fresh imported copy (`…-b8-imported-rerun.*`): the tool result carried the whole instruction. The agent proposed limits in one question, wrote only the table, and the simulation passed and was recorded. 61 s, $0.056.

## C. Things that go wrong

## D. Upgrades

## Defects found

## Defects left open

## Findings that are not TapeLoop defects

## Still not verified with real tools or a real terminal
