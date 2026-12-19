# Changelog

TapeLoop's releases. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/). `scripts/release.ts` moves the "Unreleased" section under the new version when a release is prepared.

## Unreleased

## 0.2.2 - 2026-12-19

**Package metadata update** (2026-12-19)

- Updated the published npm package description to "A terminal-based chip design agent for Tiny Tapeout."

## 0.2.1 - 2026-12-19

**Windows runtime fixes and 3-platform CI stabilization** (2026-12-19)

- Windows path resolution (`location.ts`): allow uppercase Windows 8.3 short parent directories (such as `C:\Users\RUNNER~1\...`) while continuing to reject stray `~` characters in user-typed names.
- Windows project creation (`create.ts`): handle `renameSync()` into an existing empty directory on Windows without `EPERM`, with best-effort restore if the rename fails.
- Windows shell guard (`guard/shell.ts`): preserve backslashes inside unquoted Windows drive (`C:\...`) and UNC (`\\...`) paths during command tokenization so path-based guard rules evaluate Windows paths accurately.
- Cross-platform path consistency (`customize.ts`, `eda/analog.ts`, `view-chip-command.ts`, `move-tools.ts`): normalize returned project-relative paths, SPICE `.lib` model includes, Magic file listings, and `~` shortened move messages to POSIX `/` separators.
- CI and test harness: verified green CI across Linux, macOS, and Windows with 25-minute job timeouts, `file://` ESM loader URLs on Windows, and fast-failing PTY teardown.

## 0.2.0 - 2026-12-19

**Upstream re-pins, security and reliability audit, cross-platform hardening, and docs refresh** (2026-12-19)

- Upstream pins updated (issue #23): `ihp` re-pinned to `ttihp27a` (LibreLane `3.1.0rc1`, shuttle open until 2027-03-08), `sky` re-pinned to `ttsky27a` (LibreLane `3.0.17`, updated `config.json` key mapping), precheck re-pinned to `tt-support-tools` `a329b99e`, LiteParse bumped to `2.26.0`, and `mattpocock/skills` bumped to `349eb107`.
- Security and guard hardening: case-insensitive secret environment variable stripping in `childEnv()`, `toolEnv()`, and direct tool spawns; `file://` URI and Unicode-space path normalization in the edit/write guard; shell guard hardening for locale quoting, nested command substitutions, `env -S`/`-C`, `time`, and `bash -c`/`<<<`; strict cell-name and project-root containment checks in analog and art tools; SSRF IP/DNS validation across manual redirect hops in `fetch.ts`; path-traversal checks and public-repository-only enforcement in `githubFile()`, plus `--` option termination in GitHub search.
- Concurrency, state, art, and CI reliability fixes: atomic stale-lock recovery and ownership tokens for `.tapeloop/state.lock` and research file locks; dead-PID credit reservation reclamation; rollback on `applyPlan()` errors; fixed `E`/`W`/`FE`/`FW` DEF pin orientation transforms and off-screen outline border artifacts in `/chip-art`; fixed `awaitedRecovery` attempt tracking in CI recovery; added explicit timeouts and abort cleanup across `gh`, Docker, and fetch calls; replaced `Type.Intersect` in `tt_decisions` schema for broader model compatibility.
- Cross-platform macOS, Linux, and Windows hardening: Windows drive/UNC path handling in the guard and location resolver, CRLF line-ending normalization in project fingerprints and parsers, Windows Docker bind-mount translation (`dockerMountSpec` / `dockerContainerPath`), Windows `.cmd`/`.exe` wrapper handling, `SIGINT` exit handling, `keyFileExposure` platform handling, and macOS/Windows CI workflow jobs.
- Documentation: rewrote `README.md` with step-by-step macOS, Linux, and Windows installation instructions, Ghostty as the preferred terminal, and a copy-pasteable Quick Start; consolidated agent instructions from `CLAUDE.md` into `AGENTS.md`.

**The document parser: LiteParse 2.22.0 and LibreOffice 26.8.3** (ADR 0014, Amendments, 2026-12-05)

- The parser image now has LiteParse 2.22.0 and Debian's security update of LibreOffice (`4:26.8.3.1-0+deb13u1`, DSA-6675-1: among its fixes, linked content a document loaded before asking and a local file read through a data pilot). Every fixture reads exactly as before. TapeLoop offers the new image (about 945 MB) the next time a document needs parsing; the old image stays in Docker until you remove it with `docker image rm tapeloop-parser:48276f38b2b8`.

**Chip art: the real check runs precheck's two new checks** (ADR 0013 and ADR 0005, Amendments, 2026-12-05)

- `/chip-art`'s real check and `tt_art` now also run the two checks Tiny Tapeout's precheck gained: Magic reading the art's LEF (SkyWater 130 and GlobalFoundries 180; on analog, Magic first writes the art's LEF as your export does) and the foundry's extra "Special CL" rules (SkyWater 130). Each finding is named as CI's precheck names its check, and the result line says which checks failed.
- On the analog template, a "Magic LEF read" or "Special CL check" failure in CI's precheck now fails the drc stage too, as Magic DRC and KLayout FEOL and BEOL already did.

