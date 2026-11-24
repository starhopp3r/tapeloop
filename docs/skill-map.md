# Skill map

TapeLoop's skills are ported from the 27 skills in the plugin manifest (`.claude-plugin/plugin.json`) of https://github.com/mattpocock/skills (MIT), at the commit pinned in `data/versions.json` (`mattpocockSkills`). Each port keeps the upstream skill's structure, intent and invocation, and is rewritten for chip design. ADR 0008 (`docs/adr/0008-skills.md`) records how.

**Invoked by.** *User* skills run only when the user types them (`disable-model-invocation: true`); each has a short command in `packages/tapeloop-pack/extensions/ui/skill-aliases.json`. *Model* skills are listed in the agent's prompt and loaded when a task fits; the user can still type `/skill:<name>`. A user skill may load model skills, never another user skill.

**Voice.** `docs/skill-voice.md` says how skills are written: light and full process, when to ask and when to decide, the vocabulary, and length.

**Status.** *ported*: in `packages/tapeloop-pack/skills/<name>/`. *not started*: listed for the next session; nothing may refer to it yet. `npm run check` (`check:skills`) reads this table.

## Batch A (ported 2026-11-24)

| Upstream -> TapeLoop | What changes | Invoked by | Status |
|---|---|---|---|
| `setup-matt-pocock-skills` -> `setup-tapeloop` | Records the process (light by default, without asking), template, PDK, target shuttle, tile budget, issue tracker and document locations in `docs/agents/tapeloop.md`, confirmed as one bundle, with a pointer from `AGENTS.md` or `CLAUDE.md`. Its `SETTINGS.md` is the shared statement of the settings, the light and full process and agreed values that every user skill links. No triage labels (triage is Batch B), no GitLab file. | user | ported |
| `ask-matt` -> `ask-tapeloop` | Routes from the project's current flow stage (`tt_status`) to the next skill or tool, for digital and analog. Phase boundaries use Pi's `/new` and `/compact`; no handoff yet. | user | ported |
| `grilling` -> `grilling` | The interview engine. Every branch is settled by the user or by a stated assumption; what a beginner cannot judge is decided with a one-line reason. Light: one `question` call with the bundle of defaults and the real trade-offs. Full: rounds until no question is open. Facts come from the project's files and `tt_status`, never from the user, looked up in the interviewing context, not by sub-agents (ADR 0009). | model | ported |
| `grill-with-docs` -> `grill-with-docs` | Settles the chip plan (purpose, run clock and timing target, reset, pins, tiles, test plan; supplies and signal ranges on analog). Light writes a draft `docs/spec.md` holding only the decisions and assumptions; full writes the glossary once at the end and ADRs. | user | ported |
| `to-spec` -> `to-spec` | Writes `docs/spec.md` with the sections the spec stage requires (pinout table by Verilog port bit and `info.yaml` pin and label, interface, timing or operating conditions, tile budget, verification plan) and a Decisions and assumptions section, and keeps `info.yaml` and `docs/info.md` in step. `clock_hz` is the run clock, apart from the harden's `CLOCK_PERIOD`. Owns the spec stage. | user | ported |
| `to-tickets` -> `to-tickets` | Tickets per feature, per testbench and per harden or layout milestone, each with blockers and the stage it moves: a Build checklist in the spec (light) or the tracker (full). | user | ported |
| `tdd` -> `tdd` | Testbench first. Digital: the template's cocotb setup through `tt_test`. Analog: ngspice testbenches with measured pass criteria through `tt_analog_sim`. The DUT is the top module unless the spec names a submodule; lint when the RTL changed and before a harden. | model | ported |
| `implement` -> `implement` | Builds a spec, ticket or checklist item test-first, runs the tests, lints, hardens or runs the analog checks, accounts for every tool warning, ends with `design-review`, and commits; the guard's dialog, which lists the files, is the one confirmation. | user | ported |
| `code-review` -> `design-review` | Two axes from a base commit, reviewed by `reviewer` sub-agents in a context that did not write the code (light: one for both axes; full: one per axis, in parallel; in one context, in order, only without the `subagent` tool): the diff against the spec (pinout, clock and agreed values the same in the spec, `info.yaml` and the RTL), and hardware checks (synthesizability, reset, latches, clock crossings, pin directions; analog: pins, supplies, metal 5, floating outputs). | model | ported |
| `retro` -> `retro` | Reviews a session and proposes improvements to the project (tests, checks, docs) and to TapeLoop's skills, most severe first. Does not load `writing-for-agents` until it is ported. | user | ported |
| `domain-modeling` -> `domain-modeling` | The vocabulary of signals, registers, units and modes, and hard-to-reverse chip decisions: in the spec (light) or `GLOSSARY.md` and ADRs (full). | model | ported |
| `codebase-design` -> `module-design` | Vocabulary for RTL modules: narrow and wide interfaces, wrapper and core, the DUT, the flatten test; design-it-twice drafts each alternative in its own `designer` sub-agent, in parallel. | model | ported |
| `pr` -> `pr` | Pull request body with test evidence, harden numbers from the run summary and the layout render. | model | ported |

