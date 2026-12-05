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

## Amendments

### 2026-11-30: the art shown, a better conversion, a plain status, and the first-time path

Decided by the owner after the diagnosis (`docs/plans/chip-art-diagnosis.md`, 2026-11-29), which found the art invisible in the panel and the conversion poor for small art. Its causes and the evidence are there; this records what was built for each, on sky130A, ihp-sg13cmos5l, gf180mcuD and SKY analog alike. Every value below was measured; the logs and pictures are in `~/tapeloop-live/chip-art-fixes-2026-11-29/`.

**The art is shown (diagnosis cause 1).**
- The art is TapeLoop's own overlay (`packages/shared/src/art/compose.ts`), not the art layer in the PDK's style: a solid white fill over everything. The layout under it is KLayout's drawing with the PDK's layer file, rendered once per view and cached; TapeLoop paints the art over it. A change of the art is one new frame: there is no longer a quick picture and a sharp one, so nothing changes when the keys stop. This amends decision "The panel" above (quick frames, then KLayout's sharp picture 150 ms later) and ADR 0012's decision 3 for /chip-art (ADR 0012, Amendments, 2026-11-30).
- The power lines' corridors are a one-pixel outline on each long side at 55% and a 10% tint inside; the free space a dashed one-pixel outline. Every art pixel is brighter than every other pixel in the default view (asserted).
- `v` cycles three views: the art over the layout dimmed to 30% (the default), over the layout as drawn, and alone on a plain background (black, or white with dark art in a light theme). `b` shows the picture view: the original on the left, the squares on the right, each solid, the squares the corridors cleared faintly tinted. The conversion step opens on the picture view; `b` brings it back in the place step. The title says which view is shown.
- **The contrast target.** The diagnosis's measure d′ (square-sized blocks in the art's box: art blocks' mean brightness minus other blocks', over the spread of block means in the same view without the art) must reach 10 in the default view (`ART_DPRIME_TARGET`). Why 10: the art in the PDK's style measured 0.26–0.76 and could not be seen; the old quick frame measured 1.5–2.4 and showed the art only as a blob; the solid overlay over the layout dimmed to 30% measured 15–27 in the prototype on all three PDKs. 10 is four times the blob, with room left for the densest layout tried. It is asserted in unit tests on every PDK, at four sizes and in both themes, and in the live runs with the real renderer: sky130A 13.8–25.4, ihp-sg13cmos5l 13.3–22.8, gf180mcuD 10.8–13.7, SKY analog 15.4 and more. gf180mcuD at the whole free space (408 columns, 2.9 screen pixels a square at a 2700-pixel drawing area) is the tightest.

