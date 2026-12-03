# /chip-art timing driver

A development tool (not in any package): it runs the built CLI in a pseudo-terminal on a copy of a
project, with a throwaway home linked to the real toolchain, opens `/chip-art`, opens a picture and
goes through every kind of interaction (moving through a list, changing each setting, moving the art,
changing step, the four previews), with `TAPELOOP_ART_TIMING` on, then prints the table the panel
wrote. The terminal side answers Kitty's graphics probe and the relative-placement probe as Ghostty
does, and drains the output as it arrives, so the figures are the application's; this harness drains
about 30 to 45 MB a second, so a large picture's write time is its own, not a real terminal's.

```sh
npm run build
node tools/art-timing/measure.ts <project> <picture.png> <out.tsv> [--cols 200 --rows 56 --cell 18x36]
```

`--script old` drives the panel as it was before 2026-12-02 (Enter handing the arrows to the list).
The columns are described in `docs/troubleshooting.md` ("Pictures arrive slowly, or /chip-art feels
slow"); the same switch works in a real terminal: `TAPELOOP_ART_TIMING=~/art-timing.tsv tapeloop`.

## A long session, for memory: `session.ts`

```sh
npm run build
node tools/art-timing/session.ts <project> <picture.png> <out.tsv> [--minutes 10] [--after 60] [--memory]
```

The same interactions as `measure.ts`, looped from Style through Apply and back for `--minutes`, with
the TapeLoop process's RSS and its children's sampled every second. It prints the peak, the RSS at one
and five minutes and at the end, and each loop's peak (a growing series is a leak), and writes every
sample to `<out.tsv>.memory.json`. `--memory` also preloads `memory-sampler.cjs` into TapeLoop, which
writes `<out.tsv>.process.jsonl`: the main thread's heap, external memory and ArrayBuffers, and each
worker thread's heap and external memory. `SESSION_REPO=<checkout>` runs another build, for a
before-and-after comparison with the same script.

The summary's `phases` say whether closing the panel gives the memory back: the RSS at the prompt
for 15 seconds before `/chip-art` opens, the peak while it is open, and the RSS `--after` seconds
after it closes, with a full garbage collection halfway (`--memory` only: the sampler runs one when
`<out.tsv>.process.jsonl.gc` appears), so memory not yet collected is told from memory still held. Each phase has the RSS and, every five seconds, the
physical footprint from macOS `footprint` (what Activity Monitor shows), which leaves out pages the
allocator has freed but not yet handed back to the system; RSS still counts those. It
also gives the process's OS threads in each phase and the worker threads the sampler saw alive at the
end, which must be none.
