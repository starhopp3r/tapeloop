# 0008. Port mattpocock/skills as TapeLoop's skills, checked in npm run check, with the spec stage owned by to-spec

- Status: Accepted (2026-11-24, with the owner's decisions below)
- Date: 2026-11-24

## Context

CLAUDE.md asks for the 27 skills in the plugin manifest of https://github.com/mattpocock/skills (MIT) to be ported and rewritten for chip design, with upstream attribution, and for skills never to quote template code. The skills session's brief split them into Batch A (13 skills, this session) and Batch B (14, next session), and asked for: aliases for user-invoked skills, the domain prompt's SKILLS slot, the welcome card's hints, the spec stage's path and evidence, a validator in `npm run check`, and a live test with a real model.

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
