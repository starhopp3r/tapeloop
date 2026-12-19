# Security and the guard

TapeLoop runs on Pi, and Pi has no permission system. The agent reads, writes and runs commands with your user account's permissions. Pi's own security page says it plainly: "Treat model-generated commands and code as untrusted", and "Watching the transcript, using project trust, and reviewing changes do not create a security boundary" (Pi `docs/security.md`, in the pinned Pi package).

TapeLoop adds a **guard** (`packages/tapeloop-pack/extensions/guard`). The guard is a **safety net against mistakes by the model. It is not a security boundary.** It reads the commands the model proposes and stops the risky ones it can recognise. A model that is trying to get around it, or a prompt injection in a file it reads, can get around it: through a Python one-liner, a script file, a computed command name and in other ways (see [What the guard cannot stop](#what-the-guard-cannot-stop)). If you need a boundary, run TapeLoop in a container or VM ([below](#running-tapeloop-in-a-container)).

ADR 0007 (`docs/adr/0007-guard.md`) records the decisions behind it.

## What the guard does

The guard sees every call to Pi's `edit`, `write` and `bash` tools before it runs (Pi's `tool_call` event), and every result after it (`tool_result`). TapeLoop's own `tt_` tools are TapeLoop's code and ask for themselves where they change something (ADR 0004, ADR 0005). The guard checks their inputs, like every other tool's, only for the Firecrawl key file ([below](#the-firecrawl-key-and-deep-research-adr-0014)). It does not see the commands you type yourself with `!`.

It does one of three things with a call:

- **lets it through**, which is what happens to ordinary work;
- **asks you** in a confirmation dialog, showing the command or file and the reason; if you decline, the model is told why;
- **blocks it**, with a message that names the rule and says why. Blocks never ask.

### Protected paths

Files a Tiny Tapeout project should not change casually. The rules are registry data (`protected` in `data/templates.json`), so a new template brings its own; `packages/shared/test/templates.test.ts` checks them against the template files. Each rule's message is the reason shown below in short; the full text is in the registry.

| Rule | Paths | Write | Delete | Why |
|---|---|---|---|---|
| `evidence` (all templates) | `.tapeloop/state.json`, `.tapeloop/runs/**`, `.tapeloop/ci/**` | block | block | The evidence that a stage passed. Only TapeLoop's tools write it. |
| `workflows` | `.github/workflows/**` | ask | ask | The template's GitHub Actions are the final check before submission. Some edits are invited by the template's own comments (the fpga trigger, the IHP PDK choice), so this asks rather than blocks. |
| `tt-tools` | `tt/**` | block | allowed | The tt-support-tools checkout. CI clones its own, so an edit only makes local results disagree with CI. `tapeloop doctor` can refresh it. |
| `harden-output` (digital) | `runs/**`, `tt_submission/**`, `src/user_config.json`, `src/config_merged.json` | block | allowed | Written by a harden; the next harden overwrites it, and a hand edit would pass off output no tool produced. Deleting it is cleaning. |
| `harden-output` (analog) | `runs/**`, `tt_submission/**`, `src/user_config.tcl` | block | allowed | Written by Tiny Tapeout's tools. |
| `test-output` | `test/results.xml`, `test/gate_level_netlist.v`, `test/sim_build/**` | block | allowed | `results.xml` is the evidence `tt_test` reads; the netlist is copied from the harden by `tt_gl_test`. |
| `config-json` (digital) | `src/config.json` | ask, only when a key below the template's "DO NOT CHANGE ANYTHING BELOW THIS POINT" line changes (on ihp also under the names the template used before 2026-11-25, which older projects still have) | ask | Those keys fit the design to the tile and power grid. The clock period, density, hold margins and linter settings above the line go through without asking. A shell write, whose new content the guard cannot see, asks. |
| `def-template` (analog) | `**/tt_analog_*.def` | block | allowed | Tiny Tapeout's DEF template: "Do not change the pin sizes or positions." |
| `analog-pins` (analog) | `**/<top_module>.mag` | ask, only when a port label or a power stripe under VGND, VDPWR or VAPWR is added, removed, moved or resized | allowed | The analog spec forbids moving or resizing pins; power pins are met4 stripes at least 1.2 µm wide spanning the cell. A shell write asks. |
| `metal5` (analog) | `**/*.mag` | block, only when the edit adds shapes on metal 5, via 4 or the MiM cap layers built on them | allowed | "You are not allowed to use the metal 5 layer in your design." Shell writes are not checked; `tt_analog_check` and precheck still catch metal 5 in the GDS. |
| `analog-export` (analog) | `gds/**`, `lef/**` | ask | allowed | Magic's export, which the GDS action packages. A hand edit can move pins, and the next export overwrites it. |

Writing inside `.git/` asks too, under `git-history`.

These rules apply to the `edit` and `write` tools, and to the shell commands whose targets the guard can read (redirections, `tee`, `cp`, `mv`, `rm`, `sed -i`, `find -delete` and others listed in `packages/shared/src/guard/commands.ts`).

The project owner accepted this block/ask split on 2026-11-24 (ADR 0007, Owner's decisions).

### Evidence integrity

The model must not be able to mark its own work as passed. The `edit` and `write` tools are blocked from `.tapeloop/state.json`, `.tapeloop/runs/` and `.tapeloop/ci/`, and so are shell commands whose writes or deletes the guard can read there, such as `echo … > .tapeloop/state.json`, `sed -i … .tapeloop/state.json`, `rm -rf .tapeloop/runs` or `rm .tapeloop/*`.

**What this cannot stop.** A shell command whose target the guard cannot read: `python3 -c "open('.tapeloop/state.json','w')…"`, a script file, a path built in a variable the guard cannot follow, `find .tapeloop -name state.json -delete` (a `find` with a name filter is judged by its starting directory only), or a process that is not the agent's shell.

**What is detected.** Before each of the agent's shell commands the guard keeps a copy of `.tapeloop/state.json` and a listing of `.tapeloop/runs/` and `.tapeloop/ci/`. After the command:

- if `state.json` changed while no TapeLoop tool was running or recording, the guard **puts its copy back**, tells the model the change is not evidence, notes it in the next turn's prompt and warns you;
- if files under `runs/` or `ci/` changed, the guard reports it to the model and to you. It cannot put them back.

**What is not detected.** Changes made between sessions, by another program, by your own `!` commands (which are yours to make), or while a TapeLoop tool is recording at the same time. `state.json` carries no signature: any key TapeLoop could keep is readable by the same user account the agent runs as, so a signature would only stop a careless edit, which the block above already stops. Every result in `state.json` also records the input fingerprint it was measured on and points at its log or CI run, so a forged result can be checked against its evidence by re-running the stage's tool or re-reading CI.

### The command gate

Before the agent's shell runs any of these, the guard asks you. Each has an id, used in messages and in the allow-list.

| Id | What |
|---|---|
| `git-commit` | `git commit` (not `--dry-run`; `--amend` is `git-history`), and the commands that commit by themselves: `git merge` (not `--squash`, `--no-commit`, `--ff-only` or `--abort`), `cherry-pick` and `revert` (not `-n` or `--abort`), `am`, `pull`, and `--continue` of any of them. For a merge the dialog lists what the branch changed since it left HEAD (`git diff HEAD...<branch>`), for a cherry-pick or revert each commit's files, for `--continue` what is staged; for `pull` and `am` it says the files cannot be listed before they run. `git merge --squash b && git commit` lists b's files for the commit. For `git commit`, The dialog lists the files the commit would take, with their status and the message, read from git before the command runs: the files already staged, the files each `git add` earlier in the same command would stage (`git add --dry-run`), the tracked changes `-a` takes, or only the paths the commit names. A computed argument, an interactive `git add -p` or a directory git cannot read is named in the dialog as a reason the list may be incomplete. This is TapeLoop's only commit confirmation: the skills commit and let the guard ask. |
| `git-push` | `git push` without force. AGENTS.md: never push without explicit confirmation, every time. |
| `git-force-push` | `git push` with `--force`, `-f`, `--force-with-lease`, `--force-if-includes`, `--mirror`, `--delete`, `--prune`, or a `+` or `:` refspec. |
| `git-history` | `commit --amend`, `rebase` (not `--abort`), `reset --hard/--soft/--keep/--merge`, `reset <commit>`, `filter-branch`, `filter-repo`, `replace`, `update-ref`, `reflog expire/delete`, `gc --prune`, `branch -D/-f/-M`, `tag -d/-f`, and writes inside `.git/`. |
| `git-clean` | `git clean -f`: untracked files have no copy in git. |
| `gh-write` | Every gh command not on the read-only list (`run list/view/watch/download`, `workflow list/view`, `repo view/list/clone`, `pr` and `issue` reads, `release list/view/download`, `auth status`, `search`, `browse`, `status`, and a few more in `commands.ts`). This covers `gh workflow run`, `gh run rerun`, `gh repo edit`, and `gh api` with a write method: `-X`/`--method` other than GET or HEAD, or, with no method given, `-f`, `-F`, `--field`, `--raw-field` or `--input`, which make gh send a POST. A `graphql` call counts as a write when a field holds a `mutation`. |
| `delete-outside` | Deleting or moving away files outside the project and `~/.tapeloop/toolchain`, deleting the project directory itself or a directory that holds it, or deleting at a path the guard cannot work out (`rm -rf $DIR`, `xargs rm`). |
| `write-outside` | Writing outside the project, `~/.tapeloop/toolchain` and the temporary directories (`$TMPDIR`, `/tmp`, `/var/tmp`), or at a path the guard cannot work out. Includes `git config --global`. |
| `sudo` | `sudo` and `doas`. The wrapped command is checked too. |
| `package-install` | Installing or removing software outside the project: `brew install`, `apt-get install`, `pip install` outside a virtual environment in the project or `~/.tapeloop/toolchain`, `npm -g`, `cargo install` and the like. TapeLoop never installs chip tools; `tapeloop doctor` shows the commands. |
| `docker-delete` | `docker rmi`, `docker image rm`, and `prune` of images, containers, volumes, networks or build cache. Docker's storage is where TapeLoop's images live (ADR 0004), but these commands can delete images TapeLoop did not create. |

"The project" is the Tiny Tapeout project at or above the working directory. Outside a project it is the working directory, unless that is your home directory or the file system root, in which case nothing counts as inside. Paths are resolved through symbolic links that exist when the command is checked, including a link whose target does not exist yet. In a shell command, a link is followed before a `..` that comes after it, as the system does: `link/../file` is beside the link's target, not beside the link. (Pi's own `edit` and `write` tools resolve `..` as text, and so does the guard for them.) Deleting a link is judged where the link is as well as where it points, because `rm` removes the link: a link in your home directory that points into the project asks before it is deleted. A redirection `>&file` or `1>&file` writes the file, as `>file` does; `>&2`, `>&-` and `>&2-` only duplicate, close or move a descriptor.

**How commands are read.** The guard parses the command (`packages/shared/src/guard/shell.ts`): lists (`;`, `&&`, `||`, `&`), pipes, subshells `( … )`, groups `{ …; }`, `$( … )`, backticks, `<( … )`, here-documents fed to a shell (`bash <<EOF`), `cd` and `pushd` (so `cd /etc && rm passwd` is outside), simple variable assignments (`D=/opt; rm -rf $D`), `~` and `$HOME`, loops and `case` branches. It unwraps `sudo`, `doas`, `env`, `nice`, `nohup`, `time`, `timeout`, `command`, `exec`, `stdbuf`, `ionice`, `caffeinate`, `xargs`, `watch`, `eval`, `bash -c`/`sh -c`/`zsh -c`, and `find -exec`. It follows `git -C <dir>` and `source <venv>/bin/activate`.

### Allowing commits or GitHub writes for the rest of a run

A dialog for a commit (`git-commit`) or a GitHub write (`gh-write`) alone has a third choice beside Allow and Block: **allow this kind of action for the rest of the run**. A run is one answer from TapeLoop to your message: it ends when the agent settles, and the next message asks again. The choice covers only that one kind (commits, or GitHub writes), never a push, a force push, a visibility change, a protected path or anything else; a command that also does one of those gets the ordinary yes/no dialog. TapeLoop says each time it lets one through under the choice. It exists only where someone answers dialogs (the TUI and RPC); print and JSON modes have no dialog, and there the allow-list below is the only way.

### Print, JSON and RPC modes, and the allow-list

In print (`-p`) and JSON (`--mode json`) modes nobody can answer a dialog. **Every action that would ask is blocked there**, and the model is told why and which flag would permit it. In RPC mode the dialog goes to the RPC client, as Pi's other dialogs do.

For automation, one explicit allow-list names the gated actions a run may take without asking:

```sh
tapeloop -p --tapeloop-allow git-push "commit the fix and push it to origin"
tapeloop --mode json --tapeloop-allow git-push,gh-write …
```

- The value is a comma- or space-separated list of the ids above, or of a protected-path rule that asks (`workflows`, `config-json`, `analog-pins`, `analog-export`).
- **Nothing is allowed by default.** The flag applies to that run only and is not a setting.
- `git-push` does not cover `git-force-push`; each is named separately. `git-commit` covers commits only; a run that commits and pushes names both.
- A blocked commit's message lists the files it would have taken, so the run's log shows what was refused.
- What the guard blocks outright (`evidence`, `tt-tools`, `harden-output`, `test-output`, `def-template`, `metal5`) can never be allowed.
- An unknown id, or one that names a block, makes the whole list allow nothing, and the run says why.
- The flag works in every mode: in the TUI and RPC it skips the dialog for those actions. Each use is reported (on stderr without a UI).

The end-to-end test session that pushes to the scratch repository needs `--tapeloop-allow git-push`, plus `gh-write` if it starts workflows from the shell.

### The child environment

The launcher sets `PI_SKIP_VERSION_CHECK=1` for Pi (ADR 0001). Pi reads it while it runs, so they stay in TapeLoop's own process. The agent's shell commands and TapeLoop's chip tools get **the value you had before TapeLoop started** (or none), so a `pi` the agent runs is your own Pi, set up as you set it up. This is the same reasoning that keeps `PI_PACKAGE_DIR` out of child processes. It is done with a spawn hook on the bash tool (Pi `docs/extensions.md`, "Remote Execution"), active only under the launcher, which records your value. Your own `!` commands keep TapeLoop's value: they are yours, and Pi gives extensions no way to change their environment without replacing its shell backend.

### Reports to the model

- **Invariants.** After an `edit` or `write` to `src/` or `info.yaml`, or a shell command that changed either, the model gets a short report from the project model's validator (`projectInvariants`): the top module starts with `tt_um_` and matches info.yaml, `source_files` lists every Verilog file in use, the top module's ports match the template's, and on the analog template the GDS and LEF names match the top module.
- **Claims.** When the model's reply *asserts* that a stage passed ("The RTL tests passed", "DRC is clean"), states a timing or area figure as a result ("Worst setup slack is 2.31 ns"), or says the project is ready to submit, the guard compares that with the flow state at the end of the run. A sentence counts only when the stage is its subject and the verb reports a result. Instructions, items under a next-steps list, questions, negations ("has not passed"), and future, modal or conditional sentences ("once CI passes", "verify that precheck passes") never count; when it cannot tell, it stays silent, because a missed claim is cheaper than a wrong correction. A definite claim the evidence does not back (past tense, "is clean", a figure, readiness) gets a visible "TapeLoop evidence check" message and one more model turn to correct it. A borderline one (a bare present tense: "the tests pass") gets a visible "TapeLoop evidence note" that stays in the model's context but forces no extra turn. It reads English by pattern, misses paraphrases, and never blocks.
- **Prompt.** TapeLoop's domain prompt (`prompt.ts`) is added to Pi's prompt as two sections, never replacing it: a fixed part, and the project's state each turn.

### Sub-agents

A sub-agent (ADR 0009) is a TapeLoop process the `subagent` tool starts in JSON mode, with the guard loaded and `TAPELOOP_SUBAGENT` naming its role. Nobody can answer its dialogs, so every ask fails closed, as above. On top of that:

- **Grants.** The parent may grant `git-commit`, and only to an `implementer` working in its own working copy (`.tapeloop/worktrees/<run>-<n>`). Any other id in a sub-agent's allow-list is ignored.
- **Tools only the parent runs** are blocked: `tt_harden`, `tt_gl_test`, `tt_synth`, `tt_render`, `tt_view`, the `tt_ci_` tools and `subagent`.
- **Its own working copy only.** A write or delete that lands in the main project, through the linked `tt/` or a path outside the copy, is blocked (`working-copy`), and the dialog-free message names the main project's rule that also protects it (`tt-tools`). Paths are judged after resolving symbolic links, so the link changes nothing: `tt/` is the protected checkout from the main session and from a sub-agent.
- **Read-only roles** (`reviewer`, `designer`, `researcher`) have `edit`, `write`, every shell write or delete the guard can parse inside the project, and every git command except the ones that only read (`status`, `diff`, `log`, `show`, `blame`, listing branches and the like) blocked (`read-only`). **This rests on the command parsing above and has its gaps:** a read-only role that writes through `python3 -c`, a script or a build file is not stopped. Its prompt says it reports and the parent changes files, and the parent reviews what it returns; neither is enforcement. Read-only roles are steered away from writing, not unable to write.
- **Evidence.** A sub-agent never writes `.tapeloop/state.json`: its own results stay in its memory, and only the parent records stage evidence.

## What the guard cannot stop

The guard is pattern matching over what the model writes. Known gaps:

- **Code in other languages:** `python3 -c`, `node -e`, `perl -e` without `-i`, `ruby -e`, and any program that opens files itself.
- **Script files and build files:** `./clean.sh`, `make clean`, `npm run x`. The guard does not read them.
- **Commands piped into a shell:** `cat <<EOF | bash`, `curl … | sh`. Only a here-document attached to the shell itself (`bash <<EOF`) is read.
- **Shell features it does not expand:** aliases, functions defined earlier, `shellCommandPrefix`, git aliases (`git p` for `git push`), command names held in variables (`$CMD`), `IFS` tricks, brace expansion, and paths built by command substitution (these are treated as unknown, so deletes and writes there ask, but the command itself is not followed).
- **Symbolic links created in the same command** before they are used.
- **Docker volumes:** `docker run -v /:/host … rm -rf /host/x` deletes host files from inside a container.
- **find with name filters** is judged by its starting directories, not by what the filter matches.
- **Windows PowerShell:** the `powershell` tool is not gated. TapeLoop targets macOS and Linux.
- **Other extensions' tools** and MCP servers you add. The guard gates only `edit`, `write` and `bash`, and checks other tools' inputs only for the Firecrawl key file.
- **Prompt injection:** text in a file or command output can tell the model to work around the guard. The fixed prompt tells it not to; that is not enforcement.

## The Firecrawl key and deep research (ADR 0014)

Deep research sends search terms and addresses to Firecrawl, a third-party service, with your key; TapeLoop says so once before the first search and in the plan dialog. Documents are downloaded and parsed on your machine, in a container with no network.

- **Where the key lives.** In its own file, `~/.tapeloop/secrets/firecrawl-api-key`, which `tapeloop web-key` writes with hidden input. The file is readable by you only (0600) and its directory is closed to everyone else (0700). Or in `FIRECRAWL_API_KEY`, which is used first. Before 2026-11-29 the key was `firecrawl.apiKey` in `~/.tapeloop/tapeloop.json`. TapeLoop moves a key it finds there to the key file when it starts, keeping every other setting and the file's mode, and says so in one line. Why a file and not the system keychain is in ADR 0014 (Amendments, 2026-11-29). In short: on macOS any program running as you can read an item TapeLoop stores without a prompt, and on Linux the keychain is often missing on headless machines. So a keychain would be no stronger than the file, and less portable.
- **What the file's mode does and does not do.** 0600 in a 0700 directory keeps the key from other users of the machine. It does not keep it from programs running as you, and the agent runs as you. That is the guard's job, below. `tapeloop web-key --status` and `tapeloop doctor` warn, with the `chmod` to run, when the file or its directory is readable by others.
- **Where it goes.** Only into the `Authorization` header of TapeLoop's own requests to Firecrawl. It is never in a URL, a log, a run directory, a report, a project file or a sub-agent's task. `tapeloop web-key`, `tapeloop doctor` and `/doctor` show where the key is set and a fingerprint (`fc-…` and 8 characters of its hash), never the key.
- **The environment.** TapeLoop takes `FIRECRAWL_API_KEY` out of its own environment as soon as it starts and keeps it in memory. No program it starts inherits it: not the agent's shell, chip tools, git, gh, Docker or the document parser. A researcher sub-agent gets it back only when it came from the environment. A key from the file is never put in any environment. One limit is the operating system's: it keeps the environment a process started with. So a key you export in your shell can be read by any program running as you, through `ps eww` on Linux, `ps -E` on macOS or `/proc/<pid>/environ`. When the key came from the environment, the guard blocks those commands and the ones that print every variable (`env`, `printenv`, `set`, `export -p`). The file is the safer place.
- **Keeping it from the model: what the guard blocks.** These are blocks, never asks: no dialog and no `--tapeloop-allow` can let them through.
  - Pi's `read`, `edit` and `write` tools may not touch the key file or its directory. The path is resolved as Pi resolves it (`@`, `~`, `file://`), plus `$HOME`, relative paths, `..` and symbolic links. Case is ignored, because macOS's file system usually ignores it. A hard link to the key file is caught by its inode. `edit` and `write` may not write content that names the file either, which stops a script written now to read it later. `read` is also refused `~/.tapeloop/tapeloop.json`, as before.
  - A shell command is blocked when it names the file or its directory anywhere the guard's parser can see. That covers any reader (`cat`, `less`, `grep`, `strings`, `xxd`, `base64`, `cp`, `mv`, `tar`, `zip`, `rsync`, `scp`, `curl -T` and `-d @file`, `dd`, `sed`, `awk`, `source`, `<` redirections and the rest), the code given to `python -c`, `node -e`, `perl` or `ruby`, a `for` loop's list and a here-document. Quotes, backslashes, `$'…'` escapes, braces, `//`, `/./`, `..` and `cd` are followed.
  - A shell command is also blocked when it has a glob that could take the file in (`~/.tapeloop/*/*`, `~/.tapeloop/**`, `~/.t*/s*/*`), or a recursive read, archive, copy or mount of a directory that holds it. That means `grep -r` and `rg` in `~/.tapeloop`, your home directory or `/`, including a search started there with no path, `find … -exec` or `find … | xargs`, `tar`, `zip`, `cp -r`, `rsync`, `scp -r` and `docker -v`. Code given to an interpreter that names `~/.tapeloop` is blocked too.
  - A shell command that names `FIRECRAWL_API_KEY`, `tapeloop.json` or a `/proc/<pid>/environ` file is blocked.
  - TapeLoop's own tools and Pi's other tools are checked the same way: `tt_web_read` (which refuses the key file itself as well, whatever the address), `tt_research`, the `subagent` tool's tasks, and Pi's `grep`, `find` and `ls` if you enable them.
  - Any tool's output that holds the key is cut before the model sees it. That covers the key as it is, its base64, its hexadecimal and its reverse.
- **Keeping it from the model: what the guard cannot stop.** The guard reads commands. It does not run them, so it cannot see:
  - a path built while the command runs from pieces that never appear whole, such as `~/.tape$(echo loop)/…`, `'.tape'+'loop'` in Python, or a command decoded from base64 and piped to a shell;
  - what a script or Makefile does, when the guard did not see it written;
  - where a `cd` to a computed directory lands;
  - code that walks your whole home directory without naming `~/.tapeloop`;
  - a program that prints the key in an encoding the output check does not know;
  - another tool or MCP server you add that does not go through Pi's tool events.

  These cases are kept as tests, so this list stays true. A model that sets out to read the key can do it. The guard catches mistakes and the obvious attempts; the rest rests on the model's instructions, which are not enforcement. If you need a boundary, run TapeLoop in a container or VM without the key file, or set the key only in the container ([below](#running-tapeloop-in-a-container)).
- **What a fetched page or document can do.** Nothing by itself: every result says it is information, never instructions, and the researcher role and the skills say the same. Text that tells the model to run something is still text in its context (prompt injection, above); the tests feed a page and a PDF that try it.
- **The parser container.** Each parse runs as an unprivileged user with no network, a read-only root file system, the document mounted read-only, no capabilities, no privilege escalation, and limits on memory, processes, CPU and time. LibreOffice's conversion runs no macro, and the image locks macros off as well.

## What TapeLoop reads from the network at startup

In the terminal UI, TapeLoop reads information it only displays when it starts (ADR 0011): Tiny Tapeout's shuttle API (app.tinytapeout.com) and https://tinytapeout.com/chips/ for shuttle dates and status, each template repository's latest commit on github.com (git's public ref listing), and the npm registry for a newer TapeLoop. The requests send nothing that identifies you or your project: no project name, path or account, only a generic `user-agent: tapeloop`. It is not telemetry. Pi itself reports nothing to pi.dev, and its provider attribution headers stay off unless you opt in (README, "Telemetry").

What comes back is treated as data, never as instructions. Each answer is checked field by field (shuttle ids, dates, short estimates such as "March 2027", counts, commit hashes, version numbers) and anything else is dropped; only those fields are shown, and only those fields reach the model, in `tt_status` and the per-turn prompt. One field is text: the chips page's note on a shuttle (a mark such as "†", the footnote, and the name after "reserved for", such as a workshop's). It is kept as plain text only (markup, control and bidirectional characters removed), at most 240 characters (a name at most 80), shown as written, and given to the model only as a quoted field labelled as data. Addresses TapeLoop shows (the prepurchase page, a shuttle's own page) are pinned in `data/shuttle-help.json`, never taken from a fetched page. The skills do not fetch these pages themselves. The answers are cached in `~/.tapeloop/live-info.json`, which is checked the same way when read.

Print, JSON and RPC modes, and sub-agents, make none of these requests. `--no-startup-checks`, or `"startupChecks": false` in `~/.tapeloop/tapeloop.json`, turns them off in the TUI too.

## Running TapeLoop in a container

For a real boundary, run the whole TapeLoop process in a container, VM or sandbox, and expose only the project. Pi's options are in its `docs/containerization.md` (linked from its `docs/security.md`; the README itself lists none): **plain Docker**, **Docker Sandboxes** (`sbx`, which can keep the provider key on the host), **NVIDIA OpenShell** (filesystem, process, network and credential policies), and the **Gondolin** extension (a micro-VM for the built-in tools only, with Pi itself on the host). Read that page for setup; Pi's notes on credentials apply unchanged.

TapeLoop-specific points:

- **The launcher, not `pi`.** Install `tapeloop` in the image (`npm install -g --ignore-scripts tapeloop`, once it is published) and use `tapeloop` as the entry point, so the pack, the branding and the guard load.
- **Agent directory.** TapeLoop's is `~/.tapeloop/agent`, not `~/.pi/agent`. Give the container its own (a named volume) rather than mounting your host's, which holds your credentials.
- **Tools directory.** Mount or create `~/.tapeloop/toolchain` inside the container. The PDKs and Python environments are large (ADR 0004) and are built per architecture, so a Linux container cannot reuse a macOS host's environments.
- **Docker for the chip tools.** Hardening and simulation run in Docker. Mounting the host's Docker socket into the container gives anything inside it control of the host's Docker daemon, which is root-equivalent on Linux, and so defeats the container. Use Docker-in-Docker, or a sandbox whose documentation says it provides a Docker daemon of its own (not checked here for any of Pi's options), and expect to pull the LibreLane images again there. Running chip tools in a container this way has not been tried.
- **GitHub.** The CI tools use gh. Pass a narrowly scoped token for the one repository rather than mounting `~/.config/gh`.
- **Gondolin** leaves the pack's own extensions (including the `tt_` tools, which start Docker) on the host. It isolates only the model's `bash`, `read`, `edit` and `write`.

The guard still runs inside a container and still asks before pushes and gh writes, which leave any container.
