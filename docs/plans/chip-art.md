# Chip art: stage 1 report and plan

Status: investigation done 2026-11-27; nothing built. Waiting for the owner's go-ahead and answers to the questions at the end. ADR 0013 is written in stage 2 from the owner's decisions.

Everything below was run for real on the development machine (macOS arm64, Docker in Colima, 4 CPUs), on scratch copies in `~/tapeloop-live/chip-art-2026-11-27/`:

- `sky-art`, `ihp-art`, `gf-art`: copies of the end-to-end counter projects (sky and gf from `e2e-2026-11-25`, ihp from `ihp-2026-11-27`), with their git remotes removed so nothing can be pushed.
- `analog-art`: a copy of `e2e-2026-11-25/analog-check`, a hand-drawn top cell (pins, power stripes, no devices).
- `stage1-tools/`: the throwaway scripts used (converter, harden, gate-level and precheck runners, the precheck image recipe). Written here, from the idea of turning pixels into squares; nothing was taken from picture-to-gds (GPL-3.0), whose code was not opened.
- `precheck-runs/`, `fast/`, `analog-runs/`: every log and report cited below.

The test picture is 64×48 pixels with a transparent margin, a ring, two dots, a smile, a one-pixel diagonal stroke and a bar.

## Sources read

- https://tinytapeout.com/guides/creating-silicon-art/ (fetched 2026-11-27): SKY and IHP only. Art is a macro (GDS + LEF, same cell name as a blackbox Verilog module), placed with `MACROS` in `src/config.json`, `IGNORE_DISCONNECTED_MODULES` and `ERROR_ON_DISCONNECTED_PINS: false`; the IHP layer is TopMetal1 126/0 with prBoundary 189/4; SKY is met4 71/20 with prBoundary 235/4; "Your art will be covered by the top metal layer … Any gaps left are covered by metal fill".
- tt-support-tools at `main` (`21568ef`, 2026-11-25), the commit CI's precheck checks out (tt-gds-action `precheck/action.yml` at `df73a1e7`, `tools-ref: main`).
- The PDKs in TapeLoop's toolchain at the precheck versions: sky130A `0536d02d`, ihp-sg13cmos5l `89d42ee6`, gf180mcuD `e8daeda7` (downloaded for this into `~/.tapeloop/toolchain/pdk/precheck-e8daeda73ca8` with `ciel enable --pdk-root … --pdk-family gf180mcu e8daeda7…`, 3.5 GB).
- The guide's two reference projects, bleeptrack/weaving01 and bleeptrack/crossstitching01 (Apache-2.0), and every submitted GF project in the shuttle indexes of ttgf0p2, ttgf26a and ttgf26b (237 projects, 223 with a `src/config.json`).

## A local precheck, for this investigation

The open question "Precheck locally" (CLAUDE.md) said the KLayout Python module would not import in the `nixos/nix` image. CI does not run Python from Nix: `precheck/action.yml` installs Python 3.11 with setup-python, `pip install -r requirements.txt`, then runs `nix-shell --run "python precheck.py …"`, so only Magic and KLayout come from Nix. `stage1-tools/precheck-image/` does the same in one image (`tapeloop-precheck-probe:stage1`, not pinned, not shipped):

- a `nixos/nix:2.19.1` stage builds a `buildEnv` of the two pins in tt-support-tools' `precheck/default.nix` and copies its closure out;
- an `ubuntu:24.04` stage (the digest TapeLoop already pins) gets that closure, Python 3.11 through uv, and `requirements.txt`. gdstk 0.9.52 has no Linux arm64 wheel, so it builds from source (CI is x86_64).
- Result: Magic 8.3.568, KLayout 0.30.8, Python klayout 0.30.14, as in CI. 4.07 GB, not slimmed.

`stage1-tools/precheck.sh` runs `tt_tool.py --create-tt-submission` and then `precheck.py --gds tt_submission/<top>.gds --tech <pdk>` from a copy of tt-support-tools `main`, as the action does. A full precheck took 12 to 21 s.

## 1. SKY and IHP digital, by the guide

