# TapeLoop project settings

Read by TapeLoop's skills. `/setup-tapeloop` wrote this file; edit it by hand or run the skill again.

## Project

- **Template**: {template id} ({digital or analog}), PDK {pdk}. Source: `tt_status` and `.tapeloop/project.json`; if they disagree with this file, they win.
- **Target shuttle**: {shuttle}, the shuttle the template's GitHub Actions build for.
- **Tile budget**: at most {tiles}. Current size in `info.yaml`: {current tiles}. Valid sizes for this template: {list from the info.yaml comment}.

## Issue tracker

{The section from issue-tracker-github.md or issue-tracker-local.md.}

## Documents

- **Specification**: `docs/spec.md`. Fixed: the spec stage reads it, and `/to-spec` writes it.
- **Datasheet**: `docs/info.md`. Fixed: Tiny Tapeout's docs check reads it.
- **Glossary**: `{GLOSSARY.md}`.
- **ADRs**: `{docs/adr/}`, numbered `0001-slug.md` upwards.

Before exploring the design, read the glossary and the ADRs that touch the area you work in. If a file does not exist yet, carry on without it; `domain-modeling` creates it when the first term or decision settles.

Use the glossary's terms in everything you write: issue titles, test names, signal names, the spec. If you need a concept the glossary lacks, either you are inventing language (reconsider) or there is a gap (note it for `domain-modeling`).

If what you are about to write contradicts an ADR, say so instead of overriding it: "Contradicts ADR-0003 (8 MHz clock), but worth reopening because…"
