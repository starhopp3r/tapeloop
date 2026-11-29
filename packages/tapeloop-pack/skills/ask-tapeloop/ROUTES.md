# Routes

The tables ask-tapeloop routes from. Read the one that fits: the current stage (digital or analog), the situation the user describes, or the model skill a task needs. The commands are typed by the user; model skills the agent loads itself, and the user can run any of them with `/skill:<name>`.

## From the current stage

**Digital (ihp, sky, gf):**

| Current stage or state | Next step |
|---|---|
| info | "Pins not named yet" (planned later at creation): `/to-spec` names them with the spec, or `/skill:pin-planning` now; by hand, `/pins`. Otherwise fix the problems `tt_status` lists in `info.yaml`. |
| spec (advisory) not started or in progress | `/grill-with-docs` (which ends with deep research on the agreed design, unless the user skips it), then `/to-spec`. A spec is advisory, but every later skill reads it. |
| rtl, rtl-test | `/implement` (or `/to-tickets` first for a large design). A failed rtl-test: `/skill:diagnosing-bugs`. |
| harden | `/implement` hardens once the tests pass; `/harden` hardens the design as it is now (again after a change). Too big for the tile: area-fit. Negative slack: timing-closure. Both lay out the options and ask. |
| gl-test | `tt_gl_test` after a passing harden. Failing where rtl-test passes: `/skill:gate-level-debug`, which compares the two runs' waves. |
| docs | `/skill:project-docs` writes `docs/info.md` from the spec; `tt_docs_check` is the evidence. |
| precheck, viewer | `/skill:precheck` says what precheck will check; `/ship` pushes, then precheck reads the job check by check. A viewer failure: `/ci-setup`, or the recovery `tt_ci_recover` offers. |
| a stage stale | Re-run its tool; nothing else is needed unless it fails. |
| local and CI disagree | Compare the two logs (`tt_ci_logs`) before changing the design. |
| several things failing or unexplained | `/triage` sorts them into work. |

**Analog (sky-analog):**

| Current stage or state | Next step |
|---|---|
| info, spec | As for digital. The spec has Operating conditions instead of Timing. |
| schematic, simulation | `/implement`, or `/skill:analog-flow` for the stage map: the limits table, the testbench and a hand-written SPICE circuit, `tt_analog_sim`; then a person draws the xschem schematic. A measurement outside its limits that resists a fix: `/skill:diagnosing-bugs`. Simulation in progress as "ran, not judged": limits are missing from the table. |
| layout | A person draws it in Magic; analog-flow says what and where. Before pushing, `/skill:analog-layout-review`: what TapeLoop checked, and the person's checklist. |
| drc, lvs, post-layout-sim | analog-flow runs `tt_analog_drc`, `tt_analog_lvs` and post-layout `tt_analog_sim`. |
| export | `tt_analog_check`, read by analog-layout-review. |
| docs, precheck, viewer | As for digital. |

## Beside the main flow

User commands, by situation:

| Situation | Command |
|---|---|
| Work too big for one session, with open decisions in the way | `/wayfinder`: a map of decision tickets, one per session. |
| Unsure about a plan and want it questioned, without writing anything | `/grill-me` |
| A question only someone else can answer (a mentor, a PMOD's maker) | `/to-questionnaire` |
| Failed stages, CI failures, warnings or issues piling up | `/triage` |
| The RTL's modules make changes or tests hard | `/improve-rtl-architecture` |
| Ending a session with work still open | `/handoff`, then `tapeloop @<file>` next time. |
| Wanting to learn chip design from this project | `/teach` |
| Moving a digital design to another PDK (SkyWater, IHP, GlobalFoundries) | `/pdk-port` |
| "Help me with pins": which pin carries what, or the pins not named yet | `/skill:pin-planning`; by hand, `/pins` |
| The last message did not make sense | `/wait-what` |

Model skills the agent loads when a task fits; the user can run any of them with `/skill:<name>`:

- **diagnosing-bugs**: a failing test, X on the outputs, a measurement out of bounds. **gate-level-debug**: a gate-level test failing where the RTL test passes.
- **research**: one fact outside the project (a spec page, a tool's limit, a datasheet), fetched and cited by a researcher sub-agent.
- **deep-research**: the design just agreed, or a broad question at any time (`/skill:deep-research <question>`): prior art, architecture, standards, limits, verification and pitfalls, gathered by researcher sub-agents into `docs/research.md` and its one-page brief. "Research: older than the spec" in `tt_status` is a reason to run it again.
- **prototype**: a throwaway answer to one question: a Python model of the logic, or a synthesis to see what fits a tile.
- **wizard**: a script that walks the user through a step only they can do: installing a tool TapeLoop never installs, or bench bring-up.
- **grilling**, **domain-modeling**, **module-design**: the interview, the project's terms and ADRs, and the vocabulary for splitting RTL into modules.
- **tdd**, **design-review**, **pr**, **writing-for-agents**: test-first building, the review, a pull request body, writing skills and `AGENTS.md`.
- **Chip skills**: **template-select** (which template and shuttle), **pin-planning** (the pinout and `info.yaml`'s labels), **area-fit** and **timing-closure** (a design over its tile or with negative slack), **analog-flow** and **analog-layout-review** (the analog stages, the person's steps and checklist), **project-docs** (`docs/info.md`), **precheck** (CI's last check, read check by check).
