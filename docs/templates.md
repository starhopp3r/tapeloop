# Tiny Tapeout templates

This is the reference for the four templates TapeLoop offers. Later sessions build on it, so every fact names its source: a file in the template at the commit below, a tinytapeout.com page, or a file in a Tiny Tapeout tool repository at a named commit or ref.

Read 2026-11-23 and 2026-11-24; ihp re-read on 2026-11-27 and 2026-12-19, sky-analog on 2026-12-05, sky on 2026-12-19. The template commits are the pins in `data/versions.json`. Exact copies of all four templates at those commits are in `packages/shared/test/fixtures/templates/<id>/`, and unit tests check `data/templates.json` against them.

| Registry id | Repository | Commit read | Commit date |
|---|---|---|---|
| `ihp` | https://github.com/TinyTapeout/ttihp-verilog-template | `3b87b05b738e62103995470f655c4d218d6407fb` | 2026-12-03 |
| `sky` | https://github.com/TinyTapeout/ttsky-verilog-template | `9b7c4c5441c83268b3e53596b471a4e92a3e2ab5` | 2026-12-04 |
| `sky-analog` | https://github.com/TinyTapeout/ttsky-analog-template | `d774a89a9a5ff415f9c220ef304ccd0ee45256cc` | 2026-12-04 |
| `gf` | https://github.com/TinyTapeout/ttgf-verilog-template | `e0d770f2c5683019858465324f6a4c36e94504db` | 2026-09-30 |

Each commit was the `main` HEAD when read. ihp was pinned at `4b1204ab387b5ab94db1d57067051d8d89a2f83c` (2026-10-28) until 2026-11-27; the only change since is in `src/config.json` (below). sky-analog was pinned at `301590bc02ffeabc2bb176489de9db0818a4b958` (2026-09-15, "chore: update tags for TTSKY26d") until 2026-12-05; the only change since is in its two workflows (below). `ttihp-verilog-template` also has branches `cmos5l` and `ttihp0p2` and the tag `ttihp26b`. TapeLoop uses none of them.

Other sources:

- TinyTapeout/tt-gds-action at the refs the templates use. These refs are git tags and can be moved, and they were: read 2026-11-23 as `ttsky26d` = `395eedb3eeec3c2f4961c3b04ff2cf87f5525636`, `ttihp27a` = `e7a50f8f46f9f8df4b2c9935bfeb1cbc6b6ae4f6` and `ttgf26c` = `d4783dbe16287f6e367949a5ca93d47015283adc`; since 2026-11-24 all three point to `df73a1e7b52e940423ff55f9354b2b8140d38cb7`, which `data/versions.json` records as each template's `shuttleCommit` (re-pinned 2026-11-25). At `df73a1e7` the LibreLane defaults and the precheck PDK versions TapeLoop pins are unchanged; the viewer names its artifact per attempt and waits for it before deploying (ADR 0005, Amendments). sky-analog's workflows name `ttsky27a` since its template's `d774a89a` (2026-12-04): a lightweight tag at `c3bc88b5690120c76e1dbd802544452cd36fa40c` (read 2026-12-05), sky-analog's `shuttleCommit` since then. From `df73a1e7` to `c3bc88b5` the `custom_gds`, `precheck`, `viewer` and `docs` actions change only the versions of the GitHub actions they call (`actions/checkout@v7`, `actions/setup-python@v7`, `actions/download-artifact@v8`, `actions/github-script@v9`); the root `action.yml`, which the analog template does not use, moves its LibreLane defaults to `3.0.17` and `3.1.0.dev8`, and `precheck/action.yml` moves only ihp-sg13cmos5l's `PDK_VERSION` (to `e73adb4045731ddec21634146d536380057f6a26`); sky130A's stays `0536d02d` (ADR 0005, Amendments, 2026-12-05).
- TinyTapeout/tt-support-tools `main` at `cf6f10e4394de2161da9e99421ac22641bd3507b` (2026-11-23).
- https://tinytapeout.com/specs/analog/, https://tinytapeout.com/hdl/important/, https://tinytapeout.com/faq/, https://tinytapeout.com/specs/ and https://tinytapeout.com/guides/local-hardening/.

## How the template files are used

These facts hold for all four templates and explain the registry fields.

