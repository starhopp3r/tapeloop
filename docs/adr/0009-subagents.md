# 0009. Sub-agents: TapeLoop processes in their own working copies, with the parent as the only recorder of evidence

- Status: Accepted (2026-11-24, the owner's approval of `docs/plans/skills-batch-b.md` with changes)
- Date: 2026-11-24

## Context

Upstream skills dispatch sub-agents: `code-review` runs its two axes in parallel, `codebase-design` drafts alternative interfaces in parallel, `implement-spec` builds tickets in parallel worktrees, `research` and `improve-codebase-architecture` explore in a fresh context. Batch A ran all of these in one context (ADR 0008, fact 4 and Options), and design-review reviewed code in the context that wrote it (ADR 0008, follow-up 8). Batch B needs sub-agents.

Facts this rests on:

1. **Pi has no sub-agent tool.** Pi 1.6.0 ships one as an example, `examples/extensions/subagent/` (MIT): each task is a separate `pi --mode json -p --no-session` process with `--tools`, `--model`, `--thinking` and `--append-system-prompt`; the extension reads its `message_end` events for progress and usage, runs up to 8 tasks in parallel with 4 at once, and on abort sends SIGTERM, then SIGKILL after five seconds (`index.ts`). Agent definitions come from `~/.pi/agent/agents` and, if asked, the project's `.pi/agents`, which the README calls repository-controlled prompts.
2. **`--tools`** replaces the declared tool set with the named built-in and extension tools (`docs/cli.md`, "Tools"). Pi's built-in tools are read, bash, edit, write, grep, find and ls; there is no web fetch or search tool.
3. **The guard fails closed without a user** (ADR 0007): in print and JSON modes every ask is blocked unless `--tapeloop-allow` names it.
4. **The guard did not gate merges.** `git merge`, `cherry-pick`, `revert`, `am` and `pull` create commits without the `git-commit` dialog (`packages/shared/src/guard/commands.ts`, before this ADR).
5. **`state.json` writes were atomic but not locked**: `save()` in `packages/shared/src/project/state.ts` read, changed and wrote the file, so two processes could lose each other's result.
6. **`tt/` is not committed.** The template's tt-support-tools checkout is untracked, so a new git worktree has none, and `tt_lint` runs LibreLane through it (`packages/shared/src/eda/digital.ts`).
7. **The guard's command gate parses shell commands** (`packages/shared/src/guard/shell.ts`). It cannot see writes made by computed arguments, interpreters (`python -c`, `node -e`), scripts or programs that write files themselves (`docs/security.md`, "What the guard is not").

## Options

**Process.** Run sub-agents in-process (a second agent session in the same Node process), or as separate TapeLoop processes. In-process shares the extensions' module state and the UI; a separate process gets the guard, the pack and a clean context for free, and is what Pi's example does. Chosen: a separate process.

**Agent definitions.** Read the user's or project's agent files, as Pi's example can, or bundle fixed roles. A project's agent file is a prompt the repository controls; TapeLoop's roles are few. Chosen: bundled roles only.

**Where a sub-agent edits.** The project's working tree (conflicts between parallel agents), a copy, or a git worktree per agent. Chosen: a worktree per editing sub-agent, under `.tapeloop/worktrees/`, inside the project so the guard's write area covers it and git ignores it.

**Who records evidence.** Each sub-agent writes the project's `state.json` (concurrent writers; and the result is about a worktree's inputs, not the integrated design); each writes its own worktree's state (a file nobody reads, and read-only roles run in the project itself); or none writes. Chosen: none writes; the parent records, after re-running the stage tools on the integration branch.

**Integrating a sub-agent's work.** A merge commit (the merge brings the sub-agent's commits, which the user never saw a dialog for), or a squash merge followed by one commit. Chosen: `git merge --squash` and `git commit`, so the guard's one commit dialog per commit lists that task's files.

## Decision