**Fixes from the review of the audit** (ADR 0013, ADR 0007 and ADR 0014, Amendments, 2026-12-03)

- Chip art: art whose box reaches into the pin band (white rows at the top of the picture) now gets an obstruction over every square. Before, the squares under each top pin had none, the router brought wiring down onto them, and the harden failed Magic DRC on every digital template. Art you applied before keeps its files until you apply again; Details says when today's TapeLoop would write a different LEF.
- The guard now asks before `1>&file` writes outside the project, as it does for `>&file`, and before deleting a symbolic link that sits outside the project, even when the link points into it. A shell path such as `link/../file` is judged where the system puts it, beside the link's target.

**Chip art: one steady frame, and fast** (ADR 0013, ADR 0006 and ADR 0012, Amendments, 2026-12-02)

- `/chip-art` keeps one frame on every step: the picture in its box, the settings beside it, the help for the chosen setting under a rule at the column's foot, a caption under the picture, two status lines and the keys. Nothing moves between steps. Labels are on the left and values line up on the right; the chosen row is a full-width bar with ‹ › around its value. The title's right side always says the PDK and layer.
- Enter always goes to the next step (on an action, it does it), Esc goes back, `?` is help on every step, and Tab moves between the picture and the settings on Style and Place. The letter shortcuts still work and are listed in the help.
- Style shows the four previews two by two, each named right under it, the chosen one in a bright frame; the settings describe only the chosen style. Adjust shows your picture and the squares side by side at the same size. Place opens with the arrows moving the art. Apply is a summary with one action, Write the art, which says why and where to go back when the art cannot be written.
- Metal is drawn the same way on every step: dark on a light ground by default, with the layout faint behind the art on Place and Apply; bright on dark is the other setting. The art's edges are smooth at any size, and it stays clearly visible on every PDK.
- Faster: every key answers at once; the squares and pictures are made in the background; held keys never pile up; going back to a step shows its pictures again without sending them; in Ghostty, moving the art moves only the art, never the picture behind it. The four style previews are worked out once, while you are still on the picture.
- The art always starts inside the free space, and a placement problem is said in two whole sentences: what is wrong, and which way to move it.
- `TAPELOOP_ART_TIMING=<file>` writes how long each interaction took (docs/troubleshooting.md).

**Chip art in five steps, one set of styles, and the picture as it will look** (ADR 0013 and ADR 0006, Amendments, 2026-12-01)

