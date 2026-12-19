---
name: writing-for-agents
description: Writing documents an agent reads. Use when creating or editing a skill, or changing a project's AGENTS.md or CLAUDE.md, or proposing a change to TapeLoop's skills.
license: MIT
metadata:
  upstream-repository: https://github.com/mattpocock/skills
  upstream-skill: writing-for-agents
  upstream-commit: 349eb107553f051004ac8fb48323ba4e0e804193
---

# Writing for agents

A reference for any document an agent consumes: a skill, a project's `AGENTS.md` or `CLAUDE.md`, a file a skill points to. The aim is a document the agent follows the same way every run: the same **process**, not the same output.

When the document is a skill, also read [SKILL-MECHANICS.md](SKILL-MECHANICS.md): frontmatter, model or user invocation, and router skills. When you are in TapeLoop's own repository, its `docs/skill-voice.md` is the voice guide every skill follows; in a chip project, [SETTINGS.md](../setup-tapeloop/SETTINGS.md) is the agent-facing statement of the same rules.

## Context pointers

A **context pointer** is a line in the agent's context that names material outside it and says when to reach for it. A skill's description is one. So is the domain prompt's "For anything else, suggest /ask-tapeloop". The pointer's wording, not its target, decides how reliably the agent reaches the material. A must-read target behind a weak pointer is a variance bug: sharpen the wording first; copy the material in only if that fails.

A pointer says what the material is and lists the **branches** that should trigger it: diagnosing-bugs fires on "a test fails", "outputs are X", "debug". Synonyms for one branch are one branch: keep one. An always-loaded pointer costs on every turn, so prune it harder than the body.

## The two loads

- **Context load**: always-loaded text (a model skill's description, a line in `AGENTS.md`) spends tokens and attention every turn, whether it fires or not.
- **Cognitive load**: the human remembering which documents exist and when to use them. User-invoked skills cost this; `/ask-tapeloop` exists to carry it. Spend it where human judgement matters.

## Information hierarchy

A document holds **steps** (what the agent does, in order) and **reference** (rules and facts consulted on demand). Place each piece on a ladder by how soon the agent needs it:

1. **Steps in the file**: the main tier.
2. **Reference in the file**: consulted on demand. A flat list of review checks on one level is fine.
3. **Reference in another file**, reached by a pointer: `to-spec`'s template, `module-design/MERGING.md`, `tdd/tests.md`.

Push down what only some branches need; keep in the file what every branch needs. Reference left inline among steps buries them, and the agent then follows the steps by chance. Keep a concept's definition, rules and caveats under one heading (**co-location**). A document too long even when every line is live is **sprawl**: cure it with the ladder, or split it by branch.

## Steps end on a completion criterion

Every step ends on a condition that tells the agent it is done.

- **Clarity**: can the agent tell done from not done? A vague bound ("the plan is clear") invites ending early, because the steps still ahead pull attention. Sharpen the bound first: design-review's "every check with its outcome; 'No violations found' on its own is not a report". Hide the later steps only when the bound cannot be sharpened, and only across a real context boundary (a sub-agent).
- **Demand**: how much it asks. "A harden with an unexplained warning is not finished" forces every warning to be traced; "summarise the harden" does not.

The strongest criteria are checkable and exhaustive.

## Leading words

A **leading word** is a compact idea the model already holds, repeated as a token so it anchors a whole region of behaviour: "agreed value", "the DUT", "fails first", "the bundle" of defaults, "evidence", "the flatten test". Each replaces a sentence the document would otherwise repeat at every site. Reach for a word the model already knows before coining one; a coined word must be defined.

Steer with the **positive**. A prohibition puts the forbidden behaviour in front of the agent. to-spec says "The tests drive the top module's pins through the template's cocotb testbench", not "do not ask about the DUT". Keep a prohibition only for a hard limit you cannot state positively, and pair it with the target behaviour.

## Pruning

- **One source of truth** for each meaning: SETTINGS.md holds the process rules, and every user skill links it instead of repeating them.
- **The environment is a source of truth.** The project's files (`src/`, `test/Makefile`, `info.yaml`), `tt_status` and the tools' summaries are lookups; a document that restates them is a cache that goes stale. This is why skills never quote template code: they say which file to read. Cache only what the agent cannot find by looking: the reason behind a choice, an unwritten convention, a trap.
- **Relevance**: delete lines that no longer bear on what the document does, or describe a world that changed. Without pruning, stale layers settle.
- **No-ops**: a sentence the model obeys by default changes nothing. Test it by running the document, not by debate. Delete the whole sentence; if a word is too weak to beat the default, use a stronger one.
