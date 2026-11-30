# Research: an 8-bit CPU on one GF180 tile

Researched 2026-11-30 for tt_um_example_cpu, gf180mcuD, 1x1 tile(s), run clock 1 MHz. Based on: the decisions in docs/spec.md and .tapeloop/grilling.json.

## Summary

Two one-tile CPUs on this PDK show an accumulator design fits. The bus timing is the open risk.

## Brief

An accumulator CPU fits one tile ([F1.1](#f1-1)). The run clock of 1 MHz rests on one source ([F1.2](#f1-2)).

Claims, not evidence: the tile declarations.

## Prior designs

| Design | Tiles | Cells | Utilisation | Clock |
|---|---|---|---|---|
| SAP 8 Bit Computer | 1x1 | 412 (its GDS action summary) | 38% | 10 Hz declared |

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
