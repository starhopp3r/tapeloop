---
name: grill-me
description: "Stress-test any plan, decision or idea by interview, writing nothing: a pin plan, a test plan, a fix you are unsure of, a choice between two designs."
disable-model-invocation: true
license: MIT
metadata:
  upstream-repository: https://github.com/mattpocock/skills
  upstream-skill: grill-me
  upstream-commit: e4d08bbd9e963d9c2ffabefe892a6b2e7f3d1ed1
---

# Grill me

The user wants a plan, decision or idea stress-tested by interview. This skill writes nothing: no spec, no glossary, no ADR, no design file.

1. Read the process as [SETTINGS.md](../setup-tapeloop/SETTINGS.md) says. In a project, call `tt_status`: the template and the stages are facts you look up, never ask.
2. Load the grilling skill (`skill:grilling`) and run its interview on what the user passed, in the project's light or full process. Every question goes through the `question` tool, as grilling describes.
3. When the shared understanding is reached, end with a short summary in the reply: the decisions the user made, the assumptions you made with their reasons, and the questions still open.

When the plan is the chip itself and the user wants the decisions kept, suggest `/grill-with-docs`, which writes them down.
