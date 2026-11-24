---
name: wizard
description: "Write an interactive bash script that walks a person through steps only they can do: installing a chip tool TapeLoop never installs (Magic, KLayout, xschem, ngspice, netgen, Docker, Icarus Verilog), or bringing a design up on the demo board. It shows commands and never runs installs. Use when the next step needs a person's hands or eyes; never for steps the agent can do itself."
license: MIT
metadata:
  upstream-repository: https://github.com/mattpocock/skills
  upstream-skill: wizard
  upstream-commit: abeeaf95660ba9e8b7c753eb38f441ca707a8823
---

# Wizard

A **wizard** is a bash script that walks a person, stage by stage, through a procedure only they can do: installing a tool on their own machine, setting up the demo board, checking what the chip's pins do on the bench. It says exactly what to do, opens each page, shows each command to run in another terminal, records what the person sees, and shows how many stages are left.

TapeLoop detects chip tools and never installs them, and nothing it runs installs software or uses `sudo`. A wizard keeps that: it **shows** install commands for the person to run, and only runs read-only checks (`command -v`, a version flag).

The behaviour is already written in [template.sh](template.sh): progress, pauses, confirmations, opening pages, showing commands, checking tools and recording answers in a results file. **Your job is to scope the procedure and write its stages.** The library above the `STAGES` marker is the same in every wizard; leave it as it is.

## 1. Scope the procedure

Call `tt_status`, then read what the project already says, rather than asking:

- **Tool setup**: which tool the failing or next stage needs (the tool's own summary names what is missing), the template's kind, and the machine (`uname -s`, `uname -m`, and which package manager is on `PATH`).
- **Bench bring-up**: `info.yaml` (`clock_hz`, the pinout and its labels), the spec's Pinout and Interface, and what the user wants to see work.

Every instruction comes from a source fetched in this session: the tool's own installation page, tinytapeout.com's guides, the demo board's documentation. Use the research skill (`skill:research`) for any you do not have. Where no source gives a step, ask the user with the `question` tool or leave the stage out: never invent a menu path or a command.

List the stages and what each records in your reply, and go on to write the wizard: it is a file in the temporary directory, and the user can ask for changes after reading it.

**Done when** every stage is named in order, each has its source, and for each recorded value you know what the person reads it from.

## 2. Map each stage

For each stage, the exact path a person follows: the page to open, the command to copy, what to look at, which value to record. Bench example: "open the Commander app, select the project, set the clock to `clock_hz`, set `ui[0]` high, record whether the LED on `uo[0]` lights".

## 3. Write the wizard

Copy `template.sh` to `tapeloop-wizard-<name>.sh` in the temporary directory (or to `scripts/` in the project when the user wants to keep it). Write the temporary directory as the literal path `echo "$TMPDIR"` prints, never as `$TMPDIR` or `${TMPDIR:-/tmp}` in the command: TapeLoop's guard cannot tell where a shell expansion points, so it would ask about a write outside the project. Replace the example with one `stage` per step, in order, using the helpers: `stage`, `say`, `step`, `note`, `source_url`, `open_url`, `show_cmd`, `pause`, `confirm`, `ask`, `check_tool`, `later`, `record`. Set `TOTAL_STAGES` to the number of stages, and `RESULTS_FILE` to `$TMPDIR/tapeloop-wizard-<name>.txt`.

Keep one task per stage, so nothing the person needs scrolls away. Open the page before asking for what it shows. Follow every `show_cmd` with `pause` and a `check_tool` for what it installed.

## 4. Check and hand over

- `bash -n <script>`; `shellcheck <script>` if it is installed.
- `chmod +x <script>`.
- Do not run it yourself: it waits for a person at every stage. Read it through instead: every value from step 1 is recorded, every command comes with its source.
- Tell the user to run it in a separate terminal (`bash <script>`) and to say when it has finished. Then read the results file, and run the tool that needed the step: it checks its tools first.

A wizard that worked on the bench shows what one person saw on one board, not that the design meets its spec.
