# Checking the UI in real terminals

TapeLoop's UI has been viewed only in xterm.js, through replays of real sessions (ADR 0006). This checklist is for checking it by hand in the terminals people use. Run it after UI changes and Pi bumps, and record the result in the table at the end.

## Set up

1. Build: `npm run build`.
2. Make a project to look at: `tapeloop new` in a scratch directory (any template), or open an existing project.
3. For each terminal below, open a window with its default profile. Do not change keyboard or colour settings first; the defaults are what most users have.

## Banner

Start `tapeloop` in the project, in a window at least 100 columns wide.

- [ ] The wafer is three by three square dies, every die lit with textured colour, and one empty pixel between dies in both directions. The gaps show the window's own background: no lines, no fill, no border.
- [ ] The wafer is seven rows tall, level with the wordmark and the subtitle "Chip design harness for Tiny Tapeout".
- [ ] The wordmark is one colour: near-white on a dark background, near-black on a light one.
- [ ] For about 2.5 s after start the colours drift and a soft highlight sweeps across; then the wafer is still.
- [ ] Narrow the window to 60 columns and restart: the dies are smaller (two by two pixels), the grid is still three by three, and the wordmark is the three-row form. Below 50 columns the banner is plain text.
- [ ] Switch the terminal to a light background (or start with `--use-theme tapeloop-light`): the gaps still show the background.

## Rail and footer

- [ ] Above the editor, the rail shows one node per stage with its short label under it: circles for design stages, a diamond for spec, a square for viewer.
- [ ] Solid links run between finished stages, dotted links ahead.
- [ ] At 60 columns the rail wraps into two tracks without overlapping.
- [ ] The footer shows the current stage, the last harden (or "no harden yet"), CI, then the model and context.
- [ ] Type a message: the one-line compact header appears above the rail and stays when the chat scrolls.

## Dashboard

- [ ] `/dash` opens the dashboard; arrow keys move through the stages, Enter opens a stage's evidence, Esc goes back and then closes.
- [ ] F2 opens it too (fn+F2 on a Mac laptop keyboard with default settings).
- [ ] Rounded corners and borders line up, with no stray characters.

## Glyphs

- [ ] Every glyph renders with no boxes or question marks: `▀ ▄ █ ● ◉ ○ ◆ ◇ ■ □ ◌ ◐ ✗ ◎ ━ ┄ ╭ ╮ ╰ ╯ ▞ ▚`.

## Results

| Terminal | Version | Checked by | Date | Result |
|---|---|---|---|---|
| Terminal.app | | | | not yet confirmed |
| iTerm2 | | | | not yet confirmed |
| Ghostty | | | | not yet confirmed |
