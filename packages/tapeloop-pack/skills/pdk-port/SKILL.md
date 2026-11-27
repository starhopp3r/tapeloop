---
name: pdk-port
description: "Move a digital design to another PDK (SkyWater, IHP or GlobalFoundries): plan it here, create a new project from the target template, then carry the design across and check it there. The original project is never changed."
disable-model-invocation: true
license: MIT
metadata:
  origin: tapeloop
  upstream-skill: "(none)"
---

# PDK port

A Tiny Tapeout project's template fixes its PDK and shuttle, so a port is a new project from the target template with the design carried across; Tiny Tapeout's FAQ gives the same recipe ("Migrate your source files onto the correct project template"). The original project stays as it is: this skill only reads it. TapeLoop writes nothing outside the project it runs in, so the port runs in two places: plan it in the original, carry it in the new one.

Read the settings and the process as [SETTINGS.md](../setup-tapeloop/SETTINGS.md) says. Call `tt_status`. Which part applies:

- In the **original** project: part 1.
- In a **new** project made from the target template (`tt_status` shows its template, the RTL is still the template's, and the user named the original's path): part 2.
- On an analog project: stop. TapeLoop offers one analog template, so there is nothing to port to.

## Part 1: plan, in the original

1. **The target.** If the user did not name one, ask with the `question` tool: the other digital templates, with the shuttle each targets. A shuttle that is not open yet is worth knowing before choosing (the template-select skill, `skill:template-select`, reads the open runs).
2. **What must change**, read from the original's files ([PORTING.md](PORTING.md) lists what differs and why):
   - standard cells instantiated by name in `src/` (search for `sky130_`, `sg13`, `gf180mcu_`): no cell name is shared between PDKs, so each needs a replacement, asked about;
   - values the user changed in `src/config.json` (compare with the original template's file in the project's first commit): carried over by value into the target's own file, never by copying the file;
   - the tile size: `tapeloop new --help` lists each template's tile sizes (from its `info.yaml`) and its shuttle's status as last read; the target's tiles have other dimensions, and `tt_synth` in the new project measures the fit.
3. **The command.** Build the `tapeloop new` command for the user, every flag filled from the original's `info.yaml`: `--template <target>`, `--title`, `--author`, `--description`, `--top-module` (the same name), `--tiles` (the same size if the target offers it, else ask), and `--pins` with every label (left out when the original names none: the new project then plans them later), plus the new directory beside the original. The user runs it: in this session as `! tapeloop new …`, or in a terminal. It creates and commits the new project from the target template at TapeLoop's pinned commit.
4. **Hand over**: tell the user to start TapeLoop in the new directory and type `/pdk-port <path of the original>`. Nothing in the original has changed; say so.

## Part 2: carry, in the new project

1. Read the original's `info.yaml`, `src/`, `test/`, `docs/info.md`, `docs/spec.md` and `src/config.json` by path. Never write there.
2. Carry across, keeping the target template's files wherever the PDK shows through ([PORTING.md](PORTING.md)):
   - `src/`: every file in the original's `source_files`; replace any named standard cell as agreed in part 1.
   - `info.yaml`: `source_files`, `clock_hz`, `discord` and any label not already set; keep the target's tile list.
   - `src/config.json`: the target's file, with only the values the user had changed (`CLOCK_PERIOD`, `PL_TARGET_DENSITY_PCT`, …) set to theirs.
   - `test/`: the original's test modules; in the target's `test/Makefile` and `tb.v`, only the user's changes (`PROJECT_SOURCES`, `COCOTB_TEST_MODULES`, the top module's name). The target's gate-level section and power pins stay as the target has them.
   - `docs/info.md` and `docs/spec.md`, with the PDK, tile size and any area or timing figure updated or marked "not yet hardened on <PDK>".
3. **Check**, in order: `tt_status` (info and rtl pass); `tt_test`, which records rtl-test; `tt_lint`; `tt_synth`, whose share of each tile size says whether the agreed size still fits (load the area-fit skill, `skill:area-fit`, if it does not). Account for every warning as [RESULTS.md](../harden/RESULTS.md) says.
4. Ask with the `question` tool before hardening ("Harden now" recommended when the tests pass; several minutes); then `tt_harden` and `tt_gl_test`, read as RESULTS.md says.
5. Commit the carried files by name with a message naming the original and the target PDK; the guard's dialog is the one confirmation. **Full**: record the port as an ADR first.

## Report

The target template, PDK and shuttle; what was carried and what changed for the PDK; tests, lint, synthesis share and, if run, the harden's numbers; the stages still stale or not run; and that the original project is unchanged.