- **The GitHub Actions are the final check.** Every workflow except `test.yaml` calls `TinyTapeout/tt-gds-action` (or a subdirectory action of it) at one ref. That ref names the shuttle, for example `ttsky26d`, and TapeLoop pins it as `shuttle`.
- **tt-support-tools is not pinned by the templates.** Each tt-gds-action at the three refs above, and at `ttsky27a`, has the input `tools-ref` with `default: 'main'`, and no template sets it. CI therefore runs tt-support-tools' current `main`. The digital devcontainers also clone its `main`: `.devcontainer/Dockerfile` runs `git clone https://github.com/TinyTapeout/tt-support-tools` (ihp adds `-b ${TT_SUPPORT_TOOLS_BRANCH}`, default `main`).
- **The LibreLane version CI uses is the action's default.** No template's `gds.yaml` sets `librelane-version`. At `ttsky26d` the default is `'3.0.14'`. At `ttihp27a` and `ttgf26c` the default is empty, and the action picks `3.1.0.dev4` when `PDK == ihp-sg13cmos5l` and `3.0.14` otherwise. The comment there reads "sg13cmos5l needs Magic >= 8.3.657 and ciel >= 3, both introduced in LibreLane 3.1".
- **tt-support-tools validates info.yaml.** `project_info.py` (`ProjectInfo`) requires `yaml_version: 6` and non-empty `title`, `author`, `description` and `language`. It also requires `clock_hz` as an integer, `analog_pins` from 0 to 6 (`MAX_ANALOG_PINS = 6`), `top_module` starting with `tt_um_`, a non-empty `source_files` list, and a `pinout` with exactly `ui[0..7]`, `uo[0..7]` and `uio[0..7]`, plus optionally `ua[0..5]`. `tiles` must be a key of `tech/<pdk>/tile_sizes.yaml` (`project_checks.py`). `uses_3v3` is accepted as the legacy name of `uses_vapwr`. A project with `uses_vapwr: true` and no analog pins is rejected. Two callers run it. `project.py` runs it before hardening with `require_pinout=False`. `tt_tool.py --check-docs`, which the docs workflow runs (tt-gds-action `docs/action.yml`), runs it through `project_checks.py` `check_info_yaml` with `require_pinout=True`, which also fails with "Please fill in the 'pinout' section" unless at least one pin has a non-empty label. The same `--check-docs` step fails while `docs/info.md` still contains the template's "Explain how your project works" or "Explain how to use your project" text (`check_info_md`). On every template as shipped, `check_info_yaml` reports "Project title cannot be empty", "Project author cannot be empty", "Project description cannot be empty" and "Please fill in the 'pinout' section" (checked with tt-support-tools `main` at `7d2d2ef5261eb1df16d0bc342834d48a8a276881`, 2026-11-24).
- **No source requires a repository generated from the template.** Checked 2026-11-24 on https://tinytapeout.com/faq/, /hdl/, /hdl/important/, /hdl/testing/, /hdl/templates/, /specs/analog/, /guides/local-hardening/, /digital_design/, /digital_design/wokwi/, /making_asics/ and /guides/change-project-repo/. The analog spec tells users to start with "Use this template". The change-repo guide says "Your repo must be based on one of our templates" and requires "a passing GDS action". The FAQ's fix for a project on the wrong template is to "Copy all the files from the correct template into your existing repo". No page says that a check needs template lineage, a fork or shared history. app.tinytapeout.com itself was not inspected. The FAQ also says users must enable Actions and set Settings → Pages → Source to "GitHub Actions" for the viewer job; that applies to any repository, generated or not.
- **The docs check** (`TinyTapeout/tt-gds-action/docs`) runs `./tt/tt_tool.py --check-docs --pdk $PDK`, with the action's `pdk` input defaulting to `sky130A` and no template setting it (`docs/action.yml`, identical at the three refs, and at `ttsky27a` apart from the versions of the actions it calls; corrected 2026-11-25, this line used to say "without `--pdk`"), so `tiles` is checked against sky130A whatever the template. It then builds the datasheet PDF with Pandoc and Typst. `--check-docs` runs `check_info_md` and `check_info_yaml` and exits on errors. Otherwise `tt_tool.py` goes on to build a `Project`, which checks that every `source_files` entry exists in `src/` (`check_sources`, which also rejects `*`) and that exactly one declares the top module (`find_top_verilog`). So the docs check reads `info.yaml`, `docs/info.md` and `src/`.
- **Hardening's inputs.** `project.py` `create_user_config` reads `tiles`, `top_module` and `source_files` from info.yaml, and writes `src/user_config.json` and `src/config_merged.json`. The digital templates' `.gitignore` lists both; the analog template's lists `src/user_config.tcl` instead.
- **Precheck** (`TinyTapeout/tt-gds-action/precheck`) runs `tt/precheck/precheck.py --gds tt_submission/*.gds --tech $PDK` in a Nix shell. It asserts that the GDS file name stem equals `top_module`. The checks it runs per PDK are in `precheck.py`: "Magic DRC", "KLayout FEOL", "KLayout BEOL", "KLayout offgrid", "urpm/nwell check", "hvtp/nwell check" and "lvtn/nwell check" for sky130A (the last is also at `7d2d2ef`, `precheck.py` lines 580-584; the scratch repository's precheck on 2026-11-23 ran all of them, and its `results.md` is in `packages/shared/test/fixtures/ci/scratch/artifacts/precheck_reports/`); "KLayout SG13G2 DRC" for ihp-sg13g2; "KLayout SG13CMOS5L DRC" for ihp-sg13cmos5l; "KLayout GF180MCU DRC" and "Antenna check" for gf180mcuD; "Power pin check" for sky130A and gf180mcuD; and for every PDK "KLayout pin label overlapping drawing", "KLayout zero area", "KLayout Checks", "Pin check", "Boundary check", "Layer check", "Cell name check", "Analog pin check" and "Verilog syntax check". At `53ac72e` (read 2026-12-05) it also runs "Magic LEF read" for sky130A and gf180mcuD (`precheck.py` lines 580-584, its PDKs the keys of `tech_lef` in `tech_data.py` lines 180-183) and "Special CL check" for sky130A (lines 655-659), and "Magic DRC" also fails when Magic cannot read the GDS (lines 93-97). The precheck action installs a fixed PDK version per ref, and the versions differ by ref:

  | PDK | `ttsky26d` | `ttihp27a` and `ttgf26c` | `ttsky27a` (`c3bc88b5`, read 2026-12-05) |
  |---|---|---|---|
  | sky130A | `0536d02d875c8f67dd7cca3902ac457e62f20005` | `0536d02d875c8f67dd7cca3902ac457e62f20005` | `0536d02d875c8f67dd7cca3902ac457e62f20005` |
  | gf180mcuD | `e8daeda73ca8f5814dbc0b11d1d05802251a3750` | `e8daeda73ca8f5814dbc0b11d1d05802251a3750` | `e8daeda73ca8f5814dbc0b11d1d05802251a3750` |
  | ihp-sg13g2 | `c4b8b4e5e7a05f375cca3815d51b3a37721fbf5c` | `22f43352dd8219f9007eb659e422e0d5fe28c5fb` | `22f43352dd8219f9007eb659e422e0d5fe28c5fb` |
  | ihp-sg13cmos5l | not set | `89d42ee6d2fd9b50b86a1aada6fee6673c3e6008` | `e73adb4045731ddec21634146d536380057f6a26` |

  In the gl_test action, the gate-level netlist is the `.v` file from the `tt_submission` artifact, copied to `test/gate_level_netlist.v`.
- **Tile sizes accepted by the tools** (`tech/<pdk>/tile_sizes.yaml`, die area in µm). sky130A: 1x1 161.00×111.52, 1x2, 2x2, 3x2, 3x4, 4x2, 4x4, 5x4, 6x2, 6x4, 8x2 and 8x4. gf180mcuD: 1x1 346.64×160.72, 2x1, 1x2, 2x2, 3x2, 3x4, 4x2, 4x4, 4x6 and 4x8. ihp-sg13cmos5l and ihp-sg13g2 (identical files): 1x1 202.08×154.98, 1x2, 2x1, 2x2, 3x1, 3x2, 3x4, 4x1, 4x2, 4x4, 5x4, 6x1, 6x2, 6x4, 8x1, 8x2 and 8x4. Each template's `info.yaml` comment lists fewer. TapeLoop offers the template's list (see Known source conflicts in AGENTS.md).

## Top module naming

TapeLoop enforces these rules in `packages/shared/src/project/naming.ts`:

1. The name starts with `tt_um_`. Sources: https://tinytapeout.com/specs/analog/ ("The top level module name must start with 'tt_um_', and it must be unique on the shuttle"), the comment in every template's `info.yaml` ("Your top module name must start with "tt_um_". Make it unique by including your github username:"), and tt-support-tools `project_info.py` ("Top module must start with 'tt_um_' (e.g. tt_um_my_project)").
2. It is unique on the shuttle. TapeLoop cannot check this, so it rejects the template's own name (`tt_um_example` in all four `info.yaml` files) and suggests including a GitHub username. https://tinytapeout.com/hdl/important/ recommends this with the example `tt_um_mattvenn_top`. When it can find the user's GitHub username, the name it suggests is `tt_um_<username>_<title>` (ADR 0002, Amendments, 2026-11-26).
3. It has only letters, digits and underscores, with at least one character after the prefix. tt-support-tools' `project.py` finds the top module with `(?:^|[\s])module[\s]{1,}([\w]+)` and names `<top_module>.gds`, `.lef`, `.v` and the LibreLane `DESIGN_NAME` after it.

No source gives a length limit: tt-support-tools at `7d2d2ef5261eb1df16d0bc342834d48a8a276881` checks no length in `project_info.py`, `project.py` or `precheck/precheck.py`, whose cell name check limits only the characters (checked 2026-11-26). https://tinytapeout.com/hdl/important/ states no prefix rule itself; it only shows examples.

## The Pins steps' information

`data/pin-help.json` holds the plain-words text the new-project form's two Pins steps and `/pins` show (ADR 0006, Amendments, 2026-11-26; the Pins choice's own brief view, "Pins: now or later", ADR 0002, Amendments, 2026-11-27), written from https://tinytapeout.com/specs/gpio/, https://tinytapeout.com/specs/analog/, https://tinytapeout.com/hdl/important/ and each template's `info.yaml` and `src/project.v` at its pinned commit, all read on 2026-11-26. Each block quotes the text it rests on. The gpio page's pad limits are for SKY130 (the page names the `sky130_ef_io_gpiov2_pad` macro); tinytapeout.com gives no pad limits for the IHP or GF templates, so their view says so and links https://tinytapeout.com/specs/. `skills/pin-planning/PINS.md` is generated from the same file.

