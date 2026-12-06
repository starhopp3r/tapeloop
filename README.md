# TapeLoop

TapeLoop is a chip design agent for [Tiny Tapeout](https://tinytapeout.com), in your terminal. You run `tapeloop`, pick a Tiny Tapeout template, and work with the agent from an idea to a design that is ready for a shuttle: a specification, tests written first, RTL, a local harden with LibreLane, gate-level tests, the docs check and the template's own GitHub Actions. It is built on the [Pi](https://github.com/earendil-works/pi) agent harness and works with whichever model provider you log in to.

**TapeLoop never submits a design.** It stops at readiness: it tells you, with evidence, that the local checks and the template's GitHub Actions pass, then gives you a checklist and the link. You submit on the Tiny Tapeout website yourself.

**The guard is a safety net, not a security boundary.** The agent runs commands with your user account's permissions, as Pi does. TapeLoop's guard asks before commits, pushes and other risky commands and protects the evidence and template files, but a determined model or a prompt injection can get past it. [docs/security.md](docs/security.md) says what it stops, what it cannot, and how to run TapeLoop in a container if you need a boundary.

Status: 0.1.0, the first release. The digital flow has run end to end on all three digital templates against real GitHub Actions; some paths have not yet run with the real tool, chiefly on the analog side. [docs/unverified.md](docs/unverified.md) lists them.

## What it needs

| For | You need |
|---|---|
| TapeLoop itself | Node 22.19 or newer, and git |
| A model | An account with a provider Pi supports. Type `/login` in TapeLoop, or set the provider's API key (`tapeloop --help` lists the variables) |
| Hardening and tests (digital) | Docker (on macOS, Colima or Docker Desktop) and Python 3.11 or 3.12, or [uv](https://docs.astral.sh/uv/), which provides 3.12. Icarus Verilog is optional: without it, tests run in a pinned container |
| Analog | Docker for Magic, netgen and ngspice (or those tools installed), and xschem and KLayout installed by you: they need a window, so TapeLoop never runs them in a container |
| GitHub repositories and CI | The GitHub CLI, `gh`, logged in with `gh auth login` |

TapeLoop never installs Docker, Python, git or gh. `tapeloop doctor` checks everything, says where to get what is missing, and offers to set up the rest (the tool environment, the PDK, the containers) after showing the exact commands. Downloads go to `~/.tapeloop/toolchain` and Docker's own storage, never into your project. The first harden or test on a new machine downloads a PDK and builds or pulls images: several gigabytes, after you agree.

## Install

```sh
npm install -g tapeloop
tapeloop --version
tapeloop doctor
```

To update, run the same install again; `tapeloop update` deliberately does not update Pi or TapeLoop (TapeLoop pins its Pi version exactly and ships Pi updates in its own releases).

## Your first project in five minutes

1. **Create a project.** In a terminal, `tapeloop new` opens a form, one panel from the template to the summary. Each template's card lists every shuttle open for its PDK, most useful for a newcomer first: tiles anyone can still get, then shuttles reserved for a workshop or another group (with how many tiles they hold, and when their unused tiles are released, in your time, when Tiny Tapeout says), then those with no tiles available. A shuttle with every tile taken is full, even if the chips page still marks it reserved. When none has a tile for the public, one line says so and what you can do, for example "No tile is available to the public on gf180mcuD now: you need a workshop coupon. Next: ttgf27a, expected April 2027." On a short screen the card shrinks, down to one line, but is always there. The form then asks which shuttle you are aiming for (or "Decide later") and whether you already have a tile, through a workshop coupon or a prepurchase; with a tile, TapeLoop never warns you about tiles left on that shuttle. Both answers are recorded in `.tapeloop/project.json` as your intention: no template file changes, and `/shuttle` changes them later. Then it asks for a title, author, description, tile size and top module name, and about the pins: "Plan pins later", the default, creates the project without pin names (TapeLoop works them out with you when the spec is written, or you set them in `/pins` at any time), and "Name pins now" asks for at least one label (shift+tab goes back a step; on the Shuttle, Tile and Pins steps, F1, or i, explains them in plain words, from Tiny Tapeout's own pages). Until a pin is named, Tiny Tapeout's own check rejects the project, so its info stage shows as in progress, with "pins not named yet" and what to do; nothing else is lost by waiting. The top module name is suggested as `tt_um_<GitHub username>_<title>` when TapeLoop finds your username (from gh, git's `github.user`, the repository's GitHub remote or a noreply email), and you can edit it. Or give them as flags:

   ```sh
   tapeloop new my-counter --template sky --title "8-bit counter" --author "Ada" \
     --description "An 8-bit counter with an enable input" \
     --top-module tt_um_ada_counter --pins "ui[0]=enable" --tiles 1x1 \
     --shuttle later --tile none
   ```

   `--shuttle` takes a shuttle tinytapeout.com/chips shows as open for the template's PDK, or `later`; `--tile` takes `none`, `workshop` or `prepurchase`. Both are optional. So is `--pins`: leave it out to plan the pins later. When the shuttle has closed, is full, or has no tile for someone without one, the output says so before the next step, with what is open on the PDK or the next shuttle. `tapeloop new --help` lists the shuttles from the last values TapeLoop read (`~/.tapeloop/live-info.json`); neither makes a request of its own.

   TapeLoop fetches the template at the commit it pinned, fills in `info.yaml`, renames the top module and makes a fresh git repository. Add `--github my-counter` to also create a GitHub repository (empty; nothing is pushed until you confirm).

   The directory can be relative (to where you run the command) or start with `~/`, also inside TapeLoop with `/new-project ~/chips/counter` where no shell expands it. TapeLoop shows the full path before creating anything, asks before making missing parent directories or creating inside another git repository (`--parents` and `--inside-repo` say yes up front), and refuses `$HOME`, backticks or a `~` later in the path rather than creating a directory with that name.

   When the form's Create step succeeds, TapeLoop opens the new project in the same window: its banner, project card, flow rail and hints, with the agent's tools, files and checks working there. Nothing else is shown in between, and Pi's "trust this project folder" question is not asked for a project TapeLoop just created. If the session had a conversation, TapeLoop asks once first and offers to stay; the conversation is saved and can be resumed from its own directory. `/new-project` does the same inside a session. `--no-open` creates the project without opening it, and with every value given as a flag, or without a terminal, `tapeloop new` creates the project, prints where and exits as before.

2. **Check the tools.** `tapeloop doctor` in the project (or `/doctor` inside TapeLoop). In a terminal it offers each fix with its commands. You can skip this; every tool checks what it needs before it runs and asks the same way.

3. **Start TapeLoop.** Run `tapeloop` in the project, unless it opened the project for you. The banner shows the project and its flow rail. If no model is set up, type `/login`, then `/model`.

   While the agent works, what it does between its sentences (commands, reads, edits, skill loads, chip tools) is folded into one dim line such as `+ 1 command, 1 edit, 1 read, 4 tools`, with a failed chip tool flagged on it; the line above the editor says what is running now, and a running harden keeps its progress on screen until it ends. Click a line to open that group: its line then starts with `-`, and under it each step has one row saying what it was and how it ended (the file read, the command and its exit code, the lines an edit changed, a chip tool's result). Click a row to see that step's full output under it, and click again to close it; each group and each step opens on its own, and a closed group keeps its steps as you left them. Clicks reach TapeLoop in Pi's fullscreen mode, its default; in a terminal or remote session that passes no clicks, or with `--tui-mode regular`, `/open-activity` opens every group to its rows, `/open-activity all` opens every step's output too, and `/close-activity` closes everything. To always see every block, set `"ui": { "activity": "full" }` in `~/.tapeloop/tapeloop.json`.

4. **Plan, specify, build.** Type `/grill-with-docs` and describe the chip in a sentence. In the light process the agent proposes sensible defaults in one bundle and asks only about real trade-offs (the pinout, the clock you will see on the board). Then `/to-spec` writes `docs/spec.md` and brings `info.yaml` and `docs/info.md` in step (if you planned the pins later, it names them with the spec, without a question of its own), and `/implement` builds it test-first: a failing test, the RTL, lint, then a harden after it asks, the gate-level test and a review. It commits after the guard shows you the files.

5. **See where you stand.** Ask "is it ready?", or press F2 for the dashboard. Each stage shows its latest local and CI result with evidence; a stage whose inputs changed goes stale.

6. **Look at the chip.** After a harden (or, on the analog template, once `gds/` is exported from Magic), `/view-chip` shows the layout in a panel, drawn by KLayout with the PDK's own layer colours at the panel's exact pixel size. `+` and `-` zoom (each step draws the new region from the layout, never an enlarged picture), the arrow keys pan, `f` fits the whole chip, `l` lists the layers to show or hide, `i` explains the picture, `s` saves the view and `q` closes; in Pi's fullscreen mode the mouse wheel zooms and dragging pans. The title gives the top module, the PDK and, when it fits, the die size; under the picture are only the key hints, and a one-line warning when the layout is stale because the design changed since the harden (or the Magic files since the export). `i` gives the file, the harden or export it came from, the die size and what one pixel covers at the current zoom. The panel always fits the window: when you resize it or change the font size, it lays itself out again at once and renders the picture sharp at the new size once you stop. It needs a terminal that implements Kitty's graphics protocol (TapeLoop asks the terminal; Ghostty is confirmed); elsewhere, including inside tmux, it says so and offers to save the picture and open it in your image viewer, or to open the layout in KLayout. The first time, it asks to install KLayout's Python module into `~/.tapeloop/toolchain` and shows the commands. In print and JSON modes it writes the whole chip to `.tapeloop/views/<top>.png`.

7. **Leave.** `/quit`, Ctrl+D, or Ctrl+C twice. The terminal goes back to how it was before TapeLoop started, with one note on how to come back (`tapeloop --session <id>`, run in the project's directory) when there is a conversation to resume. If TapeLoop opened a new project for you, your shell is still where you started: `cd` into the project first. To keep the conversation in the terminal instead, set `"ui": { "exit": "keep" }` in `~/.tapeloop/tapeloop.json`; the input box, footer, rail and any open panel are removed either way.

From there, `/ship` pushes to GitHub after you confirm and watches the template's Actions, and `/shuttle-submission` gives the checklist and the link once everything passes. `/ask-tapeloop` suggests what to do next at any point.

## Light and full process

Each project has a process, on the Process line of `docs/agents/tapeloop.md` (`/setup-tapeloop` writes it; light is the default when the file is missing).

| | Light (default) | Full |
|---|---|---|
| Questions | One bundle of proposed defaults, plus a question only where the options lead to different chips | Rounds of questions until every branch of the design is settled |
| Decisions | A "Decisions and assumptions" section in `docs/spec.md` | ADRs, linked from the spec |
| Glossary | None | `GLOSSARY.md` |
| Work items | A build checklist in `docs/spec.md` | Issues in your tracker |

Light is for people new to chip design: terms are explained the first time they appear. The agent suggests full once when a design grows (several tiles or modules, an analog template, many sessions) and never switches without you saying so.

## Where TapeLoop stops and you take over

- **Submission, always.** TapeLoop reports readiness and gives the checklist and link; you submit on tinytapeout.com. It never acts on the Tiny Tapeout website.
- **GitHub.** Nothing changes on GitHub without a dialog showing the command: pushes, workflow runs and re-runs, Pages and other settings. Making a repository public has its own confirmation.
- **Analog: the drawing is yours.** On the sky-analog template TapeLoop writes the limits into the spec, writes testbenches and a hand-written SPICE circuit, and simulates and judges them with ngspice. Then it stops and hands over, with exact steps (`skills/analog-flow/STEPS.md`): you draw the schematic in xschem and the layout in Magic on Tiny Tapeout's pin template, and run the extraction for post-layout simulation. TapeLoop then runs DRC, LVS, the post-layout simulation and the export check, and gives you the checklist of rules no tool can see (floating outputs, supply drop, Magic's version and others). It never writes an xschem schematic or a Magic layout itself. Precheck, the full DRC Tiny Tapeout runs on your GDS, runs in the template's CI only.
- **Evidence is about checks, not silicon.** A passed stage means a simulation or check passed; TapeLoop never claims how the chip will behave once made, and it corrects the agent when it claims a stage passed without evidence.
- **Some tool paths are unverified.** [docs/unverified.md](docs/unverified.md) lists the paths that have not yet run with the real tool (xschem's LVS netlist, a local KLayout, post-layout simulation from a drawn layout, `/view-chip` outside Ghostty, and others). Check their results by hand the first time.

## Reference

- [Commands](docs/reference/commands.md): shell commands, in-session commands, skill commands and flags.
- [Tools](docs/reference/tools.md): every tool the agent can call, with its parameters.
- [Skills](docs/reference/skills.md): all 39 skills, who starts each and where it came from.
- [Troubleshooting](docs/troubleshooting.md): problems seen in real runs and what to do.
- [Templates](docs/templates.md): the four templates (ihp, sky, sky-analog, gf) and how they differ.
- [Security and the guard](docs/security.md) and [what has not been verified](docs/unverified.md).
- [Licences of dependencies](docs/licences.md).
- Design decisions: [docs/adr/](docs/adr/).

The reference pages are generated from the source (`npm run docs`), and `npm run check` fails when they drift.

## Telemetry

Off by default. Pi sends nothing about your use to pi.dev: it removed install reporting in 1.7.0. It does attribute requests to a few model providers (OpenRouter, NVIDIA and OpenCode) to Pi with request headers; TapeLoop removes those headers unless you opt in by creating `~/.tapeloop/tapeloop.json` with `{ "telemetry": true }`. `PI_TELEMETRY` no longer changes anything. Tests start TapeLoop in a fresh home and record every HTTP request, to prove that a default run sends nothing to pi.dev and no attribution header to OpenRouter, and that opting in lets Pi send them.

## Startup checks

Shuttle dates change faster than releases, so TapeLoop reads what it only displays when it starts, instead of keeping it in the release (ADR 0011). In the terminal UI, in the background (startup never waits for it), it asks:

- **tinytapeout.com** (the chips page and Tiny Tapeout's shuttle API at app.tinytapeout.com): every shuttle open for each template's PDK, when it closes, the tiles anyone can still get and those held for reservations, and the chips page's notes on a reserved shuttle (for whom, and when unused tiles are released). A name such as a workshop's is shown as Tiny Tapeout wrote it, as plain text. A shuttle the API lists but the chips page does not show as open is never offered.
- **github.com**: each template repository's latest commit, to say when a template has moved past the version this TapeLoop was tested with. New projects always use the tested version. Also the shuttle tags of Tiny Tapeout's GitHub action (tt-gds-action) and, for a tag that has moved since this TapeLoop was tested, the versions it installs (from raw.githubusercontent.com), so `tapeloop doctor` and the project's status can say when your project's CI runs other tools than TapeLoop runs locally.
- **The npm registry**: whether a newer TapeLoop is published. Until TapeLoop is on npm this says nothing.

The requests carry no information about you or your project, only a generic `tapeloop` user agent. This is not telemetry: nothing about your use is sent anywhere, and telemetry stays off (below). Answers are kept in `~/.tapeloop/live-info.json` for six hours. Offline, TapeLoop shows the last values it read, or the ones it shipped with, with the date they are from ("as of 27 November"). Print, JSON and RPC modes make no requests of their own.

To turn the startup checks off, start with `tapeloop --no-startup-checks`, or put `{ "startupChecks": false }` in `~/.tapeloop/tapeloop.json`.

## How it works

- **A branded Pi.** `tapeloop` depends on the published Pi package at an exact version and launches it with TapeLoop's identity, so it keeps its config, sessions and credentials in `~/.tapeloop/agent` and never touches your own `~/.pi`. It loads TapeLoop's Pi package (extensions, skills, themes) on every start; `/tapeloop` shows what loaded, since Pi's startup listing is hidden by default. Some of Pi's own text still says "pi", for example `tapeloop auth --help`. ([ADR 0001](docs/adr/0001-pi-wrapper.md))
- **Templates are data.** `data/templates.json` describes each template; `data/versions.json` pins every version TapeLoop depends on: the template commits, shuttles, LibreLane, PDKs, images and Pi. What TapeLoop only displays, such as shuttle dates, is read live at startup (above). A weekly job reports what moved upstream; nothing is ever re-pinned on its own, and a project never moves to a newer template unless you move it. ([ADR 0002](docs/adr/0002-project-creation.md))
- **Stages and evidence.** `.tapeloop/project.json` (committed) records the template; `.tapeloop/state.json` (not committed) holds each stage's latest local and CI result with its evidence. A stage passes only when no current result failed, shows a disagreement when local and CI differ, and goes stale when its inputs change. ([ADR 0003](docs/adr/0003-project-model.md))
- **Chip tools** run Tiny Tapeout's own flow locally, write full logs to `.tapeloop/runs/`, and give the agent a short summary citing log lines. ([ADR 0004](docs/adr/0004-chip-tools.md))
- **CI** is read through `gh`: each workflow job is mapped to the stages it proves. ([ADR 0005](docs/adr/0005-ci-checks.md))
- **UI, guard, skills, sub-agents**: [ADR 0006](docs/adr/0006-terminal-ui.md), [ADR 0007](docs/adr/0007-guard.md), [ADR 0008](docs/adr/0008-skills.md), [ADR 0009](docs/adr/0009-subagents.md). Packaging: [ADR 0010](docs/adr/0010-packaging.md).

## Develop

```sh
npm ci              # lifecycle scripts stay off (.npmrc), as Pi's README recommends
npm run check       # typecheck, Biome lint and format, the skills check, the generated docs check
npm test            # build, then every test suite
npm run docs        # regenerate docs/reference/, docs/licences.md and skills/pin-planning/PINS.md
npm run pack:release  # build the publishable tarball into .release/
```

Run the launcher from a checkout with `node packages/cli/dist/bin.js` after `npm run build`.

| Path | Contents |
|---|---|
| `packages/cli` | The `tapeloop` executable: launcher, `new`, `doctor` |
| `packages/tapeloop-pack` | The Pi package: `extensions/` (`core`, `ui`, `eda`, `ci`, `guard`, `agents`), `skills/`, `agents/`, `themes/` |
| `packages/shared` | Plain TypeScript with no Pi imports: pins and registry, project creation and model, chip tool flows, CI, the guard's rules |
| `data/` | `versions.json` (every pin), `templates.json` (the registry) and `pin-help.json` (the Pins steps' information, with its sources) |
| `scripts/` | Packaging, install checks, generated docs, the upstream report and release helpers (never packaged) |
| `tools/live-driver` | The live-run driver used for end-to-end tests with a real model (never packaged) |

`npm test` runs three Vitest projects: `unit`, `launcher` (the built launcher in a throwaway home with an offline test model) and `pi-upgrade-gate` (the checks that must pass before any Pi bump: `npm run test:pi-upgrade-gate`). Tests that need Docker, a PDK, the network or GitHub are skipped unless `TAPELOOP_INTEGRATION` names them: a comma-separated list of `docker`, `pdk`, `network` and `github`, or `all`. The `github` tests read a public repository through `gh` (never pushing or starting a run); `docker,pdk` hardens a project from each digital template and takes several minutes each. `firecrawl`, never part of `all`, spends at most 10 real Firecrawl credits with your key (`FIRECRAWL_API_KEY` or the file `tapeloop web-key` saved; it is never printed): `TAPELOOP_INTEGRATION=firecrawl npx --no vitest run packages/shared/test/integration/research-firecrawl.test.ts`. Asked for without a usable key, it fails and says why. To update Pi, change `pi` in `data/versions.json`, set the same exact version in `packages/cli/package.json`, run `npm install`, then `npm run test:pi-upgrade-gate` and `npm test`. Every run has a throwaway home and a temporary folder of its own (`scripts/test/home-guard.ts`, `scripts/test/temp-guard.ts`); a run fails when a test leaves anything in the temporary folder or in `~/.cache/tapeloop-tests` (the throwaway home's, where tests put what Docker must mount, and the real one, where the throwaway homes live), naming each entry, so a test removes what it makes there, also when it fails (`testDir` in `packages/shared/test/helpers.ts` does). Local runs run at most 4 test files at once, because more timed out under load on an 8-core laptop; CI keeps Vitest's default. `TAPELOOP_TEST_WORKERS` changes it: a whole number, or a percentage of the cores such as `50%` (`scripts/test/workers.ts`). [RELEASE.md](RELEASE.md) is the release procedure.

## Licence

MIT: see [LICENSE](LICENSE). [NOTICE](NOTICE) credits Pi, mattpocock/skills and the other work TapeLoop builds on; Tiny Tapeout's templates and tools are fetched at run time and are not part of the package.
