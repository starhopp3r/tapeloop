---
name: improve-rtl-architecture
description: "Find where the RTL's module structure makes changes or tests hard, propose restructurings in module-design's terms, then settle the chosen one by interview. Light: up to three candidates in the reply. Full: an HTML report."
disable-model-invocation: true
license: MIT
metadata:
  upstream-repository: https://github.com/mattpocock/skills
  upstream-skill: improve-codebase-architecture
  upstream-commit: e4d08bbd9e963d9c2ffabefe892a6b2e7f3d1ed1
---

# Improve the RTL's architecture

Find where the design's modules get in the way, and propose restructurings that give a module a **narrow interface**: more behaviour behind fewer ports and one protocol, so a change stays inside one module and tests drive it through its ports. This skill proposes and settles a direction; it changes no RTL.

## 1. Start

1. Read the settings and the process as [SETTINGS.md](../setup-tapeloop/SETTINGS.md) says. Call `tt_status`: if rtl-test is failing, say that the tests must pass before and after a restructuring, and suggest fixing them first.
2. Read `docs/spec.md`, and in full process `GLOSSARY.md` and the ADRs: decisions there are not reopened unless the friction is real.
3. Load the module-design skill (`skill:module-design`) and use its terms exactly: module, interface, implementation, narrow and wide interface, wrapper and core, the DUT, the flatten test. Do not drift into "block", "component" or "unit".

## 2. Decide where to look

If the user named a module or a pain point, start there. Otherwise find the hot spots: `git log --oneline --stat -30 -- src test` shows the files that keep changing together, and those get looked at first. If the changes are scattered, widen the net.

## 3. Walk the RTL

For a design of one or two RTL files, read them yourself. When the RTL is spread over more modules, start one `researcher` sub-agent with the `subagent` tool, so the walk does not fill this context; its sources are the project's own files, not the web. The task names the hot spots and asks it to read `src/` and `test/` and report, with `file:line` for each point:

- where understanding one behaviour means reading many small modules;
- modules with a wide interface: ports that expose internal registers, several protocols on one module;
- a wrapper that holds core logic, or a top module doing everything;
- the same logic written more than once (counters, synchronisers, edge detectors);
- behaviours the tests cannot reach through the ports in a reasonable number of cycles, or tests that read internal signals;
- for each suspect module, the flatten test: would flattening it into its instantiating modules spread complexity, or change nothing?

If you walk it yourself, use the same list.

## 4. Candidates

From the report and your own reading of the cited lines, write candidates. Each has: the files; the problem in one sentence; the restructuring in plain words; what it buys (a change stays in one module, one interface to test, easy to instantiate); how the tests change; and a strength: **Strong**, **Worth exploring** or **Speculative**. Name modules by the spec's terms (the glossary's in full process). A candidate against an ADR is listed only when the friction is worth reopening it, and says so. Propose no ports yet.

- **Light**: at most three candidates, in the reply, strongest first, with a one-line recommendation.
- **Full**: write the report described in [HTML-REPORT.md](HTML-REPORT.md) to `$TMPDIR/rtl-architecture-<timestamp>.html`, open it (`open` on macOS, `xdg-open` on Linux) and give its full path.

Then ask with the `question` tool which candidate to explore, recommending the strongest.

## 5. Settle the chosen one

Load the grilling skill (`skill:grilling`) and settle, with the user: the new module's ports and protocol, what moves behind them, its reset values, which module the tests drive as the DUT, and which existing tests survive unchanged (the ones through the top module's pins should). To compare interface shapes, use module-design's design-it-twice: its alternatives are drafted by `designer` sub-agents in parallel.

In full process load the domain-modeling skill (`skill:domain-modeling`): a new module named for a concept not in `GLOSSARY.md` gets an entry; if the user rejects a candidate for a lasting reason, offer an ADR so later reviews do not suggest it again.

## 6. Leave

The decision goes into the spec's "Decisions and assumptions" (light) or an ADR (full), with the candidate's problem and the agreed interface. Building it is later work: `/to-tickets` and `/implement`, test-first, with the tests through the pins passing before and after. Report what was read and proposed; a restructuring is judged by the tests and a harden, not by this review.