**The conversion (causes 2, 4, 7 and 8).**
- Each square now takes enough samples to see every pixel (4 to 24 a side, about 4 million in all), its mean value and its dark share.
- **Keep lines** (`k`): a square whose dark share reaches the line weight's share is metal too, so a stroke narrower than a square becomes one square wide instead of vanishing. `(` and `)` move the weight: kept at 35%, 20%, 8% (the default), 3%, then 3% widened by one or two squares. Asserted: thin-line and stroked-text fixtures keep every stroke as one connected piece at 24 to 96 squares.
- **Styles** (`t`): brightness; colour counts as dark (brightness lowered by 1.5 × how colourful a pixel is); outline (a pixel is dark where a colour step of 64 or more lies across it, two pixels apart, plus the dark areas); shaded (Floyd–Steinberg). `d` still switches to and from shaded.
- **The start, chosen from the picture** (`packages/shared/src/art/picture.ts`):
  - pixel art when one block per square fits the free space and the picture, at its own pixel size (an enlarged picture's block is found), is at most 256 pixels a side or has at most 16 colours: one pixel per square, no keep lines;
  - a photograph when fewer than 55% of its pixels match the pixels right of and below them (within 6 a channel): shaded, no keep lines;
  - otherwise a drawing, with keep lines: outline when 30% or more of its non-white pixels are colourful (chroma 48 or more) and 3% or more are dark (under 80); colour when colourful without dark outlines; brightness when grey.
  - The starting cut-off is Otsu's threshold of the style's values (the middle of the tied range for two pure colours). The person changes all of it.
- **Pixel art** (`P` switches it): whole multiples only (`[ ]`), quarter turns (`, .`), mirroring (`m`); its first size is the largest whole multiple that fits. Squares the corner repairs add are drawn orange and counted.
- **Corner repairs** fill the empty square the picture is darker over, then the one with more metal beside it, so a stroke keeps its direction.
- **Drawings for the chip:** `w` saves a blank PNG of exactly as many pixels as the chosen space has squares, white, with the corridors transparent; `W` saves the art at one pixel per square. Each carries where its top-left square goes (a `tapeloop-art` tEXt chunk: PDK, square, corner, size), so loading it back puts every pixel on its square: an untouched export gives the same squares (asserted).

**What survived and the plain status (causes 3, 5 and the first-time path).**
- The first placement is the whole free space, centred, for every picture; decision 9 (the largest unbroken gap first) is withdrawn. `p` still switches between the largest unbroken gap and the whole free space; `r` starts again from the picture's own start.
- After every change the status says plainly whether the placement is okay; if not, what is wrong and which way to go ("Move it left 2.40 µm (←)", "the art is larger than the free space. Make it smaller"). What counts as okay is unchanged: inside the free space, clear of the pins, clean in the instant check, and in the real check once it has run. Illegal art is still never written.
- A line says what survived: the share of the picture's dark parts on metal, the thinnest stroke kept at this size, and how many strokes were lost (and how many to power lines). Below 75% kept, or with any stroke lost, it is in the warning colour, so a green okay is never the only message on a damaged picture.
- The power lines' cost is stated ("Power lines clear 27% of the picture") and `g` moves the art to the nearest place where they clear the least.

**Holes (cause 6).** Holes are opened only as close as the rule needs: every k − 2 squares, k squares being the solid-metal limit (sky130A every 5 squares at 0.49 µm, gf180mcuD every 77 at 0.38 µm; ihp-sg13cmos5l has no such rule). Proven on each PDK that has holes, with the art written by the shipped code at the whole free space, the owl photograph cut by brightness (large solid areas):
- sky130A (counter project, 879 holes): harden passed (Magic DRC, LVS, routing DRC, antenna, power grid all 0), gate-level test 1 of 1, full precheck with CI's tools clean;
- gf180mcuD (12 holes, solid areas up to the 30 µm window): harden passed, gate-level 5 of 5, full precheck clean;
- SKY analog (2249 holes): Magic DRC 0, the extracted netlist identical to the one without art, export, full precheck clean;
- the real check on every PDK with every style, line weight and pixel-art turn (`packages/shared/test/integration/art.test.ts`).
The information view now gives the hole spacing for the current square size.

**The first-time path.**
- The check image (and the PDK at precheck's version) is offered inside the panel when the first real check is needed, not before a picture. Declining is remembered only so it is not offered by itself again; `R` offers it whenever the person wants it.
- The picture step says what works (black and white, strokes two squares thick, no corner-only joins, about seven squares a letter) and how many squares the space holds; the information view gives fuller advice.
- "Keep a copy of the picture" is asked when applying, on the picture view of what will be written, before the diff.
- After applying, TapeLoop offers its own picture of the art over the layout (dimmed, 2048 pixels on the long side) into `docs/<cell>.png`, recorded with the art so removal removes it; and says once a project that the picture CI renders will not show the art, because Tiny Tapeout's renderer draws the standard cells over it (diagnosis, "After the harden").

**Keys** (the complete list is `?` in the panel):
- picture step: type or drop a path, enter open, x remove (path empty, art applied), F1 info, esc close;
- conversion: ←→ cut-off (shift ×10), n swap, t style, d shaded on and off, k keep lines, ( ) thinner and thicker, P pixel art, [ ] square size, enter place, esc back;
- placing: ←↑↓→ move (shift ×10), [ ] size ({ } ×10; pixel art: whole multiples), , . turn (< > 15°; pixel art: quarter turns), m mirror (pixel art), p fit, g least power-line cost, r reset, e exact, tab pan, enter apply, c convert, x remove;
- both: v view, b picture view, w blank sheet, W art as pixels, R real check, +/- zoom, l layers (o only this, h hide all, a show all), s save, i info, ? all keys, q close;
- applying: y or n keep a copy, then enter writes; after applying, y saves the docs picture; the offer: y set up, n not now.

**Art on lower metal layers is not pursued.** The reference projects that show crisp small art (tt09ball-gdsart) draw on met1 and met2, where the squares can be 0.28 µm, but only by reserving the area under the art (a `CLASS BLOCK` with 50 µm halos) and switching off LVS and Magic and KLayout DRC in the harden (diagnosis, "The reference"). On a design with logic the art would take the cells' own layers, and the brief's rule never switches off a connection or rule check. Smaller squares on the art layer itself are investigated in `docs/plans/chip-art-squares.md` and built in the amendment below.

**Tests:** `packages/shared/test/art-conversion.test.ts` (styles, keep lines, pixel art, repairs, holes, survival, status, drawings, overlay, PNG), `packages/tapeloop-pack/test/chip-art.test.ts` (every step and key, the views, d′ on every PDK, size and theme, the offer, applying), `packages/tapeloop-pack/test/view-chip-art.test.ts`, `packages/cli/test/launcher/chip-art.test.ts` (every key in a pseudo-terminal, the narrow key line), and, opt-in, `packages/shared/test/integration/art.test.ts` and `packages/cli/test/launcher/chip-art-live.test.ts` (the live panel with the real renderer on each PDK and analog).

### 2026-11-30, smaller squares: legal after clean-up

From `docs/plans/chip-art-squares.md` (the investigation, on this branch) and the owner's answers to its questions.

**The square.** The default square is the smallest the width and spacing rules allow, plus any wide-spacing rule a two-square line already triggers (`minSquare`): sky130A and SKY analog 0.30 µm, ihp-sg13cmos5l 0.24 µm (Mn.e), gf180mcuD 0.28 µm. The whole square, where every shape is legal on its own (`wholeSquare`: 0.49, 0.6 and 0.38 µm, the only size before), stays: `[ ]` still step up to it and beyond, and `z` switches between the two keeping the art's size and centre. The whole free space holds 2.7× as many squares on sky130A, 6.3× on ihp-sg13cmos5l and 1.8× on gf180mcuD.

**"Legal by construction" becomes "legal after clean-up" below the whole square** (`cleanup.ts`, `squareRules`). After the corridors are cleared, and in this order:
1. corners, small shapes and small holes, repeated until nothing changes: no corner-only contacts (the stroke's direction kept, as before); a shape under nShape squares grows into empty squares the picture is nearly dark over (within 48 of the cut-off) that touch nothing else, or is removed; an enclosed hole under nHole squares grows into metal the picture is nearly light over and that is surrounded by metal, or is filled;
2. the lattice last: h × h holes (h² ≥ nHole), each opened only where the hole and its one-square ring are metal, every k − h − 1 squares, k being the smallest solid-metal limit in squares: the slot rules and the wide-spacing rules the square does not meet (sky130A met4.5a/met4.5b, 3 µm: 2 × 2 holes every 7 squares; ihp-sg13cmos5l M4.f, 10 µm: one square every 40; gf180mcuD M4.2b, 10 µm: one square every 34).

nShape and nHole come from the area rules: sky130A 3 and 3 (met4.4a, MR_met4.AR.2), ihp-sg13cmos5l 3 and 1 (M4.d, kept although precheck does not run it, the owner's answer), gf180mcuD 2 and 1 (M4.3). The instant check gains the three checks: shapes under nShape, enclosed holes under nHole, and solid windows for every limit; the real check needs no new deck.

**Art applied before keeps its square.** A project's applied art reopens with the square recorded for it, and at or above the whole square the art is made exactly as before: the same settings give the same files byte for byte (`packages/shared/test/art-applied-square.test.ts`: 72 cases on every PDK and analog, recorded from the code merged in pull request #18 before any change). `/chip-art` says once, on reopening, that the smaller square is there (`z`); applied art changes only when it is applied again.

**Pixel art** starts at one square per pixel when the drawing is already legal there (the clean-up would change nothing: an artist's two-pixel strokes, as the reference project's art is drawn); otherwise at two squares per pixel, which keeps every pixel, with one line saying how many pixels one per pixel would change (`pixelStart`). `[` still goes to one per pixel, where the clean-up's additions are drawn orange and its removals red, and counted. This replaces the first size from 2026-11-30 (the largest whole multiple that fits).

**Dithering: a clustered-dot screen** (`halftone: "clustered"`, a 4 × 4 cell whose dot grows from its centre) replaces Floyd–Steinberg for new pictures. Compared after the clean-up on the owner's picture and two TapeLoop fixtures, at three sizes on every PDK, it kept more of the picture in 27 of 27 cases: tone fidelity (the squares' density against the picture's darkness, both blurred over 1.5 squares) 97.8% against 90.3% on average, with the clean-up changing 1.7% of its squares against 35%. A shaded picture now starts at the neutral cut-off 128, where the screen keeps the picture's own tones (Otsu's cut, right for the plain cut, darkened the screen: 94.5%, and only 19 of 27). Art without the field (all art applied before) keeps Floyd–Steinberg, so its files do not change.

**What survived** also counts the squares the clean-up changed ("clean-up +A −R squares"), second on the line so a narrow panel keeps it.

**Visibility: the layout is dimmed to 20% (was 30%).** d′ was measured again at the smallest squares. Over the unit tests' stand-in layout it stayed above 12.5 everywhere (every PDK, four sizes from the largest gap to the whole free space, a dithered picture, line art, a picture by brightness and the owner's picture, both themes, a large and a small drawing area: `packages/tapeloop-pack/test/chip-art-dprime.test.ts`). With the real renderer in the live runs it did not: at the whole free space, where a square gets less than one screen pixel, ihp-sg13cmos5l measured 8.7, SKY analog 9.0 and gf180mcuD 9.8 (sky130A 13.2), because KLayout's drawing of a dense layout at that scale is busier than the stand-in. With the layout dimmed to 20% of its brightness under the art (`LAYOUT_DIM`), the live runs measure, whole free space / largest gap / two smaller sizes: sky130A 14.8 / 28.5 / 27.1 / 23.3; ihp-sg13cmos5l 10.9 / 17.1 / 17.0 / 17.0; gf180mcuD 12.3 / 17.9 / 17.5 / 17.1; SKY analog 13.7 at every size. The overlay itself is unchanged; ihp-sg13cmos5l at the whole free space has the least room (10.9). The layout stays visible under the art, at up to a fifth of its brightness; `v` shows it as drawn.

**Small squares on screen.** A row under the picture says how many screen pixels a square gets; under two, it says the view cannot show the art and points to the picture view (`b`) and zoom (`+`). The rows under the picture are six.

**Proof.**
- **CI itself**, one run per digital template, pushed as the end-to-end tests are (`gh repo create … --public`, one commit with the noreply address, Pages enabled for the viewer), art from the investigation's prototype at the new squares, TapeLoop's own fixture picture dithered over the whole free space (every clean-up step used): `starhopp3r/tapeloop-scratch-art-squares-sky-2026-11-30` (run 46332551817: gds, precheck, gl_test and viewer passed, and the test and docs workflows), `…-ihp-2026-11-30` (run 46332552256 passed; the docs workflow failed on the copied project's unfilled `docs/info.md`, and after a second commit filling it, run 46333889176 and docs passed), `…-gf-2026-11-30` (run 46332557041 and the others passed). CI's precheck on x86 runs the same decks the local runs used on arm64.
- **CI with the shipped code**, afterwards: TapeLoop's own code wrote two more commits into each scratch repository, clustered dots over the whole free space and then pixel art at one square per pixel in the largest gap. Every job on both commits passed on all three templates (gds, precheck, gl_test, viewer, test, docs), and the art in each final GDS CI built (the `tt_submission` artifact) is exactly the squares TapeLoop computes from the recorded settings. Each repository's README shows the art drawn from that GDS.
- **The real check** on every PDK at the smallest and the whole square, with every style, the clustered screen, keep lines, pixel art turns, and art across real stripes; and one control per rule (a lone square, a shape one square short, a small hole, a wide block beside a bar without and with the lattice, a bar at the square and 5 nm under it, the pipeline without the clean-up), each firing or passing as the investigation found (`packages/shared/test/integration/art.test.ts`).
- **Hardens with the shipped code** (TapeLoop's own `shapesOf`, `planApply` and `applyPlan`, built from this branch), TapeLoop's CI fixture shaded with the clustered screen over the whole free space, on fresh copies of the end-to-end counter projects (`~/tapeloop-live/chip-art-small-squares-2026-11-30/proof/`):
  - sky130A, 353 × 353 squares of 0.30 µm, 194 lattice holes of 2 × 2: harden passed (Magic DRC, LVS, routing DRC, antenna and power grid all 0), gate-level test 1 of 1, full precheck with CI's tools 0 of 18 checks failed;
  - ihp-sg13cmos5l, 621 × 621 of 0.24 µm, 29 holes: harden passed (all 0), gate-level 1 of 1, full precheck 0 of 11 failed;
  - gf180mcuD, 554 × 554 of 0.28 µm, 27 holes: harden passed (all 0), gate-level 5 of 5, full precheck 0 of 13 failed;
  - SKY analog, 532 × 532 of 0.30 µm, 614 holes, 10,746 rectangles: Magic DRC 0 with and without the art, the extracted netlist identical, the spec's export, full precheck 0 of 15 failed.

**Containers and linked toolchains.** Found while running the real check in the tests' throwaway home: a toolchain reached through a link left a PDK root's own links (ciel's) unresolvable inside the container, so KLayout could not open its deck. The real check, the simulation image and the renderer now mount the real place of anything linked out of the home (`packages/shared/src/eda/mounts.ts`); a toolchain moved to another disk and linked back works the same way.

**Keys added:** `z` smallest or whole squares (conversion and placing).

**Not changed:** the corridors (narrower ones would gain 2.6–7 points of the free space for hardens on every template; the owner's answer), and art on lower metal layers (above).

### 2026-12-01: one set of styles, five steps, the picture drawn as it will look, the status in plain words

Decided by the owner after using `/chip-art` in Ghostty (the art visible, four problems left: too many keys, six lines of cut figures, the comparison sheet's four styles not reproducible in the panel under the same names, and the picture view a negative). Investigated first; the findings and their tests:

- **The sheet's settings** (`~/tapeloop-live/chip-art-small-squares-2026-11-30/ci2/smol-jobs.mjs`, `render.mjs`): the owner's `krishna.png` on sky130A at 0.30 µm squares, 353 × 353 squares at x 27.55, y 0.61 µm (the 0.49 µm art's size and centre kept), angle 0, the whole free space; Brightness cut-off 166 with keep lines at the normal weight; Colour counts as dark 137 with keep lines; Outline 166 with keep lines; Shaded (clustered dots) 128 without keep lines. Driven through the panel as it was, the start (Outline) and `t t` (Brightness) and `t t t` (Colour counts as dark) gave the sheet's file byte for byte; `t` to Shaded kept keep lines on (21,632 metal squares against the sheet's 16,829), so the sheet's Shaded needed `t k`; `d` kept the cut-off and keep lines too (29,992). Tested: a style chosen in the panel writes exactly the sheet's file (`chip-art.test.ts`), and Shaded's defaults keep no lines (`art-styles.test.ts`).
- **Why Shaded looked different**: not the method. The owner's applied `macros/…_art.gds` is byte-identical to the sheet's Shaded file (clustered dots, `halftone: "clustered"` recorded). The differences were the drawing and the name: the sheet drew metal black on white, the panel's picture view white on black in a dark theme (a negative); the sheet's pictures were scaled by the browser (averaged), the panel's layout views drew squares at a fractional 3.2 screen pixels by nearest pixel (alternately 3 and 4 wide), which beats against the 4-square dot screen as moiré; and the panel said "shaded (dithered)". Art applied before 2026-11-30 has no `halftone` and `t` or `d` on it gave Floyd–Steinberg under the same name. Tested: the picture views' two drawings, the whole-pixel and averaging rules, coverage-blended art, and the old method's name (`art-styles.test.ts`, `chip-art.test.ts`).
- **Where names and defaults were defined**: names in `STYLE_WORDS` (`chip-art-panel.ts`, "shaded (dithered)"), the sheet's script (its own words), ADR 0013's amendment ("shaded (Floyd–Steinberg)", then clustered), the information view ("shaded (dithering)"), the load note (the raw ids), `tt_art` ("dithering on/off"); defaults in `defaultConversion`, `analysePicture`/`startingThreshold`, the panel's `startConversion`, its `t`, `d`, `P` and `r` handlers (each different), the drawing loader and the sheet's script. Tested: one list, the same names everywhere (`chip-art-names.test.ts`).

Built:
1. **One set of styles** (`packages/shared/src/art/styles.ts`): `STYLES` holds the four names (Brightness; Colour counts as dark; Outline; Shaded (clustered dots)) with one sentence each; `styleConversion` is each style's defaults (its own cut-off, keep lines for drawings except with Shaded, today's method), `suggestedConversion` where a picture starts, `stylePreviews` every style at the current size (the current one as adjusted). The panel's style choice takes the preview's conversion; the comparison sheet (`sheet.ts`) is drawn from the same previews. `styleLabel` names a method no longer offered: "Shaded (old dithering)". `tt_art` names the style. `CONVERSION_FIELDS` and `PLACEMENT_FIELDS` list every setting (a new field fails the build), and a test fails if one has no control in the panel.
2. **Art applied earlier keeps its file** until applied again: its square and method are kept; the panel says "Shaded (old dithering), as applied" when that is the method; choosing a style gives today's method. A digital project whose applied GDS differs from what today's code makes from the same settings says so in Details.
3. **Five steps** with the picture and a list of each step's settings (ADR 0006, Amendments, 2026-12-01): Picture (a path, or a picture found in the project, a blank sheet to draw on, the removal); Style (all four previews side by side, in a row, two by two or one at a time, each named with Good, Fair or Poor, the suggested one marked, and a row that saves the comparison sheet into `.tapeloop/art/sheets/`); Adjust (cut-off, which parts are metal, keep lines, line weight, square size, pixel art, how the picture is drawn, reset to suggested; only what applies to the style); Place (move the art, size, angle, mirror, fit with what each fit clears, the exact left and bottom edges, the view, save the art as a drawing); Apply (the art, the files, keep a copy, see the changes, set up the real check, write). Letter shortcuts stay, listed in `?` beside their settings.
4. **The Place step's arrows.** On arrival the arrows move the art directly (shift: ten squares), and the list's heading says "Arrows move the art. Enter: its settings."; no row is marked. Enter gives the arrows to the list ("Arrows choose a setting. Esc: move the art.", a row marked); Esc gives them back to the art, and Esc again goes back to Adjust. So moving stays one key away and the screen always says what the arrows do.
5. **How the picture is drawn** (`packages/shared/src/art/draw.ts`): the picture view, the style previews and the sheet draw metal dark on a light ground by default ("Drawn as" in Adjust: or bright on dark); the layout views keep the bright overlay. The title always says which colour is metal ("metal is dark", "metal is white"). In these pictures, enlarged, each square gets a whole number of screen pixels; shrunk, squares are averaged, so shaded art reads as tones; never a fractional square by nearest pixel. Over the layout (Place) the art stays solid on the pixels whose centres it covers, as before: blending partly covered pixels was tried and made them grey clutter, taking d′ at the whole free space to 9.0 on ihp-sg13cmos5l, 6.9 on gf180mcuD and 8.4 on SKY analog in the live runs, below the target of 10. With the overlay as before, the live runs of 2026-12-01 measure, whole free space / largest gap / two smaller sizes: sky130A 15.4 / 29.6 / 26.8 / 23.5; ihp-sg13cmos5l 11.1 / 24.2 / 23.8 / 24.1; SKY analog 13.7 at every size. gf180mcuD at the whole free space measures 8.4, under the target, with the overlay code unchanged from 2026-11-30 (which recorded 12.3); not resolved in this work, and listed for the owner.
6. **Status in plain words**: one headline (green: fits and passes the checks; amber: the real check checking or its tools being set up; red: the one problem and what to do, or the real check's failure and why) and one quality line (Good, Fair or Poor with the reason and a suggestion: fine lines lost, little of the picture kept, the power lines' share, the clean-up's share). The style previews judge the conversion only, not the placement. The figures (what survived, the clean-up's counts, the thinnest stroke kept, what the power lines clear, the real check's time, screen pixels per square) are in the information view's Details. No line is cut with "…": each is the longest of its whole-sentence forms that fits.
7. The placement status names settings, not letters ("Make it smaller (Size, in Place)").

**Tests:** `packages/shared/test/art-styles.test.ts`, `packages/tapeloop-pack/test/chip-art.test.ts` (the steps, the flow with the arrows, Enter and Esc alone, hints without a bare letter, no line cut, the Style step's choice equal to the sheet's file, Place's focus, Apply's one confirmation, applied art, every setting with a control), `chip-art-names.test.ts`, `test/panels.test.ts` and `packages/cli/test/launcher/chip-art.test.ts` (the flow on sky130A, ihp-sg13cmos5l, gf180mcuD and SKY analog in a pseudo-terminal, the previews and the panel in view at several sizes).

**Keys** (the complete list is `?` in the panel): every step: ↑↓ choose, ←→ change (shift ten), a number typed, Enter on, Esc back, `?` keys, `i` or F1 information and Details, `q` close. Shortcuts: Style `t` next style, `d` Shaded on and off; Adjust `n` metal, `k` keep lines, `(` `)` weight, `[` `]` square, `z` smallest or whole square, `P` pixel art, `r` reset; Place `[ ]` `{ }` size, `, .` `< >` angle, `m` mirror, `p` gap or whole, `g` best spot, `e` exact position, `v` and `b` view, `tab` pan; Apply `y` and `n` the copy, `R` the real check; anywhere `w` blank sheet, `W` art as a drawing, `x` remove, `+ -` zoom, `l` layers, `s` save.

### 2026-12-02: one frame, the work off the panel's thread, the art its own picture

Decided by the owner after using the 2026-12-01 panel in Ghostty: the steps right, the result laggy, glitchy and hard to read. The owner gave the frame exactly (ADR 0006, Amendments, 2026-12-02) and fifteen defects; each is fixed and covered by a test, and the lag was measured before it was fixed.

**Measured first** (the timing switch below, `tools/art-timing/measure.ts` on a copy of the owner's sky130A project with `krishna.png`, 200 × 56 cells of 18 × 36 pixels; times at the application's side, in a pseudo-terminal that drains 30 to 45 MB a second, with other processes loading this machine):

| Interaction | Before: first change, final picture, bytes, pictures | After |
|---|---|---|
| Move through a list | 9–17 ms, none, 1 KB, 0 | 17–32 ms, none, 2.5 KB, 0 |
| Change a setting (cut-off, metal, keep lines, square) | 960–1,200 ms, the same, 2.3 MB, 1 | 16–40 ms; picture 240–340 ms (the "updating" mark from 150 ms); 120–180 KB, 1 |
| Hold → on the cut-off (10 keys) | 1,290 ms; 23 MB, 10 pictures queued | 19 ms; 720 ms after the last key; 127 KB, 1 picture |
| Move the art, one key | 135–140 ms; 620–680 ms; 2.0 MB, 1 | 0.8–0.9 ms (the placement); the exact art 127 ms later; 180 KB, 1 small picture |
| Hold an arrow in Place (10 keys) | 1,100 ms; 1,210 ms; 6.1 MB, 3 | 0.8 ms; 300 ms; 530 KB, 3 small pictures, 11 placements |
| Change step (Style to Adjust; back to a step seen) | 1,140 ms; 1,370 ms; 4.6 MB | 145 ms, text only, 22 KB; back to a step seen: text only, under 1 ms to the placement |
| Choose a style preview | 440–930 ms; 1.0–1.9 MB a key | 37–107 ms, text only; no picture |
| The four previews | 846 ms on the panel's thread, when Style opened | worked out in a worker, once, while the picture step is still showing |

Where a figure is over the owner's budgets, it is the pseudo-terminal's write (a text frame of 15 to 22 KB that waited behind a picture, `blocked_by` "terminal write") or a picture the step needs for the first time after a change that redraws everything (Drawn as: 0.9 s; the square size: 1.2 s, because the picture beside the squares is drawn again at their new size). The owner's figures from Ghostty, with the timing switch on, are the real test (`docs/terminal-checklist.md`).

**What made it slow, and what was built:**
- The key handler drew and PNG-encoded a 2.3 MB picture on the panel's thread before pi-tui could draw the text, and each held key queued another. Now `ArtWorker` (`packages/shared/src/art/background.ts`, `worker.ts`, `job.ts`) makes the squares, the instant check and the pictures in a worker thread; a request replaces one still waiting, so held keys never queue and the newest state wins; the figures (what survived, the quality, the best spot) follow in a second answer, skipped when a newer request has come. A second worker makes the style previews, once per size, while the Picture step shows; they are kept until the art changes. On this thread the same functions run between events (tests).
- Moving the art sampled the picture again (100 ms). The sampled squares are now kept per picture, size, angle, mirror and style, and a new cut-off re-counts the kept samples, the same sums in the same order (`sampledFor` in `convert.ts`): a move takes about 30 ms, a cut-off change about 60.
- Every picture was drawn and sent again for any change. Now each picture is kept in the terminal under a key that says what it shows (`chip-art-pictures.ts`, ADR 0012, Amendments, 2026-12-02); going back to a step, choosing a style, moving through a list or Tab send no picture. Pictures for the neighbouring steps are made once no key has come for 400 ms, and written a slice at a time.
- **The art as its own picture.** Kitty's protocol places a picture relative to another's placement, and Ghostty 1.4.0 lets the parent be the background's placeholder cells (ADR 0012, Amendments, 2026-12-02, with the source lines). The panel asks the terminal when it opens. Where it can, Place and Apply send the background (the layout faint, the corridors, the free space) once per view and size, and the art as a picture the size of its box; an arrow key moves the art's placement at once (about 80 bytes) and the exact art (the corridors cut at its new place) follows from the worker. Elsewhere the two are composited into one picture, as before.
- PNG encoding copies rows and uses Node's CRC (the same bytes); squares enlarged by a whole number are filled in blocks (the same pixels).

**Defects** (the owner's numbers):
1. The art started outside the free space: art carried from an older free space or another square size kept its old corner. `keepInside` (`session.ts`) moves it the least whole grid steps into the free space wherever it starts or reopens, and after a square size change; the panel says so once.
2. "Move it , or make it smaller.": when the art's box was outside but its metal inside, no direction was named. Directions now come from the box when the metal gives none, and `placementStatus` gives two whole sentences, `status` and `advice`, for the two status lines.
3. Only what matters on each step: Picture has no fit or quality line; Style the chosen preview's quality; Adjust and Place the fit, else the quality; Apply whether it can be written.
4–10, 13, 14. The fixed frame (ADR 0006, Amendments, 2026-12-02): the same rows and columns on every step, one blank row under the step bar, captions under their previews, plain values aligned (line weight thinnest, thinner, normal, heavier, heavier still, heaviest), Enter always next, `?` help everywhere, the title's right side always the PDK and layer, Apply showing the art on the chip, Place drawn as every other step.
11. One ground colour: every picture fills its cells, its ground the same colour as the text cells around it (`onColour`); on Place the layout's empty background is the ground itself.
12. No power-line bars on Style and Adjust: they draw the conversion without the keep-outs (the art itself is still cleared around them, shown on Place and Apply).
15. gf180mcuD's visibility: the live test's reading of the screen was right (554 columns × 0.28 µm is the free space's height; 1.3 screen pixels a square; the drop from 12.3 on 2026-11-30 came from the settings column narrowing the picture). It now measures the two layers composed as the terminal composes them, the art's mask from its own opacity, in both views.

**Visibility in the new default view.** Place draws metal as every other step does: dark on a light ground, the layout behind it as a faint grey drawing (a shape darkens the ground by `FAINT` = 10% of its brightness, so empty layout is the ground itself); bright on dark (Drawn as) draws the layout at `DIM` = 9% on black with white art. The corridors are a 5% tint with 20% sides (they were 10% and 55%: their edges were most of the clutter under the art). The art's edges are blended by coverage, so fractional squares have smooth edges and no banding; with the fainter layout and corridors this meets the target at every size, which PR #24's solid-by-centre drawing had kept only by giving up smoothness. The live runs with the real renderer (2026-12-02, d′ at the whole free space / the largest gap / two smaller sizes, dark on light, then bright on dark): sky130A 35.4 / 50.5 / 50.4 / 40.9, then 32.6 / 62.4 / 62.1 / 50.4; ihp-sg13cmos5l 26.9 / 42.0 / 40.5 / 39.6, then 25.6 / 52.6 / 50.7 / 49.6; gf180mcuD 16.3 / 17.8 / 17.7 / 16.5, then 17.6 / 22.7 / 22.5 / 21.0; SKY analog 21.8 / 23.1 / 24.2 / 24.3, then 26.3 / 28.9 / 30.3 / 30.3. The unit test over the stand-in layout (three pictures, four sizes, two drawing areas, both views) lowest: sky130A 13.5, ihp-sg13cmos5l 14.1, gf180mcuD 10.7. Nowhere did smoothness have to give way.

**The timing switch.** `TAPELOOP_ART_TIMING=<file>` (`extensions/ui/art-timing.ts`): one tab-separated line per interaction (the step, what it was, the keys, the longest key to first change, the last key to the last picture or move, bytes, text bytes, pictures, moves, the bytes made ahead, and the longest piece of work with its name). Writes are counted where pi-tui and the pictures meet the terminal; docs/troubleshooting.md says how to read it.

**Tests:** `packages/tapeloop-pack/test/chip-art.test.ts` (the frame, the words, every step, the budgets that can be checked at the application's side: a key answered at once, a text-only change and a step seen before sending no picture, a move sending one placement and no picture, held keys sending at most three pictures), `art-timing.test.ts`, `chip-art-dprime.test.ts` (both views, no banding), `packages/shared/test/art-conversion.test.ts` (the two sentences), `packages/cli/test/launcher/chip-art.test.ts` (the frame cell by cell at four sizes, the flow with the arrows, Tab, Enter and Esc on every template, the terminal without relative placements) and `chip-art-live.test.ts` (the two layers composed, both views, every PDK and analog).

**Not done, and why:** the mouse (wheel zoom and drag pan, from /view-chip) is not in the new panel; `+`, `-` and `f` zoom on the art. `art.stepsSeen` is no longer used (the frame has no purpose line).

### 2026-12-03: obstructions over all the art (audit review)

The audit of 2026-12-03 (pull request #27) found that `obstructions()` (`packages/shared/src/art/output.ts`) cut the art's obstruction at every keep-out that crossed the art's box, including the signal pins' keep-outs at the top edge, which do not run the box's height. The art under a pin, in that pin's columns, then had no obstruction at all. The function's own comment already said what was meant: only a corridor that runs the box's whole height divides it. The audit left it unchanged because 12 of the 72 recorded applied cases would change; the owner asked whether it is a real fault.

**It is.** Apply accepts art whose metal is inside the free space while its box reaches into the pin band (white rows at the top of the picture). In a harden without art, the router takes the art layer down from the top pins as far as y = 102.3 µm, below the free space's top edge, so it uses exactly the columns that lost their obstruction. The proof (`~/tapeloop-live/audit-review-2026-12-03/obs-proof/`, `run-all.sh`): the end-to-end counter projects, pixel art of one-square vertical lines across the free space with its box 4.3 to 4.5 µm into the pin band, applied by TapeLoop's own `shapesOf`, `planApply` and `applyPlan`. Every placement says "Fits and passes the instant check."

| Template | Before the fix: squares without an obstruction, harden | After: harden, full precheck with CI's tools |
|---|---|---|
| sky130A | 72 rectangles; failed, 52 Magic DRC errors (met4.2: `uo_out` wires brought down on met4 at x = 74.98, 77.74, 80.50 and 86.02 µm to y = 104.4 to 105.7 µm, between the uncovered lines) | passed, every count 0; 0 of 18 checks failed |
| ihp-sg13cmos5l | 142; failed, 191 (M4.b, M4.e) | passed; 0 of 11 failed |
| gf180mcuD | 72; failed, 93 (M4.2a) | passed; 0 of 13 failed |

**Decided:** only a keep-out that covers the box's whole height cuts it; the art under a shorter one stays in its part's obstruction, and a part whose obstruction would touch a keep-out keeps the art's own rectangles there, as before. New art gets the corrected LEF. Applied art keeps its files, as with the old dithering: nothing rewrites them, and when today's code would write a different LEF from the same settings, Details says "the applied file was made by an older TapeLoop and stays as it is until you apply again" (the GDS was already compared). The 12 recorded cases that change (turned-mirrored and pixel-turned on sky, ihp and gf, whose boxes cross the pins' keep-outs) were re-recorded with the reason in `art-applied-square.test.ts`; their GDS and squares are unchanged. Analog art is a Magic cell with no LEF and is not affected.

**Tests:** `packages/shared/test/art.test.ts` (every square covered when the box reaches into the pin band, no obstruction on a keep-out; it fails on the old code with 37 uncovered rectangles) and `packages/tapeloop-pack/test/chip-art.test.ts` (the note, shown only when the applied LEF differs).

### 2026-12-03: memory in a long /chip-art session (audit review)

The audit (pull request #27) gave the panel's peak RSS as 623 MB before its changes and 468 MB after, from a timing run of unstated length. A ten-minute session (`tools/art-timing/session.ts`, `krishna.png` on the end-to-end sky130A counter project, 200 × 56 cells of 18 × 36 pixels), run with the same script on both builds:

| | Before #27 | After #27 |
|---|---|---|
| Peak, TapeLoop process | 1,324 MB | 869 MB |
| Peak, with its child processes | 1,429 MB | 989 MB |
| Each loop's peak | 981 rising to 1,324 MB | 744 to 869 MB, no trend |
| At the end | 1,223 MB | 661 MB |

So #27 stopped a growth over a session (it capped the style previews kept at 32 and the survival analyses at 8; which cap mattered was not separated), and the remaining peak is bounded. Where it goes, at a peak of 823 MB (`--memory`): the main thread's JS heap 133 MB reserved and 28 MB external; the two worker threads 153 MB of heap reserved (5 to 19 MB live) and 223 MB of ArrayBuffers; Node and Pi before the panel opens about 115 MB; about 170 MB freed but not yet returned to the system. The conversion caches each worker keeps for this picture come to about 47 MB (the four kept sample buffers 27 MB, the previews 17 MB, the style metrics 3 MB), and each worker keeps its own. Nothing was changed: halving the kept sample buffers would save about 14 MB a worker at the cost of the cut-off and move times measured above, and the rest is the price of two worker threads.

**Closing the panel gives it back** (the owner's question, same day; the sample buffers stay as they are, speed first). `session.ts --cycles 2 --minutes 1.5 --after 60 --memory`, the same picture and project, opening and closing /chip-art twice:

| | Before it opens | Peak, open | 30 s after closing | After a full collection |
|---|---|---|---|---|
| Physical footprint (what Activity Monitor shows), first opening | 173 MB | 782 MB | 558 MB | 414 MB |
| Second opening | | 605 MB | 403 MB | 166 MB |
| Worker threads alive | 0 | 2 | 0 | 0 |
| Main thread JS heap used | 50 MB | | | 50 to 51 MB |

Closing ends both worker threads (`ArtWorker.close()`, now a promise that settles when the thread has stopped; the process's OS threads go from 15 back to 13), and after a collection the main thread's heap, external memory and ArrayBuffers are where they were before the panel opened. A heap snapshot then holds no `ArtWorker`, `Worker` or picture. Nothing builds up from one opening to the next: the second ends lower than the first, at the footprint the process had before it ever opened. RSS stays higher (439 to 524 MB), because it still counts pages the allocator has freed but not yet handed back to the system; the footprint does not. The panel's last pictures (about 16 MB of ArrayBuffers) can wait for V8's next major collection, which an idle process may not run for a while; that is collection timing, not memory held. Nothing needed fixing; `chip-art.test.ts` ("closing the panel") checks with real worker threads that closing ends both, and fails if the panel does not close them or a close leaves its thread running.

### 2026-12-04: the check image follows tt-support-tools to `53ac72e`

The weekly upstream report of 2026-11-30 (issue #23) found that tt-support-tools `main`, which CI's precheck checks out, had moved past the pin. The changes to `precheck/` from `21568ef` to `db54888` (and on to `53ac72e`, 2026-12-03, `main` when checked): a Magic LEF read of the submitted LEF for sky130A and gf180mcuD (`precheck/magic_lef_read.tcl`, new, and `tech_lef` in `tech_data.py`); a failure on GDS read errors; a "Special CL" FEOL check for sky130A (hvi, hvntm, cfom); and forbidden layers for micro tiles, which TapeLoop does not offer. `precheck/default.nix` (Magic 8.3.568, KLayout 0.30.8), `requirements.txt`, `pin_check.py`, `magic_drc.tcl`, `klayout_tools.py` and the DRC decks TapeLoop's check runs are byte-identical. Every project's forbidden layers are unchanged. No rule the art relies on changed: no art that was legal became illegal, nor the reverse.

**Done:** `precheck.ttSupportTools.commit` in `data/versions.json` is `53ac72e47ea11d042505263ca35e0a7683d12a86`, so the check image is rebuilt on first use (`tapeloop-precheck:3bf71d7ac176`, 1.54 GB, 159 of 385 store paths kept; Magic 8.3.568 and KLayout 0.30.8, checked by the build). The line numbers `data/art.json` cites moved, not their text: `tech.py` 81→85, 215→230, 259→274; `precheck/tech_data.py` 265-266→296-297, 268→299, and the forbidden layers above the art layer 208-213→214-219, 219-223→225-229, 224-227→230-233; `precheck/precheck.py` 164-169→209-214. Each quote was checked at `53ac72e`. Facts written "at `21568ef`" above stay as they were recorded.

**Proof** (`~/tapeloop-live/precheck-repin-2026-12-04/`): the real check on the fixtures on every PDK (`packages/shared/test/integration/art.test.ts`, `TAPELOOP_INTEGRATION=docker,pdk`, 8 of 8, in the new image); and, with art applied by the shipped code (the CI fixture picture, Shaded, the smallest square, the whole free space) on the end-to-end counter projects, a harden, the gate-level test and the full precheck with `precheck.py` at `53ac72e` and CI's tools:

| Template | Harden | Gate-level | Full precheck at `53ac72e` |
|---|---|---|---|
| sky130A | every count 0 | 1 of 1 | 19 checks, none failed (Magic LEF read and Special CL among them) |
| ihp-sg13cmos5l | every count 0 | 1 of 1 | 10 checks, none failed |
| gf180mcuD | every count 0 | 5 of 5 | 13 checks, none failed (Magic LEF read among them) |
| SKY analog, without and with art | Magic DRC 0; extraction's netlist identical with and without the art | (none in the analog flow) | 19 checks each, none failed |

**For the owner** (answered on 2026-12-05, below): the new checks are not in TapeLoop's local real check, which runs the Magic and KLayout DRC decks only, so the harden and CI still judge the LEF read and Special CL. The analog template's `precheckChecks` (`data/templates.json`) lists Magic DRC and KLayout FEOL and BEOL, so a Special CL or LEF read failure on analog fails the `precheck` stage, not the analog `drc` stage. Whether either should change is the owner's decision.

### 2026-12-05: the real check runs precheck's Magic LEF read and Special CL check

This answers the "For the owner" paragraph of 2026-12-04. The owner: "Yes, cover them. The local art check runs the new LEF read and Special CL checks wherever CI's precheck would, and the analog stage's list of precheck checks includes them. Prove it on every PDK and on analog, with one failing control per new check."

What `precheck.py` runs, at tt-support-tools `53ac72e`: "Magic LEF read" (`precheck/precheck.py:580-584`) on the PDKs that are keys of `tech_lef` (`precheck/tech_data.py:180-183`: sky130A with `sky130_fd_sc_hd__nom.tlef`, gf180mcuD with `gf180mcu_fd_sc_mcu7t5v0__nom.tlef`), as `magic_lef_read()` does (`precheck.py:105-119`, through `run_magic` at 59-78): batch Magic with the PDK's magicrc, `magic_lef_read.tcl` by its absolute path, the tech LEF and then the submitted LEF, standard input from `/dev/null`. Magic exits 0 after a LEF error, so the check fails on any output line matching `LEF read.*\(Error\).*` (`MAGIC_LEF_READ_ERROR`, `precheck.py:56`), or on a non-zero exit (`magic_lef_read.tcl:2-6` exits 1 on a file it cannot read). "Special CL check" (`precheck.py:655-659`) on sky130A, as `special_cl_check()` does (396-404, through `klayout_drc` at 147-163): `tech-files/sky130_special_cl.drc` with `special_cl=true`, `input`, `thr` (`os.cpu_count()`), `top_cell` and the report; the deck checks hvi width 0.84 µm, hvntm spacing 0.7 µm with p-taps grown by 0.185 µm cut out, and diff and tap together (cfom) 0.17 µm wide (`sky130_special_cl.drc:14-34`). Neither runs on ihp-sg13cmos5l.

**Done:**

- The real check (`art/precheck.ts`, `checkScript`, `runRealCheck`) runs both, with those scripts and variables, exactly there: sky130A (digital and SKY analog) gets Magic DRC, the LEF read, the BEOL, off-grid and zero-area decks and Special CL; gf180mcuD the LEF read, its deck and zero area; ihp-sg13cmos5l is unchanged. `thr` is the container's processor count (`$(nproc)`), as precheck passes the runner's.
- The LEF it reads is the art's part of the submitted LEF. On digital that is the macro LEF TapeLoop writes, `macros/<cell>.lef`: tt_art reads that file (and says the real check did not run when it is missing on sky130A or gf180mcuD), and the panel writes `artLef` beside the check's GDS, as Apply would. On analog the person's Magic export writes the LEF (`lef write ../lef/<top>.lef -pinonly`), so the check has Magic write the art cell's LEF the same way from the art's GDS, then reads that. Nothing else changes in the image: `magic_lef_read.tcl`, the tech-files deck and the tech LEFs were already there (the image copies `precheck/` whole at the pinned commit; the tech LEFs are in the precheck PDK roots). Its tag is unchanged, `tapeloop-precheck:3bf71d7ac176`, 1.54 GB.
- Every finding carries the name CI's precheck gives its check (`CHECK_NAMES`): "Magic DRC", "Magic LEF read", "KLayout BEOL", "KLayout offgrid", "KLayout zero area", "Special CL check", "KLayout SG13CMOS5L DRC", "KLayout GF180MCU DRC" (the KLayout ones were "KLayout beol" and the like before). A LEF finding is Magic's error message, counted. The panel's line names the failing checks ("Real check found 1 problem (Special CL check): hvi.width ×1"), and a clean line names what ran ("precheck's Magic DRC, Magic LEF read, KLayout rules and Special CL check found nothing"). tt_art lists the findings under the same names.
- `data/templates.json`: sky-analog's precheck job lists "Magic DRC", "Magic LEF read", "KLayout FEOL", "KLayout BEOL" and "Special CL check" for the drc stage, so either new check failing in CI fails the analog drc stage (ADR 0005, Amendments, 2026-12-05). The CI log and `results.xml` parsers already match a check by its exact name; they are tested with the tail of two real `precheck.py` runs, one failing only each new check (`packages/shared/test/fixtures/ci/precheck-53ac72e/`).
- The precheck skill (`skills/precheck/CHECKS.md`, `SKILL.md`) lists both checks and the drc rule; `docs/templates.md` the checks at `53ac72e`.
- Not taken: Magic DRC's new failure on a GDS Magic cannot read (`precheck.py:93-97`). It is part of CI's "Magic DRC", but the owner's decision named the two checks; art on the art layer alone has given Magic no read error. It is a small change if wanted.

**Proof** (`~/tapeloop-live/precheck-new-checks-2026-12-05/`; `run-all.sh`, `tools/`). The local check is the branch's own `runRealCheck` in the check image (`tools/local-check.mjs`), on the art the shipped code applied on 2026-12-04 to the end-to-end counter projects and the SKY analog project (the recomputed files equal the applied ones); the full precheck is `precheck.py` at `53ac72e` in CI's tools (`tapeloop-precheck-full:new-checks`, built `FROM` the check image with Python 3.11 and `precheck/requirements.txt` for this proof only, deleted afterwards) on copies of their `tt_submission/`. The controls: the LEF's first obstruction rectangle given three values (in the art's macro LEF locally, in the submitted LEF for precheck), and an hvi rectangle 0.70 µm wide (under hvi.width 0.84, over the FEOL deck's hvi.1 0.6) in the art cell locally and in the top cell, inside the art's box, for precheck.

| PDK | Check | Control | Local check | `precheck.py` at `53ac72e` | Logs |
|---|---|---|---|---|---|
| sky130A | all | none (the art) | clean; Magic DRC, Magic LEF read, BEOL, off-grid, zero area, Special CL ran | 19 checks, none failed | `local/sky/art`, `precheck-runs/sky` |
| sky130A | Magic LEF read | three-value RECT | Magic LEF read: "Bad port geometry: RECT requires 4 values." ×1, nothing else | Magic LEF read failed ("Magic could not read the LEF: LEF read, Line 415 (Error): Bad port geometry: RECT requires 4 values."), the 18 others passed | `local/sky/lef-control`, `precheck-runs/sky-lef` |
| sky130A | Special CL check | hvi 0.70 µm | Special CL check: hvi.width ×1, nothing else | Special CL check failed (1 violation); KLayout FEOL also failed (MR_nwell.CON.1 ×1, MR_thkox.CON.1 ×3: the hvi lies over standard cells) | `local/sky/special-cl-control`, `precheck-runs/sky-special-cl` |
| gf180mcuD | all | none (the art) | clean; Magic LEF read, the deck and zero area ran | 13 checks, none failed | `local/gf/art`, `precheck-runs/gf` |
| gf180mcuD | Magic LEF read | three-value RECT | Magic LEF read: "Bad port geometry: RECT requires 4 values." ×1, nothing else | Magic LEF read failed (Line 471), the 12 others passed | `local/gf/lef-control`, `precheck-runs/gf-lef` |
| ihp-sg13cmos5l | (neither runs) | none (the art) | clean; only its deck and zero area ran | (10 checks, none failed, 2026-12-04) | `local/ihp/art` |
| SKY analog | all | none (the art) | clean; Magic wrote the art cell's LEF and the LEF read, Special CL and the rest ran | 19 checks, none failed | `local/analog/art`, `precheck-runs/analog` |
| SKY analog | Special CL check | hvi 0.70 µm | Special CL check: hvi.width ×1, nothing else | Special CL check failed (1 violation), the 18 others passed | `local/analog/special-cl-control`, `precheck-runs/analog-special-cl` |
| SKY analog | Magic LEF read | three-value RECT in the submitted LEF | (no local control: on analog Magic writes the art's LEF, so no art makes it malformed; the reading step is the sky130A control's) | Magic LEF read failed (Line 432), the 18 others passed | `precheck-runs/analog-lef` |

The art integration test (`packages/shared/test/integration/art.test.ts`, `TAPELOOP_INTEGRATION=docker,pdk`) now passes every real check a LEF (TapeLoop's macro LEF for the pictures and the clean-up's controls) and has a case per PDK and for SKY analog that checks where the two checks run and finds each control under its name: 12 of 12 passed on 2026-12-05 in 394 s (8 before, and the four new cases: sky130A, SKY analog, gf180mcuD, ihp-sg13cmos5l; `logs/art-integration.log`).

No harden was needed: every check ran on the art and on submissions hardened on 2026-12-04.
