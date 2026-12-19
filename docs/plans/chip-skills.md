# Chip-skills sessions: analog tools, twelve chip skills, live tests

Approved by the owner on 2026-11-25, with the changes under "Scope split".

## Scope split (the owner's decision, after review)

This plan is saved as `docs/plans/chip-skills.md` and committed first.
- **Session 1 (this one)**: section A with its tests, then live runs 13c, 14 and 15. Then stop and report.
- **Session 2**: sections B and C, then live runs 11, 12, 13a and 13b.

**The owner's changes, folded in below:**
- Imported analog designs (A2 and A5).
- A driver that declines unexpected dialogs (D).
- The analog image's build checked on this machine (A1).
- **Accepted as proposed**: the limits in the spec table, "ran, not judged", the own image with CI's Magic and its pin check, no `/harden` on the welcome card, harden's reading guide shared with implement, and a pause before the first live run.

## Context

TapeLoop's 27 ported skills are done (ADR 0008). Two pieces of work remain. First, the analog side is unfinished: none of Magic, netgen or ngspice is installed on this machine; `tt_analog_sim` passes whenever ngspice exits cleanly and never judges a measurement; and any throwaway testbench overwrites real evidence (AGENTS.md, Open questions: "analog pass criteria", the owner's decision of 2026-11-25). Second, the skills specific to Tiny Tapeout have not been written. This session fixes the analog tools first, because the skills depend on them. It then adds 12 chip skills with no upstream, wires them in, and tests the whole thing live with the logged-in provider (`openai-codex`, `gpt-6.2-sol`, set in `~/.tapeloop/agent/settings.json`).

Your decisions in this planning step:
- **Amend AGENTS.md.** TapeLoop never installs analog tools on the host. When one is missing, it may build a pinned container on the user's agreement and show the command first. xschem, KLayout and interactive Magic stay local-only.
- **Own image with CI's Magic version.**

Facts checked this session:
- CI's precheck takes Magic 8.3.568 from nixpkgs `cee01fe2` (tt-support-tools `precheck/default.nix` at `7d2d2ef`).
- That nixpkgs pin has no VLSI netgen; its `netgen` package is the FEM mesher.
- The local `ghcr.io/librelane/librelane:3.0.14` image has Magic 8.3.623, netgen 1.5.316 and KLayout, but no ngspice or xschem.

## A. Analog tools

### A1. Local tool, else a pinned container (ADR 0004 amendment; AGENTS.md "Chip tools run locally" line amended)
- **Pins.** Add `analog` to `data/versions.json`:
  - the base image: the same Ubuntu 24.04 digest that `simulation` uses;
  - the Magic tag, `8.3.568`, recorded as "CI precheck's Magic: nixpkgs cee01fe2 via tt-support-tools precheck/default.nix";
  - a netgen tag;
  - the exact Ubuntu `ngspice` package version;
  - the date verified.
  
  Before pinning, check every version against its source: the Magic and netgen tags on GitHub, and the ngspice package in Ubuntu noble. `packages/shared/src/pins.ts` gets the type and loader; nothing else hardcodes these versions.
- **New `packages/shared/src/eda/analog-container.ts`**, modelled on `eda/sim.ts`:
  - `analogDockerfile(pin)` builds Magic and netgen from source at their tags (git clone, configure, make install) and installs ngspice with apt;
  - `analogImage()` tags the image `tapeloop-analog:<hash of recipe>`;
  - `writeAnalogDockerfile()` writes it under `~/.tapeloop/tools/analog/<hash>/`;
  - `chooseAnalogRunner(run, pin, tool)` picks a local binary when it is on PATH, otherwise the container when Docker is running and the image is built, otherwise reports what is missing.
  
  Reuse `containerRun()` and `userArg()` from `sim.ts`: home is mounted at the same path, and the project too when it is outside home. That way the PDK root (`pdk/precheck-<hash>`), the project and the run directories keep their paths.
