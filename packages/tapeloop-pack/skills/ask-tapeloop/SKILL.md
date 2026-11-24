---
name: ask-tapeloop
description: Ask which TapeLoop skill or tool fits where your chip project stands now. A router over TapeLoop's skills, driven by the project's flow stage.
disable-model-invocation: true
license: MIT
metadata:
  upstream-repository: https://github.com/mattpocock/skills
  upstream-skill: ask-matt
  upstream-commit: abeeaf95660ba9e8b7c753eb38f441ca707a8823
---

# Ask TapeLoop

The user does not remember every skill, so they ask. Answer from where the project stands, not in general.

1. Call `tt_status`. Note the template's kind (digital or analog), the current stage (the first one not passed), and any failed, stale or disagreeing stage.
2. Read the settings and the process as [SETTINGS.md](../setup-tapeloop/SETTINGS.md) says, and check whether `docs/spec.md` exists.
3. Read what the user asked, if anything. Then recommend **one next step** from the map below, with one line on why, and at most two alternatives. Before saying what a skill does in detail or that a step can be skipped, read that skill's SKILL.md: the summaries here are for orientation.

If the user's question and the project's state point to different steps (they ask about hardening while the spec is not started), ask with the `question` tool which they want, recommending the step the state suggests and saying what skipping it costs.

If the user asks to switch between light and full process, do it as SETTINGS.md says; that is the one change this router makes.

The commands below are typed by the user. This router only points; it never runs another skill itself.

## The main flow: idea to submission

1. **`/setup-tapeloop`**, once per project, when the settings file is missing. It records the process (light or full), the tile budget, the target shuttle and where tickets go.
2. **`/grill-with-docs`** settles the plan: in light process one bundle of defaults and the real trade-offs; in full process a thorough interview that writes the glossary and ADRs. Start here whenever the spec stage is not started.
3. **`/to-spec`** turns the interview into `docs/spec.md` and brings `info.yaml` and `docs/info.md` in step. It owns the spec stage.
4. **Branch: will the build take more than one session?**
   - **Yes**: **`/to-tickets`** (a build checklist in the spec in light process, the tracker in full), then **`/implement`** per ticket, each in a fresh session (Pi's `/new`). A build that long is a sign to suggest full process.
   - **No**: **`/implement`** in this session.

   `/implement` builds test-first with the tdd skill and ends with the design-review skill. Both are model skills: the agent loads them itself, and the user can type `/skill:tdd` or `/skill:design-review` to run them alone.
5. **`/ship`** pushes after confirmation and watches the template's GitHub Actions: the final check, and the only place precheck runs.
6. **`/retro`** after a build, especially one that went sideways.

When the project is ready (every blocking stage passed), there is no skill: give the user the checklist and the submission link. TapeLoop never submits.

## From the current stage

**Digital (ihp, sky, gf):**

| Current stage or state | Next step |
|---|---|
| info | Fix the problems `tt_status` lists in `info.yaml`. |
| spec (advisory) not started or in progress | `/grill-with-docs`, then `/to-spec`. A spec is advisory, but every later skill reads it. |
| rtl, rtl-test | `/implement` (or `/to-tickets` first for a large design). A failed rtl-test: read the test summary's cited lines, then `/skill:tdd`. |
| harden | `/implement` continues with `tt_harden` once the tests pass. A failed harden: read the summary's cited warnings; timing or area problems go back to `/grill-with-docs` as a design decision. |
| gl-test | `tt_gl_test` after a passing harden. |
| docs | `/to-spec` fills `docs/info.md`; `tt_docs_check` is the evidence. |
| precheck, viewer | `/ship`, then `tt_ci_status`. A viewer failure: `/ci-setup`, or the recovery `tt_ci_recover` offers. |
| a stage stale | Re-run its tool; nothing else is needed unless it fails. |
| local and CI disagree | Compare the two logs (`tt_ci_logs`) before changing the design. |

**Analog (sky-analog):**

| Current stage or state | Next step |
|---|---|
| info, spec | As for digital. The spec has Operating conditions instead of Timing. |
| schematic, simulation | `/implement`: testbench with bounds first, then the schematic, `tt_analog_sim`. |
| layout | A person draws it in Magic; `/implement` says what and where, then continues. |
| drc, lvs, post-layout-sim | `/implement` runs `tt_analog_drc`, `tt_analog_lvs` and post-layout `tt_analog_sim`. |
| export | `tt_analog_check`. |
| docs, precheck, viewer | As for digital. |

## Vocabulary underneath

Model skills the agent loads when the words, not the process, are the problem. The user can run any of them with `/skill:<name>`.

- **domain-modeling** (`/skill:domain-modeling`): sharpen the project's terms (signals, registers, units, modes) and record ADRs.
- **module-design** (`/skill:module-design`): the vocabulary for splitting RTL into modules with narrow interfaces.
- **grilling** (`/skill:grilling`): the interview on its own, writing no files.
- **pr** (`/skill:pr`): the shape of a pull request body; the agent uses it whenever it writes one.

## Phase boundaries

A **phase** is a chunk of work: the interview, the spec, one ticket's build. Between phases, choose whether to continue in this session, start a fresh one with `/new`, or `/compact`. Read [PHASE-BOUNDARIES.md](PHASE-BOUNDARIES.md) for how to choose. Keep steps 2 to 4 of the main flow in one session until the tickets exist, so the spec builds on the interview verbatim.

## Not here yet

Some skills of the upstream set are not ported yet (`docs/skill-map.md` in TapeLoop's repository lists them). For a hard bug with no skill to route to, read the failing tool's summary and its cited log lines, and build a failing test that shows the bug before changing the design.