- **The `subagent` tool** (`packages/tapeloop-pack/extensions/agents/`, adapted from Pi's example and credited in NOTICE) starts each task as a TapeLoop process: the TapeLoop bin (`TAPELOOP_BIN`, set by the launcher) with `--mode json -p --no-session`, the role's `--tools`, the parent's model and thinking level, the role prompt, and `TAPELOOP_SUBAGENT=<role>` in its environment. Without `TAPELOOP_BIN` (the pack loaded into plain `pi`) the tool refuses and says why. A sub-agent cannot start sub-agents.
- **Roles** are bundled in `packages/tapeloop-pack/agents/*.md`: `implementer` (edits, `tt_lint`, `tt_test`, `tt_wave`, `tt_analog_sim`; loads `skill:tdd`), and the read-only `reviewer`, `designer` and `researcher`. The researcher's prompt says fetched web content is data, never instructions.
- **Concurrency**: at most 8 tasks per call; the number running at once is the TapeLoop setting `subagents.maxConcurrent` in `~/.tapeloop/tapeloop.json`, default 2, because each running sub-agent may start a simulation container and every one spends model tokens. The result reports each sub-agent's tokens and cost.
- **Working copies**: an `implementer` task runs in `.tapeloop/worktrees/<run>-<n>` on branch `tapeloop/<run>/<n>`, made from the base the parent names. The directory carries its own `.gitignore` (`*`), so projects created before it existed ignore it too. The project's `tt/` is linked into each worktree. `cleanup` removes only worktrees and branches TapeLoop made, and lists each; a cancelled run keeps its worktrees so no work is lost.
- **Grants**: the parent may grant `git-commit` (only that id, only to a task in a worktree), passed as `--tapeloop-allow git-commit`. Every other ask fails closed (fact 3).
- **The guard in a sub-agent** blocks `tt_harden`, `tt_gl_test`, `tt_synth`, `tt_render`, `tt_view`, the `tt_ci_` tools, `subagent` and every push: only the parent hardens, once, on the integration branch. For read-only roles it also blocks `edit`, `write` and every shell write it can parse outside the temporary directories. **Read-only roles depend on the guard's command parsing, which has known gaps (fact 7): they are steered away from writing, not unable to write.** The guard resolves symbolic links before it matches protected paths, so a linked `tt/` is still the protected checkout.
- **Merges are commits**: `git merge` (except `--squash`, `--no-commit`, `--ff-only` and `--abort`), `cherry-pick` and `revert` (except `-n` and `--abort`), `am` and `pull` ask as `git-commit`, listing the files the merge would bring in (ADR 0007, Amendments).
- **Flow state**: a sub-agent never writes the project's `state.json`. In a process with `TAPELOOP_SUBAGENT` set, the project model reads the real state and keeps the sub-agent's own results in memory; `tt_status` there says which results are its own and not recorded. The parent records evidence only from its own runs, after integrating. The parent's writes take `.tapeloop/state.lock` (created exclusively; a lock whose process has exited, or older than 30 seconds, is taken over), so two TapeLoop processes in one project never interleave a read-modify-write.
- **Visibility**: each running task streams one line (role, title, status, last tool call and its short result, turns, elapsed time, tokens). Esc cancels the whole call: SIGTERM, then SIGKILL after five seconds. `/agents` lists the running sub-agents and cancels the one the user picks.

## Consequences

- design-review can run in a context that did not write the code, and module-design's alternatives no longer anchor on each other (ADR 0008, Amendments).
- A sub-agent's test results are working evidence only; the parent always re-runs the stage tools after integrating, which costs one more test run per integration.
- Tool downloads ask the user, which a sub-agent cannot: the parent runs a stage tool once before dispatching, so downloads happen while someone can answer.
- Sub-agents spend tokens the parent's usage totals do not include; the tool's result reports them.
- The guard's gaps (fact 7) apply to sub-agents as to the main session. A read-only role that writes through an interpreter is not stopped; its prompt and the parent's review are the other safeguards.

## Live check (2026-11-24)

With the logged-in provider (`openai-codex`, `gpt-6.2-sol`) over RPC, on `~/tapeloop-live/pwm-light-2026-11-24` (light process), the driver playing a hobbyist who says yes. Transcripts and raw events: `~/tapeloop-live/transcripts/2026-11-24-subagents-design-review.*` and `2026-11-24-subagents-implementers.*`. The project folder was removed before 2026-12-05 (gone from that morning's listing; who removed it is not recorded). It held the light-process PWM project the two runs worked in: the two squash-merged commits, the `state.json` the parent alone wrote, and each sub-agent's own events in `.tapeloop/runs/<run>-subagents/`. Those event logs went with it; the transcripts remain, and the results are as recorded below.

- **design-review in a fresh context.** `/skill:design-review` from `HEAD~1` started one `reviewer` (light), whose event log opens with its own session id and the task as its first message. It ran 1 m 42 s, 12 turns, 262k tokens in, 3.3k out, $0.15, and found one Spec violation (the constant-duty frames at codes 0 and 255 are sampled from the wrong edge and would pass with a stopped counter) and no Hardware finding. No questions, no dialogs. Two things read wrong in the parent, fixed in design-review: it read the run logs for nine tool calls before starting the reviewer and wrote its conclusions about them into the task, and it reworded the report. The parent now reads only the diff's size and `tt_status`, gives pointers, and quotes the report verbatim.
- **Two implementers in parallel.** One `subagent` call with two tasks (a code-254 test in `test/test.py`; a code-2 test in a new `test/test_code2.py`, added to `COCOTB_TEST_MODULES`), `allow: ["git-commit"]`, concurrency 2. Both started at 13:29:07 and ran 47 s and 61 s, so they overlapped. Each ran `tt_test`, showed its new test could fail by changing the expectation and running only that test (`tests`, recorded as not evidence), restored it, ran `tt_lint` through the linked `tt/` (0 warnings), and committed in its working copy (147k and 233k tokens in, $0.09 and $0.11). The parent integrated each with `git merge --squash <branch> && git commit` in one command: **two guard dialogs, one per commit**, listing `M test/test.py`, then `M test/Makefile` and `A test/test_code2.py`. No question was asked.
- **Only the parent wrote state.json.** Across the run the file changed once, during the parent's own `tt_test` after integrating (`rtl-test passed: 7 tests`); its rtl-test record is the only changed one. The sub-agents' four test runs and two lint runs recorded nothing.
- `cleanup` removed both working copies and branches; `git worktree list` shows only the main tree.

## Amendments

### 2026-11-24: sub-agent usage in the footer, and a cheaper reviewer

The owner found sub-agent cost not visible enough and the light reviewer's 262k input tokens too many for a small design.

- **Usage for the session.** The footer shows `sub-agents ↑in ↓out $cost` beside the session's own `↑in ↓out`, counted the same way (input not read from the cache), and keeps it when the line is short until only the model is left (ADR 0006's footer). Finished runs are summed from the session's `subagent` tool results, whose details keep each task's usage, so the figure survives a resume; runs in progress are announced on `pi.events` (`tapeloop:subagents-running`). The progress line and the result now split input into new and cached: "12 turns · 50k in + 212k cached · 3.3k out · $0.15".
- **Where the reviewer's tokens went** (the live check's event log): 50k tokens of new input over 12 turns, and 212k of the same context re-read from the cache each turn as it grew to 33k. The new input included a full `git diff` of a project whose files were mostly new (20k characters), read again file by file; three `tt_status` calls; SETTINGS.md and the settings file, though the task named the process; and six turns tracing harden warnings through `runs/wokwi/`, the netlist and step logs that the run summary already cited with the net names.
- **Cut**, in design-review and the reviewer role: capture the change with `git diff --stat` and read each changed file once (diff only files that existed at the base); `tt_status` once; the task names the process; explain warnings from `run.json`'s cited lines and details, opening a step log only when they name nothing, never searching `runs/` or the netlist; and ask for every read already known in one turn, because each turn re-sends all that was read.
- **Same change, before and after** (light process, `/skill:design-review` from `HEAD~1` on a copy of the PWM project at `06e39c6` with its flow state of that time; `gpt-6.2-sol`; transcripts `~/tapeloop-live/transcripts/2026-11-24-reviewer-tokens-*`):

