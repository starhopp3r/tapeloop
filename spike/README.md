# Spike: how TapeLoop wraps Pi (throwaway)

Evidence for docs/adr/0001-pi-wrapper.md. Not production code; the scaffold session starts fresh.
Tested against @earendil-works/pi-coding-agent 1.6.0.

- `fixtures/tapeloop-pkg/`: a minimal Pi package (extension, skill, prompt) standing in for TapeLoop's.
- `fixtures/faux-model.ts`: test-only offline model (pi-ai `fauxProvider`), so runs need no credentials.
- `candidate-a/`: dependency wrapper. `cd candidate-a && npm install --ignore-scripts`, then
  `HOME=$(mktemp -d) node candidate-a/bin/tapeloop.mjs --help` from `spike/`.
- `candidate-b/apply-brand.sh <tag>`: thin fork; clones Pi at a tag into `candidate-b/work/` and
  commits the one-file `package.json` change.

Run every probe with a throwaway `HOME` so a real `~/.pi` or `~/.tapeloop` is never touched,
and with stdin closed (`</dev/null`) for print and JSON modes.
