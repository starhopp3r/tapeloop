# Troubleshooting

Problems seen in TapeLoop's real runs (the end-to-end test of 2026-11-25, [e2e-report.md](e2e-report.md), and the sessions before it) and what to do about each. Start with `tapeloop doctor` (in a shell) or `/doctor` (in a session): it checks every tool a project needs, says what is wrong, and offers the fix with its exact commands.

## Installing and starting

**`/new-project ~/…` created a directory named `~`.** Fixed: inside the TUI no shell expands `~`, and TapeLoop used to take the path as typed, so `/new-project ~/Desktop/test` made `~/Desktop/test` under the directory TapeLoop was started in. Now a leading `~` or `~/` always means your home directory, also on the command line in quotes (`tapeloop new "~/chip"`), and the "Create this project?" summary shows both, as in `~/Desktop/test → /Users/you/Desktop/test`. If an older version made such a folder, check what is in it before you remove it.

**"…contains $HOME, which only a shell expands" or "…has a ~ after the start".** TapeLoop expands only a leading `~`; it refuses other shell syntax (`$HOME`, `${…}`, `$(…)`, backticks, a `~` later in the path, `~otheruser`) instead of creating a directory with that name. Type the path as the message suggests, for example `~/chip` or the full path.

**"…would be created" or "…is inside the git repository …" without a terminal.** In the TUI TapeLoop asks before it creates missing parent directories or a project inside another git repository. Where it cannot ask (`tapeloop new` with every flag, print and JSON modes) it refuses: create the parents yourself (`mkdir -p …`) or pass `--parents`; choose a directory outside the repository or pass `--inside-repo`.

**"…is your home directory", "…the root of the file system" or "…inside ~/.tapeloop".** A project needs a directory of its own. Give a new one, such as `~/chip`.

**The suggested top module has the wrong GitHub username, or none.** The form suggests `tt_um_<username>_<title>` from the first of: the account gh is logged in to, `github.user` in git's configuration, the owner of the current repository's GitHub remote, and a GitHub noreply address in git's `user.email`; the field's hint names the one it used. Edit the name in the field, or pass `--top-module`. To have another username suggested, log gh in to that account, or, without gh, run `git config --global github.user <username>`. When nothing answers within a few seconds the form suggests `tt_um_<title>` and says that adding your username keeps the name unique.

**After creating a project, TapeLoop opened it: where did my conversation go?** It is saved, in the directory it was held in. When the session had a conversation, TapeLoop asked first and showed the command to come back to it (`tapeloop --session <id>`, run in that directory); `/resume` lists it too. Choose "Stay here" to keep working where you were, or create with `--no-open`.

**After quitting, the shell is still in the old directory.** A program cannot change the directory of the shell that started it, so when TapeLoop opened a project elsewhere your shell is still where you started. The project's path is in the note TapeLoop showed when it opened it ("Opened …"); `cd` there, then run `tapeloop`, or the `tapeloop --session <id>` Pi prints at exit to resume the conversation. Run that command in the project's directory: from any other directory Pi does not resume a session stored for another directory, it offers to fork it into the current one instead.

**"The project is ready in …, and nothing in it changed, but TapeLoop could not open it here".** The project was created and is intact; something stopped TapeLoop from switching to it (another extension cancelled the switch, or the session file for it could not be written). Run the command shown under it, `cd /full/path && tapeloop`. If Pi itself fails while loading the project, TapeLoop exits and prints the same: the project is intact, then the command.

**The session is still in the old directory after `/new-project`.** Only when you chose "Stay here", passed `--no-open`, or used RPC, print or JSON mode, which cannot switch the session under their caller. The success message ends with the command to open the new project: `cd /full/path && tapeloop`.

**The info stage says "Pins not named yet".** The project was created with "Plan pins later" (or `tapeloop new` without `--pins`), so `info.yaml`'s pinout is as the template ships it, and Tiny Tapeout's own check rejects a project with no pin named. Nothing is wrong: ask TapeLoop to plan the pins (`/to-spec` does it with the spec; "help me with the pins" loads the pin-planning skill), or name them yourself in `/pins` and press s. The stage passes as soon as one pin is named. TapeLoop mentions it once per session, not after every edit.

