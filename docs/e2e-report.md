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

## C. Things that go wrong

## D. Upgrades

## Defects found

## Defects left open

## Findings that are not TapeLoop defects

## Still not verified with real tools or a real terminal
