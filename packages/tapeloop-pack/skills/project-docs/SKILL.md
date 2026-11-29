---
name: project-docs
description: "Write docs/info.md, the page that becomes the project's datasheet on the shuttle, so Tiny Tapeout's docs check passes and it agrees with the spec and info.yaml: how it works, how to test it, external hardware. Use when the docs stage is not passed, when the design or pinout changed, or when the user asks about the datasheet."
license: MIT
metadata:
  origin: tapeloop
  upstream-skill: "(none)"
---

# Project docs

`docs/info.md` is merged into the shuttle's datasheet with every other project, after a pinout table Tiny Tapeout builds from `info.yaml`. Someone with the chip and a demo board, who has never seen the design, reads it to make it work.

## 1. Where things stand

1. Call `tt_status`: the docs stage's status and, when failed, the last `tt_docs_check` run's problems.
2. Read `docs/info.md`, `info.yaml` (title, author, description, `clock_hz`, pinout labels) and `docs/spec.md` (Pinout, Interface, Timing or Operating conditions, Verification). When there is research, the standard the design meets may be named and linked in "How it works" from the brief's sources; no figure from research goes in as a measured result. In full process, also the glossary ([SETTINGS.md](../setup-tapeloop/SETTINGS.md)).

## 2. Write it

Keep the template's three `##` sections and their order. Replace each placeholder with text drawn from the spec:

- **How it works**: what the design does at its pins, in the spec's words; its main blocks if it has more than one. A clock it mentions is the run clock (`clock_hz`), not the harden's timing target.
- **How to test**: what a person with the demo board does, step by step: which inputs to set, what to watch on which output, what reset does, and the run clock to select. Every pin named here uses its `info.yaml` label.
- **External hardware**: the Pmods or parts it needs and on which pins, or "None".

Rules the tools apply:

- The docs check fails while either placeholder sentence under "How it works" or "How to test" is still there; it reads no other text, so it passing says nothing about the content.
- Use `##` headings, as the template does: the datasheet shifts headings up one level, and a `#` heading drops out of the body.
- Images go beside `docs/info.md` with relative paths and no `..`; the template's comment limits each to 512 kb and all of them to 1 MB.
- The datasheet's header comes from `info.yaml`: the title, the authors (split on commas and "and"), the description, `clock_hz` (0 prints "No Clock"), the pinout labels, and the repository's remote URL ("N/A" without one).

[FACTS.md](FACTS.md) has each rule's source.

## 3. Agree with the spec and info.yaml

Read the three files back: every agreed value (run clock, pins and labels, what a value means at the pins) is the same in `docs/info.md`, the spec and `info.yaml`. A difference is fixed in the file that is wrong; if it is not clear which, ask with the `question` tool before writing either ([SETTINGS.md](../setup-tapeloop/SETTINGS.md), "Agreed values are binding").

## 4. The evidence

Run `tt_docs_check` when this run changed `docs/info.md`, `info.yaml` or `src/`, or `tt_status` shows the docs stage stale or not run; otherwise say it is current. The tool asks before any download it needs. Fix each problem it reports (they cite `info.yaml` or `docs/info.md`) and run it again. Done when the docs stage is passed.

**Light**: nothing else to write. **Full**: if a ticket covers the docs, offer to close it with a comment citing the run; the guard asks before the `gh` write.

## Report

What each section now says in one line, the agreed values checked, and the docs stage with its run. After the shuttle closes only documentation can still change, by pull request to the shuttle's repository (FACTS.md).
