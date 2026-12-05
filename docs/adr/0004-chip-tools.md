# 0004. Run chip tools locally in a managed environment and record every run as stage evidence

- Status: Accepted
- Date: 2026-11-24

## Context

The brief for this session asked for the local chip toolchain in `extensions/eda`:

- `tapeloop doctor` and `/doctor`, offering fixes and showing commands first, and `--check-pins`;
- agent tools for the commands in https://tinytapeout.com/guides/local-hardening/, plus Tiny Tapeout's docs check and, if possible, its precheck;
- the gate-level netlist path settled by a real harden;
- analog checks and tool wrappers, after looking at real analog projects;
- long runs that stream progress, can be cancelled, keep full logs in `.tapeloop/runs/` and return a short summary;
- every result recorded through the project model (ADR 0003);
- report parsers in `packages/shared`, tested against fixture logs.

Facts this rests on, all checked on 2026-11-24 on macOS (arm64) with Docker in Colima, against the pins in `data/versions.json`, tt-support-tools `main` at `7d2d2ef`, LibreLane 3.0.14 and 3.1.0.dev4.

1. **The guide's commands.** `pip install librelane==$LIBRELANE_TAG`; `./tt/tt_tool.py --pdk $PDK --create-user-config`, `--harden`, `--print-warnings`; `cd test && make -B`; for gate-level tests `--print-top-module`, copy the netlist to `test/gate_level_netlist.v`, `make -B GATES=yes`; `--open-in-openroad`, `--open-in-klayout`, `--create-png`. It sets `PDK_ROOT`, `PDK` and `LIBRELANE_TAG` per PDK and says the values follow tt-gds-action's `librelane-version` default.
2. **tt-support-tools refuses an empty `title`, `author` or `description`** when it loads a project ("Project title cannot be empty"), so a template as shipped cannot be hardened. Filling those three fields is enough.
3. **`--harden` needs git.** It records the project's commit and tt/'s branch and commit (`project.py`, `get_git_commit_hash`, `get_tt_tools_version`), so the project and `tt/` must be git repositories with a commit. A remote is optional. A copy of a template that is not a repository fails with `InvalidGitRepositoryError`.
4. **LibreLane in Docker** (`--dockerized`) runs `ghcr.io/librelane/librelane:<version>` and mounts the home directory, the PDK root and the working directory (`librelane/container.py`). Colima shares only the home directory with its VM by default, so a project under `/var/folders` or `/tmp` is invisible there. LibreLane passes display arguments to the container only on Linux (`gui_args`), so `--open-in-klayout` cannot show a window on macOS.
5. **macOS.** tt-support-tools imports CairoSVG, which loads libcairo with dlopen; Homebrew's library directory is not searched by default. `DYLD_FALLBACK_LIBRARY_PATH` fixes that, but `./tt/tt_tool.py` starts through `/usr/bin/env`, which System Integrity Protection protects, and it drops `DYLD_*` variables. Running `python tt/tt_tool.py` keeps them.
6. **PDKs.** LibreLane downloads the PDK version it is tested with (`librelane/pdk_hashes.yaml`: sky130 and gf180mcu at their 3.0.14 hashes, `ihp-sg13` `89d42ee6` for 3.1.0.dev4) into `<PDK_ROOT>/ciel/<family>/versions/<hash>/`, but does not enable it, so `$PDK_ROOT/sky130A` does not exist and the gate-level test fails with the guide's "No rule to make target …/primitives.v". `ciel enable` fixes it (the guide's troubleshooting). ciel enables one version per family in a root. tt-gds-action's precheck installs a different version (`0536d02d` for sky130A at `ttsky26d`). ciel 3 names the IHP family `ihp-sg13`; older ciel says `ihp-sg13g2`.
7. **The gate-level netlist.** Real hardens of all three digital templates wrote `runs/wokwi/final/pnl/<top>.pnl.v` and `runs/wokwi/final/nl/<top>.nl.v`. `runs/wokwi/results/final/verilog/gl/`, the path in the templates' `test/README.md`, does not exist. The gate-level tests passed with `final/pnl` for sky and gf and `final/nl` for ihp, as the guide's two tabs say.
8. **Harden outputs.** In `src/`, the harden writes only `user_config.json` and `config_merged.json`, which the stage inputs already exclude. `final/metrics.json` is written by Python's json module and contains bare `Infinity`. Utilisation in tt-support-tools' `--print-stats` is global placement's `GPL-0019` line; its `--print-cell-category` total equals `design__instance__count` minus fill and tap cells.
9. **Magic** exits 0 even when it cannot load its technology file (seen with `PDK_ROOT` unset), and writes `.ext` files into its working directory.
10. **Precheck** (tt-gds-action `precheck/action.yml`) runs `precheck.py` inside `nix-shell` on tt-support-tools' `precheck/default.nix` (pinned nixpkgs for KLayout and Magic), with Python packages from `precheck/requirements.txt` installed by `setup-python` outside Nix, and the PDK version above. In the `nixos/nix:2.19.1` image the Nix environment is 405 prebuilt aarch64 paths (561 MB, nothing to build) and gives Magic 8.3.568 and KLayout 0.30.8. Installing `precheck/requirements.txt` with pip in a Nix-provided Python 3.12 in that image did not give an importable `klayout` module.
11. **Real analog projects.** A survey of the 150 analog projects submitted to tt06 to ttsky26a (each at its submitted commit) found the top cell at `mag/<top>.mag` in 120 of the 130 that have one; Magic run from `mag/` (`../gds`, as the spec page says) in 124. Schematics are in `xschem/` in 86 of 106, with `xschem/xschemrc` (57 of 68) and xschem netlists in `xschem/simulation/` (61). Hand-written testbenches have no majority; `sim/` (19) is the most common. No official source names a directory. tt-support-tools' `magic_init_project.tcl` writes `gds/` and `lef/` relative to Magic's working directory, which disagrees with the spec page; 13 projects have stray `mag/gds/` or `mag/lef/` from it.

## Options

**Where tools live.** Install into the user's environment as the guide does (`~/ttsetup`), or keep everything in TapeLoop's directory. CLAUDE.md requires the latter.

**How a tool gets what it needs.** Download on first use, or check first and show the commands. CLAUDE.md requires showing the command before the first download, and a tool call may come from the model in a mode with no UI.

**Lint.** The guide has no lint command. Run Verilator directly (another host dependency, and not the configuration CI uses), or run LibreLane's own lint steps, which hardening starts with and CI prints.

**Analog file layout.** Keep finding files only by extension, or fix a convention. Real projects mostly agree (fact 11), but about one in ten does not.

**Precheck.** Run it locally in Docker with its Nix environment, or leave it to CI.

## Decision

### The managed environment

```
~/.tapeloop/toolchain/         (~/.tapeloop/tools until 2026-11-26; see Amendments)
  venvs/librelane-<version>/   tt-support-tools' requirements and LibreLane at the pin
  venvs/tt-support-tools/      the same without LibreLane (templates that pin none)
  venvs/cocotb-<hash>/         one per distinct test/requirements.txt
  pdk/librelane-<version>/     PDK_ROOT for digital templates (fact 6)
  pdk/precheck-<hash>/         PDK_ROOT for templates without LibreLane: the pin's precheckPdk
```

