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

`tt_status`'s "Shuttle:" line is the project's shuttle: the one the user chose (recorded in `.tapeloop/project.json`), else the shuttle the template's workflows name. It says whether the user holds a tile (a workshop coupon or a prepurchase), whether the shuttle is open, its closing time in the user's local time and in UTC (both labelled; never mix them), the days left by the user's local date, and its tiles and reservations as TapeLoop read them from Tiny Tapeout, with the date. "Also open on <PDK>" lines name the other open shuttles. Use these, never another page, and say the date they are from.

- **The user holds a tile**: say nothing about tiles left or whether the shuttle is full. Give the shuttle, the tile and the deadline.
- **No tile, reserved shuttle**: say calmly for whom it is reserved (Tiny Tapeout's text, quoted) and when unused tiles are released, in local time; the user can submit then if any are left.
- **No tile, full shuttle** (every tile taken): say it first and plainly. A project without a tile cannot be added; if the user does hold one, record it with `/shuttle`.
- **Tiles held but no reservation named**: give the shuttle's own page `tt_status` names for the details; never state a release time it does not give.
- Tiny Tapeout's documentation does not say whether the shuttle the template's workflows name must match the shuttle the project is submitted to. Say so if the user is submitting to another shuttle on the same PDK, and suggest asking the workshop assistant; never promise either way.
- A workshop coupon is tied to one shuttle. Tiny Tapeout's FAQ says redeemed items cannot move to another shuttle, a reservation's coupons work only on the shuttle that holds it, and after the reservation ends the coupon works there only while the shuttle has free tiles. With a workshop tile, tell the user to redeem it early, on the shuttle they will submit to.

**The project's shuttle has closed** (by `tt_status`): say so plainly at the top of the reply, before any checklist: the project is ready, but nothing can be submitted to that shuttle; name the other open shuttles `tt_status` lists, if any, as facts, and Tiny Tapeout's estimate for the next one. The choices are to aim for another open shuttle (`/shuttle`), to wait, or to move the design to a template whose shuttle is open (`/pdk-port`, digital designs only). Then give the checklist as what to do next.

## 3. The checklist

Give it as a numbered list, filled in with this project's values:

1. The GitHub repository's URL (`git remote get-url origin`), and that its latest commit is the one CI passed on.
2. The GDS and docs actions pass on that commit (`tt_status`: harden or export, docs, precheck, viewer).
3. Go to https://app.tinytapeout.com/projects/create (the submit stage's link is https://app.tinytapeout.com/), sign in with GitHub, create a project and paste the repository URL. With a workshop tile, type the coupon from the workshop assistant into the coupon field and apply it, unless it is already redeemed at https://app.tinytapeout.com/redeem.
4. Press "Submit a new revision": until then the design is "not yet part of the tapeout".
5. Tiles: `info.yaml`'s `tiles` is what is paid for; the price is on the calculator, https://app.tinytapeout.com/calculator. On analog projects, `analog_pins` is the number of `ua` pins paid for and connected, and analog slots per shuttle are limited.
6. Every later change needs passing Actions and a new revision, up to the closing date; leave time for the Actions to run.
7. After the shuttle closes, only the documentation can change, by pull request to the shuttle's repository.

Each step comes from Tiny Tapeout's pages ([SOURCES.md](SOURCES.md)). Quote the page for any question the checklist does not answer; never guess a price, a date or a rule.

## 4. Report

Ready, with the evidence summarised in one line per stage, the shuttle and its closing date with the date `tt_status` read them, the checklist, and the link. Say plainly that the user submits; TapeLoop has not submitted anything.