## ihp: IHP, digital Verilog

https://github.com/TinyTapeout/ttihp-verilog-template at `3b87b05b738e62103995470f655c4d218d6407fb`.

### Files

```
.devcontainer/Dockerfile
.devcontainer/copy_tt_support_tools.sh
.devcontainer/devcontainer.json
.github/workflows/docs.yaml
.github/workflows/fpga.yaml
.github/workflows/gds.yaml
.github/workflows/test.yaml
.gitignore
.vscode/extensions.json
.vscode/settings.json
LICENSE
README.md
docs/info.md
info.yaml
src/config.json
src/project.v
test/Makefile
test/README.md
test/requirements.txt
test/tb.gtkw
test/tb.v
test/test.py
```

These files are byte-identical to sky's: `.devcontainer/copy_tt_support_tools.sh`, `.github/workflows/test.yaml`, `.gitignore`, `.vscode/extensions.json`, `.vscode/settings.json`, `LICENSE` (Apache License 2.0), `README.md`, `docs/info.md`, `src/project.v`, `test/README.md`, `test/tb.gtkw` and `test/test.py`. Those files are described under sky. The rest of this section covers only what differs.

### info.yaml

Same fields and values as sky's (see sky) except the tile comment:

```yaml
  # How many tiles your design occupies? A single tile is about 202x155 uM.
  tiles: "1x1"          # Valid values: 1x1, 1x2, 2x2, 3x2, 4x2, 6x2, 8x2, 3x4, 4x4, 5x4, 6x4 or 8x4
```

### src/

- `src/project.v`: identical to sky's. Module `tt_um_example`.
- `src/config.json`: sky's file with `"PDN_VPITCH": 50.0,` instead of `38.87`, an added `"PDN_VWIDTH": 2.1,`, and five keys below "DO NOT CHANGE ANYTHING BELOW THIS POINT" under LibreLane's current names: `IO_PIN_H_LENGTH`, `IO_PIN_V_LENGTH`, `PDN_VPITCH`, `PDN_VWIDTH` and `PDN_MULTILAYER`, where sky and gf still use the deprecated `FP_IO_HLENGTH`, `FP_IO_VLENGTH`, `FP_PDN_VPITCH`, `FP_PDN_VWIDTH` and `FP_PDN_MULTILAYER`. The values are unchanged. The rename is commit `18742c8b` ("Fix deprecated librelane config vars", merged as `1b6c4c79`, 2026-11-25), the only change between the earlier pin `4b1204ab` and this one: no other file, `info.yaml` field, workflow, job, tool version or port changed. Projects created from `4b1204ab` keep the old names, so the registry's `config-json` rule lists them as `formerKeys` and the guard protects both.

### test/

- `test/Makefile`: sky's RTL section. The gate-level section has no `-DUSE_POWER_PINS`. It reads the cell models for `$(PDK)` (default `PDK ?= ihp-sg13cmos5l`): `$(PDK_ROOT)/$(PDK)/libs.ref/$(PDK_CELL_PREFIX)_io/verilog/$(PDK_CELL_PREFIX)_io.v`, then `$(wildcard …_stdcell/verilog/$(PDK_CELL_PREFIX)_udp.v)` ("Newer PDK versions ship the UDP (user-defined primitive) models in a separate file"), then `…_stdcell/verilog/$(PDK_CELL_PREFIX)_stdcell.v`, where `PDK_CELL_PREFIX = $(patsubst ihp-%,%,$(PDK))`.
- `test/tb.v`: sky's testbench without the `` `ifdef GL_TEST `` power wires (`VPWR`, `VGND`) and power port connections. The local hardening guide says IHP's gate-level test uses the unpowered netlist (`runs/wokwi/final/nl/$TOP_MODULE.nl.v`).
- `test/requirements.txt`: `pytest==8.4.2`, `cocotb==2.1.0`.

### Workflows

The same four files and jobs as sky, with every tt-gds-action ref `@ttihp27a`. `gds.yaml` and `docs.yaml` pass `pdk: ihp-sg13cmos5l # or ihp-sg13g2`. At `ttihp27a` (`715292c3`) the action installs LibreLane `3.1.0rc1` for ihp-sg13cmos5l.

### Devcontainer

`.devcontainer/Dockerfile` sets `ENV PDK=ihp-sg13cmos5l`, `ARG TT_SUPPORT_TOOLS_BRANCH=main`, and `pip install librelane==3.1.0.dev8` ("3.1.0.dev8 or newer is required for ihp-sg13cmos5l"). `.devcontainer/devcontainer.json` uses `docker-in-docker:4`.

### Pins

PDK `ihp-sg13cmos5l`, shuttle `ttihp27a` (`715292c3`), LibreLane `3.1.0rc1`, precheck PDK `e73adb4045731ddec21634146d536380057f6a26`. The workflow comment names `ihp-sg13g2` as the alternative. TapeLoop does not support it yet.

## sky: SkyWater 130, digital Verilog

https://github.com/TinyTapeout/ttsky-verilog-template at `9b7c4c5441c83268b3e53596b471a4e92a3e2ab5`. Same file list as ihp.

### info.yaml

Every field, in file order, with the template's values:

