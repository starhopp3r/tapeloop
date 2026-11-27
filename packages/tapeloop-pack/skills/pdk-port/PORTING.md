# What differs between the digital templates

Read 2026-11-25 (ihp's `src/config.json` again on 2026-11-27). tt-support-tools at `7d2d2ef5261eb1df16d0bc342834d48a8a276881` (`tech.py`); the templates at TapeLoop's pinned commits. Read the two projects' own files for the current values: this list says where to look, not what to copy.

| | sky | ihp | gf |
|---|---|---|---|
| PDK (`gds.yaml`) | sky130A | ihp-sg13cmos5l | gf180mcuD |
| Standard-cell names (`tech.py`) | `sky130_<lib>__<cell>_<drive>`; the templates use `sky130_fd_sc_hd` | `sg13cmos5l_<cell>_<drive>` | `gf180mcu_<lib>__<cell>_<drive>`; `gf180mcu_fd_sc_mcu7t5v0` |
| Gate-level netlist (`tech.py`, the guide) | powered (`pnl`) | unpowered (`nl`): "IHP models don't have power pins" | powered (`pnl`) |
| Top routing layer (`tech.py`) | met4 | Metal4 (TopMetal1 is the chip's power grid) | Metal4 |
| Timing corner (`tech.py`) | `nom_tt_025C_1v80` | `nom_typ_1p20V_25C` | `nom_tt_025C_3v30` |
| `src/config.json` | `FP_PDN_VPITCH` 38.87 | `PDN_VPITCH` 50.0, `PDN_VWIDTH` 2.1; five keys under LibreLane's current names (`IO_PIN_H_LENGTH`, `IO_PIN_V_LENGTH`, `PDN_VPITCH`, `PDN_VWIDTH`, `PDN_MULTILAYER`) where sky and gf keep the deprecated `FP_` names | as sky |
| `test/Makefile` gate-level models, `test/tb.v` power pins | sky130 cells, powered | IHP cells, no power pins | GF cells, powered |
| LibreLane in CI | 3.0.14 | 3.1.0.dev4 | 3.0.14 |
| Tile sizes and dimensions | the `tiles` comment in each template's `info.yaml` | | |

All three set `CLOCK_PERIOD` to 20 ns. GF's flow also sets a 3.3 V supply and its own timing libraries (`tech.py`, `librelane_config`); that lives in tt-support-tools, not the project.

## Why the target's files win

- Tiny Tapeout's FAQ, for a project on the wrong template: "Copy all the files from the correct template into your existing repo - These should replace anything in .github/workflows, .devcontainer and test/Makefile" (https://tinytapeout.com/faq/, "Submission fails asking to reharden the project for the correct PDK"). A new project from the target template already has them.
- The workflows name the shuttle and PDK, `src/config.json` holds PDK-specific power-grid values, and the gate-level test setup follows the PDK's cell models. Carry the user's own values into them, never the files.
- Hand-instantiated standard cells: no cell name appears in two PDKs' patterns, so each must be replaced (an inference from the name patterns; no page states it).

## After a port

- The same top module name may be used on another shuttle; it must be unique on the shuttle it is submitted to (https://tinytapeout.com/specs/analog/).
- Submission refuses a design hardened for another PDK (https://tinytapeout.com/faq/), which a new project from the target template avoids.
- A submitted project can be pointed at the new repository: "Your repo must be based on one of our templates" and needs a passing GDS action and a new revision (https://tinytapeout.com/guides/change-project-repo/).
