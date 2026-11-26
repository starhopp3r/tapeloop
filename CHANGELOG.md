# Changelog

TapeLoop's releases. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/). `scripts/release.ts` moves the "Unreleased" section under the new version when a release is prepared.

## Unreleased

- Fixed: started from the home directory, TapeLoop stopped before its screen with a warning about a `tools/` directory of old custom tools and waited for a key. TapeLoop's tool directory is now `~/.tapeloop/toolchain`; an existing `~/.tapeloop/tools` is moved there on the next start when it holds only TapeLoop's files and nothing is using it, and `tapeloop doctor` repairs Python environments that recorded the old path.

## 0.1.0

The first release.

- `tapeloop`, a terminal chip design agent for Tiny Tapeout built on Pi `@earendil-works/pi-coding-agent` 1.6.0 (pinned exactly).
- Four templates: ihp, sky and gf (digital Verilog) and sky-analog. `tapeloop new` and `/new-project` create a local project or a GitHub repository (empty by default; `--github-template` for GitHub's template mode).
- The project model: stage status from local tools and the template's GitHub Actions side by side, staleness when a stage's inputs change, and readiness. TapeLoop never submits a design.
- Chip tools in `~/.tapeloop/tools` and pinned containers: harden, lint, synthesis estimate, RTL and gate-level tests, render, view, docs check, waveforms; analog check, DRC, LVS and simulation judged against the spec's limits.
- CI tools: status, watch, logs, artifacts, viewer-failure recovery and setup, with `/ship` and `/ci-setup`.
- 39 skills (27 ported from mattpocock/skills and rewritten for chip design, 12 written for TapeLoop), each with a short command, in a light or full process.
- Sub-agents for implementation, review, design alternatives and research.
- The guard: a safety net (not a security boundary) that asks before commits, pushes and other risky commands and protects evidence and template files.
- `tapeloop doctor` and `tapeloop doctor --check-pins`.

Notes for this release:

- The first gate-level run builds the simulation image with Icarus Verilog 13.0 from source (about 4 minutes, 825 MB), after asking.
- When Colima is restarted, Docker's context may be left on `default`; `/doctor` offers `docker context use colima`.
- `docs/unverified.md` lists the paths that have not run with the real tool yet, chiefly xschem and the analog steps that need a drawn layout.
