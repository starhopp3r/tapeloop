---
name: design-review
description: "Review the design changes since a base commit on two axes: Spec (does the RTL or circuit do what docs/spec.md or the ticket asks, with the pinout, the clock and every agreed value the same in the spec, info.yaml and the RTL?) and Hardware (synthesizability, reset, latches, clock crossings, pin directions; analog pins, supplies and layout rules). Use when the user wants a review of a branch or work in progress, or when implement finishes."
license: MIT
metadata:
  upstream-repository: https://github.com/mattpocock/skills
  upstream-skill: code-review
  upstream-commit: e4d08bbd9e963d9c2ffabefe892a6b2e7f3d1ed1
---

# Design review

Review the change between a base commit and the working tree on two axes:

- **Spec**: does the design do what the spec or ticket asked, no more and no less?
- **Hardware**: is it sound hardware: synthesizable, reset, free of latches and unsafe clock crossings, driving its pins the right way?

Report the axes separately, and do not let one axis's findings change the other's. A review reports what was checked. It never says the design will work on the chip.

## 0. Who reviews

The context that wrote the code does not review it: it reads its own intent into the diff. Read the process in [SETTINGS.md](../setup-tapeloop/SETTINGS.md).

- **You are a `reviewer` sub-agent** (your task says so): you are the fresh context. Run steps 1 to 5 for the axes your task names, and return the report.
- **Otherwise**, hand the review to `reviewer` sub-agents with the `subagent` tool:
  1. Pin the base commit (step 1) and confirm the change is not empty with `git diff --stat <base>` and `git ls-files --others --exclude-standard`. Read nothing else of the change: the reading is the reviewer's.
  2. On digital projects, call `tt_status`; run `tt_lint` unless a lint run is newer than the last change to `src/`, because reviewers cannot run it.
  3. Light process: one reviewer for both axes, Spec first. Full process: two reviewers in parallel, one per axis.
  4. Each task gives pointers, never your conclusions: "Load the design-review skill. Review the change from <base> to the working tree on the <axis or axes> axis. Process: <light or full>. The spec is docs/spec.md<, ticket …>." Add the agreed values the user settled in this session that are not yet in the spec, and point to `docs/research.md`'s brief when there is one.
  5. Quote each report verbatim, under `## Spec` and `## Hardware`: no rewording, merging or dropped lines. Then one line with the sub-agents' token use, and, marked as yours, anything you disagree with and why.