- **Tools.** In `eda/analog.ts`, each `step()` call for `magic`, `netgen` and `ngspice` is wrapped through the chosen runner, the way `digital.ts` wraps `make` for tests. xschem netlisting stays local-only. In container mode, LVS needs a SPICE schematic netlist, and a `.sch` testbench needs local xschem; the tool's message says so. Each summary gains `runner: "local" | "docker"` and the tool version.
- **Doctor** (`doctor.ts`):
  - for magic, netgen and ngspice, the check becomes "ok, local X" or "ok, container" when the image is present; otherwise it fails with a fix that builds the image after the command is shown (the same flow as the "simulator" check);
  - xschem and KLayout stay warnings with no fix, and the message says they need a window and are local-only;
  - `TOOL_CHECKS` for `tt_analog_drc`, `tt_analog_lvs` and `tt_analog_sim` use the new check ids, and `tt_analog_sim` also needs `pdk` (the sky130 models);
  - the image goes into the list of TapeLoop's Docker images, with its size and the `docker image rm` command;
  - `--check-pins` compares the Magic pin with the nixpkgs pin in `precheck/default.nix`.
- **Building the image on first use (your item 4).**
  - **Before relying on it**, I build it once on this machine (arm64, Docker in Colima) and record the build time and image size in ADR 0004 and doctor's notes.
  - **A smoke test after `docker build`**: `magic --version`, `netgen -batch quit` and `ngspice --version` inside the image, each matching the pin. A failed smoke test removes the tag.
  - **No half-built image.** `docker build` tags only on success, and the build uses `--force-rm` so no intermediate containers are left. Any failure gives a message naming the failed step and its log in the setup run directory, and confirms that no `tapeloop-analog` image was tagged.
  - **Unit tests** cover each failure path with a fake runner.
  - **If the source build fails on arm64** in a way I can't fix within pinned versions, I stop and tell you.
- **ngspice with the PDK.** The tool sets `PDK_ROOT` and `PDK`. It also gives ngspice the PDK's `libs.tech/ngspice/spinit` settings through `SPICE_USERINIT_DIR`, or a `.spiceinit` in the run directory. I verify which works, against the ngspice manual and the pinned version. The summary reports the model library path, so testbenches include it from there.

### A2. Pass criteria: where limits are declared (my decision)
- **Limits are declared once, in `docs/spec.md`.** They go in the Verification section, in a fixed-shape table: `Testbench | Stage | Measurement | Min | Max | Unit`. Min and Max are numbers in the unit given, accept SPICE scale suffixes (`850m`), and either may be `-` for a one-sided limit.
- **Testbenches carry no numbers**, only `.meas` statements whose names match the table's Measurement column. ngspice prints names in lower case, so the match ignores case. A spec and a testbench therefore cannot disagree: the testbench never states a limit. The spec is also where agreed values already live (SETTINGS.md).
- **New `packages/shared/src/eda/limits.ts`**: `parseSimLimits(specText)` returns rows and parse problems with line numbers; `judge(measurements, rows)` returns one verdict per row: inside, outside, missing (the measurement was not produced), or not judged. Any `.meas` with no row is reported as unjudged.
- **Verdict:**
  - **passed** only when every row for the stage's declared testbenches is inside its limits;
  - **failed** when any row is outside or missing, or when ngspice errors;
  - **ran, not judged** when no limits are declared for that stage. This becomes a new record result, `"unjudged"`, in `project/state.ts`. It derives to status `in-progress` with the reason "ran, not judged: no limits declared in docs/spec.md Verification". It never passes the stage and never counts as a failure, so it never hides a CI failure or a local one.
- **Staleness.** The fingerprint gains a markdown-section selector, `docs/spec.md#Verification`, next to the existing `info.yaml#` selector in `project/fingerprint.ts`. It goes into the `simulation` and `post-layout-sim` inputs in `data/templates.json`. Changing a limit makes simulation stale; editing the rest of the spec does not.
- **Declaring a testbench without limits.** A row with Min and Max both `-` declares the testbench and its measurement without judging it. A full run of testbenches declared only like that is "ran, not judged".
- **Spec check.** The analog `spec-doc` check reports a malformed limits table as a problem in the spec stage, which stays advisory.
- **The table stands alone.** It is read from the Verification heading only, by the same heading rules as `specSections`, whatever other sections exist or are missing. A `docs/spec.md` holding nothing but `## Verification` and the table is enough for simulation to pass. The spec stage then shows in progress, which is advisory and blocks nothing. A unit test covers this.

