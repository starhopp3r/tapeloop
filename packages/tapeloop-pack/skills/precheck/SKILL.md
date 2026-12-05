---
name: precheck
description: "Tiny Tapeout's precheck, which runs only in the template's GitHub Actions: before pushing, say what it will check and which local stage already covers each check; after, read the precheck job's result check by check and explain each failure. Use when every local blocking stage has passed, before or after /ship, or when the precheck job failed."
license: MIT
metadata:
  origin: tapeloop
  upstream-skill: "(none)"
---

# Precheck

Precheck is Tiny Tapeout's last check on the submitted layout: design rules, the pins against the tile's template, layers, names and the power pins. It runs in the template's `gds` workflow, after the GDS is built, on the file Tiny Tapeout will put on the shuttle. TapeLoop does not run it locally; it reads its result from CI.

## 1. Readiness before precheck

1. Call `tt_status`. List every blocking stage that is not passed, with its reason. Precheck reads the layout those stages produced, so a local failure is fixed first.
2. Read `info.yaml` (`top_module`, `tiles`, `analog_pins`, `uses_vapwr`): precheck checks the GDS against them.
3. Read the process as [SETTINGS.md](../setup-tapeloop/SETTINGS.md) says.

## 2. Before the push

When the local stages pass and the commit is not pushed yet, say what precheck will run for this PDK and what already covers each check here, from [CHECKS.md](CHECKS.md):

- **Covered locally**: on digital projects the harden's Magic DRC and LVS; on analog projects `tt_analog_drc` (Magic DRC with the same `drc(full)` style) and `tt_analog_check` (the pins against the template, the power stripes, metal 5, the top cell's name).
- **CI only**: the KLayout decks (FEOL, BEOL, off-grid, zero area, the nwell rules), the boundary and layer checks, cell-name characters, and the analog pin rule.

With silicon art (`tt_status` shows it), `tt_art` with action "check" runs precheck's own Magic and KLayout rules on the art alone (with its Magic LEF read and Special CL check where precheck runs them) when its tools image is installed; it says so when it is not. CI's precheck still checks the whole layout.

The user pushes with `/ship`, which watches the run. This skill does not push.

## 3. Reading the result

1. `tt_ci_status` for the pushed commit: the precheck job's result, recorded as evidence for that commit. It records what it reads.
2. **Passed**: the precheck stage passes on that commit's inputs. On analog projects it also passes drc.
3. **Failed**: `tt_ci_logs` for the precheck job. Its log ends with "Markdown report:" and a table, one row per check: `✅`, or `❌ Fail:` with the reason. Report every row. A failure before the table (no `info.yaml`, or a GDS file named other than `top_module`) has no rows: say that precheck stopped before its checks, and why.
4. For each failed check, give what it checks, the failure text quoted, and the likely cause from [CHECKS.md](CHECKS.md). On analog projects, a failed "Magic DRC", "Magic LEF read", "KLayout FEOL", "KLayout BEOL" or "Special CL check" also fails the drc stage; any other failed check fails only precheck.
5. The fix goes to the stage that made the layout: a harden setting or the RTL on digital projects (`/harden`), the person's layout on analog ones (the analog-layout-review skill, `skill:analog-layout-review`). Ask with the `question` tool before changing anything the user agreed. The full report is also in the job's `precheck_reports` artifact (`tt_ci_artifacts`).

Precheck in CI runs tt-support-tools' current `main`, not a pinned commit, so a check can appear that CHECKS.md does not list: report it from its row as it stands.

**Light**: the result goes in the reply. **Full**: if a ticket tracks the submission, offer to comment with the table; the guard asks before the `gh` write.

## Report

Each precheck row with its result, which local stage covered it, and for each failure its cause and the stage the fix belongs to. A passing precheck says the layout meets Tiny Tapeout's checks, not how the chip will behave in silicon.
