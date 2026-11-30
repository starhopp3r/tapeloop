# Skill voice

How TapeLoop's skills are written. Every skill session follows it, for new skills and for edits. ADR 0008 (Amendments, 2026-11-24) records why. `npm run check:skills` checks the rules marked **(checked)**.

## Light and full

Each project has a process, `light` (the default) or `full`, on the Process line of `docs/agents/tapeloop.md`. `/setup-tapeloop` records light without asking; the user switches by saying so. A skill that asks questions or writes documents branches on it:

- **The interview is the same in both** (ADR 0008, Amendments, 2026-11-30): `/grill-with-docs` maps every decision by topic before asking (`tt_decisions`), confirms what the project already answers in one batch per topic, asks each judgment alone with its options and costs, asks follow-ups and conflicts next, shows "Topic 3 of 8, …" on every question, and stops when the user says "That's enough", marking the rest assumed. A small design has small topics, not fewer of them: an 8-bit PWM generator gets about ten short questions, most of them batches answered with one key.
- **Light**: one document, `docs/spec.md`, with its "Decisions and assumptions" (each line agreed, assumed or open) and "Build checklist" sections. No `GLOSSARY.md`, no ADRs, no issue tracker.
- **Full**: `GLOSSARY.md` written once at the end of an interview (and when a term's meaning changes), ADRs, the tracker, and one closing "Is this the shared understanding?" question.
- Suggest full, once and in one line, when the design grows: more than one tile, several modules, analog, or work over many sessions. Never switch on your own.

The agent-facing statement of these rules is `packages/tapeloop-pack/skills/setup-tapeloop/SETTINGS.md`. Skills link it instead of repeating it. **(checked)**: every user-invoked skill links it, and only setup-tapeloop names the settings file's path.

## When to ask, when to decide

- **Ask** only where the options lead to different chips the user would notice: the pinout, what a value means at the pins, the tile count, the 3.3 V supply, the run clock when it changes what the user sees.
- **Decide**, with a one-line reason recorded as an assumption, what a beginner cannot judge and any sensible answer handles: input synchronisers, multi-bit crossings, reset style, debouncing, the test DUT of a simple design.
- **Never ask** about a problem the design plainly does not have.
- **Always ask** before a harden, or before writing a value different from one the user agreed. Agreed values are written exactly as agreed in every file.
- **Commits and pushes are confirmed by the guard**, whose dialog lists the files a commit would take. A skill commits or pushes and lets that dialog be the one confirmation; it never asks first with the `question` tool, so the user sees one dialog, not two (ADR 0007, Amendments).
- Ask through the `question` tool, recommended option first; batch what can be asked together into one call. A grilling asks through `tt_decisions`, which builds the questions.

## Scale the effort, count the confirmations

- **Scale the effort to the problem.** Give a skill a fast path for the common, simple case and keep the full discipline for when the fast path fails. A bug the first waveform explains is fixed at once; shrinking the test, ranking hypotheses and tagged probes are for a bug it does not explain. Parallel sub-agents are for work in different files; a design that lives in one top module is built in one context. Never force a rigid sequence of phases on a simple case.
- **Count the confirmations a run will ask for before adding another.** Every `question` call, harden question and guard dialog is one. A skill asks once per real decision: no `question` before an action the guard already confirms, no confirmation before writing a throwaway file, one commit at the end of a light run rather than one per item. When a run truly needs several confirmations of one kind, the guard's dialog for commits and GitHub writes can allow that kind for the rest of the run (ADR 0007, Amendments).

## Vocabulary

**Explain a term the first time the user sees it.** Light process is aimed at beginners, so text shown to the user explains a term such as DUT, timing target, synchroniser or tile in a few words the first time it appears ("the DUT, the module the testbench drives"), then uses it alone. Skills tell the agent to do this through SETTINGS.md ("Talking to a beginner"); a skill's own text, read only by the agent, need not.

Use the words a chip designer already uses: module, interface, port, testbench, DUT, wrapper, core, hierarchy, feature, spec, ticket, harden, lint, gate-level test, base commit. Software process terms are replaced. **(checked)**: no skill uses a term in the left column, outside its frontmatter metadata.

| Software term | Say instead |
|---|---|
| `seam` | the DUT (the module a testbench drives), or the module's ports |
| `tracer bullet`, `vertical slice` | a feature, built end to end: RTL, its test, its stage evidence |
| `horizontal slice`, `horizontal slicing` | writing the whole testbench before any RTL |
| `fixed point` | base commit (the commit a review starts from) |
| `adapter` | wrapper (the top module wraps the core) |
| `deep module`, `shallow module` | narrow interface, wide interface |
| `deletion test` | flatten test |
| `leverage`, `locality` | say what it buys: easy to instantiate; a change stays in one module |
| `frontier` | the open questions |
| `codebase` | the design, the RTL |
| `blast radius` | affects |
| `one-way door`, `two-way door` | reversible before tapeout |
| `refactor` | restructure the RTL |
| `mock` | behavioural model |

"Red" and "green" are too common to check: write "fails first" and "passes". The upstream names of skills (`tdd`, `to-tickets`) stay, because users type them.

## Length and shape

- A SKILL.md body stays under 1,000 words where it can. **(checked)**: at most 1,500. Long templates and examples go into reference files beside it.
- One idea per bullet, one-line reasons, no preamble. Say what the agent does, in order, and when it stops and asks.
- Never quote template code: tell the agent which project file to read (CLAUDE.md). **(checked)**
- Every skill starts from `tt_status` and says what evidence it leaves. The domain prompt says once that evidence never claims silicon behaviour; a skill repeats it only where it reports tool or bench results (ADR 0008).
