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
