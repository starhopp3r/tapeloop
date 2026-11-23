# TapeLoop

TapeLoop is a chip design agent harness for Tiny Tapeout (https://tinytapeout.com). It is built on the Pi agent harness (https://github.com/earendil-works/pi, MIT, TypeScript, Node 22.19 or newer). A user runs `tapeloop` in a terminal, picks a Tiny Tapeout template, and works with the agent from idea to shuttle submission.

## Decisions already made
- TapeLoop is its own CLI that wraps Pi. All TapeLoop behaviour lives in one Pi package (extensions, skills, prompt templates, themes). We do not edit Pi's source beyond the minimum needed for branding. ADR 0001 will record the exact mechanism (see Open questions).
- The UI is a terminal UI built with Pi's extension UI API (ctx.ui and pi-tui components). There is no web or desktop app.
- TapeLoop itself is TypeScript only. Python appears only in users' projects and in the tool environment TapeLoop manages.
- Chip tools run locally:
  - Digital templates use Tiny Tapeout's Docker-based flow (tt-support-tools and LibreLane).
  - The analog template uses Magic as the primary tool, because Tiny Tapeout's analog specs are written around it, plus netgen, ngspice, xschem and KLayout when installed. TapeLoop detects these tools and never installs them.
- The template's own GitHub Actions are the final check before submission. TapeLoop runs only the CI checks a template ships.
- The analog flow has no gate-level test. Simulation, DRC and LVS are local stages with no CI counterpart. The exact analog stage list is defined in a later session from the template and https://tinytapeout.com/specs/analog/.
- Skills: the 27 skills listed in the plugin manifest (`.claude-plugin/plugin.json`) of https://github.com/mattpocock/skills (MIT) at the pinned commit are ported and rewritten for chip design. That set matches the list on aihero.dev/skills. The repository's other skills are out of scope. Chip-specific skills are added. Upstream attribution is kept.
  - Attribution has two parts. Each ported skill's metadata names the upstream skill and the pinned commit it derives from. `NOTICE` credits mattpocock/skills under MIT with its copyright line.
  - Skills never quote template code. A skill always runs inside a project created from a template, so it tells the agent to read the real file there (for example `src/project.v` or `test/Makefile`) and work from it. If a skill seems to need an embedded excerpt, stop and ask the project owner first.
  - The skills about skills are ported lightly. `setup-matt-pocock-skills` becomes `setup-tapeloop`. `ask-matt` becomes `ask-tapeloop` and routes among TapeLoop's skills. `writing-for-agents` keeps its purpose and uses TapeLoop examples.
- The template registry is data. Adding a template, for example ihp-analog later, is a data-only change.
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
- Version pins live only in the pins data file. Nothing else hardcodes them.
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
- **ADR 0001: how TapeLoop wraps and brands Pi.** The next session is a spike that tries both routes and writes ADR 0001. Starting point, from Pi's repository on 2026-11-23:
  - `packages/coding-agent/docs/cli-integration.md`, section "Fork and rebrand Pi", says "A source fork can change the CLI name and configuration directory through `package.json`" using `piConfig: { name, configDir }`. The top-level `bin` field sets the executable name. These affect the CLI banner, configuration paths and derived environment variable names.
  - `packages/coding-agent/src/config.ts` reads `piConfig` from the package.json of the package the process started from (Pi's own package). So `piConfig` alone seems to need a fork or a repackaged copy of Pi, not a plain npm dependency.
  - Candidate A, the dependency wrapper: depend on the published `@earendil-works/pi-coding-agent` and launch it from a `tapeloop` entry point (SDK in `examples/sdk/`, or `RpcClient`). Leads to test:
    - Whether setting `PI_CODING_AGENT_DIR` (derived in `config.ts` as `${APP_NAME}_CODING_AGENT_DIR`) keeps TapeLoop's config separate.
    - TapeLoop's own extension can set the header and terminal title with `ctx.ui.setHeader` and `ctx.ui.setTitle` (`docs/extensions.md`). Visible branding may then not need `piConfig` at all.
    - List exactly what still says "Pi" on this route: help text, `--version`, update prompts, error messages, and config and session paths.
  - Candidate B, the thin fork: a minimal fork that sets `piConfig` and `bin`. If the spike picks this, Pi's LICENSE and copyright notice stay in the fork untouched, and `NOTICE` lists Pi.
- **Glossary sources follow the pins.** In the session that fills the pins file, change the glossary's LibreLane citations to the docs for the pinned LibreLane version.
- **Guard extension** for the destructive-command rule: built in a later session.
- **Analog stage list**: defined in a later session from the template and the analog specs page.

## Known source conflicts
Resolved by the precedence rule under Rules for every session.

1. Clock speed: https://tinytapeout.com/faq/ says "At least 50MHz", while https://tinytapeout.com/specs/clock/ says "around 66 MHz". The spec page wins.
2. PDKs: https://tinytapeout.com/faq/ says "We are using the open source Skywater 130nm PDK", while https://tinytapeout.com/specs/analog/ lists sky130A, ihp-sg13g2 and gf180mcuD. The spec page wins.
3. IHP PDK name: https://tinytapeout.com/specs/analog/ lists ihp-sg13g2, while the ihp template's `gds.yaml` sets `pdk: ihp-sg13cmos5l # or ihp-sg13g2`. The template wins.

## Glossary
Each line cites the page it came from. tinytapeout.com is preferred. For terms it does not define, the source is the primary documentation of the relevant tool or PDK (LibreLane, OpenROAD, Magic or the PDK docs). Verified 2026-11-23.

- **tile**: The unit of area a project is sized in. The standard tile is "about 160x100 um" (TT04 to TT10), projects default to 1x1, and larger sizes cost extra tiles. Dimensions vary by PDK. (https://tinytapeout.com/faq/)
- **shuttle**: A multi-project wafer (MPW) run, in which one wafer carries many projects so "the cost of a wafer" is "spread across multiple projects". (https://librelane.readthedocs.io/en/stable/glossary.html#term-MPW)
- **harden**: To run a project through the LibreLane flow to produce its physical layout. The local guide does this with `./tt/tt_tool.py --pdk $PDK --harden`. (https://tinytapeout.com/guides/local-hardening/)
- **top module**: The project's entry-point Verilog module. Its name "must start with 'tt_um_'", must be unique, and it must use the fixed Tiny Tapeout port list. (https://tinytapeout.com/hdl/important/, https://tinytapeout.com/specs/analog/)
- **info.yaml**: The project's configuration file in the repository. It holds `top_module`, `tiles`, pinout, title, author and description, and you edit it to change tile size. (https://tinytapeout.com/specs/analog/, https://tinytapeout.com/faq/)
- **PDK**: The open-source process design kit a shuttle is manufactured with. The site lists sky130A, ihp-sg13g2 and gf180mcuD, and the local hardening guide also uses ihp-sg13cmos5l. (https://tinytapeout.com/specs/analog/, https://tinytapeout.com/guides/local-hardening/)
- **GDS**: The final layout file generated from the design, "the final GDS file that will be added to the Tiny Tapeout submission". (https://tinytapeout.com/faq/, https://tinytapeout.com/making_asics/)
- **LEF**: "An abstract version of the GDS with less information, used for routing." (https://tinytapeout.com/faq/)
- **DRC**: Design rule check, the process of determining whether a chip layout "satisfies a series of required parameters" set for the manufacturing process. (https://skywater-pdk.readthedocs.io/en/main/glossary.html#term-DRC)
- **LVS**: Layout versus schematic, "a comparison between the engineering schematic for a certain design (abstract) and its (concrete) physical layout". (https://librelane.readthedocs.io/en/stable/glossary.html#term-LVS)
- **gate-level test**: The project's testbench run against the post-synthesis "Gate Level netlist" of real standard cells instead of the HDL source. The GDS action runs it automatically. (https://tinytapeout.com/hdl/testing/)
- **timing slack**: On a timing path, "the difference between data required and data arrival times". Negative slack is a timing violation. (https://librelane.readthedocs.io/en/stable/usage/timing_closure/index.html)