| Field | Value | Template comment |
|---|---|---|
| `project.title` | `""` | Project title |
| `project.author` | `""` | Your name |
| `project.discord` | `""` | Your discord username, for communication and automatically assigning you a Tapeout role (optional) |
| `project.description` | `""` | One line description of what your project does |
| `project.language` | `"Verilog"` | other examples include SystemVerilog, Amaranth, VHDL, etc |
| `project.clock_hz` | `0` | Clock frequency in Hz (or 0 if not applicable) |
| `project.tiles` | `"1x1"` | How many tiles your design occupies? A single tile is about 167x108 uM. Valid values: 1x1, 1x2, 2x2, 3x2, 4x2, 6x2 or 8x2 |
| `project.top_module` | `"tt_um_example"` | Your top module name must start with "tt_um_". Make it unique by including your github username: |
| `project.source_files` | `- "project.v"` | List your project's source files here. Source files must be in ./src and you must list each source file separately, one per line. Don't forget to also update `PROJECT_SOURCES` in test/Makefile. |
| `pinout.ui[0]` … `pinout.ui[7]` | `""` | Inputs |
| `pinout.uo[0]` … `pinout.uo[7]` | `""` | Outputs |
| `pinout.uio[0]` … `pinout.uio[7]` | `""` | Bidirectional pins |
| `yaml_version` | `6` | Do not change! |

Above `pinout`: "The pinout of your project. Leave unused pins blank. DO NOT delete or add any pins. This section is for the datasheet/website. Use descriptive names (e.g., RX, TX, MOSI, SCL, SEG_A, etc.)."

TapeLoop sets `title`, `author`, `description`, `tiles`, `top_module` and at least one `pinout` label, so a new project passes `check_info_yaml` without hand edits. It does not touch `docs/info.md`, so the docs workflow still fails on `check_info_md` until the user or agent writes it.

### src/

- `src/project.v`: `module tt_um_example` with the fixed port list: `ui_in[7:0]`, `uo_out[7:0]`, `uio_in[7:0]`, `uio_out[7:0]`, `uio_oe[7:0]`, `ena`, `clk` and `rst_n`. It assigns `uo_out = ui_in + uio_in`, ties `uio_out` and `uio_oe` to 0, and lists unused inputs in `wire _unused`. Its header is `Copyright (c) 2024 Your Name` and `SPDX-License-Identifier: Apache-2.0`.
- `src/config.json`: the LibreLane configuration. It is JSON with repeated `"//"` comment keys and is marked "DO NOT EDIT THIS FILE unless you know what you are doing". Values users may change: `PL_TARGET_DENSITY_PCT: 60`, `CLOCK_PERIOD: 20` ("20ns == 50MHz"), `PL_RESIZER_HOLD_SLACK_MARGIN: 0.1`, `GRT_RESIZER_HOLD_SLACK_MARGIN: 0.05`, `RUN_LINTER: 1`, `LINTER_INCLUDE_PDK_MODELS: 1` and `CLOCK_PORT: "clk"`. After "DO NOT CHANGE ANYTHING BELOW THIS POINT": `RUN_KLAYOUT_XOR: 0`, `RUN_KLAYOUT_DRC: 0`, `DESIGN_REPAIR_BUFFER_OUTPUT_PORTS: 0`, `TOP_MARGIN_MULT: 1`, `BOTTOM_MARGIN_MULT: 1`, `LEFT_MARGIN_MULT: 6`, `RIGHT_MARGIN_MULT: 6`, `FP_SIZING: "absolute"`, `GRT_ALLOW_CONGESTION: 1`, `IO_PIN_H_LENGTH: 2`, `IO_PIN_V_LENGTH: 2`, `PDN_VPITCH: 38.87`, `RUN_CTS: 1`, `PDN_MULTILAYER: 0`, `MAGIC_DEF_LABELS: 0` and `MAGIC_WRITE_LEF_PINONLY: 1` (former names `FP_IO_HLENGTH`, `FP_IO_VLENGTH`, `FP_PDN_VPITCH`, `FP_PDN_MULTILAYER` are kept in `formerKeys`).

### test/

