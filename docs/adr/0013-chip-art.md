# 0013. Silicon art: a cover macro made of legal squares, checked with CI precheck's own rules

- Status: Accepted (2026-11-27; the owner's decisions below)
- Date: 2026-11-27

## Context

The owner asked for `/chip-art`: put a picture on the chip as silicon art, see it on the real layout while placing it, and know before hardening that it passes the rules CI's precheck applies. The investigation (`docs/plans/chip-art.md`, "stage 1 report") ran every method on scratch copies of the end-to-end projects of all four templates; its logs are in `~/tapeloop-live/chip-art-2026-11-27/`. The facts this decision rests on, with their sources:

### Tiny Tapeout's guide and what it leaves out

1. **The guide.** https://tinytapeout.com/guides/creating-silicon-art/ (read 2026-11-27) covers SKY and IHP. The art is a macro: a GDS and a LEF with the cell's name, a blackbox Verilog module of that name instanced in the top module, `MACROS` in `src/config.json`, and two switches, `IGNORE_DISCONNECTED_MODULES` and `ERROR_ON_DISCONNECTED_PINS: false`. SKY's layer is met4 71/20 with prBoundary 235/4; IHP's is TopMetal1 126/0 with prBoundary 189/4.
2. **The guide fails as written on a design with logic**, on every digital template (stage 1 report, item 1): `CLASS BLOCK` cuts the cell rows under the art and its 10 µm halo, which leaves unpowered row stubs (LVS pin matching fails); the template's met4 power stripes run straight through art they are not cut for (DRC and LVS fail); and the gate-level test stops at "Unknown module type", because the netlist instances a module no test file defines.
3. **IHP's layer.** On ihp-sg13cmos5l, the template's PDK, precheck forbids TopMetal1 (tt-support-tools `precheck/tech_data.py:82,220` at `21568ef`) and names Metal4 as the project's top layer (`tech.py:215`). The guide's figures are written for SG13G2.

### What works

4. **A cover macro.** LEF `CLASS COVER` with an obstruction (`OBS`) on the art layer over the art: rows stay whole, cells can sit under the art, the router keeps its own metal of that layer out, and no halo is reserved. Passed harden, gate-level test and every precheck check on SKY, IHP and GF (stage 1, `sky-art`, `ihp-art`, `gf-art`).
5. **Power stripes.** They are not moved for art. An obstruction across a stripe makes the power generator cut it, and precheck then fails "Port VGND is too far from top edge of module" (`precheck/pin_check.py:391-398`). So the picture is cleared in a corridor around each stripe, with one obstruction on each side: passed on all three digital templates. The corridor's width is fact 14.
6. **The switches.** `ERROR_ON_DISCONNECTED_PINS: false` is not needed (the checker reports "0 are critical"). Without `IGNORE_DISCONNECTED_MODULES` the harden passes but logs at ERROR level "Macro/instance … has no power pins"; with the art module alone in the list the line goes, and no check on the user's logic is affected.
7. **The gate-level test** passes with `test/<cell>_blackbox.v` and one line in `test/Makefile`'s gate-level branch, as bleeptrack/crossstitching01 does. CI's gate-level job runs the project's own Makefile (`gl_test/action.yml` at `df73a1e7`), so the same line fixes CI.
8. **Analog.** The art as its own cell, `mag/<top>_art.mag`, used once in the top cell: Magic DRC clean, the extracted netlist identical to the one without art, export and all 19 precheck checks passed. Not proven: LVS on a layout with devices (the test cell had none).

### The rules

9. **Each PDK's art-layer rules** are read from the PDK files at precheck's versions and from tt-support-tools' tech files; `data/art.json` holds each with its file, lines and quote. Squares touching only at a corner fail every deck. The smallest square legal on its own is the largest of width, spacing, wide-metal spacing, √area and √hole area on the grid: sky130A 0.49 µm, ihp-sg13cmos5l 0.6 µm, gf180mcuD 0.38 µm.
10. **Rules about wide metal.** gf180mcuD's MSLOT4.1 forbids slot-free metal 30 µm wide. sky130A's Magic rules met4.5a and met4.5b (`sky130A.tech:4724-4731`) apply to metal that is 3 µm wide after shrinking and growing (`m4_huge`, `:1807-1814`): spacing to features near it depends on their surroundings, and the stage 2 legality test found 547 met4.5a findings in dithered pictures with solid areas. With solid areas kept under 3 µm (a hole pattern) there were none.
11. **Rotation.** A placed macro takes only the eight Manhattan orientations, and an art cell placed at another angle fails precheck's offgrid check (234 `m4_OFFGRID` vertices at 10°). Any other angle comes from rotating the picture before it becomes squares.
12. **The checks.** Precheck's DRC on the art alone is Magic's `magic_drc.tcl` plus the PDK's KLayout deck (sky130A `sky130A_mr.drc` beol and offgrid with `zeroarea.rb.drc`; ihp-sg13cmos5l `ihp-sg13cmos5l.drc`; gf180mcuD `gf180mcu.drc` `all,-density,-antenna`), 2–4 s each. The KLayout Python module cannot run a DRC deck; the application is needed. gf180mcu's deck needs KLayout 0.30.8 (tt-support-tools' `precheck/default.nix`), newer than any LibreLane image TapeLoop pins, and it calls `pmap` to log memory (`gf180mcu.drc:53`).
13. **CI runs only Magic and KLayout from Nix.** `precheck/action.yml` installs Python with setup-python and runs `precheck.py` inside `nix-shell`. The open question "Precheck locally" was blocked on a Python module inside the Nix image, which CI never uses.
14. **How wide a corridor must be.** OpenROAD's power generator bloats a stripe and each obstruction by the layer's spacing for their widths and cuts the stripe where the two bloated shapes meet (`openroad/pdn/src/shape.cpp`, `Shape::generateObstruction`, read at `789ca298`). In stage 2 a gf180mcuD harden with the art across the stripes and 0.50 µm between obstruction and stripe had two stripes cut 0.56 µm (twice Metal4's 0.28 µm spacing) beyond the obstruction, and precheck failed "Port VGND is too far from bottom edge of module: 130.35 > 10 um"; sky130A had passed with 0.65 µm against twice 0.3. So the corridor leaves twice the largest spacing the art layer's rules ask for, plus 0.2 µm, on each side of a stripe: 1.0 µm on sky130A, 1.4 µm on ihp-sg13cmos5l, 0.8 µm on gf180mcuD. The corridor also runs the die's full height whatever the DEF shows: every template's stripes span the tile, and the DEF of a harden whose stripes art had cut shows them shorter, which in stage 2 let the next art be placed where the stripe belonged and cut it again.

## Options

For the method: the guide as written (fails on every template with logic); `CLASS BLOCK` with smaller halos, as the two GF projects with art do (works only where the stubs reach a stripe, and costs placement area); a cover macro with obstructions and corridors (passes everywhere tested).

For the real check: (a) a pinned image with CI's exact Magic and KLayout; (b) the LibreLane image the user has, for sky and ihp only (gf's deck does not run on it); (c) only the in-process check, with the harden and CI as judges.

## Decision

The owner's answers of 2026-11-27, in order.

1. **IHP uses Metal4 on ihp-sg13cmos5l**, the layer tt-support-tools names; the conflict with the guide is Known source conflict 19.
2. **Departures from the guide, all accepted.** Each one, and the run that proves it is needed:

   | Departure | Why | Proof |
   |---|---|---|
   | `CLASS COVER` with `OBS` on the art layer, not a bare `CLASS BLOCK` | a block cuts rows and leaves unpowered stubs | stage 1, `sky-art` at `[24.2, 30]`: 476 DRC, 34 LVS errors; IHP as the guide: 18 LVS errors |
   | The picture cleared over the power stripes | a stripe through art shorts; an obstruction across one cuts it and fails precheck | stage 1, `sky-art` at `[30, 10]`: 6 DRC, 17 LVS errors; `pin_check.py` "Port VGND is too far from top edge" |
   | No `ERROR_ON_DISCONNECTED_PINS: false` | not needed, and it would hide the user's own mistakes | stage 1, every passed harden ran without it |
   | `test/<cell>_blackbox.v` and one line in `test/Makefile` | the gate-level test stops at "Unknown module type" | stage 1, every digital template |

   The blackbox file lives in `test/`. The Makefile edit follows the rule for the Verilog edit: TapeLoop makes it only where it finds the line it expects (`VERILOG_SOURCES += $(PWD)/gate_level_netlist.v`), and otherwise shows the line to add by hand.
3. **The real check runs in a pinned image with CI's tools, and the image is optional.** `/chip-art` offers it the first time it is used, with its size and the commands; the person may decline, and the choice is kept (`art.checkImage` in `~/.tapeloop/tapeloop.json`). Without it the instant check runs and the panel says the real check has not run; the harden and CI are the judges.
   - **How it is built.** A throwaway `nixos/nix:2.19.1` container (digest-pinned) builds a `buildEnv` of Magic and KLayout from the two nixpkgs revisions in tt-support-tools' `precheck/default.nix`, with bash, coreutils and procps; keeps only the store paths they load; and streams them as a tar into `docker import`. Nothing is left in Docker's build cache, and the nix image is removed afterwards when TapeLoop pulled it. A version check (`magic --version`, `klayout -v`) ends the build.
   - **Its size.** 1.54 GB (`tapeloop-precheck:2a2fc3d0cfd8`; 159 of 385 store paths kept, 1.2 GB of them), down from 4.07 GB for the stage 1 probe, which carried Python, uv and a gdstk build. About 3 GB of Docker's space while it builds. The tool versions are CI's: Magic 8.3.568, KLayout 0.30.8.
   - **The PDK.** The check uses the PDK at precheck's version (`precheckPdk` in the pins): a LibreLane root that already holds that version, or else its own root `pdk/precheck-<hash>`, downloaded for the project's own PDK only, after its size is shown (`checkPdkSize` in `data/art.json`).
   - **Pinned** as `precheck` in `data/versions.json` (nix image, both nixpkgs revisions, Magic, KLayout, tt-support-tools' commit, sizes). `doctor --check-pins` and the weekly report compare it with tt-support-tools' `precheck/default.nix` and say when `precheck/` changed upstream; doctor lists the image with the others TapeLoop made.
   - **No local `tt_precheck` in this work.** What it would take is below.
4. **`IGNORE_DISCONNECTED_MODULES`** names only the art cell: added to the list when one exists, never replacing it, and only that entry removed on removal.
5. **Analog:** one `use` block in the top cell, shown as a diff before it is written, removed byte for byte.
6. **Analog export:** after applying, TapeLoop offers to run the spec's two export commands (Magic, shown first, with a confirmation). Declined, it gives the commands. Until the export holds the art, the panel and `tt_status` say the art is not yet in the exported files.
7. **Names:** the cell `<top_module>_art`, the instance `art_0`, the files in `macros/`.
8. **The pin band:** see "The pin band" below.
9. **First placement** is the largest unbroken gap between power stripes; the art may then be enlarged across stripes.
10. **The preview always draws the power stripes and corridors.** When the art first crosses one the status line says "Power lines pass through the art here; the picture is cleared around them."
11. **The fit key** toggles between the largest unbroken gap and the whole free space, and the status says which.
12. **The information view** also says, in a few sentences, that TapeLoop's method differs from the guide and why; that logic can be placed under the art; and on analog the capacitance caution.
13. **Analog LVS with art on a layout with devices** stays in `docs/unverified.md`, and the analog information view says it is not proven.
14. **Keys** as proposed in the stage 1 report.
15. Everything else as in the owner's request and the stage 1 plan.

### The method

- **Squares, legal by construction.** The picture is decoded (Pillow, pinned as `art.pillow`, in `~/.tapeloop/toolchain/venvs/pillow-<version>`), rotated and sampled into a grid of squares of at least the minimum size, on the PDK's grid. Transparency is never metal. A square that would touch another only at a corner is resolved; runs are merged into rectangles; on a PDK with a solid-metal limit (gf180mcuD 30 µm, sky130A 3 µm) a one-square hole is opened where all eight neighbours are metal, on a lattice close enough that every solid window as wide as the limit holds one, and squares are at most a quarter of the limit. Corridors around the stripes and the person's own layout are cleared.
- **The instant check** runs on every change, in TypeScript: corners, solid windows, outside the free space, into the pin band, metal share. **The real check** runs precheck's own commands on the art alone in the pinned image once the art settles (1.2 s) and always before applying, when the image is there.
- **One code path for preview and file.** The squares the panel draws are the squares written; the integration test compares the preview with KLayout's render of the written GDS within one pixel.
- **The files**, written only by the apply step after one diff and one confirmation, never when the art is illegal: `macros/<cell>.gds` and `.lef` (deterministic: fixed dates, sorted shapes, so the same settings give the same bytes), `test/<cell>_blackbox.v`, optionally `macros/<cell>.source.png` (a copy of the picture; the repository may be public), and the edits to `src/config.json`, `src/project.v` and `test/Makefile`, or on analog `mag/<cell>.mag` and the `use` block. The settings go to `.tapeloop/project.json` under `art` (a list, one entry for now; no path from this computer), with each file's hash and each insertion, so removal undoes exactly what was added. Nothing is committed.
- **The project model.** `macros/**` joins the digital harden, precheck and viewer inputs, so applying makes their evidence stale; on analog the art cell is already a `*.mag` input. The dashboard and `tt_status` say whether the art has been hardened (or, on analog, exported) since it was applied. The agent's `tt_art` reads the art's state and runs the real check; it never places art.
- **The panel** is `/view-chip`'s drawing through the shared panel host (`chip-art` in `PANEL_IDS`), with its probe, placeholders and no-graphics fallback. While a key is held, TapeLoop draws the art's squares onto the last sharp picture; KLayout's sharp picture follows 150 ms after the keys stop. With no harden yet, the tile outline from tt-support-tools' `tile_sizes.yaml` is drawn empty with a message.

## The pin band

The band below the top edge kept free so the router can reach the signal pins (`placement.pinBand` in `data/art.json`). It started at 10 µm and is now **5 µm**. Every digital template puts its 43 signal pins on the art layer at the top edge, 1 µm long, so the band must at least hold a pin and a spacing (about 1.5 µm). The stage 2 hardens, each with the test picture fitted to the whole free space so its obstruction reaches the band (the 5 µm rows are the final code, with the corridors of fact 14):

| Template | Band | Art's top edge below the die's | Signal pins routed | Harden, precheck |
|---|---|---|---|---|
| sky | 10 µm | 10.2 µm | 43 of 43 | pass, 17 of 17 |
| sky | 5 µm | 5.0 µm | 43 of 43 | pass, 17 of 17 |
| sky | 2 µm | 2.1 µm | 43 of 43 | pass, 17 of 17 |
| ihp | 10 µm | 10.1 µm | 43 of 43 | pass, 10 of 10 |
| ihp | 5 µm | 5.2 µm | 43 of 43 | pass, 10 of 10 |
| ihp | 2 µm | 2.8 µm | 43 of 43 | pass, 10 of 10 |
| gf | 5 µm | 5.1 µm | 43 of 43 | pass, 12 of 12 |

The router never needed the art layer below a pin: it drops to the layer underneath at the pin. 5 µm keeps room for a design whose wiring near the pins is busier than this counter's; 2 µm passed too, so the band can come down if a person needs the room. Logs: `~/tapeloop-live/chip-art-2026-11-27/precheck-runs/*-band*` and each project's `harden.log`.

## End-to-end runs (stage 2)

Every file written by TapeLoop's own code (`planApply`, as `/chip-art` applies), on the scratch copies of the end-to-end projects, with the 64×48 test picture:

- **sky, ihp, gf (digital):** harden, gate-level test and the full precheck (`precheck.py` with CI's Magic and KLayout) passed on all three, first with gf's art in the largest gap and sky's and ihp's across the stripes, then, with the final code, all three across the stripes over the whole free space (829, 2291 and 5950 squares cleared in the corridors; 1.14, 1.49 and 0.82 µm from obstruction to stripe). The harden logs carry no "has no power pins" line.
- **What the runs found and fixed:** the gf deck needs `pmap` in the check image; on sky130A met4.5a needs solid metal kept under 3 µm (fact 10); gf's stripes were cut with corridors one spacing wide, and the next art read the cut stripes from the DEF as shorter (fact 14). Each failed a harden or precheck before its fix and passed after.
- **sky through CI:** pushed as the end-to-end tests do (`gh repo create … --public --source .`, one commit with the noreply address) to `starhopp3r/tapeloop-e2e-art-sky-2026-11-28`. Run 46031061974 (art across the stripes, first corridors): gds, precheck and gl_test passed, as did the test and docs workflows; the viewer failed on the Pages deploy, which this repository does not have enabled, as in the 2026-11-25 runs. Run 46033779101 (the final code, art over the whole free space at the 5 µm band): gds, precheck and gl_test passed, and the test and docs workflows; the viewer failed the same way.
- **sky-analog:** the art cell and the `use` block written; Magic DRC 0 (as without art); the extracted netlist identical to the one without art; the export run with the panel's commands carries the art as met4 obstructions; all 17 precheck checks passed on the exported GDS, arranged as tt-gds-action's `custom_gds` does. Removal restored the top cell and `project.json` byte for byte; the exported files keep the art until the next export, which the panel then offers.
- The full precheck ran in an image built for these runs only (`FROM` the check image, with Python 3.11 and `precheck/requirements.txt`, 2.96 GB), deleted afterwards.

## What a local `tt_precheck` would take

The pinned image now holds CI's Magic and KLayout. A local precheck would also need:

- Python 3.11 and `precheck/requirements.txt` beside them (CI installs both outside Nix): either a second, larger image built `FROM` this one, or a managed venv on the host whose `klayout` module only reads GDS (the decks run in the image);
- tt-support-tools at the commit CI checks out (`main`, so moving), cloned per check or pinned and re-read by `--check-pins`;
- the precheck PDK versions for each template, downloaded on agreement (sky130A 2.1 GB, ihp 1.0 GB, gf180mcuD 3.5 GB);
- `tt_tool.py --create-tt-submission` before it, as the action runs, and the `precheck` stage made local in the registry, with CI's result still the final word;
- its own ADR amendment, since today precheck is CI-only by the owner's decision of 2026-11-24.

The stage 2 end-to-end runs used such an image (the first item), built temporarily and deleted afterwards.

## Consequences

- Art works on every template with a design under it, at any angle and size the tile allows, and the files it writes pass CI's DRC by construction; the real check confirms it before anything is written.
- TapeLoop now depends on the art-layer rules staying as `data/art.json` cites them. The weekly report and `--check-pins` say when tt-support-tools' `precheck/` changes, and the integration test re-runs the real check on many pictures per PDK.
- A user who declines the check image gets art that is legal by construction but not confirmed; the harden and CI judge it.
- The person's `src/config.json`, `src/project.v` and `test/Makefile` gain lines TapeLoop marks and removes exactly; a file TapeLoop cannot read with certainty gets the lines shown to add by hand.
- New disk use: the check image (1.54 GB, optional), the precheck PDK for the project's own PDK when no LibreLane root holds that version (1.0–3.5 GB), and the Pillow environment (25 MB).