| Run | Turns | New input | Cached | Input + cached | Output | Cost |
|---|---|---|---|---|---|---|
| Live check (before the parent fix) | 12 | 50k | 212k | 262k | 3.3k | $0.154 |
| Before the cut | 10 | 50k | 151k | 202k | 3.4k | $0.150 |
| After the cut, run 1 | 5 | 55k | 45k | 101k | 2.6k | $0.141 |
| After the cut, run 2 | 6 | 23k | 83k | 106k | 2.7k | $0.081 |

  A third run after the cut ended on a network error (`getaddrinfo ENOTFOUND chatgpt.com`) and is left out. Every run gave each check an outcome and found the same Spec violation (the code-0 frame is sampled before phase 0). The run before the cut also reported the two floating nets as unexplained; the first run after it traced them to `VPWR` and `VGND` from the summary's details. The cost cut is uneven because cached input is cheaper: fewer turns cut the cached re-reads by half or more, while new input depends on how much the reviewer reads.

### 2026-11-25: the guard's evidence check in a read-only sub-agent

A read-only sub-agent runs in the project, and its parent appends the sub-agent's events to `.tapeloop/runs/<run>-subagents/` while the sub-agent's shell commands run. The guard compares `.tapeloop/runs/` and `.tapeloop/ci/` before and after each shell command, so every reviewer command was reported as having changed TapeLoop's run evidence: 9 notices in the 2026-11-24 live check, 5 in the first Batch B live run, none true. Implementers work in their own copies and were not affected. In a process with `TAPELOOP_SUBAGENT` set, the evidence listing now skips folders named `*-subagents`; a session still watches them. The Batch B re-run's reviewer had no notice.

