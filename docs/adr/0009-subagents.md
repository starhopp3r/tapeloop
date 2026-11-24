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
