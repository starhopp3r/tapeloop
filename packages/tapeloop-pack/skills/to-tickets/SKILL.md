---
name: to-tickets
description: Break the chip's spec or plan into features, testbenches and harden or layout milestones, each naming what must finish before it. Light process writes them as a build checklist in docs/spec.md; full process publishes tickets to the project's issue tracker.
disable-model-invocation: true
license: MIT
metadata:
  upstream-repository: https://github.com/mattpocock/skills
  upstream-skill: to-tickets
  upstream-commit: abeeaf95660ba9e8b7c753eb38f441ca707a8823
---

# To tickets

Break a spec, plan or conversation into **tickets**: features of the chip built end to end, each naming the tickets that **block** it, each small enough for one session of `/implement`.

## 1. Gather

1. Read the settings and the process as [SETTINGS.md](../setup-tapeloop/SETTINGS.md) says. A build spread over several sessions is one of the signs for full process: if the project is in light, suggest switching in one line, then carry on with the process it is in.
2. Work from the conversation and `docs/spec.md`. If the user passes a ticket or issue, fetch it (`gh issue view` is a read and needs no confirmation) and read its body and comments.
3. Call `tt_status` for the template's kind and where each stage stands; tickets start from where the project is, not from zero.
4. In full process, read the glossary and the ADRs: ticket titles use the glossary's terms.

## 2. Draft the tickets

A **feature** on a chip is one behaviour carried all the way through: the RTL that produces it, the test that shows it at the pins, and the stage evidence that records it. A finished ticket is shown done by a tool result.

**Digital (ihp, sky, gf):**

- **Feature tickets**: one behaviour or one module from the spec's Interface, with its cocotb test. The first is usually the shortest path from an input pin to an output pin: the top module wired, reset working, one output driven and tested.
- **Testbench tickets**: only when a test needs its own infrastructure (a model of an external device, a long-running check), so that later feature tickets can use it.
- **Milestones**: the first harden (`tt_harden` passes; area and timing are read from its summary), the gate-level test (`tt_gl_test`), and the docs check (`tt_docs_check`). Each is blocked by the tickets whose behaviour it needs.

**Analog (sky-analog):**

- **Cell tickets**: one circuit block with its schematic and an ngspice testbench whose measurements have bounds from the spec's Operating conditions.
- **Milestones**: the top-level schematic simulated, the layout drawn in Magic (a person's work: say so in the ticket), DRC clean (`tt_analog_drc`), LVS matched (`tt_analog_lvs`), post-layout simulation, and the export checked (`tt_analog_check`).

Every ticket names the **stage** it moves (`rtl-test`, `harden`, `simulation`, `lvs`…) and its **acceptance criteria** as evidence: a named test passing in `tt_test`, a measurement inside its bound in `tt_analog_sim`, a stage passed in `tt_status`. Never "works in silicon".

**Blocking**: each ticket lists the tickets that must finish before it can start. A ticket with no blockers can start at once.

**Changes that cross many files** are the exception to building one feature at a time: renaming a port the tests, `info.yaml` and the datasheet all use, or widening a bus that crosses several modules. Sequence them so the tests pass after each ticket: add the new form beside the old, move each user over in its own ticket, then remove the old form in a ticket blocked by every move.

## 3. Check the breakdown with the user

Show the breakdown as a numbered list: title, blocked by, what it delivers, the stage it moves.

- **Light**: ask with the `question` tool, one question: "Use this breakdown?" with "Yes (recommended)" and "Change something" (the user types the change).
- **Full**: ask with the `question` tool, in one call: is the granularity right ("Right" recommended, "Too coarse", "Too fine"); are the blocking edges right ("Yes" recommended, or type the correction); should any tickets be merged or split ("No" recommended, or type which). Repeat until the user approves.

Write or publish nothing before the user approves.

## 4. Write or publish

- **Light**: add a `## Build checklist` section at the end of `docs/spec.md`, in dependency order: one `- [ ]` line per ticket with its number, title, blockers, the stage it moves and its acceptance criteria in one sentence. `/implement` ticks a line when its evidence is recorded.
- **Full, local Markdown**: one file per ticket, `.scratch/<feature-slug>/issues/<NN>-<slug>.md`, numbered from `01` in dependency order, with the template below.
- **Full, GitHub Issues**: one issue per ticket with `gh issue create`, in dependency order, body as below, `Blocked by: #<n>` on its first line. TapeLoop's guard asks the user to confirm each `gh issue create`; say before you start how many confirmations to expect. If the user declines one, stop and ask whether to continue with the rest or switch to local files.

Do not close or edit a parent issue. The spec's checklist and the tracker are read by no check, so writing them needs no tool run afterwards ([SETTINGS.md](../setup-tapeloop/SETTINGS.md), "Re-running checks").

<ticket-template>

# {NN}: {Ticket title}

**Blocked by:** {ticket numbers and titles, or "None (can start immediately)"}

**Status:** open

**Stage:** {the stage this ticket moves}

**What to build:** {the behaviour at the pins, from the user's point of view, not a list of signals}

**Acceptance criteria:**

- [ ] {evidence, e.g. "tt_test passes with a test showing …"}
- [ ] {evidence}

</ticket-template>

Write no RTL, no test code and no file paths inside `src/` or `test/`: they go stale. Finish with the tickets written and the ones with no open blockers, and suggest `/implement` on the first one, in a fresh session (Pi's `/new`) when the build is long.