**SKY, the guide as written** (64×48 µm art of 1 µm squares at `[30, 10]`, `CLASS BLOCK`, no OBS, both connectivity switches): the harden failed, 6 Magic DRC errors and 17 LVS errors.

- The template's met4 power stripes (1.6 µm, in VPWR/VGND pairs every 38.87 µm) are not cut for the macro: they ran straight through the art. Art squares 0.25 µm from a stripe edge broke met4.2 (0.3 µm), and the art joined a VPWR and a VGND stripe, so LVS failed pin matching.

**SKY, art moved into the gap between two stripe pairs** (the same picture at 0.5 µm squares, 32×24 µm at `[24.2, 30]`): the harden failed, 476 Magic DRC errors (nwell.4, LU.2, LU.3) and 34 LVS errors.

- A `BLOCK` macro removes the cell rows under it plus LibreLane's 10 µm halo (`FP_MACRO_HORIZONTAL_HALO`, `FP_MACRO_VERTICAL_HALO`). That left 11 µm row stubs at the left edge that no main stripe crosses. The power generator gave them short stripes of their own that never join VPWR/VGND: an island, so the taps were unconnected and LVS failed pin matching.
- At `[30, 10]` the stubs reached a main stripe, so position decides whether a `BLOCK` macro works at all. Art costs placement area too: 52×44 µm of rows for 32×24 µm of art.

**What works on SKY** (`sky-art`, harden, gate-level test and all 17 precheck checks passed):

- LEF `CLASS COVER` with an `OBS` on met4 over the art. Rows are not cut: cells may sit under the art (204 cells did here, all fill, decap and taps in this small design). The router keeps met4 out of the obstruction (no other met4 inside it). No halo, no stubs.
- The art does not overlap a stripe. With an obstruction across a stripe the power generator *cuts* the stripe around it, and precheck then fails "Port VGND is too far from top edge of module: 102.12 > 10 um" (`precheck/pin_check.py:391-398`). Without the obstruction the stripe shorts into the art.
- So the art may span the tile only with the picture cleared over each stripe pair: a corridor of stripe width plus the rule spacing plus a margin, and one obstruction per side. Tested on SKY, IHP and GF with the art across a stripe pair: the stripes stayed full height, nothing touched the art, and harden, gate-level and precheck passed on all three.
- `ERROR_ON_DISCONNECTED_PINS: false` is not needed: without it the harden passes and the disconnected-pins checker reports "0 are critical". Without `IGNORE_DISCONNECTED_MODULES` the harden also passes, but LibreLane logs at ERROR level "Macro/instance logo has no power pins- add it to IGNORE_DISCONNECTED_MODULES if this is intentional". With `["my_logo"]` alone (the module, not the instance) the message goes. It names only the art macro.
- **The gate-level test fails as the guide leaves it**: the netlist holds `my_logo logo ();` and Icarus stops with "Unknown module type: my_logo". crossstitching01 fixes it with `test/my_logo_blackbox.v` and one line in `test/Makefile`'s gate-level branch; that worked here. CI's gate-level job runs the project's own `test/Makefile` (`gl_test/action.yml` at `df73a1e7`: copy the netlist, `GATES=yes make`), so the same line fixes CI. The guide does not mention it.
- The RTL tests pass with the blackbox module and its instance in `src/project.v`, on all three digital templates.

**IHP, the guide as written** (TopMetal1 126/0, 2 µm squares, `BLOCK` at `[30, 10]`): the harden failed with 18 LVS errors (pin matching, the same row-stub island). And precheck forbids TopMetal1 on this template's PDK anyway.

- tt-support-tools `precheck/tech_data.py:82` ("minus TopMetal1, which is reserved for the chip-level power grid") and `:220` (TopMetal1.drawing in `forbidden_layers["ihp-sg13cmos5l"]`).
- `tech.py:215` gives `project_top_metal_layer = "Metal4"` for ihp-sg13cmos5l; TopMetal1 (`:157`) is ihp-sg13g2's.
- The guide's IHP numbers are written for SG13G2 ("IHP SG13G2 layers"). TapeLoop's ihp template uses ihp-sg13cmos5l (Known source conflict 3), so **the guide's IHP layer cannot be used**: a source conflict for the owner (question 1).

