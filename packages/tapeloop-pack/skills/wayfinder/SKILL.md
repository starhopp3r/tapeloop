---
name: wayfinder
description: "Plan work too big for one session (a design over several tiles, an analog front end with digital control, a choice between architectures) as a map of decision tickets, and resolve them one per session until the way is clear."
disable-model-invocation: true
license: MIT
metadata:
  upstream-repository: https://github.com/mattpocock/skills
  upstream-skill: wayfinder
  upstream-commit: 349eb107553f051004ac8fb48323ba4e0e804193
---

# Wayfinder

A loose idea has arrived, too big for one session and wrapped in fog: the way from here to the **destination** is not visible yet. Wayfinding finds that way before anyone builds. This skill charts it as a **map** of **decision tickets** (questions whose answer is a decision, not pieces of the build), then resolves them one at a time until nothing is left to decide.

The destination is named first, because it fixes the scope: a spec ready for `/to-tickets`, a decision to lock before planning ("analog or digital filter?"), or a change to an existing design.

## Plan, do not build

Each ticket resolves a decision. The map is done when the way is clear and nothing is left to decide. The pull to start writing RTL is the sign you have reached the edge of the map: hand off to `/to-spec` and `/to-tickets`. The map's Notes may say otherwise for one effort.

**Refer by name.** In everything the user reads, call each ticket by its title, never by a bare number.

## Light and full

Read the process as [SETTINGS.md](../setup-tapeloop/SETTINGS.md) says. Work long enough to need a map is a sign for full process: in light, suggest switching once, in one line, then carry on in light.

- **Light**: the map is a `## Wayfinder map` section at the end of `docs/spec.md`, tickets are lines in it.
- **Full**: the map is a tracker issue labelled `wayfinder:map`, each ticket a child issue (on a local tracker, files under `.scratch/<effort>/`).

[MAP.md](MAP.md) has the map's sections and how each operation (create, block, claim, resolve) is written in light, on GitHub and on a local tracker. TapeLoop's guard asks before each `gh` command that writes; say how many to expect.

## Tickets

A ticket's body is its **question**, sized to one session. Its type says how it is resolved:

- **research** (the agent alone): a fact outside the project the decision waits on (a spec page, a tool's limit, a datasheet). Resolved with the research skill (`skill:research`), which starts a researcher sub-agent. It always blocks a grilling ticket where the findings are discussed.
- **prototype** (with the user): a rough model to react to, built with the prototype skill (`skill:prototype`): a Python model of the logic, or a synthesis to see what fits a tile.
- **grilling** (with the user): conversation, the default. Load the grilling skill (`skill:grilling`), and in full process the domain-modeling skill (`skill:domain-modeling`).
- **task** (either): work that must happen before a decision can be made: installing Magic to judge the layout effort (the wizard skill, `skill:wizard`), measuring a PMOD on the bench. The answer records what was done and any facts later tickets need.

A ticket worked with the user resolves only through the user's own answers: never answer your own questions for them.

A ticket is **ready** when every ticket blocking it is resolved and nobody has claimed it. A session **claims** its ticket first, before any work.

## Fog and scope

The map is deliberately incomplete. **Not yet specified** holds the questions you can see coming but cannot yet state sharply. The test: can you state the question precisely now (not answer it)? Then it is a ticket, even if blocked. Otherwise it stays in the fog, coarse; one patch may later become several tickets, or none.

Work beyond the destination is **out of scope**, not fog: it never becomes a ticket. A ticket that turns out to lie beyond the destination is closed, with one line in Out of scope saying why.

## Chart the map

The user brings a loose idea.

1. Call `tt_status` and read `docs/spec.md` and `info.yaml`: the template, its kind and the tile size frame the effort.
2. **Name the destination and find the open decisions**, grilling (`skill:grilling`) through the `question` tool. When the request already makes the destination clear, propose it in the same call as the breadth-first questions, across the whole effort: the decisions that can be taken now and the ones that wait. Ask the destination on its own first only when the request leaves it open. If the way is already clear and the effort fits one session, there is no need for a map: say so and suggest `/grill-with-docs` or `/to-spec` instead.
3. **Write the map**: Destination and Notes filled, Decisions so far empty, the fog in Not yet specified.
4. **Write the tickets** you can state now, then the blocking edges in a second pass, once every ticket has its number.
5. **Resolve the research tickets** now, one researcher each, in one `subagent` call through the research skill. Record each answer as MAP.md says.
6. Stop. Charting is one session's work.

## Work through the map

The user brings the map, and maybe a ticket. Never resolve more than one ticket per session, except research tickets.

1. Read the map (not every ticket's body).
2. Take the ticket the user named, or the first ready one; if none remain and **Not yet specified** is not empty, ask the user how to turn it into tickets (the map is not done until Not yet specified is empty). Claim it.
3. Resolve it as its type says. Read closed tickets on demand when they bear on it; load the skills the map's Notes name.
4. Record the answer, close the ticket, and add one line under the map's `## Decisions so far` heading: the ticket's title, linked, and the gist of the answer.
5. Write tickets the answer made possible, moving what became sharp out of Not yet specified. Rule out of scope what now lies beyond the destination. Change or remove tickets the decision made wrong.

When no tickets are left, the way is clear: suggest `/to-spec`, which writes the decisions into the spec.
