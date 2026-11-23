# 0002. Create projects from pinned templates in a scratch directory

- Status: Accepted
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
- **GitHub path when upstream moved.** Either create the repository anyway, giving files newer than the pin, or refuse and point to the local path.
- **Atomicity.** Either edit in place and roll back on error, or work in a scratch directory and rename it into place.

## Decision

- `data/templates.json` holds the registry. `data/versions.json` holds each template's commit, shuttle (the tt-gds-action ref), PDK and LibreLane version. `packages/shared` (`loadTemplates`) joins them, validates both, and is the only code that reads them.
- The in-session command is `/new-project`. In a terminal, `tapeloop new` with missing flags starts Pi with `--no-session` and the initial message `/new-project <flags> --exit-when-done`. The wizard runs in Pi's UI and the session shuts down when it ends. With every required flag, `tapeloop new` creates the project without starting Pi. Without a terminal, it lists the missing flags.
- One wizard (`packages/shared/src/project/wizard.ts`) drives every mode through a small UI interface. In TUI mode the template chooser is a `ctx.ui.custom()` overlay of cards. RPC uses `ctx.ui.select`. Print and JSON modes need complete flags.
- Before any GitHub action, TapeLoop compares the template's upstream `HEAD` with the pin. If they differ, it refuses the GitHub path and says what moved, with a compare link. The local path then warns and uses the pinned commit. After `gh repo create`, TapeLoop clones the new repository and checks that its tree equals the pinned commit's tree. It commits the customised project locally and pushes only after the user confirms in the UI. The CLI never pushes; it prints the command to do so.
- All work happens in `<parent>/.tapeloop-new-<name>-XXXX/project`. The renamed project replaces the target directory with one `rename()` only after every step, including the commit, has succeeded. The scratch directory is always removed. The target must not exist or must be empty.
- The rename replaces the template's top module name, as read from `info.yaml` rather than assumed, as a whole identifier in every non-Markdown file under `src/` and `test/`. TapeLoop then checks that `info.yaml` reads back, that exactly one `src/` file declares the new module, and that the old name is gone. Markdown keeps the template's wording, because `test/README.md` describes the template's placeholder.

## Consequences

- Adding a template means one registry entry, one pin and a fixture copy for the tests. No code changes are needed: usage text and choices come from the registry.
- The tests in `packages/shared/test/templates.test.ts` tie the registry and pins to the fixtures, and the fixtures to the pinned commits. Re-pinning means refreshing the fixtures (`packages/shared/test/fixtures/templates/README.md`).
- Whenever a template moves upstream, the GitHub path stops working until TapeLoop re-pins it. That is deliberate: moving to a newer template is a user's choice, made through a TapeLoop release.
- If the GitHub path fails after `gh repo create`, the repository it created remains on GitHub. TapeLoop says so and never deletes it.
- `/new-project` differs from the brief's `/new`. If Pi ever lets extensions take over a built-in command, revisit the name.
