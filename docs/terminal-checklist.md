# Checking the UI in real terminals

TapeLoop's UI is tested in xterm.js, through replays of real sessions and the PTY tests (ADR 0006), and has been checked by hand in Ghostty (see Results). This checklist is for checking it by hand in the terminals people use. Run it after UI changes and Pi bumps, and record the result in the table at the end.

## Set up

1. Build: `npm run build`.
2. Make a project to look at: `tapeloop new` in a scratch directory (any template), or open an existing project.
3. For each terminal below, open a window with its default profile. Do not change keyboard or colour settings first; the defaults are what most users have.

## Banner

Start `tapeloop` in the project, in a window at least 100 columns wide.

- [ ] The banner is text only: the six-row TAPELOOP wordmark, left-aligned, with "Chip design harness for Tiny Tapeout" directly under it and nothing beside it.
- [ ] The wordmark is one colour: near-white on a dark background, near-black on a light one, and its drop shadow lines up with the block letters.
- [ ] Nothing on the banner moves.
- [ ] Narrow the window to 67 columns or fewer and restart: the wordmark is the three-row form. At 36 columns or fewer the banner is the plain name and subtitle.
- [ ] Start with `--use-theme tapeloop-light` on a light background: the wordmark is near-black.

## Rail and footer

- [ ] Above the editor, the rail shows one node per stage with its short label under it: circles for design stages, a diamond for spec, a square for viewer.
- [ ] Solid links run between finished stages, dotted links ahead.
- [ ] At 60 columns the rail wraps into two tracks without overlapping.
- [ ] The footer shows the current stage, the last harden (or "no harden yet"), CI, then the model and context.
- [ ] Type a message: the one-line compact header (the project's title, its top module, PDK and tiles, from the left margin; none outside a project) appears above the rail and stays when the chat scrolls.
- [ ] While a tool runs, only the working indicator and the tool's own row change by themselves.

## Dashboard

- [ ] `/dash` opens the dashboard; arrow keys move through the stages, Enter opens a stage's evidence, Esc goes back and then closes.
- [ ] F2 opens it too (fn+F2 on a Mac laptop keyboard with default settings).
- [ ] Rounded corners and borders line up, with no stray characters.

## Glyphs

- [ ] Every glyph renders with no boxes or question marks: `▀ █ ╗ ║ ╚ ═ ╝ ╔ ● ◉ ○ ◆ ◇ ■ □ ◌ ◐ ✗ ◎ ━ ┄ ╭ ╮ ╰ ╯`, and with `"ui": { "corners": "square" }` in `~/.tapeloop/tapeloop.json`, `┌ ┐ └ ┘`.
- [ ] Every box's corners touch its lines (no gap between a corner and the line beside or below it), and its right side is one straight line: the project card, `/dash`, `/pins` and `/new-project`'s template cards.

## Dialogs and overlays

- [ ] `/new-project`'s form, `/dash`, `/pins`, a question from the agent and a guard confirmation (ask the agent to `git push`) each sit on a panel in a slightly raised background, with two blank columns at each side and one blank row above and below the content; nothing from the screen behind shows inside the panel.
- [ ] At 50 columns the side padding is one column and no line wraps.
- [ ] `/new-project` opens one panel that stays put from the template to the summary: typing, an empty title (its error appears under the field), shift+tab back a step and esc (asks once when something was typed) never close it or make it jump.
- [ ] Ask for something that reads and runs a few tools, so the reply has at least two `+ …` activity lines. Click one: only that group opens, its line starting with `-` and one row per step under it, one line each, with no output. Click a row: only that step's output opens under it, indented; click it again to close it. Close the group and reopen it: the step you left open is still open. Nothing else on screen moves except the rows added or removed. `ctrl+o` opens or closes nothing. `/open-activity` opens every group to its rows, `/open-activity all` every step's output too, and `/close-activity` closes everything. Record here whether the terminal passes the click (Pi's fullscreen mode, the default, turns on SGR mouse reports).
- [ ] `/new-project` from a folder that is not a project: after Create, the form's panel shows the progress in place, then the screen is the new project's (banner, card with its name, rail, hints), with no flash of the old screen or of Pi's own header in between. `/quit` leaves the shell's screen as it was, with at most Pi's two-line note on resuming.
- [ ] On the form's Pins choice, "Plan pins later" is highlighted with one line under it, and i opens "Pins: now or later" in the same panel. (Added 2026-11-27, not yet confirmed.)
- [ ] On the form's pin names step, i with the field empty and F1 at any time (fn+F1 on a Mac laptop keyboard with default settings) open the information view in the same panel; it scrolls with the arrow keys and says so; esc, i or F1 return with what was typed. `/pins` opens the same view with i.
- [ ] After the template, the Shuttle step lists the shuttles open for the PDK with a box of the highlighted one's details under the list, then the Tile step says what the answer means for that shuttle; i or F1 opens the shuttle information view on both, in the same panel. `/shuttle` in a project opens the same two steps. (Added 2026-11-27; not yet checked by hand in any terminal.)

## /view-chip

Open a project with a harden (or an analog project with `gds/` exported) and run `/view-chip`. The first run asks to install KLayout's Python module; agree.

- [ ] The panel shows the chip, not text: inside the box, with one blank row between the title border and the picture and one between the picture and the key hints, and the same gap (two columns) at the left and right of the picture.
- [ ] The picture is sharp, not soft or blocky, and not stretched: a 1×1 sky tile (161 × 111.52 µm) is about 1.44 times wider than tall.
- [ ] `+` three times: each step shows new detail rather than bigger pixels; "rendering…" appears at the bottom right, and the previous picture stays until the new one arrives. The panel never goes blank, moves or changes size.
- [ ] The arrow keys pan by a quarter of the picture; `f` fits the whole chip again.
- [ ] In fullscreen mode (the default), the mouse wheel over the picture zooms about the pointer and dragging pans. Record whether the terminal passes them.
- [ ] `l` lists the layers with a colour swatch each; space hides the highlighted layer; esc shows the picture without it; `a` in the list shows all again.
- [ ] `i` explains the picture, including why CI's picture looks different; esc returns.
- [ ] Under the picture there are only the key hints (no scale bar, no file line). The title shows the PDK and, when it fits, the die size. After editing `src/project.v` (without hardening again), reopening shows one warning line, "Stale: …", above the keys. `i` shows the file, the harden, the die size and what one pixel covers. No "Cell size estimated" row.
- [ ] Change the font size (cmd+plus and cmd+minus in Ghostty) several times, quickly, with the panel open: every border, the title and the key hints stay on screen and centred; a picture stays visible and never spills outside the drawing area or leaves fragments; after you stop, the picture becomes sharp, the same part of the chip at the same zoom.
- [ ] Do the same by dragging the window's edge, larger and smaller.
- [ ] Resize the window with the panel open: the panel follows, with the same spacing; make it very small and it says what size it needs; make it large again and the picture comes back.
- [ ] `q` closes it, and nothing of the picture is left on screen, before or after scrolling.
- [ ] In tmux, or in a terminal without Kitty's protocol (Terminal.app): `/view-chip` says the terminal cannot display images and offers the two alternatives, with no picture and no block characters drawn instead.

## /chip-art

Open a project with a harden (sky, ihp or gf) and run `/chip-art`. Have ready in Finder a black-and-white logo, a coloured drawing (your own picture from the comparison sheet), a photograph and a small pixel-art PNG, and put one of them in the project folder. (Checklist rewritten 2026-12-01 for the five steps, ADR 0013 and ADR 0006, Amendments; not yet checked by the owner.)

The steps and the keys:
- [ ] A bar at the top shows Picture › Style › Adjust › Place › Apply with the current step marked. The first time you reach each step, one line under it says what the step is for; the second time it does not.
- [ ] Do the whole thing with ↑ ↓ ← →, Enter and Esc only: pick the picture in the project from the Picture step's list, choose a style, change the cut-off, move the art, write it. You never need a letter.
- [ ] The hints line shows only choose, change, next (or what Enter does: open, save, write), back, help and close. No bare letter appears in it at any width.
- [ ] Go back from Place to Picture with Esc and forward again with Enter: the cut-off, the style and the art's position are as you left them.
- [ ] `?` lists every letter shortcut beside the setting it changes (for example "Keep lines: k on and off"); the letters still work.
- [ ] A number can be typed on a number row (cut-off, square size, size, angle, left and bottom edge): it shows as you type, Enter takes it, a wrong value says why in words.

Picture and Style:
- [ ] Drag a picture from Finder onto the terminal at the Picture step: the path appears (escaped as the terminal pastes it) and Enter opens it. A JPEG and a BMP open too; a text file is refused in plain words.
- [ ] The Style step shows your picture in all four styles side by side, named Brightness, Colour counts as dark, Outline and Shaded (clustered dots), each with Good, Fair or Poor; the suggested one says so. ← → choose, Enter confirms. Narrow the window: two by two, then one at a time, always named.
- [ ] **Compare with the comparison sheet**: for your picture, each style in the panel looks like that style on the sheet (metal dark on light). "Save a comparison sheet" writes a page into `.tapeloop/art/sheets/`; open it in a browser: the same four pictures, the same names.
- [ ] The photograph in Shaded (clustered dots) reads as tones, not a speckle or moiré bands, both in the Style step and in Adjust.

Adjust:
- [ ] Your picture on the left, its squares on the right, **metal dark on light**: your picture's dark hair is dark in the squares too. "Drawn as" switches to metal bright on dark; the title always says which colour is metal.
- [ ] Only the settings that apply are listed (no keep lines or line weight for Shaded; line weight only with keep lines on). Reset to suggested goes back.
- [ ] Square size starts at the smallest (sky130A 0.30 µm, IHP 0.24, GF 0.28); ← → step it, shift jumps to the whole square (0.49, 0.6, 0.38) and back, the art keeping its size.
- [ ] Enlarged, each square is a sharp block of whole screen pixels; in a small window, squares are averaged (grey tones), never uneven blocks.

Place:
- [ ] On arrival the arrows move the art at once, and the list says "Arrows move the art. Enter: its settings." After Enter the list says "Arrows choose a setting", a row is marked, and the arrows no longer move the art. Esc goes back to moving.
- [ ] **The art is the clearest thing on screen** over the dimmed layout, for each picture, at the whole free space and small; the title says the metal is white there.
- [ ] Fit offers the whole free space, the largest gap and the best spot clear of the power lines, each saying how much of the picture the power lines clear.
- [ ] View offers the art over the dimmed layout, as drawn, the art only (dark on light) and the picture beside its squares.
- [ ] Move the art off the edge or into the pin band: the headline turns red and says what is wrong and which way to go.
- [ ] Pixel art: it starts at one square a pixel if already legal there, else at two with a line saying why; Size changes it by whole multiples; Angle by quarter turns; Mirror mirrors.

Status:
- [ ] Under the picture there are only two lines: the headline (green, amber or red: fits and passes the checks, or the one problem and what to do; the real check as checking, passed or failed) and the quality line (Good, Fair or Poor, the reason and a suggestion). No line ends in "…" at any width.
- [ ] `i` shows Details: what survived, the clean-up counts, the thinnest stroke kept, what the power lines clear, the real check's time, and how many screen pixels a square gets.

Apply:
- [ ] The art as it will be written, the files it writes, Keep a copy of the picture (No or Yes), See the changes, and Write the art, which is chosen: one Enter writes. Nothing is committed (`git status`). The panel says what to do next, says once that CI's picture will not show the art, and offers TapeLoop's picture into `docs/`.
- [ ] The first time the art stops changing with no check image, the panel offers it (about 1.5 GB); "Not now" goes back; Apply's "Set up the real check" offers it again; accepted, the real check runs and the headline says checking, then passed or the problem.
- [ ] In a project whose art was applied before 2026-11-30 with dithering, `/chip-art` says "Shaded (old dithering), as applied"; closing without applying leaves its files unchanged (`git status`); choosing Shaded gives clustered dots.
- [ ] `/chip-art` again opens the art where it was left; the Picture step's "Remove the art from this project" shows what will be undone and removes it (the docs picture too); `git status` is clean again.

Everywhere:
- [ ] Hold an arrow in Place: the art moves without flashing. Then `i`: "Picture timing" gives the time from the last key to the picture on screen (write the figure here: ____ s; the terminal's part: ____ s).
- [ ] `s` saves a picture identical to what is on screen. The Picture step's "Save a blank sheet to draw on" and Place's "Save the art as a drawing" load back to the same squares.
- [ ] Change the font size and drag the window's edge with the panel open, at each step: everything stays on screen, the list keeps the chosen row in view, and the art keeps its position, size and angle.
- [ ] In Terminal.app: the same steps, with the numbers in place of the picture; `s` saves a picture of the art on the layout and says where.
- [ ] `/view-chip` in a project with art: the layout as drawn first, a row saying the project has art; `v` shows TapeLoop's art view, labelled; the layer list's `o` and `h` work.

## Every panel fits the window

Open each of these and, with it open, change the font size (cmd+plus, cmd+minus) and drag the window's edge, larger and smaller, quickly, and once to a window too small for it: `/new-project` (at a few steps, with text typed, and its i or F1 information view), `/dash` (with a stage selected and opened), `/pins` (with a label being typed, and its information view), `/shuttle` (and its information view), a guard confirmation (ask the agent to commit), a question from the agent, `/view-chip` (its picture, its layer list and its information view), and `/chip-art` (at each of its five steps, with the Place step in both kinds of focus, and with the changes open in Apply).

- [ ] Every border, the title, the content and the key hints stay on screen, centred, with the panel's padding; nothing is cut at the right or bottom.
- [ ] Content that does not fit scrolls inside the panel with "↑ N more" or "↓ N more"; the selected row and the key hints stay in view.
- [ ] Too small: "This needs more room" (or a shorter form) appears, wholly on screen; larger again, the panel comes back with the same step, selection and typed text.
- [ ] The footer at a narrow width drops whole parts (the branch, tokens, context, sub-agents, the model, then the harden's figures, then CI) and never cuts one mid-word while another could go.

## Results

| Terminal | Version | Checked by | Date | Result |
|---|---|---|---|---|
| Terminal.app | | | | not yet confirmed |
| iTerm2 | | | | not yet confirmed |
| Ghostty | 1.4.0 | the owner | 2026-11-26 | every check above confirmed, including clicks on the activity view (it passes them) |
| Ghostty | 1.4.0 | the owner | 2026-11-27 | `/view-chip` prototype: the panel shows the chip, zooms, pans and closes. The full panel's checks above are not yet confirmed |