**The docs job failed on GitHub with "Please fill in the 'pinout' section".** The commit was pushed before any pin was named; `/ship` (and `/new-project`'s first push) says so before pushing. Name the pins as above, commit and `/ship` again.

**`tapeloop new` says "git is not installed".** Every project is a git repository. Install git from https://git-scm.com/downloads or your package manager. `tapeloop doctor` checks git anywhere, inside a project or not.

**"Git could not commit (set user.name and user.email with git config)".** The project was created and its files are staged, but git has no identity on this machine. Run `git config --global user.name "…"` and `git config --global user.email "…"`, then commit. If you will push to a public repository, consider GitHub's noreply address for the email.

**"No model is set up yet."** Type `/login` to sign in to a provider or add an API key, then `/model` to pick a model. Outside the TUI, set your provider's API key in the environment; `tapeloop --help` lists the variables.

**`tapeloop update` refuses.** By design: TapeLoop pins its Pi version and ships Pi updates in its own releases, and Pi's self-update would replace TapeLoop with Pi. Update TapeLoop with the package manager you installed it with (`npm install -g tapeloop`). `tapeloop update --extensions`, `update <source>` and `update --models` still reach Pi.

**After TapeLoop exits, the screen is empty except for "To resume this session".** That is the default (`ui.exit` "clear"): in Pi's fullscreen mode TapeLoop runs on the terminal's alternate screen, and on exit the shell's screen comes back as it was. The note appears only when the session has a conversation to resume; `tapeloop --session <id>`, run in the session's directory (the project's, when TapeLoop opened a project), opens it again. To leave the conversation in the terminal to scroll back through, set `"ui": { "exit": "keep" }` in `~/.tapeloop/tapeloop.json`; the input box, footer, rail and any open panel are still removed. A choice of Pi's own `fullscreenExitOutput` setting (in `/settings`) wins over `ui.exit`.

**After exit the conversation is still in the terminal, though `ui.exit` is "clear".** You are using Pi's regular mode (`tuiMode: "regular"` in `/settings`, or `--tui-mode regular`), which writes the session into the terminal's own output instead of the alternate screen. TapeLoop removes the input box, footer and rail, and erases the rest only while all of it is still on screen; what has scrolled into the terminal's scrollback cannot be erased by a program. Fullscreen mode, Pi's default, always exits clean.

**The terminal title stays "tapeloop" after exit.** TapeLoop saves the title when it starts and restores it on exit with the standard title stack (`CSI 22 t` and `CSI 23 t`); terminals without one keep the last title until your shell sets another.

**The terminal is left in a strange state after TapeLoop was killed.** TapeLoop restores the cursor, colours, mouse reporting, bracketed paste, keyboard modes and the title on every exit it can run code for: `/quit`, Ctrl+C, Ctrl+D, closing the terminal (SIGHUP), `kill` (SIGTERM or SIGINT) and a crash, whose error stays on screen. `kill -9` (SIGKILL) stops the process before it can; run `reset` to restore the terminal.

**Which extensions and skills loaded?** TapeLoop does not show Pi's startup listing (`[Context]`, `[Skills]`, `[Extensions]` and the rest). Type `/tapeloop` for the pack version, the extensions that registered a command or tool, and the number of skills; `/tapeloop skills` lists them by name. Problems always show at startup either way: a skill, prompt, extension or theme that fails to load or has a warning gets its own `[Skill warnings]`, `[Extension issues]` or similar block. For the full listing while debugging, set `{ "ui": { "startupListing": true } }` in `~/.tapeloop/tapeloop.json`, start with `tapeloop --verbose`, or set Pi's `quietStartup` yourself (`/settings`); a `quietStartup` you set always wins.

**Started from your home directory, a "tools/ directory contains custom tools" warning and "Press any key to continue".** Fixed: TapeLoop's tool directory used to be `~/.tapeloop/tools`, and started in the home directory the program TapeLoop is built on reads `<here>/.tapeloop/tools` as a folder of old custom tools. It is now `~/.tapeloop/toolchain`. On the first start after updating, TapeLoop moves the old directory there in one step (nothing is copied or downloaded again) and says so. It leaves the directory where it is, and says why, when it holds files TapeLoop did not put there, when `~/.tapeloop/toolchain` already exists, or while a running process (a harden in another terminal) uses it; `tapeloop doctor` then gives the `mv` command. After the move, run `tapeloop doctor` in a project: Python environments record the path they were made in, so their scripts (`pip`, `cocotb-config`, `ciel`) fail until doctor's fix rewrites that path, which it shows first. Projects' `.tapeloop/pdk` links are recreated on the next analog run or doctor. Docker images are unaffected.

**A shuttle line says "as of 25 November".** TapeLoop reads shuttle dates and status from Tiny Tapeout when it starts, in the background (ADR 0011). "as of" means it could not read them just now (offline, a slow or changed source) and is showing the last values it read, or the ones it shipped with. Nothing is wrong with your setup; the line updates by itself the next time a read succeeds. Days left are always counted from today.

**TapeLoop says a template "has a newer version upstream".** The template repository has moved past the commit this TapeLoop was tested with. New projects still use the tested commit; a new TapeLoop release brings the new one once it has been checked. Existing projects are never changed.

**A template card says "No shuttle is open on …".** No shuttle for that PDK is open on tinytapeout.com/chips right now; the card names the next one coming. You can still create the project (the work carries over) and choose "Decide later" on the Shuttle step.

**A shuttle is "reserved for …", or has "no tiles for the public; N held for …".** Some or all of its tiles are held for a group, such as a workshop. If you are at that workshop, it is the right shuttle: on the Shuttle step choose it, and on the Tile step say you have a workshop tile; TapeLoop then never warns you about tiles left. Otherwise, the card says when unused tiles are released, in your time, when Tiny Tapeout gives that. When it gives no time, TapeLoop does not guess: the shuttle's own page (app.tinytapeout.com/shuttles/<id>) lists its reservations. TapeLoop says "full" only when every tile is taken, counting tiles in submitted designs and tiles already paid for; then it is full even when tinytapeout.com/chips still marks it reserved, because nothing is left to release.

**"No tile is available to the public on … now".** Every shuttle open on that PDK is full or holds its tiles for reservations. With a workshop coupon, choose the workshop's shuttle and say you have a workshop tile. Otherwise the line names the next shuttle on the PDK and when Tiny Tapeout expects it; a release time is shown only when Tiny Tapeout publishes one.

**TapeLoop warns about a full or reserved shuttle, but I already have a tile.** Record it: `/shuttle` in the project (or `/shuttle ttgf26d workshop`), or tell the agent and it records it with `tt_shuttle_choice`. The answer goes into `.tapeloop/project.json` (commit it); no template file changes. A project with no answer recorded uses the template's own shuttle, as before.

**A shuttle I expected is not offered.** TapeLoop offers only the shuttles tinytapeout.com/chips shows as open. Tiny Tapeout's shuttle API can list one the chips page does not (ttgf26e on 27 November 2026); TapeLoop does not offer it. Ask Tiny Tapeout, or your workshop assistant, if you were told to use it.

**Does my template's workflow have to name the shuttle I submit to?** Tiny Tapeout's documentation does not say whether the shuttle in a template's workflows (`tt-gds-action@ttgf26c` in `.github/workflows/gds.yaml`) must match the shuttle a project is submitted to. TapeLoop records your choice without changing the workflow. At a workshop, ask your workshop assistant.

**Is my workshop coupon tied to one shuttle?** Yes. Tiny Tapeout's FAQ (https://tinytapeout.com/faq/, "What is a coupon?" and the questions after it) says redeemed items cannot be moved to another shuttle, and a reservation's coupons only work on the shuttle that holds the reservation. Redeem it early, at https://app.tinytapeout.com/redeem or while creating the project, and before the reservation ends: after that the coupon works on that shuttle only while it has free tiles.

**"This project's shuttle … closed on …; it can no longer be submitted."** The project's shuttle (the one you chose, else the template's) has closed. The notice goes on with what is open on the PDK, or the next shuttle and when it is expected; `/shuttle` lists the shuttles still open. The date is in your time zone with Tiny Tapeout's own (UTC) beside it when they differ, so "1 December, 04:00 SGT (30 November, 20:00 UTC)" is the chips page's 30 November.

**Turning off the startup checks.** `tapeloop --no-startup-checks`, or `{ "startupChecks": false }` in `~/.tapeloop/tapeloop.json`. TapeLoop then shows the last values it read, with their date. What it reads and sends is in `docs/security.md`, "What TapeLoop reads from the network at startup".

**Strange colours or box characters in your terminal.** `NO_COLOR=1` turns TapeLoop's colours off and `TAPELOOP_ASCII=1` draws everything in ASCII. If your font draws rounded box corners badly, set `{ "ui": { "corners": "square" } }` in `~/.tapeloop/tapeloop.json`. The UI has been checked by hand in Ghostty, not yet in Terminal.app or iTerm2 ([terminal-checklist.md](terminal-checklist.md)); please report what you see.

## Docker

**"Docker is installed but not running".** Start it: `colima start`, or open Docker Desktop. Doctor offers the command it can find.

**Colima is running but Docker still does not answer.** `colima stop` leaves Docker's current context on `default`, and `colima start` does not set it back. Doctor notices that another context answers and offers `docker context use colima`. (Seen twice in the end-to-end test, finding F2.)

**Tests offered `brew install icarus-verilog` when Docker was only stopped.** Fixed (D5): when Docker is installed but not answering, the simulator check now offers to start Docker. Installing Icarus Verilog locally also works, but runs a different version from the pin.

**The project is outside your home directory.** Colima and Docker Desktop run Docker in a VM that shares only your home directory by default, so LibreLane cannot see a project in `/tmp` or `/Volumes/…`. Doctor warns. Move the project under your home directory, or share the path with the VM.

**Docker stopped, or you pressed Esc, in the middle of a harden.** The run is recorded as void, not as a design failure: the stage keeps its previous result, readiness does not change, and `tt_status` says "last local run cancelled, not evidence" or "stopped because the container runtime went away, not evidence". Start Docker and run it again. (Before the D4 fix such a run failed the stage and showed a false local/CI disagreement.)

**Disk space.** The PDK, the Python environments and caches live in `~/.tapeloop/toolchain`; images live in Docker's storage. `tapeloop doctor` lists TapeLoop's images with their sizes and prints the command to remove them.

## Python

**"no Python 3.11 or 3.12".** tt-support-tools needs 3.11 or newer and its numpy pin has no wheels after 3.12, so TapeLoop rejects 3.13 and newer. Install Python 3.12 (on macOS doctor offers `brew install python@3.12`), or install uv, which provides 3.12 without changing your system Python.

## Hardening and tests

**The harden fails with "Utilization … exceeds 100%".** The design does not fit the tile. Ask the agent for a synthesis estimate (`tt_synth`), which gives the area against each tile size the template allows, then choose a larger tile in `info.yaml` (each extra tile costs more) or a smaller design. The `area-fit` skill walks through it.

**The first gate-level test asks to build an image.** Gate-level tests use Icarus Verilog 13.0, which TapeLoop builds from TinyTapeout's source into its simulation image, as CI installs it: about 4 minutes and 825 MB, once, after you agree. RTL tests keep Ubuntu's 12.0, as the template's test workflow does.

**The local gate-level test fails where CI's passes (IHP).** This was F5: Icarus Verilog 12.0 cannot simulate the IHP flip-flops' timing checks. Fixed by the 13.0 image above. If a gate-level result still differs from CI, run `tapeloop doctor --check-pins`, which says when CI's Icarus Verilog has moved.

**`tt_gl_test` says it did not run because there is no netlist.** A fresh clone has no `runs/`: harden first. The refusal is void, not a failure. The agent asks before running a harden.

**"Test selection did not work".** A narrowed test run (named tests) found cocotb running tests that were not named. TapeLoop is verified on the cocotb versions the templates pin (2.0.1 and 2.1.0, D7). With another cocotb version, run the whole suite instead.

**A stage shows ◐ ("local and CI disagree").** Its latest local and CI results on the same inputs differ. Read both in `/dash` (F2): one of them is evidence the other lacks, and the stage does not pass until neither result fails.

**A stage shows ◌ (stale).** Something it reads changed after its result, for example `src/` after a harden. Run it again.

## Analog

**The first simulation fails on `.lib` or `.include` paths.** ngspice reads them relative to the testbench's directory (`sim/`), not the project root. Write them from `sim/`, for example `.lib ../.tapeloop/pdk/…`. (D2; the tdd skill now says so.)

**"ran, not judged: no limits declared".** `tt_analog_sim` judges each measurement against limits in the Verification section of `docs/spec.md`, and without limits a run never passes. Add a `## Verification` section with a limits table naming the testbench and each `.meas` with its minimum and maximum; one table is enough for an imported project. (D3: the tool now says exactly what to add.)

**The schematic and layout stages stay "not started".** They are your steps: TapeLoop never writes an xschem schematic or a Magic layout. The `analog-flow` skill hands over with the exact steps (`skills/analog-flow/STEPS.md`).

**xschem, KLayout or a local Magic behave differently from the docs.** Some of these paths have not run with the real tool yet ([unverified.md](unverified.md)). Check the result by hand the first time and report what you see.

## Looking at the layout (/view-chip)

**"This terminal cannot display images".** `/view-chip` asks the terminal whether it implements Kitty's graphics protocol with Unicode placeholders, and this one did not answer. Terminal.app does not; inside tmux or screen the question never reaches the terminal. Run TapeLoop directly in a terminal that does (Ghostty is confirmed; see `docs/terminal-checklist.md`), or pick one of the two alternatives it offers: the whole chip saved to `.tapeloop/views/<top>.png` and opened in your image viewer, or the layout opened in KLayout (needs KLayout installed).

**"There is no layout yet".** Digital templates: harden first; the layout is `runs/wokwi/final/gds/<top>.gds`. Analog: export `gds/<top>.gds` from Magic (the analog-flow skill's steps).

**"Stale: the design changed since this harden".** The picture is the last harden's layout, and something it was built from changed since (the reason names it). Harden again to see the current design. On the analog template, a Magic file changed after `gds/` was exported: export again.

**"Cell size estimated".** The terminal did not report its cell size in pixels, so the picture was rendered for an estimate. It is never stretched, but it may be scaled slightly by the terminal. `i` says what one pixel covers.

**A panel says "This needs more room".** The window is smaller than the panel can be drawn in usefully (it names the size it needs). Make the window larger, or the font smaller; the panel comes back where it was, with what you typed or chose. Esc still closes it.

**The picture looks soft for a moment after a resize or a font size change.** While you are still resizing, `/view-chip` keeps the last picture on screen, fitted to the new drawing area; once the size has been still for a quarter of a second it asks the terminal for its new cell size and renders the picture sharp at the new size. If it stays soft, the terminal did not report its new cell size (in-band resize reports, mode 2048, or `CSI 16 t`); `i` says which cell size it used.

**The setup fails, or the machine is offline.** `/view-chip` installs KLayout's Python module (pinned in `data/versions.json`, `viewer.klayout`) into `~/.tapeloop/toolchain/venvs/klayout-<version>` after showing the commands; the log is `.tapeloop/views/setup.log`. When that fails, it uses a LibreLane image Docker already has (never pulling one). An environment whose Python cannot start ("No module named 'encodings'", seen when it was made through uv's `~/.local/bin/python3.12` link) is removed and made again in the same dialog.

**Why it looks different from CI's picture.** CI's `gds_render.png` (and `tt_render`) is gdstk's drawing in gdstk's own colours, without labels, with IHP and GF standard cells drawn in a shuffled layer order. `/view-chip` uses the PDK's own layer colours. The geometry is the same; `i` in the panel explains it.

## Silicon art (/chip-art)

`/chip-art` goes through five steps, shown in the bar at the top: Picture, Style, Adjust, Place and Apply. In each, ↑↓ choose a setting, ←→ change it (a number can be typed), Enter goes on and Esc goes back; nothing is lost going back. `?` lists every key, with each letter beside the setting it changes; `i` shows the information view, whose Details hold the figures.

**"Fair: the power lines clear 27% of the picture".** Not an error. The tile's power stripes run through the art layer, and TapeLoop never moves or cuts them (a cut stripe fails precheck), so the picture is left out in a corridor around each one. In Place, the Fit setting offers the whole free space, the largest gap between stripes, and the best spot clear of the power lines, each with how much of the picture they clear.

**The headline is red.** It says what is wrong and what to do: move the art (which way and how far), make it smaller (Size, in Place), or change the cut-off or the style when no square is metal. Write the art is not offered while it does not fit.

**"Poor: fine lines are being lost".** Strokes thinner than a square vanish at this size. Make the art larger (Size, or Fit: whole free space), turn on keep lines or make them heavier (Adjust), choose Outline (Style), or draw the picture at the chip's own size: the Picture step saves a blank sheet one pixel per square. Details (`i`) give the thinnest stroke kept, what survived and the strokes lost.

**My picture looks different from the comparison sheet.** The four styles are Brightness, Colour counts as dark, Outline and Shaded (clustered dots), named the same in the panel, on the sheet and in `tt_art`. The sheet and the Style step come from the same previews: a style chosen in the panel gives exactly the sheet's file. Both draw metal dark on a light ground, a whole number of screen pixels a square (or squares averaged when smaller). The Place step draws the art as TapeLoop's bright overlay over your layout instead, which is why it is white there; the title always says which colour is metal. Adjust's "Drawn as" setting switches the picture views to metal bright on dark.

**The picture view shows a negative.** Since 2026-12-01 it does not: metal is dark on light by default, as on the sheet. If you chose "Metal bright on dark" in Adjust, choose "Metal dark on light" again.

**Lone dots or single pixels vanished; small holes were filled.** At the smallest squares one square alone is smaller than the rules' minimum area, so the clean-up grows a too-small shape where the picture is nearly dark there and removes it elsewhere, and does the same for holes. Shaded pictures and pixel art change most; Details count the squares changed. A larger Square size (Adjust; 0.49 µm on sky130A, 0.6 on IHP, 0.38 on GF and above) makes every square legal on its own and nothing is cleaned up; pixel art also keeps every pixel at two squares a pixel (Size, in Place).

**Pixel art started at two squares a pixel.** At one square a pixel, the clean-up would have changed some pixels (the line says how many). Size in Place goes to one square a pixel, with what the clean-up added in orange and what it removed in red. A drawing with strokes two pixels wide and no lone pixels starts at one.

**My applied art still has 0.49 µm squares, or says "Shaded (old dithering), as applied".** Art keeps the square and the method it was applied with, so its files stay exactly as they were until you apply again. Square size in Adjust goes down to the smallest squares; choosing a style gives today's method (Shaded is now clustered dots).

**The art is hard to see.** In Place, View offers the art over the layout (faint, the default), over the layout as drawn, and the art alone; Drawn as, in Adjust, switches between dark on light and bright on dark. The art is always TapeLoop's own drawing, never the art layer's own colour. A whole tile on a laptop screen can give a square less than one screen pixel; its edges are then blended, and `+` zooms in on the art.

**Pictures arrive slowly, or /chip-art feels slow.** Start TapeLoop with the timing switch, `TAPELOOP_ART_TIMING=~/art-timing.tsv tapeloop` (a path relative to the project also works), use the panel, and close it. The file gets one tab-separated line per interaction: the time, the step, what it was ("place: move the art", "adjust: change Cut-off", "style: enter"), how many keys (a held key counts every repeat), the longest time from a key to the first change written to the terminal (`first_change_ms`), the time from the last key to the last picture or picture move written (`final_picture_ms`, `-` when none was needed), the bytes written and how many were text, how many pictures were sent and how many were moved, the bytes of pictures made ahead for the next step while you were idle (`ahead_bytes`), and the longest piece of work that held the panel up, with its name (`blocked_by`: drawing the frame, sending the pictures, a terminal write). Times are measured inside TapeLoop, from the moment the key arrives. A `terminal write` that takes long means the terminal was slow to take what was written (a picture over SSH or tmux). `TAPELOOP_PICTURE_TRACE=/tmp/trace.txt tapeloop` still writes /view-chip's picture steps.

**The art is placed in the pin band, or outside the free space.** The top 5 µm of a digital tile hold the signal pins the router must reach, and nothing may come within a rule spacing of the die's edge. Move the art down or make it smaller. On analog, the free space also leaves out your own met4.

**"The real check is not set up".** You said not now to the check image, or Docker is not running. The instant check ran (it checks every rule the art's construction and clean-up rely on); the harden and CI's precheck are the judges. The Apply step offers the image again ("Set up the real check"), as does `R`. The image is built from tt-support-tools' own `precheck/default.nix`, about 1.5 GB once built and about 3 GB of Docker's space while building; `tapeloop doctor` shows it and the command that removes it.

**A drawing does not go back where it came from.** A blank sheet (Picture step, or `w`) or the art saved as a drawing (Place step, or `W`) carries where it belongs on the chip (a text chunk in the PNG). An editor that drops PNG text chunks on saving loses it; the picture is then placed like any other, still one pixel per square if it is small or has few colours.

**"Add these lines by hand".** TapeLoop edits `src/config.json`, `src/project.v` and `test/Makefile` only where it can find the place with certainty. When it cannot (a top module it cannot find, a Makefile without the template's gate-level line), the changes in the Apply step show the lines to add and where; removal then tells you to take them out.

**The gate-level test fails with "Unknown module type: …_art".** The line `VERILOG_SOURCES += $(PWD)/<cell>_blackbox.v` is missing from `test/Makefile`'s gate-level branch. Add it below `gate_level_netlist.v`, as the changes in the Apply step showed.

**Analog: "the art is not yet in the exported files".** The art cell is placed in your top `.mag`, but `gds/` and `lef/` were exported before. Run the two export commands `/chip-art` offered (or the analog-flow skill's), from `mag/`.

**The picture does not open.** TapeLoop reads PNG, JPEG and BMP with Pillow, installed in `~/.tapeloop/toolchain/venvs/pillow-<version>` after showing the command; a picture larger than 4096 pixels on a side is reduced first.

## Deep research (/skill:deep-research)

**"No general web search: no Firecrawl key is set".** Research then uses the free sources only: Tiny Tapeout's project index, GitHub (through your `gh`), arXiv, and pages read directly. Run `tapeloop web-key` in a terminal and paste your key at the hidden prompt (a free Firecrawl account has 1,000 credits a month); `tapeloop web-key --status` says where it is set without showing it. `FIRECRAWL_API_KEY` in the environment is used instead when set.

**"Firecrawl refused the key (401)".** The key was revoked or mistyped: run `tapeloop web-key` again.

**"tapeloop: moved the Firecrawl key from ~/.tapeloop/tapeloop.json to ~/.tapeloop/secrets/firecrawl-api-key".** Once, after an update: the key now has its own file, readable by you only, and `tapeloop.json` keeps everything else. Nothing to do.

**"could not move the Firecrawl key".** The key stays in `tapeloop.json` and still works; the line gives the reason (a file where the `secrets` directory should be, or permissions). Fix it and start TapeLoop again, or run `tapeloop web-key` to set the key in its own file.

**"Guard blocked: secret".** The agent tried to read, copy or name the key file, its directory, or a directory tree that holds it (a recursive search of your home directory, say). That is never allowed, whatever you answer. Search the project instead; `tapeloop web-key --status` in a terminal says whether a key is set.

**"This run has reached its credit cap".** Each research run stops at its depth's cap in `~/.tapeloop/tapeloop.json`: `research.deepCreditCap` (300), `research.creditCap` (Standard, 150) or `research.quickCreditCap` (75), lowered to your balance when that is less; the researchers report what they verified and the report lists what is missing. Raise the cap there for a bigger question, or narrow the question.

**"Firecrawl's credits for this month are used up".** The free plan answered 402. Research carries on with the free sources and documents until Firecrawl's month restarts (`tapeloop doctor` shows the balance and the date). TapeLoop never buys credits.

**"Not read: … the parser image (tapeloop-parser:…) is not built".** Documents (PDF datasheets, Word, Excel, PowerPoint, OpenDocument, RTF, CSV and iWork files) are parsed only in TapeLoop's parser container. It is offered, with its size (about 945 MB) and command, the first time a document needs parsing in the main session; declined, it is not offered again until TapeLoop restarts. `tapeloop doctor` offers the build too, and lists the command that removes it.

**"Not read: … Docker is not running".** Start Docker Desktop or colima, then ask again; a researcher reports such documents and the lead reads the important ones in its follow-up pass.

**"Not read: … password-protected".** TapeLoop never guesses a protected document's contents; open it yourself, or find an unprotected copy.

**"Not read: … over the 50.0 MB limit".** The download limit is `research.maxDownloadMB` (50 MB). A very long scanned document can also hit the parse limit, `research.parseTimeoutSeconds` (300 s), or memory, `research.parseMemoryMB` (2048).

**"Research: older than the spec".** The spec's decisions changed since the research was done and the spec does not cite it. Run `/skill:deep-research` again, or carry on: research is advisory and never blocks anything.

**"This track's budget of 12 searches and reads is spent".** Each researcher's track has `research.trackSteps` (12) steps; the one follow-up pass after the tracks has `research.followupSteps` (6) in all, for the unresolved items a spec decision depends on. Raise either in `~/.tapeloop/tapeloop.json`; the plan dialog's credit estimate follows.

**"Your balance (… credits) cannot cover Deep".** The plan dialog compares what each depth may spend at most with Firecrawl's balance and selects the deepest one the balance covers. You can still pick Deep: its cap is lowered to the balance, and the run says which gaps it could not reach.

**"The gathering stops after round N".** A Deep run stops gathering when no gap that matters to a decision remains, the budget ended, three rounds are done, or you ran `/stop-research`; the report's Method says which. Rounds 2 and 3 have up to four tracks of `research.deepRoundSteps` (10) steps; the first round's tracks have `research.deepTrackSteps` (20).

**"Below the Deep target of 30 distinct sources".** A Deep run aims to read `research.deepMinSources` (30) distinct sources; below it the research is recorded as partial and the report says what it could not reach. Many prior designs live only in their own repository, which counts as one source.

**"… is marked "(decision …)" but cites one origin".** In a Deep report every finding a decision rests on cites two independent sources (different GitHub owners or sites), or says "(one source: …)" and why no second exists. The lead fixes the report before finishing.

**"Not read: … the address answered HTTP 404 through Firecrawl".** The page was not there; its credit was spent. The researcher looks for the right address instead of reading the error page as content.

**Grilling: "The map is not ready".** `/grill-with-docs` maps every decision before asking; every default topic (purpose, pins, behaviour, clock and reset, speed, area, testing, the demo, risks, scope) is mapped or dropped with a reason. Say "That's enough" at any question to stop: TapeLoop decides the rest and marks each one assumed, not agreed, in `docs/spec.md` and `.tapeloop/grilling.json`.

**"Round N has no review yet".** In a Deep run the lead cannot close a round on its own: it writes the draft report, a `research-reviewer` sub-agent (which has not seen the research and has no web tools) reads it against the report's required parts and the grilling's decisions, and records its verdict. Then the round decision is made.

**"Gaps that matter remain, so round N runs".** The reviewer found a gap a decision depends on, or a required part of the draft is empty or thin (for example a prior-designs table without cell counts or utilisation for half its designs). Rounds continue while rounds and credits remain. A part public sources cannot fill is closed by a paragraph beginning "Not published" that says what was tried and where else the figures could come from.

**""## Sources" leaves out … sources the run read".** Every source read is listed, grouped by sub-question with its date; `tt_research` `action: sources` gives the list to paste.

**"Not read: … a site index" / "the page says it does not exist" / "the run's logs have expired".** Such pages are not sources: they never count towards the source target. A missing page or expired logs cost the researcher no step; an index page costs one and lists its links as leads.

**Stopping research.** `/stop-research` ends the gathering and keeps what was verified; the report is written from it and marked partial. Esc stops everything; ask for the report afterwards.

## GitHub and CI

**`gh` is not installed or not logged in.** Only GitHub repositories and the CI tools need it. Install it from https://cli.github.com and run `gh auth login`.

**The push fails: "git has no login for github.com on this machine".** git, not gh, does the push. One way: `gh auth setup-git`, which makes git use gh's login. (O4: TapeLoop used to show git's raw "could not read Username … terminal prompts disabled".)

**The viewer job fails.** TapeLoop classifies the failure and says when it is not your design:

- *Pages not enabled*: `/ci-setup` enables GitHub Pages (Source: GitHub Actions) after a dialog, then `tt_ci_recover` starts a fresh run. Once Pages is on, TapeLoop offers only the fresh run (O1).
- *Duplicate artifact on a re-run* and *missing artifact right after upload*: known upstream behaviours; TapeLoop offers a fresh run or a re-run of the failed job, whichever the pinned tt-gds-action can pass.
- After two failed recoveries for the same cause it stops offering and points to the upstream issue.

**The watch reports the old failed run right after a recovery.** Fixed (D1): `tt_ci_watch` now waits up to three minutes for the run a recovery started.

**GitHub's first commit is red and shows your email.** Only in template mode (`--github-template`): GitHub adds its own "Initial commit" of the bare template, whose gds and docs checks fail, authored with your account's primary email unless "Keep my email addresses private" is on. The default, empty mode has no commit of GitHub's (F1). For a public repository, TapeLoop's push confirmation names the author email the commits carry.

**Readiness says no shuttle is open.** The template's shuttle is not taking submissions yet (for example IHP's, listed under Future Chips). The project can still reach readiness; nothing can be submitted until the shuttle opens. TapeLoop reads the shuttle's status from Tiny Tapeout each time it starts, so readiness follows it without a new release.

**Precheck.** Tiny Tapeout's precheck runs in the template's CI only. The `precheck` skill explains each check from the CI report.

## Print, JSON and RPC modes

**"this run (json mode) has no one to ask".** In print and JSON modes every guarded action (a commit, a push, a gh write) is blocked unless the run names it: start TapeLoop with `--tapeloop-allow git-push` (comma-separated ids; [security.md](security.md) lists them). Blocks, such as writing `.tapeloop/state.json`, can never be allowed.

## Reporting a problem

Include `tapeloop --version`, the output of `tapeloop doctor` in the project, and the run directory the tool named (`.tapeloop/runs/<timestamp>-<tool>/`), which holds every step's full log.
