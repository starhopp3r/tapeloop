# TapeLoop

TapeLoop is a chip design agent for [Tiny Tapeout](https://tinytapeout.com). It is a terminal app built on the [Pi](https://github.com/earendil-works/pi) agent harness. You run `tapeloop`, pick a Tiny Tapeout template, and work with the agent from idea to shuttle submission.

Status: early. The launcher, the Pi package, the test gates, project creation, the project model (detection, info.yaml checks, stage status) and the local chip tools work. Skills come in a later session.

## Requirements

- Node 22.19 or newer
- npm
- For the chip tools: Docker, git, and Python 3.11 or 3.12 (or uv, which provides 3.12). Other Python versions are rejected: tt-support-tools needs 3.11 or newer and its numpy pin has no wheels after 3.12. Icarus Verilog is optional: without it, tests run in a pinned simulation container. `tapeloop doctor` checks all of this.

## Develop

```sh
npm ci            # installs with lifecycle scripts off (.npmrc), as Pi's README recommends
npm run check     # TypeScript strict typecheck and Biome lint and format check
npm test          # build, then every test suite
npm run format    # apply Biome formatting
```

Run the launcher from a checkout with `node packages/cli/dist/bin.js` after `npm run build`.

## Commands

| Command | What it does |
|---|---|
| `tapeloop` | Starts Pi's terminal UI with the TapeLoop pack loaded |
| `tapeloop new [dir]` | Creates a project from a Tiny Tapeout template. In a terminal it opens the template chooser and asks for anything not given as a flag. `tapeloop new --help` lists the flags |
| `tapeloop doctor` | Checks Node and the Pi pin and, inside a project, the chip tools it needs. In a terminal it offers each fix and shows the exact commands before running them |
| `tapeloop doctor --check-pins` | Compares `data/versions.json` with the local hardening guide, tt-gds-action's defaults, newer shuttle refs and the template repositories. Warns; never re-pins |
| `tapeloop --version` | Prints the TapeLoop and Pi versions |
| `tapeloop update` | Refuses: TapeLoop never runs Pi's self-update. `update --extensions`, `update <source>` and `update --models` still work |

Everything else goes to Pi unchanged, for example `tapeloop -p "…"`, `tapeloop --mode rpc` or `tapeloop auth login`. Inside the TUI, `/tapeloop` shows the loaded pack version, `/new-project` creates a project, `/doctor` checks the chip tools, `/ship` pushes for CI after asking and hands the watch to the agent, and `/ci-setup` checks the repository's Actions and Pages settings. Pi's own `/new` still starts a new session.

## Creating a project

`tapeloop new` offers the four templates in `data/templates.json`: ihp, sky, sky-analog and gf. [docs/templates.md](docs/templates.md) describes each template and how they differ. You choose a template, enter a title, author and one-line description, pick one of the template's tile sizes, name the top module (it must start with `tt_um_`), and label at least one pin. Tiny Tapeout's docs check rejects an empty description or pinout, so these are required. Then you choose between:

- **Local project.** TapeLoop fetches the template at the commit pinned in `data/versions.json`, removes its history, and makes a fresh git repository with one commit.
- **GitHub repository.** TapeLoop builds the project locally at the pinned commit, creates an empty repository for it with `gh repo create --source`, and pushes the project's first commit only after you confirm; for a public repository the confirmation shows the author email that commit carries. With `--github-template` it runs `gh repo create --template` instead, clones the result and checks its files against the pinned commit (falling back to empty if the template has moved). That mode adds GitHub's own first commit: the template as shipped, whose checks fail gds and docs, authored with your account's primary email unless GitHub's "Keep my email addresses private" is on. TapeLoop says both before it creates the repository.

TapeLoop fills in `info.yaml` (title, author, description, tiles, top_module and the pin labels) and renames the top module across `src/`, `test/` and `info.yaml`. All of this happens in a scratch directory that is moved into place at the end, so a failure leaves nothing behind. ADR 0002 has the details.

Without a terminal, pass the required flags:

```sh
tapeloop new my-adder --template sky --title "My Adder" --author "Ada" \
  --description "Adds two 4-bit numbers" --top-module tt_um_ada_adder \
  --pins "ui[0]=a0, uo[0]=sum0" --tiles 1x2
```

## Project status

TapeLoop works out which template a project came from and where it stands. It reads `.tapeloop/project.json`, which `tapeloop new` writes, or infers the template from `info.yaml` and the workflows for projects it did not create. Each template has an ordered list of stages in `data/templates.json`. Digital: info, spec, rtl, rtl-test, harden, gl-test, docs, precheck, viewer, submit. Analog: info, spec, schematic, simulation, layout, drc, lvs, post-layout-sim, export, docs, precheck, viewer, submit.

- **Status.** A stage is not started, in progress, passed, failed or stale.
- **Stale.** A result goes stale when the files or info.yaml fields the stage reads change. Editing `src/`, for example, makes the RTL test and hardening stale.
- **Local and CI.** Each stage keeps its latest local result and its latest CI result. It passes only when no result on its current inputs failed, and shows a disagreement when local and CI differ on the same inputs.
- **Docs.** The docs stage passes only on Tiny Tapeout's own docs check.
- **Spec.** `spec` (a written design specification, `docs/spec.md` by default) is advisory: it is reported but never blocks submission.
- **Viewer.** `viewer` is a setup stage. It passes once GitHub Pages is enabled on the repository (Settings → Pages → Source: GitHub Actions) and the viewer job runs.
- **Submit.** TapeLoop never marks submit passed. It reports readiness, and you submit on the website.

Inside a session the agent sees this through the `tt_status` tool. `.tapeloop/project.json` is committed. `.tapeloop/state.json` holds results and is kept out of git by `.tapeloop/.gitignore`. ADR 0003 has the details.

## Chip tools

The agent runs Tiny Tapeout's local flow through tools, as https://tinytapeout.com/guides/local-hardening/ describes it. ADR 0004 has the details.

| Tool | What it does | Stage |
|---|---|---|
| `tt_harden` | `tt_tool.py --create-user-config`, `--harden` (LibreLane in Docker), `--print-warnings` | harden |
| `tt_lint` | LibreLane's Verilator lint on its own | |
| `tt_test` | the RTL cocotb tests (`cd test && make -B`), with local Icarus Verilog or in the simulation container | rtl-test |
| `tt_gl_test` | the testbench on the hardened netlist (`make -B GATES=yes`), the same way | gl-test |
| `tt_render`, `tt_view` | a PNG of the layout; KLayout or the OpenROAD GUI | |
| `tt_docs_check` | Tiny Tapeout's own docs check | docs |
| `tt_analog_check` | the analog spec's mechanical rules, plus a checklist for a person | export |
| `tt_analog_drc`, `tt_analog_lvs`, `tt_analog_sim` | Magic DRC; Magic + netgen LVS; ngspice | drc, lvs, simulation |

- **Tools live in `~/.tapeloop/tools`.** One Python environment per LibreLane version (Python 3.11 or 3.12), the PDKs, the cocotb environments. Docker images stay in Docker's storage; `tapeloop doctor` lists TapeLoop's images with their sizes and the command to remove them. TapeLoop never installs the analog tools on your machine: Magic, netgen and ngspice run locally when installed, otherwise in `tapeloop-analog:<hash>`, built once on your agreement from the versions pinned in `data/versions.json`; xschem and KLayout need a window and are only detected.
- **Some paths have not run with the real tool yet** (xschem's LVS netlist, a local KLayout, post-layout simulation from a drawn layout, and others): [docs/unverified.md](docs/unverified.md) lists them and what was checked instead.
- **Simulation works without a local simulator.** With Icarus Verilog installed, tests run locally. Otherwise they run in `tapeloop-sim:<hash>`, which TapeLoop builds once from the image and Icarus Verilog version pinned in `data/versions.json`. Results have the same form either way, and doctor says which mode will be used.
- **Nothing downloads unannounced.** Before a tool runs, it checks what it needs. With a UI it shows the setup commands and runs them only after you agree; without one it returns them. `tapeloop doctor` does the same in a terminal.
- **Logs stay out of the conversation.** Each run writes `.tapeloop/runs/<timestamp>-<tool>/` (ignored by git): one log per step, copies of the reports it cites, and `run.json`. The agent gets a short summary whose items cite a log path and line. Runs stream progress and can be cancelled.
- **Results are stage evidence.** Each run records its stage through the project model, so `tt_status` shows it, and edits make it stale.
- **Precheck runs in CI only** for now (ADR 0004, Consequences).

On macOS, TapeLoop needs Homebrew's `cairo` (`brew install libpng qhull cairo`, from the guide) and a running Docker; with Colima, the project must be under your home directory.

## The terminal UI

ADR 0006 has the details. `docs/terminal-checklist.md` is the manual check in Terminal.app, iTerm2 and Ghostty.

- **The banner** is text only: the TAPELOOP wordmark with its subtitle, then a card with the project, its progress and the next stage (and, without a model, how to log in).
- **Above the editor**, once work starts, a one-line header names the project, and the flow rail shows every stage: circles for design stages, diamonds for advisory ones, squares for setup ones; `◌` is stale and `◐` means local and CI disagree.
- **The footer** shows the current stage, the last harden (utilisation, worst slack, DRC) or the last DRC and LVS for analog projects, CI, and the model and tokens.
- **`/dash`** (or F2; change it with `ui.dashboardKey` in `~/.tapeloop/tapeloop.json`) opens the dashboard; select a stage for its evidence from both sources. **`/pins`** edits pin labels and saves them to info.yaml, keeping its comments.
- **Themes:** TapeLoop starts with `tapeloop-light/tapeloop-dark` unless you chose a theme in `/settings`. `NO_COLOR` turns TapeLoop's own colours off; `TAPELOOP_ASCII=1` draws everything in ASCII.

## GitHub Actions

The template's own GitHub Actions are the final check before submission. TapeLoop reads them through the GitHub CLI (`gh`, logged in with `gh auth login`). ADR 0005 has the details.

| Tool or command | What it does |
|---|---|
| `tt_ci_status` | The latest run of each workflow and job for a commit (HEAD by default), by stage. Records what it reads: finished jobs become CI evidence, and nothing is written or announced when nothing changed |
| `tt_ci_watch` | Waits for the commit's runs to finish, streaming each job's state; can be cancelled |
| `tt_ci_logs` | Only the failed steps of failed jobs, saved to `.tapeloop/ci/logs/`, summarised with cited lines |
| `tt_ci_artifacts` | The layout render and reports, downloaded into `.tapeloop/ci/artifacts/` |
| `tt_ci_recover` | For a viewer failure with a known cause: offers enabling Pages, a fresh run, or a re-run of the failed job, and runs it only after you agree |
| `tt_ci_setup`, `/ci-setup` | Checks that Actions is enabled and Pages publishes from GitHub Actions; offers each fix as a `gh` command |
| `/ship` | Refuses a dirty working tree, shows exactly what will be pushed and where, pushes only after you confirm, then hands the watch to the agent's `tt_ci_watch` (Esc stops it), which reports by stage |

- **Evidence per job, for the commit it ran on.** Each job is mapped to the stages it proves in `data/templates.json` (docs/templates.md, "CI jobs and stages"). A CI result carries the inputs of its commit, so it goes stale once the working tree's inputs differ. Any commit's results can be read again from GitHub, since `.tapeloop/state.json` is local.
- **Local and CI side by side.** `.tapeloop/state.json` keeps each stage's latest local result and latest CI result. A stage passes only when neither result on its current inputs failed; when the two disagree on the same inputs, the stage says so.
- **Viewer failures.** TapeLoop recognises the three known causes (Pages not enabled, a duplicate artifact on a re-run, a missing artifact right after upload), says when it is not your design, and offers the right recovery. Whether a re-run can pass comes from the pinned tt-gds-action ref's `viewer/action.yml`. After two failed recoveries for the same cause it stops offering and links the upstream issue.
- **Nothing changes on GitHub without asking.** No push, run, re-run or settings change happens without a dialog that shows the command. Making a repository public needs its own confirmation and the repository name typed back. Without a UI, TapeLoop only says what it would run.

## How TapeLoop wraps Pi

See [ADR 0001](docs/adr/0001-pi-wrapper.md). In short, `packages/cli` depends on the published Pi package at an exact version and launches it in-process:

1. It writes `~/.tapeloop/pi-identity/<pi-version>/package.json` and points `PI_PACKAGE_DIR` at it while Pi loads, so Pi calls itself `tapeloop` and keeps its config, sessions and credentials in `~/.tapeloop/agent`. Your own `~/.pi` is never touched.
2. It removes `PI_PACKAGE_DIR` again, so the agent's shell commands and any `pi` you run yourself see your own Pi.
3. It sets `AI_AGENT=tapeloop` and `PI_CODING_AGENT=true`, the process markers Pi's own launcher sets, and `PI_SKIP_VERSION_CHECK=1`, because pi.dev announces Pi releases rather than TapeLoop releases.
4. It passes the bundled pack, `packages/tapeloop-pack`, to Pi with `-e`.

Some of Pi's own text still says "pi", for example `tapeloop auth --help` and `/share`. ADR 0001, fact 8, lists these strings.

## Telemetry

Telemetry is off by default.

Pi can report installs and updates to pi.dev, and it can add attribution headers to some provider requests. Both are controlled by `PI_TELEMETRY` (see Pi's `docs/settings.md` and `docs/environment-variables.md`). The launcher always sets `PI_TELEMETRY=0`. It also overrides any `PI_TELEMETRY` you set for your own Pi.

To opt in, create `~/.tapeloop/tapeloop.json`:

```json
{ "telemetry": true }
```

Only the literal value `true` opts in. With it, the launcher sets `PI_TELEMETRY=1`. Delete the file or set the value to `false` to opt out again.

`packages/cli/test/pi-upgrade-gate/telemetry.test.ts` checks this. It starts the TUI in a fresh home directory and records every HTTP request. A default run must make no request to pi.dev's install-report endpoint. An opted-in run must make one, which shows that the test can detect the request.

## Repository layout

| Path | Contents |
|---|---|
| `packages/cli` | The `tapeloop` executable: launcher, `new`, `doctor` |
| `packages/tapeloop-pack` | The Pi package: `extensions/` (`core`, `ui`, `eda`, `ci`, `guard`), `skills/`, `prompts/`, `themes/` |
| `packages/shared` | Plain TypeScript with no Pi imports: pins and template registry parsing, project creation, the project model (detection, info.yaml, stages, state), the integration-test switch |
| `data/versions.json` | The single source of version pins |
| `data/templates.json` | The template registry (versions are in `data/versions.json`) |
| `docs/templates.md` | Reference for the four templates and their differences |
| `docs/adr/` | Architecture decision records |
| `packages/shared/src/eda` | The chip tool flows, doctor, the pin check and the report parsers (no Pi imports) |
| `packages/tapeloop-pack/extensions/eda` | The chip tools and `/doctor` as Pi sees them |
| `packages/shared/src/ci` | Reading GitHub Actions through gh, the viewer classifier, the CI evidence rules and setup checks (no Pi imports) |
| `packages/tapeloop-pack/extensions/ci` | The CI tools, `/ship` and `/ci-setup` as Pi sees them |

`packages/cli` and `packages/shared` compile to `dist/`. Node will not strip TypeScript types inside `node_modules`, and an installed CLI lives there. Pi loads the pack's TypeScript directly through jiti, so the pack has no build step.

## Tests

`npm test` runs three Vitest projects:

- `unit`: `packages/shared`, `packages/cli` and the pack's extensions. Project creation, detection, info.yaml validation and stage status are tested against copies of each template (`packages/shared/test/fixtures/templates`), with local git repositories and a fake `gh`.
- `launcher`: runs the built launcher in a throwaway home directory with an offline test model. It checks the subcommands, that the pack loads in RPC mode, and that the model can call `tt_status`.
- `pi-upgrade-gate`: the checks from ADR 0001 that must pass before any Pi version bump. Run it alone with `npm run test:pi-upgrade-gate`.

Process tests block all network access and use a fake `~/.pi` to prove TapeLoop leaves it alone.

Tests that need Docker, a PDK, the network or GitHub are integration tests and are skipped by default. Enable them with `TAPELOOP_INTEGRATION`, a comma-separated list of `docker`, `pdk`, `network` and `github`, or `all`. `TAPELOOP_INTEGRATION=network npm test` creates a real project from each of the four templates and runs tt-support-tools' own `info.yaml` check on it (needs `python3`). `TAPELOOP_INTEGRATION=docker,pdk,network npm test` also hardens a project from each digital template with LibreLane, runs the docs check, and runs the RTL and gate-level tests (locally, or in the simulation container without Icarus Verilog); set the tools up with `tapeloop doctor` first. Each harden takes a few minutes. `TAPELOOP_INTEGRATION=github npm test` reads the public scratch repository `starhopp3r/tapeloop-scratch-2026-11-24` through `gh` (logged in); it never pushes or starts a run.

The chip tools' report parsers are tested against reports from real runs in `packages/shared/test/fixtures/harden/` and `fixtures/analog/`, and the CI tools against `gh` output recorded from the scratch repository in `fixtures/ci/scratch/`; each directory's README says how they were made.

## Updating Pi

1. Change `pi` in `data/versions.json`: version, tag, commit, tarball integrity (`npm view @earendil-works/pi-coding-agent@<version> dist.integrity`) and the verified date.
2. Set the same exact version in `packages/cli/package.json` and run `npm install`.
3. Run `npm run test:pi-upgrade-gate`, then `npm test`. If branding fails, read ADR 0001's fallback before changing anything else.

## Licence

MIT. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
