---
name: shuttle-submission
description: "At readiness: check the project is ready, then give the submission checklist and the link. TapeLoop never submits; the user does, on Tiny Tapeout's website."
disable-model-invocation: true
license: MIT
metadata:
  origin: tapeloop
  upstream-skill: "(none)"
---

# Shuttle submission

The user submits on Tiny Tapeout's website; TapeLoop never acts there. This skill checks the project is ready and hands over a checklist and the link. Of TapeLoop's tools it uses only `tt_status`; it reads the shuttle page and the git remote, and changes no file.

## 1. Ready or not

1. Read the settings and the process as [SETTINGS.md](../setup-tapeloop/SETTINGS.md) says. Call `tt_status`.
2. **Not ready** (any blocking stage not passed, or local and CI disagreeing): list each blocker with its status and reason from `tt_status`, name the command or tool for the first one (`/ask-tapeloop` routes the rest), and stop. A checklist for a project that is not ready would read as permission to submit.
3. **Ready**: every blocking stage passed, including precheck and the viewer from the template's GitHub Actions on a pushed commit. Note the commit those CI results ran on (`tt_status` shows it) and whether the working tree has changed since: a change after that commit is not what the Actions checked.

## 2. The shuttle and the deadline

The template targets one shuttle. `tt_status`'s "Shuttle:" line gives whether it is open or full, its closing time in the user's local time and in UTC (both labelled; never mix them), the days left by the user's local date, and the tiles left, as TapeLoop read them from Tiny Tapeout when it started, with the date. An "Also open on <PDK>" line names a later shuttle on the same PDK with tiles left: give it as a fact only, since Tiny Tapeout's documentation does not say a project from this template can be submitted there. A full shuttle comes first in the reply. The submit line says when no shuttle is open. Use these, never another page, and say the date they are from.

**No shuttle open for this template** (by `tt_status`): say so plainly at the top of the reply, before any checklist: the project is ready, but nothing can be submitted until a shuttle for this template opens; give Tiny Tapeout's estimate if `tt_status` has one. The choices are to wait, or to move the design to a template whose shuttle is open (`/pdk-port`, digital designs only). Then give the checklist as what to do once it opens.

## 3. The checklist

Give it as a numbered list, filled in with this project's values:

1. The GitHub repository's URL (`git remote get-url origin`), and that its latest commit is the one CI passed on.
2. The GDS and docs actions pass on that commit (`tt_status`: harden or export, docs, precheck, viewer).
3. Go to https://app.tinytapeout.com/projects/create (the submit stage's link is https://app.tinytapeout.com/), sign in with GitHub, create a project and paste the repository URL.
4. Press "Submit a new revision": until then the design is "not yet part of the tapeout".
5. Tiles: `info.yaml`'s `tiles` is what is paid for; the price is on the calculator, https://app.tinytapeout.com/calculator. On analog projects, `analog_pins` is the number of `ua` pins paid for and connected, and analog slots per shuttle are limited.
6. Every later change needs passing Actions and a new revision, up to the closing date; leave time for the Actions to run.
7. After the shuttle closes, only the documentation can change, by pull request to the shuttle's repository.

Each step comes from Tiny Tapeout's pages ([SOURCES.md](SOURCES.md)). Quote the page for any question the checklist does not answer; never guess a price, a date or a rule.

## 4. Report

Ready, with the evidence summarised in one line per stage, the shuttle and its closing date with the date `tt_status` read them, the checklist, and the link. Say plainly that the user submits; TapeLoop has not submitted anything.
