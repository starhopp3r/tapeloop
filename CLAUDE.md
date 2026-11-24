# TapeLoop

TapeLoop is a chip design agent harness for Tiny Tapeout (https://tinytapeout.com). It is built on the Pi agent harness (https://github.com/earendil-works/pi, MIT, TypeScript, Node 22.19 or newer). A user runs `tapeloop` in a terminal, picks a Tiny Tapeout template, and works with the agent from idea to shuttle submission.

## Decisions already made
- TapeLoop is its own CLI that wraps Pi. All TapeLoop behaviour lives in one Pi package (extensions, skills, prompt templates, themes). We do not edit Pi's source beyond the minimum needed for branding. ADR 0001 (docs/adr/0001-pi-wrapper.md) records the mechanism.
- Candidate A, the dependency wrapper (ADR 0001). `packages/cli` depends on the published `@earendil-works/pi-coding-agent` at the exact version in the pins file. Its launcher brands Pi through a `PI_PACKAGE_DIR` identity directory, passes the bundled pack (`packages/tapeloop-pack`) with `-e`, and handles `--version` and self-update itself. npm also needs that exact version in `packages/cli/package.json` and `package-lock.json`. The `pi-upgrade-gate` tests keep both equal to the pins file and must pass before any Pi bump.
- The UI is a terminal UI built with Pi's extension UI API (ctx.ui and pi-tui components). There is no web or desktop app.
- TapeLoop itself is TypeScript only. Python appears only in users' projects and in the tool environment TapeLoop manages.
- Chip tools run locally:
  - Digital templates use Tiny Tapeout's Docker-based flow (tt-support-tools and LibreLane).
  - The analog template uses Magic as the primary tool, because Tiny Tapeout's analog specs are written around it, plus netgen, ngspice, xschem and KLayout when installed. TapeLoop detects these tools and never installs them.
- The template's own GitHub Actions are the final check before submission. TapeLoop runs only the CI checks a template ships.
- The analog flow has no gate-level test. Simulation and LVS are local stages with no CI counterpart. DRC runs in both places: locally as a pre-flight, and in CI, where the template's `precheck` job runs tt-support-tools' `precheck/precheck.py` (Magic DRC and KLayout FEOL/BEOL for sky130A) on the submitted GDS. The analog stage list is defined in ADR 0003 (docs/adr/0003-project-model.md) from the template and https://tinytapeout.com/specs/analog/. (Corrected 2026-11-24: this line used to say DRC has no CI counterpart. Updated 2026-11-24: the stage list is now defined.)
- Skills: the 27 skills listed in the plugin manifest (`.claude-plugin/plugin.json`) of https://github.com/mattpocock/skills (MIT) at the pinned commit are ported and rewritten for chip design. That set matches the list on aihero.dev/skills. The repository's other skills are out of scope. Chip-specific skills are added. Upstream attribution is kept.
  - Attribution has two parts. Each ported skill's metadata names the upstream skill and the pinned commit it derives from. `NOTICE` credits mattpocock/skills under MIT with its copyright line.
  - Skills never quote template code. A skill always runs inside a project created from a template, so it tells the agent to read the real file there (for example `src/project.v` or `test/Makefile`) and work from it. If a skill seems to need an embedded excerpt, stop and ask the project owner first.
  - The skills about skills are ported lightly. `setup-matt-pocock-skills` becomes `setup-tapeloop`. `ask-matt` becomes `ask-tapeloop` and routes among TapeLoop's skills. `writing-for-agents` keeps its purpose and uses TapeLoop examples.
- The template registry is data. Adding a template, for example ihp-analog later, is a data-only change. `data/templates.json` holds each template's id, label, PDK family, kind, repository, labelable pins, tile sizes, workflows and ordered stages. The pins file holds its versions. `packages/shared` joins the two and is the only code that reads either file. `docs/templates.md` is the reference for the templates and says where each value comes from. ADR 0002 (docs/adr/0002-project-creation.md) records how projects are created.
- The project model is ADR 0003 (docs/adr/0003-project-model.md). `.tapeloop/project.json` records a created project's template and PDK and is committed. `.tapeloop/state.json` holds stage results with their evidence and is git-ignored through `.tapeloop/.gitignore`. Status is derived on every read, and a result goes stale when a stage's declared inputs change. Extensions read and record through `extensions/core/project.ts` only, which announces changes on `pi.events`. The agent reads status with the `tt_status` tool.
- Chip tools are ADR 0004 (docs/adr/0004-chip-tools.md). The `eda` extension's tools (`tt_harden`, `tt_lint`, `tt_test`, `tt_gl_test`, `tt_render`, `tt_view`, `tt_docs_check`, `tt_analog_check`, `tt_analog_drc`, `tt_analog_lvs`, `tt_analog_sim`) run in `~/.tapeloop/tools` (one Python environment per LibreLane version, one PDK root per PDK version source), check their tools first and never download without showing the commands, write full logs to `.tapeloop/runs/<timestamp>-<tool>/`, record their stage through the project model, and give the model a short summary that cites log lines. `tapeloop doctor` and `/doctor` offer fixes; `tapeloop doctor --check-pins` compares the pins with upstream. Precheck stays in CI (see Open questions). Analog files follow the convention of real projects: the top cell in `mag/<top_module>.mag` with Magic run there, schematics in `xschem/`, hand-written testbenches in `sim/`, still found by extension.
- Project creation is `tapeloop new [dir]` and, inside a session, `/new-project`. Pi's built-in `/new` starts a new session, and a bare `/new` typed in the TUI always reaches it, so TapeLoop's command cannot be called `/new`.
- Tile dimensions come from the spec pages or the template, per PDK. There is never a single tile-size constant.
- Pins: one data file, keyed by template. Each entry holds that template's commit, target shuttle, PDK name and LibreLane version, plus the date it was verified. The file also holds the Pi package version and the mattpocock/skills commit. Each template's PDK name is read from its build workflow (`.github/workflows/gds.yaml`) at the pinned commit, never assumed.
- When pins are stale or a target shuttle has closed, TapeLoop warns and says what changed upstream. It never migrates a user's project on its own. Moving a project to a newer template is a deliberate user action.
- Upstream code: templates, tt-support-tools and LibreLane are fetched at run time and never bundled in the npm package. Test fixtures copied from a template into this repo keep the template's Apache-2.0 licence file alongside them and are listed in `NOTICE`. Any other copying of upstream files is flagged to the project owner before it happens.
- Tool environment: PDK downloads, Docker images, the Python environment and caches all live in one TapeLoop-managed directory outside the project. TapeLoop shows the command before the first download.
- Submission: TapeLoop stops at readiness. It confirms that local checks and the template's GitHub Actions pass, then gives the user a checklist and the submission link. It does not act on the Tiny Tapeout website.

## Templates TapeLoop offers
- ihp: IHP, digital Verilog, https://github.com/TinyTapeout/ttihp-verilog-template. Its PDK comes from the workflow (ihp-sg13cmos5l when checked on 2026-11-23). ihp-sg13g2 is a known alternative that TapeLoop does not support yet.
- sky: SkyWater 130, digital Verilog, https://github.com/TinyTapeout/ttsky-verilog-template
- sky-analog: SkyWater 130, analog and mixed signal, https://github.com/TinyTapeout/ttsky-analog-template
- gf: GlobalFoundries 180, digital Verilog, https://github.com/TinyTapeout/ttgf-verilog-template

Leaving out ihp-analog is deliberate for now.

## Rules for every session
- Facts about Pi, Tiny Tapeout, PDKs and tool versions come from the source: the docs/ and examples/ folders of the pinned Pi package version, the cloned template repositories, and tinytapeout.com. Never write them from memory. When sources disagree:
  - Template repositories win for anything about files or workflows.
  - Otherwise tinytapeout.com spec pages win over its FAQ.
  - Record each conflict under Known source conflicts.
  - If a source and this brief disagree, stop and tell me.
- Version pins live only in the pins data file. Nothing else hardcodes them. The template commit in a project's `.tapeloop/project.json` records where that project came from; it is not a version pin.
- Every feature of TapeLoop's own code has tests. This is about TapeLoop, not users' designs.
- Anything that needs Docker, a PDK, the network or GitHub is an integration test, skipped by default. `TAPELOOP_INTEGRATION` holds a comma-separated list of `docker`, `pdk`, `network` and `github`, or the word `all`. When it is unset, no integration tests run.
- UI code checks ctx.mode before using TUI-only APIs, so print, JSON and RPC modes keep working.
- Pi has no permission system and runs with the user's permissions. Outside the project directory, nothing TapeLoop runs is destructive. This covers TapeLoop's tools and the agent's own shell commands.
  - Destructive means deleting or overwriting files TapeLoop did not create, rewriting git history, or force pushing.
  - The TapeLoop-managed tool directory is the one allowed place to write outside the project.
  - A guard extension that enforces this rule is built in a later session. Until then, follow the rule.
- TapeLoop never submits a design to a shuttle. It never pushes to a remote without explicit confirmation, every time.
- Significant decisions get an ADR in docs/adr/.
- Commit in small steps with clear messages. Do not push unless I ask.

## Open questions
- **ADR 0001** is decided: see docs/adr/0001-pi-wrapper.md.
- **Guard extension** for the destructive-command rule: built in a later session.
- **Release session: Pi's licence text.** If the published `tapeloop` tarball ever bundles Pi's code instead of depending on it, it must ship Pi's full MIT licence text, taken from Pi's repository at the pinned commit.
- **Guard session: launcher variables in child processes.** `PI_TELEMETRY=0` and `PI_SKIP_VERSION_CHECK=1` currently leak into the agent's shell commands, so a `pi` the agent runs inherits them. Decide there whether to scrub them from child processes, the same way `PI_PACKAGE_DIR` is kept out.
- **Precheck locally (decision needed).** Tiny Tapeout's precheck runs only in CI for now. Its Nix environment works locally in Docker with CI's exact Magic and KLayout, but its pip packages (the KLayout Python module) did not install in the `nixos/nix` image (ADR 0004, Consequences). Decide whether to build `tt_precheck`; doing so pins an image in `data/versions.json` and makes the `precheck` stage local.
- **CI session: DRC from a failed precheck.** A passing precheck job counts as evidence for the analog DRC stage (ADR 0003). When precheck fails and the failed step is the DRC check, the DRC stage fails. When precheck fails for another reason, DRC is unaffected.
- **Skills session: the design specification.** The advisory `spec` stage reads `docs/spec.md` by default and passes once the file has text (ADR 0003, Amendments). The skills session decides where the spec lives and what counts as evidence, and updates the stage's inputs and check.

## Known source conflicts
Resolved by the precedence rule under Rules for every session.

1. Clock speed: https://tinytapeout.com/faq/ says "At least 50MHz", while https://tinytapeout.com/specs/clock/ says "around 66 MHz". The spec page wins.
2. PDKs: https://tinytapeout.com/faq/ says "We are using the open source Skywater 130nm PDK", while https://tinytapeout.com/specs/analog/ lists sky130A, ihp-sg13g2 and gf180mcuD. The spec page wins.
3. IHP PDK name: https://tinytapeout.com/specs/analog/ lists ihp-sg13g2, while the ihp template's `gds.yaml` sets `pdk: ihp-sg13cmos5l # or ihp-sg13g2`. The template wins.
4. Analog DRC in CI: this brief said analog DRC has no CI counterpart. The sky-analog template's `gds.yaml` runs `TinyTapeout/tt-gds-action/precheck@ttsky26d`, which runs Magic DRC and KLayout FEOL/BEOL for sky130A (tt-support-tools `precheck/precheck.py`). The project owner corrected the brief on 2026-11-24.
5. Analog 3.3 V flag: https://tinytapeout.com/specs/analog/ says to set `uses_3v3: true`. The sky-analog template's `info.yaml` has `uses_vapwr` (template commit fdd487c, "rename uses_3v3 to uses_vapwr"). tt-support-tools `project_info.py` accepts `uses_3v3` as the legacy name. The template wins.
6. GF PDK name: https://tinytapeout.com/specs/analog/ says "gfmcu180D". The gf template's `gds.yaml` and the local hardening guide say `gf180mcuD`. The template wins.
7. GF LibreLane version: the gf template's `.devcontainer/Dockerfile` installs `librelane==2.4.2`. Its `gds.yaml` uses `tt-gds-action@ttgf26c`, which installs 3.0.14 for gf180mcuD, and https://tinytapeout.com/guides/local-hardening/ says `LIBRELANE_TAG=3.0.14`. Both are template files. The pin follows the workflow (3.0.14), because the template's GitHub Actions are the final check.
8. Tile sizes: each template's `info.yaml` comment lists the valid tile sizes. tt-support-tools `tech/<pdk>/tile_sizes.yaml` accepts more: sky130A adds 3x4, 4x4, 5x4, 6x4 and 8x4; gf180mcuD adds 2x1, 4x6 and 4x8; ihp-sg13cmos5l adds 2x1, 3x1, 4x1, 6x1 and 8x1. The template wins, so TapeLoop offers only the `info.yaml` list.
9. Gate-level netlist path: the digital templates' `test/README.md` says to copy `../runs/wokwi/results/final/verilog/gl/{your_module_name}.v`. https://tinytapeout.com/guides/local-hardening/ says `../runs/wokwi/final/pnl/$TOP_MODULE.pnl.v` (IHP: `final/nl/$TOP_MODULE.nl.v`), which matches what tt-support-tools `project.py` reads. Settled 2026-11-24 by real hardens of the sky, gf and ihp templates (LibreLane 3.0.14 and 3.1.0.dev4): the netlist is at `runs/wokwi/final/pnl/<top>.pnl.v` and `final/nl/<top>.nl.v`, and `runs/wokwi/results/final/verilog/gl/` does not exist. The templates' `test/README.md` is wrong; the guide is right. The gate-level tests passed with `final/pnl` for sky and gf and `final/nl` for ihp. TapeLoop uses the registry's `gateLevelNetlist` (ADR 0004).
10. sky130 tile dimensions: https://tinytapeout.com/faq/ says "about 160x100 um" (TT04 to TT10). The sky templates' `info.yaml` say "about 167x108 uM". tt-support-tools `tech/sky130A/tile_sizes.yaml` gives 161.00 x 111.52 for 1x1, and https://tinytapeout.com/specs/analog/ gives "1x2 tiles = 160x225um". TapeLoop stores no tile dimensions; the template's figure is the one to quote.
11. Analog export directory: https://tinytapeout.com/specs/analog/ exports with `lef write ../lef/<top>.lef -pinonly` and `gds write ../gds/<top>.gds`, so Magic runs one directory below the repository root. tt-support-tools `tech/sky130A/def/analog/magic_init_project.tcl`, which the same page links, writes `gds/` and `lef/` relative to Magic's working directory, so it expects the root. Of 130 real analog projects with a top `.mag`, 124 keep it one level below the root (120 in `mag/`), and 13 have stray `mag/gds/` or `mag/lef/` from running the script there (survey 2026-11-24, ADR 0004). Neither is a template file. TapeLoop follows the spec page and the projects: Magic runs in `mag/`.

## Glossary
Each line cites the page it came from. tinytapeout.com is preferred. For terms it does not define, the source is the primary documentation of the relevant tool or PDK (LibreLane, OpenROAD, Magic or the PDK docs). Verified 2026-11-23. LibreLane citations follow the pins: they point to the docs source in the LibreLane repository at tag 3.0.14, the version pinned for sky and gf. Read the Docs builds only `latest`, `stable` and `dev` for LibreLane. The cited text is identical at 3.1.0.dev4, the version pinned for ihp (checked 2026-11-24).

- **tile**: The unit of area a project is sized in. The standard tile is "about 160x100 um" (TT04 to TT10), projects default to 1x1, and larger sizes cost extra tiles. Dimensions vary by PDK. (https://tinytapeout.com/faq/)
- **shuttle**: A multi-project wafer (MPW) run, in which one wafer carries many projects so "the cost of a wafer" is "spread across multiple projects". (https://github.com/librelane/librelane/blob/3.0.14/docs/source/glossary.md, entry MPW)
- **harden**: To run a project through the LibreLane flow to produce its physical layout. The local guide does this with `./tt/tt_tool.py --pdk $PDK --harden`. (https://tinytapeout.com/guides/local-hardening/)
- **top module**: The project's entry-point Verilog module. Its name "must start with 'tt_um_'", must be unique, and it must use the fixed Tiny Tapeout port list. (https://tinytapeout.com/hdl/important/, https://tinytapeout.com/specs/analog/)
- **info.yaml**: The project's configuration file in the repository. It holds `top_module`, `tiles`, pinout, title, author and description, and you edit it to change tile size. (https://tinytapeout.com/specs/analog/, https://tinytapeout.com/faq/)
- **PDK**: The open-source process design kit a shuttle is manufactured with. The site lists sky130A, ihp-sg13g2 and gf180mcuD, and the local hardening guide also uses ihp-sg13cmos5l. (https://tinytapeout.com/specs/analog/, https://tinytapeout.com/guides/local-hardening/)
- **GDS**: The final layout file generated from the design, "the final GDS file that will be added to the Tiny Tapeout submission". (https://tinytapeout.com/faq/, https://tinytapeout.com/making_asics/)
- **LEF**: "An abstract version of the GDS with less information, used for routing." (https://tinytapeout.com/faq/)
- **DRC**: Design rule check, the process of determining whether a chip layout "satisfies a series of required parameters" set for the manufacturing process. (https://skywater-pdk.readthedocs.io/en/main/glossary.html#term-DRC)
- **LVS**: Layout versus schematic, "a comparison between the engineering schematic for a certain design (abstract) and its (concrete) physical layout". (https://github.com/librelane/librelane/blob/3.0.14/docs/source/glossary.md, entry LVS)
- **gate-level test**: The project's testbench run against the post-synthesis "Gate Level netlist" of real standard cells instead of the HDL source. The GDS action runs it automatically. (https://tinytapeout.com/hdl/testing/)
- **timing slack**: On a timing path, "the difference between data required and data arrival times". Negative slack is a timing violation. (https://github.com/librelane/librelane/blob/3.0.14/docs/source/usage/timing_closure/index.md)
