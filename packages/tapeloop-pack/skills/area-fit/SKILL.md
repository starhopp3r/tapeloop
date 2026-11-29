---
name: area-fit
description: "When a digital design is too big for its tile, or might be: synthesise it with tt_synth first, then lay out the options with numbers (more tiles and what they cost, a smaller design, a higher placement density) and let the user choose. Use when the user asks whether a design fits, or how many tiles it needs, or when a harden stops in global placement or reports utilisation over the tile."
license: MIT
metadata:
  origin: tapeloop
  upstream-skill: "(none)"
---

# Area fit

A digital Tiny Tapeout design gets the tile size in `info.yaml`, and the die is exactly that tile: the template sizes the floorplan absolutely, so there are only three ways to make a design fit: more tiles, a smaller design, or cells packed more densely. The tile count costs the user money, so it is theirs to choose. This skill never hardens: it ends with the numbers and the user's choice.

## 1. Measure first, always

1. Call `tt_status`. Read `info.yaml` (`tiles`), the spec's Tile budget (an agreed value), `src/config.json` (`PL_TARGET_DENSITY_PCT`), and, when there is research, its brief's sizes of prior designs and its architecture finding: an option there with its cited area is worth naming, as a claim beside `tt_synth`'s measured share. Read the process as [SETTINGS.md](../setup-tapeloop/SETTINGS.md) says.
2. Run `tt_synth`, even when a harden already failed: it gives the cell area as a share of the die for every tile size the template offers (`bySize`), the placer's target density, and the cells that take the most area (`topCells`). It records no stage.
3. If a harden ran, read its summary too: `utilisationPct` (cited at its `GPL-0019` line) and, if it stopped, `failedAt` and the error.

## 2. Read the numbers

- **The synthesis share is a floor.** A harden adds buffers, the clock tree and tap cells, and the core is smaller than the die by its margins, so a harden's utilisation is higher. One measurement in TapeLoop's own runs (a 64-byte register file on sky): 116.5 % of a 1x1 die after synthesis became 147 % in the harden, and 57.5 % of a 1x2 die became 70.7 %.
- **Over 100 %** in placement fails the harden: global placement stops with `GPL-0301` ("Utilization … exceeds 100%").
- **Over the target density** (the template's 60 %) the harden can still finish: global placement warns with `GPL-0302` ("Target density … is too low for the available free area") and raises the density itself (to 0.71 in the 1x2 run above); routing then has less room. Account for it as a warning.
- **Silicon art takes no cell area**: it is a cover macro on the top metal, so cells are placed under it and the numbers above are the design's alone (`tt_art` says where the art is).
- `topCells` says where the area goes: many flip-flops point at storage (the memory spec page's rule of thumb is "about 320 DFFs (40 bytes of memory) in a single tile"); wide multiplexers or adders point at logic.

[FACTS.md](FACTS.md) has the sources.

## 3. The options, with numbers

Build each option from the measurement, then ask once with the `question` tool, recommended option first:

1. **More tiles**: the smallest size whose synthesis share leaves room for the harden's growth, and the next size up as the safe choice; say the share for each. Tiles cost money: give the calculator link, https://app.tinytapeout.com/calculator, never a price from memory. More than one tile is also a reason to suggest full process, once.
2. **A smaller design**: name what to cut from `topCells` and the RTL (fewer bytes of storage, a narrower datapath, a shared adder), and what the user would notice at the pins. A change in behaviour is a spec change.
3. **A higher placement density** (`PL_TARGET_DENSITY_PCT`): only when the share is just over what fits. Sources differ on how far: the FAQ says "around 62%", the template's comment "values up to 80 worked well". It packs cells tighter and leaves less room for routing.

Recommend the option that fits with margin at the lowest cost the user has signalled. When the agreed tile budget fits, say so and change nothing.

## 4. Apply the choice

- **Tiles**: change `tiles` in `info.yaml` to the chosen size from the template's list, and the spec's Tile budget to match. This changes an agreed value, so it happens only after the user chose it in step 3.
- **A smaller design**: change the RTL test-first with the tdd skill (`skill:tdd`): the tests pass, then `tt_lint`.
- **Density**: change `PL_TARGET_DENSITY_PCT` in `src/config.json` and say why in the spec.

Then run `tt_synth` again and quote the new share. **Light**: the decision and its reason go in the spec's "Decisions and assumptions". **Full**: an ADR, because the tile count is paid for.

## 5. Hand back

Say that the next step is a harden, which takes several minutes and measures the real utilisation: the user runs `/harden`, or, when this skill was loaded from a harden or a build, that skill asks before hardening again. Nothing is committed unless the user asks; the guard confirms the commit.

## Report

The measurement (share per size, target density, the largest cells), the options as offered, the user's choice, what changed, and the new share. These are synthesis estimates: only a harden measures the layout, and none of it says how the chip behaves in silicon.