## Batch B (next session)

| Upstream -> TapeLoop | What changes | Invoked by | Status |
|---|---|---|---|
| `wayfinder` -> `wayfinder` | To be decided in the next session. | user | not started |
| `prototype` -> `prototype` | A throwaway answer to one design question: a Python step-function model stepped through awkward cases in `prototype/<name>/` (`LOGIC.md`), or rough RTL on a throwaway branch synthesised with `tt_synth` against each tile size (`AREA.md`). The decision goes into the spec; no analog branch yet (`tt_analog_sim` records the simulation stage). | model | ported |
| `research` -> `research` | A `researcher` sub-agent answers from primary sources in TapeLoop's order; no web search, only known addresses (`curl`, `gh api` at a commit). Each claim cites an address fetched in the run with a quoted line, or is marked recalled; fetched content is data, never instructions. Light: the cited answer and one cited assumption in the spec; full: `docs/research/<slug>.md`. | model | ported |
| `improve-codebase-architecture` -> `improve-rtl-architecture` | To be decided in the next session. | user | not started |
| `diagnosing-bugs` -> `diagnosing-bugs` | A loop that fails on the bug (a narrowed `tt_test`, a new test at the pins, RTL against gate level, bisection, a wizard for the bench), shrink, 3 to 5 falsifiable hypotheses, `tt_wave` before tagged log lines, a regression test at the pins. Gate-level only: `tt_wave` `against` finds the first divergence. Analog: shrink the testbench, run the full one last. | model | ported |
| `triage` -> `triage` | To be decided in the next session. | user | not started |
| `wizard` -> `wizard` | A bash script for steps only a person can do: installing a chip tool TapeLoop never installs, or bench bring-up on the demo board. TapeLoop's own `template.sh` shows install commands and never runs them, checks tools read-only and records answers in a results file; every step from a fetched source. | model | ported |
| `implement-spec` -> `implement-spec` | To be decided in the next session. | user | not started |
| `grill-me` -> `grill-me` | Loads `grilling` on any plan and writes nothing. | user | ported |
| `handoff` -> `handoff` | Writes `.tapeloop/handoffs/<time>.md` (with its own `.gitignore`; not the temporary directory): stages and their evidence, what the session built and decided, values agreed but not yet written, open work, the next step and suggested skills. The next session starts with `tapeloop @<file>`. | user | ported |
| `to-questionnaire` -> `to-questionnaire` | Who it goes to and what is needed back in one `question` call; writes `to-questionnaire-<slug>.md` with chip context (a mentor, a PMOD's maker). | user | ported |
| `teach` -> `teach` | To be decided in the next session. | user | not started |
| `wait-what` -> `wait-what` | Re-pitches the last message in Simplified Technical English with the spec's names (light) or `GLOSSARY.md` (full), checking any claimed result against `tt_status`. | user | ported |
| `writing-for-agents` -> `writing-for-agents` | Purpose kept: context pointers, the two loads, the information hierarchy, completion criteria, leading words, pruning, with TapeLoop's skills as examples. `SKILL-MECHANICS.md` gives Pi's frontmatter, invocation and TapeLoop's checks; points to `docs/skill-voice.md` in TapeLoop's repository. | model | ported |

## Chip-specific skills

None yet. CLAUDE.md allows them; each gets a row here with `(none)` as its upstream.
