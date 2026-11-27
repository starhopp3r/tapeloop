# 0002. Create projects from pinned templates in a scratch directory

- Status: Accepted, amended 2026-11-24, 2026-11-25, 2026-11-26 and 2026-11-27 (see Amendments)
- Date: 2026-11-24

## Context

`tapeloop new` and the in-session command create a Tiny Tapeout project. The user chooses a template, a title, an author, a tile size and a top module name. CLAUDE.md fixes these constraints:

- the registry is data;
- version pins live only in `data/versions.json`;
- a project is created either with `gh repo create --template` or as a plain clone at the pinned commit with history removed;
- a failure must never leave a half-renamed project;
- TapeLoop never pushes without explicit confirmation.

The template facts are in `docs/templates.md`. These facts shaped the decision:

1. `gh repo create --template` copies the template's current default branch. It cannot take a commit, so the new repository may not match the pin.
2. Pi 1.6.0 has a built-in `/new` ("Start a new session", `docs/slash-commands.md`). In the TUI, interactive mode handles the exact text `/new` itself (`dist/modes/interactive/interactive-mode.js`), so an extension command named `new` is reachable only with arguments.
3. Pi runs an initial message that starts with `/` as an extension command before checking for a model (`AgentSession.prompt` in `dist/core/agent-session.js`). The TUI is already running at that point.
4. `ctx.ui.custom()` works only in TUI mode. In RPC mode it returns `undefined`, and print and JSON modes have no UI (`docs/extensions.md`, "Mode Behavior").
5. The templates name their top module in `info.yaml`, `src/` and `test/`. tt-support-tools finds it with `module\s+(\w+)` and requires exactly one source file to declare it (`project.py`, `find_top_verilog`).

## Options

- **Where the registry's version data lives.** Either the registry file holds the commit and other versions, or the pins file holds them and code joins the two. The first breaks "pins live only in the pins file".
- **Command name.** Either use `/new`, which Pi's own command shadows in the TUI, or use another name.
- **Interactive `tapeloop new`.** Either use readline prompts in the launcher, which duplicates the wizard outside Pi's UI, or open Pi's TUI on the in-session command.
- **GitHub path when upstream moved.** Either create the repository anyway, giving files newer than the pin, or refuse and point to the local path. (Superseded: see Amendments.)
- **Atomicity.** Either edit in place and roll back on error, or work in a scratch directory and rename it into place.

## Decision

- `data/templates.json` holds the registry. `data/versions.json` holds each template's commit, shuttle (the tt-gds-action ref), PDK and LibreLane version. `packages/shared` (`loadTemplates`) joins them, validates both, and is the only code that reads them.
- The in-session command is `/new-project`. In a terminal, `tapeloop new` with missing flags starts Pi with `--no-session` and the initial message `/new-project <flags> --exit-when-done`. The wizard runs in Pi's UI and the session shuts down when it ends. With every required flag, `tapeloop new` creates the project without starting Pi. Without a terminal, it lists the missing flags.
- One wizard (`packages/shared/src/project/wizard.ts`) drives every mode through a small UI interface. In TUI mode the template chooser is a `ctx.ui.custom()` overlay of cards. RPC uses `ctx.ui.select`. Print and JSON modes need complete flags.
- Before any GitHub action, TapeLoop compares the template's upstream `HEAD` with the pin. If they differ, it refuses the GitHub path and says what moved, with a compare link. (Superseded: see Amendments.) The local path then warns and uses the pinned commit. After `gh repo create`, TapeLoop clones the new repository and checks that its tree equals the pinned commit's tree. It commits the customised project locally and pushes only after the user confirms in the UI. The CLI never pushes; it prints the command to do so.
- All work happens in `<parent>/.tapeloop-new-<name>-XXXX/project`. The renamed project replaces the target directory with one `rename()` only after every step, including the commit, has succeeded. The scratch directory is always removed. The target must not exist or must be empty.
- The rename replaces the template's top module name, as read from `info.yaml` rather than assumed, as a whole identifier in every non-Markdown file under `src/` and `test/`. TapeLoop then checks that `info.yaml` reads back, that exactly one `src/` file declares the new module, and that the old name is gone. Markdown keeps the template's wording, because `test/README.md` describes the template's placeholder.

## Consequences

