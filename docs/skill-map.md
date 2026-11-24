# Skill map

TapeLoop's skills are ported from the 27 skills in the plugin manifest (`.claude-plugin/plugin.json`) of https://github.com/mattpocock/skills (MIT), at the commit pinned in `data/versions.json` (`mattpocockSkills`). Each port keeps the upstream skill's structure, intent and invocation, and is rewritten for chip design. ADR 0008 (`docs/adr/0008-skills.md`) records how.

**Invoked by.** *User* skills run only when the user types them (`disable-model-invocation: true`); each has a short command in `packages/tapeloop-pack/extensions/ui/skill-aliases.json`. *Model* skills are listed in the agent's prompt and loaded when a task fits; the user can still type `/skill:<name>`. A user skill may load model skills, never another user skill.

**Status.** *ported*: in `packages/tapeloop-pack/skills/<name>/`. *not started*: listed for the next session; nothing may refer to it yet. `npm run check` (`check:skills`) reads this table.

## Batch A (ported 2026-11-24)

| Upstream -> TapeLoop | What changes | Invoked by | Status |
|---|---|---|---|
| `setup-matt-pocock-skills` -> `setup-tapeloop` | Records the template, PDK, target shuttle, tile budget, issue tracker and document locations in `docs/agents/tapeloop.md`, with a pointer from `AGENTS.md` or `CLAUDE.md`. No triage labels (triage is Batch B), no GitLab file. | user | ported |
| `ask-matt` -> `ask-tapeloop` | Routes from the project's current flow stage (`tt_status`) to the next skill or tool, for digital and analog. Phase boundaries use Pi's `/new` and `/compact`; no handoff or subagents yet. | user | ported |
| `grilling` -> `grilling` | The interview engine. Each round is one `question` tool call, recommended option first; facts come from the project's files and `tt_status`, never from the user. | model | ported |
| `grill-with-docs` -> `grill-with-docs` | Interviews about the chip plan (purpose, clock, reset, pins, tiles, test plan; supplies and signal ranges on analog) and records terms in the glossary and decisions in ADRs. | user | ported |
| `to-spec` -> `to-spec` | Writes `docs/spec.md` with the sections the spec stage requires (pinout table, interface, timing or operating conditions, tile budget, verification plan) and keeps `info.yaml` and `docs/info.md` in step. Owns the spec stage. | user | ported |
| `to-tickets` -> `to-tickets` | Tickets per module, per testbench and per harden or layout milestone, each with blocking edges and the stage it moves. | user | ported |
| `tdd` -> `tdd` | Testbench first. Digital: the template's cocotb setup through `tt_test`. Analog: ngspice testbenches with measured pass criteria through `tt_analog_sim`. Seams are the top module's pins or a submodule's ports. | model | ported |
| `implement` -> `implement` | Builds a spec or ticket test-first, lints, runs the tests, hardens or runs the analog checks, and ends with `design-review`. | user | ported |
| `code-review` -> `design-review` | Two axes, run one after the other: the diff against the spec, and hardware checks (synthesizability, reset, latches, clock crossings, pin directions; analog: pins, supplies, metal 5, floating outputs). | model | ported |
| `retro` -> `retro` | Reviews a session and proposes improvements to the project (tests, checks, docs) and to TapeLoop's skills, most severe first. Does not load `writing-for-agents` until it is ported. | user | ported |
| `domain-modeling` -> `domain-modeling` | Glossary of signals, registers, units and modes; ADRs for hard-to-reverse chip decisions. | model | ported |
| `codebase-design` -> `module-design` | Deep-module vocabulary for RTL: modules, ports, depth, seams, adapters; design-it-twice without subagents. | model | ported |
| `pr` -> `pr` | Pull request body with test evidence, harden numbers from the run summary and the layout render. | model | ported |

## Batch B (next session)

| Upstream -> TapeLoop | What changes | Invoked by | Status |
|---|---|---|---|
| `wayfinder` -> `wayfinder` | To be decided in the next session. | user | not started |
| `prototype` -> `prototype` | To be decided in the next session. | model | not started |
| `research` -> `research` | To be decided in the next session. | model | not started |
| `improve-codebase-architecture` -> `improve-rtl-architecture` | To be decided in the next session. | user | not started |
| `diagnosing-bugs` -> `diagnosing-bugs` | To be decided in the next session. | model | not started |
| `triage` -> `triage` | To be decided in the next session. | user | not started |
| `wizard` -> `wizard` | To be decided in the next session. | model | not started |
| `implement-spec` -> `implement-spec` | To be decided in the next session. | user | not started |
| `grill-me` -> `grill-me` | To be decided in the next session. | user | not started |
| `handoff` -> `handoff` | To be decided in the next session. | user | not started |
| `to-questionnaire` -> `to-questionnaire` | To be decided in the next session. | user | not started |
| `teach` -> `teach` | To be decided in the next session. | user | not started |
| `wait-what` -> `wait-what` | To be decided in the next session. | user | not started |
| `writing-for-agents` -> `writing-for-agents` | To be decided in the next session. | model | not started |

## Chip-specific skills

None yet. CLAUDE.md allows them; each gets a row here with `(none)` as its upstream.