### A5. Imported analog projects (your item 2)
**What I found.** In `project/state.ts` readiness, only `advisory` stages are skipped, and only `spec` is advisory. `simulation` and `post-layout-sim` are blocking. Today, an imported analog project passes simulation on any clean ngspice run. After this change, it needs declared limits. That is a deliberate tightening, and the ADR amendment says so.

**What it sees.** A new hint check, `sim-limits`, follows the pattern of `docsHints` and `exportHints`. The registry sets it as `check` on `simulation` and `post-layout-sim`. When nothing is declared for the stage, the `tt_status` reason (and so the rail and the dashboard) and `tt_analog_sim`'s headline both say exactly what to add and where. For example:

> No testbench is declared for simulation. Add a "## Verification" section to docs/spec.md with the table `| Testbench | Stage | Measurement | Min | Max | Unit |` and one row per measurement your testbench's `.meas` lines produce, e.g. `| sim/tb.spice | simulation | vout | 0.85 | 0.95 | V |`. The other spec sections are not needed.

For a malformed table, the reason cites the spec's line.

**The full path to ready, stage by stage, for an imported analog project with no spec:**
- info passes;
- spec is not started (advisory);
- schematic passes on its files;
- simulation is not started, with the message above, and passes once its rows are declared and a full run is inside them;
- layout passes on its files;
- drc and lvs pass on their runs;
- post-layout-sim is the same as simulation, with rows whose Stage is `post-layout-sim`;
- export passes on `tt_analog_check`;
- docs passes on `tt_docs_check`;
- precheck and viewer come from CI.

So the one addition an imported project needs is one Verification table covering both stages. This goes into the final report and ADR 0003's amendment. A unit test builds an inferred analog project with only that table and checks that readiness lists no spec blocker and passes simulation once the run is inside its limits.

### A3. Evidence only from declared testbenches; the no-record option
`tt_analog_sim` parameters:
- **`testbench` omitted**: runs every testbench declared for `stage` (default `simulation`), judges every row and records one stage result. This is the only form that records evidence.
- **`testbench` named**: runs that one file and records nothing, like `tt_test`'s `tests`. If the file is declared, it is judged against its rows. A shrunk copy is judged against the declared testbench it came from when `limitsFrom` names that testbench. Otherwise the headline says "not judged".
- **`record: false`**: the explicit no-record option on a full run, for diagnosis and prototypes.

Headlines say what was recorded and why. Runs that record nothing still write `.tapeloop/runs/` logs.

`analog-tools.ts` gets the new schema. `runChipTool` already supports a run with no stage: set `stage` to undefined when nothing is recorded, and pass the unjudged outcome through `finishStage`, whose outcome shape widens from `passed: boolean` to a result.

### A4. Skill branches
- **tdd (analog)**: write the testbench with its `.meas` lines and add the limit rows to the spec's table first (agreed values, written exactly). Each run fails first, then passes. The tool now judges, so drop the "compare by hand" paragraph and replace it with "quote the verdict table".
- **implement (analog)**: the full run with no `testbench` is the evidence. Post-layout uses the declared rows with Stage `post-layout-sim`. Keep the stop for the hand-drawn layout.
- **diagnosing-bugs (analog)**: shrink to a copy with `testbench` and `limitsFrom` (no record). Run the full declared set last.
- **prototype**: gains an analog branch, a throwaway testbench in `prototype/<name>/` run with `testbench` (never recorded). Measurements are compared by hand against the spec's Operating conditions, in an `ANALOG.md` reference beside `LOGIC.md` and `AREA.md`. Remove the "no analog branch" paragraph.
- **ask-tapeloop's analog table and design-review's analog checks**: one line each, naming the verdict.

