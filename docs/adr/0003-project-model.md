# 0003. Model a project as an identity, its info.yaml and derived stage status

- Status: Accepted
- Date: 2026-11-24

## Context

The UI, the tools and the skills all need the same answer to "where does this project stand?": which template it came from, its PDK, whether info.yaml is valid, and, for each step of the template's flow, whether it has been done and what proves it. The brief for this session asked for:

- detection of a project's template and PDK, recorded in `.tapeloop/project.json` for projects TapeLoop creates;
- a typed info.yaml parser and validator with line numbers, comment-preserving edits, and no second copy of the wizard's rules;
- an ordered stage list per template, as registry data, with the analog stages defined here;
- a status (not started, in progress, passed, failed, stale) and evidence per stage, with explicit inputs;
- persistence in `.tapeloop/state.json`, one module for extensions, announcements on Pi's event bus, and a decision on git;
- a `tt_status` tool.

Facts this rests on. Template facts are at the commits in `data/versions.json`; tool facts are at the commits in docs/templates.md (tt-support-tools `cf6f10e`, tt-gds-action `ttsky26d` = `395eedb`).

1. **`.tapeloop/` is also Pi's project directory.** Under TapeLoop's brand Pi uses `.tapeloop/` where it would use `.pi/` (ADR 0001, fact 3). Pi keeps project settings, MCP servers, system prompt files, extensions, skills, prompts and themes there (Pi `docs/configuration.md`, "Project `.pi` directory"). Those are project configuration and belong in the repository. Only the files Pi lists trigger the project-trust prompt; "A bare `.pi` directory does not require project trust" (Pi `docs/security.md`).
2. **tt-support-tools reads info.yaml with PyYAML.** `project_checks.py` and `project.py` call `yaml.safe_load`, which implements YAML 1.1 (`yes` is a boolean, `1_000` an integer). `ProjectInfo` in `project_info.py` holds the rules and their error text.
3. **The docs check reads more than the docs.** `tt_tool.py --check-docs` runs `check_project_docs` (`check_info_md`, then `check_info_yaml` with `require_pinout=True`), and then, like every `tt_tool.py` invocation, builds a `Project`. That checks that every `source_files` entry exists (`check_sources`) and that exactly one declares the top module (`find_top_verilog`). The docs workflow's action runs `./tt/tt_tool.py --check-docs` without `--pdk` (tt-gds-action `docs/action.yml`), so the tile check uses `tt_tool.py`'s default PDK, sky130A. It then builds the datasheet PDF.
4. **`check_info_md` rejects the template's placeholder text** ("Explain how your project works", "Explain how to use your project"). All four templates ship it, so a new project fails the docs check by design.
5. **Hardening reads three info.yaml fields.** `create_user_config` (`project.py`) uses `tiles`, `top_module` and `source_files`, and writes `src/user_config.json` and `src/config_merged.json`. The digital templates' `.gitignore` lists both outputs. The analog template's lists `src/user_config.tcl`.
6. **The analog GDS job packages files the user commits.** `custom_gds` copies `gds/<top_module>.gds`, `lef/<top_module>.lef` and `src/project.v` into `tt_submission/`. `precheck` then runs Magic DRC and KLayout FEOL/BEOL on that GDS (docs/templates.md).
7. **The analog spec names the flow, not the files.** https://tinytapeout.com/specs/analog/: "Use your preferred analog flow to design, simulate, layout, extract, LVS and post layout simulate." It does not list DRC as a step and does not mention precheck or GitHub Actions. It names no directory for Magic or xschem files; its export commands (`lef write ../lef/…`, `gds write ../gds/…`) imply Magic runs one level down, in an unnamed directory.
8. **The digital testing page.** https://tinytapeout.com/hdl/testing/: "Whenever the GDS action is triggered, your testbench will be run as a Gate Level test automatically!" The local hardening guide shows no command for precheck or for the docs check.
9. **Pi's event bus** is `pi.events.emit(channel, data)` and `pi.events.on(channel, handler)`, shared by all extensions (Pi `docs/extensions.md`, "pi.events"). `agent_end` fires when an agent run ends.
10. **The `yaml` package rewrites spacing.** Version 2.9.0, the one Pi installs, re-emits a parsed document with one space before each comment. After one `setIn` on the sky template's info.yaml, 8 of its 57 lines differ, because the template aligns its comments in columns (checked 2026-11-24).