**What works on IHP** (`ihp-art`, harden, gate-level test and all 10 precheck checks passed): the SKY method on Metal4 (50/0, `sg13cmos5l.lyp`), prBoundary 189/4, 0.6 µm squares.

The stripes are 2.1 µm pairs every 50 µm (`PDN_VPITCH`, `PDN_VWIDTH`), so the gaps are 43.8 µm. The guide's `FP_PDN_VPITCH`/`FP_PDN_VOFFSET` advice uses names the ihp template renamed (`PDN_VPITCH`, ADR 0007 Amendments), and is not needed with corridors.

## 2. GF

- **Layer:** Metal4 46/0 (`gf180mcu.lyp:526`), boundary `PR_bndry` 0/0 (`:1886`). tt-support-tools `tech.py:259` gives Metal4 as GF's project top layer; `tech_data.py:225` forbids Metal5.
- **Proof** (`gf-art`): the same method with 0.38 µm squares passed harden, the gate-level test (5 of 5) and all 12 precheck checks, including the full GF deck and the antenna check. It passed again with the art across a stripe pair.
- **GF projects with art:** two of 237 submitted projects carry art.
  - DrSopes/Dino-7-GF (ttgf26a, `022e1a05`): `tt_um_dino7_logo`, 23.5×52.6 µm.
  - LukeSilva/tt-gf-car-trip (ttgf26b, `1cf32fa7`): `tt_gf_cartrip_lg_nameplate`, 12.9×11.2 µm.
  - Both draw the art on Metal1 to Metal4 stacked, use `CLASS BLOCK` with obstructions on all four metals, and cut the macro halo to 1–2 µm. Both kept PDN and LVS on. A third project's macro is an SRAM.
