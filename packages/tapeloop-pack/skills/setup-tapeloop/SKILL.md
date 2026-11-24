---
name: setup-tapeloop
description: "Configure this chip project for TapeLoop's skills: record the template, PDK, target shuttle, tile budget, issue tracker and document locations. Run once per project before the other skills."
disable-model-invocation: true
license: MIT
metadata:
  upstream-repository: https://github.com/mattpocock/skills
  upstream-skill: setup-matt-pocock-skills
  upstream-commit: abeeaf95660ba9e8b7c753eb38f441ca707a8823
---

# Set up TapeLoop's skills

Write the per-project settings the other skills read, in one file, `docs/agents/tapeloop.md`:

- **Project**: the template, its kind and PDK, the target shuttle and the tile budget.
- **Issue tracker**: where tickets and specs are published (GitHub Issues or local Markdown files).
- **Documents**: where the specification, the datasheet, the glossary and the ADRs live.

This is a conversation, not a script. Explore, present what you found, ask, confirm, then write.

## 1. Explore

Read what exists; do not assume.

- `tt_status`: the template id, kind (digital or analog), PDK and tile size. `.tapeloop/project.json` records where the project came from, including the shuttle of the template it was created from.
- `.github/workflows/gds.yaml`: the shuttle the template's GitHub Actions build for is the ref of the Tiny Tapeout action it uses.
- `info.yaml`: the current `tiles`, and the comment beside it that lists the template's valid tile sizes.
- `git remote -v`: is there a GitHub remote, and which repository?
- `AGENTS.md` and `CLAUDE.md` at the project root: does either exist, and does either already have a `## TapeLoop skills` section?
- `docs/agents/tapeloop.md`: an earlier run's output.
- `GLOSSARY.md`, `docs/adr/`, `docs/spec.md`, `docs/info.md`, and `.scratch/` (a sign of local tickets).

## 2. Present and ask

Summarise what you found in a few lines. Then ask with the `question` tool, all four sections in one call, each with the recommended answer first:

- **Target shuttle.** Recommend the shuttle the template's workflows name. If the user names another, record it and say plainly that TapeLoop does not move a project to a newer template; that is a deliberate step for later.
- **Tile budget.** The most tiles the user will pay for. Options come from the template's valid sizes in `info.yaml`; recommend the current `tiles`. Say that the real area is known only after a harden (digital) or a layout (analog).
- **Issue tracker.** Recommend GitHub Issues when the remote is on GitHub, else local Markdown. Explain in one line: skills such as `/to-tickets` and `/to-spec` publish there. Creating GitHub issues goes through `gh`, and TapeLoop's guard asks you before every `gh` command that writes.
- **Glossary and ADRs.** Recommend `GLOSSARY.md` and `docs/adr/` at the project root.

The specification and the datasheet are not choices: the spec stage reads `docs/spec.md`, and Tiny Tapeout's docs check reads `docs/info.md`. Say so in the Documents section of the draft.

A GitHub tracker needs a reachable repository: done when `gh repo view` prints it from the project directory. If it cannot, record local Markdown for now and tell the user what is missing (`gh auth login`, or a remote). Do not create a repository or a remote here.

## 3. Confirm

Show the draft of `docs/agents/tapeloop.md`, built from [tapeloop-config.md](tapeloop-config.md) with the tracker section from [issue-tracker-github.md](issue-tracker-github.md) or [issue-tracker-local.md](issue-tracker-local.md), and the `## TapeLoop skills` block below. Ask with the `question` tool whether to write them ("Write them" recommended, "Change something").

## 4. Write

- `docs/agents/tapeloop.md`: the confirmed draft.
- The pointer block, in `AGENTS.md` if it exists, else `CLAUDE.md` if that exists. If neither exists, ask which to create, recommending `AGENTS.md` (TapeLoop reads both). If the block is already there, update it in place and leave the rest of the file alone.

```markdown
## TapeLoop skills

Project settings for TapeLoop's skills (template, shuttle, tile budget, issue tracker, documents): see `docs/agents/tapeloop.md`.
```

Do not touch `info.yaml` here; a different tile size is a design decision for `/grill-with-docs` or `/to-spec`.

## 5. Done

Say that setup is complete, which file holds what, and that the user can edit `docs/agents/tapeloop.md` by hand. Suggest `/grill-with-docs` to plan the design, or `/ask-tapeloop` to find the next step.
