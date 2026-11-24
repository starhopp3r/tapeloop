---
name: to-tickets
description: Break the chip's spec or plan into tickets per module, testbench and harden or layout milestone, each declaring the tickets that block it, and publish them to the project's issue tracker.
disable-model-invocation: true
license: MIT
metadata:
  upstream-repository: https://github.com/mattpocock/skills
  upstream-skill: to-tickets
  upstream-commit: abeeaf95660ba9e8b7c753eb38f441ca707a8823
---

# To tickets

Break a spec, plan or conversation into **tickets**: tracer-bullet slices of the chip, each declaring the tickets that **block** it, each small enough for one fresh session of `/implement`.

## 1. Gather

1. Read `docs/agents/tapeloop.md` for the issue tracker. If it is missing, use local Markdown and mention `/setup-tapeloop` once.
2. Work from the conversation and `docs/spec.md`. If the user passes a ticket or issue, fetch it (`gh issue view` is a read and needs no confirmation) and read its body and comments.
3. Call `tt_status` for the template's kind and where each stage stands; tickets start from where the project is, not from zero.
4. Read the glossary and the ADRs: ticket titles use the glossary's terms.

## 2. Draft the slices

A **tracer bullet** on a chip is one behaviour carried all the way through: the RTL that produces it, the test that shows it at the pins, and the stage evidence that records it. A completed ticket is verifiable on its own by a tool result.

**Digital (ihp, sky, gf):**

- **Module tickets**: one behaviour or one module from the spec's Interface, with its cocotb test. The first ticket is usually the smallest path from an input pin to an output pin: the top module wired, reset working, one output driven and tested.
- **Testbench tickets**: only when a test needs its own infrastructure (a model of an external device, a long-running check), so that later module tickets can use it.
- **Milestones**: the first harden (`tt_harden` passes; area and timing are read from its summary), the gate-level test (`tt_gl_test`), and the docs check (`tt_docs_check`). Each is blocked by the tickets whose behaviour it needs.

**Analog (sky-analog):**

- **Cell tickets**: one circuit block with its schematic and an ngspice testbench whose measurements have bounds from the spec's Operating conditions.
- **Milestones**: the top-level schematic simulated, the layout drawn in Magic (a person's work: say so in the ticket), DRC clean (`tt_analog_drc`), LVS matched (`tt_analog_lvs`), post-layout simulation, and the export checked (`tt_analog_check`).

Every ticket names the **stage** it moves (`rtl-test`, `harden`, `simulation`, `lvs`…) and its **acceptance criteria** as evidence: a named test passing in `tt_test`, a measurement inside its bound in `tt_analog_sim`, a stage passed in `tt_status`. Never "works in silicon".

**Blocking edges**: each ticket lists the tickets that must finish before it can start. A ticket with no blockers can start at once.

**Wide changes** are the exception to vertical slices: renaming a port the tests, `info.yaml` and the datasheet all use, or widening a bus that crosses several modules. Sequence them as expand, migrate, contract: add the new form beside the old, move each user over in its own ticket, then remove the old form in a ticket blocked by every move, so the tests pass after each ticket.

## 3. Quiz the user

Show the breakdown as a numbered list: title, blocked by, what it delivers, the stage it moves. Then ask with the `question` tool, in one call:

- Is the granularity right? ("Right" recommended, "Too coarse", "Too fine")
- Are the blocking edges right? ("Yes" recommended, or type the correction)
- Should any tickets be merged or split? ("No" recommended, or type which)

Repeat until the user approves the breakdown. Publish nothing before that.

## 4. Publish

Publish in dependency order (blockers first), so each ticket can name its blockers by number.

- **Local Markdown**: one file per ticket, `.scratch/<feature-slug>/issues/<NN>-<slug>.md`, numbered from `01`, with the template below.
- **GitHub Issues**: one issue per ticket with `gh issue create`, body as below, `Blocked by: #<n>` on its first line. TapeLoop's guard asks the user to confirm each `gh issue create`; say before you start how many confirmations to expect. If the user declines one, stop and ask whether to continue with the rest or switch to local files.

Do not close or edit a parent issue.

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

Write no RTL, no test code and no file paths inside `src/` or `test/`: they go stale. Finish with the list of tickets published and the frontier (the tickets with no open blockers), and suggest `/implement` on the first one in a fresh session.
