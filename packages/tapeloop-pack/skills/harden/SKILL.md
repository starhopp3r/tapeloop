---
name: harden
description: "Harden the digital design to GDS with LibreLane, read every number and warning in the result, run the gate-level test, and route a failure to the right skill: area to area-fit, slack to timing-closure, a gate-level failure to gate-level-debug."
disable-model-invocation: true
license: MIT
metadata:
  origin: tapeloop
  upstream-skill: "(none)"
---

# Harden

Harden the design the user has now: LibreLane takes the RTL to a layout (GDS) for the tile size in `info.yaml`, in several minutes. Typing `/harden` is the user's yes to one harden; a second harden in this run asks again.

## 1. Before the harden

1. Read the settings and the process as [SETTINGS.md](../setup-tapeloop/SETTINGS.md) says. Call `tt_status`. When it shows research, read the brief's sizes and clocks of prior designs (`docs/research.md` from the top to the end of its "## Brief"): after the harden, compare the measured numbers with them in one line. The harden's numbers are evidence; research's are claims.
2. **Digital only.** On the sky-analog template there is nothing to harden: a person draws the layout. Load the analog-flow skill (`skill:analog-flow`) and follow it instead.
3. **Tests first.** rtl-test must be passed on the current inputs. If it is not run or stale, run `tt_test`; if it fails, stop: the failing test comes first (`skill:diagnosing-bugs`), and say that no harden ran.
4. **Lint** with `tt_lint` when `src/` changed since the last lint. Account for every warning as [RESULTS.md](RESULTS.md) says before going on.
5. Read `info.yaml` (`tiles`, `clock_hz`), `src/config.json` (`CLOCK_PERIOD`, `PL_TARGET_DENSITY_PCT`) and the spec's Timing and Tile budget: the harden is judged against the agreed tile budget and timing target, so state both before it starts.
6. **Silicon art.** When `tt_status` shows art, it is part of what is hardened (`macros/`, its `MACROS` entry in `src/config.json`): leave those files and lines to `/chip-art`, and after the harden run `tt_gl_test` and say the precheck runs in CI. The art blocks no cells; a placement or routing failure near it goes to the person, who moves it with `/chip-art`.

## 2. Harden and read the result

1. `tt_harden`. It streams LibreLane's steps; the tool asks before any download it needs.
2. Read its summary as [RESULTS.md](RESULTS.md) says: whether it passed or where it stopped, utilisation, cells, worst setup and hold slack, DRC, LVS and antenna counts, and every warning with its cited step log and details.
3. Every warning ends explained, fixed or put to the user. A harden with an unexplained warning is not finished: do not move on to the gate-level test or the report.

## 3. Where a failure goes

| What the summary shows | Next |
|---|---|
| It stopped in placement, or utilisation is over the tile | Load the area-fit skill (`skill:area-fit`). |
| Negative worst setup or hold slack, or setup or hold violations | Load the timing-closure skill (`skill:timing-closure`). |
| DRC, LVS or antenna counts above zero | Report each count with its cited report line and ask with the `question` tool how to proceed; never call the harden clean. |
| It failed for a reason none of these covers | Read the cited error lines; report what failed and at which step, and stop. |

Those skills ask before anything that changes the design or the tile count, and before any second harden. Agreed values (the tile budget, the run clock, the timing target) are binding: a fix that changes one is asked first, never written quietly.

## 4. After a passing harden

1. `tt_gl_test`: the project's testbench against the hardened netlist. If it fails where rtl-test passes, load the gate-level-debug skill (`skill:gate-level-debug`).
2. The harden changes no file the project commits, so there is nothing to commit. If an earlier step changed files (a lint fix), say which are uncommitted.
3. **Light**: if the spec's Build checklist has a harden item, tick it when harden and gl-test are both passed. **Full**: if a ticket covers the harden, offer to comment on it with the numbers; the guard asks before the `gh` write.

## 5. Report

From `tt_status` and the summaries: harden passed or failed and where, utilisation and cells, worst setup and hold slack against the timing target (`CLOCK_PERIOD`, not the run clock), DRC, LVS and antenna counts, each warning and what was done about it, and the gate-level test's result. Quote the numbers from the summary. Name any stage still stale or not run. The evidence is about the hardened layout and its simulations, not the chip in silicon.
