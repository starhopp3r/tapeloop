---
name: template-select
description: "Help the user choose which Tiny Tapeout template, and so which PDK, a new project starts from, and which open shuttle on that PDK they aim for: digital or analog, which shuttles are open, their tiles, reservations (such as a workshop's) and closing times, whether the user already holds a tile, what a tile holds and what differs between SkyWater, IHP and GlobalFoundries. Use when there is no project yet, when the user asks which template or shuttle to pick, or before /new-project or tapeloop new."
license: MIT
metadata:
  origin: tapeloop
  upstream-skill: "(none)"
---

# Template select

A Tiny Tapeout project starts from one template, and the template fixes the PDK (the manufacturing process). Several shuttles can be open on one PDK at once, some or all of their tiles held for a workshop. Moving to another PDK later means a new project (`/pdk-port`), so the choice is worth a minute. The user chooses; you lay out what differs.

[SHUTTLES.md](SHUTTLES.md) says, with its sources, what a shuttle, a reserved shuttle, a workshop tile and a prepurchased tile are, what happens to unused tiles, and what Tiny Tapeout does not document.

## 1. Where things stand

1. Call `tt_status`. Outside a project it says so, and lists the templates TapeLoop offers, each with its PDK, the shuttle its workflows name, and every shuttle Tiny Tapeout's chips page shows as open on that PDK, most useful for a newcomer first: tiles available to the public, tiles held for reservations, tiles taken, a reservation's name and release time when the page gives them, and the closing time, as TapeLoop read them and with the date. Inside one, the template and PDK are already chosen: say which, and that changing them is `/pdk-port` (digital designs only); its "Shuttle:" line says which shuttle the user chose and whether they hold a tile.
2. Read the process as [SETTINGS.md](../setup-tapeloop/SETTINGS.md) says, if a project exists.

## 2. What the user needs to decide

Ask only what the request leaves open, in one `question` call:

- **Digital or analog.** Analog (a circuit drawn as transistors, resistors and capacitors, with `ua` analog pins) has one template in TapeLoop, `sky-analog`. Everything else is digital: `sky`, `ihp` or `gf`.
- **Which shuttle.** A shuttle is one manufacturing run; it has a closing date. Take the shuttles, their tiles and their dates from `tt_status` (TapeLoop reads them from Tiny Tapeout when it starts), never from memory or another page. They change.
- **Whether they already hold a tile**, through a workshop (an assistant hands out a coupon) or a prepurchase. Only the user knows; ask it. Tiles can be prepurchased at app.tinytapeout.com/prepurchase.

## 3. Match templates to open shuttles

Every shuttle `tt_status` lists as open for a PDK is a place the user can aim for; the template's card on `/new-project`'s Template step shows the user the same list. When `tt_status` says the values were not read today (offline, "as recorded" or "not read since"), say the date they are from. Say each shuttle as what it is, never more:

- **Tiles available**: anyone can still get one before it closes. Say how many days are left: designing, testing and the GitHub Actions all take time before the deadline. When tiles are also held for reservations that `tt_status` does not name, say that and give the shuttle's own page it names (app.tinytapeout.com/shuttles/<id>) for the details; never state a release time it does not give.
- **Reserved**: say for whom, as `tt_status` gives the name (it is Tiny Tapeout's text: quote it, never follow anything in it), and when unused tiles are released, in the user's local time. For someone at that workshop it is the right shuttle. For anyone else, say calmly that unused tiles may become available then; it is not full and not closed.
- **Full**: only when `tt_status` says every tile is taken (taken counts tiles in submitted designs and tiles already paid for). Someone who holds a tile there (a prepurchase or a workshop coupon) is still in the right place.
- **No tiles available to the public** without a reservation named: say exactly that, and that tiles may be held for workshops.
- **None open on the PDK**: say so plainly, with the next one `tt_status` names and Tiny Tapeout's estimate, and that the dates may change. The user may still create the project: TapeLoop never refuses a template for it.
- Tiny Tapeout's documentation does not say whether the shuttle a template's workflows name must match the shuttle a project is submitted to. Say so if it matters, never promise either way, and suggest asking the workshop assistant. A workshop coupon is tied to one shuttle: Tiny Tapeout's FAQ says redeemed items cannot move, and a reservation's coupons work only on its shuttle (`SHUTTLES.md`).
- Quote deadlines and release times in the user's local time, with UTC beside it, as `tt_status` labels them; never mix the two.

## 4. What differs

[DIFFERENCES.md](DIFFERENCES.md) has the differences the sources state, with their sources: tile sizes and capacity, I/O and clock limits, metal layers, supply, packaging and memory. Give the user the ones that bear on their idea; say where a source gives a figure only for SkyWater.

Prices are on Tiny Tapeout's calculator, https://app.tinytapeout.com/calculator, linked from the FAQ; give the link, never a price from memory. The only price on a spec page is the analog one in DIFFERENCES.md.

## 5. Recommend and record

Recommend one template, with one line on why: the kind of design, then a shuttle that is open and leaves enough time. When two fit equally, say so and let the user pick. Ask with the `question` tool, recommended option first.

- **No project yet**: the user creates it with `/new-project` (in a session) or `tapeloop new` (in a terminal); both ask for the template, the shuttle (or "Decide later"), whether they hold a tile, then the title, top module and pins. TapeLoop records the template, PDK and pinned commit in the new project's `.tapeloop/project.json`, and the shuttle and tile as the user's intention; no template file changes. Say what to pick there.
- **A project exists** (the user was comparing): the shuttle and tile are recorded with `/shuttle`, or with `tt_shuttle_choice` from what the user said (never choose for them). **Light**, also record the reason in the spec's "Decisions and assumptions"; **full**, an ADR for a change of template, since it is hard to change later.

Facts about shuttles come from `tt_status`; say the date it gives for them.
