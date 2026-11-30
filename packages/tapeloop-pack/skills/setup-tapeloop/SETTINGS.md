# Project settings and agreed values

Every TapeLoop skill starts here. It says where the project's settings live, what the light and full processes change, and why an agreed value is never changed quietly.

## The settings file

`docs/agents/tapeloop.md` at the project root holds the settings: the process, the template and PDK, the target shuttle, the tile budget, the issue tracker and where the documents live. `/setup-tapeloop` writes it; the user may edit it by hand. `tt_status` and `.tapeloop/project.json` win over it on the template, the PDK and the tile size.

If the file is missing, carry on with the defaults: **light** process, no issue tracker, decisions in `docs/spec.md`. Say once per session, in one line, that `/setup-tapeloop` records the settings. Do not write the file yourself, except to record a process switch (below).

## Process: light or full

The **Process** line of the settings file says `light` (the default) or `full`.

| | Light | Full |
|---|---|---|
| Questions | The same in both (since 2026-11-30): every decision mapped by topic first (`tt_decisions`); what the project or Tiny Tapeout's documents answer is confirmed in one batch per topic; each judgment is asked alone with its options and costs; follow-ups and conflicts are asked next; the user can say "That's enough" at any point, and the rest is decided and marked assumed, not agreed. | The same, plus one "Is this the shared understanding?" question at the end. |
| Decisions | The "Decisions and assumptions" section of `docs/spec.md`. | ADRs in the ADR directory; the spec's section links them. |
| Glossary | None. Names live in the spec's Pinout and Interface. | `GLOSSARY.md`, updated once at the end of an interview, and at once when a term's meaning changes. |
| Tickets | A "Build checklist" section in `docs/spec.md`. | The issue tracker. |

**Switching.** When the user says to switch, change the Process line (if the file is missing, write it with only a `## Process` section and the line). Say in one line what changes. Files already written stay; after a switch to full, the next skill that records decisions moves the spec's decisions worth an ADR into ADRs and links them.

**Suggest full** once per session, in one line, when the design grows: more than one tile, several modules, an analog template, or work spread over many sessions. Never switch without the user saying so.

## Deciding and asking

- **Decide, with a one-line reason**, what a beginner cannot judge and any sensible answer handles: synchronising inputs that arrive from switches or another board (two flip-flops per bit; a multi-bit bus may show a mixed value for one cycle), the reset style, debouncing, the test DUT for a simple design. Record it as an assumption.
- **Never ask about a problem the design plainly does not have**: what to do if a few registers do not fit a tile, how to meet timing for a counter far below the timing target.
- **Ask** when the options lead to different chips the user would notice: the pinout, what a value means at the pins, the tile count and its cost, the 3.3 V supply, the run clock when it changes what the user sees.
- **Assumed is not agreed.** A decision TapeLoop made (a default, or after "That's enough") is marked assumed in the spec; research takes it as a candidate and a source may revise it, through a question with the sourced value first. An agreed value changes only when the user says so.

## Talking to a beginner

Light process is for people new to chip design. The first time a reply uses a term such as DUT, timing target, synchroniser or tile, explain it in a few words in the same sentence ("the DUT, the module the testbench drives"). After that, use the term alone.

## Re-running checks

Run a check again only when something it reads has changed since its last result: `tt_status` shows its stage stale, failed or not run. The docs check (`tt_docs_check`) reads `info.yaml`, `docs/info.md` and the sources in `src/`; writing `docs/spec.md`, its Build checklist or a ticket changes none of them, so it needs no re-run.

## Commits and pushes

TapeLoop's guard asks before every commit, listing the files it would take, and before every push. Skills do not ask separately: they commit or push and let the guard's dialog be the one confirmation.

## Agreed values are binding

A value the user agreed, or accepted in a bundle of defaults, is written exactly as agreed everywhere it appears: `docs/spec.md`, `info.yaml`, `docs/info.md`, the RTL and the tests. A 1 MHz run clock is `clock_hz: 1000000`, never a different number that seems more useful. To change an agreed value, or to write a different one anywhere, ask first with the `question` tool and say why.
