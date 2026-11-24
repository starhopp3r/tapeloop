---
name: teach
description: "Teach chip design over several sessions, from the user's own project: digital (Verilog, cocotb, timing, hardening) or analog (circuits, ngspice, layout). Lessons, practice and references live in learning/, with every fact fetched and cited."
disable-model-invocation: true
license: MIT
metadata:
  upstream-repository: https://github.com/mattpocock/skills
  upstream-skill: teach
  upstream-commit: abeeaf95660ba9e8b7c753eb38f441ca707a8823
---

# Teach

The user wants to learn something, over several sessions. If they passed a topic, that is what they want to learn now. Read the process and "Talking to a beginner" in [SETTINGS.md](../setup-tapeloop/SETTINGS.md), and call `tt_status`: the user's own project is the best source of examples.

## The workspace: `learning/`

At the project root (or the current directory outside a project). Create each part when it is first needed.

- `learning/MISSION.md`: **why** the user is learning this. Every lesson traces back to it. Format: [MISSION-FORMAT.md](MISSION-FORMAT.md).
- `learning/RESOURCES.md`: trusted sources and communities, each annotated. Format: [RESOURCES-FORMAT.md](RESOURCES-FORMAT.md).
- `learning/lessons/NNNN-<slug>.html`: the lessons, numbered from `0001`.
- `learning/reference/*.html`: compressed references (a Verilog cheat sheet, the cocotb calls this project uses, the pinout) for quick review.
- `learning/learning-records/NNNN-<slug>.md`: what the user has shown they understand, like ADRs for learning. Format: [LEARNING-RECORD-FORMAT.md](LEARNING-RECORD-FORMAT.md).
- `learning/GLOSSARY.md`: the terms the user has learned, in the project's language. Format: [GLOSSARY-FORMAT.md](GLOSSARY-FORMAT.md).
- `learning/assets/`: shared parts of lessons: one stylesheet every lesson links, quiz widgets, diagram helpers.
- `learning/NOTES.md`: how the user likes to be taught, and your working notes.

## The mission first

If `MISSION.md` is missing or vague, ask the user why they want to learn this, with the `question` tool, before any lesson: "tape out my first design on the next shuttle", "understand why my harden failed timing", "design the analog front end for my sensor". Confirm before changing a mission.

## Knowledge: fetched, never recalled

Facts come from sources fetched in this session, never from memory. Until `RESOURCES.md` holds good sources for the topic, finding them is the job: load the research skill (`skill:research`) for each fact a lesson needs. Primary sources first: tinytapeout.com's guides and spec pages, the template's own files, the tool's manual (cocotb, Icarus Verilog, Verilator, Yosys, LibreLane, OpenROAD, Magic, ngspice, xschem), the PDK's documentation. Every claim in a lesson links its source.

## Lessons

A lesson is one self-contained HTML file that teaches **one** tightly scoped thing tied to the mission, and gives the user one concrete win. Short: working memory is small.

- Beautiful and readable, like a well-set book page: it will be reviewed later. Link the shared stylesheet in `assets/`; build from the components already there, and add a component when a second lesson could use it.
- Examples come from the user's project: their top module, their tests, their spec's names, their last harden's summary. A lesson about counters reads their counter.
- Links to earlier lessons and references; one recommended primary source to read or watch; a reminder that they can ask you anything.
- Open it for the user (`open` on macOS, `xdg-open` on Linux) and give the path.

## Practice

Knowledge needs easy reading; skills need effortful recall. Practice is a tight feedback loop:

- Quizzes in the lesson, answered from memory. Every option of a question has the same length and form; vary where the right one sits.
- Exercises with the real tools: read a waveform with `tt_wave`, predict a test's result before running it, find a warning's cause in a harden summary. Practice runs of tests use `tt_test` with `tests`, which records no stage, and the project's design files are left as they were unless the user wants to keep a change.
- Space and mix topics across sessions: come back to an earlier idea in a new setting.

## What to teach next

Read the learning records, then teach the next thing the mission needs that is just within reach: challenging, not overwhelming. Write a learning record when the user shows real understanding, says what they already know, corrects a misconception, or the mission shifts. Covering a topic is not learning it.

## Wisdom

For judgement that comes from practice, give your best answer, then point to a community where people who build chips answer: the Tiny Tapeout community the site links (fetch the link from tinytapeout.com, do not recall it). Respect a user who prefers not to join one, and note it in `NOTES.md`.

Lessons explain how designs and tools work; they never promise how the user's chip will behave in silicon.
