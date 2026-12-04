---
name: wait-what
description: "Stop: that last message did not land. Re-pitch it with a little context, in Simplified Technical English, with the project's own names."
disable-model-invocation: true
license: MIT
metadata:
  upstream-repository: https://github.com/mattpocock/skills
  upstream-skill: wait-what
  upstream-commit: e4d08bbd9e963d9c2ffabefe892a6b2e7f3d1ed1
---

# Wait, what?

The user did not follow your last message. Re-pitch it. Change nothing else: no tool runs that change files, no new decisions.

1. Read the process as [SETTINGS.md](../setup-tapeloop/SETTINGS.md) says, and take the names from the project: in light process the Pinout and Interface sections of `docs/spec.md`; in full process `GLOSSARY.md`. One name for one thing, every time.
2. If the last message stated a result (a test passed, a harden met timing), check it against `tt_status` first, and say where its evidence is or that there is none.
3. Re-pitch:
   - Open with one or two sentences of context: where the work stands and what the last message was about.
   - Write in ASD-STE100 Simplified Technical English: short sentences, one idea in each, active voice, one meaning for each word.
   - Explain each chip term in a few words the first time it appears ("the DUT, the module the testbench drives").
   - Keep every number, pin and agreed value exactly as it was.
4. If the last message asked the user something, ask it again at the end, with the `question` tool, in the words of the re-pitch.
