# Checking the UI in real terminals

TapeLoop's UI is tested in xterm.js, through replays of real sessions and the PTY tests (ADR 0006), and has been checked by hand in Ghostty (see Results). This checklist is for checking it by hand in the terminals people use. Run it after UI changes and Pi bumps, and record the result in the table at the end.

## Set up

1. Build: `npm run build`.
2. Make a project to look at: `tapeloop new` in a scratch directory (any template), or open an existing project.
3. For each terminal below, open a window with its default profile. Do not change keyboard or colour settings first; the defaults are what most users have.

## Banner

Start `tapeloop` in the project, in a window at least 100 columns wide.

- [ ] The banner is text only: the six-row TAPELOOP wordmark, left-aligned, with nothing under it or beside it; one blank row separates it from the card. (Changed 2026-12-04: the subtitle line is gone. Not yet confirmed in any terminal.)
- [ ] The card under the banner (the project card, or "No Tiny Tapeout project here" outside a project) is exactly as wide as the wordmark: its left border is in the column of the T's left edge and its right border in the column of the last P's right edge (the `╗` of its second row). (Added 2026-12-04, not yet confirmed in any terminal.)
- [ ] The wordmark is one colour: near-white on a dark background, near-black on a light one, and its drop shadow lines up with the block letters.
- [ ] Nothing on the banner moves.
- [ ] Narrow the window to 67 columns or fewer and restart: the wordmark is the three-row form, and the card is again exactly as wide as it (31 columns), its longer rows wrapped onto more rows, never cut. At 31 columns or fewer the banner is the plain name and the card is the window's width less two columns, wholly in view. (Changed 2026-12-04: the three-row form used to start at 37 columns. Not yet confirmed in any terminal.)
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
- [ ] With no shuttle open to the public on a PDK (gf on a day like 2026-12-04), the line "No tile is available to the public on …" on the template card, the Shuttle step and `/shuttle` is in the same bold colour as the panels' headings, not in the warning colour. Then walk the form at 80×24 and at 42×18 (the smallest it is drawn at): no line ends in "…" (the moved-template notice, the card, the answers and the choices are shortened to whole words or wrap); "↓ N more" in the summary is the only sign that something is out of view; esc on any step shows the discard question with its keys. (Added 2026-12-05; not yet checked by hand in any terminal.)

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

Open a project with a harden (sky, ihp or gf) and run `/chip-art`. Have ready in Finder a black-and-white logo, a coloured drawing (your own picture from the comparison sheet), a photograph and a small pixel-art PNG, and put one of them in the project folder. For the speed items, start TapeLoop with the timing switch: `TAPELOOP_ART_TIMING=~/art-timing.tsv tapeloop` (docs/troubleshooting.md). (Checklist rewritten 2026-12-02 for the fixed frame, ADR 0013 and ADR 0006, Amendments; not yet checked by the owner.)

One frame:
- [ ] Go through all five steps and back: the title, the step bar, the picture box, the settings column, the rule and the help under it, the caption, the two status lines and the keys stay exactly where they are. Only the picture, the column's rows and the two status lines change.
- [ ] The title's right side always says the PDK and the layer (sky130A · met4), nothing else.
- [ ] One blank row between the step bar and the picture box, on every step.
- [ ] The picture area is one colour: around a picture smaller than the area there is no second white and no seam.
- [ ] In the column, labels are on the left and values line up on the right; the selected row is a full-width bar; ‹ › appear only around the selected row's value; a long value (the size in µm) has its own aligned line; nothing wraps in the middle of a word.
- [ ] The help for the selected row sits under the rule at the column's foot, never between rows, and is never cut off.

The keys:
- [ ] Do the whole thing with ↑ ↓ ← →, Tab, Enter and Esc only: open the picture in the project (Choose a picture…, ↓, Enter), choose a style, change the cut-off, move the art, write it.
- [ ] Enter always goes to the next step (on an action row it does that action, and the hints say which). Esc always goes back; on Picture it closes. `?` opens the help on every step, with every letter beside the setting it changes and, further down, the information and Details.
- [ ] On Style and Place, Tab moves between the picture and the settings; the active one has the bright border (the picture box) or the bright bar (the column).
- [ ] The hints never show a bare letter, at any width.