Docker images stay in Docker's own storage. Tools run with `python tt/tt_tool.py` (fact 5), the environment's `bin/` first on `PATH`, the guide's three variables, Homebrew's library directory in `DYLD_FALLBACK_LIBRARY_PATH` on macOS, and without `PI_PACKAGE_DIR`.

Two pins are added to `data/versions.json`: `precheckPdk` per template, from `precheck/action.yml` at the shuttle ref. The registry gains `gateLevelNetlist` for digital templates (fact 7).

### Doctor

`packages/shared/src/eda/doctor.ts` checks, in order: Docker (and, when the current context does not answer, another context that does), tt-support-tools in `tt/`, the git repository (fact 3), Python 3.11 or 3.12 (tt-support-tools' `numpy==1.26.4` has no wheels after 3.12), the managed environment, Cairo, LibreLane at the pin, `PDK_ROOT`/`PDK`/`LIBRELANE_TAG`, the PDK enabled at the right version, the LibreLane image, a project outside the home directory, Icarus Verilog, the cocotb environment and the PNG tools. Analog templates check Magic, netgen, ngspice, xschem and KLayout and offer no fix for them.

Each failed check offers a fix: exact commands. `tapeloop doctor` asks before each fix in a terminal, runs it with the terminal attached, and checks again, because fixes build on each other. `/doctor` does the same with `ctx.ui.confirm`; fixes that need a terminal (`sudo apt-get`) are shown for the user to run with `!`. Without a UI nothing runs.

`tapeloop doctor --check-pins` reads the guide, tt-gds-action's `action.yml` on `main` and at each shuttle ref, `precheck/action.yml` at the ref, newer shuttle tags, and each template's `HEAD` and `gds.yaml`. It warns, never re-pins, and exits 1 when something moved.

### Tools

| Tool | Runs | Stage recorded |
|---|---|---|
| `tt_harden` | `--create-user-config`, `--harden`, `--print-warnings` | harden |
| `tt_lint` | LibreLane with `--to Checker.LintWarnings` in `runs/lint/` | none |
| `tt_test` | `cd test && make -B` | rtl-test |
| `tt_gl_test` | `--print-top-module`, copy `gateLevelNetlist`, `make -B GATES=yes` | gl-test |
| `tt_render` | `--create-png` with `--project-dir`, in the run directory | none |
| `tt_view` | a local KLayout with the PDK's layer file; else, on Linux with `DISPLAY`, `--open-in-klayout` or `--open-in-openroad` | none |
| `tt_docs_check` | `--check-docs`, with `--pdk` only when the docs workflow passes one | docs |
| `tt_analog_check` | the spec's mechanical rules (below) | export |
| `tt_analog_drc` | Magic DRC, `drc(full)`, Euclidean | drc |
| `tt_analog_lvs` | Magic extraction, xschem netlist or a given SPICE file, netgen with the PDK's setup | lvs |
| `tt_analog_sim` | `ngspice -b` on a testbench (an xschem `.sch` is netlisted first) | simulation or post-layout-sim |

Before running, a tool runs the doctor checks it needs. If one fails, a tool with a UI shows the fix commands in a confirmation and runs them only when the user agrees; a tool without a UI returns the commands and runs nothing. This is how "show the command before the first download" holds for the PDK, the image and the Python packages.

A tests' pass needs a `results.xml` newer than the run with every test passed, because `make` succeeds even when tests fail (the template's `test.yaml`). Magic runs in the run directory with the layout's directory on its search path, so `.ext` files and netlists never land in the project; a missing report is a failure whatever Magic's exit code (fact 9).

### Runs and summaries

Each run writes `.tapeloop/runs/<timestamp>-<tool>/`: one log per step (`01-create-user-config.log`, `02-harden.log`, …), copies of the reports its summary cites under `reports/`, and `run.json`. `.tapeloop/runs/.gitignore` and the `.tapeloop/.gitignore` written by new projects keep them out of git. Runs stream progress through the tool's update callback (LibreLane's step names for a harden), stop the whole process group on cancel (SIGTERM, then SIGKILL), stop any LibreLane container still working in the project, and record a cancelled run as failed with the summary "cancelled".

The model gets a headline, a small JSON summary and where the logs are. The harden summary holds utilisation (cited at its `GPL-0019` line), cell count, worst setup and hold slack, Magic, KLayout and router DRC counts, LVS errors, antenna violations, the GDS and netlist paths, and up to ten warnings: `--print-warnings`' synthesis and clock warnings, Verilator's, then LibreLane's `warning.log` grouped by tool code. Each warning cites a path and line in the run's report copies, which a later harden cannot overwrite.

### Analog

The convention, by fact 11: the top cell `<top_module>.mag` in `mag/`, with Magic run there; schematics in `xschem/` with `xschemrc`; hand-written testbenches in `sim/`. Files are still found by extension, preferring these directories, so the other projects keep working. Hand-written SPICE testbenches in `sim/` (`*.spice`, `*.cir`, `*.sp`) are inputs of `simulation` and `post-layout-sim`; xschem's own netlists are outputs and are not.

`tt_analog_check` checks: info.yaml with TapeLoop's validator (tiles, top module, analog pins); `gds/<top>.gds`, `lef/<top>.lef` and the `src/project.v` stub; the GDS top cell's name; no shapes on any `met5.*` or `via4.*` layer, by the PDK's KLayout layer file; hierarchy (a warning for a flattened top cell); the LEF size and every signal pin's layer and rectangle against tt-support-tools' DEF template for the tile size and supply; VGND, VDPWR and (exactly when `uses_vapwr`) VAPWR as vertical met4 stripes at least 1.2 µm wide, starting within 10 µm of the bottom and reaching within 10 µm of the top. It returns a checklist for what a person must confirm: floating digital outputs, the analog path limits, the supply drop, Magic's version, which ua pins are wired, and post-layout simulation.

### Precheck

Left in CI for now: `tt_precheck` is not built. See Consequences.

## Consequences