### A tests
Each item is tested; all of it is a unit test except the last.
- `limits.ts`: parsing, SPICE suffixes, one-sided limits, case, missing measurements.
- The section fingerprint.
- The unjudged result's derivation, and that it does not hide a CI failure.
- Choosing a runner (local, container or missing).
- The Dockerfile hash.
- `containerRun` arguments for the analog image.
- Doctor statuses and fixes.
- The `tt_analog_sim` schema: a declared run records; a named run records nothing; `record: false`; `limitsFrom`.

These go in `packages/shared/test/eda-analog.test.ts`, `state.test.ts`, `eda-env.test.ts` and `packages/tapeloop-pack/test/eda.test.ts`. A docker integration test (`packages/shared/test/integration/`) builds the image and runs DRC, LVS and a judged simulation on the sky-analog fixture. It is skipped unless `TAPELOOP_INTEGRATION` names `docker` and `pdk`.

## B. Twelve chip skills (`packages/tapeloop-pack/skills/<name>/`)

**Research first.** Three `general-purpose` research agents run in parallel, each with a group of skills. They follow the research skill's rules: fetch only known addresses (tinytapeout.com spec and guide pages, the template repositories at their pinned commits, tt-support-tools at `7d2d2ef` or the precheck's `main` with the commit recorded, tt-gds-action at the shuttle tags, LibreLane docs at `3.0.14`, and the Magic, netgen, xschem and ngspice manuals). Each claim gets a quoted line and its address, or is marked recalled and unchecked. Each agent writes notes to the scratchpad. The groups:
1. template-select, pin-planning, pdk-port, project-docs, shuttle-submission;
2. harden, area-fit, timing-closure, gate-level-debug, precheck;
3. analog-flow, analog-layout-review.

Skills cite only facts from those notes. Where a source disagrees with AGENTS.md, I stop and tell you. New conflicts between sources go under Known source conflicts.

| Skill | Invoked by | Entry (flow state) | Tools | Evidence it leaves |
|---|---|---|---|---|
| template-select | model | no project yet, or the user is choosing (`/new-project`, `tapeloop new`) | `tt_status`, registry via the chooser | the choice in the spec's Decisions, or the new project's `project.json` |
| pin-planning | model | spec in progress or info failing on pins | `/pins` planner, `tt_status` | pinout table equal to `info.yaml` (labels), info stage passed |
| harden | **user** | rtl-test passed (digital) | `tt_lint`, `tt_harden`, `tt_gl_test` | harden stage, every warning accounted for; routes to area-fit or timing-closure |
| area-fit | model | `tt_synth` or harden shows the design over the tile budget | `tt_synth` (first, always), `question` | options with numbers: tiles (cost), shrink RTL, density; never hardens without a yes |
| timing-closure | model | harden with negative setup or hold slack | harden summary, step logs, `tt_harden` after a yes | slack positive or the trade-off put to the user; `CLOCK_PERIOD` against `clock_hz` kept apart |
| gate-level-debug | model | rtl-test passed, gl-test failed | `tt_test` and `tt_gl_test` with `waves: "vcd"` and `tests`, `tt_wave` with `against` | the first divergence explained; gl-test passing after a fix |
| pdk-port | **user** | digital project, user wants another PDK | `tapeloop new` / `/new-project`, `tt_synth`, `tt_test` | a new project from the target template; the old one untouched |
| analog-flow | model | sky-analog project | `tt_analog_sim`, `tt_analog_drc`, `tt_analog_lvs`, `tt_analog_check` | stage by stage; names each step a person does by hand (schematic entry in xschem, layout in Magic, export) |
| analog-layout-review | model | layout or export stage reached, or asked | `tt_analog_check`, `tt_analog_drc` | two lists: what TapeLoop checked, with outcomes, and the person's checklist (`ANALOG_CHECKLIST`) |
| project-docs | model | docs stage not passed | `tt_docs_check` | docs stage passed; `docs/info.md` agrees with spec and `info.yaml` |
| precheck | model | every local blocking stage passed | `tt_status`, `tt_ci_status`, `tt_ci_logs` | readiness list; precheck CI job result per check |
| shuttle-submission | **user** | ready (`tt_status`) | `tt_status` only | a checklist and the link (`submit` stage URL); TapeLoop never submits |