- Adding a template means one registry entry, one pin and a fixture copy for the tests. No code changes are needed: usage text and choices come from the registry.
- The tests in `packages/shared/test/templates.test.ts` tie the registry and pins to the fixtures, and the fixtures to the pinned commits. Re-pinning means refreshing the fixtures (`packages/shared/test/fixtures/templates/README.md`).
- Whenever a template moves upstream, the GitHub path stops working until TapeLoop re-pins it. That is deliberate: moving to a newer template is a user's choice, made through a TapeLoop release. (Superseded: see Amendments.)
- If the GitHub path fails after `gh repo create`, the repository it created remains on GitHub. TapeLoop says so and never deletes it.
- `/new-project` differs from the brief's `/new`. If Pi ever lets extensions take over a built-in command, revisit the name.

## Amendments

### 2026-11-24: empty repository when the template has moved; description and pins required

Decided by the project owner.

**GitHub path when upstream moved.** TapeLoop no longer refuses. When the template's upstream `HEAD` differs from the pin and the user asked for a GitHub repository:

1. It builds the project as on the local path: the pinned commit, with fresh history.
2. After the local commit, as the last network step, it runs `gh repo create <repo> --<private|public> --description <description> --source <scratch> --remote origin`. This creates an empty repository with the user's chosen visibility, adds it as `origin` and pushes nothing.
3. The result has `githubMode: "empty"` and a warning that names what moved, with a compare link.
4. The push confirmation says the repository was created empty and that the project is at the pinned commit.

Nothing is pushed without that confirmation, as before. `pushProject` now runs `git push -u origin HEAD`, which sets the upstream branch in both modes. The `--template` path is unchanged while upstream matches the pin, and it now also passes `--description`.

Before building this we checked whether anything requires a repository generated from a template (`docs/templates.md`, "No source requires a repository generated from the template"). tinytapeout.com tells users to start from the template and requires a repository "based on one of our templates" with a passing GDS action. Its FAQ fixes a wrong template by copying the template's files into an existing repository. No page says that template lineage is checked. app.tinytapeout.com was not inspected. A repository created this way has the template's files at the pinned commit, but GitHub does not list it as generated from the template.

**Description and pins are required.** tt-support-tools' docs check (`tt_tool.py --check-docs`, which runs `check_info_yaml` with `require_pinout=True`) rejects:

- an empty `title`, `author`, `description` or `language`;
- a `pinout` with no labelled pin.

