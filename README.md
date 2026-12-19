# TapeLoop

TapeLoop is a terminal-based chip design agent for [Tiny Tapeout](https://tinytapeout.com). Run `tapeloop`, pick a Tiny Tapeout template, and work with an AI agent from initial concept to a shuttle-ready chip: specification, test-driven RTL or analog simulation, local LibreLane hardening, gate-level tests, silicon art, layout inspection, documentation checks, and verification against the template's GitHub Actions.

TapeLoop is built on the [Pi](https://github.com/earendil-works/pi) agent harness and works with any model provider Pi supports.

> **TapeLoop never submits a design.** It stops at readiness: once local checks and the template's GitHub Actions pass, it gives you a checklist and the Tiny Tapeout submission link. You submit on tinytapeout.com yourself.
>
> **The guard is a safety net, not a security boundary.** Commands run with your user account's permissions. TapeLoop's guard asks before commits, pushes, and risky commands and protects evidence and template files, but a determined model or prompt injection can bypass it. See [docs/security.md](docs/security.md) for what it stops, its limits, and how to run TapeLoop inside a container when you need isolation.

## Key Features

- **Four Tiny Tapeout templates:** `ihp` (IHP SG13CMOS5L digital Verilog), `sky` (SkyWater 130 digital Verilog), `sky-analog` (SkyWater 130 analog/mixed-signal), and `gf` (GlobalFoundries 180 digital Verilog), with live shuttle availability at startup.
- **40 chip-design and engineering skills:** Guided workflows from discovery (`/grill-with-docs`) and specs (`/to-spec`) to test-first implementation (`/implement`), timing/area closure, analog flows, precheck prep, and `/shuttle-submission`.
- **Evidence-tracked local EDA tools:** Run `tt_lint`, `tt_synth`, `tt_test`, `tt_gl_test`, `tt_harden`, `tt_docs_check`, `tt_wave`, and analog tools (`tt_analog_check`, `tt_analog_drc`, `tt_analog_lvs`, `tt_analog_sim`) with isolated toolchains in `~/.tapeloop/toolchain` and full logs in `.tapeloop/runs/`.
- **GitHub Actions CI integration:** Push with explicit confirmation via `/ship`, watch CI live (`tt_ci_watch`), inspect logs/artifacts, and track local vs CI agreement per stage.
- **Interactive layout viewer and silicon art:** Inspect your GDS right in a Kitty-graphics terminal with `/view-chip` (zoom, pan, layer toggles, screenshots) and design rule-checked top-metal artwork with `/chip-art`.
- **Deep research and sub-agents:** Run multi-track web and datasheet research with optional Firecrawl search and sandboxed LiteParse PDF/document parsing, plus isolated `implementer`, `reviewer`, `designer`, and `researcher` sub-agents.
- **Light and full processes:** Start quickly in `light` mode (sensible defaults, plain explanations, decisions in `docs/spec.md`) or switch to `full` mode (ADRs, glossary, issue tracker) when designs grow.

## Prerequisites

| Requirement | Needed for | Details |
|---|---|---|
| **Terminal** | Full interactive UI, `/view-chip`, and `/chip-art` | **[Ghostty](https://ghostty.org/)** is the preferred and verified terminal for TapeLoop (full Kitty graphics protocol support for inline chip layouts and silicon art, smooth relative placements, and mouse clicks for activity folding). Other terminals work for all text workflows and offer PNG/KLayout fallbacks for layout viewing |
| **Node.js 22.19+** and **git** | TapeLoop itself | Required on all platforms |
| **Model provider account or API key** | Running the agent | Type `/login` inside TapeLoop, or set a provider env var (`tapeloop --help` lists supported variables) |
| **Docker** | Digital hardening, optional simulation/analog/parser/precheck containers | Docker Desktop or Colima on macOS; Docker Engine on Linux; Docker Desktop (WSL2 backend) on Windows |
| **Python 3.11 or 3.12** (or **uv**) | Digital hardening (`tt-support-tools` + LibreLane) and `/view-chip` | Python 3.11 or 3.12 only (`tt-support-tools` requires >= 3.11 and its numpy pin lacks wheels on 3.13+); [uv](https://docs.astral.sh/uv/) can supply Python 3.12 automatically |
| **GitHub CLI (`gh`)** | Creating GitHub repos and CI tools (`/ship`, `tt_ci_*`) | Authenticate with `gh auth login` |
| **Optional local EDA tools** | Faster local tests or analog schematic/layout editing | Icarus Verilog (optional; digital tests fall back to a pinned container); `xschem` and `KLayout` (local-only GUI tools for `sky-analog`) |

TapeLoop never installs Docker, Python, git, or `gh` automatically. Run `tapeloop doctor` to check your machine: it tells you what is missing and offers to set up the TapeLoop-managed tool environment, PDK, and Docker images after showing the exact commands first. All downloads stay in `~/.tapeloop/toolchain` and Docker's storage, never inside your project.

## Installation

### macOS

1. Install prerequisites (for example with [Homebrew](https://brew.sh)):

   ```sh
   brew install node git gh uv
   ```

   Ensure `node -v` is `v22.19.0` or newer.
2. Install Docker via [Docker Desktop](https://www.docker.com/products/docker-desktop/) or [Colima](https://github.com/abiosoft/colima) (`brew install colima docker && colima start --cpu 4 --memory 8`).
3. Install TapeLoop globally and verify:

   ```sh
   npm install -g tapeloop
   tapeloop --version
   tapeloop doctor
   ```

### Linux

1. Install Node.js 22.19+, `git`, `gh`, and Python 3.11/3.12 (or [uv](https://docs.astral.sh/uv/)). For example on Ubuntu/Debian:

   ```sh
   # Install Node.js 22+ (via NodeSource, nvm, or your distro package manager)
   sudo apt update && sudo apt install -y git gh python3.12 python3.12-venv
   ```

2. Install [Docker Engine](https://docs.docker.com/engine/install/) and ensure your user can run `docker ps` without `sudo`.
3. Install TapeLoop globally and verify:

   ```sh
   npm install -g tapeloop
   tapeloop --version
   tapeloop doctor
   ```

### Windows

1. Install prerequisites (for example with `winget` in PowerShell):

   ```powershell
   winget install OpenJS.NodeJS.LTS Git.Git GitHub.cli astral-sh.uv
   ```

   Restart your terminal and confirm `node -v` is `v22.19.0` or newer.
2. Install [Docker Desktop for Windows](https://www.docker.com/products/docker-desktop/) with the WSL2 backend enabled and make sure Docker Desktop is running before hardening or running containerized tools.
3. Install TapeLoop globally and verify:

   ```powershell
   npm install -g tapeloop
   tapeloop --version
   tapeloop doctor
   ```

   Note: Native Windows container hardening and path translation are implemented in TapeLoop, while end-to-end Docker Desktop runs on Windows remain listed in [docs/unverified.md](docs/unverified.md). For full local analog toolchains (`xschem`, `Magic`), WSL2 or Linux/macOS is recommended.

### Updating TapeLoop

Run `npm install -g tapeloop@latest` to update. `tapeloop update` intentionally refuses to self-update Pi or TapeLoop because TapeLoop pins its exact Pi version and ships Pi upgrades in tested TapeLoop releases.

## Quick Start

### 1. Create a Tiny Tapeout project

Run the interactive project wizard in your terminal:

```sh
tapeloop new
```

The wizard shows open shuttles for each template's PDK, asks which shuttle you are aiming for (or "Decide later"), whether you already hold a tile, and collects title, author, description, tile size, top module name (`tt_um_...`), and optional pin labels. When you finish creating the project, TapeLoop opens it right away in the same window.

Or create a project non-interactively with flags:

```sh
tapeloop new my-counter \
  --template sky \
  --title "8-bit counter" \
  --author "Ada" \
  --description "An 8-bit counter with an enable input" \
  --top-module tt_um_ada_counter \
  --pins "ui[0]=enable" \
  --tiles 1x1 \
  --shuttle later \
  --tile none
```

Useful optional flags on `tapeloop new`:
- `--github <repo>` (with `--private` default or `--public`): create an empty GitHub repository (nothing is pushed until you confirm).
- `--parents` / `--inside-repo`: allow creating missing parent directories or creating inside an existing git repo without prompting.
- `--no-open`: create the project and exit without opening the TUI session.
- Omit `--pins` to plan pin assignments later during `/to-spec` or via `/pins`.

### 2. Check your local toolchain

```sh
cd my-counter
tapeloop doctor
```

In a terminal, `tapeloop doctor` (or `/doctor` inside a session) inspects your project's required tools and offers to run each setup command after showing it. You can also run `tapeloop doctor --check-pins` to compare TapeLoop's pinned versions against upstream Tiny Tapeout repositories.

### 3. Design, test, harden, and inspect

Start TapeLoop in your project directory (if `tapeloop new` did not already open it):

```sh
tapeloop
```

Inside TapeLoop:

1. **Authenticate a model:** Type `/login` (then `/model` if needed).
2. **Explore and decide:** Type `/grill-with-docs` and describe your chip in a sentence. In `light` mode (default), TapeLoop proposes sensible defaults in one bundle and asks only about real design trade-offs.
3. **Write the spec:** Type `/to-spec` to generate `docs/spec.md` and sync `info.yaml` and `docs/info.md`.
4. **Build test-first:** Type `/implement` to write a failing cocotb test, implement RTL, lint, run local LibreLane hardening (after confirmation), run gate-level tests, and review.
5. **Track readiness:** Press `F2` (or type `/dash`) to open the dashboard showing local and CI evidence for every stage. Stages automatically mark stale when their inputs change.
6. **Inspect the layout:** Type `/view-chip` after hardening (or after exporting `gds/` on analog). Use `+`/`-` to zoom, arrows to pan, `f` to fit, `l` to toggle layers, `v` to toggle silicon art overlay, `s` to save a PNG, `i` for info, and `q` to close. ([Ghostty](https://ghostty.org/) is the preferred terminal for inline rendering via Kitty's graphics protocol; in terminals without Kitty graphics support, TapeLoop offers to save and open a PNG or launch KLayout.)
7. **Add optional silicon art:** Type `/chip-art` to design rule-checked top-metal artwork for your die.
8. **Ship and check CI:** Type `/ship` to push after explicit confirmation and watch GitHub Actions, then `/shuttle-submission` for your submission checklist and link.
9. **Ask what to do next anytime:** Type `/ask-tapeloop`.
10. **Exit cleanly:** Type `/quit`, press `Ctrl+D`, or press `Ctrl+C` twice. TapeLoop prints the `tapeloop --session <id>` command to resume later.

## Basic Usage and Configuration

### CLI commands and common flags

| Command / Flag | Description |
|---|---|
| `tapeloop` | Start interactive session in the current directory |
| `tapeloop new [dir] [flags]` | Create a Tiny Tapeout project (interactive wizard or non-interactive flags) |
| `tapeloop doctor [--check-pins]` | Check host and project toolchain health, offer fixes, or compare pins with upstream |
| `tapeloop web-key [--status \| --remove]` | Configure, inspect, or remove the Firecrawl API key used by deep research |
| `tapeloop --version` / `-v` | Print TapeLoop version |
| `tapeloop --help` / `-h` | Print CLI usage and supported model provider environment variables |
| `tapeloop --no-startup-checks` | Disable background startup fetches (shuttles, template HEADs, npm version) |
| `tapeloop --tapeloop-allow <ids>` | In print/JSON non-interactive mode, allow specific guarded action IDs for one run |
| `tapeloop --tui-mode regular` | Run in regular scrollback mode instead of Pi fullscreen mode |

### Configuration (`~/.tapeloop/tapeloop.json`)

TapeLoop stores its own agent configuration and sessions under `~/.tapeloop/agent` (never touching your `~/.pi`). Optional user settings live in `~/.tapeloop/tapeloop.json`:

```json
{
  "telemetry": false,
  "startupChecks": true,
  "ui": {
    "activity": "summary",
    "exit": "clear",
    "dashboardKey": "f2"
  },
  "subagents": {
    "maxConcurrent": 2
  },
  "research": {
    "creditCap": 150
  }
}
```

- **`ui.activity`:** `"summary"` (default) folds tool calls into expandable dim summary lines (click in fullscreen mode, or use `/open-activity`, `/open-activity all`, `/close-activity`). Set `"full"` to always show every tool block expanded.
- **`ui.exit`:** `"clear"` (default) restores your terminal on exit with a two-line resume note. Set `"keep"` to keep the transcript visible.
- **`telemetry`:** `false` by default. TapeLoop strips Pi's provider attribution headers (OpenRouter, NVIDIA, OpenCode) unless you explicitly set `"telemetry": true`.
- **`startupChecks`:** `true` by default in TUI mode. Fetches open shuttles (tinytapeout.com), template HEADs and `tt-gds-action` tags (github.com), and newer TapeLoop versions (npm) in the background, cached for 6 hours in `~/.tapeloop/live-info.json`. Sends no user or project data, and never runs in print, JSON, or RPC modes.
- **Deep research Firecrawl key:** Run `tapeloop web-key` to save your Firecrawl API key (hidden input) into `~/.tapeloop/secrets/firecrawl-api-key` (owner-only permissions, unconditionally blocked by the guard, never logged or passed to child processes). Alternatively set `FIRECRAWL_API_KEY`. Without a key, deep research still runs using free sources and sandboxed document parsing.

### Light vs Full process

Each project records its process in `docs/agents/tapeloop.md` (written by `/setup-tapeloop`; defaults to `light`):

| Aspect | Light (default) | Full |
|---|---|---|
| Questions | One bundle of proposed defaults; asks only where options change the chip | Thorough rounds of questions until every design branch is settled |
| Decisions | "Decisions and assumptions" section inside `docs/spec.md` | Separate ADRs linked from `docs/spec.md` |
| Glossary | None | `GLOSSARY.md` |
| Work items | Build checklist inside `docs/spec.md` | Tracked issues (GitHub or local) |

### Where TapeLoop stops and you take over

- **Shuttle submission:** TapeLoop verifies readiness and prints the checklist and link; you submit on tinytapeout.com.
- **GitHub actions and pushes:** Every push, workflow run/re-run, repository setting change, or visibility change requires explicit confirmation showing the exact command.
- **Analog schematic and layout drawing (`sky-analog`):** TapeLoop writes limits, testbenches, and hand-written SPICE netlists and runs ngspice, DRC, LVS, post-layout simulation, and export checks, while you draw the schematic in `xschem` and layout in `Magic` following `skills/analog-flow/STEPS.md`. Full precheck runs in CI.
- **Evidence vs physical silicon:** Passed stages prove simulations and EDA checks passed on the current inputs; TapeLoop corrects the agent if it claims a stage passed without recorded evidence.
- **Unverified paths:** See [docs/unverified.md](docs/unverified.md) for tool paths not yet verified against real external tools.

## Troubleshooting

- **`tapeloop doctor` fails on Python version:** `tt-support-tools` requires Python 3.11 or 3.12 (numpy wheels are unavailable for 3.13+). Install [uv](https://docs.astral.sh/uv/) or Python 3.12 and re-run `tapeloop doctor`.
- **Docker permission or daemon errors:** Ensure Docker Desktop (macOS/Windows) or Colima / Docker Engine (Linux/macOS) is running and `docker info` succeeds in your shell before running `tt_harden` or containerized tests.
- **`/view-chip` says terminal is unsupported (or inside `tmux`):** Inline layout rendering requires Kitty's graphics protocol. **[Ghostty](https://ghostty.org/)** is the preferred terminal for TapeLoop. Outside Ghostty (or inside `tmux`), choose the built-in fallback to save and open the PNG in your image viewer or open the GDS in KLayout.
- **Shuttle closed or template moved warnings:** TapeLoop warns rather than auto-migrating your project. Run `/shuttle` to change your target shuttle, or check `tapeloop doctor --check-pins` for upstream version details.
- **Non-interactive mode blocked by guard:** Print and JSON modes fail closed on guarded actions. Pass `--tapeloop-allow <action-id>` for allowed actions (outright blocks such as editing `.tapeloop/state.json` cannot be bypassed).
- For more run-tested solutions, see [docs/troubleshooting.md](docs/troubleshooting.md).

## Reference Documentation

- [Commands](docs/reference/commands.md): shell commands, in-session commands, skill aliases, and flags
- [Tools](docs/reference/tools.md): every agent tool and its parameters
- [Skills](docs/reference/skills.md): all 40 skills, triggers, and upstream attribution
- [Templates](docs/templates.md): the four templates (`ihp`, `sky`, `sky-analog`, `gf`) and how they differ
- [Security and the guard](docs/security.md) and [Unverified tool paths](docs/unverified.md)
- [Dependency licences](docs/licences.md)
- [Architecture Decision Records (ADRs)](docs/adr/)

Reference docs are generated from source via `npm run docs` and verified by `npm run check`.

## Contributing and Development

See [AGENTS.md](AGENTS.md) for repository architecture rules, source precedence, pin management, and contributor conventions.

```sh
npm ci                 # install dependencies (lifecycle scripts disabled via .npmrc)
npm run check          # TypeScript typecheck, Biome lint/format, 40-skill check, generated docs check
npm test               # build all packages and run unit, launcher, and pi-upgrade-gate suites
npm run docs           # regenerate docs/reference/, docs/licences.md, and skills/pin-planning/PINS.md
npm run pack:release   # build the publishable npm tarball into .release/
```

Run TapeLoop directly from a local build:

```sh
npm run build
node packages/cli/dist/bin.js --version
```

### Repository Layout

| Path | Contents |
|---|---|
| `packages/cli` | `tapeloop` executable: launcher, `new`, `doctor`, `web-key` |
| `packages/tapeloop-pack` | Bundled Pi package: `extensions/` (`core`, `ui`, `eda`, `ci`, `guard`, `agents`, `research`, `grill`), `skills/` (40 skills), `agents/`, `themes/` |
| `packages/shared` | Pure TypeScript core (no Pi imports): pins, template registry, project model, EDA flows, CI, guard rules, layout viewer, silicon art, research |
| `data/` | `versions.json`, `templates.json`, `pin-help.json`, `shuttle-help.json`, `art.json` |
| `scripts/` | Build, staging, doc generation, upstream pin report, PR merge gate, and release tooling (not packaged) |
| `tools/live-driver` | Development-only end-to-end driver for real-model runs (not packaged) |

### Test Suites and Integration Tests

- `npm test` runs three Vitest projects: `unit`, `launcher` (built CLI in a throwaway home with an offline mock model), and `pi-upgrade-gate` (`npm run test:pi-upgrade-gate`).
- Integration tests are skipped by default. Opt in with `TAPELOOP_INTEGRATION=docker,pdk,network,github` (or `all`). Firecrawl live tests are separate (`TAPELOOP_INTEGRATION=firecrawl`, spending at most 10 credits).
- Tests enforce isolated home and temp directories (`scripts/test/home-guard.ts`, `scripts/test/temp-guard.ts`), disallow bare `npx`/`npm exec` (`scripts/test/no-bare-npx.test.ts`), disallow `process.cwd()` outside startup (`scripts/test/no-process-cwd.test.ts`), and fail on flaky retries (`scripts/test/flaky-reporter.ts`).
- Control local worker concurrency with `TAPELOOP_TEST_WORKERS` (default caps local runs at 4 workers).
- See [RELEASE.md](RELEASE.md) for the release and publishing workflow.

## License

MIT. See [LICENSE](LICENSE). [NOTICE](NOTICE) attributes Pi, `mattpocock/skills`, `google-gemini/demolab`, and other upstream projects TapeLoop builds on. Tiny Tapeout templates and EDA tools are fetched at runtime and are not bundled in the package.
