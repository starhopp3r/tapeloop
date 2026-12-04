---
name: setup-tapeloop
description: "Configure this chip project for TapeLoop's skills: record the process (light or full), template, PDK, target shuttle, tile budget, issue tracker and document locations. Run once per project before the other skills."
disable-model-invocation: true
license: MIT
metadata:
  upstream-repository: https://github.com/mattpocock/skills
  upstream-skill: setup-matt-pocock-skills
  upstream-commit: e4d08bbd9e963d9c2ffabefe892a6b2e7f3d1ed1
---

# Set up TapeLoop's skills

Write the per-project settings the other skills read, in one file, `docs/agents/tapeloop.md`. [SETTINGS.md](SETTINGS.md) says what each setting does and how the other skills use it.

## 1. Explore

Read what exists; do not assume.

- `tt_status`: the template id, kind (digital or analog), PDK and tile size, the project's shuttle and whether the user holds a tile, and the other shuttles open on the PDK. `.tapeloop/project.json` records where the project came from, including the shuttle of the template it was created from, and the user's shuttle choice (`shuttleChoice`) when one was made.
- `.github/workflows/gds.yaml`: the shuttle the template's GitHub Actions build for is the ref of the Tiny Tapeout action it uses.
- `info.yaml`: the current `tiles`, and the comment beside it that lists the template's valid tile sizes.
- `git remote -v`: is there a GitHub remote, and which repository? If there is, `gh label list` shows the labels it already has.
- `AGENTS.md` and `CLAUDE.md` at the project root: does either exist, and does either already have a `## TapeLoop skills` section?
- `docs/agents/tapeloop.md`: an earlier run's output. Keep its Process line unless the user asks to change it.
- `GLOSSARY.md`, `docs/adr/`, `docs/spec.md`, `docs/info.md`, and `.scratch/` (a sign of local tickets).

## 2. Draft

Build the draft of `docs/agents/tapeloop.md` from [tapeloop-config.md](tapeloop-config.md), with these defaults. Do not ask about each one.

- **Process**: `light`, without asking, unless the user asked for full or an earlier file says full. If the template is analog or the tile budget is more than one tile, add one line suggesting full.
- **Target shuttle and tile**: the shuttle in `project.json`'s `shuttleChoice` when there is one. Without one, propose the first open shuttle `tt_status` lists for the PDK, or "Decide later", and ask the one thing only the user knows: whether they already hold a tile, through a workshop coupon or a prepurchase (tiles can be prepurchased at app.tinytapeout.com/prepurchase). A reserved shuttle is the right one for someone at that workshop. Recording a shuttle changes no template file or workflow; say plainly that TapeLoop does not move a project to a newer template, which is a deliberate step for later.
- **Tile budget**: the current `tiles`. The real area is known only after a harden (digital) or a layout (analog).
- **Issue tracker**: light: none, the build checklist lives in `docs/spec.md`. Full: GitHub Issues ([issue-tracker-github.md](issue-tracker-github.md)) when `gh repo view` prints the repository from the project directory, else local Markdown ([issue-tracker-local.md](issue-tracker-local.md)). Creating GitHub issues goes through `gh`, and TapeLoop's guard asks before every `gh` command that writes. Do not create a repository or a remote here.
- **Glossary and ADRs**: light: none. Full: `GLOSSARY.md` and `docs/adr/` at the project root.
- **Triage labels**: light: none; the triage skill writes to the build checklist. Full: the five triage roles, each label equal to its name (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`), plus `bug` and `enhancement`. Where the repository already has a label for a role under another name (`gh label list`), map the role to it instead, so no duplicate is made.

The specification and the datasheet are not choices: the spec stage reads `docs/spec.md`, and Tiny Tapeout's docs check reads `docs/info.md`.

## 3. Confirm

Show the draft and the `## TapeLoop skills` block below in one message, as a bundle: "Here is what I will record; change anything you like." Then ask with the `question` tool, one question: "Write it" (recommended) or "Change something" (the user types the change). Apply a change and write; ask again only if the change opens a real choice.

## 4. Write

- `docs/agents/tapeloop.md`: the confirmed draft.
- The shuttle and tile, with `tt_shuttle_choice`, when they differ from what `project.json` records: exactly what the user confirmed. The user can change them later with `/shuttle`.
- The pointer block, in `AGENTS.md` if it exists, else `CLAUDE.md` if that exists, else a new `AGENTS.md` (TapeLoop reads both). If the block is already there, update it in place and leave the rest of the file alone.

```markdown
## TapeLoop skills

Project settings for TapeLoop's skills (process, template, shuttle, tile budget, issue tracker, documents): see `docs/agents/tapeloop.md`.
```

In full process with GitHub Issues, create each triage label the repository lacks with `gh label create <name>`, one command per label. TapeLoop's guard asks before each; say first how many to expect. If the user declines one, keep it in the file and say it is missing from the repository.

Do not touch `info.yaml` here; a different tile size is a design decision for `/grill-with-docs` or `/to-spec`.

## 5. Done

Say which file holds what, that the process is light or full and how to switch ("say: switch to full process"), and that the user can edit `docs/agents/tapeloop.md` by hand. Suggest `/grill-with-docs` to plan the design, or `/ask-tapeloop` to find the next step.
