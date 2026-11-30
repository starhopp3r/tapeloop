# Chip art: smaller squares

Status: investigation only, 2026-11-29/30. Nothing in TapeLoop was changed. Waiting for the owner. This answers items 31–36 and follows on from `docs/plans/chip-art-diagnosis.md`, cause 9.

Pictures, logs and throwaway scripts are in `~/tapeloop-live/chip-art-squares-2026-11-29/`. Open `index.html` there: for every picture, size and PDK it shows today's square and the new one at the same physical width, plus the clean-up's changes in colour.

## The short answer

With a clean-up pass after the shipped conversion, every PDK can use a much smaller square. Every run below passed:

- the real check (CI precheck's Magic and KLayout decks in `tapeloop-precheck:2a2fc3d0cfd8`);
- two hardens per digital template, each followed by its gate-level test;
- the full precheck with every check on.

| PDK | today | proposed | squares in the whole free space | what the clean-up must keep |
|---|---|---|---|---|
| sky130A (digital and analog) | 0.49 µm | **0.30 µm** | 326×216 → 532×353 (2.7×) | shapes ≥ 3 squares, holes ≥ 3 squares, 2×2 holes every 7 squares in solid metal |
| ihp-sg13cmos5l | 0.60 µm | **0.24 µm** | 334×248 → 835×621 (6.3×) | shapes ≥ 3 squares (a PDK rule precheck does not run), one-square holes every 40 squares |
| gf180mcuD | 0.38 µm | **0.28 µm** | 909×408 → 1234×554 (1.8×) | shapes ≥ 2 squares, one-square holes every 34 squares |

What it costs:

- **Lone dots go.** A lone dot is a single square, or on sky130A also two, that the picture alone wanted. On line art and photographs the clean-up changes little: 0–4 % of the squares at most sizes.
- **Dithered pictures change most.** On sky130A at the whole size the clean-up adds 15,491 squares and removes 6,671. Pixel art at one pixel per square loses its single-pixel stars (22 of them). On every PDK the art has 1.8 to 6.3 times as many squares at the same physical size.
- ADR 0013's "legal by construction" becomes "legal after clean-up", with three new invariants (§ 34).

The power corridors could be narrower, but they would gain only 2.6–7 percentage points of the free space. That needs its own hardens (§ 35).

## What was run

- **Copies.** Each copy had its git remotes removed. The originals were not touched.
  - `projects/{sky,ihp,gf}` are copies of the hardened counter projects: `e2e-2026-11-25/sky-counter`, `ihp-2026-11-27/ihp-counter` and `e2e-2026-11-25/gf-counter`.
  - `projects/{sky,ihp,gf}-k` are fresh copies of the same projects, for a second picture.
  - `projects/analog` is a copy of `chip-art-2026-11-27/analog-art`: the hand-drawn analog top cell with its corrected `ua` pins, as used in stage 1 and stage 2.
- **TapeLoop's own code.** All of it comes from this worktree's built `packages/shared/dist`, through `npm ci` and `npm run build`. Nothing was imported from the main checkout. The functions used:
  - `sample`, `toBits`, `forbiddenSquares` and `fixCorners`;
  - `mergeRuns`, `artGds`, `artLef`, `planApply` and `applyPlan`;
  - `loadFreeSpace`, `fitted`, `largestGap`, `checkArt` and `runRealCheck`.
- **The prototype.** `tools/lib.mjs`, outside the shipped code. It takes the shipped conversion's bitmap: sampled, cut or dithered, with the corridors cleared. Then it:
  1. runs the shipped `fixCorners`;
  2. repeats until nothing changes (2 passes in every case measured):
     - a shape smaller than the area rule (in squares) grows into empty squares that are nearly dark (luminance within 48 of the cut-off) and touch nothing else, and is otherwise removed;
     - an enclosed hole smaller than the hole-area rule grows into nearly light metal squares that are surrounded by metal, and is otherwise filled;
     - corners are repaired again;
  3. opens holes on a lattice for the wide-metal limit (§ 31).

  `verify()` then checks every bitmap independently for corner contacts, small shapes, small holes, solid windows and metal in a corridor. All 0 in every case. Time on this machine for the largest cases (`out/timing.txt`): 60–196 ms, against 33–98 ms for the shipped `convert` alone.
- **Fixture runs** (`tools/run.mjs`, results in `out/<pdk>/results-main.json` and `results.json`, logs in `logs/run-*.log`). Per PDK:
  - **art.test.ts's pictures.** The seven pictures from `packages/shared/test/integration/art.test.ts`, plus a hairline picture, at seven sizes and angles (3 to 200 columns; 0°, 1°, 7°, 15°, 45°, 90°, −133°), each swapped and unswapped: 112 variants in one cell.
  - **The diagnosis's pictures** (`chip-art-diagnosis-2026-11-29/images/`): the owner's colour illustration, the 3 px logo, small text, the photograph and the 64×40 pixel art.
    - Sizes: the diagnosis's four sizes (gap, ⅓, ⅔, whole) at the same physical width. The pixel art also ran at 64 columns, at both squares.
    - Variants: cut; the illustration and the photograph also dithered.
    - Placement: in the scratch project's free space, cleared around its real stripes, with the stripes, or on analog the layout's own met4, drawn beside them.
  - **Four pictures at 30°, −17°, 63° and 90°**, across the stripes.
  - **Twelve controls.** Rule probes, each next to a passing counterpart, plus the shipped pipeline at the new square without clean-up.
- **Hardens.** Two per digital template, one at a time. TapeLoop's `planApply` and `applyPlan` wrote:
  - `macros/<cell>.gds`;
  - `.lef` with `CLASS COVER` and `OBS`;
  - the blackbox;
  - `MACROS` and `IGNORE_DISCONNECTED_MODULES`;
  - the instance in `project.v`;
  - the `test/Makefile` line.

  Both pictures were at the whole-size fit (`p`), across the stripes: the photograph dithered, and the owner's illustration cut. After each harden ran the gate-level test (`tools/gltest.sh`, `tapeloop-sim:a64f25f9e8be`). Then the full precheck (`tools/precheck.sh`): `tt_tool.py --create-tt-submission`, then `precheck.py` from tt-support-tools `21568ef` in `tapeloop-precheck-full:proof`, as `precheck/action.yml` runs it.
- **Analog** (`tools/analog-cycle.sh`). The same steps ran without art (`base2`) and with art (`art`):
  - Magic DRC `drc(full)` and extraction with TapeLoop's scripts, in `tapeloop-analog:1f3c3f4a2a6e`;
  - the spec's export from `mag/`;
  - `tt_submission/` laid out as tt-gds-action's `custom_gds` lays it out;
  - the full precheck.

## 31. The smallest square, rule by rule

All at precheck's versions:

- sky130A at `0536d02d` (`pdk/precheck-0536d02d875c`);
- gf180mcuD at `e8daeda7` (`pdk/precheck-e8daeda73ca8`);
- ihp-sg13cmos5l at `89d42ee6`, under `pdk/librelane-3.1.0.dev4`. That is the root `checkPdkRoot` picks, since no `precheck-89d42ee6d2fd` exists.
- tt-support-tools at `21568ef`.

A shape is n squares of side s, so its area is n·s². A hole is likewise m·s². With no corner-only contacts, a shape's narrowest part is one square, and so is a gap.

### sky130A, met4 (and SKY analog): 0.30 µm

| Rule | Value | Source | At 0.30 µm |
|---|---|---|---|
| Width (met4.1, MR_met4.WID.1) | 0.3 µm, euclidean | `sky130A.tech:4718`; `sky130A_mr.drc:1522` | sets the square |
| Spacing (met4.2, m4.2) | 0.3 µm | `sky130A.tech:4719`; `sky130A_mr.drc:1528-1531`, on non-huge edges (`:1525`) | sets the square |
| Area (met4.4a, MR_met4.AR.1) | 0.24 µm² | `sky130A.tech:4720`; `sky130A_mr.drc:1533` | 2 squares = 0.18 fails, 3 = 0.27 passes: **shapes ≥ 3 squares** |
| Hole area (MR_met4.AR.2) | 0.2 µm² | `sky130A_mr.drc:1552-1555` (Magic has hole rules only for met1 and met2, `sky130A.tech:4619-4620, 4657-4658`) | **holes ≥ 3 squares** |
| Huge metal (met4.5a, met4.5b, MRW_met4.SP.2) | 0.4 µm spacing near metal that survives shrinking and growing by 1.5 µm | Magic `m4_huge` `sky130A.tech:1807-1814` (style `drc`, `scalefactor 10 nanometers`, `:1475-1479`), rules `:4724-4731`; KLayout `huge_m4 = m4.sized(-1.5).sized(1.5)` `sky130A_mr.drc:1524-1526`, `:1535-1538` | kept from ever applying: no solid 3 µm (10-square) window. 2×2 holes (0.36 µm², above the hole-area rule), each with a ring of metal, every 7 squares (10 − 2 − 1) |
| Angles | 45°/90° | `sky130A.tech:4722`; `sky130A_mr.drc:1762` | rectangles only |
| Grid | 0.005 µm | `sky130A_mr.drc:1761` | 0.30 is on it; analog's 10 nm Magic unit too |

The 0.49 µm square today comes from √0.24 (met4.4a). Under the same reasoning, today's 0.49 µm square needs only one-square holes every 5 squares (k = 7, h = 1), not every 3. That confirms the diagnosis's cause 6.

### ihp-sg13cmos5l, Metal4: 0.24 µm

The driver `ihp-sg13cmos5l.drc` includes `rule_decks/beol/5_17_metaln.drc` (`:469`). The values come from ihp-sg13g2's `sg13g2_tech_default.json` (loaded at `:186`; the defaults win in the merge at `:212`).

| Rule | Value | Source | At 0.24 µm |
|---|---|---|---|
| Width (Mn.a) | 0.20 µm | `5_17_metaln.drc:40-45`; json `:229` | below the square |
| Spacing (Mn.b) | 0.21 µm | `:47-53`; json `:230` | below the square |
| Spacing next to a line wider than 0.39 µm, run > 1 µm (Mn.e) | 0.24 µm | `:56-66`; json `:233-235` | **sets the square**: any two-square line (0.48 µm) counts as wide, so every one-square gap beside one must be 0.24 |
| Spacing next to metal wider than 10 µm, run > 10 µm (Mn.f) | 0.6 µm | `:68-78`; json `:236-238` | kept from applying: no solid 42-square (10.08 µm) window. One-square holes every 40 squares |
| Area (Mn.d) | 0.144 µm² | json `:232`; **no rule deck uses `Mn_d`** (searched every file under `libs.tech/klayout/tech/drc/rule_decks`) | 2 squares = 0.115 fails, 3 = 0.173 passes: **shapes ≥ 3 squares** if TapeLoop keeps this rule, as `data/art.json` does today |
| Hole area | none | no hole rule in the deck | lone holes are legal |
| Metal slits | only Slt.e1, metal over MIM | `7_3_metalslits.drc:37-47` | not reached: CMOS5L has no MIM |
| Grid | 0.005 µm | json `:3` | on it |

Two notes:

- Mn.e and Mn.f follow `next if PRECHECK_DRC` (`5_17_metaln.drc:54`). `PRECHECK_DRC` is `$precheck_drc` (`ihp-sg13cmos5l.drc:163-164`), which precheck.py never passes (`precheck.py:112-118, 133-138`). So CI runs both. The controls prove it: M4.e and M4.f each fired.
- **Not pursued:** a 0.21 µm square. It would need every gap beside a two-square line at least two squares wide (Mn.e). That changes too much of any picture.

### gf180mcuD, Metal4: 0.28 µm

| Rule | Value | Source | At 0.28 µm |
|---|---|---|---|
| Width (M4.1) | 0.28 µm | `metal.rb:41-44, 75` | sets the square |
| Spacing (M4.2a) | 0.28 µm | `metal.rb:47-50, 75` | sets the square |
| Space to wide metal, length and width > 10 µm (M4.2b) | 0.3 µm | `metal.rb:52-62` (`wide_m`: a 10 µm opening, `:58`; `separation(…, 0.3)`, `:59`) | kept from applying: no solid 36-square (10.08 µm) window. One-square holes every 34 squares. Today's 0.38 µm square covered it by being ≥ 0.3 |
| Area (M4.3) | 0.1444 µm² | `metal.rb:64-67` | 1 square = 0.078 fails, 2 = 0.157 passes: **shapes ≥ 2 squares** |
| No slot-free metal 30 µm wide (MSLOT4.1) | 30 µm | `mslot.rb:64-68` (a 30 µm opening, `:51, :66`), tags `all` (`:128-130`) | implied by the 10 µm lattice |
| Hole area | none | no hole rule in `metal.rb` | lone holes are legal |
| Coverage (M4.4) | > 30 % of the die | not run by precheck (`precheck.py:164-169`, `all,-density,-antenna`) | as today |

### What has to hold besides the square (all PDKs)

1. **No corner-only contacts.** Euclidean width and spacing flag them on every deck (control `neg-corner`).
2. **Every 4-connected shape has at least nShape squares** (sky 3, ihp 3, gf 2). Removing a whole shape, or filling a whole hole, cannot create a corner contact: the proof is in `lib.mjs`'s comments. Growth is checked square by square.
3. **Every enclosed hole has at least nHole squares** (sky 3; none on ihp or gf). An empty region that reaches the box edge, or holds a keep-out, is not a hole.
4. **No solid k×k window** for the limit that holes enforce (sky 3 µm, ihp 10 µm, gf 10 µm), with k = ⌈limit / s⌉. The lattice holes are h×h (h² ≥ nHole), opened only where the hole and its one-square ring are metal, at period k − h − 1. So every solid k-window holds one, and no hole creates a small shape, a small hole or a corner.
5. **Corridors cleared**, as today.
6. **Grid** and Manhattan rectangles, as today.

## 32. The prototype against the real rules

### The real check on fixtures

`runRealCheck`, in `tapeloop-precheck:2a2fc3d0cfd8`. "As expected" means a pass where a pass was expected and a finding where one was expected.

| PDK | pictures (9 GDS: 112 test variants; 7 pictures × 4–6 sizes; 4 turned) | largest GDS | time per check | controls (12) |
|---|---|---|---|---|
| sky130A | 9 of 9 clean | 50,686 rects | 2.9–4.6 s | 12 of 12 as expected |
| ihp-sg13cmos5l | 9 of 9 clean | 70,531 rects | 2.4–8.9 s | 12 of 12 as expected (4 are information only, below) |
| gf180mcuD | 9 of 9 clean | 55,086 rects | 5.0–10.0 s | 12 of 12 as expected |
| sky130A analog (with the layout's own met4) | 9 of 9 clean | 70,198 rects | 3.0–9.9 s | 12 of 12 as expected |

The controls: what each rule probe gives (`logs/run-<pdk>-neg.log`).

| control | sky130A (Magic + KLayout) | ihp-sg13cmos5l | gf180mcuD |
|---|---|---|---|
| two squares touching at a corner | met4.1, met4.2, met4.4a; MR_met4.WID.1, m4.2, MR_met4.AR.1 | M4.a, M4.b | M4.1, M4.2a |
| lone square | met4.4a, MR_met4.AR.1 | **clean** (Mn.d not in precheck) | M4.3 |
| nShape − 1 squares / nShape squares | fail (met4.4a) / clean | clean / clean | fail (M4.3) / clean |
| a hole of nHole − 1 squares / nHole | MR_met4.AR.2 / clean | clean / clean (no rule) | clean / clean (no rule) |
| solid block over the limit, one-square gap | met4.5b, MRW_met4.SP.2 | M4.f | M4.2b |
| the same block after the clean-up's lattice | clean | clean | clean |
| two-square bar, one-square gap, 6 squares long, at s / at s − 5 nm | clean / met4.2, m4.2 | clean / **M4.e** | clean / M4.1, M4.2a |
| shipped pipeline at the new square, no clean-up | 202 met4.4a, 202 MR_met4.AR.1, 762 MR_met4.AR.2 | clean | 201 M4.3 |

So the real check catches every rule the clean-up relies on, except IHP's area rule, which precheck does not run. On IHP the shipped pipeline already passes precheck at 0.24 µm. The clean-up there only enforces Mn.d, which is TapeLoop's own choice, and Mn.f, through the lattice.

### Hardens, gate-level tests, full prechecks

The art was written by `planApply`, at the whole-size fit, across the stripes. `obstructions()` gave 3–4 OBS rectangles per art.

| project | picture | squares, rects | lattice holes | real check | harden (Magic DRC, LVS, power grid, antenna, route DRC) | gate-level | full precheck |
|---|---|---|---|---|---|---|---|
| sky | photograph, dithered | 353×353, 7,384 | 906 | clean, 3.4 s | pass, 42 s (0, 0, 0, 0, 0) | 1 of 1 | **17 of 17** |
| sky-k | owner's illustration, cut | 353×353, 1,845 | 124 | clean, 3.1 s | pass, 40 s (0, 0, 0, 0, 0) | 1 of 1 | **17 of 17** |
| ihp | photograph, dithered | 621×621, 36,486 | 26 | clean, 6.1 s | pass, 49 s (0, 0, 0, 0, 0) | 1 of 1 | **10 of 10** |
| ihp-k | owner's illustration, cut | 621×621, 3,566 | 19 | clean, 3.6 s | pass, 56 s (0, 0, 0, 0, 0) | 1 of 1 | **10 of 10** |
| gf | photograph, dithered | 554×554, 29,879 | 22 | clean, 7.2 s | pass, 43 s (0, 0, 0, 0, 0) | 5 of 5 | **12 of 12** |
| gf-k | owner's illustration, cut | 554×554, 3,316 | 21 | clean, 6.6 s | pass, 48 s (0, 0, 0, 0, 0) | 5 of 5 | **12 of 12** |

- **Every harden** has one cover-class instance, 0 critical disconnected pins, and no "has no power pins" line. Logs: `logs/<project>/harden.log`, `gl.log`, `apply.json`, and `precheck-runs/<project>/precheck.log` with its `reports/results.md`.
- **The art is in each final GDS exactly as written** (`tools/inspect_final.py`; `logs/{sky,ihp,gf}/inspect.txt`):
  - XOR area 0 against `macros/`;
  - no other met4 or Metal4 touches it or comes within the layer's spacing;
  - no via4 or met5 over it.
- **On ihp, signal Metal4 now routes inside the corridors.** The final GDS of `ihp` has 155 shapes of other Metal4 inside the art's box: stripes, plus router wiring in the corridors between obstructions. None comes closer than 0.3 µm to the art.
- **The full precheck** is precheck.py with every check on, in `tapeloop-precheck-full:proof`: CI's Magic 8.3.568 and KLayout 0.30.8, Python 3.11 and `precheck/requirements.txt`. It took 16–28 s.
  - sky's 17: Magic DRC, KLayout FEOL, BEOL, offgrid, pin label, zero area, KLayout checks, pin, boundary, power pin, layer, cell name, the three nwell checks, analog pin and Verilog syntax.
  - ihp's 10 include "KLayout SG13CMOS5L DRC".
  - gf's 12 include "KLayout GF180MCU DRC" and the antenna check.

### Analog (sky130A, met4 in Magic)

The art is its own cell, `mag/tt_um_tapeloop_analog_art.mag`: 17,873 rectangles of 0.30 µm squares, 532×532, with 2,430 lattice holes. It is used once in the top cell. The top cell's diff is the 4-line `use` block (`logs/analog/diff-mag_tt_um_tapeloop_analog.mag.txt`).

| | without art (`base2`) | with art (`art`) |
|---|---|---|
| Magic DRC `drc(full)` | 0 | 0 |
| Extracted netlist | — | identical (`diff` of `logs/analog/{base2,art}/tt_um_tapeloop_analog.layout.spice`) |
| Export from `mag/` | ok | ok; the exported GDS holds the art cell (17,873 met4 polygons), the LEF has met4 OBS |
| Full precheck on the exported GDS (`custom_gds` layout) | 17 of 17 | **17 of 17** |

As in stage 1, analog LVS on a layout with devices is still not proven: this cell has none.

## 33. What it buys and what it costs

### The free space in squares

Corridors are as today (`out/limits.json`). Today's figures match the diagnosis.

| PDK | largest gap, today → new | whole free space, today → new | squares |
|---|---|---|---|
| sky130A | 65×216 → 106×353 | 326×216 → 532×353 | 70,416 → 187,796 (2.7×) |
| ihp-sg13cmos5l | 68×248 → 170×621 | 334×248 → 835×621 | 82,832 → 518,535 (6.3×) |
| gf180mcuD | 85×408 → 115×554 | 909×408 → 1234×554 | 370,872 → 683,636 (1.8×) |
| sky130A analog (this layout) | 313×435 → 512×711 | 326×458 → 532×748 | 149,308 → 397,936 (2.7×) |

Against the diagnosis's "needs" table:

- **sky130A:** line art and small text, which need about 192 columns, now fit within one third of the whole width (187 at ⅓) instead of only the whole. The largest gap gives 106 columns instead of 65.
- **ihp-sg13cmos5l:** the gap alone gives 170 columns.

### The same pictures, same physical size

The full tables, by PDK, picture and size, are in `out/tables.md`; the pictures are in `index.html`. Each table gives:

- squares and metal today and new;
- squares the clean-up added and removed;
- shapes grown and removed;
- holes grown and filled;
- lattice holes;
- the share of the bitmap's metal kept.

The shape of it:

- **Line art and text** gain the most and cost the least.
  - The 3 px logo at sky's gap size goes from 49 metal squares (nearly nothing) to 485: a ring, ticks and a diagonal.
  - At ⅓ size and larger the clean-up changes 0–107 squares out of 1,321–3,684.
  - On ihp the logo is whole from the gap size on, with 1,377 squares.
- **The owner's illustration, cut.** At sky's whole size the new square shows lashes, eyebrows, the hand on the flute and the dhoti's folds, which today's square loses. The clean-up changes +318 / −504 squares of 13,028 metal, most of it lattice holes (120 × 4).
- **Photographs, cut.** On sky most of the removals are lattice holes (1,106 × 4 at the whole size). On ihp and gf the lattice is sparse: 113 and 131 one-square holes.
- **Dithered pictures** cost the most.
  - Dithering makes lone dots and lone holes everywhere.
  - On sky at the whole size the clean-up removes 1,880 lone shapes, fills 7,362 small holes and grows 1,495. In all that is +15,491 / −6,671 against 70,675 metal, and the share of the dither's metal kept falls from 86 % to 78 %.
  - On ihp and gf it removes lone dots: 6,489 and 5,406.
  - The picture still reads far better (`index.html`, the photograph at ihp's gap size), but its grain is no longer the dither's own.
- **Pixel art at one pixel per square** loses its single-pixel stars: 22 of them on every PDK, so 89–90 % of its pixels are kept. Today, at 0.49, it is perfect.
  - On sky, two squares per pixel (0.6 µm a pixel, close to today's 0.49) keeps every pixel, since a lone pixel is then 4 squares.
  - The 64-pixel art at 104 columns (the same width as today's 64) kept 99 %.

## 34. What "legal by construction" becomes

**The method becomes "legal after clean-up".** The square only meets width, spacing, and any wide-spacing rule that a two-square line already triggers (ihp's Mn.e). Legality then rests on the bitmap invariants listed in § 31: no corner contacts, shapes ≥ nShape, holes ≥ nHole, no solid k-window, corridors cleared, the grid. Each must be enforced after every other step, in this order:

1. corridors;
2. corners and the clean-up, repeated until stable;
3. the lattice last.

The lattice cannot break the others.

**`data/art.json` and `rules.ts` would change:**

- **New derived numbers.** `minSquare` takes width, space and only the wideSpace rules whose `over` is at most two squares. It also derives nShape, nHole, the hole size and the hole period.
- **Wide metal handled by holes.** ihp's M4.f and gf's M4.2b become limits enforced by holes, like sky's met4.5a and gf's MSLOT4.1 today.
- **`holePeriod`** becomes k − h − 1. That also fixes the diagnosis's cause 6.
- **`maxSquare`** becomes a quarter of the smallest limit (2.5 µm on ihp and gf).
- **Corrected words.** met4.5a's "a hole every three squares" is wrong already. MSLOT4.1's words would change too.

**The instant check (`check.ts`) must newly cover:**

- **Shapes below nShape and holes below nHole**, from connected components. This costs one pass over the bitmap, a few ms at these sizes.
- **Solid windows for every limit,** not only the `slot` kind. `solidWindows` exists; it needs the new k values (10, 42, 36).
- **The square-size check against the new `minSquare`.** Today it refuses any square under 0.49, 0.6 or 0.38: in `apply.json`, `checkArt` gave "Breaks a rule: squares are smaller than 0.49 µm …" for every art here.
- Corners, as today.

**The real check** needs no new deck: its decks already judge every rule involved. Its integration test should gain the controls above, so a rule that stops firing is noticed:

- lone square;
- shape of nShape − 1;
- small hole;
- solid block without and with holes;
- a two-square bar with a one-square gap at s − 5 nm;
- the pipeline without clean-up.

It should also gain the pictures above at the new square. **IHP's Mn.d cannot be confirmed by the real check**, since precheck does not run it. Only TapeLoop's own check guards it.

**What could still fail later:**

- **The harden.** The art is a cover macro with the same obstructions, so routing and the power grid see what they see today. Six hardens passed.
  - LibreLane's own KLayout DRC did not run in these hardens: every `harden.log` says "klayout__drc_error__count not reported". Magic DRC did run.
  - A design with denser Metal4 near the corridors was not tried (ihp already routes there).
- **CI's precheck.** These are CI's tools and decks, but run locally on arm64 (CI is x86_64), with tt-support-tools `main` at `21568ef`, which moves. Nothing was pushed to CI.
- **Tiny Tapeout's chip-level fill and density.**
  - Fill runs after precheck, around the art. More, smaller squares give more edges for fill to keep spacing from. Holes are 0.30–0.6 µm, too small for fill shapes.
  - Not examined, as in the diagnosis.
  - The art's metal share rises with a smaller square, since detail survives (e.g. sky's photograph, whole size: 23,113 squares at 0.49² = 5,550 µm² → 63,176 at 0.30² = 5,686 µm²; about the same area). So density is not much changed.
- **Data size.** Up to 36,486 rectangles in a macro GDS (2.3 MB for ihp's dithered photograph, 1.9 MB for gf's). Harden times were 40–56 s.
- **The preview.** It draws 5–10× more rectangles in the quick frame. Not measured here.

## 35. Could the corridors be narrower? (no costly runs)

**What sets the width today.** ADR 0013 fact 14 cites OpenROAD's `Shape::generateObstruction` at `789ca298`; that source was not re-read for this report. The power generator grows the stripe and each obstruction by the layer's spacing, and cuts the stripe where the two grown shapes meet. So an obstruction must stay more than twice the spacing from a stripe. The stage-2 gf180mcuD harden proves it: obstruction 0.50 µm away, the stripe cut 0.56 µm beyond.

**The art's squares themselves** only need the layer's spacing to a stripe:

- sky130A met4.2 0.3 µm: the 1.6 µm stripe is not "huge", and the art never is, thanks to the holes;
- ihp Mn.e 0.24 µm: the 2.1 µm stripe is wider than 0.39 but not 10 µm;
- gf M4.2a 0.28 µm: the stripe is not 10 µm wide.

So the only way to narrow the corridor is to let squares come closer than the obstruction. The obstruction stays at today's 2 × spacing + 0.2 µm, while the art's squares run to about 1 × spacing + 0.2 µm. The squares in that band have no obstruction over them. The band is 0.3 µm wide on sky, 0.24–0.6 µm on ihp and 0.28 µm on gf, narrower than any wire plus its two spacings, so the router could not fit a wire there.

**What it would buy** (arithmetic, `out/corridors.txt`, at the new squares, share of the whole free space):

| PDK | today (2 × max spacing + 0.2) | squares at 1 × max spacing + 0.2 | squares at the layer's spacing only | largest gap today → narrowest |
|---|---|---|---|---|
| sky130A | 18.0 % | 15.4 % | 12.4 % | 106 → 111 squares |
| ihp-sg13cmos5l | 18.3 % | 15.9 % | 11.3 % | 170 → 180 squares |
| gf180mcuD | 17.6 % | 15.0 % | 12.6 % | 115 → 119 squares |

Most of a corridor is the space between a VPWR/VGND pair. The pairs are 3.3 µm apart centre to centre on sky and gf (1.7 µm between the stripes), and 4.1 µm on ihp. That space is too narrow for art in any case. So the gain is 2.6–7 percentage points. The bands through the picture stay.

**The proof it would need,** per template:

- hardens with squares at the narrower distance and obstructions where they are today;
- a DEF showing every stripe full height;
- the precheck pin check passing;
- LVS clean;
- Magic DRC spacing art-to-stripe clean;
- the final GDS showing no router metal in the band.

The ihp hardens here already show signal Metal4 inside the corridors, so the "no wire fits" argument must hold in practice. A design that routes Metal4 densely beside the stripes is worth one run on each template.

Separately, OpenROAD's spacing comes from its own tech LEF, which can be width-dependent. Its values for each template's Metal4 would need reading, not assuming.

## 36. Recommendations, questions, limits

**Recommendations:**

- **sky130A (and SKY analog): move to 0.30 µm with the clean-up.**
  - The proof: 9 fixture checks and 12 controls, 2 hardens with their gate-level tests, 2 full prechecks of 17 checks, and the analog cycle (DRC 0, identical extraction, 17 of 17).
  - It also fixes the hole lattice (2×2 every 7 squares, against one every 3 today).
- **ihp-sg13cmos5l: move to 0.24 µm.** This is the largest gain (6.3× the squares; the gap alone is 170 columns).
  - It needs the one-square lattice every 40 squares for Mn.f, which is new on IHP.
  - With Mn.d kept (question 2), it also needs the shape clean-up.
- **gf180mcuD: move to 0.28 µm.** The gain is smaller (1.8×).
  - It needs the lattice every 34 squares for M4.2b, tighter than today's 30 µm slots.
  - It needs shapes of at least 2 squares.
- **All PDKs:**
  - keep `[`/`]` for coarser squares;
  - make the information view name the clean-up's cost: lone dots removed, small holes filled;
  - say which kind of picture it hits: dithered pictures and pixel art.
- **Corridors:** not worth it before the squares: 2.6–7 points of space for six or more hardens.

**Questions for the owner:**

1. **Adopt the smaller square as the default** on each PDK, or offer it as an option (e.g. `[` going below today's size, with the clean-up shown)?
2. **IHP's Mn.d** (0.144 µm²) is a PDK rule that precheck does not run (no rule deck uses `Mn_d`). Keep enforcing it, as `data/art.json` does today? Then shapes need at least 3 squares at 0.24 µm. Or drop it, so that on IHP only the Mn.f lattice and corners remain?
3. **The clean-up's choice between growing and removing** uses the picture: grow into squares within 48 luminance of the cut-off, else remove or fill. Is that the right default? Or always remove lone dots, which is simpler to explain, or always grow, which keeps more marks but thickens?
4. **Pixel art and dithering.**
   - Pixel art: offer "two squares per pixel" on sky130A and ihp, where a one-square pixel can be removed?
   - Dithering: at the new square a 2×2 ordered dither would make legal dots by construction. Should dithering change in that way, or keep Floyd–Steinberg plus the clean-up?
5. **An ADR 0013 amendment**, recording "legal after clean-up", the new invariants, and the rules now kept away by holes (ihp Mn.f, gf M4.2b)?
6. **Corridors:** spend hardens on proving narrower corridors (§ 35), or leave them?
7. **A CI run** of one of these projects, pushed as the stage-2 sky run was, before the change ships? The local runs used CI's tools on arm64, not CI itself.

**What cannot be done:**

- **Nothing below the width and spacing rules** (sky 0.30, gf 0.28).
- **Nothing below ihp's Mn.e 0.24**, unless every gap beside a two-square line is kept two squares wide. That was not pursued: it would rewrite the picture.
- **Lone dots at the smallest square** cannot survive on sky130A or gf180mcuD: the area rule forbids them. Nor on ihp-sg13cmos5l while Mn.d is kept.
- **Not determined here:** Tiny Tapeout's chip-level fill around the art, CI itself, analog LVS with devices, and the panel's drawing speed with 5–10× more rectangles.
