# TapeLoop project settings

Read by TapeLoop's skills. `/setup-tapeloop` wrote this file; edit it by hand, run the skill again, or tell the agent to switch the process.

## Process

- **Process**: {light or full}

Light: proposed defaults in one bundle, questions only for real trade-offs, decisions and the build checklist in `docs/spec.md`, no glossary or ADR files. Full: a thorough interview, `GLOSSARY.md`, ADRs and the issue tracker.

## Project

- **Template**: {template id} ({digital or analog}), PDK {pdk}. Source: `tt_status` and `.tapeloop/project.json`; if they disagree with this file, they win.
- **Target shuttle**: {shuttle}, the shuttle the template's GitHub Actions build for.
- **Tile budget**: at most {tiles}. Current size in `info.yaml`: {current tiles}. Valid sizes for this template: {list from the info.yaml comment}.

## Issue tracker

{Light: "None. The build checklist lives in docs/spec.md." Full: the section from issue-tracker-github.md or issue-tracker-local.md.}

## Documents

- **Specification**: `docs/spec.md`. Fixed: the spec stage reads it, and `/to-spec` writes it. In light process it also holds the decisions and assumptions and the build checklist.
- **Datasheet**: `docs/info.md`. Fixed: Tiny Tapeout's docs check reads it.
- **Glossary**: {full: `GLOSSARY.md`; light: none}.
- **ADRs**: {full: `docs/adr/`, numbered `0001-slug.md` upwards; light: none}.

In full process, read the glossary and the ADRs that touch the area you work in before exploring the design, and use the glossary's terms in everything you write. If what you are about to write contradicts an ADR, say so instead of overriding it: "Contradicts ADR-0003 (8 MHz clock), but worth reopening because…"
