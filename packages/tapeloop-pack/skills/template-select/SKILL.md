---
name: template-select
description: "Help the user choose which Tiny Tapeout template, and so which PDK and shuttle, a new project starts from: digital or analog, which shuttles are open and when they close, what a tile holds and what differs between SkyWater, IHP and GlobalFoundries. Use when there is no project yet, when the user asks which template or shuttle to pick, or before /new-project or tapeloop new."
license: MIT
metadata:
  origin: tapeloop
  upstream-skill: "(none)"
---

# Template select

A Tiny Tapeout project starts from one template, and the template fixes the PDK (the manufacturing process) and the shuttle its GitHub Actions target. Moving later means a new project (`/pdk-port`), so the choice is worth a minute. The user chooses; you lay out what differs.

## 1. Where things stand

1. Call `tt_status`. Outside a project it says so, and lists the templates TapeLoop offers, each with its PDK, its shuttle, whether that shuttle is open, its closing date and the days left, and any newer shuttle in the series, as TapeLoop read them from Tiny Tapeout and with the date they were read. Inside one, the template and PDK are already chosen: say which, and that changing them is `/pdk-port` (digital designs only).
2. Read the process as [SETTINGS.md](../setup-tapeloop/SETTINGS.md) says, if a project exists.

## 2. What the user needs to decide

Ask only what the request leaves open, in one `question` call:

- **Digital or analog.** Analog (a circuit drawn as transistors, resistors and capacitors, with `ua` analog pins) has one template in TapeLoop, `sky-analog`. Everything else is digital: `sky`, `ihp` or `gf`.
- **Which shuttle.** A shuttle is one manufacturing run; it has a closing date. Take the shuttles and their dates from `tt_status` (TapeLoop reads them from Tiny Tapeout when it starts), never from memory or another page. The dates change.

## 3. Match templates to open shuttles

Each template targets one shuttle: `tt_status` outside a project lists it with its status, and the template's card on `/new-project`'s Template step shows the user the same. When `tt_status` says the values were not read today (offline, "as recorded" or "not read since"), say the date they are from:

- A template whose shuttle is open can be submitted before that run closes. Say how many days are left: designing, testing and the GitHub Actions all take time before the deadline.
- A template whose shuttle is not open yet cannot be submitted yet. Say so plainly, with Tiny Tapeout's estimate and that the dates may change. The user may still create the project: TapeLoop never refuses a template for it, and the work carries over when the shuttle opens.
- A run that is open but full (no tiles left) or reserved is not for a new project now; say so first. `tt_status` names any later shuttle on the same PDK that is open with tiles left. Give that as a fact only: Tiny Tapeout's documentation does not say a project from this template can be submitted to another shuttle, so never promise it; the submission app at https://app.tinytapeout.com decides.
- Quote deadlines in the user's local time, with UTC beside it, as `tt_status` labels them; never mix the two.

## 4. What differs

[DIFFERENCES.md](DIFFERENCES.md) has the differences the sources state, with their sources: tile sizes and capacity, I/O and clock limits, metal layers, supply, packaging and memory. Give the user the ones that bear on their idea; say where a source gives a figure only for SkyWater.

Prices are on Tiny Tapeout's calculator, https://app.tinytapeout.com/calculator, linked from the FAQ; give the link, never a price from memory. The only price on a spec page is the analog one in DIFFERENCES.md.

## 5. Recommend and record

Recommend one template, with one line on why: the kind of design, then a shuttle that is open and leaves enough time. When two fit equally, say so and let the user pick. Ask with the `question` tool, recommended option first.

- **No project yet**: the user creates it with `/new-project` (in a session) or `tapeloop new` (in a terminal); both ask for the template, title, top module and pins. TapeLoop records the template, PDK and pinned commit in the new project's `.tapeloop/project.json`. Say what to pick there.
- **A project exists** (the user was comparing): **light**, record the choice and its reason in the spec's "Decisions and assumptions"; **full**, an ADR, since a template is hard to change later.

Facts about shuttles come from `tt_status`; say the date it gives for them.