- **One rule only GF has:** `MSLOT4.1`, "Maximum metal width without slotting: 30µm" (`rule_decks/mslot.rb:65-68`, tagged `all` at `:130`, so precheck's `all,-density,-antenna` runs it). A solid 31 µm block of art failed it; SKY's and IHP's precheck decks have no such rule.

## 3. SKY Analog

Proposal: the art is a cell of its own, `mag/<top>_art.mag`, placed in the top cell by one `use` block. The person's own layout cells are not touched; the top cell gains that instance and nothing else.

Tested on `analog-art` with Magic 8.3.568 in `tapeloop-analog` and TapeLoop's own Magic scripts (`MAGIC_DRC_TCL`, `MAGIC_EXTRACT_TCL` in `analog.ts`):

| | Without art | With art |
|---|---|---|
| Magic DRC, `drc(full)` | 0 | 0 |
| Extracted netlist | — | identical to the one without art |
| Export (`gds write ../gds/<top>.gds`, `lef write ../lef/<top>.lef -pinonly`, from `mag/`) | ok | ok; the art becomes met4 OBS in the LEF |
| Precheck (19 checks) | pass | pass |

- The top cell's diff was the `use` block (4 lines), Magic's timestamp and one checkpaint rectangle. TapeLoop can write both files as text itself, without the timestamp change, so removal restores the top cell byte for byte.
- The test layout first failed precheck on its own `ua` pins, with or without art. Those two pins were corrected in the scratch copy before the comparison.
- **Not proven:** LVS on a layout with devices. The test cell has none, so netgen was not run; the evidence is that the art adds nothing to the extracted netlist.
- **A caution for the information view:** art over the person's circuit adds coupling capacitance that a post-layout extraction will see. Free space on analog excludes the person's met4, and the art should stay off their devices.
- The person still exports `gds/` and `lef/` (question 6).

## 4. The rules for the art layer

All from the files named, at the precheck versions; "precheck" means the check runs in CI's precheck.

**sky130A, met4 (71/20)**

| Rule | Value | Source | Precheck |
|---|---|---|---|
| Width | 0.3 µm | `sky130A.tech:4718` (met4.1); tt `sky130A_mr.drc:1522` (MR_met4.WID.1) | yes, Magic and KLayout |
| Spacing | 0.3 µm | `sky130A.tech:4719` (met4.2); `sky130A_mr.drc:1528-1531` | yes |
| Area | 0.24 µm² | `sky130A.tech:4720` (met4.4a); `sky130A_mr.drc:1533` | yes |
| Hole area | 0.2 µm² | `sky130A_mr.drc:1552-1555` (MR_met4.AR.2) | yes |
| Wide metal (≥3 µm) spacing | 0.4 µm | `sky130A.tech:4724-4728` (met4.5b), `:4730-4731` (met4.5a); `sky130A_mr.drc:1524,1535-1538` | yes |
| Angles | 45° and 90° only | `sky130A.tech:4722`; `sky130A_mr.drc:1762` | yes |
| Grid | 0.005 µm | `sky130A_mr.drc:1761` (x.1b) | yes |
| Floating metal | must touch a via | `sky130A_mr.drc:1539-1544` | no: off unless `floating_met` (`:75-77`) |
| Density | 35–60 % per 700 µm window | PDK `libs.tech/magic/check_density.py:638-640` (window `:180-190`) | no |

**ihp-sg13cmos5l, Metal4 (50/0)**

The rule code is in `rule_decks/beol/5_17_metaln.drc`. Its values come from `ihp-sg13g2/…/sg13g2_tech_default.json:229-243`, which `ihp-sg13cmos5l.drc:186` loads by default.

| Rule | Value | Source | Precheck |
|---|---|---|---|
| Width (Mn.a) | 0.20 µm | `5_17_metaln.drc:40-45` | yes |
| Spacing (Mn.b) | 0.21 µm | `:47-53` | yes |
| Spacing, a line wider than 0.39 µm and run over 1 µm (Mn.e) | 0.24 µm | `:56-66` | yes |
| Spacing, a line wider than 10 µm and run over 10 µm (Mn.f) | 0.6 µm | `:68-78` | yes |
| 45° rules (Mn.g, Mn.i) | 0.24 µm | `:80-95` | yes; not used, art is Manhattan |
| Area (Mn.d) | 0.144 µm² | json `:232` | **no**: no rule file checks it |
| Density (Mn.j, Mn.k) | 35–60 % of the die | `rule_decks/density.drc:758-760` | no: not in the driver's includes (`ihp-sg13cmos5l.drc:452-497`) |
| Grid | 0.005 µm | json `"grid"`; `geometry/3_1_offgrid.drc` | yes |

**gf180mcuD, Metal4 (46/0)**

| Rule | Value | Source | Precheck |
|---|---|---|---|
| Width (M4.1) | 0.28 µm | `rule_decks/metal.rb:41-44,75` | yes |
| Spacing (M4.2a) | 0.28 µm | `:47-50,75` | yes |
| Spacing to metal wider and longer than 10 µm (M4.2b) | 0.3 µm | `:52-62` | yes |
| Area (M4.3) | 0.1444 µm² | `:64-67` | yes |
| No slot-free metal 30 µm wide (MSLOT4.1) | 30 µm | `rule_decks/mslot.rb:65-68` | yes |
| Coverage (M4.4) | over 30 % of the die | `rule_decks/density.rb:70-78` | no: precheck runs `all,-density,-antenna` (`precheck.py:164-169`) |

**Squares touching only at a corner** fail every PDK's deck: a probe of two minimum squares touching at one corner gave sky130 met4.1 and met4.2 (Magic) and MR_met4.WID.1 and m4.2 (KLayout), IHP M4.a and M4.b, GF M4.1 and M4.2a.

**What precheck adds** (tt-support-tools `main`):

- forbidden layers (`tech_data.py:208-228`: met5, TopMetal1 on sg13cmos5l, Metal5 on GF);
- only listed layers (`layer_check`);
- the top cell's name and a top-level prBoundary covering the die (`boundary_check`);
- cell names of `A-Z a-z 0-9 _ $ -` (`cell_name_check`);
- power ports reaching within 10 µm of the top and bottom (`pin_check.py:391-398`), which is why art must not cut a stripe;
- zero-area shapes and off-grid vertices.

**Square size.** The smallest square that is legal on its own is the largest of: width, spacing, wide-metal spacing (a one-square gap can sit beside a large solid area), √area and √hole area, on the 0.005 µm grid. That gives sky130 0.49 µm, IHP 0.6 µm (Mn.f), GF 0.38 µm. Squares of exactly these sizes passed the real checks: SKY at 0.5, IHP at 0.6, GF at 0.38.

## 5. What the art does to the chip

- **Placement.** As `CLASS BLOCK` (the guide), cells cannot be placed under the art or its 10 µm halo, and the cut rows can leave unpowered stubs. As `CLASS COVER` (proposed), the rows stay whole and cells can be placed under it.
- **Wiring.** Without an obstruction the router may run met4 across the art (a short). With an obstruction on the art layer it keeps out; the lower metals are unaffected.
- **Power stripes.** They are not moved for art. Without an obstruction they run through it; with one they are cut, and precheck fails. So the art keeps clear of every stripe corridor.
- **Free space, proposed.** On the art layer, the die minus:
  - every power stripe's corridor (stripe, rule spacing, 0.2 µm margin);
  - the band of signal pins at the top edge (43 met4 or Metal4 pins in every digital tile's DEF template, at y 111.02 on sky 1×1, 154.48 on ihp, 160.22 on gf) with a routing margin, 10 µm to start with;
  - one rule spacing from the die edge.
- **How TapeLoop knows it.** From the last passed harden's `runs/wokwi/final/def/<top>.def`: `DIEAREA`, the met4 or Metal4 `SHAPE STRIPE` segments under `SPECIALNETS`, and `PINS`.
  - The art may span the free space; the picture is cleared inside the corridors.
  - "Largest free space" is then nearly the whole tile, minus the pin band.
  - Analog: from `gds/<top>.gds`, the person's own met4 plus spacing is excluded as well.
  - Whether the router still reaches every pin is left to the harden, which judges it.

## 6. Rotation

- A placed macro takes only the eight orientations (N, S, E, W, FN, FS, FE, FW: the guide's list, LibreLane's `MACROS` `orientation`, DEF). Magic's `use` transforms are Manhattan too.
- An art cell placed at 10° in a GDS keeps its angle there, and fails precheck's KLayout offgrid check with 234 `m4_OFFGRID` vertices (`fast/out-rot10`).
- So any other angle is made by rotating the picture before it becomes squares. Tested: rotating and resampling the picture and rebuilding the squares took 2 ms at 64 columns and 21 ms at 256.

## 7. A fast check

The real check is the precheck's own commands, run on the art GDS alone: Magic DRC with `magic_drc.tcl` plus the KLayout deck for that PDK. Times include starting the container.

| PDK | What runs | CI's tools (probe image) | LibreLane image the user has |
|---|---|---|---|
| sky130A | Magic DRC; `sky130A_mr.drc` beol and offgrid; `zeroarea.rb.drc` | 3.1–3.2 s | 3.5–3.6 s (Magic 8.3.623, KLayout 0.30.7) |
| ihp-sg13cmos5l | `ihp-sg13cmos5l.drc` | 1.7–1.9 s | 1.9–2.1 s (3.1.0.dev4, KLayout 0.30.12) |
| gf180mcuD | `gf180mcu.drc`, `all,-density,-antenna` | 3.8–3.9 s | **does not run**: KLayout 0.30.7 is older than the deck needs (tt-support-tools' `default.nix` pins 0.30.8 for it) |
| sky130A analog | as sky130A | 3.1–3.2 s | no LibreLane image; `tapeloop-analog` has Magic 8.3.568 but no KLayout |

- Every deck flagged the deliberately bad art (0.25 µm squares on SKY: Magic 45 items, KLayout beol 36) and passed the good art.
- KLayout's Python module cannot run a DRC deck ("No interpreter registered for DSL type 'drc'"), so the KLayout application is needed.
- Proposed: an instant check in-process with the KLayout module's region checks (width, spacing, wide spacing, area, holes, corners, GF's 30 µm, grid), from the rule data above, after every change. Then the real check, about 2–4 s, when the art settles and always before applying. Where the real check runs is question 3.

## 8. What we need to add

- **KLayout module** (already pinned, `viewer.klayout` 0.30.8): reads PNG (`lay.PixelBuffer.read_png`) and writes GDS. GDS timestamps must be switched off on writing (`SaveLayoutOptions.gds2_write_timestamps`), so the same settings give the same bytes.
- **An image library for JPEG and BMP:** Pillow 13.0.0 (released 2026-10-16, licence MIT-CMU, wheels for Python 3.11 and 3.12 on macOS arm64 and Linux arm64 and x86_64).
  - Proposed: pinned as `art.pillow` in `data/versions.json`, installed with the KLayout module into one managed environment, `venvs/klayout-<version>-pillow-<version>`, made with uv after the commands are shown, as the viewer's is.
  - Added to `doctor --check-pins` and the weekly report.
- **The real check's runtime:** question 3.
- **Licences:** TapeLoop is MIT. Pillow is MIT-CMU (permissive, compatible). picture-to-gds is GPL-3.0; nothing of it is used. NOTICE will credit it as the inspiration and say no code was taken. The reference projects are Apache-2.0 and only read.

## 9. The preview

- `/view-chip`'s renderer is one KLayout process. Opened editable (`LayoutView(True)`), it can carry an art cell and move its instance.
- Measured at 1080×560 on the sky tile: move and redraw 57 ms; zoomed 47 ms; a new angle (rebuild and redraw) 59–79 ms. A quarter-size picture still takes 29 ms, a fixed cost.
- KLayout alone gives about 15 frames a second, below key-repeat rate. Proposed:
  - while a key is held, draw the art's squares onto the last sharp picture in TapeLoop (a cached background, a few milliseconds);
  - draw the sharp KLayout picture once the keys have been still for 150 ms;
  - send only the newest frame, so held keys never queue.
- **Without graphics:** the panel works the same with the picture replaced by the numbers. "s" saves the KLayout picture of the art over the layout to `.tapeloop/views/`, and the panel says so, as `/view-chip` does. No terminal names are consulted (ADR 0012).

## What cannot be done, or not yet

- The guide's recipe fails as written on all three digital templates with logic (DRC, LVS or both, and always the gate-level test). TapeLoop needs the changes in item 1 (question 2).
- The guide's IHP layer cannot be used on TapeLoop's IHP template (question 1).
- Analog LVS with art on a layout with devices: not proven yet; it needs a real analog layout (stage 2 end-to-end, or the owner's own).
- The real check on GF cannot use the LibreLane image the user already has (question 3).

## Plan for stage 2 (after the go-ahead)

1. **ADR 0013.** It records the owner's answers below, the facts above with their sources, and the source conflicts for CLAUDE.md:
   - the guide's IHP layer against tt-support-tools;
   - the guide's `FP_PDN_*` names against the ihp template;
   - the guide's art-only switches against the brief's rule.
2. **Data, `data/art.json`, read only through `packages/shared`.** Per PDK: the art layer and boundary layer (from the lyp file), each rule with its value, file, line, commit and date checked, and the square size worked out from them. A unit test re-derives every value from the fixture copies of the decks. The weekly report checks the cited lines.
3. **`packages/shared/src/art/`:**
   - the picture pipeline (decode, threshold, swap, dither, transparency, rotate, resample, corner repair, merging rectangles, clearing corridors), as a Python program the renderer runs, so preview and file come from one code path;
   - GDS and LEF writers, deterministic: no timestamps, sorted rectangles;
   - free space from the DEF (and from the GDS for analog);
   - the instant check, the real-check runner, and the edits to `config.json`, `project.v` and `test/Makefile` (and to the analog top `.mag`) with exact reversal;
   - settings in `project.json` under `art: [ … ]` (a list, one entry for now).
4. **`extensions/ui/chip-art.ts`** through the panel host (an id in `PANEL_IDS`, so `panels.test.ts` finds it), reusing `chip-view.ts`'s drawing, probe and placeholder code. Steps: picture, conversion, place, apply. Keys below.
5. **Project model.** `macros/**` (digital) joins the harden, gl-test, precheck and viewer inputs in `data/templates.json`, so applying makes their evidence stale. The analog art cell is already covered by `**/*.mag`.
6. **Agent.** `tt_art`: reads the art's state and runs its check, never places art. The dashboard and `tt_status` show "art: yes, hardened since / not hardened since". One line each in the harden, area-fit and precheck skills.
7. **Tests** as the brief lists, plus: corridor clearing; the 30 µm rule on GF; byte-identical rebuilds; the analog `use` block added and removed byte for byte.
8. **Docs, mock, checklist, `docs/unverified.md`, CHANGELOG, NOTICE; the new pins in doctor and the weekly report.**

**Proposed keys** (no clash with `/view-chip`'s `+ - = _ f 0 l i F1 s q esc`, its arrows only in pan mode):

| Step | Keys |
|---|---|
| Conversion | ←/→ cut-off (shift ×10), `n` swap black and white, `d` dithering, `[`/`]` square size (never below the rules) |
| Place | arrows move one square (shift+arrows: ten); `[`/`]` one column smaller/larger, keeping proportions (`{`/`}`, the same keys with shift: ten); `,`/`.` rotate 1° anti-clockwise/clockwise (`<`/`>`, with shift: 15°); `p` fit to the free space; `r` reset; `e` type exact x, y, width and angle; `tab` makes the arrows pan the view instead; `enter` apply |
| Always | `+`/`-` zoom, `0`/`f` fit the view, `l` layers, `i`/F1 information, `s` save picture, `x` remove art (with confirmation), `q`/esc close |

## Questions for the owner

1. **IHP layer.** The guide says TopMetal1 for IHP; on ihp-sg13cmos5l, TapeLoop's IHP PDK, precheck forbids it and tt-support-tools names Metal4 as the project's top layer. Use Metal4 on ihp-sg13cmos5l (proven above) and record the conflict?
2. **Departing from the guide.** These are needed for a design with logic:
   - `CLASS COVER` with obstructions, instead of the guide's bare `CLASS BLOCK`;
   - the picture cleared over the power stripes;
   - no `ERROR_ON_DISCONNECTED_PINS: false`;
   - a third edit, one line in `test/Makefile` plus `test/<cell>_blackbox.v` (or the blackbox beside the GDS in `macros/`), for the gate-level test.

   Accept them?
3. **Where the real check runs.** (a) A pinned TapeLoop precheck image like the probe (CI's exact Magic and KLayout, all four templates, about 4 GB before slimming, built after the command is shown). It would also make a local `tt_precheck` possible, the open question. (b) The LibreLane image for sky and ihp, and only the in-process check for gf and analog. (c) Only the in-process check, with the harden and CI as judges. Recommended: (a).
4. **`IGNORE_DISCONNECTED_MODULES: ["<art cell>"]`.** Not needed for a pass; without it LibreLane logs an ERROR-level line ("Macro/instance logo has no power pins") on every harden. It names only the art macro and switches off no check on the user's logic. Add it?
5. **Analog.** The art as `mag/<top>_art.mag` plus one `use` block in the top cell, which TapeLoop writes and removes as text. Acceptable, given that the top cell file changes by that block?
6. **Analog export.** After applying, should TapeLoop offer to run the spec's two export commands (Magic in `tapeloop-analog`, shown first), or only tell the person to export?
7. **Names.** The art cell `<top_module>_art` and instance `art_0`, rather than the guide's `my_logo` and `logo`, so two projects on one shuttle never share a cell name; files in `macros/`, as the guide does. Agreed?
8. **The pin band.** 10 µm below the top edge kept free so the router can reach the pins, refined after stage 2's end-to-end hardens. Acceptable as a start?