## Options

**Where the identity lives.**
- Infer it every time from the files. This needs no new file, but a project created from the ihp template and switched to `ihp-sg13g2` reads like any IHP project, and nothing records which commit it started from.
- Record it at creation in `.tapeloop/project.json`, and infer only for projects TapeLoop did not create. Chosen.

**What goes into git.** TapeLoop's files live in `.tapeloop/` next to Pi's (fact 1).
- Commit everything. Stage results then show up in every diff and merge, and one machine's local runs would claim to be evidence on another machine, with other tools and other PDK versions.
- Ignore all of `.tapeloop/`. That would also hide Pi's project settings, which belong to the project (fact 1).
- Commit `project.json` and ignore `state.json` and `logs/`. Chosen.

**How to ignore.** Either append to the user's `.gitignore`, or have TapeLoop write `.tapeloop/.gitignore`, a file of its own. Chosen: `.tapeloop/.gitignore`. It travels with the directory and leaves the template's `.gitignore` as the template wrote it. An existing `.tapeloop/.gitignore` is never overwritten.

**Stored or derived status.** Storing statuses means every edit must update them, and a stored "passed" can survive a change nobody reported. Chosen: store only results with their evidence and input fingerprints, and derive every status on read.

**How to notice change.** Modification times change on checkout and clone, and do not go back when an edit is reverted. Chosen: content hashes of each input file, plus the values of the info.yaml fields a stage reads. Reverting an edit makes a result current again.

**Parsing info.yaml.** A hand-written parser would diverge from PyYAML on YAML 1.1 details. The `yaml` package's round-trip would lose the templates' comment alignment (fact 10). Chosen: the `yaml` package in YAML 1.1 mode for reading, types and line numbers, and the existing line-based editor for writes. Every edit is re-parsed and checked.

**What the docs stage accepts.** TapeLoop can see the placeholder text itself (fact 4), but the real check also reads info.yaml and src/ (fact 3). Chosen: only a recorded run of Tiny Tapeout's check, local or in CI, passes the docs stage. TapeLoop's own reading of `docs/info.md` is shown as a hint.

## Decision

### Identity

`detectProject` finds the nearest directory at or above the working directory that holds `.tapeloop/project.json` or `info.yaml`.

- With a usable `project.json`, the template comes from it. The PDK comes from `gds.yaml` when that names one, else from `project.json`. A mismatch is noted.
- Otherwise TapeLoop infers. An info.yaml with a `project:` section makes it a Tiny Tapeout project. The workflow's action decides the kind: `tt-gds-action` (hardening) means digital, `custom_gds` means analog. The `pdk:` input picks the template through the registry's PDK family. The shuttle series is the fallback when no workflow names a PDK. When several templates fit, TapeLoop lists them instead of guessing. Wokwi projects are recognised and not matched.
- Notes, never actions: a PDK other than the pin's (for example `ihp-sg13g2`), a shuttle other than the pin's, and a template re-pinned since creation. TapeLoop does not migrate.

