# 0002. Create projects from pinned templates in a scratch directory

- Status: Accepted, amended 2026-11-24 (see Amendments)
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