- `/chip-art` now goes Picture › Style › Adjust › Place › Apply, with a bar showing where you are. Each step shows the picture and a list of its settings, each with a plain label and its value: ↑↓ choose a setting, ←→ change it, type a number, Enter goes on, Esc goes back, and going back loses nothing. You can do everything with the arrow keys, Enter and Esc; the hints say only choose, change, next, back, help and close. The letter shortcuts still work and `?` lists each one beside the setting it changes.
- The Style step shows your picture in all four styles side by side at the current size: **Brightness**, **Colour counts as dark**, **Outline** and **Shaded (clustered dots)**, each with Good, Fair or Poor and the suggested one marked. These names are the same in the panel, the documents and `tt_art`, and the style you choose writes exactly the squares its preview shows. One row saves a comparison sheet of all four, as a page in `.tapeloop/art/sheets/`.
- The picture and the previews draw metal dark on a light ground, like your picture beside them, instead of a negative; Adjust can switch to bright on dark, and the title always says which colour is metal. Enlarged squares get whole screen pixels and shrunk ones are averaged, so shaded art shows tones instead of moiré.
- In Place, the arrows move the art straight away; Enter opens its settings (size, angle, mirror, fit with what each fit's power lines clear, exact position, view) and Esc goes back to moving. The screen always says which.
- Apply shows the art, the files and the changes, asks about keeping a copy, and writes on one Enter.
- Under the picture there are now two lines: whether the art fits and passes the checks (or the one thing to fix), and Good, Fair or Poor with the reason and a suggestion. The figures moved to Details in the information view (`i`). No line is cut off with "…".
- Art you applied before keeps its files until you apply again; art made with the old dithering says "Shaded (old dithering), as applied", and choosing a style gives today's method.

**Prior designs' real figures** (ADR 0014, Amendments, 2026-11-30, prior-design figures)

- Research now gives each prior Tiny Tapeout design's logic cells, utilisation, tile size and timing at its own clock, read from Tiny Tapeout's shuttle repository at a recorded commit: the figures of the harden that went on the chip, and its final layout measured with the KLayout TapeLoop already uses for `/view-chip` as a cross-check (or for the figures when a project has no published stats). Logic cells leave out fill, decap, tap, endcap and antenna cells; utilisation is logic area over core area; a layout gives no timing. Measured this way, TapeLoop's own hardens on all three PDKs and published designs on all three agree with the harden's figures exactly.
- The prior-designs table has columns for the PDK, the tile size, logic cells, utilisation, timing and where each figure came from: published in the shuttle repository's stats, measured from the published layout, hardened locally, or a published claim. A design on another PDK says its figures are not directly comparable. "Not published" is allowed only after both the stats and the layout were checked.
- `/harden-prior owner/repo@commit` hardens a prior design with your project's own template, flow and PDK for a like-for-like comparison, after one confirmation showing the design, commit, licence, time and download. Only public repositories; only the design's Verilog, top module, tile size and two numbers of its config are used, never its scripts, Makefiles or tests. A report with prior designs ends with one line offering it.

**Deep research that does not stop early, and lists every source** (ADR 0014, Amendments, 2026-11-30, follow-ups)

- After each round of a Deep run, a separate reviewer that has not seen the research reads the draft report against its required parts and the decisions from the grilling, and lists what is missing or thin. A required part that is empty or mostly empty, such as a comparison of earlier designs without cell counts or utilisation, counts as a gap on its own. While gaps that matter remain, another round runs, aimed at them, as long as rounds and credits remain. A gap public sources cannot close is written up as "Not published": what was tried, why it failed, and where else the figures could come from.
- The report's Method says why the run stopped, how many credits were left and what the reviewer said at the end. Its Sources list every source the run read, grouped by sub-question, each with the date read.
- The Tiny Tapeout project search covers every shuttle and PDK, your PDK first, with each result's PDK beside it.
- A "page not found" page, a site's index page and a CI page whose logs expired or need a sign-in are reported as not read and never count as sources; a missing page or expired logs cost the researcher no step.
- Tests: terminal tests wait for a frame to finish drawing before reading it, so they no longer fail under load; tests that read Tiny Tapeout's and GitHub's sites retry with patience and skip with the reason when a site is down; the release workflow retries a test that failed only under load.

**Grilling until everything is settled, and deep research by default** (ADR 0014 and ADR 0008, Amendments, 2026-11-30)

- `/grill-with-docs` first maps every decision the spec will need, by topic (purpose, pins, behaviour, clock and reset, speed, area, testing, the demo board, risks, scope). What your project or Tiny Tapeout's documents already answer is put to you once per topic ("I will assume these; say if any is wrong"); what needs your judgment is asked one at a time, with the options and what each costs. An answer that opens a new decision, or conflicts with an earlier one, is asked next. Every question shows where you are ("Topic 3 of 8, 2 decisions left here") and lets you say "Not sure: research it first" or "That's enough": TapeLoop then decides the rest and marks each one assumed, not agreed. It ends with what was agreed, what was assumed and the open questions handed to research. The same in light and full process.
- The research dialog offers **Deep** (selected), **Standard** and **Quick**, each with its time, its credits and your balance; when the balance cannot cover Deep it says so and selects the deepest one it can. Each has its own credit cap: 300, 150 and 75.
- A Deep run starts from the grilling's open questions and assumptions, runs five to eight tracks, then up to two more rounds aimed at the gaps and contradictions it found, and stops when nothing a decision depends on is left, the budget ends, or after three rounds. It aims to read 30 distinct sources, wants two independent sources for every finding a decision rests on, re-checks every figure the spec will depend on, and writes a thorough report: prior designs compared in a table, the options with what each costs and a recommendation, the requirements checklist, limits, how to test it, pitfalls, risks, open questions and the method. A line below the editor shows the round, sources read and credits; `/stop-research` keeps what was verified. Later skills still read only the brief.
- Prior-art searches can cover every Tiny Tapeout shuttle (`tinytapeout-all`), not only your PDK's, and a page Firecrawl answers with an error (a 404) is reported as not read instead of being read as content.

**Smaller squares for silicon art** (ADR 0013, Amendments, 2026-11-30, smaller squares)

- `/chip-art` now uses the smallest squares the rules allow: 0.30 µm on sky130A and SKY analog, 0.24 µm on IHP and 0.28 µm on GF, 1.8 to 6.3 times as many squares in the same space, so small art and fine lines keep their detail. At that size a lone square is smaller than the rules' minimum area, so a clean-up grows or removes shapes and holes that are too small and opens holes in large solid areas; the line under the picture counts the squares it changed. Every case was checked by CI's own precheck rules, hardens, gate-level tests and CI runs on each template.
- `z` switches between the smallest square and the whole square (0.49, 0.6 and 0.38 µm), where every square is legal on its own and nothing is cleaned up. Art you applied before keeps its square and its files exactly; `/chip-art` says once that `z` tries the smaller squares.
- Pixel art starts at one square a pixel when the drawing is already legal there, and otherwise at two, saying how many pixels one would change; at one, the clean-up's additions are drawn orange and its removals red.
- Shaded pictures use clustered dots, which keep more of the picture's tones after the clean-up than the dithering before (97.8% against 90.3% on average).
- A row under the picture says how many screen pixels a square gets, and when that is too few to judge the art, points to the picture view and zoom. The layout under the art is dimmed a little more (to 20%), so the finer art stays the clearest thing on screen on every PDK.
- The real check, the simulation container and the renderer work with a toolchain reached through a link (for example moved to another disk).

**Silicon art you can see, and better small art** (ADR 0013 and ADR 0012, Amendments, 2026-11-30)

- In `/chip-art` the art is now TapeLoop's own drawing over the layout: solid white over the layout dimmed, the clearest thing on screen on every PDK; `v` shows it over the layout as drawn or alone, `b` the picture beside its squares. It looks the same while you move it and after.
- The conversion starts from what the picture is (a drawing, a coloured drawing, a photograph or pixel art) and offers four styles (`t`): brightness, colour counts as dark, outline and shaded. Keep lines (`k`) keeps strokes narrower than a square one square wide, and `(` `)` make them thinner or thicker. The starting cut-off is chosen from the picture.
- Pixel art goes on one pixel per square (or whole multiples), turned by quarter turns and mirrored; squares added where pixels met only at a corner are shown and counted. `w` saves a blank sheet one pixel per square of the space, with the power lines left transparent, to draw on; `W` saves the art one pixel per square to touch up. Both go back exactly where they came from.
- The art starts on the whole free space. After every change the panel says whether the placement is okay and, if not, which way to go; what of the picture survived; and how much the power lines clear, with `g` to move to where they clear least.
- Holes in solid areas are opened only as close as the rules need (proven by hardens, gate-level tests and prechecks on sky130A, gf180mcuD and SKY analog).
- The check image is offered when the first real check is needed, and `R` offers it again after a no. The copy of your picture is asked about when you apply, after you see the art. After applying, TapeLoop can save its own picture of the art on your layout into `docs/`, and says once that CI's picture will not show the art.
- `s` saves exactly what is on screen; `i` shows how long the last key took to reach the screen; a narrow key line ends with `?`, which lists every key. `/view-chip` offers the art view with `v` when the project has art, and its layer list has `o` (only this layer) and `h` (hide all).

**Deep research** (ADR 0014, 2026-11-29)

- After `/grill-with-docs`, TapeLoop researches the design just agreed: it plans two to five non-overlapping questions (prior art, architecture, standards, limits, verification, pitfalls), shows them in one dialog (go, edit the list, or skip) with the credits it may cost, sends researcher sub-agents to gather from primary sources, checks the numbers the spec will rest on, and writes `docs/research.md` with a one-page brief. `/skill:deep-research <question>` works at any time and adds a dated section.
- If research contradicts something you agreed, you are asked before the spec is written; research never changes an agreed value on its own. `/to-spec` cites the research and lists what is unresolved as open questions; the later skills read the brief when it helps. Research is advisory: `tt_status` and the dashboard show it as done, none, or older than the spec, and nothing waits on it.
- New tools: `tt_web_search` (Tiny Tapeout's project index, GitHub and arXiv for free; the web through Firecrawl with your key) and `tt_web_read` (pages through Firecrawl with a key, directly without one; documents downloaded directly and parsed on your machine a few pages at a time).
- Documents (PDF, Word, Excel, PowerPoint, OpenDocument, RTF, CSV, TSV and Apple iWork files) are parsed by LiteParse in a container with no network, offered the first time a document needs it (about 945 MB). Text read by OCR is marked; macros never run; protected files are reported, never guessed.
- `tapeloop web-key` sets your Firecrawl key with hidden input; it is never shown, logged, written into a project or given to the model. Each research run stops at a credit cap (150 by default); TapeLoop stays inside the free plan's limits and never buys credits. `/stop-research` ends the gathering and keeps what was verified. `tapeloop doctor` shows whether a key is set and your balance.
- The skill is adapted from google-gemini/demolab's `deep-research` under the Apache License 2.0 (NOTICE).
- The spec cites the research finding beside each decision that rests on it (and says when the figure is a claim or read by OCR); `tt_status` counts the citations and names any to fix.
- An address that serves a document without saying so in its name is recognised from its headers before Firecrawl is asked, so Firecrawl never parses a datasheet; a PDF that still comes back through Firecrawl arrives unparsed for one flat credit and is read on your machine.
- Each researcher's track has 12 steps (`research.trackSteps`), spent first on what a spec decision depends on; a textbook fact gets one primary source and one step. After the tracks, one follow-up pass with its own 6 steps in all (`research.followupSteps`) goes to the unresolved items a decision depends on, most important first, and the report says what it tried and settled. The plan dialog and the report list the angles not researched, each with its reason.
- The Firecrawl key has its own file, `~/.tapeloop/secrets/firecrawl-api-key`, readable by you only in a directory closed to others; `tapeloop web-key` writes it there. A key you set before, in `~/.tapeloop/tapeloop.json`, is moved there when TapeLoop starts, with your other settings and the file's permissions kept. TapeLoop's agent is blocked from reading, copying or naming that file by any of its tools, with no dialog that could allow it; docs/security.md says what that can and cannot stop. `FIRECRAWL_API_KEY` still works, and TapeLoop no longer passes it on to the programs it starts.

**Silicon art** (ADR 0013, 2026-11-27)

- `/chip-art` puts a picture on the chip: drop a PNG, JPEG or BMP onto the terminal, set the cut-off, black or white as metal and dithering, then move, resize and turn the art over the real layout, with the power stripes drawn. The squares are legal by construction on each template's PDK (met4 on sky130A, Metal4 on ihp-sg13cmos5l and gf180mcuD), and the picture is cleared around the power stripes so they are never cut.
- A real check runs CI precheck's own Magic and KLayout rules on the art once it stops moving, in an optional image built from tt-support-tools' own precheck environment (about 1.5 GB, offered once with its size). Without it, the art is still checked instantly, and the harden and CI judge it.
- Applying shows one diff and writes the art's GDS, LEF and gate-level blackbox, with marked edits to `src/config.json`, `src/project.v` and `test/Makefile` (or, on analog, the art cell and one `use` block in the top cell, with an offer to export). Nothing is committed; `x` removes exactly what was added. TapeLoop's method differs from Tiny Tapeout's guide in four ways, each needed for a design with logic; the panel's information view says how.
- `tt_status`, the dashboard and the new `tt_art` tool say whether the art has been hardened since; the agent can read the art and run its check, never place it. The harden, area-fit and precheck skills mention it.
- `doctor --check-pins` and the weekly report follow the check image's pins and Pillow, which reads the pictures (in `~/.tapeloop/toolchain`, after showing the command).

**Plan pins later** (ADR 0002 and ADR 0003, Amendments, 2026-11-27)

- The new-project form's Pins step is now a choice: "Plan pins later", the default, or "Name pins now", which shows the pin field as before. `tapeloop new`, print, JSON and the RPC wizard no longer need `--pins`; leaving it out plans them later. With `--pins`, nothing changes.
- Planned later, TapeLoop writes no pin name into `info.yaml`. Tiny Tapeout's check rejects a project with no pin named, so the info stage shows as in progress with "Pins not named yet" and what to do; the project card's next step says to plan the pins, and readiness lists the stage as a blocker.
- `/to-spec` and the pin-planning skill name the pins without being asked (in light process with no extra question) and write them with the new `tt_pins` tool, which goes through the project model; `/ask-tapeloop` routes help with pins to pin-planning. `/pins` says when no pin is named, and saving there passes the stage.
- The agent hears about the missing names in a few words each turn, and after an edit once per session, not after every edit. `/ship` warns before a push that the template's docs job will fail while no pin is named, and lets you stop or go on.
- The footer and dashboard no longer call a check stage in progress "running".

**Workshop shuttles** (ADR 0011 and ADR 0002, Amendments, 2026-11-27)

- Each template's card lists every shuttle tinytapeout.com/chips shows as open for its PDK, most useful for a newcomer first: tiles anyone can still get, then reserved shuttles (for whom, and when unused tiles are released, in your time), then those with no tiles available. "Full" now means every tile is taken (in submitted designs or already paid for); a reserved shuttle is called reserved, never full or closed. A shuttle Tiny Tapeout's API lists but the chips page does not is never offered.
- The new-project form asks which shuttle you are aiming for (or "Decide later") and whether you already have a tile, through a workshop coupon or a prepurchase, with an information view on both steps. The answers are recorded in `.tapeloop/project.json` as your intention; no template file changes. `--shuttle` and `--tile` do the same as flags.
- With a tile, TapeLoop no longer warns about tiles left: the project card says "Shuttle ttgf26d · workshop tile · closes in …". Without one, a reserved shuttle's release time is said calmly. The per-template warning lines when the form opens are gone.
- `/shuttle` sets the shuttle and tile in an existing project, and the agent records what you say with `tt_shuttle_choice`. A project with nothing recorded works as before, with the template's own shuttle.
- The weekly upstream report lists shuttles the API has that the chips page does not, and a change in the API's fields, under "Information only".

## 0.1.0 - 2026-11-27

The first release: `tapeloop`, a chip design agent for Tiny Tapeout in your terminal, built on Pi (`@earendil-works/pi-coding-agent` 1.6.1, pinned exactly). It takes a design from an idea to readiness for a shuttle. It never submits one: you do that on tinytapeout.com.

**Projects**

- Four Tiny Tapeout templates: sky, gf and ihp (digital Verilog) and sky-analog. Each is fetched at a pinned commit, and TapeLoop warns when a template, its shuttle or the tools have moved upstream.
- `tapeloop new` (or `/new-project` inside TapeLoop) asks for everything in one form: the template, then title, author, description, tile size, top module, pin labels, the directory and, if you want one, a GitHub repository, one step at a time in a panel that stays in place. Shift+Tab goes back a step. On the pins step, F1 (or i while the field is empty) explains the pins in plain words, with Tiny Tapeout's own figures for your template and where each comes from; `/pins` shows the same.
- The top module name is suggested as `tt_um_<your GitHub username>_<title>` when TapeLoop can find your username, and you can change it.
- When the project is created, TapeLoop opens it in the same window, ready to work. `--no-open` creates it without opening it. With every answer given as a flag, or outside a terminal, `tapeloop new` creates the project and exits.
- Create a local project, or a GitHub repository too (empty by default; `--github-template` uses GitHub's template mode). Nothing is pushed until you confirm.

**Working with the agent**

- 39 skills, each with a short command: 27 ported from mattpocock/skills and rewritten for chip design, and 12 written for TapeLoop. Start with `/grill-with-docs`, `/to-spec` and `/implement`, or ask `/ask-tapeloop` what to do next.
- A light process (the default: sensible defaults proposed in one bundle, decisions kept in `docs/spec.md`) or a full one (glossary, ADRs, issues).
- Sub-agents for building in a separate worktree, review, design alternatives and research. At most two run at once by default; Esc stops them.
- The guard, a safety net and not a security boundary: it asks before commits (showing the files), pushes, history rewrites, package installs and writes outside the project, and protects the template's fixed files and TapeLoop's evidence. `docs/security.md` says what it cannot stop.

**Chip tools**

- Harden, lint, a synthesis area estimate, RTL and gate-level tests, render, view, the docs check and waveforms for the digital templates; for analog, Magic DRC, netgen LVS, the export check and ngspice simulation judged against the limits in your spec.
- They run in `~/.tapeloop/toolchain` and in pinned containers, never install anything on your system, and show every download or build command before it runs. Each run keeps its full log in `.tapeloop/runs/`.
- The template's own GitHub Actions: status, watch, logs, artifacts, setup, and recovery from the known viewer failures, with `/ship` to push after you confirm and `/ci-setup`.
- Each stage shows its latest local and CI result side by side, with evidence. A result goes stale when the files it checked change, and a pass from one place never hides a failure from the other. Ask "is it ready?" for the verdict.

**The screen**

- A banner with the project card and the main commands, then a flow rail above the input box with one mark per stage, a footer with the current stage, the last harden and CI, and a one-line header with the project's title, top module, PDK and tiles that stays once the conversation scrolls. Outside a project there is no header.
- What the agent does between its sentences (commands, reads, edits, skills, chip tools) is folded into one dim line per group, such as `+ 1 command, 1 edit, 2 tools`, with failures marked. Click the line to see one row per step (the file read, the command and its exit code, the lines changed, the chip tool's result), and click a row to see that step's full output. Each group and each step opens on its own. Without a mouse, `/open-activity` opens every group, `/open-activity all` every step's output too, and `/close-activity` closes everything. `"ui": { "activity": "full" }` in `~/.tapeloop/tapeloop.json` always shows everything.
- `/dash` (or F2) for every stage and its evidence. Dialogs, questions and the form sit on one kind of panel, and every box has the same border (rounded corners by default; `"ui": { "corners": "square" }`).
- Pi's list of loaded extensions and skills is no longer printed at startup; `/tapeloop` shows what loaded.
- Leaving with `/quit`, Ctrl+D or Ctrl+C twice puts the terminal back as it was, with a note on how to resume the conversation. `"ui": { "exit": "keep" }` keeps the conversation on screen instead.
- Light and dark themes, used unless you picked another.

**Shuttle dates, read live**

- When TapeLoop starts it reads each template's shuttle from Tiny Tapeout in the background: open, closed or not open yet, when it closes, in your own time zone with UTC beside it ("closes in 4 days, Tuesday 1 December, 04:00 SGT (30 November, 20:00 UTC)"), and the tiles left. A full shuttle is said first ("Shuttle ttsky26d is full (closes 1 December)") and warned about before you create a project, like a closed one; a later shuttle on the same PDK that is open with tiles is named on the next line. The template step of the new-project form, the project card, `tt_status` and readiness show it, and the screen updates in place when the answer arrives; startup never waits for it.
- It also says when a template has moved past the version this TapeLoop was tested with (new projects still use the tested version), and, once TapeLoop is on npm, when a newer TapeLoop is out, with the command to update.
- One line, once per session, when it matters: your project's shuttle has closed, or a template's shuttle has closed before you create a project from it.
- Offline it shows the last values it read, with their date ("as of 27 November"). It contacts tinytapeout.com, github.com and the npm registry, sends nothing about you or your project, and is not telemetry. `--no-startup-checks` or `"startupChecks": false` in `~/.tapeloop/tapeloop.json` turns it off.

**Commands outside a session**

- `tapeloop doctor` checks git, gh, Docker, Python, the tool environment, the PDK and the containers, and offers each fix with its commands. `tapeloop doctor --check-pins` compares the pins with upstream.
- `tapeloop --version`. `tapeloop update` deliberately does not update TapeLoop or Pi: install a new release with npm instead.

**Notes**

- The first gate-level test builds the simulation image with Icarus Verilog 13.0 from source (about 4 minutes, 825 MB), after asking.
- When Colima is restarted, Docker's context may be left on `default`; `/doctor` offers `docker context use colima`.
- If you started an earlier development build from your home directory, TapeLoop's old tool directory `~/.tapeloop/tools` is moved to `~/.tapeloop/toolchain` on the next start, when it holds only TapeLoop's files and nothing is using it.
- Clicks on the activity view need Pi's fullscreen mode (the default) and a terminal that reports mouse clicks. The screen has been checked by hand in Ghostty; Terminal.app and iTerm2 have not been checked yet.
- The ihp template is pinned at its 2026-11-25 commit, which gives five settings in `src/config.json` LibreLane's current names. The guard protects those settings under both the old and the new names, so a project made from the template's earlier commit stays protected.
- `docs/unverified.md` lists the paths that have not yet run with the real tool, chiefly xschem and the analog steps that need a drawn layout.
