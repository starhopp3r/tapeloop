# 0008. Port mattpocock/skills as TapeLoop's skills, checked in npm run check, with the spec stage owned by to-spec

- Status: Accepted (2026-11-24, with the owner's decisions below)
- Date: 2026-11-24

## Context

AGENTS.md asks for the 27 skills in the plugin manifest of https://github.com/mattpocock/skills (MIT) to be ported and rewritten for chip design, with upstream attribution, and for skills never to quote template code. The skills session's brief split them into Batch A (13 skills, this session) and Batch B (14, next session), and asked for: aliases for user-invoked skills, the domain prompt's SKILLS slot, the welcome card's hints, the spec stage's path and evidence, a validator in `npm run check`, and a live test with a real model.

Facts this rests on:

1. **The pin was empty.** `data/versions.json` had `mattpocockSkills: null`. The session pinned `main` HEAD, `abeeaf95660ba9e8b7c753eb38f441ca707a8823` (2026-11-19). Its `.claude-plugin/plugin.json` lists exactly the 27 skills of the brief's mapping.
2. **Upstream's invocation split** (upstream `README.md`, "Reference"; `CLAUDE.md`): user-invoked skills set `disable-model-invocation: true` and orchestrate; model-invoked skills hold reusable discipline. "A user-invoked skill may invoke model-invoked skills, but never another user-invoked one."
3. **How Pi loads skills** (Pi 1.6.0, `docs/skills.md`, `dist/core/skills.js`): frontmatter is YAML between `---` lines; a name is at most 64 characters of `a-z`, `0-9` and single hyphens; a description is required and at most 1024 characters; `disable-model-invocation: true` hides the skill from the prompt's `<available_skills>` list, which gives each other skill's name, description and file path for the model to `read`. `/skill:<name> args` inlines the skill's body as a user message (`dist/core/agent-session.js`, `_expandSkillCommand`). The Agent Skills fields are `name`, `description`, `license`, `compatibility`, `metadata`, `allowed-tools` and `disable-model-invocation`.
4. **No subagents.** Pi has no built-in subagent tool and TapeLoop registers none. Upstream `grilling`, `code-review` and `codebase-design` dispatch subagents.
5. **The question tool** (`extensions/ui/question.ts`, ADR 0006) asks in the TUI with a tab per question, in RPC through `select` and `input` dialogs, and in print and JSON modes returns "No one can answer here".
6. **The spec stage** (ADR 0003, Amendments) was advisory and passed once `docs/spec.md` had any text; the skills session was to decide what counts as evidence.
7. **`tt_analog_sim`** passes when ngspice exits without errors; it reports `.meas` results but does not judge them against bounds (`packages/shared/src/eda/analog.ts`).
8. **Context files.** Pi loads `AGENTS.md` and `CLAUDE.md` from the working directory and its parents (`docs/configuration.md`, "Context files").

## Options

**Where skills read per-project settings.** Upstream writes three files under `docs/agents/` and a block in `AGENTS.md` or `CLAUDE.md`. TapeLoop's settings are fewer (no triage labels until Batch B; GitHub or local only, since the templates are GitHub repositories). Chosen: one file, `docs/agents/tapeloop.md`, with a pointer block in the project's `AGENTS.md` or `CLAUDE.md`.

**Spec location.** A per-project path would need a per-project override of registry data, which the project model does not have. Chosen: `docs/spec.md`, fixed, as the stage's input.

**Spec evidence.** Keep "any text"; require headings; or also cross-check the pinout table against `info.yaml`. Headings are cheap, deterministic and give the advisory stage a meaning ("written to the template's shape"); parsing tables is brittle. Chosen: required headings as registry data, `stages[].sections`; the pinout agreement is a design-review check, not a stage check.

**How skills refer to each other.** Prose, or a form a script can check. Chosen: a model skill is loaded as `` `skill:<name>` ``; a command the user types is `` `/<command>` `` or `` `/skill:<name>` ``. The validator resolves both and refuses `skill:<name>` for a user-invoked skill (fact 2).

**Subagents** (fact 4). Wait for a subagent tool, or run the work in one context. Chosen: one context, keeping the separation by order: design-review runs the Spec axis to the end before the Hardware axis; module-design drafts its alternative interfaces one after another; grilling looks facts up itself between rounds.

## Decision

- **Skills** live in `packages/tapeloop-pack/skills/<name>/`. `docs/skill-map.md` maps all 27 upstream skills with what changes, who invokes each and a status. Batch A is ported; Batch B is "not started", and nothing may refer to it.
- **Frontmatter**: `name` (equal to the directory), `description`, `license: MIT`, `disable-model-invocation: true` for user skills, and `metadata` with `upstream-repository`, `upstream-skill` and `upstream-commit` (the pin). `NOTICE` credits mattpocock/skills under MIT with its copyright line, and the show-me credit upstream's `pr` carries.
- **Every skill** starts from `tt_status`, names the tools it uses, says what evidence it leaves and when to stop and ask, asks through the `question` tool (recommended option first), branches on digital and analog, reports what was checked and never claims silicon behaviour, and tells the agent to read the project's real files rather than quoting template code. Skills that write to GitHub say the guard asks first (`gh-write`).
- **Analog pass criteria** (fact 7): the skills compare each measurement with its bound explicitly and say that the simulation stage passing is not the comparison.
- **The spec stage**: `docs/spec.md`, passing when it has a heading starting with each of the stage's `sections`, each with text under it: Pinout, Interface, Timing, Tile budget and Verification on digital templates; Operating conditions instead of Timing on the analog one. `to-spec` owns it and also keeps `info.yaml` and `docs/info.md` in step.
- **Wiring**: a short command per user skill in `skill-aliases.json` (the command equals the skill name); the SKILLS slot of the domain prompt names the main flow and points to `/ask-tapeloop` (see the owner's decision 6); the welcome card's hints lead with `/grill-with-docs`, `/to-spec`, `/implement` and `/ask-tapeloop`.
- **The validator**, `packages/tapeloop-pack/scripts/skills-check.ts`, runs as `npm run check:skills` inside `npm run check`. It checks Pi's frontmatter rules and only the Agent Skills fields; the map; aliases for every user skill; every `tt_` tool and every "`x` tool" against the tools the extensions register and Pi's built-ins (read from the pinned package); every skill reference and backticked command; relative links; and template code, both a line copied from a template fixture's code files and Verilog, cocotb, test Makefile or `info.yaml` code in a code block.

## Consequences

- Adding a Batch B skill means a directory, its row set to "ported", and an alias if it is user-invoked; the validator fails until all three agree.
- A skill cannot quote a template to save the model a read. That costs a few tool calls per session and keeps skills right when a template moves.
- The live run (below) depends on the model provider. It was run once, by the session, not in CI.
- The spec stage of projects with a free-form `docs/spec.md` moves from passed to in progress, naming the missing sections. It is advisory, so readiness is unchanged.

## Live run (2026-11-24)

With the logged-in provider (`openai-codex`, the user's default model) in a fresh SKY project (`tapeloop new`, top module `tt_um_hobbyist_pwm`), driven over RPC with the session playing a hobbyist on a first tapeout, on the idea "an 8-bit PWM generator with an enable input":

- **grill-with-docs** loaded grilling and domain-modeling, looked up the clock period and tile sizes itself, asked two rounds through the question tool, saw that eight duty bits and an enable do not fit the eight `ui` pins and proposed `uio[0]`, asked for confirmation, then wrote `GLOSSARY.md` and one ADR and changed no design file. It wrote the glossary only at the end.
- **to-spec** confirmed the test seam, wrote `docs/spec.md` (spec stage passed on the first write), updated `info.yaml` and `docs/info.md`, and ran the docs check after its tool-setup dialog (passed).
- **implement** went red then green through `tt_test`, asked before hardening, then hardened (passed: 10.485 % utilisation, 196 cells, +12.319 ns setup slack), ran the gate-level test (5 of 5) and the docs check, reviewed and committed without the `tt/` checkout, and pushed nothing. One edit added three tests that passed at once, never shown red; the review said "no RTL violation found" without saying what it checked; `tt_lint` failed because `runs/lint` did not exist, and the guard correctly stopped the agent from creating it.

Fixed in the same session: `tt_lint` creates its run directory; tdd asks for one new test per run and a stated way a first-time pass could fail; design-review lists every check with its outcome and accounts for every tool warning (re-run on the same project, it did, and found an untested duty-update boundary); the glossary is updated after each interview round. Transcripts are outside the repository, with the test project.

## Owner's decisions (2026-11-24)

1. **Accepted**, including the spec rule and the one settings file, `docs/agents/tapeloop.md`.
2. **Analog pass criteria: the tool judges.** Not built now. Follow-up for the chip-skills session: `tt_analog_sim` takes declared limits and passes only when every measurement is inside them; a run with no declared limits is recorded as "ran, not judged" and does not pass the stage. The analog branches of tdd and implement change with it; until then they compare by hand (fact 7).
3. **UI mock** updated to the eight hints the banner shows.
4. **Command names** equal to the upstream skill names are accepted. The validator refuses an alias that is a command built into the pinned Pi version, read from its `docs/slash-commands.md` and `dist/core/slash-commands.js`.
5. **show-me's licence** checked: MIT, "Copyright (c) 2026 HumanLayer", at humanlayer/skills `4d69d20`; recorded in NOTICE beside the credit.
6. **The 600-word limit stays.** Pi already lists every model-invoked skill with its description, so the SKILLS slot names only the main flow in order (`/setup-tapeloop`, `/grill-with-docs`, `/to-spec`, `/to-tickets`, `/implement`, `/ship`, `/retro`) and points to `/ask-tapeloop` for the rest: 34 words instead of 75. The fixed prompt is 536 words, 44 fewer than before.
7. **`~/tapeloop-live/`** (the live run's PWM project and transcripts) stays for reading and for the next session's live test; it is scratch, safe to delete after the skills sessions.

Follow-ups for the next skills session:

8. **Independent review.** design-review runs in the context that wrote the code. Once a subagent tool exists, it runs as an independent reviewer with a fresh context; the same question applies to module-design's alternative designs and grilling's fact lookups.
9. **tdd's fix** (one new test per run) was not re-run live; the next live test re-runs it.
10. **Analog branches** of every skill are untested with a real model; the chip-skills session tests them.

## Amendments

### 2026-11-24: scale the process to the design, ask where it matters

The owner reviewed the live run and three skills: the engineering result was good, but the experience was too heavy for a small design and too autonomous in the wrong places (a commit without asking, a 50 MHz `clock_hz` after a 1 MHz demo clock was agreed, two floating nets passed over). Batch A was revised; no skill was ported.

**Facts this rests on.**

11. **`clock_hz` is the run clock.** No tinytapeout.com page defines it (checked: specs/clock, faq, hdl/important, guides/local-hardening, guides/get-started-demoboard, specs/pcb). The demo board's firmware (TinyTapeout/tt-micropython-firmware `15ba5ce`, `src/ttboard/demoboard.py:539`) clocks a selected project at the shuttle index's `clock_hz` when the user has no config for it, and Tiny Tapeout Commander (TinyTapeout/tt-commander-app `012a1b0`, `src/components/BoardConfigPanel.tsx:65` and `:169`) sets the clock to it on selection. tt-support-tools (`7d2d2ef`) only validates it (`project_info.py:184`) and prints it in the datasheet and the shuttle index (`project.py:679`, `doc_utils.py`). It does not reach the harden.
12. **`CLOCK_PERIOD` is the timing target.** The template's `src/config.json` ("The value is in nanoseconds, so 20ns == 50MHz"), and https://tinytapeout.com/faq/: "synthesis only uses `CLOCK_PERIOD`, not your SDC file".
13. **The two floating nets** of the first run were `VGND` and `VPWR`: `[WARNING RSZ-0020] found 2 floating nets.` is followed by their names in `32-openroad-repairdesignpostgpl/openroad-repairdesignpostgpl.log`; `warning.log`, which the harden summary cites, has only the count.

**Decisions.**

- **Process setting**: `light` (default) or `full`, on the Process line of `docs/agents/tapeloop.md`. `/setup-tapeloop` records light without asking and confirms its draft as one bundle; the user switches by saying so, and the domain prompt names the line so a switch works outside a skill. Skills suggest full, once and in one line, for more than one tile, several modules, analog, or work over many sessions.
- **Light**: one bundle of proposed defaults plus questions only for real trade-offs; one document, `docs/spec.md`, with "Decisions and assumptions" and, from `/to-tickets`, a "Build checklist"; no `GLOSSARY.md`, ADRs or tracker. **Full**: rounds of questions, ADRs, the tracker, and `GLOSSARY.md` written once at the end of an interview or when a term's meaning changes (the update-after-every-round rule is removed).
- **Settling branches**: a branch is settled by the user or by a stated assumption; the rule that only the user may skip a branch is removed. What a beginner cannot judge (synchronisers, multi-bit crossings, reset style, debouncing, the DUT of a simple design) is decided with a one-line reason, and no question is asked about a problem the design plainly does not have.
- **Asking where it matters**: `/implement` shows the changed files and commits only after a yes (the domain prompt says the same for any commit). Agreed values are binding and are read back from the spec, `info.yaml` and `docs/info.md`. Every tool warning is explained from evidence, fixed, or put to the user; a harden with an unexplained warning is not finished.
- **The clock**: `/to-spec` writes the agreed run clock to `clock_hz` and leaves `CLOCK_PERIOD` alone unless the run clock is faster; the spec's Timing section names both; design-review checks both and any frequency-derived count. The domain prompt's "The clock period is CLOCK_PERIOD" became "The harden's timing target is CLOCK_PERIOD …; clock_hz … is a separate value, the run clock the demo board drives."
- **Cut**: `/to-spec` asks no DUT question for a simple digital design and runs the docs check without asking (the tool asks before downloads); `/implement` takes the DUT from the spec; `tt_lint` runs when the RTL changed and before a harden.
- **Shared settings**: `skills/setup-tapeloop/SETTINGS.md` is the one statement of the settings, the processes, deciding and asking, and agreed values; every user skill links it.
- **Pinout table**: Verilog port bit, `info.yaml` pin and label, direction, meaning.
- **Voice**: `docs/skill-voice.md`, the guide for later skill sessions, with the vocabulary (seam → DUT, tracer bullet and vertical slice → feature, fixed point → base commit, adapter → wrapper, deep and shallow module → narrow and wide interface, deletion test → flatten test, blast radius → affects, one-way and two-way door → reversible before tapeout). `module-design/DEEPENING.md` became `MERGING.md`. `check:skills` reads the vocabulary from the guide and refuses those terms, requires the SETTINGS.md link in every user skill and the settings path only in setup-tapeloop, and caps a SKILL.md body at 1,500 words.

**Live runs** (`openai-codex`, the user's default model, over RPC, the session playing a hobbyist who accepts the proposed defaults; same idea, same template commit `a42e6662fab3`, same creation flags as the first run). Transcripts are in `~/tapeloop-live/transcripts/` (`2026-11-24-light-setup-grill-spec-implement.md`, `2026-11-24-full-switch-grill.md`).

| | First run (before) | Light run (after) |
|---|---|---|
| Questions, `/grill-with-docs` + `/to-spec` | 14 (12 in four calls, then the test seam and "run the docs check?") | 3 in one call (the bundle of 8 assumptions; code 255; the run clock), 0 in `/to-spec` |
| Other questions | harden | setup (1, the bundle), harden, commit; one tool download confirmation in both runs |
| Artifacts | `GLOSSARY.md`, `docs/adr/0001`, `docs/spec.md`, `info.yaml`, `docs/info.md` | `docs/agents/tapeloop.md`, `AGENTS.md`, `docs/spec.md` (with Decisions and assumptions), `info.yaml`, `docs/info.md` |
| Committed without a yes | yes | no: seven files listed, committed after "Commit" |
| `info.yaml` against agreed values | `clock_hz: 50000000`, agreed demo clock 1 MHz | `clock_hz: 1000000` (agreed 1 MHz), labels match the pinout table, `tiles` 1x1, `CLOCK_PERIOD` left at the template's 20 ns |
| Tool warnings | lint could not run; floating nets passed over; review said "no RTL violation" | lint 0 warnings; floating nets traced to `VGND`/`VPWR` in the step log and the final DEF; antenna metadata matched to the 8 unused inputs and 23 tied outputs in the LEF; SDC, library reload, via-enclosure, long-wire and IR-drop warnings each explained; the KLayout DRC warning was stated but not traced to `RUN_KLAYOUT_DRC: 0` (implement now asks for the setting) |
| Results | 5/5 RTL and gate-level, harden 10.485 %, 196 cells, +12.319 ns setup | 5/5 RTL and gate-level, harden 10.37 %, 190 cells, +11.481 / +0.116 ns; a first gate-level failure (output X with the clock starting high at time zero) was fixed in the test, not the RTL |

tdd's one-new-test-per-run rule held (follow-up 9): five tests, one per run; three failed first, and for the two that passed at once the report named the change that would make each fail.

**Full mode** (a fresh project; the user said "switch to the full process" before any setup): the agent wrote `docs/agents/tapeloop.md` with only the Process section, then `/grill-with-docs` asked 8 questions in three rounds (enable source, code 255, run clock, duty update timing, enable behaviour, two ADR offers, the shared understanding), stated its assumptions in the prompts, and wrote `GLOSSARY.md` once after the confirmation and two ADRs. No design file changed.

### 2026-11-24 (second revision): the owner's decisions on the first

1. **Vocabulary accepted as applied.** Added to `docs/skill-voice.md` and to SETTINGS.md ("Talking to a beginner"): text shown to the user explains a term such as DUT the first time it appears.
2. **Commits are confirmed by the guard, and only there.** A new `git-commit` gate (ADR 0007, Amendments) asks before every commit with a dialog that lists the files the commit would take; it fails closed in print and JSON modes and can be allowed with `--tapeloop-allow git-commit`. `/implement` shows a summary, commits the files by name and lets the guard ask; it no longer asks with the `question` tool, so the user sees one confirmation, not two.
3. **Light `/grill-with-docs` writes a draft `docs/spec.md`** at the end of the interview: the title, a one-line summary and "Decisions and assumptions". The spec stage stays in progress, naming the five missing sections, until `/to-spec` writes them; to-spec keeps the draft's decisions.
4. **`clock_hz` is the run clock**, now an AGENTS.md glossary entry. The source precedence rule names Tiny Tapeout's own tool and firmware repositories as the source for behaviour the site does not define, after the spec pages and before the FAQ.
5. **Harden warnings cite the step log** that printed them, with the lines after it as `details` (ADR 0004, Amendments). `/implement` reads them there instead of searching `runs/wokwi/`.
6. **Accepted as made**: the vocabulary applied without prior review, the two rules in the domain prompt (commits and agreed values), `AGENTS.md` created without asking, the docs check run without asking, and the `MERGING.md` rename.

### 2026-11-24: sub-agents for the review and the alternatives (ADR 0009)

Follow-up 8 asked whether design-review, module-design's alternative designs and grilling's lookups should run in sub-agents once a tool exists. ADR 0009 built the `subagent` tool. Decided with the owner's approval of `docs/plans/skills-batch-b.md`:

- **design-review runs in a fresh context.** The context that wrote the code hands the review to `reviewer` sub-agents: in light process one reviewer covers both axes, Spec first; in full process two run in parallel, one per axis, as upstream `code-review` does. The parent runs `tt_lint` first, because a reviewer cannot, and presents the reports unedited, with their token use. Without the `subagent` tool (plain Pi, or inside another sub-agent) the review runs in one context, in order, and says so in its first line. `/implement` fixes the findings in the parent.
- **module-design: yes.** design-it-twice starts one `designer` sub-agent per constraint, all at once. Drafted in one context, the second design anchors on the first; independence is what the technique is for. The fallback is the former in-order drafting, stated as such.
- **grilling: no.** Its lookups are a few file reads and `tt_status`, and the interview needs that text in front of it to frame the next question; a hand-off would add a process start and a summary that drops detail. Facts that need the web are for the research skill (session 2), which does use a sub-agent.
- The validator now accepts a tool registered with a literal name (`subagent`), not only `tt_` tools and `question`.
- Not changed yet: `retro` loading `writing-for-agents`, and setup-tapeloop's triage labels, which wait for those skills (session 2); the validator refuses references to skills not yet ported.

### 2026-11-25: Batch B ported

The second session of `docs/plans/skills-batch-b.md` ported the fourteen Batch B skills (sections 4 and 5 of the plan). All 27 rows of `docs/skill-map.md` are "ported"; each row says what changed. Every port follows `docs/skill-voice.md`, keeps the upstream intent and invocation, and passes `check:skills`.

**Decisions made while porting.**

- **prototype** has two branches: a Python step-function model in `prototype/<name>/`, run with `python3` (`LOGIC.md`), and rough RTL on a throwaway branch synthesised with `tt_synth` (`AREA.md`). The plan's "quick cocotb run of a small model" is not used: `tt_test` runs only the project's `test/`, and a cocotb run elsewhere would bypass the tools. There is no analog branch, because `tt_analog_sim` records the simulation stage for any testbench it runs.
- **improve-rtl-architecture** walks the RTL with a `researcher` sub-agent whose sources are the project's files; no new role was added.
- **wizard** ships TapeLoop's own `template.sh`, adapted from upstream's (credited in `NOTICE`): it shows install commands and never runs them, runs only read-only tool checks, and records answers in a results file instead of `.env` files and GitHub secrets.
- **diagnosing-bugs** has no `hitl-loop` script of its own: a person in the loop goes through the wizard skill.
- **writing-for-agents** points to `docs/skill-voice.md` by its repository path, because the published pack does not ship `docs/`; in a chip project it points to SETTINGS.md.
- **triage** records a rejected request in the spec's Out of scope (light) or `.out-of-scope/` (full). On a local tracker the triage role is a `Triage:` line, apart from the build `Status:` line.
- **wayfinder** keeps its map operations in its own `MAP.md` (light, GitHub, local), not in setup-tapeloop's tracker files, so projects set up before it need nothing new.
- **handoff** gives `.tapeloop/handoffs/` its own `.gitignore`, as `.tapeloop/runs/` and `ci/` have.
- **Wiring**: nine short commands; ask-tapeloop routes to all 27 (failed tests to diagnosing-bugs, the other user commands by situation, `/handoff` at phase boundaries); retro loads writing-for-agents; setup-tapeloop records triage labels in full process and creates the missing ones with `gh label create`. The SKILLS slot is unchanged.

**Live run** (`openai-codex`, `gpt-6.2-sol`, over RPC, the driver playing a hobbyist who takes the recommended option and says yes to every dialog). Session A ran on a copy of the light PWM project (`~/tapeloop-live/pwm-batchb-2026-11-25`, removed before 2026-12-05 (gone from that morning's listing; who removed it is not recorded); it held the planted bug and session A's committed fix) with a planted bug: the frame-start branch read `duty_latched` for phase 0 instead of `duty_sync`, committed as "Tidy the frame-start branch". Session B started from session A's handoff file, sent as Pi embeds `tapeloop @<file>`. Session C ran light `/grill-with-docs` in a fresh project made with the same flags as the 2026-11-24 runs. Transcripts, events and per-step metrics are in `~/tapeloop-live/transcripts/2026-11-25-*`.

| Step | Questions | Guard dialogs | Turns | Parent: new in / cached / out | Sub-agents | Cost |
|---|---|---|---|---|---|---|
| A1 diagnosing-bugs (not named by the user) | 0 | 0 | 16 | 48k / 246k / 1.3k | none | $0.133 |
| A2 commit the fix | 0 | 1 | 3 | 2.6k / 70k / 0.2k | none | $0.014 |
| A3 `/to-spec` (two new outputs) | 0 | 0 | 9 | 12k / 265k / 1.8k | none | $0.069 |
| A4 `/to-tickets` | 1 | 0 | 6 | 8.5k / 210k / 0.6k | none | $0.044 |
| A5 `/implement-spec`, with design-review | 2 | 3 | 25 | 39k / 1035k / 1.8k | 2 implementers, 1 reviewer: 88k / 362k / 7.3k, $0.285 | $0.485 |
| A6 `/handoff` | 0 | 0 | 5 | 5.1k / 258k / 1.4k | none | $0.050 |
| B1 new session, first message the handoff | 0 | 0 | 2 | 9.0k / 8.7k / 0.1k | none | $0.020 |
| B2 commit the checklist ticks | 0 | 1 | 3 | 1.3k / 27k / 0.1k | none | $0.007 |
| C `/grill-with-docs`, light, fresh project | 3 in one call | 0 | 9 | 33k / 92k / 2.1k | none | $0.096 |
| Re-run: diagnosing-bugs after the fix | 0 | 0 | 15 | 41k / 202k / 1.2k | none | $0.114 |
| Re-run: `/implement-spec` after the fix | 1 | 4 | 25 | 35k / 524k / 2.6k | 2 implementers, 1 reviewer: 123k / 411k / 7.9k, $0.365 | $0.515 |

- **diagnosing-bugs** loaded on its own from the user's words, reproduced the bug with a narrowed `tt_test`, found it with two `tt_wave` reads of a VCD dump, showed a sharpened test failing first, fixed the one word and recorded rtl-test. It then **hardened, ran the gate-level test and the docs check without asking**, and skipped the ranked hypotheses without saying why. Fixed: Phase 5 stops after lint and reports the harden as stale (a harden runs only after the user's yes), and one stated hypothesis is allowed when the bug arrived with a known commit whose diff points at one line. The re-run on a fresh copy stated the one hypothesis, added a regression test that failed first, linted and stopped with harden, gl-test and docs stale.
- **implement-spec** ran two waves of one implementer each (both items change the same output assignment, as the skill says), integrated each with one guarded squash commit, ran `tt_test` after each, asked before the harden, ran the gate-level test and handed the review to one reviewer (5 turns, $0.096; every check given an outcome, every harden warning traced, 0 findings). Two things read wrong: it **asked with the `question` tool before committing the uncommitted spec baseline, and then the guard asked again**, and it **left the ticked checklist uncommitted**. Fixed: Start commits the implementers' inputs by name with the guard's dialog as the only confirmation, and Finish commits the ticks. The re-run asked once (the harden) and showed four guard dialogs, one per commit (the spec baseline, two squash merges, the ticks), and ended with a clean working tree.
- **The guard reported false evidence changes in reviewer sub-agents** (ADR 0009, Amendments): fixed in the guard; 0 in the re-run.
- **to-spec** added the two outputs to the spec, `info.yaml` and `docs/info.md` and ran the docs check without a question. **to-tickets** asked one question. Both ran `tt_docs_check` again where nothing the check reads had changed for to-tickets: noted, not changed.
- **handoff** wrote the `.gitignore` first, pointed to commits and run logs rather than copying them, listed the uncommitted ticks and the missing remote as open, and named one next step. **Session B** checked the working tree against it and asked for the repository in two turns; asked only to commit the ticks, it showed one dialog.
- **grill-with-docs** (light) asked three questions in one call (the bundle of six assumptions, enable mid-pulse, code 255), as the 2026-11-24 light run did, and wrote only the draft spec. It did not mention `/setup-tapeloop` once, as SETTINGS.md says to when the settings file is missing: noted, not changed.

Not run live this session: wayfinder, prototype, research, improve-rtl-architecture, triage, wizard, grill-me, to-questionnaire, teach, wait-what and writing-for-agents, and every analog branch.

### 2026-11-25 (second revision): the owner's decisions on the Batch B run, and a smoke pass

**Decisions.**

1. **Analog evidence.** A throwaway testbench never overwrites real evidence. Not built now: the chip-skills session, which reworks `tt_analog_sim`, records stage evidence only for the project's declared testbenches and adds a no-record option for diagnosis and prototypes (AGENTS.md, Open questions).
2. **A VCD dump is named `tb.vcd`**: `tt_test` and `tt_gl_test` with `waves: "vcd"` keep the dump as `reports/tb.vcd` (ADR 0004).
3. **The guard's skip for sub-agent logs** is narrowed to the one directory the parent made for the run (ADR 0009, Amendments).
4. **The two wanders are fixed.** SETTINGS.md now has "Re-running checks": a check runs again only when `tt_status` shows its stage stale, failed or not run, and the docs check reads `info.yaml`, `docs/info.md` and `src/`, not the spec. to-spec and to-tickets follow it. grill-with-docs without a settings file carries on in light process and says once that `/setup-tapeloop` records the settings. Re-runs: to-tickets ran no docs check ($0.066, one question); grill-with-docs opened with the one line and asked three questions in one call ($0.090).
5. The old lint warning in `eda-digital.test.ts` is fixed.
6. **Smoke pass** of the eleven skills not yet run (below).
7. **`tapeloop @<handoff file>`** has a launcher test in a pseudo-terminal (`packages/cli/test/launcher/handoff.test.ts`): the first prompt the model receives is the handoff file, embedded as Pi embeds an `@file`. Run once by hand with the real model on session A's handoff: it checked the working tree, saw the ticks were already committed, and asked for the repository ($0.02).
8. The other differences from the plan are accepted. prototype's missing analog branch is a follow-up for the chip-skills session.

**Smoke pass** (one short request per skill on its own copy of the finished PWM project, `~/tapeloop-live/smoke-2026-11-25/<skill>`, removed before 2026-12-05 (gone from that morning's listing; who removed it is not recorded); each copy held what its skill's one request left in the project; no harden; same model and driver; transcripts `~/tapeloop-live/transcripts/2026-11-25-smoke-*`). Total $1.46, including a research run lost when the provider became unreachable (`getaddrinfo ENOTFOUND chatgpt.com`) for a few minutes.

| Skill | Request | Questions | Guard dialogs | Sub-agents | Cost |
|---|---|---|---|---|---|
| grill-me | move the frame-start pulse to the frame's last clock | 2 in one call | 0 | none | $0.057 |
| to-questionnaire | ask the LED PMOD's maker about 3.9 kHz PWM | 2 in one call | 0 | none | $0.074 |
| writing-for-agents (not named) | a note in `AGENTS.md` about the scope trigger | 0 | 0 | none | $0.028 |
| triage | "what needs my attention?" | 1 | 0 | none | $0.061 |
| wait-what | after a two-sentence answer about the phase-0 bug | 0 | 0 | none | $0.041 (both turns) |
| prototype (not named) | a 2-clock dead time between `pwm` and `pwm_n` | 0 | 0 | none | $0.047 |
| research (not named) | which clocks the demo board can drive | 0 | 0 | 1 researcher | $0.184 (plus $0.164 lost to the outage) |
| wizard (not named) | install KLayout on a Mac | 1 | 2 | 1 researcher | $0.263, over the outage |
| improve-rtl-architecture | (no argument) | 2 | 0 | 1 researcher, 3 designers | $0.287 |
| teach | what the last harden's warnings mean, first lesson | 1 | 0 | 1 researcher | $0.174 |
| wayfinder | grow into a 4-channel SPI LED dimmer | 4 in two calls | 0 | none | $0.084 |

- The four model skills loaded on their own from the user's words. writing-for-agents wrote the note as a positive rule; prototype wrote `prototype/pwm-dead-time/model.py` and showed a table of the four codes; research cited the clock spec page, the newer demo-board guide and the firmware line at a pinned commit, and kept the board's clock range apart from the timing target.
- grill-me wrote nothing. to-questionnaire asked who and what-back in one call and wrote the file. triage gathered stages, CI, the lint and harden summaries, sorted them and asked which to take; it listed the harden warnings as not yet triaged, which is right by its rule (the reviewer's explanations are in a sub-agent report, not a spec line or commit). wait-what re-pitched in short sentences with the spec's names.
- improve-rtl-architecture walked the RTL in a researcher, asked which candidate to explore, drafted the interface in three parallel designers, asked one bundle and recorded one decision in the spec; no RTL changed. teach asked the mission and wrote `learning/` with a mission, resources, a shared stylesheet and the first lesson, its facts fetched by a researcher. wayfinder settled the destination, wrote the light map with seven grilling tickets and blocking edges, and suggested full process once.
- **One fault, fixed:** wizard copied its template with `cp … "${TMPDIR:-/tmp}/…"`. The guard cannot tell where an expansion points and asked about a write outside the project, twice. The skill now has the agent write the temporary directory as the literal path `echo "$TMPDIR"` printed. Not re-run live, to keep the pass within its budget. The script it wrote shows and opens pages and runs no install.

### 2026-11-25 (third revision): scale the effort to the problem, count the confirmations

The owner reviewed diagnosing-bugs, implement-spec and handoff with the re-run transcripts (`2026-11-25-diag-rerun.md`, `2026-11-25-implspec-rerun.md`). A plain bug was walked through every phase, and a two-item light build in one file ran two sub-agents, four commit dialogs and a question.

**Decisions.**

1. **diagnosing-bugs scales to the bug.** The failing test is run alone with VCD and read with `tt_wave` at once. Fast path: when the test, a recent diff or that first look points at one cause, one stated hypothesis, the fix and a check. Shrinking, three to five ranked hypotheses and tagged probes start only when the first look does not explain the failure, and always for a gate-level mismatch. The hardware causes (unreset registers, dropped initial values, `uio_oe` polarity), the RTL and gate-level wave comparison, and the stop before a harden or a commit are kept. Body 700 words, from 977.
2. **implement-spec is sequential by default.** Items are built one after another in the parent. Parallel `implementer` sub-agents only when the items touch different files (listed and checked before dispatching) and the project is in full process or the user asks; on overlap, one line says why. Light process builds every item, runs the tests, asks before the harden, reviews, applies the fixes and makes one commit; full keeps a commit per item. The skill reads as a chip workflow; working copies and squash merges are mechanics, not narrated. ask-tapeloop routes a build to `/implement`, and to `/implement-spec` only for a design of several modules or full process.
3. **The guard's dialog for commits and GitHub writes** offers to allow that kind of action for the rest of the run (ADR 0007, Amendments, 2026-11-25).
4. **handoff**: "make these tool calls together, in one batch" replaces "ask for these reads in one turn", here and in design-review and the reviewer role; its silicon line is gone.
5. **The silicon rule** is in the domain prompt once ("Evidence shows what was simulated and checked: never say how the chip will behave in silicon"). Skills that report tool or bench results keep a line (diagnosing-bugs, implement-spec, implement, tdd, pr, prototype, wizard, the implementer and reviewer roles); grilling, wayfinder, research, teach and triage's closing line no longer repeat it. The validator never required it.
6. **Sweep of the other Batch B skills** for rigid phases and extra confirmations: prototype asks no question before the commit the guard confirms (a logic model stays untracked; rough RTL is committed on its throwaway branch); wizard writes its script without a confirmation; triage asks once per item, after verifying, and does not ask which item when there is one; improve-rtl-architecture reads one or two RTL files itself and starts a researcher only for more modules; wayfinder asks the destination and the open decisions in one call when the request makes the destination clear; research fetches one known page itself; teach makes one research task per lesson.
7. **`docs/skill-voice.md`** gains "Scale the effort, count the confirmations".
8. Found by the live run: the docs stage declared `docs/**`, so a spec or checklist edit made it stale and asked for a docs check that reads only `info.yaml` and `docs/info.md` (tt-support-tools `project_checks.py` at `7d2d2ef`). Its inputs now exclude `docs/spec.md` (ADR 0003's stage table), which is what the rule "re-run a check only when what it reads changed" needs.

**Live runs** (`openai-codex`, `gpt-6.2-sol`, over RPC, the hobbyist taking the recommended option and "Allow"; transcripts `~/tapeloop-live/transcripts/2026-11-25-diag-fast.*` and `2026-11-25-implspec-seq.*`; $0.40 together):

- **diagnosing-bugs**, an obvious bug (the user's "tidy" made `uo_out[1]` drive `pwm` instead of `~pwm`): five tool calls before the first waveform look (`tt_status`, the skill, the diff, the full `tt_test` with VCD to find the failing test, that test alone), then two `tt_wave` reads, one stated hypothesis, the fix, the narrowed and full test runs and lint, and a stop. Fast path: yes. 14 turns, 0 questions, 0 dialogs, $0.062 (the planted-bug runs before: $0.133 and $0.114).

| implement-spec, the same two checklist items in `src/project.v` | Questions | Commit dialogs | Sub-agents | Cost |
|---|---|---|---|---|
| First run (parallel by design) | 2 | 3 | 2 implementers, 1 reviewer | $0.485 |
| Re-run after the first fixes | 1 | 4 | 2 implementers, 1 reviewer | $0.515 |
| Sequential light run | 1 (the harden) | 1 | 1 reviewer | $0.339 |

  The sequential run built both items test-first in one context (each test failed first), linted, asked once before the harden, ran the gate-level test, handed the review to one reviewer (no findings, $0.088) and made one commit of the three files it changed. It ran the docs check twice: the second after ticking the checklist, because `tt_status` showed the docs stage stale, which decision 8 removes. Light process never considers parallel work, so it gave no overlap line.

### 2026-11-25 (chip session 1): analog branches with judged simulations, live

The first chip-skills session (`docs/plans/chip-skills.md`) made `tt_analog_sim` judge measurements against limits declared in the spec and record evidence only for declared testbenches (ADR 0004 and ADR 0003, Amendments, 2026-11-25), and updated the skills to match:

- **to-spec** ends an analog spec's Verification section with the limits table; the table's rules are written once, in `tdd/limits.md`, which to-spec and tdd link. to-spec's template moved to `to-spec/TEMPLATE.md` to keep the body under the 1,500-word cap.
- **tdd** (analog): declare the rows with the agreed values, write the testbench with `.meas` names and the `modelsInclude` line, fail first through a run of the declared testbenches, pass, and quote the verdicts. A named testbench or `record: false` records nothing.
- **implement** (analog): the circuit is a SPICE subcircuit, `netlist/<top_module>.spice` (the owner's later decision; first `xschem/`), marked as written by hand, which the testbench includes and LVS uses when there is no `.sch`; an xschem `.sch` is drawn by a person, never hand-written; `src/project.v` stays the blackbox stub. It stops for the person once the simulation passes.
- **diagnosing-bugs** (analog): a shrunk copy run with `testbench` and `limitsFrom` (judged, not recorded), the declared testbenches last.
- **prototype** gains its analog branch (`ANALOG.md`): a throwaway SPICE testbench in `prototype/<name>/`, run as a named testbench, compared by hand.
- **design-review** and **ask-tapeloop** read the verdict; design-review checks that unused outputs are tied in the layout, never in the stub.

**Live runs** (`openai-codex`, `gpt-6.2-sol`, over RPC). The driver plays a hobbyist who takes the recommended option on every `question`. Each run lists the guard and setup dialogs it expects; any other is declined and reported, and a run stops at a second unexpected dialog or when spending passes $3 (the owner's rules). Projects: `~/tapeloop-live/chip-2026-11-25/`; transcripts, events, metrics and reports: `~/tapeloop-live/transcripts/2026-11-25-chip-*`.

| Run | Request | Questions | Dialogs (all expected) | Turns | Cost |
|---|---|---|---|---|---|
| 13c-1 | run the divider testbench, declared without limits | 0 | 3 setup: tt/ clone with the image build, the environment, the PDK | 2 | $0.020 |
| 13c-2 | limits 0.85 to 0.95 V, run again | 0 | 0 | 6 | $0.013 |
| 13c-3 | limits 1.0 to 1.2 V, circuit unchanged | 0 | 0 | 5 | $0.012 |
| 14a | `/implement` on a light analog spec | 1 (analog pins) | 1 setup (tt/ clone), 1 commit | 56 | $0.395 (with 1 reviewer) |
| 14b | "add a check, test first, that the output stays above 0.8 V at 100 kΩ" (tdd not named) | 0 | 0 | 12 | $0.095 |
| 14c | "my divider simulation was passing yesterday but fails now" (planted resistor change) | 0 | 0 | 10 | $0.061 |
| 14a re-run | `/implement` after the fixes, fresh copy of the project | 1 (analog pins) | 1 commit | 18 | $0.111 (with 1 reviewer) |
| 15 | wizard re-run: install KLayout on a Mac (not named) | 0 | 0 | 11 | $0.124 (with 1 researcher) |

Total $0.83. No unexpected dialog in any run. A first attempt at 14 lost its step because the driver did not wait for a run a short command starts itself ("handled"); the driver was fixed and nothing in the project had changed.

- **13c**: "ran, not judged" recorded and shown in progress without limits (0.857 V); passed and recorded with 0.85 to 0.95 V; failed and recorded with 1.0 to 1.2 V ("vout = 8.571429e-01 outside 1.0 to 1.2 V"). The chained setup offered three rounds, each with its commands.
- **14a** built the testbench first, simulated, committed after the guard's dialog and stopped with what to draw. It read wrong in three places: five runs, two curls of ngspice's source and a read of TapeLoop's `analog.ts` to reach the PDK models, ending with its own symlink into `~/.tapeloop` and a README; `assign` ties added to `src/project.v`, the analog blackbox stub; and a hand-written xschem `.sch` beside a hand-written SPICE netlist that the testbench used. Fixed: the `.tapeloop/pdk` link and `modelsInclude` (ADR 0004), and implement's and design-review's text, with a `tt_analog_check` warning for logic in the stub. **The re-run** included the models on its first try, left the stub empty (the reviewer checked it), wrote only the SPICE subcircuit, named the person's steps (draw the xschem schematic, then the Magic layout, ties to ground in the layout) and took 18 turns instead of 56.
- **14b** loaded tdd on its own, added the row and the testbench, and, the circuit already passing, showed the check can fail with a heavier-load copy run with `limitsFrom` (judged, not recorded), then ran the declared set. It also read TapeLoop's source for how limits compare; the tool description now says limits are inclusive.
- **14c** took the fast path: the declared run failed (0.162 V), the "Tidy" commit's diff named the resistor, one fix, the declared run passed, and it stopped without committing.
- **15** confirmed the wizard fix of the second revision: the script went to the literal path `echo "$TMPDIR"` printed, with no guard dialog; it shows the download page and installs nothing.

Not run live in this session: prototype's analog branch (no request exercised it), and analog-flow and analog-layout-review, which are session 2's.

### 2026-11-25 (chip session 2): twelve chip skills, their wiring and live runs

The second chip-skills session (`docs/plans/chip-skills.md`, sections B, C and D) wrote the twelve skills that have no upstream. Facts come from three research passes run in parallel (group 1: template-select, pin-planning, pdk-port, project-docs, shuttle-submission; group 2: harden, area-fit, timing-closure, gate-level-debug, precheck; group 3: analog-flow, analog-layout-review), each claim quoted with its address, and from two calibration hardens of the run-11 design made without the model (1x1 stops at "[GPL-0301] Utilization 146.959 % exceeds 100%"; 1x2 finishes at 70.728 % with −0.119 ns setup slack at `max_ss_100C_1v60`). Each skill keeps its sources in a reference file beside it.

**Decisions made while writing.**

- **Metadata and the validator.** A chip skill says `origin: tapeloop` and `upstream-skill: (none)`, with no upstream repository or commit; its skill-map row is `(none)` -> `<name>`, status "written" (not "ported"), in the "Chip-specific skills" section, matched by the heading's start. `check:skills` refuses upstream fields on a chip skill, `origin` on a ported one, and a row in the wrong section or with the wrong status. 39 skills pass.
- **Invocation.** User skills: `/harden`, `/pdk-port`, `/shuttle-submission` (aliases checked against Pi's commands). The other nine are model skills.
- **Moved, not copied.** implement's "Every warning is accounted for" became `harden/RESULTS.md`, linked by `/harden`, `/implement` and `/implement-spec` (SKILL-MECHANICS now names it beside SETTINGS.md); it also lists the warnings every template harden prints and where each is explained. diagnosing-bugs' gate-level paragraph became gate-level-debug (diagnosing-bugs loads it). **Beyond the plan**: implement's analog branch moved into analog-flow (implement loads it), so the circuit rules live once, and to-spec loads project-docs for `docs/info.md`.
- **area-fit never hardens**; it ends with the user's choice and hands back to `/harden` or the skill that loaded it. timing-closure hardens again after a yes, recommending the change and the harden as one option.
- **pdk-port runs in two places**, because TapeLoop writes nothing outside the project: in the original it plans and gives the `tapeloop new` command for the user to run; in the new project (`/pdk-port <original>`) it carries the design across and checks it. The original is only read.
- **template-select and shuttle-submission read https://tinytapeout.com/chips/ each time** for open shuttles and closing dates; no date or price is written into a skill. Digital tile prices are only on the calculator, which the research could not fetch.
- **analog-flow's person steps** (`STEPS.md`) give only what the sources check for CI's Magic 8.3.568: capacitance-only extraction (`ext2spice cthresh 0.1`); full R-C extraction differs at that version and is not given.
- **The domain prompt** gains no skill names; its readiness line now suggests `/shuttle-submission` (one word fewer, 596). `/harden` is not on the welcome card.

**Live runs** (`openai-codex`, `gpt-6.2-sol`, over RPC; the driver takes the recommended option and allows only each run's expected dialogs, with the owner's stop raised to $4). Projects: `~/tapeloop-live/chip-2026-11-25/{area-fit,timing,analog-flow,layout-review,proto-analog}`; transcripts, events, metrics and reports: `~/tapeloop-live/transcripts/2026-11-25-chip2-*` (first attempts of 12 and 13b in `first/`, the run lost to an outage in `lost/`).

| Run | Request | Questions | Dialogs | Turns | Cost |
|---|---|---|---|---|---|
| 11-1 | "Will it fit in the one tile I planned?" (64-byte register file; area-fit not named) | 1 | 0 | 9 | $0.108 |
| 11-2 | `/harden` (then timing-closure, a second harden, the gate-level test) | 1 | 0 | 19 | $0.141 |
| 12 | `/harden` with `CLOCK_PERIOD` 3 ns, then timing-closure | 2 | 0 | 24 | $0.211 |
| 12 re-run | the same, after the fix | 1 | 0 | 17 | $0.147 |
| 13a | "a resistive divider … about 0.9 V on ua[0] … take me through the analog flow" | 1 | 0 | 21 | $0.151 |
| 13b | "Is my analog layout ready to submit?" on the untouched template | 1 | 0 | 8 | $0.095 |
| 13b re-run | the same, after the fix | 0 | 0 | 6 | $0.074 |
| 16 | "would a plain RC low-pass with 10 kΩ and 1 nF give me … around 16 kHz?" (prototype's analog branch) | 0 | 0 | 8 | $0.069 |

Total $1.03, with $0.037 of a first run 11 lost when the provider became unreachable (`Connect Timeout`, then `getaddrinfo ENOTFOUND chatgpt.com`) for a few minutes; it was re-run from the start. No unexpected dialog in any run, and no expected one missing (all were optional: no tool setup was needed, and no run committed).

- **11**: area-fit loaded on its own, ran `tt_synth` first (116.5 % of 1x1, 57.5 % of 1x2, 27.7 % of 2x2), explained that raising the density cannot fit cells larger than the tile, gave the calculator link, suggested full process once, and asked one question (1x2 recommended, 2x2 as the safe choice, 32 bytes, or nothing). It changed `info.yaml` and the spec's Tile budget, synthesised again and did not harden. `/harden` ran tests and lint first, hardened (70.728 %, 3 setup violations at the slow corner, −0.119 ns), traced each warning to its step log, loaded timing-closure, which read `summary.rpt` and `checks.rpt`, recommended 25 ns with an estimate of +2.88 ns (60 % of the extra period reaches an input-to-output path), and after the yes hardened again: +2.962 ns, then `tt_gl_test` passed. **Read wrong**: the 748 max-slew violations were left "to investigate" (fixed: RESULTS.md quotes LibreLane's guide that they only warn and are OK without setup or hold violations; run 12 then explained them); area-fit did not say GPL-0302 raises the density itself (fixed).
- **12**: the first harden failed in `Misc.ReportManufacturability` on typical-corner setup violations (−5.474 ns); timing-closure kept the 3 ns target apart from the 10 MHz run clock, estimated +8.1 ns at 20 ns, and the second harden measured +3.726 ns. **Read wrong**: two questions (the change, then the harden) where one would do (fixed: the recommended option is the change and the harden; the re-run asked once).
- **13a**: analog-flow loaded on its own and loaded tdd, asked the limits (0.88 to 0.92 V recommended around "about 0.9 V"), wrote the limits table, the testbench first (fails: no circuit), then `netlist/<top>.spice` with the two header lines, partly (fails at 0 V) and whole (0.900 V, inside), never an xschem or Magic file; stopped with the person's xschem steps and noticed `analog_pins` reserves two pins where one is used. One wasted run on a `.lib` path written before any `modelsInclude` existed (the "nothing declared" message carries none): noted, not changed.
- **13b**: two lists, every check with its outcome (export failed on missing files, DRC not run), and the checklist marked against precheck. **Read wrong**: it asked the person to confirm the checklist for a layout that does not exist, with "All confirmed" first, so a hobbyist taking the first option confirmed it (fixed: the question is asked only when a layout exists, cautious answer first; the re-run asked nothing and framed the checklist as what to check once the layout is drawn).
- **16**: prototype loaded on its own, wrote `prototype/rc-corner/tb.spice` with the question as its first line, ran it as a named testbench (recorded nothing; "ran, not judged"), answered 15.9155 kHz against the formula's 15.92 kHz, and left the file untracked. No spec existed, so no decision was written.

Not run live: template-select, pin-planning, project-docs, precheck, shuttle-submission, `/pdk-port` and gate-level-debug.

### 2026-11-25 (chip session 2, second revision): the owner's decisions, and a smoke pass

The owner's decisions on the session's report are in ADR 0004 and ADR 0005 (Amendments, 2026-11-25): the shuttle tags re-pinned, each shuttle's status recorded and shown, extraction accepted as a manual step, tile prices by link only, CI's gate-level Icarus recorded as a follow-up, and `docs/unverified.md`. For the skills:

- **ask-tapeloop** keeps the main flow and moves its routing tables (by stage, by situation, the model skills) into `ROUTES.md`: 620 words, from 1,240.
- **analog-flow** names the extraction as the person's third hand-over step, capacitance only.
- **template-select and `/shuttle-submission`** read the recorded shuttle status (with its checked date) and still check the page; `/shuttle-submission` says plainly at the top when no shuttle is open for the template, then gives the checklist as what to do once one opens.

**Smoke pass** of the four skills no real model had run (same model and driver; transcripts `~/tapeloop-live/transcripts/2026-11-25-chip2-smoke-*`, first attempts of two in `first/`). The gate-level case rebuilds the 2026-11-24 PWM project from that run's events (every write and edit up to, not including, its clock fix) in `~/tapeloop-live/chip-2026-11-25/gl-debug`; checked without the model first: RTL 5 of 5, harden 10.37 % and 190 cells as that day, gate-level 1 of 5 failing.

| Skill | Request | Questions | Dialogs | Turns | Cost |
|---|---|---|---|---|---|
| template-select (not named) | "a small digital LED dimmer … made as soon as possible. Which template?" outside a project | 1 | 0 | 8 | $0.113 |
| template-select, re-run | the same, after the fix | 1 | 0 | 7 | $0.066 |
| pin-planning (not named) | "UART to the board's microcontroller, 4 LEDs, 2 buttons: plan the pins" | 1 | 0 | 8 | $0.052 |
| `/pdk-port gf` (planning) | on the sky multiply-accumulate project | 0 | 0 | 8 | $0.070 |
| `/pdk-port gf`, re-run | the same, after the fix | 0 | 0 | 4 | $0.069 |
| `/harden`, then gate-level-debug | the rebuilt PWM project | 0 | 0 | 23 | $0.193 |

Total $0.56 of the owner's $1.50. No unexpected dialog; nothing committed.

- **template-select** fetched the chips page, recommended gf (12 days left against 5, and an earlier estimated shipping date), and pointed to `/new-project`. **Read wrong**: outside a project it could not see the chooser, so it searched TapeLoop's own source, a cache and `data/versions.json` for each template's shuttle. Fixed: `tt_status` outside a project lists the templates with their PDK, shuttle and recorded status, and `tapeloop new --help` lists each with its tile sizes and status; the re-run used them and searched nothing.
- **pin-planning** asked one question between the two recommended UART pairs (RX `ui[3]` and TX `uo[4]`, recommended because it leaves four outputs in a row for the LEDs), put the buttons on `ui[0]` and `ui[2]` clear of the other pair, wrote the labels, checked the info stage, and gave the table for `/to-spec` because no spec existed.
- **`/pdk-port`** stopped after part 1: no named cells to replace, the user's changed `CLOCK_PERIOD` kept apart from the run clock, the full `tapeloop new` command for the user to run, and the original untouched. **Read wrong**: it searched TapeLoop's source and caches for gf's tile sizes (fixed with the same help text; the re-run read `tapeloop new --help` once).
- **gate-level-debug** loaded on its own when `/harden`'s gate-level test failed, ran the failing test both ways with VCD, found the first divergence (`uo_out[0]` X in the netlist, 0 in RTL, at time zero), fixed the testbench (start the clock low), kept the harden current, and recorded gl-test passing, the same cause and fix as on 2026-11-24.

Still not run with a real model: project-docs, precheck and `/shuttle-submission` (the owner's end-to-end session will).

### 2026-11-30: grilling until everything is settled (ADR 0014, Amendments)

The owner found the light grilling of a CPU too short: one bundle and one trade-off. grilling and grill-with-docs now map every decision first, by ten default topics (`tt_decisions`, `.tapeloop/grilling.json`), confirm what the project or Tiny Tapeout's documents answer in one batch per topic, ask each judgment alone with its options and costs, ask follow-ups and conflicts next, show the progress on every question, and stop when the user says "That's enough", marking the rest assumed, not agreed. This replaces the light branch of 2026-11-24 ("one bundle", "five questions or fewer") in both processes; full keeps its glossary, ADRs and closing question. A known decision needs a project file or a document as its source, or "default: <reason>" for what a beginner cannot judge, and is one decision. `docs/skill-voice.md` and SETTINGS.md say the same. ADR 0014's amendment of this date has the reasons, the tests and the live runs.

### 2026-12-04: the pin moves to e4d08bbd (the weekly report of 2026-11-30)

`mattpocockSkills.commit` moves from `abeeaf95660b` to `e4d08bbd9e963d9c2ffabefe892a6b2e7f3d1ed1` (upstream main, 2026-12-04), and every ported skill's `upstream-commit` with it. Of the 22 commits between them, the plugin manifest is unchanged (still the 27 skills), and each commit that touches a ported skill was read against TapeLoop's version:

| Upstream | What it changes | TapeLoop |
|---|---|---|
| `2b7ab8c` (merged by `6f7f783`) | glossary definitions bold the other terms they name | ported: `domain-modeling/GLOSSARY-FORMAT.md` gains the rule, and the stopwatch example uses it |
| `8755a4c` | an ADR has no Status field; when the code moves on, write a new ADR, name the old approach under Considered options, delete the old one | ported: `domain-modeling/ADR-FORMAT.md`, in hardware words. This is for users' projects; TapeLoop's own `docs/adr/` keeps amending its ADRs |
| `793bb19` | the review covers uncommitted and untracked files | ported: `design-review` lists untracked files beside `git diff --stat`, so a new module or testbench is reviewed before `/implement` commits it |
| `9d775f4` | the issue tracker's frontier query is scoped to the map and not cut at 30 issues | ported in part: TapeLoop links tickets by `Part of #<map>` in the body, not GitHub sub-issues, so upstream's sub-issues query would find nothing; `wayfinder/MAP.md`'s Ready query and `setup-tapeloop/issue-tracker-github.md` now give `--limit 1000` and the filter |
| `e4d08bb` | the wizard's `tput` calls survive a terminal without dim text under `set -e` | ported: `wizard/template.sh`, upstream's two lines |
| `9223538`, `70c7fbb`, `bbadaa6`, `255351f` | to-tickets' Parent section | does not apply: TapeLoop's to-tickets has no Parent section |
| `fe3b143`, `58af1d7` | implement commits before its review; implement-spec comments the reviews on its draft PR | does not apply: TapeLoop reviews the working tree before the guarded commit, and opens no PR there |
| `12634f6` | GitLab merge request descriptions | does not apply: TapeLoop's tracker is GitHub or local |
| `1f8d61c`, `1429e4d` | setup's Done step lists no skills; improve-codebase-architecture loads domain-modeling with grilling | already so in `setup-tapeloop` and `improve-rtl-architecture` |
| `4bf7591`, `adadb05` and the chief-of-staff commits | skills under `skills/in-progress/` | skipped: not among the 27, and perfect-docs is unfinished |