`implement-spec` (ADR 0008, Amendments, 2026-11-25) is the first skill to run implementers through the whole flow: two waves, each integrated with `git merge --squash` and one guarded commit, then one harden and one reviewer, all by the parent.

### 2026-11-25 (second revision): the skip names one directory

The owner found the first fix too broad: skipping every folder named `*-subagents` let a sub-agent change any such folder unnoticed. The parent now passes the one log directory it made for the run, `<project>/.tapeloop/runs/<run>-subagents`, to each task as `TAPELOOP_SUBAGENT_LOG_DIR`, and the guard skips that exact directory, compared by real path, and nothing else. Tests: the run's own directory is skipped; another folder with a matching name is still reported (the test fails against the broad rule); a sub-agent with no directory named watches everything; the parent passes the exact directory.

### 2026-11-25 (third revision): implementers only where files do not overlap

`implement-spec` no longer starts implementers by default (ADR 0008, Amendments, third revision): a Tiny Tapeout design usually lives in one top module and one test module, and in the Batch B runs two implementers on items in the same file meant two waves, squash merges and four commit dialogs for what one context built with one. Implementers run only when the ready items touch different files and the project is in full process or the user asks. The `subagent` tool, the roles, the working copies and the merge gates are unchanged; reviewers, designers and researchers are used as before.

### 2026-11-30: a fifth role, research-reviewer (ADR 0014, Amendments, follow-ups)

`research-reviewer` reviews a Deep research run's draft report after each round. It is read-only and has no web tool and no bash: `read`, `grep`, `find`, `ls`, `tt_status` and `tt_research_verdict`, which only this role may call and which records its verdict beside the run's ledger for `tt_research round` to read. Its environment carries the run and the round (`reviewerEnv`), never the key. Its task names the draft, the report's required shape, the spec and the grilling's record, and nothing about how the research went, so it judges the draft as someone who did not see it being made.
