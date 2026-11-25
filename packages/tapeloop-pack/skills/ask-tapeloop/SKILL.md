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
3. Read what the user asked, if anything. Then recommend **one next step** from the main flow below or [ROUTES.md](ROUTES.md), with one line on why, and at most two alternatives. Before saying what a skill does in detail or that a step can be skipped, read that skill's SKILL.md: the summaries here are for orientation.

If the user's question and the project's state point to different steps (they ask about hardening while the spec is not started), ask with the `question` tool which they want, recommending the step the state suggests and saying what skipping it costs.

If the user asks to switch between light and full process, do it as SETTINGS.md says; that is the one change this router makes.

The commands below are typed by the user. This router only points; it never runs another skill itself.

## The main flow: idea to submission

1. **`/setup-tapeloop`**, once per project, when the settings file is missing. It records the process (light or full), the tile budget, the target shuttle and where tickets go.
2. **`/grill-with-docs`** settles the plan: in light process one bundle of defaults and the real trade-offs; in full process a thorough interview that writes the glossary and ADRs. Start here whenever the spec stage is not started.
3. **`/to-spec`** turns the interview into `docs/spec.md` and brings `info.yaml` and `docs/info.md` in step. It owns the spec stage.
4. **Branch: will the build take more than one session?**
   - **Yes**: **`/to-tickets`** (a build checklist in the spec in light process, the tracker in full), then **`/implement`** per item, each in a fresh session. For a design of several modules, or a project in full process, **`/implement-spec`** builds the whole checklist in one run and ends with one harden and one review. A build that long is a sign to suggest full process.
   - **No**: **`/implement`** in this session.

   `/implement` builds test-first with the tdd skill and ends with the design-review skill. Both are model skills: the agent loads them itself, and the user can type `/skill:tdd` or `/skill:design-review` to run them alone.
5. **`/ship`** pushes after confirmation and watches the template's GitHub Actions: the final check, and the only place precheck runs.
6. **`/retro`** after a build, especially one that went sideways.

7. **`/shuttle-submission`** when the project is ready (every blocking stage passed): the checklist, the shuttle's closing date and the submission link. TapeLoop never submits.

No project yet, or unsure which template or shuttle: the template-select skill compares them; then `/new-project`.

## From the current stage, and beside the main flow

[ROUTES.md](ROUTES.md) has the routing tables: by current stage for digital and analog projects (failed tests, a harden over its tile or with negative slack, a gate-level mismatch, the analog stages, precheck), the other user commands by situation (`/wayfinder`, `/grill-me`, `/to-questionnaire`, `/triage`, `/improve-rtl-architecture`, `/handoff`, `/teach`, `/pdk-port`, `/wait-what`), and the model skills with what each is for. Read the table that fits before recommending.

## Phase boundaries

A **phase** is a chunk of work: the interview, the spec, one ticket's build. Between phases, choose whether to continue in this session, write a `/handoff` and start a fresh one, start a fresh one with `/new`, or `/compact`. Read [PHASE-BOUNDARIES.md](PHASE-BOUNDARIES.md) for how to choose. Keep steps 2 to 4 of the main flow in one session until the tickets exist, so the spec builds on the interview verbatim.