- `test/Makefile`: cocotb with `SIM ?= icarus`, `FST ?= -fst`, `TOPLEVEL_LANG ?= verilog`, `SRC_DIR = $(PWD)/../src` and `PROJECT_SOURCES = project.v`. When `GATES` is not `yes` it builds the RTL sources into `sim_build/rtl`. With `GATES=yes` it builds into `sim_build/gl` with `-DGL_TEST -DFUNCTIONAL -DUSE_POWER_PINS -DSIM -DUNIT_DELAY=#1`, `$(PDK_ROOT)/sky130A/libs.ref/sky130_fd_sc_hd/verilog/primitives.v`, `…/sky130_fd_sc_hd.v` and `$(PWD)/gate_level_netlist.v` ("this gets copied in by the GDS action workflow"). It also sets `COMPILE_ARGS += -I$(SRC_DIR)`, `VERILOG_SOURCES += $(PWD)/tb.v`, `TOPLEVEL = tb` and `COCOTB_TEST_MODULES = test`.
- `test/tb.v`: module `tb` dumps `tb.fst` and instantiates `tt_um_example user_project`, under the comment "Replace tt_um_example with your module name:". Under `` `ifdef GL_TEST `` it adds `VPWR`/`VGND` wires and ports.
- `test/test.py`: one cocotb test, `test_project`. It starts a 10 µs clock (100 kHz), resets for 10 cycles, sets `ui_in = 20` and `uio_in = 30`, then asserts `uo_out == 50`.
- `test/tb.gtkw`: GTKWave save file for `tb.user_project` signals.
- `test/requirements.txt`: `pytest==8.4.2`, `cocotb==2.1.0`.
- `test/README.md` says:
  - "Edit [Makefile](Makefile) and modify `PROJECT_SOURCES` to point to your Verilog files."
  - "Edit [tb.v](tb.v) and replace `tt_um_example` with your module name."
  - Run the RTL simulation with `make -B`.
  - For the gate-level simulation, "first harden your project and copy `../runs/wokwi/results/final/verilog/gl/{your_module_name}.v` to `gate_level_netlist.v`", then run `make -B GATES=yes`.
  - For VCD output, change `$dumpfile` and run `make -B FST=`.
  - View the waveform with `gtkwave tb.fst tb.gtkw` or `surfer tb.fst`.

### Workflows

| File | `name` | Trigger | Jobs, in order |
|---|---|---|---|
| `.github/workflows/docs.yaml` | docs | `push`, `workflow_dispatch` | `docs`: checkout@v7, then `TinyTapeout/tt-gds-action/docs@ttsky27a` |
| `.github/workflows/fpga.yaml` | fpga | `push` with `branches: none` ("Comment out (or remove) the following line to run the FPGA workflow on every push"), `workflow_dispatch` | `fpga`: `TinyTapeout/tt-gds-action/fpga/ice40up5k@ttsky27a` |
| `.github/workflows/gds.yaml` | gds | `push`, `workflow_dispatch` | `gds`: `TinyTapeout/tt-gds-action@ttsky27a` with `pdk: sky130A`. `precheck` (needs gds): `…/precheck@ttsky27a`. `gl_test` (needs gds): `…/gl_test@ttsky27a`. `viewer` (needs gds, `pages: write`, `id-token: write`): `…/viewer@ttsky27a` |
| `.github/workflows/test.yaml` | test | `[push, workflow_dispatch]` | `test`: installs iverilog and Python 3.11, runs `pip install -r test/requirements.txt`, `cd test && make clean && make`, then `python -m cocotb_tools.check_results results.xml` ("make will return success even if the tests fail"), and uploads `test/tb.fst`, `test/results.xml` and `test/output/*` |

### docs/info.md

Generates the datasheet. An HTML comment says to fill it in and delete unused sections, and that images must be under 512 kb each and 1 MB in total. Sections: `## How it works`, `## How to test` and `## External hardware`. Identical in all four templates.

### Other files

- `README.md`: badges for the gds, docs, test and fpga workflows. Steps: add Verilog to `src`, edit `info.yaml` (`source_files`, `top_module`), edit `docs/info.md`, adapt the testbench per `test/README.md`. Links to "Enabling GitHub Pages" (https://tinytapeout.com/faq/#my-github-action-is-failing-on-the-pages-part) and to submission at https://app.tinytapeout.com/.
- `.gitignore`: `.DS_Store`, `.idea`, `*.vcd`, `*.fst`, `*.fst.hier`, `runs`, `tt_submission`, `src/user_config.json`, `src/config_merged.json`, `test/sim_build`, `test/__pycache__/`, `test/results.xml` and `test/gate_level_netlist.v`.
- `.vscode/`: recommends `mshr-h.veriloghdl` and `surfer-project.surfer`, with Verilator as linter and `verible-verilog-format`.
- `.devcontainer/Dockerfile`: Ubuntu 24.04 base with `ENV PDK_ROOT=/home/vscode/ttsetup/pdk` and `ENV PDK=sky130A`. It installs iverilog, gtkwave, Python, verilator and others, clones tt-support-tools to `/ttsetup/tt-support-tools`, creates a venv with the test and tt-support-tools requirements, installs verible `v0.0-4023-gc1271a00`, and runs `pip install librelane==3.0.14`. `copy_tt_support_tools.sh` copies tt-support-tools into `./tt` unless `tt` is a symlink, then runs `git pull`. `devcontainer.json` uses `--memory=10GB` and `docker-in-docker:4`.

### Pins

PDK `sky130A`, shuttle `ttsky27a` (`c3bc88b5`), LibreLane `3.0.17` (tt-gds-action default at `ttsky27a`; the devcontainer agrees).

## sky-analog: SkyWater 130, analog and mixed signal

https://github.com/TinyTapeout/ttsky-analog-template at `d774a89a9a5ff415f9c220ef304ccd0ee45256cc` (commit message "chore: update CI for ttsky27a"; the previous commit, `301590bc`, the pin until 2026-12-05, is "chore: update tags for TTSKY26d"). `d774a89a` changes only `.github/workflows/docs.yaml` and `gds.yaml`: the tt-gds-action ref `ttsky26d` becomes `ttsky27a` in all four uses, `actions/checkout@v4` becomes `@v7`, and every job's runner `ubuntu-24.04` becomes `ubuntu-26.04`. No job, workflow name, trigger, input or other file changed.

### Files

```
.github/workflows/docs.yaml
.github/workflows/gds.yaml
.gitignore
LICENSE
README.md
docs/info.md
info.yaml
src/project.v
test/requirements.txt
```

There is no `.devcontainer/`, `.vscode/`, `src/config.json`, `test/Makefile`, `test/README.md`, testbench or cocotb test. There are no `gds/`, `lef/` or `mag/` directories: the user adds `gds/` and `lef/`. `LICENSE` and `docs/info.md` are identical to sky's.

### info.yaml

Fields as in sky, except:

| Field | Value | Template comment |
|---|---|---|
| `project.language` | `"Analog"` | other examples include Verilog, Amaranth, VHDL, etc |
| `project.tiles` | `"1x2"` | A single tile is about 167x108 uM. Valid values for analog projects: 1x2, 2x2 |
| `project.analog_pins` | `2` | How many analog pins does your project use? Valid values: 0 to 6 |
| `project.uses_vapwr` | `false` | Set to true if your project uses second analog power supply (VAPWR) in addition to 1.8V (VDPWR) |
| `project.source_files` | `- "project.v"` | List your project's source files here. Source files must be in ./src and you must list each source file separately, one per line: |
| `pinout.ua[0]` … `pinout.ua[5]` | `""` | Analog pins - make sure to also set "analog_pins" above, else the pins won't be connected |

`yaml_version: 6`. The `source_files:` line has trailing spaces.

### src/

`src/project.v` is the Verilog stub for `module tt_um_example`. It has no logic, and https://tinytapeout.com/specs/analog/ says the stub is used to black-box the design. Ports: `VGND`, `VDPWR` ("1.8v power supply"), a commented-out `VAPWR` ("3.3v power supply"), the digital ports as in sky, `inout wire [7:0] ua` ("Analog pins, only ua[5:0] can be used"), `ena`, `clk` and `rst_n`.

### test/

Only `test/requirements.txt`: `pytest==8.1.1`, `cocotb==1.8.1`. No other file in the template uses it.

### Workflows

| File | `name` | Trigger | Jobs, in order |
|---|---|---|---|
| `.github/workflows/docs.yaml` | docs | `push`, `workflow_dispatch` | `docs` (`ubuntu-26.04`): checkout@v7, then `TinyTapeout/tt-gds-action/docs@ttsky27a` |
| `.github/workflows/gds.yaml` | gds | `push`, `workflow_dispatch` | `gds` (`ubuntu-26.04`, as every job): checkout@v7, reads `TOP_MODULE` with `yq '.project.top_module' info.yaml`, then `TinyTapeout/tt-gds-action/custom_gds@ttsky27a` with `top_module`, `gds_path: gds/<top_module>.gds`, `lef_path: lef/<top_module>.lef`, `verilog_path: src/project.v` and `pdk: sky130A`. `precheck` (needs gds): `…/precheck@ttsky27a`. `viewer` (needs gds): `…/viewer@ttsky27a` |

There is no `test.yaml`, `fpga.yaml` or `gl_test` job. `custom_gds` does no hardening: it installs KLayout (0.29.12 at `395eedb`, the `ttsky26d` commit first read; since `df73a1e7`, and at `ttsky27a`, 0.30.12 from the Debian package Tiny Tapeout builds for the runner's Ubuntu release, which its `v0.30.12` release has for both `ubuntu24.04` and `ubuntu26.04`, checked 2026-12-05), copies the GDS (and an OASIS conversion), LEF and Verilog into `tt_submission/`, and writes `commit_id.json` and `pdk.json`. It installs no LibreLane, so the pin's `librelane` is `null`. Precheck runs the sky130A DRC checks listed above, including Magic DRC and KLayout FEOL/BEOL, on the user's GDS.

### Stages

info, spec (advisory), schematic, simulation, layout, drc, lvs, post-layout-sim, export, docs, precheck, viewer (setup) and submit. ADR 0003 (docs/adr/0003-project-model.md) gives each stage's mode, inputs and CI job, and says which stages are local only. Simulation, LVS and post-layout simulation have no CI counterpart. DRC runs locally as a pre-flight, and `precheck` repeats it in CI. `export` (Magic's `gds write` and `lef write`) is what the `gds` job (`custom_gds`) packages. The template names no directory for schematics or layouts. TapeLoop follows what real analog projects do (ADR 0004): the top cell in `mag/<top_module>.mag` with Magic run there, schematics in `xschem/`, hand-written testbenches in `sim/`. It still finds files by extension (`*.sch`, `*.sym`, `*.mag`) for projects laid out differently. A hand-written circuit netlist goes in `netlist/<top_module>.spice` until xschem's export replaces it (ADR 0004, Amendments, 2026-11-25). The simulation stages also read the limits table in `docs/spec.md`'s Verification section (`docs/spec.md#Verification`, a TapeLoop choice, not a template value): the testbenches named there are the declared ones, and each measurement is judged against its row (ADR 0004, Amendments, 2026-11-25).

### From https://tinytapeout.com/specs/analog/

- Starting point: the page links https://github.com/TinyTapeout/ttsky-analog-template and https://github.com/TinyTapeout/ttihp-analog-template.
- Size: "An analog project can either be 1x2 or 2x2 tiles large." For sky130A, "1x2 tiles = 160x225um" and "2x2 tiles = 334x225um"; 3.3 V designs are slightly narrower. "Projects with analog pins must be two tiles high." The FAQ agrees: "valid sizes for analog projects are either 1x2 or 2x2."
- Templates: DEF files that work with Magic, in tt-support-tools `tech/sky130A/def/analog/` (`tt_analog_1x2.def`, `tt_analog_2x2.def`, `tt_analog_1x2_3v3.def` and `tt_analog_2x2_3v3.def`). Pin positions must match a template: "Do not change the pin sizes or positions." The page's "pin locations" link points to tt-support-tools' `tt10` branch, while the download links point to `main`.
- Magic: "These instructions assume you are using the Magic VLSI tool, but you can do the same with Klayout or proprietary tools." "Make sure the version of Magic matches the PDK." Source `magic_init_project.tcl` from tt-support-tools. Export with `lef write ../lef/tt_um_project_name.lef -pinonly` and `gds write ../gds/tt_um_project_name.gds`. "do not flatten the .mag file, leave it hierarchical to avoid weird DRC issues."
- Files: save the GDS in `gds/` and the LEF in `lef/`. "The file names must match your `top_module` property." Edit `src/project.v` to rename `tt_um_example`. Fill in `docs/info.md`.
- info.yaml: `tiles` matches the chosen template (1x2 or 2x2), `analog_pins` is the number of analog pins used, and `pinout` describes each pin. The page names the 3.3 V flag `uses_3v3`; the template uses `uses_vapwr` (see Known source conflicts in AGENTS.md).
- Pins: `ua[0]` to `ua[5]` ("ua stands for 'user analog'"), used in order from 0. Only paid-for pins connect. Connect floating pins to GND or use conb cells. "Do not leave any floating digital output pins in your design."
- Power: VGND, VDPWR (1.8 V) and optional VAPWR (3.3 V). Power pins are vertical met4 stripes, at least 1.2 µm wide, from within the bottom 10 µm to the top 10 µm of the module. Projects using 3.3 V must use the `_3v3` DEF templates. "You are not allowed to use the **metal 5** layer in your design, as it's used by Tiny Tapeout's power grid."
- Analog path limits (sky130A): "Resistance: < 500 ohm", "Capacitance: < 5 pf", "Max current: 4 mA". About 20 mA of supply current gives a 0.1 V drop through the power network.
- Flow: "Use your preferred analog flow to design, simulate, layout, extract, LVS and post layout simulate." The page names no DRC or LVS tool, and does not mention netgen or ngspice. Xschem appears only as a tutorial link.
- PDKs: "Tiny Tapeout shuttles use the sky130A, ihp-sg13g2, and gfmcu180D open source PDKs."
- Cost (sky130A): 70 € per tile, plus 40 € per analog pin for a customer's first two pins on a shuttle and 100 € per pin after that.

## gf: GlobalFoundries 180, digital Verilog

https://github.com/TinyTapeout/ttgf-verilog-template at `e0d770f2c5683019858465324f6a4c36e94504db`. Same file list as ihp and sky.

These files are byte-identical to sky's: `.devcontainer/copy_tt_support_tools.sh`, `.github/workflows/test.yaml`, `.gitignore`, `.vscode/*`, `LICENSE`, `README.md`, `docs/info.md`, `src/config.json`, `src/project.v`, `test/README.md`, `test/requirements.txt`, `test/tb.gtkw`, `test/tb.v` and `test/test.py`. `.devcontainer/devcontainer.json` is identical to ihp's (`docker-in-docker:2`).

### info.yaml

Same fields and values as sky's except:

```yaml
  # How many tiles your design occupies? A single tile is about 340x160 uM.
  tiles: "1x1"          # Valid values: 1x1, 1x2, 2x2, 3x2, 4x2, 3x4 or 4x4
```

### test/

`test/Makefile` is sky's with the gate-level cell models replaced by `$(PDK_ROOT)/gf180mcuD/libs.ref/gf180mcu_fd_sc_mcu7t5v0/verilog/primitives.v` and `…/gf180mcu_fd_sc_mcu7t5v0.v`. It keeps `-DUSE_POWER_PINS`, and `test/tb.v` keeps the powered `GL_TEST` ports.

### Workflows

The same four files and jobs as sky, with every ref `@ttgf26c` and `pdk: gf180mcuD`. At `ttgf26c` the action installs LibreLane `3.0.14` for gf180mcuD.

### Devcontainer

`.devcontainer/Dockerfile` sets `ENV PDK=gf180mcuD` and runs `pip install librelane==2.4.2`. That disagrees with the action's `3.0.14` and with the local hardening guide (`export LIBRELANE_TAG=3.0.14` for GF180MCU). See Known source conflicts in AGENTS.md.

### Pins

PDK `gf180mcuD`, shuttle `ttgf26c`, LibreLane `3.0.14`.

## Local hardening (https://tinytapeout.com/guides/local-hardening/)

For the digital templates. The page asks for Python 3.11 or newer; TapeLoop accepts only 3.11 or 3.12, because tt-support-tools' `requirements.txt` pins `numpy==1.26.4`, which has no wheels after 3.12 (ADR 0004). The page sets `PDK_ROOT`, `PDK` and `LIBRELANE_TAG` per PDK: sky130A with `3.0.14`, gf180mcuD with `3.0.14`, and ihp-sg13cmos5l with `3.1.0.dev4` ("IHP SG13CMOS5L requires LibreLane 3.1.0.dev4 or newer"). It says these "may change in the future" and points to tt-gds-action's `librelane-version`. Commands:

- `pip install librelane==$LIBRELANE_TAG`
- `./tt/tt_tool.py --pdk $PDK --create-user-config`, then `./tt/tt_tool.py --pdk $PDK --harden`, then `./tt/tt_tool.py --pdk $PDK --print-warnings`
- RTL tests: `cd test`, `pip install -r requirements.txt`, `make -B`
- Gate-level tests: `TOP_MODULE=$(cd .. && ./tt/tt_tool.py --pdk $PDK --print-top-module)`, then `cp ../runs/wokwi/final/pnl/$TOP_MODULE.pnl.v gate_level_netlist.v` (IHP: `final/nl/$TOP_MODULE.nl.v`), then `make -B GATES=yes`
- `--open-in-openroad`, `--open-in-klayout`, and `--create-png` (needs librsvg2-bin and pngquant)
- `--ihp` and `--gf` are deprecated in favour of `--pdk`.

This gate-level netlist path differs from `test/README.md` (see Known source conflicts in AGENTS.md). tt-support-tools' `project.py` reads `runs/wokwi/final/<pnl|nl>/<top_module>.<pnl|nl>.v`, which matches the guide. Real hardens of the sky, gf and ihp templates on 2026-11-24 confirmed the guide: the netlist is at `final/pnl/` and `final/nl/`, and `runs/wokwi/results/final/verilog/gl/` does not exist. The registry's `gateLevelNetlist` records the guide's path per template.

Two more facts from those hardens (ADR 0004): tt-support-tools refuses to load a project whose `title`, `author` or `description` is empty, so a template as shipped cannot be hardened; and `--harden` records the project's git commit, so the project must be a git repository with a commit.

## CI jobs and stages

Every job of every template workflow is mapped, in `data/templates.json` (`workflows[].jobs[]`), to the stages its result proves. A workflow goes red when any one of its jobs fails, so TapeLoop records evidence per job, never per workflow. A stage's `ci` (the job that also performs it) is derived from this map; no stage states it.

| Workflow | Job | Digital stages (ihp, sky, gf) | Analog stages (sky-analog) | Artifacts it uploads |
|---|---|---|---|---|
| docs | `docs` | docs | docs | `PDF` |
| gds | `gds` | harden | export (`custom_gds` packages the committed GDS) | `GDS_logs` (digital only), `tt_submission`, `gds_render` |
| gds | `precheck` | precheck | precheck, and drc (see below) | `precheck_reports` |
| gds | `gl_test` | gl-test | (no such job) | `gatelevel_test_results` |
| gds | `viewer` | viewer | viewer | (the Pages artifact, not fetched) |
| test | `test` | rtl-test | (no such workflow) | `test-results` |
| fpga | `fpga` | none | (no such workflow) | not listed |

Artifact names come from tt-gds-action's `action.yml`, `custom_gds/action.yml`, `gl_test/action.yml`, `precheck/action.yml` and `docs/action.yml`, identical at `ttsky26d`, `ttihp27a` and `ttgf26c` (read 2026-11-24) and at `ttsky27a` (read 2026-12-05), and from the template's own `test.yaml` (`test-results`, checked against the fixtures).

**Analog DRC from precheck.** A passing `precheck` job passes the drc stage. A failing one fails drc only when one of the checks listed in the job's `precheckChecks` failed: "Magic DRC", "KLayout FEOL" and "KLayout BEOL", the checks AGENTS.md names, and, by the owner's decision of 2026-12-05, "Magic LEF read" and "Special CL check", which `precheck.py` added at `53ac72e` (ADR 0013, Amendments, 2026-12-05). TapeLoop reads which checks failed from the table `precheck.py` prints when it fails ("Markdown report:" followed by `| <check> | ❌ Fail: <reason> |` rows; tt-support-tools `precheck/precheck.py` at `7d2d2ef`), or from `results.xml` in the `precheck_reports` artifact, which the action uploads even on failure (`if: always()`). A precheck that fails for another reason, or before its checks run, records nothing for drc.

**Workflows that prove no stage.** The fpga workflow builds an iCE40UP5K bitstream and runs only on manual dispatch (`push: branches: none`). Its job is listed with `stages: []` and an `unmapped` reason. TapeLoop shows its result and records nothing. The registry refuses an unmapped job in a workflow that runs on push, so every check that runs automatically has a stage.

**Workflows the template does not ship.** A workflow a user adds, or a job a newer template adds that the registry does not know, is shown under "not a template check" with its result. TapeLoop records no evidence from it, and it never blocks readiness, because TapeLoop runs only the CI checks a template ships (AGENTS.md). A job missing from the registry in a template workflow also gets a note that the registry may be behind the template.

## Where the registry and pins come from

| Value | Stored in | Source |
|---|---|---|
| `commit` | `data/versions.json` | Template `main` HEAD when verified |
| `shuttle` | `data/versions.json` | The tt-gds-action ref in the template's workflows |
| `shuttleCommit` | `data/versions.json` | The commit that tt-gds-action ref (a tag) pointed to when verified, from `git ls-remote --tags`; `tapeloop doctor --check-pins` warns when the tag moves |
| `shuttleStatus` | `data/versions.json` | Whether the shuttle is open, from https://tinytapeout.com/chips/ ("Open for Submission" with the closing date, "Future Chips" with the estimated deadline, or "Past Chips"), with the date checked. Since 2026-11-27 only the offline fallback: TapeLoop reads the status live at startup from Tiny Tapeout's shuttle API and this page (ADR 0011), and `--check-pins` reports a difference as information |
| `pdk` | `data/versions.json` | `pdk:` in `.github/workflows/gds.yaml` |
| `librelane` | `data/versions.json` | tt-gds-action's `librelane-version` default at the shuttle ref for that PDK; `null` when the workflows install none |
| `precheckPdk` | `data/versions.json` | `PDK_VERSION` for the template's PDK in tt-gds-action's `precheck/action.yml` at the shuttle ref |
| `simulation` | `data/versions.json` | TapeLoop's own choice, not a template value: the base image (by digest) and Icarus Verilog package of the container TapeLoop runs cocotb tests in when Icarus Verilog is not installed (ADR 0004); it matches the template's own `test.yaml`, which installs Ubuntu's iverilog. `ciGateLevelIverilog` records the different Icarus Verilog that tt-gds-action's `gl_test/action.yml` installs (Tiny Tapeout's 13.0 build, amd64 only), for `--check-pins` to compare, and `gateLevel` the source TapeLoop builds it from into the image for gate-level runs (TinyTapeout/iverilog at that release's tag and commit; ADR 0004, Amendments, 2026-11-25) |
| `analog` | `data/versions.json` | TapeLoop's own choice, not a template value: the base image (by digest), Magic and netgen tags with their commits, and the ngspice package of the image TapeLoop runs analog tools in when they are not installed (ADR 0004, Amendments, 2026-11-25). Magic follows the magic-vlsi of the nixpkgs commit in tt-support-tools' `precheck/default.nix` (`magic.nixpkgs`, checked by `tapeloop doctor --check-pins`); netgen follows LibreLane 3.0.14's image |
| `gateLevelNetlist` | `data/templates.json` | The local hardening guide's gate-level test tab for the PDK (`final/pnl` for SKY and GF, `final/nl` for IHP), confirmed by real hardens |
| `tiles.allowed`, `tiles.default` | `data/templates.json` | The `tiles` line and its comment in `info.yaml` |
| `placeholderTopModule` | `data/templates.json` | `top_module` in `info.yaml` |
| `pinout` | `data/templates.json` | The `pinout:` keys in `info.yaml`; for `ua`, the count is `analog_pins` |
| `kind` | `data/templates.json` | `language` in `info.yaml` ("Analog" or not) |
| `workflows` | `data/templates.json` | `.github/workflows/*.yaml`: `name`, job ids, and whether `push` is limited to `branches: none`; for each job, the stages it proves and the artifacts it uploads (CI jobs and stages, above) |
| `stages` | `data/templates.json` | The workflows' jobs, local steps from the local hardening guide and the analog spec page, and the files each step reads (ADR 0003) |
| `ports` | `data/templates.json` | The top module's port list in `src/project.v` (name, direction, width). The analog `VAPWR` is commented out in the template and is `optional` |
| `protected` | `data/templates.json` | TapeLoop's own choice of files the guard protects (ADR 0007, docs/security.md). The paths come from the template: `workflows` from `.github/workflows/`, `harden-output` and `test-output` from `.gitignore`, `config-json` keys from the lines below "DO NOT CHANGE ANYTHING BELOW THIS POINT" in `src/config.json` (and `formerKeys`, the names an earlier pin used for the same settings, which projects created from it still have), and on analog `def-template`, `analog-pins`, `metal5` and `analog-export` from https://tinytapeout.com/specs/analog/ |
| `stages[].short` | `data/templates.json` | TapeLoop's own choice, not a template value: a label of at most six characters for the flow rail ("check" for precheck, "pl-sim" for post-layout simulation) |

`packages/shared/test/templates.test.ts` checks every row except `commit` and `stages[].short` against the fixtures (for `protected`, the paths and keys, not the choice of rules). For `stages` it checks that every CI job that runs on push has a stage, that no stage input matches a file the template's `.gitignore` treats as tool output, and that every info.yaml field an input names exists. A separate test ties the fixtures to the pinned commits.

## Differences

| | ihp | sky | sky-analog | gf |
|---|---|---|---|---|
| Kind | digital | digital | analog | digital |
| PDK (`gds.yaml`) | `ihp-sg13cmos5l` (comment: or `ihp-sg13g2`) | `sky130A` | `sky130A` | `gf180mcuD` |
| tt-gds-action ref (shuttle) | `ttihp27a` | `ttsky27a` | `ttsky27a` | `ttgf26c` |
| LibreLane in CI | `3.1.0rc1` | `3.0.17` | none (`custom_gds`) | `3.0.14` |
| LibreLane in devcontainer | `3.1.0.dev8` | `3.0.17` | no devcontainer | `2.4.2` |
| Tile comment in `info.yaml` | about 202x155 uM | about 167x108 uM | about 167x108 uM | about 340x160 uM |
| Tile sizes in `info.yaml` | 1x1, 1x2, 2x2, 3x2, 4x2, 6x2, 8x2, 3x4, 4x4, 5x4, 6x4, 8x4 | 1x1, 1x2, 2x2, 3x2, 4x2, 6x2, 8x2 | 1x2, 2x2 | 1x1, 1x2, 2x2, 3x2, 4x2, 3x4, 4x4 |
| Default `tiles` | 1x1 | 1x1 | 1x2 | 1x1 |
| `language` | Verilog | Verilog | Analog | Verilog |
| `analog_pins`, `uses_vapwr`, `ua[]` pinout | no | no | yes (`2`, `false`, `ua[0..5]`) | no |
| `src/` | `project.v`, `config.json` (`FP_PDN_VPITCH 50.0`, `FP_PDN_VWIDTH 2.1`) | `project.v`, `config.json` (`FP_PDN_VPITCH 38.87`) | `project.v` stub only | as sky |
| Top module ports | digital set | digital set | digital set plus `VGND`, `VDPWR`, (`VAPWR`), `ua[7:0]` | digital set |
| `test/` | cocotb testbench, Makefile, README | same | `requirements.txt` only | same as sky |
| Gate-level cell models | `$(PDK)` io + udp + stdcell, unpowered | `sky130_fd_sc_hd`, powered | none | `gf180mcu_fd_sc_mcu7t5v0`, powered |
| cocotb | 2.1.0 | 2.1.0 | 1.8.1 | 2.1.0 |
| Workflows | docs, fpga (manual), gds, test | docs, fpga (manual), gds, test | docs, gds | docs, fpga (manual), gds, test |
| `gds.yaml` jobs | gds, precheck, gl_test, viewer | gds, precheck, gl_test, viewer | gds (`custom_gds`), precheck, viewer | gds, precheck, gl_test, viewer |
| actions/checkout | v7 | v7 | v7 | v6 |
| Devcontainer, `.vscode/` | yes (`docker-in-docker:4`) | yes (`docker-in-docker:4`) | no | yes (`docker-in-docker:2`) |
| GDS produced by | LibreLane in CI | LibreLane in CI | the user (Magic), committed in `gds/` and `lef/` | LibreLane in CI |
| Registry stages | info, spec (advisory), rtl, rtl-test, harden, gl-test, docs, precheck, viewer (setup), submit | same | info, spec (advisory), schematic, simulation, layout, drc, lvs, post-layout-sim, export, docs, precheck, viewer (setup), submit | same as ihp |
