# Skill mechanics

What changes when the document is a skill: frontmatter, how it is invoked, and router skills. The rest of the writing is in [SKILL.md](SKILL.md).

## Frontmatter

Pi reads YAML between `---` lines. A TapeLoop skill has `name` (equal to its directory: `a-z`, `0-9` and single hyphens, at most 64 characters), `description` (required, at most 1024 characters), `license`, and `metadata`. A skill ported from mattpocock/skills names its `upstream-repository`, `upstream-skill` and `upstream-commit`; a chip skill, which has no upstream, says `origin: tapeloop` and `upstream-skill: (none)` and nothing else. Pi accepts only the Agent Skills fields: `name`, `description`, `license`, `compatibility`, `metadata`, `allowed-tools` and `disable-model-invocation`.

## Invocation

Two choices, trading the two loads:

- **Model-invoked**: no `disable-model-invocation`. Pi lists the skill's name, description and file path in the prompt, so the agent can load it on its own and other skills can load it as `skill:<name>`. The user can still type `/skill:<name>`. The description is an always-loaded pointer: write it for the agent, with the trigger branches.
- **User-invoked**: `disable-model-invocation: true`. Only the user can run it, by typing `/skill:<name>` or its short command (TapeLoop gives each one, in `extensions/ui/skill-aliases.json`). No context load; the description is a one-line summary for people.

Choose model invocation only when the agent must reach the skill on its own, or another skill must load it. A user skill may load model skills, never another user skill: write a user skill as a command hint (`/to-spec`) instead.

Reference that two user skills both need cannot live in either's SKILL.md. Put it in a reference file both link: SETTINGS.md holds the settings for every user skill, and `harden/RESULTS.md`, how to read a tool's results, is linked by `/harden`, `/implement` and `/implement-spec`.

## Splitting by invocation

Split off a model skill when it has its own trigger word the agent should act on (tdd, diagnosing-bugs), or another skill must load it (grilling, from grill-with-docs and grill-me). The new description is permanent context load, so the separate reach must be worth it.

## Router skills

When user skills pile up past what a person remembers, one user skill names the others and when each fits: `/ask-tapeloop`. It can only point; nothing but the user can run a user skill.

## TapeLoop's checks

In TapeLoop's repository, `npm run check:skills` checks the frontmatter, the skill map (`docs/skill-map.md`), the short commands, every tool and skill a skill names, relative links, template code in a skill, the vocabulary of `docs/skill-voice.md`, the SETTINGS.md link in every user skill, and a body of at most 1,500 words. Proposals for TapeLoop's skills from a chip project (a retro's findings) name the skill and the step, and leave the editing to TapeLoop's maintainers.