Rules applied to each (skill-voice.md):
- Light and full branches, linking SETTINGS.md.
- Each user skill links SETTINGS.md.
- Each skill opens with `tt_status`, states its stop-and-ask points, keeps agreed values binding and accounts for every tool warning.
- Bodies stay under 1,000 words, with references pushed into sibling files (for example `harden/RESULTS.md`, `analog-flow/STEPS.md`).
- No template code.
- Skills ask no `question` before a commit, because the guard's dialog is the one confirmation.
- The silicon line appears only in harden, timing-closure, area-fit, gate-level-debug, analog-flow, analog-layout-review and precheck, the skills that report tool results.

Removing duplicated text:
- **gate-level-debug**: diagnosing-bugs' "Gate-level mismatch" paragraph moves into gate-level-debug and is replaced by one line: "load `skill:gate-level-debug`".
- **harden reading**: implement's "Every warning is accounted for" moves to `harden/RESULTS.md`, which `/harden`, implement and implement-spec all link. A reference file both user skills link is the pattern SKILL-MECHANICS allows.

**Metadata and the validator.**
- **Chip-skill metadata**: `metadata: { origin: tapeloop, upstream-skill: "(none)" }`, with no upstream repository or commit.
- **`docs/skill-map.md`**: a "Chip-specific skills" table with `` `(none)` -> `<name>` `` rows.
- **`scripts/skills-check.ts`**: accepts both kinds. A skill with `upstream-skill: (none)` must have `origin: tapeloop`, no upstream-repository and no upstream-commit, and its row must be in the chip section. Ported skills keep today's checks.
- **Updated alongside**: SKILL-MECHANICS.md's frontmatter paragraph, the header comment and the tests in `packages/tapeloop-pack/test/skills.test.ts`.

## C. Wiring
- **Routing.** ask-tapeloop routes to the new skills: the digital table (harden → `/harden`, then area-fit, timing-closure and gate-level-debug), the analog table (analog-flow, analog-layout-review), project-docs, precheck before `/ship` or readiness, `/shuttle-submission` at readiness, template-select and `/pdk-port` beside the main flow.
- **Aliases** go in `skill-aliases.json`: `/harden`, `/pdk-port`, `/shuttle-submission`. The validator checks that none is a command built into Pi.
- **Welcome card: no `/harden`** (my decision). The card is for a fresh project, where `/implement` already asks before a harden; `/harden` is for re-running a harden, and ask-tapeloop routes to it. I'll report this.
- **Domain prompt.** The SKILLS slot gains no names; at most a few words point to `/shuttle-submission` at readiness, if that fits within the 600 words. `prompt.ts` and its word-count test are checked.

## D. Live tests (after A–C pass `npm run check` and `npm test`)

**This session runs only 13c, 14 and 15.** Expected cost: **about $1.50, at most $3**:
- 13c, about $0.15;
- 14, about $0.70;
- 15, about $0.15;
- re-runs after fixes, about $0.50.

I state this in the conversation and wait before the first run. Runs 11, 12, 13a and 13b, and their share of the estimate below, belong to session 2.

**Driver (your item 3).** I write a new RPC driver in the scratchpad; the old one was not kept. It plays a hobbyist who takes the recommended option on `question` calls.
- **Expected dialogs.** Every run has a list of the dialogs it expects: the tool-setup confirmations for the analog image build and the analog PDK download, a harden, and a commit, each matched by title and id. For example:
  - 13c: the image build and the PDK download (first use only);
  - 14: those two if not yet done, plus implement's commit;
  - 15: none.