Picture and Style:
- [ ] Picture shows File and Size, then Use this picture, Choose another picture…, Save a blank sheet to draw on and, with art applied, Remove the art from this project. No fit or quality message.
- [ ] Drag a picture from Finder onto the terminal: the path field opens with the path; Enter opens it. ↑ ↓ in the field go through the pictures the project has.
- [ ] Style shows the four previews two by two, as large as they fit, each with its caption directly under it: Brightness, Colour counts as dark, Outline and Shaded (clustered dots), each with Good, Fair or Poor, the chosen one in a bright double frame, no power lines on them. All four arrow keys move between them. The column shows only the chosen style: its name, suggested or not, its quality, and Save a comparison sheet; its help says what the style does.
- [ ] **Compare with the comparison sheet**: each style in the panel looks like that style on the sheet.

Adjust:
- [ ] Your picture on the left and the squares on the right, the same size, top-aligned, no power lines; under them "Your picture" and "On the chip · N × N squares".
- [ ] The column: Cut-off, Metal is, Keep lines, Line weight (thinner, normal or heavier), Square size (0.30 µm (smallest) on sky130A), Pixel art, Drawn as; then Reset to suggested. Each row's help says what it does in one sentence.
- [ ] Hold → on Cut-off: the number changes at once with every repeat, the picture follows, and when it lags a small "updating" shows after the caption. Let go: it settles on the last value, with no queue of pictures after.

Place:
- [ ] It opens with the picture active: the arrows move the art, shift moves it ten squares. **Hold an arrow: the art follows smoothly, with nothing behind it redrawn and no flicker.** The art starts inside the free space.
- [ ] The art is dark on a light ground with the layout faint behind it, so it looks like the other steps; with Drawn as bright on dark it is white on the dimmed layout. **The art is the clearest thing on screen**, at the whole free space and small; its edges are smooth, without stair-step banding.
- [ ] Tab to the column: Size (squares, and µm on its own line), Angle, Mirror, Fit, Left edge, Bottom edge, View; Save the art as a drawing. The help under the rule (picture active) says what the power lines clear and what the best spot clears.
- [ ] Move the art off an edge: the status line says by how much it reaches past which side of the free space, and the advice line says which way to move it, both whole sentences.

Apply:
- [ ] The picture shows the art as it will sit on the chip (the Place picture, not Adjust's). The column: Picture, Style, Size, Power lines clear, Check, Keep a copy of the picture; then See the N files and the changes and Write the art, which is chosen: one Enter writes. Nothing is committed (`git status`).
- [ ] With the art off the free space, Write the art is dimmed and its help says why and which step to go back to.
- [ ] The first time the art stops changing with no check image, the panel offers it; "Not now" goes back; Apply's "Set up the real check" offers it again.
- [ ] In a project whose art was applied before 2026-11-30 with dithering, `/chip-art` says "Shaded (old dithering), as applied"; choosing a style gives today's method. `/chip-art` again opens the art where it was left; Remove the art from this project removes it exactly.

Speed (with the timing switch on):
- [ ] Every key answers at once. Moving through a list, Tab and the help never send a picture (`pictures` is 0 in the file for those rows).
- [ ] Going back to a step you have seen is immediate (`final_picture_ms` is `-` or near 0).
- [ ] Moving the art: `first_change_ms` well under 33, `moves` one a key, `pictures` few.
- [ ] Write the file's figures here (or send it): ____.

Everywhere:
- [ ] `s` saves a picture identical to what is on screen. A blank sheet and the art saved as a drawing load back to the same squares.
- [ ] Change the font size and drag the window's edge with the panel open, at each step: everything stays on screen, the frame keeps its shape, and the art keeps its position, size and angle. Below 77 columns the panel asks for more room.
- [ ] In Terminal.app: the same steps, with the numbers in place of the picture.
- [ ] `/view-chip` in a project with art: unchanged (the layout as drawn, `v` for TapeLoop's art view).

## Every panel fits the window

Open each of these and, with it open, change the font size (cmd+plus, cmd+minus) and drag the window's edge, larger and smaller, quickly, and once to a window too small for it: `/new-project` (at a few steps, with text typed, and its i or F1 information view), `/dash` (with a stage selected and opened), `/pins` (with a label being typed, and its information view), `/shuttle` (and its information view), a guard confirmation (ask the agent to commit), a question from the agent, `/view-chip` (its picture, its layer list and its information view), and `/chip-art` (at each of its five steps, with the picture and the settings active on Style and Place, and with the changes open in Apply).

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
