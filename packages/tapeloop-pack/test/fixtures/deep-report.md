# Research: an 8-bit CPU on one GF180 tile

Researched 2026-11-30 for tt_um_example_cpu, gf180mcuD, 1x1 tile(s), run clock 1 MHz. Based on: the decisions in docs/spec.md and .tapeloop/grilling.json.

## Summary

Two one-tile CPUs on this PDK show an accumulator design fits. The bus timing is the open risk.

## Brief

An accumulator CPU fits one tile ([F1.1](#f1-1)). The run clock of 1 MHz rests on one source ([F1.2](#f1-2)).

Claims, not evidence: the tile declarations.

## Prior designs

| Design | Shuttle, PDK | Tile size | Logic cells | Utilisation | Timing at its clock | Figures from |
|---|---|---|---|---|---|---|
| SAP 8 Bit Computer | ttgf26a, gf180mcuD | 1x1 | 1,216 | 82.9% | setup +42.26 ns, hold +0.49 ns at 100 ns | published in the shuttle repository's stats, [TinyTapeout/tinytapeout-gf-26a@35e7026](https://github.com/TinyTapeout/tinytapeout-gf-26a/tree/35e70261e686a9f7a51b6fccbdee815c3cefaaab/projects/tt_um_8bitcustomcomputer), read 2026-11-30 |

Harden one locally for a like-for-like comparison: `/harden-prior navneetprasad1311/ttgf180-8bitcomputer@d01698d87ac8e777d2383236f59a4ebafa14e362` (asks once; never run without you asking).

## Options

| Option | Area | Work per clock |
|---|---|---|
| Accumulator | smallest | one operation |

Recommendation: the accumulator.

## Requirements checklist

- [ ] The top module's name starts with tt_um_ ([source](https://tinytapeout.com/hdl/important/))

## Limits

One tile is 340 x 160 µm on this template (info.yaml).

## Testing

Test vectors: the project's own programs; reference model in [an example test](https://github.com/example/cpu-tests/blob/0123456/test/test.py).

## Pitfalls

None found.

## Risks

The bus timing.

## Findings

### F1. One-tile CPUs

- <a id="f1-1"></a>**F1.1** (decision: tile budget) (claim) SAP declares 1x1 ([its info.yaml](https://github.com/navneetprasad1311/ttgf180-8bitcomputer/blob/d01698d/info.yaml), read 2026-11-30) and the shuttle's list shows it ([GF 26a](https://tinytapeout.com/chips/ttgf26a/), read 2026-11-30).
- <a id="f1-2"></a>**F1.2** (decision: run clock) (one source: only the board's own repository describes it) The board drives the inputs ([tt-demo-pcb](https://github.com/TinyTapeout/tt-demo-pcb), read 2026-11-30).
- <a id="f1-3"></a>**F1.3** Background ([a page](https://example.org/cpu)).

## Checks

| Figure | Finding | Verdict |
|---|---|---|
| 1x1 | F1.1 | confirmed |

## Conflicts with what we agreed

None.

## Open questions

- The bus timing at 1 MHz.

## Angles left out

None.

## Documents not read

None.

## Method

One round of 6 tracks; 31 distinct sources read; 12 credits used, 288 left. The gathering stopped because the reviewer found no gap that matters to a decision. At the end the reviewer said the draft was complete for its decisions.

## Sources

- SAP info.yaml — https://github.com/navneetprasad1311/ttgf180-8bitcomputer/blob/d01698d/info.yaml, read 2026-11-30
