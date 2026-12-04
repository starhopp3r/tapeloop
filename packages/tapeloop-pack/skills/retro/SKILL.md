---
name: retro
description: "Look back over a chip design session and propose improvements to the project and to TapeLoop's skills, most severe first."
disable-model-invocation: true
license: MIT
metadata:
  upstream-repository: https://github.com/mattpocock/skills
  upstream-skill: retro
  upstream-commit: e4d08bbd9e963d9c2ffabefe892a6b2e7f3d1ed1
---

# Retro

The user asked for a **retrospective**. Suggest changes to the **environment** the agent works in, so the next session goes better: the project's tests, checks and documents, and the TapeLoop skills that guided the work. The design itself is not the subject; `/implement` and the design-review skill handle that.

## Steps

1. **Read the session.** Default to the current one. For an earlier session, read its log under `~/.tapeloop/agent/sessions/` (the user names it, or pick the latest for this project and say which).
2. **Read the evidence.** Call `tt_status`, and read the run summaries the session produced (`.tapeloop/runs/`). Note results that failed, went stale, or were claimed without evidence (TapeLoop's guard corrects those in the transcript).
3. **Find candidates** in these categories. Each needs a concrete moment from the session behind it.

- **Navigation**: did the agent take long to find a fact: the valid tile sizes, the clock period, where a signal is driven, which test covers what? Would a pointer in the project settings ([SETTINGS.md](../setup-tapeloop/SETTINGS.md)) or a line in the spec have saved it?
- **Tests and checks**: did a mistake reach a late stage (a harden, the gate-level test, CI) that an earlier check could have caught? Propose the test or check: a cocotb test for the missed behaviour, an ngspice measurement with a bound, fixing the lint warnings that hid it. Classify first: a **mechanical** mistake (an unlisted source file, a `uio_oe` bit, a missing reset) wants a test or check; a **judgement call** wants a line in the spec or an ADR. Never propose editing the template's GitHub workflows: they are the final check and TapeLoop's guard protects them.
- **Spec, glossary and ADRs**: was a term misread or a decision re-argued? Propose a line in the spec's "Decisions and assumptions" (light process), or the glossary entry or ADR (full; the domain-modeling skill has the formats).
- **TapeLoop's skills**: did a skill send the agent the wrong way, ask a question it could have decided itself, change an agreed value, or miss a check? Name the skill and the step, and write the change as a short proposal the user can pass on to TapeLoop. Do not edit the installed skills.
- **Tool economy**: long tool runs repeated without need (a harden before the tests passed, a full test run where one test would do), or a long log read whole where the summary cited the lines.
- **Information access**: something the agent needed and could not see: a datasheet for an external device, the demo board's wiring, a measurement the testbench did not print.

Before writing a candidate that changes a document an agent reads (a TapeLoop skill, the project's `AGENTS.md` or `CLAUDE.md`, a pointer in the settings), load the writing-for-agents skill (`skill:writing-for-agents`) and write the change the way it says: the pointer's wording, the step's completion criterion, the positive target instead of a prohibition.

4. **Present** the candidates most severe first: what happened, the change, and what it would have prevented. Then ask with the `question` tool which to apply now (one question per candidate, "Apply" or "Skip", recommending the ones that touch only the project's own tests and documents).
5. **Apply** only what the user chose. Run the affected tool once to show the change took (`tt_test` for a new test, `tt_status` for a spec section) and report the result.
