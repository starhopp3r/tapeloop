---
name: timing-closure
description: "When a harden shows negative setup or hold slack: find the failing paths, keep the harden's timing target (CLOCK_PERIOD) apart from the run clock the board drives (clock_hz), lay out the options with numbers, and harden again only after the user's yes. Use when tt_harden reports negative worst slack or setup or hold violations, or the user asks how fast the design can run."
license: MIT
metadata:
  origin: tapeloop
  upstream-skill: "(none)"
---

# Timing closure

Two clocks are easy to confuse, and this skill keeps them apart:

- **The timing target**, `CLOCK_PERIOD` in `src/config.json` (nanoseconds): what the harden checks every path against.
- **The run clock**, `clock_hz` in `info.yaml`: the frequency the demo board drives `clk` at. It does not reach the harden.

Slack is how much time a path has left against the target; negative slack is a violation. Explain both terms the first time the user sees them ([SETTINGS.md](../setup-tapeloop/SETTINGS.md), "Talking to a beginner").

## 1. Read the violation

1. Call `tt_status`. When it shows research, read the brief, and the architecture or pitfalls finding when the slow path is one research discussed (a known critical path, a pipelining choice). Read the last harden's summary: `setupWorstSlackNs`, `holdWorstSlackNs`, `setupViolations`, `holdViolations`, and the warnings ("Setup violations found in the following corners: …").
2. Read `src/config.json` (`CLOCK_PERIOD`, the hold margins), `info.yaml` (`clock_hz`), and the spec's Timing section: both values may be agreed.
3. Find the worst paths in the run's kept copy of the post-route timing step, `reports/*-openroad-stapostpnr/`: `summary.rpt` has one row per corner with its worst setup and hold slack and violation counts; each corner's folder has `checks.rpt`, which lists the violating paths. For the worst path, note its start and end (a register, or an input or output port), the corner, and the logic between. Read these two files, not the harden's working directory.

## 2. Understand what the harden checked

[FACTS.md](FACTS.md) has the sources for these:

- **Every path is timed against `CLOCK_PERIOD`**, with LibreLane's generic constraints, because tt-support-tools gives no constraints file: inputs arrive and outputs leave 20 % of the period from the clock edge (4 ns each at 20 ns), with 0.25 ns clock uncertainty and a 5 % derate. A path from an input pin straight to an output pin therefore has only 60 % of the period.
- **Corners**: sky130 and gf180 report nine (typical, slow and fast process, each with three wiring corners); IHP three.
- **What fails the harden**: a hold violation at any corner; a setup violation only at a typical (`tt`) corner. A setup violation at a slow corner lets the harden finish with a warning, which still needs accounting for.
- **The board's clock**: Tiny Tapeout expects "around 66 MHz" at most (https://tinytapeout.com/specs/clock/), and up to 10 ns of delay from the pad to the design's clock.

## 3. The options, with numbers

**Setup** (the path is too slow for the target):

1. **Relax the target to what the design needs.** When the run clock's period (1 / `clock_hz`) is longer than `CLOCK_PERIOD`, the target is stricter than the board will drive it. Offer `CLOCK_PERIOD` back to the template's 20 ns, or to a value between that and the run clock's period, with the slack each would leave (the worst slack plus the change in period, as a first estimate). The template's own comment says "Increase this in case you are getting setup time violations."
2. **Shorten the path**: add a register stage, split a wide adder or multiplier, or register an output that goes straight from an input. Say what the user would notice: a result one clock later is a spec change.
3. When the run clock itself needs the speed (the agreed `clock_hz` is faster than the design manages), the trade-off is the run clock or the design: put both to the user. Never change `clock_hz` to make timing pass.

**Hold** (a path is too fast, usually from clock skew): the harden failed. Read the path; LibreLane's guide says hold violations matter more than setup ("your chip can be completely non-functional"). Options: raise `PL_RESIZER_HOLD_SLACK_MARGIN` (the template's comment: "Increase them in case you are getting hold violations"); a hold violation from or to a port points at the generic I/O constraints, which the user can only change with their own constraints file (the FAQ's custom SDC). Put it to the user.

Ask with the `question` tool, recommended option first, giving each option's expected slack and what changes at the pins. Make the recommended option the change **and** the harden that measures it ("Set 20 ns and harden again"), so one answer covers both; offer the change alone as another option. `CLOCK_PERIOD` in the spec and `clock_hz` are agreed values: change either only after this answer.

## 4. Apply, then harden after a yes

1. Make the chosen change: `CLOCK_PERIOD` (and the spec's Timing line), or the RTL test-first with the tdd skill (`skill:tdd`), then `tt_test` and `tt_lint`.
2. When the user chose the change and the harden together, `tt_harden` now. When they chose the change alone, ask with the `question` tool before hardening ("Harden now" recommended; several minutes).
3. Read the new summary as [RESULTS.md](../harden/RESULTS.md) says and quote the slack against the old. If a violation remains, report it and go back to step 3 once; after a second miss, stop and put it to the user.
4. After a passing harden with positive slack, `tt_gl_test`.

**Light**: the decision and its reason go in the spec's "Decisions and assumptions". **Full**: an ADR when the timing target or the run clock changes. Nothing is committed unless the user asks; the guard confirms the commit.

## Report

The worst path before and after (start, end, corner, slack), the timing target and the run clock kept separate, the option chosen, and the harden's numbers quoted from its summary. Slack is a static timing estimate of the layout, not a measurement of the chip in silicon.