- A project TapeLoop did not create needs `git init` and a commit before it can be hardened; doctor offers that.
- Each LibreLane version and each precheck PDK version costs its own download (the sky130 and gf180mcu PDKs are 2.1 GB and 3.8 GB unpacked; the images are about 7 GB each in Docker).
- `tt_view` cannot show OpenROAD's GUI on macOS. KLayout works when installed locally.
- `tt_lint`, `tt_render` and `tt_view` record no stage: none of them is a step of the flow.
- The analog convention is a default, not a rule. A project laid out differently still works; the agent should use the convention for new files.
- Precheck: the Nix environment works (fact 10), but `precheck.py` also needs pip packages that CI installs outside Nix, and the KLayout Python module did not install inside the `nixos/nix` image. Building `tt_precheck` means solving that (a different base image with Nix installed, or KLayout's Python module from Nix), pinning the image in `data/versions.json`, downloading the precheck PDK versions, and making the precheck stage local. That is the owner's call.

## Amendments

### 2026-11-24: the owner's decisions; simulation without a local simulator

Decided by the project owner after reviewing this ADR.

- **Precheck stays CI-only**, to be revisited (CLAUDE.md, Open questions, records what is known).
- **Docker images stay in Docker's own storage.** Doctor's "TapeLoop's Docker images" item lists every image TapeLoop pulls or builds (the LibreLane images for the pinned versions, the simulation base image and the simulation image), which are present and their sizes, and prints `docker image rm …` for them. The pull or build command is still shown before the first pull.
- **The analog convention and tools without a stage** (`tt_lint`, `tt_render`, `tt_view`) are accepted.
- **The git fix** shows, before the user decides, the files the first commit will hold: git lists them itself against a scratch repository (`git ls-files --others --exclude-standard`), so the project's `.gitignore` applies. `tt/`, the tt-support-tools clone, is a repository of its own and is left out (`git add -A -- . ':(exclude)tt'`).
- **Python 3.11 or 3.12 only**, everywhere. Doctor rejects any other interpreter with the reason, and an existing managed environment made with another version is offered to be remade.
- **Simulation without a local simulator.** `tt_test` and `tt_gl_test` use Icarus Verilog when it is installed. Otherwise they run the same `make` in a container built from a pinned image: `simulation` in `data/versions.json` holds the base image by digest (`ubuntu:24.04@sha256:9c7f200c…`, Ubuntu 24.04.5) and the exact Icarus Verilog package (`12.0-2build2`). TapeLoop writes the Dockerfile into `~/.tapeloop/tools/sim/<hash>/` and builds `tapeloop-sim:<hash>` (the hash of the recipe) on the user's agreement; it adds `make`, Python 3 with its headers and a compiler, because cocotb builds from source on Linux arm64. The container runs as the user, with the home directory mounted at the same path, so the project, the PDK root and the cocotb environment (`venvs/cocotb-<hash>-sim-<hash>`, made inside the container on the user's agreement) keep their paths, and `results.xml` and every path in it are the same as a local run. The summary is the same shape either way; its `simulator` field says which mode ran. Doctor's "Simulator" item says which mode tests will use. The LibreLane image was not used: it has Icarus Verilog but no compiler, so cocotb does not install in it.

### 2026-11-24: harden warnings cite the step log that names what they count

LibreLane's `warning.log` collects each warning as one line, without the lines the tool printed after it: `[RSZ-0020] found 2 floating nets.` names no nets there, while the resizer's own log (`32-openroad-repairdesignpostgpl/openroad-repairdesignpostgpl.log`) lists `VGND` and `VPWR` on the next two lines. In the first live run the agent passed over the warning; in the second it found the names only by searching `runs/wokwi/`, which the next harden overwrites. Decided by the owner (ADR 0008, Amendments, second revision), and built:

- `tt_harden` finds, for each `warning.log` message in its summary, the step log that first printed it (`flowWarningSources` in `packages/shared/src/eda/digital.ts`, one read per step log), keeps that log in the run's `reports/` with the others, and cites it, with the indented lines that follow as `details` (at most 20).
- A message no step log printed, such as LibreLane's own notes on `PNR_SDC_FILE` or `VSRC_LOC_FILES` (which appear only in `flow.log`), keeps its `warning.log` citation.

### 2026-11-24: synthesis only, narrowed test runs and VCD waves (skills Batch B)

The prototype skill estimates area before a tile size is chosen, and the diagnosing-bugs skill reads waveforms and runs one failing test at a time (`docs/plans/skills-batch-b.md`). Approved by the owner with that plan. Facts:

- The templates' `test/Makefile` sets `FST ?= -fst` and cocotb's `Makefile.icarus` passes `$(FST)` to vvp (cocotb `v2.1.0`, `src/cocotb_tools/makefiles/simulators/Makefile.icarus`); `tb.v` dumps to `tb.fst`. FST is a binary format.
- cocotb 2.0.1 and 2.1.0 (the templates' `test/requirements.txt` pins) read `COCOTB_TEST_FILTER` as a regular expression searched in each test's full name, `<module>.<test>`, and the deprecated `COCOTB_TESTCASE` as a comma-separated list, each entry becoming the expression `<entry>$` (`src/cocotb/regression.py`). cocotb's `Makefile.inc` writes both unquoted into the simulator's shell command (`COCOTB_ENV`), so a filter with `(`, `|` or `$` breaks it: the first integration run failed with "COCOTB_TEST_MODULES … is not defined or empty".
- A harden's `Yosys.Synthesis` step writes `reports/stat.json` with the design's cell count, cell area and cells by type; the step's `config.json` holds `DIE_AREA`, which tt_tool.py takes from tt-support-tools' `tech/<pdk>/tile_sizes.yaml` for `info.yaml`'s tiles (`project.py`, `get_tile_sizes`). The step's configuration does not carry `PL_TARGET_DENSITY_PCT`; the project's `src/config.json` does.

Decided and built:

- **`tt_test` and `tt_gl_test`** take `tests` (cocotb test function names, checked to be identifiers and sent as `COCOTB_TESTCASE=[.]a,[.]b`, which runs exactly those; cocotb logs a deprecation warning for the variable) and `waves: "vcd"` (`make … FST=-vcd`, so vvp writes VCD to the same file name; the dump is also kept in the run's `reports/`, as `tb.vcd` since 2026-11-25, named for what it holds). A run narrowed by `tests` records no stage: a subset passing is not the stage passing.
- **`tt_wave`** reads a VCD (`packages/shared/src/eda/wave.ts`): without signals it lists them; with signals it gives each one's value at the window start and every change in the window (vectors in hex with the decimal, x and z kept); with `against` it gives where each signal first differs between two dumps, for an RTL run against a gate-level run. It refuses FST and says to re-run with `waves: "vcd"`; the plan's `fst2vcd` fallback was left out, because no converter is installed here to check its interface against.
- **`tt_synth`** runs LibreLane as `tt_lint` does, with `--to Yosys.Synthesis` in `runs/synth/`, and reports cell count, cell area, the most-used cells, and the cell area as a share of the die for the current tile size and for each size the template offers (read from the project's `tt/tech/<pdk>/tile_sizes.yaml` at run time; TapeLoop stores no tile dimensions). It records no stage: a harden adds buffers, the clock tree and other cells (the PWM test design synthesised to 139 cells and hardened to 190), so a harden's utilisation is the measurement.
- In a sub-agent (ADR 0009) `tt_synth`, like `tt_harden`, is blocked: only the parent runs it.
- A docker integration test (`packages/shared/test/integration/eda-synth-waves.test.ts`) runs both on a sky project.

### 2026-11-24: COCOTB_TESTCASE accepted, and guarded against a cocotb that ignores it

The owner accepted `COCOTB_TESTCASE` for now, with test names checked to be plain identifiers, and asked that an upgrade cannot break test selection silently. Built:

- `COCOTB_TESTCASE_VERIFIED` (`packages/shared/src/eda/digital.ts`) lists the cocotb versions checked: 2.0.1 and 2.1.0. A unit test reads each digital template's `test/requirements.txt` from the fixtures, which follow the pins, and fails with the steps to check a new version when a template pins another. (The analog template pins cocotb 1.8.1 in its `test/`, but `tt_test` is digital-only.)
- At run time, a narrowed run fails, with the reason in its headline, when `results.xml` lists a test that was not named ("Test selection did not work: … This cocotb version does not honour COCOTB_TESTCASE") or lacks one that was.
- The docker integration test adds a second test that fails if it runs, and passes only when the named test ran alone: it passed on cocotb 2.1.0.
- Follow-up in CLAUDE.md: move to `COCOTB_TEST_FILTER` once cocotb quotes it in `Makefile.inc`.

### 2026-11-25: analog tools in a pinned image, judged simulations, declared testbenches

The chip-skills session (`docs/plans/chip-skills.md`, approved by the owner with changes) finished the analog side. None of Magic, netgen or ngspice is installed on the development machine.

**Facts, checked 2026-11-25.**

- CI's precheck runs in tt-support-tools' `precheck/default.nix`, whose base nixpkgs is `cee01fe2c16d…`; its `magic-vlsi` is 8.3.568. That nixpkgs has no VLSI netgen (its `netgen` package is the NETGEN mesher). The precheck action checks tt-support-tools out at `main` by default (tt-gds-action `precheck/action.yml` at `ttsky26d`, `tools-ref`).
- `ghcr.io/librelane/librelane:3.0.14` has Magic 8.3.623, netgen 1.5.316 and KLayout, and no ngspice or xschem.
- RTimothyEdwards/magic tag 8.3.568 is commit `0ac4d3a4…`; RTimothyEdwards/netgen tag 1.5.316 is `b76c9a17…`. Ubuntu noble's ngspice is `42+ds-3build1` (universe).
- Built here (arm64, Docker in Colima) from the pinned Ubuntu base: Magic and netgen from source, ngspice from apt. The first recipe configured Magic `--without-opengl` and built in 149 s (785 MB), and `magic --version` printed 8.3.568, but Magic **segfaulted at startup in batch mode**: its system `.magicrc` binds keys for the `wind3d` window client (`macro wind3d L "level up"`), which exists only with OpenGL, and `MacroDefineByName` then hashes a NULL client name (gdb: `HashFind (key=0x0)` from `windDoMacro`). nixpkgs builds magic-vlsi with OpenGL, so CI never meets it. The recipe now installs the OpenGL headers and configures Magic as nixpkgs does: built here in **228 s**, **1.1 GB**; Magic starts with the sky130A `magicrc`, and the integration test's DRC, extraction, netgen comparison and judged ngspice runs pass in the image. The build's last step now also starts Magic in batch mode and runs a command, which `--version` does not (it exits before the startup files).
- ngspice 42 reads `.spiceinit` from `SPICE_USERINIT_DIR`. It has no `.meas op` (it prints "unrecognized analysis type 'op'" and still exits 0); `.meas tran` and `.meas dc` work.

**Decisions (owner, 2026-11-25).**

- **CLAUDE.md amended.** TapeLoop never installs an analog tool on the host. Magic, netgen and ngspice run locally when installed and otherwise in `tapeloop-analog:<hash>`, built from the `analog` pin in `data/versions.json` on the user's agreement, with the command shown first, as the simulation image is. xschem, KLayout and interactive Magic need a window and stay local-only; doctor reports them. In container mode LVS takes a SPICE netlist of the schematic and testbenches are SPICE files, and the tools say so when xschem is missing.
- **The image** (`packages/shared/src/eda/analog-container.ts`): Magic at CI precheck's version and netgen at LibreLane's, each cloned at its tag and checked against its commit, ngspice from apt at the exact version. Its last step runs each tool and compares its version with the pin, so `docker build` tags nothing unless every tool is right; there is never a half-built image, and a failed build says so (`Fix.onFailure`). `docker build --force-rm` leaves no intermediate containers. The container runs as the user with the home directory mounted at the same path (as `sim.ts` does), so the project, the PDK root and the run directories keep their paths; doctor warns about a project outside the home directory.
- **Doctor.** Magic, netgen and ngspice: "runs locally" (with a note when a local Magic is not CI's version), "runs in tapeloop-analog:…", or a warning that it will once the image is built. One "Analog tool image" check holds the build fix and names the commands it covers; it blocks only the tools that run one of them (`DoctorCheck.covers`), so a missing ngspice never holds up DRC. The analog tools also need tt-support-tools, because the PDK comes through its environment: on a fresh project they offer the clone instead of failing on a missing `magicrc`. The preflight offers chained fixes round by round, each in its own dialog, and stops when a fix that ran did not clear its check. `--check-pins` compares the Magic pin's nixpkgs with `precheck/default.nix`.
- **Pass criteria: the tool judges.** Limits are declared once, in a table at the end of `docs/spec.md`'s Verification section: `| Testbench | Stage | Measurement | Min | Max | Unit |` (`packages/shared/src/eda/limits.ts`). Testbenches hold `.meas` names and never a limit, so a spec and a testbench cannot disagree, and the limits sit where agreed values already live. Min and Max take SPICE suffixes; `—` leaves a side open. A run passes only when every row is inside its limits; it fails when a measurement is outside or was not produced, or ngspice fails; otherwise (rows with no limits) it is "ran, not judged", recorded as `unjudged` (ADR 0003, Amendments, 2026-11-25), which never passes. Measurements no row names are listed as `unjudged`.
- **Evidence only from declared testbenches.** The testbenches named in the table are the declared ones. `tt_analog_sim` without `testbench` runs all of them for the stage and records it; with `testbench` it runs that file and records nothing, like `tt_test`'s `tests`, judged by its own rows or by `limitsFrom` (a shrunk copy judged against the original's limits); `record: false` runs the declared set without recording. With nothing declared, or a table with problems, it runs nothing and says exactly what to add before offering any setup.
- **ngspice and the PDK.** The tool copies the PDK's `libs.tech/ngspice/spinit` into the run directory and points `SPICE_USERINIT_DIR` at it unless the testbench's directory has its own `.spiceinit`, and reports the model library (`models`) for testbenches to include.

**Found by the live runs** (ADR 0008, Amendments, 2026-11-25, chip session) **and fixed in the same session.**

- **Models by a link TapeLoop keeps.** ngspice expands no environment variables in `.lib` and joins a relative name to the including file's directory, so its `sourcepath` never applies (ngspice `inpcom.c`, `inp_pathresolve_at`, read on `master`; the behaviour was confirmed with 42 in the image). In run 14a the agent spent five runs reaching the models and ended with its own symlink and a README. `tt_analog_sim` now keeps `.tapeloop/pdk/<pdk>`, a link to the pinned PDK in a git-ignored directory (`ensureIgnoredDir`), which follows a pin change on the next run, and its summary gives `models` and `modelsInclude`, the `.lib` line relative to the testbench's directory. Home is mounted at the same path, so the link resolves in the image too.
- **The Verilog stub stays a blackbox.** The same run added `assign` statements to `src/project.v`, which https://tinytapeout.com/specs/analog/ (fetched 2026-11-25) calls "the verilog stub. This file is used to 'blackbox' your design". `tt_analog_check` now warns, with the line, about `assign`, `always`, `initial` or an instance there; implement and design-review say unused outputs are tied to ground in the layout.
- **Container commands are shown with absolute paths**, so they run again as shown (run 13c showed `-w sim`).

**The owner's decisions on the first chip session (2026-11-25), and what the evidence showed.**

A new survey (the earlier one kept no files): every project with analog pins in the shuttle index (`https://index.tinytapeout.com/<shuttle>.json`) of tt06, tt07, tt08, tt09, ttsky25a, ttsky25b and ttsky26a, 161 projects, each read at its submitted commit with `gh api …/git/trees/<commit>?recursive=1` and `src/project.v` from raw.githubusercontent.com; 156 have the file. ttihp26a's four analog projects are left out (TapeLoop's analog template is the SKY one).

- **Logic in `src/project.v` is a note, not a warning.** 81 of the 156 stubs hold only the declaration; 75 hold `assign`s or instances, such as `tt_um_ctw_ldo` (ttsky26a), which ties `uo_out`, `uio_out` and `uio_oe` with `assign`, and `tt_um_mosbius` (ttsky25a, ttsky25b, ttsky26a), which instances its analog cell. Accepted projects do it often, so `tt_analog_check` lists it under `notes` (nothing to account for) and says the layout, not the stub, is what is made, so unused outputs are tied there.
- **The hand-written circuit netlist lives in `netlist/<top_module>.spice`.** 50 of the 160 projects with a readable tree keep a SPICE netlist named after the top cell; most are Magic's layout extraction in `mag/` (29) or xschem's own export in `xschem/simulation/` (9); hand-written or exported schematic netlists are spread over `netlist/` (3), `spice/` (3), `sim/` and others. No convention, so the owner's choice holds: a folder of its own, because xschem writes its own netlists in `xschem/`. The file's first lines say it was written by hand and is replaced by xschem's export once the schematic is drawn; `tt_analog_lvs` uses it when there is no `.sch` and says which source it compared (`schematicSource`, and the headline). `netlist/**` is an input of `simulation`, `lvs` and `post-layout-sim`.
- **The `.tapeloop/pdk` link is accepted**, on two conditions, both built: TapeLoop recreates it when it is missing (at each `tt_analog_sim` run, in doctor's "PDK link for testbenches" item, and at session start in an analog project), and the project's own docs say how to run a testbench without TapeLoop. `tt_analog_sim` writes `sim/README.md` with those two lines when the file does not exist; when it exists without them, the summary's `docsNote` gives them and the tdd skill adds them. TapeLoop never edits an existing file there itself.
- **tt/ is excluded locally.** The templates' `.gitignore` does not list `tt/`, so git showed the clone as untracked. Doctor (and so every tool's preflight, after the clone fix) adds `/<project path>/tt/` to the repository's `.git/info/exclude` (`git rev-parse --git-path info/exclude`), once, and never touches the template's `.gitignore`.
- **The live-run driver** is kept as a development tool in `tools/live-driver/` (outside every workspace), with its run files and their expected dialogs; the package-contents test checks no package packs it.

### 2026-11-25 (chip session 2): LVS fails on property errors; xschem's LVS mode

The second chip-skills session's research (`docs/plans/chip-skills.md`, section B) read netgen's tutorial and xschem's manual and found two faults in `tt_analog_lvs`. The owner asked for both to be settled before the session ended.

**Property errors pass LVS.** netgen's tutorial shows a comparison whose devices differ only in size ending "Result: Circuits match uniquely." with "The following cells had property errors", and says "property mismatches don't prevent a successful network topology comparison" (http://opencircuitdesign.com/netgen/tutorial/tutorial.html, tutorial 7). Checked for real on 2026-11-25: netgen 1.5.316 in `tapeloop-analog`, with the sky130A PDK's `sky130A_setup.tcl` (`precheckPdk` `0536d02d`), comparing two netlists of one inverter that differ only in the pfet's width (4 against 2), wrote "Netlists match uniquely with property errors.", the property line (`w circuit1: 4   circuit2: 2   (delta=66.7%, cutoff=1%)`), then "Final result: Circuits match uniquely." and "Property errors were found.". `parseNetgenLvs` read only the final result, so it would have recorded LVS passed with the wrong transistor sizes.

- **Decided and built**: a comparison with property errors fails (`LvsResult.propertyErrors`, `matched` false). Each differing property becomes a cited problem (`<device> vs. <device>: w circuit1: 4 circuit2: 2 …`) and the headline says "LVS failed: the connections match but device properties differ". The two reports and their netlists are fixtures (`packages/shared/test/fixtures/analog/reports/lvs-property-*`), with a parser test and a tool test.
- **No false pass so far.** Every netgen report in the repository and on the development machine was read again: the sky, gf and ihp harden fixtures (LibreLane's own LVS) and `lvs-property-same.rpt` have no property errors; `lvs-mismatch.rpt` and `lvs-empty-layout.rpt` failed already. No scratch project under `~/tapeloop-live/` has run `tt_analog_lvs` or recorded an lvs stage, and the container integration test asserts no verdict. The digital harden's `lvsErrors` comes from LibreLane's metric, not this parser; whether LibreLane counts property errors there was not checked.

**xschem has no `--lvs_netlist` option.** `tt_analog_lvs` passed it to make xschem write the top level as a `.subckt`. xschem's manual does not list it (https://xschem.sourceforge.io/stefan/xschem_man/run_xschem.html), and neither does xschem's own source: `src/options.c` and `src/xschem.help` at tag 3.4.7 (`92dd8fe5`) and at `master` (`4d38c64d`) have no `lvs` option, and an unknown option is answered with "Unknown option" and ignored. The LVS mode is the Tcl variable `lvs_netlist` ("Simulation → LVS netlist: top level is a subckt" in the manual; read in `src/xinit.c`), and `--tcl` runs a command "after sourcing xschemrc".

- **Decided and built**: xschem runs with `--tcl 'set lvs_netlist 1'` (`XSCHEM_LVS_TCL`), and a test checks the arguments.
- **Not confirmed by a run.** xschem is not installed on the development machine and never runs in the image, so this path has not run with a real xschem. Every LVS summary whose schematic xschem netlisted carries a note saying so (`XSCHEM_LVS_UNVERIFIED`), and what to check if netgen reports the top cell missing. The analog-flow skill's `STEPS.md` gives the person the same command.

### 2026-11-25: the owner's decisions on chip session 2

Decided by the owner after the session's report, and built.

- **Shuttle tags re-pinned.** The templates' workflows and CI follow tt-gds-action's tags, which now all point to `df73a1e7`. Each template pin records that commit as `shuttleCommit`. At `df73a1e7` the LibreLane defaults (3.0.14, and 3.1.0.dev4 for ihp-sg13cmos5l) and the precheck PDK versions (sky130A `0536d02d`, gf180mcuD `e8daeda7`, ihp-sg13cmos5l `89d42ee6`) are unchanged. What TapeLoop derives from the refs at run time, re-run support for a failed viewer job, now says "supported" for all three; ADR 0005 (Amendments) says what changed for the viewer. `doctor --check-pins` reads the tags with `git ls-remote --tags` and warns, with a compare link, when one points elsewhere than `shuttleCommit` (`parseTagCommits`; a unit test moves the tag and checks the warning, and that an unmoved tag is "ok").
- **Shuttle status recorded, never blocking.** https://tinytapeout.com/chips/ lists TTIHP27a only under "Future Chips" (March 2027), so no shuttle is open for the ihp template. Each template pin records `shuttleStatus` (`open` with its closing date, `future` with the page's estimated deadline, `closed`, or `unlisted`) and the date checked (`packages/shared/src/shuttle.ts`). The template chooser and the RPC list show it on every template and still offer every one; `tt_status` prints a "Shuttle:" line; readiness carries it, and a ready project whose shuttle is not open says so plainly on its submit line ("ready, but no shuttle is open for this template"); template-select and `/shuttle-submission` read it and still check the page. An open status whose closing date has passed reads as closed. `--check-pins` re-reads the page and, when a status changed, warns and prints the new `shuttleStatus` entry; like every pin, it is written to `data/versions.json` by a TapeLoop release, never by the check.
- **Post-layout extraction stays manual, capacitance only** (accepted): analog-flow's hand-over names it as the person's third step, with `STEPS.md`'s commands, and says the post-layout simulation sees capacitance, not wire resistance. `docs/unverified.md` lists post-layout simulation from a drawn layout as not yet run.
- **Tile prices**: the calculator link, never a price (accepted).
- **Icarus Verilog: not matched; a follow-up.** CI's gate-level job installs Tiny Tapeout's own Icarus Verilog 13.0 from a release asset, `iverilog_13.0-1_amd64.deb` (tt-gds-action `gl_test/action.yml` at `df73a1e7`; TinyTapeout/iverilog, a fork of steveicarus/iverilog, tag `v13.0` = `dfeee909`, whose only release asset is that amd64 package). The template's own `test.yaml` installs Ubuntu's iverilog for the RTL tests, which is what the simulation image pins (`12.0-2build2`). Matching CI would mean two simulators in the image, one built from the fork's source for arm64 and chosen for gate-level runs only, so it is not straightforward. Recorded instead: `simulation.ciGateLevelIverilog` (13.0), and `--check-pins` reads `gl_test/action.yml` at each shuttle ref, reports both versions as information, and warns when CI's changes. CLAUDE.md holds the follow-up.
- **Not yet verified with real tools**: `docs/unverified.md` lists every tool path that has not run with the real tool (xschem's LVS netlist and `.sch` testbenches, local Magic, netgen and ngspice, DRC and LVS on a layout with devices, post-layout simulation from a person's extraction, `tt_view`, `tt_render`, CI's gate-level Icarus, the UI in real terminals), with what was checked instead. The README links it.

### 2026-11-25: cancelled, runtime-lost and refused runs are void (end-to-end test, D4)

Decided by the project owner; it supersedes "record a cancelled run as failed with the summary 'cancelled'" under Runs and summaries. The project model's side is in ADR 0003 (Amendments, void runs).

- **Cancelled** runs (Esc, `/agents`, the tool's abort signal) still stop the process group and any LibreLane container, and are recorded **void**, not failed: the stage keeps its previous results. `run.json`'s outcome stays `cancelled`.
- **The container runtime went away.** When a run fails and one of the last 80 lines of its main log says the client lost the daemon ("Cannot connect to the Docker daemon", "Error waiting for container", "error during connect", "Is the docker daemon running?", a `docker.sock` refusal, "the client connection is closing"; `runtimeLostLine` in `packages/shared/src/eda/flow.ts`), the run is void and its headline says so, citing the log line: "tt_harden stopped because the container runtime went away during the run (…). This is not a result about the design. Start the container runtime, check it answers, then run it again." It names no Docker product: the machine may run Colima, Docker Desktop or another. `run.json`'s outcome is `void`. In the end-to-end test the line was `Error waiting for container: Canceled: grpc: the client connection is closing`.
- **Preconditions.** `tt_gl_test` with no netlist ("… does not exist. Run tt_harden first."), and `tt_analog_drc` and `tt_analog_lvs` refused before Magic runs (no top module, no layout, no PDK, no xschem, a missing schematic) return `void: "precondition"`. Failures after a tool ran (Magic, netgen, xschem, `--print-top-module`) are results, as before.
- The tool's details report a void run as `blocked`, as a refused setup is.

### 2026-11-25: gate-level tests run CI's Icarus Verilog 13 (end-to-end test, F5)

Decided by the project owner, after CI's result was known. Facts:

- On ihp, the simulation image's Icarus Verilog 12.0 cannot simulate a design with flip-flops: the `sg13cmos5l` cells clock their data through `delayed_CLK`, `delayed_D` and `delayed_RESET_B`, which only `$setuphold` and `$recrem` drive (`libs.ref/sg13cmos5l_stdcell/verilog/sg13cmos5l_stdcell.v` in the pinned PDK), and 12.0 leaves them undriven, so every flip-flop stays X. The end-to-end ihp counter failed 4 of 4 locally (also with `-gspecify`). The integration test hardens the template's adder, which has no flip-flops, so it never showed.
- CI's `gl_test` (tt-gds-action `gl_test/action.yml` at `df73a1e7`) installs `iverilog_13.0-1_amd64.deb` from TinyTapeout/iverilog's `v13.0` release; the tag is commit `dfeee909ed9f20b4870dd93423156c0170c0e1ff`. On the same commit (`f335d07`) CI's gate-level job passed all four tests (run 45558516203, `gatelevel_test_results`).

Decided and built:

- **The simulation image builds that Icarus Verilog from source** for gate-level runs: `git clone` TinyTapeout/iverilog, check out and verify the pinned commit, `sh autoconf.sh && ./configure --prefix=/opt/tt-iverilog && make && make install`, then check that `iverilog -V` says version 13.0, so a wrong build tags nothing. Ubuntu's 12.0 stays for RTL tests, as the template's test workflow installs it. Pin: `simulation.gateLevel` in `data/versions.json` (repository, tag, commit); a unit test keeps its tag equal to `ciGateLevelIverilog`, which `doctor --check-pins` compares with CI's `gl_test/action.yml`.
- **Gate-level runs in the container put `/opt/tt-iverilog/bin` first on `PATH`** (`containerPath(venv, true)`), and their summary's `simulator.version` names it ("Icarus Verilog 13.0 (TinyTapeout/iverilog v13.0)"). Every template's gate-level runs use it.
- **Measured** (arm64, Colima): a clean build of the image took 227 s; the image is 825 MB against 692 MB before (`docker images`). The image's tag is the recipe's hash, so existing users are offered the build once, with its command, and their cocotb environment for the new image after it.
- **Confirmed live**: the ihp counter's gate-level test passed 4 of 4 locally after the rebuild, through TapeLoop's own setup dialogs (`e2e-f5-ihp-gl13`).
- A local Icarus Verilog, when installed, is still used for both, whatever its version; doctor says which runs.

### 2026-11-26: the tool directory is ~/.tapeloop/toolchain

A defect fix, made at the owner's request. Started from the home directory, `tapeloop` printed "Warning: Project tools/ directory contains custom tools. Custom tools have been merged into extensions.", links to Pi's migration guide and documentation, and "Press any key to continue..." before its screen, and waited for a key.

Facts, from Pi 1.6.0 (`dist/migrations.js`, `dist/config.js`, `dist/core/trust-manager.js` and the resource loaders), reproduced with the launcher in a sandbox home:

1. On every start Pi runs `runMigrations(cwd)`. `migrateExtensionSystem` looks at the agent directory (`~/.tapeloop/agent` under TapeLoop) and the project config directory, `join(cwd, CONFIG_DIR_NAME)`, which is `<cwd>/.tapeloop` under TapeLoop's branding (ADR 0001, fact 3). In each it renames `commands/` to `prompts/`, and warns about `hooks/` and about a `tools/` holding anything but `fd`, `rg` and hidden files. `showDeprecationWarnings` prints the warnings with the two links and waits for a key. No option turns the check off.
2. Started in the home directory, the project config directory is ~/.tapeloop itself, so TapeLoop's managed `tools/` (venvs, pdk, sim, analog) was read as old custom tools.
3. Pi also reads `<cwd>/.tapeloop/` for `settings.json`, `mcp.json`, `extensions`, `skills`, `prompts`, `themes`, `SYSTEM.md`, `APPEND_SYSTEM.md` (the first eight also make it ask whether to trust the folder) and `npm` and `git` for project-local packages. Its agent directory holds `auth.json`, `settings.json`, `models.json`, `mcp.json`, `keybindings.json`, `trust.json`, `sessions`, `bin`, `tools`, `tmp` and the resource directories; TapeLoop puts nothing there itself.
4. In the old directory, only text files name its absolute path: the Python environments' `bin/` scripts (shebangs and `activate*`) and, for environments made with `python -m venv`, `pyvenv.cfg`. Compiled `.pyc` files name it only for tracebacks. The PDK roots' links into `ciel/` are relative. TapeLoop's images are tagged by a hash of their Dockerfile, not by the build directory, and containers mount the home directory at the same path.

Decision:

- **The managed directory is `~/.tapeloop/toolchain`** (`TOOL_DIR_NAME` in `toolenv.ts`). Nothing TapeLoop keeps in `~/.tapeloop` (`agent`, `pi-identity`, `tapeloop.json`, `toolchain`, the tests' `tmp`) or in a project's `.tapeloop` is a name of fact 3 or fact 1 (`PI_PROJECT_CONFIG_NAMES` in `move-tools.ts`).
- **Existing installs are moved, never copied.** Before Pi starts, for `tapeloop`, `tapeloop new` and `tapeloop doctor`, the launcher renames `~/.tapeloop/tools` to `~/.tapeloop/toolchain` (`moveLegacyToolDir`), one rename inside ~/.tapeloop, so the directory moves whole or not at all. It does so only when the old directory holds nothing but `venvs`, `pdk`, `sim` and `analog` (and hidden files), the new one does not exist, and no running process's command line names the old path (`ps`); a symbolic link is moved as a link. Otherwise, or if the rename fails, both stay as they are and TapeLoop says why on stderr; `tapeloop doctor`'s "Tool directory" check fails with the reason and the `mv` command.
- **Moved environments are repaired by doctor.** The `venv-paths` check finds environments whose scripts name another directory than their own and offers one command per environment, shown first: `perl -pi` replacing the recorded path with the real one in exactly the files that name it, both paths passed as arguments. Every tool that runs in a managed environment waits for it (`TOOL_CHECKS`). If an environment still fails, removing it lets doctor rebuild it.
- **Projects** keep working: a `.tapeloop/pdk` link pointing into the old directory no longer matches and is recreated on the next analog run or doctor (`linkPdk`). Docker images are reused as they are.
- **The guard** allows writes in `~/.tapeloop/toolchain` instead (ADR 0007, Amendments).
- **Tests.** The pi-upgrade-gate suite reads Pi's source for the names of facts 1 and 3 and fails when TapeLoop's list misses one or TapeLoop uses one; it starts the TUI from the home directory, an empty directory and a project, each with everything TapeLoop keeps, and from a home directory with the old `tools/`, and checks that no migration warning, "Press any key", trust prompt or mention of Pi or its repository appears; a control shows Pi's warning still appears for a real custom-tools folder.

Starting in the home directory remains supported (for example to run `/new-project ~/chip`). What it means: Pi treats ~/.tapeloop as the project config directory, so a project-scope setting (`/settings` with project scope, `tapeloop install -l`) is written to `~/.tapeloop/settings.json` or `~/.tapeloop/npm/`, beside TapeLoop's files but under names TapeLoop does not use. TapeLoop writes no project files there: the home directory is never a project (`tapeloop new` refuses a non-empty directory, and the guard treats home as too broad to stand in for one).

### 2026-11-27: `--check-pins` reads through the live readers

`tapeloop doctor --check-pins` now reads each template's HEAD through git's smart HTTP (`packages/shared/src/live/sources.ts`, `readRepoHead`) rather than running `git ls-remote`, and the shuttles through Tiny Tapeout's shuttle API and the chips page, as the startup check does (ADR 0011). A shuttle that differs from the recorded `shuttleStatus` is reported as information, since users see the live value; the record is only the offline fallback. Each finding carries a topic (`template`, `tool`, `shuttle`, `source`) for the weekly report's sections. The tags of tt-gds-action are still listed with `git ls-remote`.

### 2026-11-27: tt_render's description, and environments made through a link

- `tt_render`'s description now says it makes CI's picture (gdstk's drawing in gdstk's colours, no labels, IHP and GF standard cells in a shuffled layer order, colours reduced by pngquant), not a faithful view of the layout; `/view-chip` (ADR 0012) draws the layout with the PDK's colours.
- An environment made by `python3.12 -m venv` through uv's `~/.local/bin` link cannot find its standard library (ADR 0012, fact 14). Without uv, doctor now makes every managed environment with the real path of the Python it found.
- `/view-chip`'s renderer environment, `venvs/klayout-<version>`, is one more managed environment in `~/.tapeloop/toolchain` (ADR 0012).


### 2026-11-30: containers see a linked toolchain

The simulation image's runs, the real check (ADR 0013) and the renderer's container (ADR 0012) mount the home directory at the same path. When the toolchain, a project or a PDK root is reached through a link that leads out of the home (a toolchain moved to another disk and linked back; the tests' throwaway home, which links the real toolchain), the links inside it, ciel's among them, pointed at a place the container did not have: KLayout could not open its rule deck. They now mount the real place of anything linked out of the home as well (`packages/shared/src/eda/mounts.ts`, `homeMounts`), so the same paths resolve inside the container as outside.

Doctor's check for moved Python environments compared paths as written, so environments seen through a linked toolchain looked moved, and its fix would have rewritten them to the linked path. It now compares real paths: an environment is moved only when the directory it names is not the one it is in (`movedVenvs`).

### 2026-12-05: ttihp27a moved; users are told when CI runs other tools; when to re-pin

**What moved.** tt-gds-action's tag `ttihp27a`, which the ihp template's workflows run, is now an annotated tag that peels to `c3bc88b5` (read 2026-12-05 over git's smart HTTP). There `action.yml` installs LibreLane `3.1.0.dev8` for ihp-sg13cmos5l (the pin is `3.1.0.dev4`) and `precheck/action.yml` installs the ihp-sg13cmos5l PDK `e73adb40` (the pin is `89d42ee6`). The `ttsky26d` and `ttgf26c` tags still point to `df73a1e7`. TTIHP27a is under Future Chips on https://tinytapeout.com/chips/ ("March 2027"), with no closing date.

**The owner's decision.** "ttihp27a: do not re-pin yet. The shuttle is not open and its tag is still moving. But tell users: when an IHP project's CI runs newer tools than TapeLoop's local ones, doctor and the project's status say so in one plain line, with both versions, so nobody is surprised when local and CI results differ. Re-pin when Tiny Tapeout announces the shuttle's dates or the tag has been still for two weekly reports, whichever comes first, and have the weekly report say when that condition is met." No pin changed.

**The line for users.** What CI runs is information TapeLoop only displays, so it is read live (ADR 0011, Amendments, 2026-12-05):

- `packages/shared/src/live/sources.ts` reads tt-gds-action's tags over git's smart HTTP (`readGdsActionTags`; `parseTagCommits` reads both that and `git ls-remote`, the peeled `^{}` line winning). Only for a pinned tag that no longer points to its `shuttleCommit` it reads `action.yml` and `precheck/action.yml` at the tag's commit from raw.githubusercontent.com (`readGdsActionAt`), parsed with the parsers `--check-pins` uses (`parseActionDefaults`, `actionLibrelane`, `parsePrecheckPdks`, moved there from `eda/pins-check.ts` and shared). Only 40-hex commits, PDK names and versions of a safe shape (`TOOL_VERSION`) are kept.
- `deriveLive` gives each template `ci` (`ciToolsFor`): nothing when the tag is unknown, still at `shuttleCommit`, or what the action installs there is unknown; else each tool that differs from the pins, LibreLane and the precheck PDK.
- The line (`ciToolsWords`), one sentence with both versions, only for what differs: "CI runs newer tools than TapeLoop does here: LibreLane 3.1.0.dev8 (here 3.1.0.dev4) and the ihp-sg13cmos5l PDK e73adb40 for precheck (here 89d42ee6), because tt-gds-action's ttihp27a tag moved; local and CI results can differ." "Newer" or "older" only from comparing LibreLane versions (`compareToolVersions`, Python's order: dev, alpha, beta, rc, release, post); a PDK commit alone is "other". "(as of 3 December)" when the tags were not read within 6 hours. Nothing in it is IHP-specific: any template whose tag moved gets it.
- Where: `tapeloop doctor` (from `~/.tapeloop/live-info.json`, no request of its own) and `/doctor` (the session's live information) print it as `warn CI tools: …` inside a project of that template, never as a failure; `tt_status`'s project status (`formatProjectStatus`) has it as its own line after the shuttle. A project whose workflows name another tag than the template's pinned shuttle gets no line: the pins say nothing about that tag.

**When to re-pin: the weekly report.** check-pins' tag-moved finding now carries its data (`PinFinding.tag`, `MovedTag`: the tag, the pinned and current commits, the PDK, what the tag installs, and `announced`). `scripts/upstream-report.ts` records since when each moved tag has pointed at its current commit in the issue body (`<!-- upstream-tags: ttihp27a=<commit>@<date> -->`), carried forward from the last issue's body, open or closed, while the commit is the same and reset when it moves; the main flow reads the last issue before it builds the report and passes the record in (`tagsBefore`). A closed issue's body is updated silently when the record changes, so the record is never lost. The condition, with these definitions for the owner to correct:

- **Dates announced:** the live reading of the template's shuttle (`liveShuttleFor`, as the startup check derives it) has a closing date or shows it open, while the recorded `shuttleStatus` has no closing date, only an expected month (`shuttleAnnounced`).
- **Still for two weekly reports:** the commit was first seen by one report and found unchanged by the two weekly reports after it, so at least 14 days after the first report recorded it (`REPIN_STILL_DAYS`). Counting starts with the first report that runs this code: the tag may have moved earlier.

Until it is met, "Information only" says how far along it is ("ttihp27a (ihp): tag still at c3bc88b5 since 2026-12-05 (first seen in this report); re-pin when Tiny Tapeout gives TTIHP27a's dates or on 2026-12-19. …"). When it is met, a "Needs a codebase change" item says which condition, with the date or the days, the tag's commit and what it installs, and how to re-pin, under the key `repin:<tag>:<commit>`, which is new only when the condition becomes met, so one message goes out. The tag's own warnings from check-pins (the tag moved, and LibreLane and the precheck PDK at the tag, marked `atTag`) follow the owner's decision not to re-pin yet: while the condition waits they are listed under "Information only" next to the progress line and do not count toward `moved`, so a report whose only changes they were closes an open issue (keeping the record in its body) or leaves a closed one alone; once it is met, the `repin:` item carries them under its first line. A tag that moves again while waiting starts its count again and stays information.

**Tests.** `packages/shared/test/live.test.ts` (smart-HTTP tags, the action read once and only at a moved commit, nothing when unmoved, unknown or agreeing, the words, the version order, the cache's validation); `eda-env.test.ts` (the finding's data and `announced`); `state.test.ts` (the status line for ihp, none for sky); `packages/cli/test/unit/doctor-eda.test.ts` and `packages/tapeloop-pack/test/eda.test.ts` (both doctors, no request); `scripts/test/upstream-report.test.ts` (first sighting, carried forward, reset, met at 14 days and not 13, met by announced dates, one message, a closed issue's record, nothing for unmoved tags; the tag's warnings as information while waiting with `moved` false, carried by the re-pin item once met, and a tag that moves again while waiting).

### 2026-12-05: `tt_analog_drc` reads a GDS as precheck does

At tt-support-tools `53ac72e`, CI's "Magic DRC" (sky130A) fails when Magic's output has a GDS read error, a shape on a layer the tech file's cifinput does not map, which Magic skips while still exiting 0 (`precheck/precheck.py:55`, 93-97). `tt_analog_drc` reads `gds/<top>.gds` only when there is no `.mag`; there it read the GDS read-only, which keeps Magic from reporting such shapes (magic 8.3.568 `calma/CalmaRdpt.c:1233`). It now reads it as precheck's `magic_drc.tcl` does (`gds maskhints yes`, `gds read`) and, on the PDKs CI runs Magic DRC on, fails the stage on a read error with CI's words, cited at its log line. The `.mag` path is unchanged and reads no GDS; whether the stage should also read the exported GDS is left to the owner. Details, the control and the proof: ADR 0013, Amendments, 2026-12-05 ("Magic DRC fails on a GDS Magic cannot read"). Tests: `eda-analog.test.ts` (the script, a read error failing the GDS path, none on the `.mag`) and `integration/eda-analog-container.test.ts` (real Magic on a GDS with and without a met4.blockage rectangle).
