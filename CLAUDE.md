# TapeLoop

TapeLoop is a chip design agent harness for Tiny Tapeout (https://tinytapeout.com). It is built on the Pi agent harness (https://github.com/earendil-works/pi, MIT, TypeScript, Node 22.19 or newer). A user runs `tapeloop` in a terminal, picks a Tiny Tapeout template, and works with the agent from idea to shuttle submission.

## Decisions already made
- TapeLoop is its own CLI that wraps Pi. All TapeLoop behaviour lives in one Pi package (extensions, skills, prompt templates, themes). We do not edit Pi's source beyond the minimum needed for branding. ADR 0001 will record the exact mechanism.
- The UI is a terminal UI built with Pi's extension UI API (ctx.ui and pi-tui components). There is no web or desktop app.
- Chip tools run locally through Tiny Tapeout's Docker-based flow (tt-support-tools and LibreLane). The template's own GitHub Actions are the final check before submission.
- Skills: all 27 skills from https://github.com/mattpocock/skills (MIT) are ported and rewritten for chip design, and chip-specific skills are added. Upstream attribution is kept.

## Templates TapeLoop offers
- ihp: IHP, digital Verilog, https://github.com/TinyTapeout/ttihp-verilog-template
- sky: SkyWater 130, digital Verilog, https://github.com/TinyTapeout/ttsky-verilog-template
- sky-analog: SkyWater 130, analog and mixed signal, https://github.com/TinyTapeout/ttsky-analog-template
- gf: GlobalFoundries 180, digital Verilog, https://github.com/TinyTapeout/ttgf-verilog-template

## Rules for every session
- Facts about Pi, Tiny Tapeout, PDKs and tool versions come from the source: the installed Pi package's docs/ and examples/ folders, the cloned template repositories, and tinytapeout.com. Never write them from memory. If a source and this brief disagree, stop and tell me.
- Version pins (LibreLane version, PDK names, template commits) live in one data file together with the date they were verified. Nothing else hardcodes them.
- Every feature has tests. Anything that needs Docker, a PDK or the network is an integration test, skipped by default and enabled with an environment variable.
- UI code checks ctx.mode before using TUI-only APIs, so print, JSON and RPC modes keep working.
- Pi has no permission system and runs with the user's permissions. TapeLoop tools never run destructive commands outside the project directory.
- TapeLoop never submits a design to a shuttle and never pushes to a remote without explicit confirmation.
- Significant decisions get an ADR in docs/adr/.
- Commit in small steps with clear messages. Do not push unless I ask.

## Glossary
Each line is sourced from the tinytapeout.com page it cites. Verified 2026-11-23. Terms marked UNSOURCED have no definition on tinytapeout.com yet; leave them unsourced until the project owner decides where their definitions come from.

- **tile**: The unit of area a project is sized in. The standard tile is "about 160x100 um" (TT04 to TT10), projects default to 1x1, and larger sizes cost extra tiles. (https://tinytapeout.com/faq/)
- **shuttle**: UNSOURCED. The site uses the word (for example "Some shuttles (such as our GF180-based ones)") but never defines it. Checked: /faq/, /guides/, /hdl/, /hdl/testing/, /hdl/important/, /guides/local-hardening/, /specs/, /specs/analog/, /specs/clock/, /making_asics/. There is no /glossary/ page (404).
- **harden**: To run a project through the LibreLane flow to produce its physical layout. The local guide does this with `./tt/tt_tool.py --pdk $PDK --harden`. (https://tinytapeout.com/guides/local-hardening/)
- **top module**: The project's entry-point Verilog module. Its name "must start with 'tt_um_'", must be unique, and it must use the fixed Tiny Tapeout port list. (https://tinytapeout.com/hdl/important/, https://tinytapeout.com/specs/analog/)
- **info.yaml**: The project's configuration file in the repository. It holds `top_module`, `tiles`, pinout, title, author and description, and you edit it to change tile size. (https://tinytapeout.com/specs/analog/, https://tinytapeout.com/faq/)
- **PDK**: The open-source process design kit a shuttle is manufactured with. The site lists sky130A, ihp-sg13g2 and gf180mcuD, and the local hardening guide also uses ihp-sg13cmos5l. (https://tinytapeout.com/specs/analog/, https://tinytapeout.com/guides/local-hardening/)
- **GDS**: The final layout file generated from the design, "the final GDS file that will be added to the Tiny Tapeout submission". (https://tinytapeout.com/faq/, https://tinytapeout.com/making_asics/)
- **LEF**: "An abstract version of the GDS with less information, used for routing." (https://tinytapeout.com/faq/)
- **DRC**: UNSOURCED. The term is mentioned on https://tinytapeout.com/specs/analog/ ("to avoid weird DRC issues") but not defined on any page checked.
- **LVS**: UNSOURCED. The term is listed as an analog flow step on https://tinytapeout.com/specs/analog/ ("extract, LVS and post layout simulate") but not defined on any page checked.
- **gate-level test**: The project's testbench run against the post-synthesis "Gate Level netlist" of real standard cells instead of the HDL source. The GDS action runs it automatically. (https://tinytapeout.com/hdl/testing/)
- **timing slack**: UNSOURCED. The word "slack" does not appear on any page checked. The closest text is the FAQ's mention of "the final timing analysis" (https://tinytapeout.com/faq/).
