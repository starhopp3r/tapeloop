# 0007. Guard the model's edits and shell commands, and add TapeLoop's prompt through Pi's prompt sections

- Status: Accepted (2026-11-24, with the owner's decisions below)
- Date: 2026-11-24

## Context

CLAUDE.md: Pi has no permission system; nothing TapeLoop runs is destructive outside the project; TapeLoop never pushes without confirmation, every time. The guard follow-ups in CLAUDE.md ask for the agent's own shell to be gated for gh writes and `git push`, and for a decision on the launcher variables that reach child processes. The brief for this session also asked for protected paths per template, evidence integrity, fail-closed non-interactive modes with one allow-list, invariant reports, a check on claims, a domain prompt, and docs that say what this does not protect against.

Facts from Pi 1.6.0 (`node_modules/@earendil-works/pi-coding-agent`):

1. **`tool_call` can block** a call before it runs, with a reason the model sees; `tool_result` can add to the result (Pi `docs/extensions.md`, "tool_call", "tool_result"). A blocked call skips execution. The examples `permission-gate.ts` and `protected-paths.ts` do this with regular expressions and block when `!ctx.hasUI`.
2. **`ctx.hasUI`** is true in TUI and RPC modes and false in print and JSON modes; dialogs in RPC go to the client ("Mode Behavior").
3. **Prompt sections.** `before_agent_start` exposes `systemPromptOptions.sections`, "custom XML-wrapped sections keyed by tag name". Pi's docs: "Prefer changing `sections` … Pi diffs the resulting prompt sections against what the model already has and appends one system message patching only the changed sections. Returning `systemPrompt` … replaces the whole prompt" (`docs/extensions.md`, "before_agent_start"; the example is `prompt-customizer.ts`). `APPEND_SYSTEM.md` and `--append-system-prompt` are the user's, not an extension's.
4. **Spawn hooks.** `createBashToolDefinition(cwd, { spawnHook })` lets a tool registered under the name `bash` change the command's environment; a tool under a built-in name replaces it and inherits its renderer (`docs/extensions.md`, "Remote Execution", "Overriding Built-in Tools"; example `bash-spawn-hook.ts`). Pi builds its own bash tool with the `shellCommandPrefix` and `shellPath` settings (`dist/core/agent-session.js`), which an override must pass on.
5. **Pi reads `PI_TELEMETRY` and `PI_SKIP_VERSION_CHECK` while it runs** (telemetry and provider attribution headers; the version check at interactive start), so the launcher cannot remove them from its own process after start-up (ADR 0001, facts 6 and 7; `docs/environment-variables.md`).
6. **`agent_before_settle`** "is the final actionable boundary: it can append session entries and request one continuation"; a `custom_message` entry reaches the model and can be displayed (`docs/extensions.md`).
7. **`user_bash`** (`!` commands) can be intercepted, but only by replacing Pi's local shell backend or the result.

## Options

**Where the protected-path list lives.** In the guard's code, or as registry data per template. A new template must stay a data-only change (CLAUDE.md), and the paths come from template files, so: registry data (`protected`), checked against the fixtures.

**How to read shell commands.** Regular expressions over the whole string, as Pi's examples do, or a small parser. Regular expressions miss `cd /etc && rm passwd`, quoting, subshells and wrappers, and flag `echo "rm -rf"`. Chosen: a small parser that follows the nesting it can see and marks everything it cannot expand as unknown, so deletes and writes at unknown paths ask.

**Deny-list or allow-list for gh.** gh has many write commands; a deny-list misses new ones. Chosen: a read-only list; every other gh command asks.

**What happens without a UI.** Allow, block, or block unless allowed. CLAUDE.md requires confirmation every time for pushes, so: block, unless the run names the action with `--tapeloop-allow`. One flag, per run, nothing by default, never covering what is blocked outright.

**Detecting tampering with evidence.** A signature in `state.json` (the key would be readable by the same user account), or an in-process copy. Chosen: the guard copies `state.json` before each of the agent's shell commands and puts it back when the command changed it while no TapeLoop tool was recording. Changes to `runs/` and `ci/` are reported, not undone.

**The launcher variables in child processes.** Leave them (harmless privacy defaults, but a `pi` the agent runs then ignores the user's own telemetry choice and update checks), scrub them (the user's own values would be lost too), or restore the user's values. Chosen: restore. The launcher records the user's values in the process (`recordLaunchEnv`, not another environment variable, which would leak in turn); the guard's bash spawn hook and TapeLoop's tool environment apply them (`childEnv`).

**Invariants.** A second checker in the guard, or the project model's. Chosen: the project model's (`projectInvariants` in `packages/shared/src/project/design.ts`), which the rtl stage's check now also uses for the source and port rules. It needed the template's port list, now registry data (`ports`).

**Claims.** Block replies (not possible: replies are not tool calls) or correct them afterwards. Chosen: a keyword check at `agent_before_settle` that appends a visible correction and asks for one continuation.

## Decision

`extensions/guard` gates `edit`, `write` and `bash` on `tool_call`, with rules from the registry plus TapeLoop's evidence rule and the command gate in `packages/shared/src/guard/`; asks with `ctx.ui.confirm`; blocks every ask without a UI unless `--tapeloop-allow` names it; restores `state.json` after a shell command that changed it; reports the project model's invariants after edits to `src/` and `info.yaml`; corrects unbacked claims at `agent_before_settle`; restores the user's `PI_TELEMETRY` and `PI_SKIP_VERSION_CHECK` in the agent's shell through a bash spawn hook (only under the launcher); and adds TapeLoop's domain prompt as the `tapeloop` and `tapeloop_project` sections of Pi's prompt. `docs/security.md` says what it protects against and what it does not. The guard is a safety net against the model's mistakes, not a security boundary.

## Consequences

- The guard overrides Pi's bash tool under the launcher. If Pi changes how it builds that tool (new settings beyond `shellCommandPrefix` and `shellPath`), the override must follow; the pi-upgrade-gate test that reads the agent's environment covers the spawn hook.
- The rtl stage now also fails on a wrong port list or a used module in an unlisted file. Projects that passed before can show rtl in progress.
- The domain prompt's fixed part is about 500 words, leaving about 100 for the skills session's list before the 600-word limit (`SKILLS` in `prompt.ts`; a test enforces the limit).
- The claim check reads English by pattern. Paraphrased claims are missed; see the amendment below for how it avoids false corrections.
- Every gap in `docs/security.md`, "What the guard cannot stop", stays open by design.

## Owner's decisions (2026-11-24)

1. **Block or ask:** accepted as proposed. Workflows ask; the `tt/` checkout and generated output are blocked; deleting generated output is allowed as cleaning.
2. **Temporary directories:** writes to `$TMPDIR`, `/tmp` and `/var/tmp` are allowed. CLAUDE.md's rule on writing outside the project now names them alongside `~/.tapeloop/tools`.
3. **RTL rules in the prompt:** accepted. The fixed prompt labels them as general synthesis practice, separate from the rules that come from the templates.
4. **Accepted as built:** restoring the user's own `PI_TELEMETRY` and `PI_SKIP_VERSION_CHECK` in child processes; the protected-path rules beyond the brief (`config-json` keys, `metal5`, writes inside `.git/`); and the rtl stage failing on a wrong port list.
5. Recorded in CLAUDE.md.

## Amendments

### 2026-11-24: the claim check reads assertions only

The owner's live check with a real model passed on tool choice, the workflow guard and readiness, and found one defect: a reply listing next steps ("Push the final revision and verify that Tiny Tapeout CI passes, including precheck and the viewer.") was corrected as if it claimed precheck and the viewer had passed. The old check looked for a stage name and a pass word anywhere in a sentence.

Decided by the owner, and built:

- The check fires only when a reply asserts that a stage passed, states a timing or area figure as a result, or says the project is ready. The stage must be the subject of its clause (at most four words before it) and the verb must report a result. Imperatives, items under a next-steps lead-in, questions, negations, future, modal and conditional wording, "verify/ensure/confirm that", and quoted text never count.
- When it cannot tell, it stays silent.
- **Two strengths.** A definite claim (past or perfect tense, "is clean", "now pass", a figure, readiness) that the evidence does not back gets the correction and one continuation. A borderline claim (a bare present tense, "the tests pass", which can describe expected behaviour) gets a visible note through the same `agent_before_settle` entry with `continue: false`: the user sees it and the model has it in context on the next turn, but no extra turn is forced. Pi's `agent_before_settle` supports appending entries without a continuation (`docs/extensions.md`), so no other mechanism was needed.
- The live check's sentence, in a next-steps reply, is a regression test, with 25 sentences that must not fire and 14 that must (`packages/tapeloop-pack/test/guard.test.ts`).

### 2026-11-24: the guard asks before every commit

The owner decided (ADR 0008, Amendments, second revision) that a commit is confirmed in one place, the guard, and that the dialog shows what will be committed. Before, `/implement` asked with the `question` tool and the guard let commits through; a skill that forgot to ask committed silently, as the first live run did.

- **`git-commit`** is a new command-gate action. Every `git commit` the agent's shell runs asks, except `--dry-run`; `--amend` stays under `git-history`. Like the other gates it fails closed in print and JSON modes and can be named in `--tapeloop-allow`.
- **The dialog lists the files** the commit would take, read from git before the command runs (`packages/shared/src/guard/commit.ts`): the staged files, plus what each `git add` earlier in the same command would stage (`git add --dry-run`, which does not touch the index), the tracked changes of `-a`, or only the named paths (`--only`, git's default, or `--include`). The analyser records each `git add` and `git commit` with the directory it runs in, after `cd`, `-C` and the wrappers it already unwraps. Where the list cannot be known (a computed argument, `git add -p`, a directory git cannot read), the dialog says so instead of guessing.
- **Skills no longer ask.** `/implement` shows the summary of changed files and commits; the guard's dialog is the one confirmation.
- The guard still reads only what it can parse: a commit made by a script or another language is not seen (docs/security.md, "What the guard cannot stop").

### 2026-11-24: merges ask as commits, and the guard's sub-agent mode (ADR 0009)

The sub-agent design (ADR 0009) integrates each sub-agent's work with a squash merge and one commit, and needs a sub-agent's guard to know what it may not do.

- **Merges are commits.** `git merge`, `cherry-pick`, `revert`, `am` and `pull` made commits with no dialog: the analyser let them through (`commands.ts`, before this amendment). They now ask as `git-commit`, except the forms that commit nothing (`merge --squash`, `--no-commit`, `--ff-only`; `cherry-pick` and `revert -n`; `--abort`, `--quit`, `--skip`). The dialog lists the files from git before the command runs (`commit.ts`): `HEAD...<branch>` for a merge, each commit's files for a cherry-pick (a revert's with added and deleted swapped), the staged files for `--continue`; a pull or `am` says the list cannot be known. A staging merge earlier in the same command adds its files to a later `git commit`'s list.
- **Sub-agent mode** (`TAPELOOP_SUBAGENT`): the tools only the parent runs are blocked; the allow-list grants a sub-agent `git-commit` at most, and only an editing role; a working copy under `<main>/.tapeloop/worktrees/` gets the main project as `mainProject`, and any write or delete landing there is blocked (`working-copy`) with the main project's matching rule named; read-only roles get `readOnly`, which blocks project writes and deletes and every git command that does not only read.
- **Symbolic links.** Paths were already resolved through existing links before matching (`resolveReal` in `targets.ts`). A test now covers the case ADR 0009 creates: `tt/` linked into a working copy is blocked as `tt-tools` from the main session and as `working-copy` naming `tt-tools` from a sub-agent.
- The gaps in `docs/security.md` apply unchanged; read-only roles are documented as resting on them.

### 2026-11-25: allow commits or GitHub writes for the rest of a run

Batch B's `implement-spec` and `triage` can ask the same kind of confirmation several times in one run (a commit per checklist item, a `gh` write per issue). The owner decided (ADR 0008, Amendments, 2026-11-25, third revision):

- A dialog whose findings are all `git-commit`, or all `gh-write`, offers three choices: Allow, "Allow commits (GitHub writes) for the rest of this run", and Block. Any other dialog, including one that mixes a commit with a push, stays yes/no.
- The choice ends with the run: the guard clears it on `agent_start` and `agent_settled`, and on `session_start`. Each action it lets through is reported with a notice.
- It never covers `git-push`, `git-force-push` or any other id, nor a protected path. A repository visibility change through the shell is a `gh-write` (`gh repo edit --visibility`, or a `gh api` call that sets `visibility` or `private`): it always gets the yes/no dialog and is never let through under the choice (`changesVisibility`).
- It is offered only in the TUI and RPC (`ctx.mode`); print and JSON modes have no dialog and keep the allow-list as the only grant. Sub-agents run in JSON mode and are unaffected.
- `docs/security.md` describes it. Tests: the three choices, no second dialog in the same run, a push still asked yes/no, the next run asking again, and the GitHub-write wording.

### 2026-11-26: the managed directory is ~/.tapeloop/toolchain

TapeLoop's tool directory moved from `~/.tapeloop/tools` to `~/.tapeloop/toolchain` (ADR 0004, Amendments, 2026-11-26), so that is now the managed directory where writes and deletes outside the project are allowed. `~/.tapeloop/tools` is no longer one: after the move it does not exist, and while it is left in place for a reason doctor reports, the agent's writes there ask.

### 2026-11-27: protected keys an earlier template commit used

The ihp template's commit `1b6c4c79` (2026-11-25) renamed five of the keys below "DO NOT CHANGE ANYTHING BELOW THIS POINT" in `src/config.json` to LibreLane's current names (`FP_IO_HLENGTH` to `IO_PIN_H_LENGTH`, `FP_IO_VLENGTH` to `IO_PIN_V_LENGTH`, and `FP_PDN_VPITCH`, `FP_PDN_VWIDTH` and `FP_PDN_MULTILAYER` to the same names without `FP_`), and TapeLoop re-pinned to it on 2026-11-27. The `config-json` rule's `keys` still match the template's current file exactly, as `templates.test.ts` checks. A new registry field, `formerKeys`, lists the names an earlier pin used for the same settings. Projects created from `4b1204ab` still have those names, and the guard asks for a change to either list. A name may not be in both, and none of the former names may appear in the template's current file.


### 2026-12-03: gaps left by the audit's guard fixes (audit review)

The review of pull request #27 compared the guard's decisions before and after it on the same commands. Its four fixes changed only what they meant to, except two gaps:
- **`n>&file`.** The fix for `>&file` covered it only without a descriptor number. Bash writes the file for `1>&file` too (zsh for any number; bash refuses others), so `echo x 1>& /etc/hosts` was still allowed. Now any `>&` whose target is not a descriptor (`2`, `-`, or `2-` to move one) is a write.
- **Deleting a link.** Following links whose target does not exist yet made a link in the home directory that points into the project count as inside, so `rm ~/link` was allowed although it deletes the link, outside the project (a live link already was). A delete of a link is now judged where the link is as well as where it points; the stricter answer wins, so this only ever asks more.

- **A link before `..` (found on the same day, in a wider probe).** The shell's paths were resolved as text first, so `touch link/../x`, with `link` a directory link in the project pointing outside it, counted as `x` in the project; the system follows the link first and writes beside its target. A shell command's path is now resolved one component at a time, links followed where they stand (`physicalPath` in `targets.ts`). Pi's `edit` and `write` tools resolve `..` as text before writing, so their paths are judged as text, as before.

Tests in `packages/shared/test/guard.test.ts`, including a table of every form the review tried (each redirection operator and descriptor, quoting, variables, compound commands, the programs that write, evidence, and links), each with the decision it must get; `docs/security.md` says all three.