- **Unexpected dialogs.** A dialog on its run's list is allowed. Any other is **declined**, logged with its full title and text, and flagged in the run's report as a finding.
- **Gaps in the guard.** The driver also flags any expected dialog that did not appear, for example a commit made without one. It logs a transcript, events and per-step metrics to `~/tapeloop-live/transcripts/2026-11-25-chip-*`, and counts questions, guard dialogs and cost. Projects go in `~/tapeloop-live/chip-2026-11-25/`. If the provider is unreachable, I stop and tell you.

**Both sessions together: about $3.50, at most $6.** The estimates come from the earlier runs (implement-spec $0.34–0.52, diagnosing-bugs $0.06–0.13, smoke runs $0.03–0.29).

| # | Run | Estimate |
|---|---|---|
| 11 | sky project with a design over one tile; area-fit, then `/harden`. Checks that `tt_synth` comes first, the options are explained, and there is no harden without a yes. | $0.60 |
| 12 | `CLOCK_PERIOD` tightened, a failing harden, then timing-closure | $0.60 |
| 13a | fresh sky-analog project, analog-flow on a resistive divider to `ua[0]` (smallest sensible) | $0.40 |
| 13b | analog-layout-review on the untouched template | $0.15 |
| 13c | `tt_analog_sim`: "ran, not judged" without limits, then judged inside and outside its limits | $0.15 |
| 14 | the analog branches of tdd, implement and diagnosing-bugs | $0.70 |
| 15 | wizard re-run: a literal temporary path, no guard dialog | $0.15 |
| | re-runs after fixes (about 50 %) | $0.75 |

Wall-clock time also counts: building the analog image and downloading the analog PDK happen on agreement and take minutes, and each harden takes several minutes. Each run is reported with its questions, dialogs and cost, where a skill read wrong or wandered, the fix, and the re-run.

## Finish (session 1)
1. Run `npm run check` and `npm test`, both passing. Commit in small steps, starting with this plan as `docs/plans/chip-skills.md`:
   1. pins and the container;
   2. limits and the judging;
   3. the declared-evidence rule and the imported-project hints;
   4. the skill branches;
   5. the live-run fixes;
   6. the docs.
   
   No push.
2. **Docs, this session**: ADR 0004 and ADR 0003 amendments, an ADR 0008 amendment for the A4 skill branches and runs 13c, 14 and 15, `docs/templates.md`, and AGENTS.md (the chip-tools line, and the analog pass-criteria follow-up closed). Session 2 does the rest of item 2 below.
3. **Report**: questions, dialogs (expected and unexpected) and cost per run, transcripts, wanders and fixes; the image's build time and size; the imported-project answer; what differs from the prompt; what needs your decision. Then stop.

## Finish (session 2, for reference)
The original steps 1–3 below, for sections B and C.

1. Commit in small steps:
   1. the validator;
   2. each group of new skills;
   3. the wiring;
   4. the live-run fixes;
   5. the docs.
   
   No push.
2. **Docs**:
   - ADR 0004 amendment: the container, judging and evidence;
   - ADR 0003 amendment: the unjudged result and the section selector;
   - ADR 0008 amendment: chip skills, metadata, the live runs, with a table;
   - `docs/skill-map.md`; `docs/templates.md` (the stage inputs);
   - AGENTS.md: amend the chip-tools line and the ADR 0004 summary, and close the "Chip-skills session: analog pass criteria" follow-up and Batch B's "Open" line once they are resolved.
3. **Final report**: what differs from your prompt, and what needs your decision. Known so far:
   - `/harden` is not on the welcome card;
   - harden's reading guide is shared with implement;
   - the limits live in the spec table;
   - any image or version surprises.

## Verification
- `npm run check` (including `check:skills`, which validates both kinds of skill) and `npm test` pass.
- With `TAPELOOP_INTEGRATION=docker,pdk`, the analog container test passes: DRC, LVS and a judged simulation in the container.
- With `tt_status` in a sky-analog project, a declared run records a pass or fail, an undeclared or `record: false` run records nothing, and a run with no limits shows "ran, not judged" and does not pass.
- Live runs 11–15 above, each with its transcript.