The templates ship `language` filled. The wizard and `tapeloop new` therefore also ask for `--description` and for at least one pin label (`--pins "ui[0]=a, uo[0]=b"`). The pins a template offers are registry data (`pinout`: pin group to count, with `ua` limited to the template's `analog_pins`), so a new template stays a data-only change.

`verifyCustomized` checks that no field the tools reject when empty is left empty (`emptyInfoProblems`). The network integration test runs tt-support-tools' own `check_info_yaml` on each created project and on each template as shipped. The `docs/info.md` check (`check_info_md`) is outside this decision: a new project still fails it until `docs/info.md` is written.

**Verified for real on 2026-11-24.**

- *GitHub, template mode.* `/new-project` created the private repository `tapeloop-scratch-2026-11-24` through the real `tapeloop` binary in RPC mode and pushed after confirmation. The project's commit sits on GitHub's "Initial commit", and GitHub lists the repository as generated from `TinyTapeout/ttsky-verilog-template`. On TapeLoop's commit, the docs workflow reported only the two `docs/info.md` errors. On the template's initial commit, it also reported the four `info.yaml` errors.
- *Rejected push.* A run against a remote whose pre-receive hook rejects every push showed the `git push failed` warning with git's reason, then the usual summary and the push command, and left the local project committed and clean.
- *Empty mode.* This is tested only against local repositories with a fake `gh`, because the templates had not moved at the time.

### 2026-11-25: empty mode is the default (finding F1 of the end-to-end test)

Decided by the project owner after the end-to-end test (`docs/e2e-report.md`, F1). In template mode GitHub adds its own first commit, the template as shipped: GitHub runs the template's workflows on it at once, and the gds and docs workflows fail on the bare template (seen on `tapeloop-e2e-sky-2026-11-25`, runs 45545640144 and 45545639951); GitHub authors that commit with the account's primary email unless "Keep my email addresses private" is on, which put a personal address in a public repository.

- **Empty mode is the default.** `--github <repo>` (and the wizard's GitHub choice) builds the project at the pinned commit with fresh history, creates the repository empty (`gh repo create <repo> --<visibility> --description … --source <scratch> --remote origin`) as the last network step, and pushes the project's first commit only after the user confirms. No commit of GitHub's, no red first run.
- **Template mode is an explicit option**: `--github-template` (`GithubTarget.mode: "template"`). It works as before, falling back to empty when the template has moved past the pin (`upstreamMoved`). Before creation, the "Create this project?" summary says "(template mode)" and gives two lines (`TEMPLATE_MODE_WARNINGS`): GitHub's own first commit is the bare template, whose checks fail gds and docs and are not about the user's design; and GitHub authors it with the account's primary email unless "Keep my email addresses private" is on (https://github.com/settings/emails). The same two lines are warnings in the result.
- **Author email in push confirmations.** When the repository is public, `/new-project`'s "Push the first commit?" and `/ship`'s "Push to …?" add one line naming the distinct author emails of the commits about to be pushed (`commitAuthors`, `PushPlan.authors`). Private repositories get no line.
- The GitHub listing "generated from" a template is lost in empty mode; no source requires it (Amendments, 2026-11-24).
- Tests: `packages/shared/test/create.test.ts` (default empty, template mode's warnings), `args.test.ts` (`--github-template`), `packages/tapeloop-pack/test/new-project.test.ts` (summary, author line), `ci.test.ts` (the plan's authors, `/ship`'s line).

### 2026-11-26: where the project goes, from what the user typed

A defect fix, made at the owner's request. Typing `/new-project ~/Desktop/test` in the TUI created a directory literally named `~`, with `Desktop/test` under it, in the directory TapeLoop was started from: a shell expands `~` before a program sees it, and inside the TUI nothing did. `createProject` also ran `mkdir -p` on the parent without asking, so the stray `~` and `Desktop` appeared silently. The same happened with `tapeloop new "~/chip"`, where quoting kept the shell from expanding it.

Decision:

- **One resolver.** `packages/shared/src/project/location.ts` turns every user-given location into a path: `resolveLocation` (what the text means) and `checkLocation` (whether a project can go there). The places a user gives one are `tapeloop new [dir]` with every flag (`requestFromArgs`), `tapeloop new` in a terminal and `/new-project [dir]` (both run the wizard, whose "Project directory" question checks each answer; in the TUI both now open the form, whose Directory step uses the same check, see the form amendment below), and `/new-project` in print and JSON modes (`requestFromArgs`). No other TapeLoop command or dialog takes a path: `/pins`' labels, `/ci-setup`'s typed repository name and the question tool's answers are text, and the chip tools' file arguments come from the model and are taken inside the project.
- **Resolving.** A leading `~` or `~/` is the home directory, quoted or not; a relative path is taken from the directory TapeLoop was started in (since amended: from the session's directory, see "nothing uses the process's working directory" below); the result is one normalised absolute path (no `..`, no doubled or trailing slashes). Nothing else is expanded. `$NAME`, `${…}`, `$(…)`, a lone `$`, backticks, `~user` and a `~` anywhere but the start are refused with what to type instead (for `$HOME/x`, the path with the home directory written out), so no directory is ever created with such a name.
- **Refused before anything is created:** a target that exists and is not an empty directory (or is a file, or is under one); the home directory, the file system root, or anything inside `~/.tapeloop` (symbolic links followed); a parent TapeLoop cannot write to; a control character anywhere, or a directory name it would create that starts or ends with a space.
- **Asked first:** a target inside an existing git repository, naming its top directory, and parent directories that do not exist yet, listing them. Declining asks for another directory. The answers travel with the request (`ProjectRequest.allow`), and `createProject` refuses either case without them, so nothing is created unasked; it makes the agreed parents only after confirmation and removes them again, when still empty, if creation fails.
- **Without a terminal** the same rules apply, and what would be asked is refused with the reason and how to proceed: create the parents first or pass `--parents`; choose a directory outside the repository or pass `--inside-repo`. The two flags are new; in the TUI they answer the question up front.
- **Shown.** The "Create this project?" summary gives the absolute path, and both forms when they differ (`Directory: ~/Desktop/test → /Users/name/Desktop/test`), with the directories it would also create and the enclosing repository. The success message gives the absolute path again and the exact command to work there (`cd <path> && tapeloop`, quoted for the shell when needed); inside a session that continues, it says the session stays in the directory it was started in (since the opening amendment below, a session continues there only after "Stay here", `--no-open`, or in RPC, print or JSON mode; otherwise TapeLoop opens the project).
- **Tests:** `packages/shared/test/location.test.ts` (each rule, refusal and ask, `$HOME`, `~` in the middle, `..`, the refusals without a terminal) and `packages/cli/test/unit/new-location.test.ts`, which drives `tapeloop new`, `/new-project` in the TUI and in print mode, and the wizard's question with the original `~/Desktop/test`, a quoted `~/chip`, relative paths and each refusal and ask, then checks that no route created a directory whose name holds `~`, `$` or a backtick.

### 2026-11-26: the TUI asks in one form

In the TUI, the wizard's questions are now one form in one panel, from the template to the summary (ADR 0006, Amendments, 2026-11-26): `ProjectForm` (`packages/shared/src/project/form.ts`) holds the same steps and validation as `runWizard`, which RPC mode keeps. This supersedes "In TUI mode the template chooser is a `ctx.ui.custom()` overlay of cards" under Decision; the chooser overlay is removed.


### 2026-11-26: the suggested top module includes the GitHub username

The Top module step suggested `tt_um_<title>` while its own hint told the user to add their GitHub username, as https://tinytapeout.com/hdl/important/ and every template's `info.yaml` ask ("Make it unique by including your github username"). The owner asked for the suggestion to include it.

Decision:

- **The username** comes from `packages/shared/src/project/github-user.ts`, from the first of these that answers: gh's logged-in account (`gh config get user -h github.com`, which reads gh's own hosts file; only when that is empty, as with a token from `GH_TOKEN`, `gh api user`), `github.user` in git's configuration, the owner of the current repository's GitHub remote (`origin` first), and the username in a GitHub noreply address in git's `user.email`. Answers that are not GitHub usernames are skipped. Each local command has a 1.5 s timeout and `gh api user` 2.5 s; it is asked at most once per process, and the lookup's answer is shared by the session.
- **Never waited for.** The TUI form opens at once and fills the username in when the lookup answers; the RPC wizard uses whatever has answered by the time it asks for the top module. Print and JSON modes, and `tapeloop new` without a terminal, wait at most 3 s, and only to name the suggestion in their error.
- **The name** is `tt_um_`, the username, then the title, each lower case with every run of characters other than ASCII letters and digits turned into one underscore and none at either end (`identifierPart`); accents are dropped first, so "Zoë" gives `zoe`. "Star-Hopp3r" and "Smol GPU" give `tt_um_star_hopp3r_smol_gpu`. No source gives a length limit (docs/templates.md, "Top module naming"), so none is applied; `suggestTopModule` takes one and shortens the title's part first, then the username's, for when a source gives one. With no username the suggestion is `tt_um_<title>`, as before.
- **A suggestion only.** The form fills the field with it and the user edits it freely; the cursor starts at the end of the text. The suggestion follows a changed title, or the username arriving, only while the user has not edited the field: a name the user typed (accepted, or left on the step), or one given with `--top-module`, is never replaced. A suggestion already accepted is not changed by a username that arrives after it; a later title change makes it again, with the username.
- **The hint** says where the suggestion came from: "Built from your GitHub username (gh login) and the project title." (`git config`, `git remote` or `noreply email` for the other sources), or, with none found, "Starts with tt_um_; adding your GitHub username keeps the name unique." The RPC wizard's question carries the same line.
- **Everywhere.** `tapeloop new` in a terminal opens the same form. Print and JSON modes and `tapeloop new` without a terminal still require `--top-module`; their error ends with `Suggested: --top-module <name>` when the title is given. Validation is unchanged (`topModuleProblems`), whoever wrote the name.
- **Tests:** `packages/shared/test/github-user.test.ts` (each source and their order, none, a slow or failing command, one network request), `naming.test.ts` (hyphens, spaces, capitals, digits, non-ASCII, a limit), `form.test.ts` and `packages/tapeloop-pack/test/project-form.test.ts` (following the title, the username arriving, an edit never replaced, snapshots at 100 and 60 columns), `wizard.test.ts`, `packages/tapeloop-pack/test/new-project-user.test.ts` (RPC, print and JSON), `packages/cli/test/unit/new.test.ts`, and `packages/cli/test/launcher/new-project-user.test.ts`, which drives the form in a terminal with the username from git's configuration and with none.

### 2026-11-26: TapeLoop opens the project it created

After `/new-project` created a project elsewhere, TapeLoop said "This session stays in <dir>. To work on the project, run: cd <project> && tapeloop". The owner asked for TapeLoop to open the new project itself.

What Pi 1.6.0 offers (its docs and source at the pin):

1. A session runs in the working directory recorded in its session file's header, and never changes it (`docs/sessions.md`: "Each session records the working directory it was created in and never changes it"; `--resume`, `/resume`, `--session` and `/import` run a session in its own directory). Nothing moves a running session to another directory, and `process.chdir` is never called.
2. An extension command can replace the running session: `ctx.newSession()` (same directory), `ctx.fork()` and `ctx.switchSession(sessionPath)` (`docs/extensions.md`). The runtime's `switchSession` opens the file with `SessionManager.open`, takes the directory from its header, tears the old runtime down (`session_shutdown`) and builds a new one there with `createRuntime({ cwd })` (`dist/core/agent-session-runtime.js`). Everything Pi binds to a directory is rebuilt: settings, the resource loader (context files, skills, prompts, themes), extensions (TapeLoop's pack, passed with `-e`, is loaded again), the tools' working directory, and `project_trust` for a directory not yet resolved in the process.
3. Pi writes a session file once it holds a user or assistant message (`SessionManager._persist`), so a conversation is on disk before any switch.
4. Pi asks "Trust project folder?" only for a directory with trust-requiring resources: `settings.json`, `mcp.json`, `extensions`, `skills`, `prompts`, `themes`, `SYSTEM.md` or `APPEND_SYSTEM.md` in its `.tapeloop`, or `.agents/skills` in it or a folder above (`dist/core/trust-manager.js`). A `-e` extension's `project_trust` handler that answers yes or no decides before Pi asks (`docs/extensions.md`, `dist/core/project-trust.js`).
5. The launcher owns the process, but ending Pi and starting it again would leave the alternate screen and show the shell in between.

Decision:

- **A session switch, not a restart.** On success, `/new-project` writes a new session file for the project (`SessionManager.create(project)`, with its header, which records the directory, written at once) in Pi's default session folder for the project, or in the configured session directory when the current session uses one, and calls `ctx.switchSession()` with it (`extensions/core/open-project.ts`). Pi is not patched and the launcher does not restart it.
- **Ask first only when something could be left behind.** A session with a user or assistant message gets one question, "Open the new project?", with "Open the project" and "Stay here", which says the conversation is saved and gives the command that resumes it from its own directory. A session with nothing in it switches without asking.
- **No trust prompt.** TapeLoop records the directories it created in the process and answers its own `project_trust` handler "yes" for one of them, for this process only (not remembered in `trust.json`). If a folder above the project holds `.agents/skills`, which TapeLoop did not create, it answers "undecided" and Pi asks as usual. A fresh project has no trust-requiring resources, so Pi would not ask anyway.
- **Failure.** What Pi treats as fatal is checked first (the directory, the session file being written), and a switch another extension cancels changes nothing: the project is intact, TapeLoop says so, and only then gives `cd <project> && tapeloop`. A failure after the old session is torn down makes Pi exit; a hook then prints that the project was created and is intact, then the command.
- **The empty session.** The session file TapeLoop wrote is removed at shutdown when nothing was said in it, so Pi does not offer to resume an empty session.
- **The shell.** A program cannot change its shell's directory. When the session's directory at quit differs from the shell's, the launcher adds one line after Pi's note: "Your shell is still in <dir>. To work in the project: cd <project>". (Removed later on 2026-11-26 at the owner's request; see the note at the end of this amendment.)
- **`tapeloop new`.** In a terminal with values missing, it opens the form (as before), then the project. `--no-open` creates without opening and exits as before; with every value given as a flag, or without a terminal, it creates the project, prints where and exits, as before.
- **Other modes.** RPC, print and JSON keep their behaviour and message: they cannot switch a session under their caller.
- **GitHub.** "Push the first commit?" is asked before the switch, over the creation screen (ADR 0006): it belongs to creating the project, the old command context cannot be used after the switch, and the new project's screen then opens with the result (pushed, or the push command) in its first note, so creation, the push and the new project read as one flow.
- **Tests:** `packages/cli/test/launcher/open-project.test.ts` (from a non-project directory the next screen is the new project's, with its card and rail; `tt_status` reads it and the agent's shell writes into it; no frame shows the old screen, Pi's loading screen, a trust question or the shell, with a trust-requiring `.agents/skills` in the project; the question when there is a conversation, staying and opening; the failure fallback; `tapeloop new` opening and `--no-open`; the closing note), `packages/tapeloop-pack/test/open-project.test.ts`, `packages/cli/test/unit/exit-hooks.test.ts`, and the pi-upgrade-gate suite's "what opening a new project relies on".

- **Note, 2026-11-26 (later the same day): the closing line is removed.** At the owner's request TapeLoop no longer prints "Your shell is still in <dir>. To work in the project: cd <project>" at exit. Exit is again at most Pi's two-line note on resuming, and nothing when there is no session worth resuming. The launcher no longer reads the shell's directory at exit, and the pack no longer records the session's directory for it; `STARTUP_DIRECTORY` remains for `tapeloop new` and `tapeloop doctor`. The fallback when opening fails is unchanged: TapeLoop still says the project is intact and gives `cd <project> && tapeloop`. `packages/cli/test/launcher/open-project.test.ts` now checks that exit prints only Pi's two lines after a conversation in the opened project, and nothing after `tapeloop new` opens one without a conversation. Consequence, found in the release review of 2026-11-26: Pi's note is `tapeloop --session <id>`, and Pi resumes an id only in the session's own directory; run from the shell's old directory, it offers to fork the session there instead (Pi's `docs/cli.md`, `--session`). The README and `docs/troubleshooting.md` say to run it in the project's directory.

### 2026-11-26: nothing uses the process's working directory

After `/new-project` opens a project, the session runs in the project while the process stays in the directory TapeLoop started in. A verification of TapeLoop's own code (the launcher, every extension, the shared package, the pack's scripts and the skills' files) found what still used the process's directory, directly or through a relative path:

- Direct reads: the launcher's `tapeloop new` and `tapeloop doctor` (startup, correct), its closing note (the shell's directory, correct but read at exit; the note has since been removed), `sessionGhApiLogin`'s default directory, and the guard's bash tool definition, whose directory is never used because its `execute` always runs in `ctx.cwd`.
- Programs started without a directory, which then ran in the process's: the doctor's checks (`git --version`, `gh auth status`, Docker, Python, KLayout and the analog tools' version probes), the simulator and analog runner checks before `tt_test` and the analog tools, the pins check's `git ls-remote`, project creation's probes and `gh repo create`/`gh repo clone`, the containers stopped after a cancelled harden, `docker rm` of a cancelled analog run, KLayout's probe in `tt_view`, and `ps` in the tool-directory move. None of them read a file of the directory, so none gave a wrong answer after a switch, but each ran in a directory that was not the project's.
- `path.resolve()` with one argument, which resolves against the process's directory: every one was given an absolute path, but nothing enforced that.

Decision:

- The launcher reads the process's directory once, at startup (`packages/cli/src/startup.ts`, `STARTUP_DIRECTORY`), for its own subcommands (and, until it was removed, the closing note). Nothing else reads it.
- Every program TapeLoop runs gets a directory: `RunOptions.cwd` is required, so the type checker refuses a call without one; code that runs many programs in one place binds the runner to it (`runIn(run, dir)`: the doctor binds the project root, the tools' checks the session's project). Probes that run before a project exists run in the nearest existing folder above the target.
- A path that must already be absolute goes through `absolutePath()`, which refuses a relative one, instead of `resolve()` with one argument.
- `scripts/test/no-process-cwd.test.ts` fails on `process.cwd()` or `process.chdir()` outside the launcher's startup, `resolve()` with one argument, or a `node:child_process` call without `cwd`, in everything TapeLoop runs and the live-run driver (whose shell actions now run in the project). It checks that `RunOptions.cwd` stays required. The repository's `scripts/` are developer command-line tools that never run in a session, and are left out.
- **Relative paths in a second `/new-project`** are taken from the session's directory: the project now open. Everything else in the session (the agent's tools, `@path`, the guard) works from there, and the shell's directory is no longer on screen anywhere; taking paths from it would make `/new-project chip` create a folder the user cannot see from where they work. A project inside the open project's repository is still asked about first. The form's hint says "a relative path is taken from the folder TapeLoop is working in". This replaces "the directory TapeLoop was started in" in this ADR's earlier amendment of 2026-11-26 ("where the project goes").
- **Tests:** `packages/cli/test/launcher/opened-project-works.test.ts` starts TapeLoop in one directory and opens a new project in another, then: a commit's dialog lists only the new project's file (`A note.txt`), not one placed in the old directory, and the commit lands in the new repository; a write to the old directory is refused as outside the project; `tt_test` and `tt_harden` check the project's tools; a `researcher` sub-agent's shell prints the new project's path in a log kept in that project; a relative `/new-project second` resolves into the open project. With `TAPELOOP_INTEGRATION=docker,pdk,network` it runs `tt_test` and `tt_harden` for real and checks that their run logs, `runs/wokwi` and the recorded results are the new project's, and that nothing appeared in the old directory. That run keeps the real home directory, so the machine's TapeLoop-managed tools are found where they were made, gives TapeLoop its own agent directory (`TAPELOOP_CODING_AGENT_DIR`), works in `~/tapeloop-live/` (which LibreLane's container can see; a project is never created inside `~/.tapeloop`), and accepts only the setup that stays in the project, cloning tt-support-tools into `tt/`; any other setup fails the test. It passed on 2026-11-26 (`tt_test` 1 passed, then a full harden).

### 2026-11-27: the shuttle at creation is read live

Under ADR 0011, the template step's cards and the summary step show each template's shuttle as TapeLoop read it from Tiny Tapeout at startup, dated when not fresh. A template whose shuttle has closed is said before the user commits to it: in the warning colour on its card ("a project made now cannot be submitted to it"), on the summary, and in one notice when `/new-project` starts. Print and JSON modes print that line for the template they were given. A template that moved upstream is said too; projects are still created from the pinned commit. None of this blocks creating a project.

### 2026-11-27 (later): the Shuttle step and the user's tile

Decided by the owner with ADR 0011's amendment of the same day (workshop shuttles).

- **Two steps after the template.** *Shuttle*: the shuttles the chips page shows as open for the template's PDK, most useful first, each with its status (`shortStatus`), then "Decide later"; a box under the list gives the highlighted one's tiles, reservation and release time, closing time, and its own page when the details are only there. *Your tile*: "Not yet", "Yes, a workshop tile (a coupon from the workshop)", "Yes, a tile I prepurchased"; the hint gives the prepurchase address from `data/shuttle-help.json`, and a box says what the answer means for the chosen shuttle (calm for a reserved one; no tiles warnings with a tile). They are two steps, not one with two questions, so the form keeps one question per step. The form has twelve steps for a local project.
- **Information view.** Both steps open the shuttle information view (F1, or i on a choice step) in the same panel, written from `data/shuttle-help.json` as the pins one is from `data/pin-help.json`: what a shuttle is, what taken and full mean, reserved shuttles and workshop tiles, unused tiles, prepurchase, what Tiny Tapeout does not say (whether the template's `tt-gds-action@<shuttle>` must match the shuttle a project is submitted to; whether a workshop coupon is tied to one shuttle; ask the workshop assistant), and what TapeLoop records. `SHUTTLES.md` beside the template-select skill is generated from it.
- **Recorded as intention.** `ProjectRequest.shuttleChoice` goes into `.tapeloop/project.json` as `shuttleChoice: { shuttle, tile, chosen }` (`shuttle` an id or "later"; `tile` none, workshop or prepurchase). No template file or workflow reference changes. `schemaVersion` stays 1; an invalid value is ignored with a note, and `writeShuttleChoice` keeps every other key.
- **Flags.** `--shuttle <id|later>` and `--tile <none|workshop|prepurchase>`, optional everywhere. A shuttle must be one the chips page shows as open for the PDK; before the chips page has ever been read, any shuttle of the template's series. Print and JSON modes without them record nothing. The RPC wizard asks both after the template.
- **Existing projects.** A project with nothing recorded behaves as before, with the template's own shuttle. `/shuttle` sets both later (a panel in the TUI, two dialogs in RPC, `/shuttle <id|later> [tile]` anywhere); the agent records what the user says with `tt_shuttle_choice`, which sub-agents never run; `setup-tapeloop` proposes the shuttle and asks about the tile when nothing is recorded.
- **Tests:** `packages/shared/test/form.test.ts` and `wizard.test.ts` (the steps, choices, the request, flags), `workshop-shuttles.test.ts` (project.json), `packages/tapeloop-pack/test/project-form.test.ts` (snapshots of every step at 100 and 60 columns), `shuttle.test.ts`, and the launcher tests that drive the form in a terminal.
