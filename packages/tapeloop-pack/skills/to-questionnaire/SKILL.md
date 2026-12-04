---
name: to-questionnaire
description: "Turn a decision you cannot answer alone into a questionnaire for someone who can: a Tiny Tapeout mentor, the maker of a PMOD board, a friend who knows the sensor."
disable-model-invocation: true
license: MIT
metadata:
  upstream-repository: https://github.com/mattpocock/skills
  upstream-skill: to-questionnaire
  upstream-commit: e4d08bbd9e963d9c2ffabefe892a6b2e7f3d1ed1
---

# To questionnaire

Turn something the user cannot answer alone into a **questionnaire**: a Markdown document they hand to one person to fill in later, or go through together in a call. The recipient knows what the user lacks: how a PMOD's chip expects its clock, whether a design fits the analog rules, what the demo board does at power-up.

**Ask about the send, not the subject.** The user can always say who the questionnaire goes to and what they need back. The questions in the document then aim at the **gap** between what the recipient knows and what the user needs.

## Steps

1. Read the process as [SETTINGS.md](../setup-tapeloop/SETTINGS.md) says. In a project, call `tt_status` and read `docs/spec.md`, so the document carries the context the recipient needs and asks nothing the project already settles.
2. Ask both send questions in **one** call to the `question` tool:
   - **Who is it going to?** Their role, what they know, how they relate to the user.
   - **What do you need back?** The decisions or facts the user cannot settle alone.
   Done when you know who the recipient is, what they know that the user does not, and the list of what the user must be able to decide afterwards.
3. Write `to-questionnaire-<slug>.md` at the project root (or the current directory outside a project), with the slug from the topic, following the template below. Report the path. Done when the file exists and every item from step 2 has a question.
4. Say how to use the answers: the user pastes them back or points to the file, and the decisions go into the spec as agreed values (light) or ADRs (full), through `/grill-with-docs` or `/to-spec`.

## The document

A **discovery questionnaire**: the user lacks context, the recipient holds it. Order questions most important first, because an answer by message may come back only once, and group them under `##` headings by theme once there are more than a handful.

<questionnaire-template>

# {Questionnaire title}

**Purpose:** why this questionnaire exists and the decision that depends on it.

**From:** {the user}, **To:** {the recipient}, **How your answers will be used:** {where they go: the chip's spec, a pin plan, a test}

## Context

One paragraph for a recipient who has not seen the project: what the chip does, the template and PDK, the pins or signals the questions are about. Enough to answer well, not a page.

## How to answer

Deadline and rough effort. Partial answers and "I don't know" are useful: mark anything you are unsure of rather than skipping it.

## {Theme heading}

One `##` section per theme. Under each, its questions, most important first. Each question is one idea, with an answer space directly under it, and a one-line _why this matters_ only where the question could be misread or answered in passing.

<question-example>
### What clock frequency does the ADC on the PMOD accept on its SCLK pin?

_Why this matters: it decides the divider between the chip's run clock and the ADC's clock pin._

>
</question-example>

## Anything else?

A closing catch-all: is there anything we did not ask that we should know?

</questionnaire-template>
