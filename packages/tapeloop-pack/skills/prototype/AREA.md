# Area prototype

Rough RTL for the part that might not fit (a memory, a multiplier, a wide shift register, many counters), synthesised with `tt_synth` to compare its cell area with each tile size. Digital templates only.

## 1. State the question

Which part is in doubt, and which tile sizes are on the table. The valid sizes are in the comment beside `tiles` in `info.yaml`.

## 2. A throwaway branch

Note the current branch, then make `prototype/<name>` from it (`git switch -c prototype/<name>`). Everything below happens on that branch.

## 3. Rough RTL

Write the part in `src/` the quickest way it could plausibly be built, wired into the top module so that its result reaches `uo_out` or `uio_out`: synthesis removes logic whose outputs nothing uses, and the estimate would be too small. List any new file in `info.yaml` `source_files`. Correct function does not matter; the size does.

## 4. Synthesise

Run `tt_synth`. Its summary gives the cell count, the cell area, the most used cells, and the cell area as a share of the die for the current tile size and each size the template offers. Synthesis leaves out the buffers, the clock tree and the other cells a harden adds, so read the share as a lower bound and leave room. Only a harden measures utilisation.

If one cell type dominates (thousands of flip-flops for a memory), say so: it is often the thing to change, and a smaller memory or a narrower datapath may fit a smaller tile.

## 5. Back to work

Commit the rough RTL on the prototype branch by name (the guard asks: the only confirmation), then switch back to the branch you noted. The rough RTL never reaches the main branch. The answer (the tile size, or the part to shrink) goes into the spec as the prototype skill says; changing `tiles` in `info.yaml` is a decision for the user, with its cost in tiles.