`project.json` holds `schemaVersion`, `template`, `pdk` (read from the new project's `gds.yaml`), `createdFrom` (repository, commit, shuttle), `createdAt`, and `baseline.src`, a digest of `src/` as created. It goes into the project's first commit along with `.tapeloop/.gitignore`.

### info.yaml

`validateInfoYaml(text, template?)` reports errors and warnings, each with a line. Problems that tt-support-tools also reports use its own wording and `source: "tt-support-tools"`. TapeLoop's own rules use `source: "tapeloop"`:

- the template's tile list (Known source conflicts, item 8);
- the wizard's top module and label rules (`naming.ts`, `pinout.ts`);
- the template's placeholder name;
- `analog_pins` on a digital template;
- labelled `ua` pins beyond `analog_pins`;
- the legacy `uses_3v3`;
- unknown keys.

Creation's final check uses the same validator. `editInfoYaml` edits scalars, the `source_files` list and pin labels in place.

### Stages

Each stage in `data/templates.json` has:

- a `mode`: `check`, `run` or `submit`;
- `local`, and a `ci` job when one exists;
- an optional built-in `check`;
- explicit `inputs`: globs, plus `info.yaml#project.<field>`;
- `after`: the earlier stages whose results it builds on.

| Mode | Status comes from | Can be stale |
|---|---|---|
| check | TapeLoop's built-in check, run on every read: not started, in progress (with the problems) or passed | no |
| run | the latest recorded result, local or CI; `in progress` while a run's process is alive, `failed` if it died | yes: an input file or field changed, or an `after` stage has a newer result or is not passed |
| submit | never recorded; readiness is "every other stage passed" | no |

Digital templates (ihp, sky, gf). `src` means `src/**` without `src/user_config.json` and `src/config_merged.json`. `test` means `test/**` without the outputs the templates ignore or upload: `sim_build/`, `__pycache__/`, `results.xml`, `output/`, `gate_level_netlist.v`, `*.fst`, `*.fst.hier` and `*.vcd`.

| Stage | Mode | Local | CI job | Inputs | After |
|---|---|---|---|---|---|
| spec | check (`info-yaml`) | yes | none | info.yaml | |
| rtl | check (`rtl-sources`) | yes | none | src, `top_module`, `source_files` | |
| rtl-test | run | yes | test.yaml `test` | src, test | |
| harden | run | yes | gds.yaml `gds` | src, `tiles`, `top_module`, `source_files` | |
| gl-test | run | yes | gds.yaml `gl_test` | test | harden |
| docs | run (hint `docs-text`) | yes | docs.yaml `docs` | info.yaml, docs/** except docs/spec.md, src | |
| precheck | run | no | gds.yaml `precheck` | src, info.yaml | |
| viewer | run | no | gds.yaml `viewer` | src, `tiles`, `top_module`, `source_files` | |
| submit | submit | | | | |

Analog template (sky-analog). `src` here excludes `src/user_config.tcl`. Neither the template nor the spec page names where schematics and layouts live (fact 7), so they are found by extension: `**/*.sch` and `**/*.sym` for xschem, `**/*.mag` for Magic.

| Stage | Mode | Local | CI job | Inputs |
|---|---|---|---|---|
| spec | check (`info-yaml`) | yes | none | info.yaml |
| schematic | check (`schematic-files`) | yes | none | sch, sym |
| simulation | run | yes, local only | none | sch, sym |
| layout | check (`layout-cell`) | yes | none | mag, gds/**, `top_module` |
| drc | run | yes | gds.yaml `precheck` (a passing precheck is DRC evidence) | mag, gds/** |
| lvs | run | yes, local only | none | mag, sch, sym |
| post-layout-sim | run | yes, local only | none | mag, sch, sym |
| export | run (hint `export-files`) | yes | gds.yaml `gds` (`custom_gds`) | mag, gds/**, lef/**, src, `top_module` |
| docs | run (hint `docs-text`) | yes | docs.yaml `docs` | info.yaml, docs/** except docs/spec.md, src |
| precheck | run | no | gds.yaml `precheck` | gds/**, lef/**, src, info.yaml |
| viewer | run | no | gds.yaml `viewer` | gds/**, `top_module` |
| submit | submit | | | |

The spec's "extract" step is not a stage of its own. Netlist extraction is part of LVS, and parasitic extraction is part of post-layout simulation. DRC is not in the spec's list; it is a local pre-flight because CLAUDE.md requires it, and precheck repeats it in CI.

**Differences from the owner's starting lists.** Digital: `spec` checks info.yaml. `rtl` checks that the listed sources exist and that exactly one declares the top module. `viewer` is added, because the gds workflow fails when its viewer job fails. `docs` stays before `precheck`. Analog: `viewer` is added; "GDS and LEF export" is `export`, whose CI job is `gds` (`custom_gds`); and DRC accepts a passing precheck as evidence.

### Evidence, persistence and events

`.tapeloop/state.json` holds `schemaVersion: 1` and the latest record per run stage:

- the record's `id` and `source` (local or ci);
- `result` (running, passed or failed) and its times;
- `inputs`: a hash per matching file, the field values, and each `after` stage's identity at the time;
- `evidence`: command, exit code, log path, summary and pid for local runs; workflow, job, run URL and commit for CI.

Local runs are measured when they start, so an edit during a run makes its result stale. Writes are atomic (temporary file and rename). An unreadable `state.json` is treated as empty, with a note.

TapeLoop refuses three kinds of result:

- any result for a check stage;
- any result for submit, with the submission URL in the message;
- a local result for a CI-only stage, or a CI result for a local-only stage.

`extensions/core/project.ts` is the only module extensions use. It reads status, records results, and emits `tapeloop:project-changed` on `pi.events` for every recorded result. It also emits when a refresh finds the table changed. The core extension refreshes at `session_start` and `agent_end`. It keeps no cache between calls; the files are the truth.

`tt_status` returns one header line, one identity line, any notes, and one line per stage.

## Consequences

- The EDA and CI sessions only record results; status, staleness and readiness come for free. They must start local runs with `startStage` so inputs are measured at the start.
- Changing what a stage reads is a data change in `data/templates.json`. Tests tie inputs to the fixtures: no input matches a file a template's `.gitignore` treats as output, and every info.yaml field an input names exists.
- The docs stage cannot pass locally until TapeLoop's tool environment can run `tt_tool.py --check-docs`, or until the CI session records the docs job. That is deliberate.
- Analog files are found by extension until a later session decides where they live. A hand-written SPICE testbench is not yet an input of `simulation`.
- A collaborator's clone has the identity but no results. Results come back by re-running locally or by reading CI.
- The docs workflow checks tiles against sky130A's list even for IHP and GF projects (fact 3). Every tile size the ihp and gf templates list is also a sky130A size, so this does not bite today.
- Adding a template still needs only data, plus fixtures for the tests.

## Amendments

### 2026-11-24: info and spec are separate stages; setup and advisory stages

Decided by the project owner.

**`spec` becomes `info`, and a new `spec` follows it.** The first stage checks info.yaml. It passes at creation, because creation fills in info.yaml, so calling it "spec" would show a tick before anyone has written a specification. It is now `info` ("Project info (info.yaml)").

A new `spec` stage ("Design specification") comes right after it:
- It is a check stage (`spec-doc`) that reads its inputs, `docs/spec.md` by default. It is not started until that file has text, and passed once it does.
- It is **advisory**: it shows in the table but never blocks readiness, so a design imported without a spec can still reach submission.
- The skills session defines where the spec document lives and what counts as evidence. It changes the stage's inputs and check, not the model.

**Advisory stages.** A stage can set `advisory: true`. Its status is derived as usual. Readiness ignores it, and the table marks it "advisory". The submit stage cannot be advisory. `spec` is the only advisory stage.

**Setup stages.** A stage has a `role`: `design` by default, or `setup` for a step about the repository rather than the design. A setup stage must carry an `action` that says exactly what to do. While it is not passed, the table shows the action, and readiness lists it as the blocker's message.

`viewer` is the only setup stage. Its action is "Enable GitHub Pages on the repository: Settings → Pages → Source: GitHub Actions." It stays blocking: a failed viewer job turns the gds workflow red, and Tiny Tapeout asks for a passing GDS action (docs/templates.md, "No source requires a repository generated from the template").

Readiness blockers are now objects (`stage`, `status`, `message`) instead of strings.

Updated stage lists:
- Digital: info, spec (advisory), rtl, rtl-test, harden, gl-test, docs, precheck, viewer (setup), submit.
- Analog: info, spec (advisory), schematic, simulation, layout, drc, lvs, post-layout-sim, export, docs, precheck, viewer (setup), submit.

A project created by `tapeloop new` or `/new-project` starts with `info` passed and everything else not started, `spec` included.

**DRC evidence from CI** (the drc row of the analog table above): accepted as the starting rule. A follow-up for the CI session: when precheck fails and the failed step is the DRC check, the DRC stage fails; when precheck fails for any other reason, DRC is unaffected.

**Analog file locations.** Finding them by extension stays for now. Before fixing a convention, the EDA session looks at how real Tiny Tapeout analog projects lay out their schematic and layout files.

**`project.json`'s template commit** records where a project came from. It is not a version pin.

### 2026-11-24: run logs and analog files (ADR 0004)

Decided with the chip tools in ADR 0004.

- **Run logs.** Tools write `.tapeloop/runs/<timestamp>-<tool>/` instead of `logs/`. New projects' `.tapeloop/.gitignore` lists `runs/`; `.tapeloop/runs/.gitignore` ignores the runs in projects created before this change. Evidence `log` paths point into the run directory.
- **Analog files.** The convention from real projects: the top cell in `mag/<top_module>.mag` with Magic run there, schematics in `xschem/`, hand-written SPICE testbenches in `sim/`. Files are still found by extension. `sim/**/*.spice`, `sim/**/*.cir` and `sim/**/*.sp` are now inputs of `simulation` and `post-layout-sim`; xschem's generated netlists are not.
- **Evidence for the analog `export` stage** is a passing `tt_analog_check` run: the files exist and meet the spec's mechanical rules.

### 2026-11-24: CI evidence (ADR 0005)

Decided with the CI checks in ADR 0005.

- **Where a stage's CI job is stated.** `data/templates.json` now maps each workflow job to the stages it proves (`workflows[].jobs[].stages`), and a stage's `ci` is derived from that map instead of being written on the stage. The analog `precheck` job proves both precheck and drc; the drc mapping lists the precheck checks whose failure fails drc. The tables above still show each stage's job.
- **CI records** carry the inputs of the commit the job ran on, not the working tree's, and the job's own start and finish times. Their evidence adds GitHub's `runId`, `attempt` and `jobId`. The rules for when a CI result replaces an existing one are in ADR 0005.
- **`.tapeloop/ci/`** holds CI logs, artifacts and the viewer recovery record. New projects' `.tapeloop/.gitignore` lists it; the directory also writes its own `.gitignore`.

### 2026-11-24: evidence per source

Decided by the project owner after ADR 0005, before the UI session builds on the model.

**What changed.** `.tapeloop/state.json` held one result per stage, so a CI result and a local result for the same stage replaced each other: a local pass recorded after a CI failure hid the failure. It now holds, per stage, the latest result from each source:

```json
{ "schemaVersion": 2, "stages": { "harden": { "local": { … }, "ci": { … } } } }
```

A version 1 file is read as each result in its source's slot and written back as version 2 on the next record.

**How a run stage's status is derived.** Each source's result is judged on its own: in progress, failed (or interrupted), passed, or stale (its inputs, or an `after` stage, changed since). Then:

| Results | Stage status |
|---|---|
| any in progress | in progress |
| at least one current, and any current one failed | failed |
| at least one current, none failed | passed |
| none current | stale, and "was" the newest one's result |

So a pass from one source never hides a failure from the other. When local and CI results are both current, which means both ran on the stage's current inputs, and one passed while the other failed, the stage is failed and carries a `disagreement` ("the local run passed but CI failed on the same inputs"), which leads its line in `tt_status`. A result on older inputs does not count, so a CI failure from an earlier commit does not fail a stage whose current local run passed; `tt_status` still lists it, marked stale.

**`after` per source.** A dependant records, and is judged against, the identity of the `after` stage's result from its own source, falling back to the other source's when its own has none. A local gate-level test therefore builds on the local harden: a new CI harden does not make it stale, and a new local harden does.

**Views.** Each `StageView` gains `sources` (each source's result and how it stands) and, when set, `disagreement`. `evidence` is the deciding result: a failed one when any current result failed, else the newest current one, else the newest stale one.

**Consequences.** CI never overwrites a local result, and the reverse holds too, so ADR 0005's record rules only choose between CI results (see its amendment). Clearing a disagreement takes a new result from either source: a new local run, or a new CI run.


### 2026-11-24: what the spec stage accepts (ADR 0008)

Decided in the skills session, as the first amendment above left to it. The spec stage still reads `docs/spec.md` and stays advisory. It now passes only when the file has a heading starting with each name in the stage's `sections` (registry data), each with text under it: Pinout, Interface, Timing, Tile budget and Verification on the digital templates, Operating conditions instead of Timing on the analog one. A spec with some of them is in progress and names what is missing. The `to-spec` skill writes these sections.

### 2026-11-25: "ran, not judged", and a stage that reads one section of the spec (ADR 0004)

The chip-skills session made `tt_analog_sim` judge each measurement against limits declared in the spec (ADR 0004, Amendments, 2026-11-25). Two changes to the model follow.

- **A fourth result, `unjudged`.** A run that finished but that nothing judged (an analog simulation with no declared limits) is recorded with result `unjudged`. On current inputs it makes the stage **in progress**, with the run's summary as its reason ("simulation ran, not judged: …"); it never passes the stage, never counts as a failure, and so never takes part in a disagreement or hides another source's failure. Stale, it shows "was ran, not judged". The table above gains one row, applied after the failed and passed rows: at least one current, none passed or failed, one unjudged → in progress.
- **Markdown sections as inputs.** An input may name one section of a Markdown file, `<file>.md#<Heading>`, by the spec stage's heading rules (a heading of level 2 to 4 that starts with the name). Its fingerprint is a hash of that section's text. `simulation` and `post-layout-sim` read `docs/spec.md#Verification`, where the limits live, so changing a limit makes them stale and editing the rest of the spec does not.
- **A hint check for run stages, `sim-limits`.** It reads the limits table for the stage. With nothing declared, its hint says exactly what to add and where: a "## Verification" section in `docs/spec.md` with the six-column table, and that no other spec section is needed. A malformed row or a declared testbench that does not exist is a hint too, citing the spec's line; a malformed row is also a problem of the (advisory) spec stage.

**Imported analog projects.** Only `spec` is advisory; `simulation` and `post-layout-sim` block readiness. An analog project with no spec used to pass simulation on any clean ngspice run. It now needs one Verification table covering both simulation stages; nothing else in the spec is required, and the table stands alone (a test builds an inferred project with only that table and reaches readiness). This is a deliberate tightening: a simulation nobody judged is not evidence.

### 2026-11-25: void runs (D4 of the end-to-end test; ADR 0004)

Decided by the project owner after the end-to-end test (`docs/e2e-report.md`, D4). Three runs that never exercised the design were each recorded as a design failure: a harden cancelled with Esc, a harden whose container runtime went away, and a gate-level test refused because no netlist existed. Each failed its stage, reported "CI passed but the local run failed on the same inputs" and turned a ready project into a not-ready one.

- **A fifth way for a local run to end: void.** A run that was cancelled, lost its container runtime, or was refused because a precondition was not met (`VoidReason`: `cancelled`, `runtime-lost`, `precondition`) is not evidence. `startStage` keeps the source's previous result inside the running record (`previous`); a void `finishStage` puts it back, or leaves the slot empty when there was none. So a void run never fails a stage, never creates a disagreement and never changes readiness.
- **What is kept.** The stage entry gains `void` (`VoidRun`: reason, summary, log, time), written only so `tt_status` can say what happened; derivation never reads it. It leads the stage's line ("last local run cancelled, not evidence"; "… stopped because the container runtime went away, not evidence"; "… did not start, not evidence (<why>)"), and the next real local result clears it. `state.json` stays `schemaVersion: 2`; an older TapeLoop drops the key.
- **Not void.** A run that ran and failed, a tool error inside TapeLoop, and a run left "running" by a process that died (still failed, as before) keep their outcomes.
- Tests: `packages/shared/test/state.test.ts` (restore, empty slot, clearing), `packages/tapeloop-pack/test/eda.test.ts` (a cancelled and a runtime-lost harden on a ready project, a failed harden still failing, a gate-level run with no netlist).

### 2026-11-27: pins not named yet

Decided by the owner with ADR 0002's amendment of the same day (the pins can be planned later). A project created that way has no pin named, which Tiny Tapeout's own check rejects (`check_info_yaml`, "Please fill in the 'pinout' section"), so the info stage cannot pass. The model says so honestly and in plain words.

- **The info stage** stays a check stage and is **in progress**. Its first reason is `PINS_NOT_NAMED`, "Pins not named yet: ask TapeLoop to plan them, or name them in /pins.", in place of tt-support-tools' wording; any other error follows as before. `StageView.pinsUnnamed` is set, with `only` when that is the stage's one error. One named pin passes the stage, through `/pins`, the agent's `tt_pins` or an edit of `info.yaml`.
- **Readiness** lists it like any unfinished stage: "info (in progress): pins not named yet; ask TapeLoop to plan them, or name them in /pins".
- **The views.** `FlowView.pinsUnnamed` carries it. When it is all info is missing, the project card's next line says "plan the pins: ask TapeLoop, or name them in /pins" (wrapped, not cut) and the footer "next pins". The footer and dashboard no longer call any check stage in progress "running": that word is for a run stage. `/pins` opened with no name says so in one line, "No pins named yet. Name at least one; i says what they are for.", and its save message adds "The info stage passes." when it does.
- **`tt_pins`**, a core tool: the agent names pins through the project model (`ProjectModel.editInfo`, which keeps `info.yaml`'s comments and layout, checks the edit and announces it), with the planner's own rules (only the template's pins, ua up to `analog_pins`, one-line labels without commas), and is told where the info stage stands. Sub-agents never run it (`subagentBlockedTool`), as with `tt_shuttle_choice`. to-spec and pin-planning use it; when no pin is named they plan the pins without being asked, and in light process with no question of their own (to-spec puts a pin choice the user would notice into its one `question` call). ask-tapeloop routes help with pins to pin-planning.
- **The model hears it in a few words.** The per-turn prompt adds `PINS_LINE` while no pin is named: the user chose to plan them later; settle them with the spec's Pinout, write them with `tt_pins`, and do not raise them before then. The guard's after-edit check reports the missing names once per session per project (`DesignProblem.code` "pins-unnamed"), not after every edit; a new session says it once more.
- **Tests:** `packages/shared/test/pins-later.test.ts` and `state.test.ts` (the reason, `only`, readiness, passing once named, the invariant), `packages/tapeloop-pack/test/pins-later.test.ts` (`tt_pins`, `/pins`'s line and its save in RPC, the flow view), `guard.test.ts` (once per session, the per-turn line in every UI state), and a new UI state, `pins-later`, in `ui-states.ts`, so every component's snapshots (banner, header, rail, footer, dashboard, `/pins`) include it.

### 2026-11-27: silicon art (ADR 0013)

`macros/**` is an input of the digital templates' harden, precheck and viewer stages, so applying or removing art (`/chip-art`) makes their evidence stale. On the analog template the art cell is `mag/<top>_art.mag`, already a `*.mag` input. `.tapeloop/project.json` gains an optional `art` list (one entry for now: the cell, the conversion and placement, each written file's hash and each insertion, never a path from this computer); a project without it reads as before. `.tapeloop/art/` (the draft, decoded pictures and check output) is git-ignored with the rest of `.tapeloop/`. `tt_status` and the dashboard add one line on the art: applied, and whether the harden (or, on analog, the export) has run since.