- **If the `subagent` tool is not available** (TapeLoop's launcher is not running the session, or you are another kind of sub-agent), run steps 1 to 5 here, the Spec axis completely before the Hardware axis, and say in the report's first line that the review ran in the context that wrote the code.

## 1. Pin the base commit

Use the commit, branch or tag the user named, or the one `/implement` passed. If none was given, ask with the `question` tool, recommending the commit before the current piece of work began (from `git log --oneline`), with the first commit of the project as the other option.

Capture the change once, in one command: `git rev-parse <base>`, `git log <base>..HEAD --oneline` and `git diff --stat <base>` (committed and uncommitted changes to tracked files) and `git ls-files --others --exclude-standard` (new files not yet added: a module in `src/`, a testbench in `test/` or `sim/`). Stop if both are empty. Read each changed file whole, once; for a file that existed at the base, `git diff <base> -- <file>` shows what changed in it. A file added since the base is read, not diffed: its diff is the whole file again.

Call `tt_status` once and note each stage's status and evidence: the review cites it rather than re-running long tools.

Every turn re-sends everything read so far, so make the tool calls you already know you need together, in one batch, and follow up only on what they raise.

## 2. Find the spec

In order: a ticket named in the commit messages or by the user (fetch it from the tracker, or find the item in the spec's Build checklist; [SETTINGS.md](../setup-tapeloop/SETTINGS.md) says which), then `docs/spec.md`. If there is neither, the Spec axis reports "no spec available" and the Hardware axis still runs.

## 3. Spec axis

Report, quoting the spec line for each finding:

- (a) requirements missing or only partly built;
- (b) behaviour in the diff that the spec did not ask for;
- (c) requirements that look built but wrong.

Always check:

- **Pinout**: each row's Verilog port bit, `info.yaml` pin and label in the spec's Pinout table, `info.yaml`'s pinout, and the pins the RTL actually drives and reads agree, including `uio_oe` directions and unused pins;
- **Clock** (digital): the spec's run clock equals `clock_hz` in `info.yaml` exactly, and any clock `docs/info.md` mentions; the spec's timing target equals `CLOCK_PERIOD` in `src/config.json`; the timing target is at least as fast as the run clock; every count the RTL or the tests derive from a frequency (a divider, a tick, an output rate) matches the spec's run clock;
- **Agreed values**: every value in the spec's "Decisions and assumptions" (and the ADRs, in full process) appears exactly as agreed in `info.yaml`, `docs/info.md`, the RTL and the tests ([SETTINGS.md](../setup-tapeloop/SETTINGS.md));
- every behaviour in the spec's Verification plan has a test, and the latest test result (`tt_status`, rtl-test or simulation) is current, not stale.

## 4. Hardware axis

Read the changed files whole, not only the diff. On digital projects use the latest `tt_lint` run's warnings as evidence: a reviewer sub-agent cites the one the parent ran; a review in the writing context runs `tt_lint` unless a lint run is already newer than the last change. Each finding cites `file:line`.

**Digital (ihp, sky, gf):**

- **Synthesizability**: no delays, `initial` blocks or display calls in `src/`; loops have constant bounds; no constructs the harden's lint rejects.
- **Reset**: every register whose value matters after reset is reset by `rst_n`, to the value the spec states; one reset style used consistently.
- **Latches**: every combinational block assigns every output on every path; a `case` has a default.
- **Clocks and crossings**: everything runs on `clk`; no derived, gated or divided clocks used as clocks (use an enable instead); inputs that arrive asynchronously are synchronised before they are used, as the spec says.
- **Pin directions**: `uo_out` fully driven; every `uio` pin that is an output has its `uio_oe` bit set and every input has it clear; `uio_out` driven even where unused; unused inputs collected so lint does not warn.
- **Widths**: no silent truncation or extension; constants sized.
- **Drivers**: each signal driven from one place; registers with nonblocking assignments, combinational logic with blocking ones.
- **Area and timing**: only from a passed `tt_harden` on the current inputs, quoted from its summary. With no such harden, say "not hardened".
- **Tool warnings**: every warning the latest lint and harden summaries list is either a finding or explained in one line (a floating net traced to an input the spec leaves unused, a fallback the template's configuration expects). Explain each from the run's summary (`run.json`: each warning's cited log line and the `details` lines that name its nets, pins or cells) and the design files you have read; open the cited step log only for a warning whose summary names nothing, and do not search the harden's working directory (`runs/`) or the netlist. A warning left unexplained is a finding.

**Analog (sky-analog):**

- **Pins and supplies**: `tt_analog_check`'s result: pin layers and positions against the template, power stripes, `analog_pins` and `uses_vapwr` against the spec.
- **Layout rules**: no metal 5; the layout kept hierarchical; DRC from the latest `tt_analog_drc`.
- **Connectivity**: LVS from the latest `tt_analog_lvs`; no floating digital outputs, tied to ground in the layout (the spec's checklist); ties or logic in `src/project.v`, the blackbox stub, do not count for it (`tt_analog_check` notes them); unused `ua` pins handled as the spec says.
- **Performance**: the verdict of the latest `tt_analog_sim` runs of the declared testbenches, pre-layout and post-layout (`judgements`, each with its limits from the spec's table); a "ran, not judged" result or an `unjudged` measurement is a finding.

Then the project's own written standards, if it has any (a `CODING_STANDARDS.md` or similar): they override the checklist where they disagree. Mark each finding as a **violation** (breaks the spec, a documented standard, or a rule above with evidence) or a **judgement call** (a smell worth a look).

## 5. Report

Present the two axes under `## Spec` and `## Hardware`, unmerged and unranked across axes. Under each, go through every check above, one line each: **OK** with the evidence (the lines read, the tool result), a **finding** with `file:line`, or **not checked** with the reason. "No violations found" on its own is not a report: the reader must see what was looked at. End with one line: the number of findings on each axis and the worst one within each. List the evidence used (tool runs and their stages, with stale ones marked stale).

If this review was run by `/implement`, return to it with the findings; fixing them is its job, in the parent session, never in the reviewer.
