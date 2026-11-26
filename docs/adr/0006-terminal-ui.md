# 0006. Show where the project stands in Pi's header, widget area and footer, from the project model

- Status: Accepted (2026-11-24, with the owner's decisions below)
- Date: 2026-11-24

## Context

The brief for this session asked for `extensions/ui`: a welcome banner with a wafer that is a progress meter, a compact header once work starts, a flow rail above the editor, a footer, a dashboard overlay, a pin planner, renderers for every `tt_` tool, a question tool, TapeLoop themes, a working indicator, TapeLoop wording for Pi's no-model message, and skill aliases. `docs/design/ui-reference.html` is the approved look.

Facts this rests on, from Pi 1.6.0 (`node_modules/@earendil-works/pi-coding-agent`, `@earendil-works/pi-tui`):

1. **The header scrolls away.** `setHeader` puts the component in `headerContainer`, the first child of `documentContainer`, which also holds the chat (`dist/modes/interactive/interactive-mode.js`). In fullscreen mode (the default, `tuiMode` in `docs/settings.md`) the document is the transcript's scroll view; in regular mode it is the terminal's scrollback. Widgets above the editor and the footer are mounted after the document and stay on screen.
2. **Off-screen changes are expensive in regular mode.** pi-tui's main-screen renderer redraws everything, clearing scrollback, when a changed line is above the viewport (`dist/tui-main-screen.js`, "firstChanged < viewportTop").
3. **Colour depth.** pi-tui reports `truecolor` or `256color` (`getTerminalColorMode`, from `COLORTERM`, `TERM` and known terminals). Pi does not read `NO_COLOR`.
4. **Inline images.** pi-tui has an `Image` component and `renderImage` for the Kitty graphics protocol and iTerm2's inline images, detected from the environment (Kitty, Ghostty, WezTerm, Warp, iTerm2 and others; never under tmux or screen), overridable with `PI_IMAGE_PROTOCOL` (`dist/terminal-image.js`). Pi uses it for image tool results.
5. **Tool rows.** `pi.registerToolRenderer` lets one extension draw tools another registers. Pi calls the call renderer before the result renderer on every update (`components/tool-execution.js`).
6. **Footer data.** `footerData` gives the git branch, extension statuses and the provider count; token use and the model come from the context, as Pi's `custom-footer.ts` example shows.
7. **No model.** Pi's agent keeps pi-agent-core's placeholder model (provider `"unknown"`) when none is set, not `undefined`. Its no-model, no-model-selected and no-API-key messages end with the same login help naming `docs/` paths inside `node_modules` (`core/auth-guidance.js`). Extensions get no hook for them.
8. **Commands.** `pi.getCommands()` cannot be called while extensions load. Two extensions registering one name both stay reachable as `/name:1` and `/name:2`.

## Decision

- **One view model.** `FlowStore` derives what every component shows from the project model's status and the run records it points at (`run.json`, `.tapeloop/ci/viewer.json`), and announces each change as `tapeloop:flow-changed` on `pi.events`. Components subscribe and invalidate; nothing polls.
- **The banner** is Pi's header: the wafer, the wordmark and subtitle, then the project card and four command hints (or how to start a project). The wafer is decoration, not a progress meter: always three by three dies, every die lit, in every project state and outside a project. Progress lives on the rail and the project card. At 84 columns and wider each die is 4×4 pixels, so the wafer is 14 pixels square and seven rows tall, matching the wordmark and its subtitle; narrower, the dies shrink to 2×2 pixels beside the compact wordmark; below 50 columns the banner is plain text. It moves for 2.5 s at startup and while a tool works, at most `ui.maxFps` frames a second, never when idle and never with `ui.motion` off (`~/.tapeloop/tapeloop.json`, `TAPELOOP_MOTION=0`, or `/tapeloop motion off`).
- **Because the header scrolls away (fact 1),** the compact header is the first line of the widget above the editor, from the first agent run on. **Because of fact 2,** in regular mode the banner freezes when work starts: it keeps its last picture and never changes again. In fullscreen mode it stays live.
- **Colour.** 24-bit where pi-tui says truecolor; on 256 colours the wafer uses a curated ring of xterm colours (nearest-colour mapping turned the iridescence into noise); with `NO_COLOR`, `TERM=dumb` or `FORCE_COLOR=0` TapeLoop's components draw no colour and the dies are drawn in the default foreground; `TAPELOOP_ASCII=1` or a non-UTF-8 locale gives ASCII stand-ins of the same width.
- **Gaps between dies** are one empty pixel in both directions. Gap pixels never get a colour: a cell holding a gap pixel sets only a foreground, so the terminal's own background shows through, on any background and in both themes. There is no fill behind the wafer and no border.
- **Rail node shapes** carry the stage's role: circles for design stages, diamonds for advisory ones (label dim and italic, and links run through an unpassed advisory stage), squares for setup stages; `✗` failed, `◌` stale and `◐` local and CI disagreeing for every role; `◎` when ready to submit.
- **Themes** `tapeloop-dark` and `tapeloop-light` take the mock's colours. The launcher passes `--use-theme tapeloop-light/tapeloop-dark` unless Pi's settings name a theme or `--use-theme` is given; no setting is written.
- **Tool rows** for every `tt_` tool come from `registerToolRenderer` in the ui extension (fact 5): the result slot draws the whole row, so a collapsed row is one line as in the mock.
- **Viewer findings** are saved by the CI library in `.tapeloop/ci/viewer.json`, tied to the job id, so the dashboard shows the cause and offer offline.
- **No-model wording.** The launcher rewrites the login help on stderr; the ui extension finds Pi's message among the newest chat entries and rewords it in place (fact 7). When the message is not found, or the tree is not shaped as expected, it does nothing and never throws. The check is part of the pi-upgrade-gate suite. Without a model the welcome card also says how to log in, so the user is covered even when the rewording fails.
- **Dashboard shortcut.** `/dash` is the main way in. The shortcut is the `ui.dashboardKey` setting, in Pi's key syntax (`""` for none), F2 by default. Apple documents that Option-D in Terminal works only with "Use Option as Meta key" turned on, and iTerm2 recommends changing the Option key from Normal to Esc+, so with default settings Option does not send Alt and `ctrl+alt+d` would not arrive. pi-tui parses F1 to F12. On Mac laptop keyboards with default settings F2 is fn+F2.
- **Skill aliases** are `extensions/ui/skill-aliases.json`. Names Pi or TapeLoop owns are refused (Pi's list is checked against its `docs/slash-commands.md` and `core/slash-commands.js` by a test); other extensions' names cannot be checked at load (fact 8).
- **Inline images:** not built (fact 4 makes it possible later).

## Consequences

- The UI depends on two Pi internals: the order of call and result renderers in a tool row, and where Pi puts its no-model message. Both are covered by tests that run the real launcher.
- In regular mode the banner shows the state at the first prompt; the compact header, rail and footer are the live view.
- `ui-states.ts` builds a project in each state through the real project model; snapshot tests render every component from those projects, and `TAPELOOP_CAPTURE_DIR` records real terminal sessions for replay.

## Owner's decisions (2026-11-24)

1. **Wafer:** decoration only, always three by three and all lit, separated by one empty pixel showing the terminal's background; no thin-line gap mode and no `ui.waferGaps` setting; dies shrink, the grid does not. The mock (`docs/design/ui-reference.html`) was changed to match.
2. **Rail shapes** (diamonds for advisory, squares for setup): accepted.
3. **Freezing the banner in regular mode:** accepted; clearing scrollback would be worse.
4. **TapeLoop themes by default** when the user has not picked one: accepted.
5. **Dashboard shortcut:** `/dash` stays the main way in; the shortcut is a setting, F2 by default (Decision, above).
6. **Rewording Pi's no-model message** through its component tree: accepted on three conditions, all met: it never throws, the check is in the pi-upgrade-gate suite, and the welcome card says how to log in.
7. Recorded in CLAUDE.md.

The UI has been viewed only in xterm.js. `docs/terminal-checklist.md` lists what to check by hand in Terminal.app, iTerm2 and Ghostty.

## Amendments

### 2026-11-24: the wafer is removed; the banner is text only

Decided by the project owner after reviewing the captures.

The wafer was built twice: first as a progress meter (one die per stage, lit, amber, red or dark, with thin partial-block gaps), then as decoration (nine lit dies one empty pixel apart). Both were reviewed in real-session captures and removed in favour of a text-only banner, because it is cleaner and easier to maintain.

What changed:

- **The banner** is the TAPELOOP wordmark with the subtitle directly under it, left-aligned, then the project card and command hints. The wordmark is unchanged: block letters with a drop shadow, one colour, near-white on dark themes and near-black on light ones.
- **Widths** come from the wordmark: the six-row wordmark from 68 columns (its 67 columns plus the margin), the three-row wordmark from 37 columns (the 36-column subtitle plus the margin, since the subtitle is wider than the 31-column compact wordmark), and plain text below 37.
- **The compact header** has no wafer mark: it starts with "TapeLoop" in the wordmark's colour, then the project title, top module, template and tile size.
- **Note, 2026-11-26:** the compact header no longer starts with "TapeLoop". It starts at the left margin with the project's title, then the top module, PDK and tile size, in the same colours and separators; outside a project there is no line at all, since the footer already says there is no project. The rail, the input box and the footer keep their rows, and the welcome banner is unchanged. When the line does not fit, the top module is shortened first (it used to be cut from the end, losing the PDK and tile size first), then the line is cut; it never wraps. Tested in `packages/tapeloop-pack/test/ui-units.test.ts`, the header snapshots, and `packages/cli/test/launcher/compact-header.test.ts` at 100, 60 and 50 columns and outside a project.
- **The dashboard's tile grid** fills its cells with the theme's accent colour, red over 100 percent.
- **Removed:** the wafer's drawing code, its colour functions (HSL and the colour mix), the 256-colour wafer palette, the animation loop, the frame-rate cap, the `ui.motion` and `ui.maxFps` settings, `TAPELOOP_MOTION`, `/tapeloop motion`, and their tests and snapshots. The colour depth detection, the painter and the mock's logo colours stay: the wordmark and the compact header use them.
- **Nothing in the UI animates** except Pi's working indicator and a running tool's streamed progress. The footer shows when a running stage started ("running since 14:02") instead of a clock that ticks every second.

The Decision above describes the wafer as it was; this amendment supersedes those parts (the banner, the gaps between dies, the wafer's colour handling and its movement). The rest stands.

### 2026-11-25: Pi's startup listing is hidden by default

Decided by the project owner (first UI-polish change).

At startup Pi printed its resource listing under the banner: `[Context]`, `[Skills]` with every skill's name, `[Prompts]` and `[Extensions]`. It read as debug output, was not part of the approved look, and at 60 columns in fullscreen mode it pushed the banner out of view before it was drawn.

Facts, from Pi 1.6.0 (`docs/settings.md`, `dist/modes/interactive/interactive-mode.js`, `dist/core/settings-manager.js`):

1. `quietStartup` is `false` (default), `true` or `"header"`. `true` also hides the header, which carries TapeLoop's banner. `"header"` keeps the header and hides only the model scope line and the listing (`shouldShowStartupDetails`).
2. When the listing is hidden, `showLoadedResources` still shows problems (`showDiagnosticsWhenQuiet`): `[Skill warnings]`, `[Prompt conflicts]`, `[Extension issues]` (load errors, warnings, command and shortcut conflicts) and `[Theme conflicts]`, at startup and after `/reload`. A context file Pi cannot read is reported on stderr whatever the setting. `--verbose` shows the listing whatever the setting.
3. Pi has no command-line flag for `quietStartup`, and extensions can read settings but not change them. `SettingsManager` is exported, and every reader goes through `getQuietStartup()`.
4. Extensions get the commands (`pi.getCommands()`, skills included as `skill:<name>`) and tools (`pi.getAllTools()`) with their source paths, but no list of loaded extensions.

Decision:

- **`"header"` is TapeLoop's default**, applied like the default theme: in effect only when the user has not chosen, and never written. The launcher wraps `SettingsManager.prototype.getQuietStartup` in memory (`defaultQuietStartup` in `packages/cli/src/launch.ts`): when neither the user's Pi settings (`~/.tapeloop/agent/settings.json`) nor the project's set `quietStartup`, it returns `"header"`; otherwise Pi's own reading. A choice made in `/settings` is written by Pi and wins from then on.
- **`ui.startupListing: true`** in `~/.tapeloop/tapeloop.json` turns the default off, so Pi's listing returns, for debugging. `tapeloop --verbose` also shows it for one run.
- **`/tapeloop`** prints the pack version, the extensions that registered a command or tool (by fact 4, an extension that registers neither, such as a provider-only one, is not listed; all six of the pack's are), and the number of skills; `/tapeloop skills` adds their names.
- **Tests:** the pi-upgrade-gate suite checks that the listing is hidden by default with no setting written, returns with `quietStartup: false` and with `ui.startupListing`, and that a broken skill's warning still shows. The check that the pack's extensions loaded moved from the listing to `/tapeloop` (TUI, print and RPC modes).

Consequences: the launcher depends on one more Pi internal, the name and use of `getQuietStartup`; the gate tests above fail if a Pi bump changes it. The banner, project card and command hints are unchanged.

### 2026-11-25: one box border, with corners joined to their lines

Decided by the project owner (second UI-polish change).

Every box drew its top border as corner, space, title, as in `╭ Dashboard ────── esc close ╮`, so each top corner sat beside a space and looked like a detached hook. The project card, the no-project card, the dashboard and the pin planner shared `card()` in `extensions/ui/box.ts`; the template chooser drew its own cards in `template-chooser.ts`. Pi's own dialogs (`ctx.ui.confirm`, `select` and `input`, which the guard, CI, doctor and project creation use) and TapeLoop's question tool draw full-width horizontal rules with no corners, so they had no detached corners.

Decision:

- **One helper.** `box()` in `extensions/ui/box.ts` is the only definition of a box border; `card()` is `box()` with the theme's dim border and an accent title, and the chooser's cards call `box()` directly. `rule()` draws a horizontal rule in the same line character; the question tool uses it.
- **Corners join lines.** The top border is a corner, a line, a space, the title, a space, a line filling the width and, with a hint, a space, the hint, a space and a line, then the corner: `╭─ Dashboard ────────────── esc close ─╮`. The bottom border is unbroken, and every row between them has a vertical line at both ends.
- **Exact widths.** Every row is exactly the box's width in display columns (colour takes none, a wide character two). A long title is cut with an ellipsis; the hint is dropped before the title is cut, and a box may offer shorter hints to fall back on (the dashboard falls back to `esc close` or `esc back`, because the joined corners take one more column and at 60 columns its full key hint no longer fits beside a project title); control characters in a title become spaces. Below 8 columns (`MIN_BOX_WIDTH`) there is no border: the title and rows are clipped.
- **Selection.** A selected chooser card colours its whole border, corners included, in the accent colour; its shape does not change (its title stays bold, as before).
- **`ui.corners`** in `~/.tapeloop/tapeloop.json`: `"round"` (default, `╭╮╰╯`) or `"square"` (`┌┐└┘`). The ASCII glyph set keeps `+`, `-` and `|`. The chooser, which is opened from the core extension, reads the setting and the terminal's glyph set itself; before, it always drew Unicode.
- **Tests.** `test/box-geometry.ts` checks every box in a rendering: no corner beside a space, both borders reaching both corners, straight sides, equal widths. It runs on the helper's snapshot (`__snapshots__/box/boxes.txt`: round and square, from 8 columns, with a long title, a title with wide characters and a hint), on every component in every UI state from 12 to 140 columns with both corner styles, and on the chooser from 24 to 140 columns with each card selected.
- The mock (`docs/design/ui-reference.html`) draws the same border and has a Corners control; the terminal checklist lists the square corners and a corner check.

### 2026-11-26: one panel for every dialog and overlay

Decided by the project owner (third UI-polish change).

The template chooser's heading, cards and key hints started in the overlay's first column and ended in its last, so the content touched the overlay's edge and the screen behind showed right beside it. Overlays had no background of their own. The cards had no gap between them.

Facts, from Pi 1.6.0 (`dist/core/extensions/types.d.ts`, `dist/modes/interactive/interactive-mode.js`, `components/extension-selector.js`, `extension-input.js`, `theme/theme-tokens.d.ts`; pi-tui `dist/tui.js`):

1. Pi's `ctx.ui.select`, `confirm` and `input` take only `signal` and `timeout`. They draw a full-width rule, the title and options indented one column, and a rule, with no background. Their layout is fixed in Pi's code.
2. Pi's theme tokens are colours only (foreground and background); no token sets padding or spacing.
3. `ctx.ui.custom` is Pi's supported way for an extension to show its own component, in place of the editor or as an overlay, with `blocked` to report a question or permission wait as Pi's dialogs do.
4. pi-tui composites an overlay at its width, clamped to the terminal (`minWidth` included), and cuts it at `maxHeight`.

Decision:

- **One panel.** `panel()` in `extensions/ui/panel.ts` is the only frame for dialogs and overlays: the template chooser, the dashboard, the pin planner, the question tool, and TapeLoop's select, confirm and input dialogs. It owns the padding and the background.
- **Padding.** Two blank columns at each side and one blank row above and below the content, part of the panel and filled with its background, the theme's `customMessageBg` (`raised` in TapeLoop's themes), opened again after any reset inside a row. With colour off the panel is plain spaces.
- **Narrow terminals.** Each dialog declares the width its content needs uncut (`boxNeed`, `chooserNeed`, `dashboardNeed`, `pinsNeed`, and the option and hint widths of the question tool and dialogs). Where the panel is narrower than that plus four columns, the side padding is one column; only then is content cut. Overlays ask for that width (`minWidth`), so they grow up to the terminal's width before the padding narrows. Every row is exactly the panel's width, so no line wraps; cut to a height, a panel keeps its bottom padding.
- **Even spacing.** `stack()` puts one blank row (`STACK_GAP`) between every pair of stacked boxes; the chooser's cards use it, and a blank row now separates the last card from the key hint. When the panel is too short for every card, the chooser shows the cards around the selected one and its hint says which (`2-4 of 4`). Its hint falls back to shorter forms instead of being cut. No other dialog stacks boxes.
- **Pi's dialogs.** By facts 1 and 2 their padding cannot be set. By fact 3, TapeLoop now draws its own select, confirm and input (`extensions/ui/dialogs.ts`) in the TUI, in the editor's place where Pi's sit, with the same keys and results; RPC, print and JSON modes, and any call with a timeout, still get Pi's dialogs unchanged. Every TapeLoop dialog goes through it: the guard, `/ship` and CI setup and recovery, doctor, the chip tools' setup confirmation, project creation and `/agents`. Dialogs Pi itself opens are unchanged and keep Pi's look: `/settings`, `/model`, `/login`, `/resume`, `/tree`'s "Summarize branch?", session import, MCP setup and the missing-session-directory prompt.
- **The question tool** drops its two horizontal rules: the panel's background marks its edges. `rule()` is removed from `box.ts`.
- **The dashboard's Ready row** wraps its list of blockers under its label instead of cutting it, so it sets no width; otherwise it would have forced one-column padding at every width.
- **Tests.** `test/panel-geometry.ts` fails when content sits in the padding, a row is not the panel's width, or a cell of the panel lacks its background. It runs on the panel's snapshot (`__snapshots__/panel/panels.txt`), on the chooser, question tool and dialogs from 12 or 24 to 140 columns in both themes, and on the dashboard and pin planner in every UI state; two columns are required wherever the content fits beside them. The chooser's card gaps are checked at every width.
- The mock (`docs/design/ui-reference.html`) draws the same panel and adds the template chooser, a confirmation and 50 columns; the terminal checklist has a section for dialogs and overlays.

Consequences: TapeLoop's dialogs no longer look like Pi's own, which keep their rules; a Pi bump that changes `ctx.ui.custom` or the `tui.select.*` key names affects them, and the launcher tests that drive the chooser and the project wizard cover them.

### 2026-11-26: creating a project is one form in one panel

Decided by the project owner (fourth UI-polish change).

In the TUI, `/new-project` opened the template chooser overlay, then one dialog per value (title, author, description, tile size, top module, pins, directory and its questions, where the project lives, the GitHub name and visibility) and a "Create this project?" dialog. Between values one dialog closed and the next opened, so the screen behind flashed through and the panel jumped.

Decision:

- **One form, one panel.** In the TUI, `/new-project` (and `tapeloop new` in a terminal, which opens it) shows one overlay that opens once and stays until the project is created or the form is cancelled (`extensions/ui/project-form.ts`). The steps, their order and their validation are `ProjectForm` in `packages/shared/src/project/form.ts`: the same checks as the dialog wizard (`textFieldProblems`, `topModuleProblems`, the pin list, `resolveLocation` and `checkLocation`, `githubRepoProblems`), and a test shows both make the same request from the same answers. RPC mode keeps the dialog wizard (`runWizard`), one dialog per question; print and JSON modes are unchanged.
- **Steady size and place.** The panel is 80% of the terminal's width (at least the template cards' width plus padding, never more than the terminal) and `FORM_ROWS` (35) rows tall, or 90% of the terminal's rows when that is less, for every step, so its position never changes. Each step fills the same rows: when there is less room, the answers box shows the latest answers under "… N earlier", and long choice lists scroll. Unchanged lines are returned unchanged, so pi-tui repaints only from the first changed line to the last.
- **Each step** shows the header with progress ("New project · step 3 of 10"; 12 steps with GitHub), the answers so far in a "Project configuration" box (renamed from "So far", 2026-11-26), dimmed, the field's label and a one-line hint, the input or the choices (the template step shows the highlighted template's card, whole or not at all), and the keys: enter next, shift+tab back, esc cancel.
- **Going back** (shift+tab) keeps every later answer; returning to a step puts its answer in the input. An answer the change makes invalid (a tile size the new template does not offer) is cleared and asked again.
- **Validation in place.** A refused value shows its reason under the field and the step stays; the directory's questions (parents to create, an enclosing git repository) are asked in the same panel (enter yes, esc to change the path).
- **The last step** is the summary, `describeRequest`'s text, in the same panel, with Create and Cancel.
- **Cancelling** (esc, or Cancel on the summary) closes at once when nothing was entered; otherwise it asks once, in the panel: enter discards, esc keeps editing. Values from flags do not count as entered.
- **Other chains.** `/ci-setup`'s "Make … public?" followed at once by "Type … to confirm" is now one panel (`typedConfirmDialog` in `ui/dialogs.ts`): the consequences, then the name typed back, with a mismatch said under the input; elsewhere Pi's confirm and input as before. The tool setup rounds (`preflight` in `eda/run-tool.ts`, up to four confirmations) and `/doctor`'s one confirmation per fix are left as they are: commands run between the dialogs (downloads, builds), and each question depends on what the previous fix did, so closing the dialog while they run is right. `/new-project`'s "Push the first commit?" comes after the project is created, not inside the form. RPC's sequences (the wizard, `/pins`, the question tool) stay.
- **Removed:** the template chooser overlay (`createTemplateChooser`, `renderChooser`), and with it `stack()` and `firstThatFits()` in `panel.ts`, which only it used; the card (`renderCard`) stays and the form shows it. This supersedes ADR 0002's "the template chooser is a `ctx.ui.custom()` overlay of cards" and the 2026-11-26 panel amendment's chooser items.
- **Tests.** `packages/shared/test/form.test.ts` (steps, validation, going back, flags, the summary, the same request as the wizard); `packages/tapeloop-pack/test/project-form.test.ts` (the same width and height at every step from 50 to 120 columns in both themes, panel and box geometry, answers dimmed, errors and questions in place, going back, cancelling); `packages/cli/test/launcher/new-project-form.test.ts`, which walks the whole form in a pseudo-terminal at 100 and 60 columns with a validation error and a step back, replays the output frame by frame into `@xterm/headless` (`test/screen.ts`; pi-tui ends each frame with `ESC[?2026l`), and fails if any frame lacks the panel or shows it at another position or size.
- The mock (`docs/design/ui-reference.html`) shows the form at three steps; the terminal checklist checks it by hand.

### 2026-11-26: one spacing rule for the form and the dialogs

Decided by the project owner (fifth UI-polish change). The form put two blank rows between a step's hint and its input, because the hint was always given two rows. Now `layout()` in `extensions/ui/panel.ts` is the one place vertical spacing is decided: blocks (the header, a box, the label with its hint, the input or choices, a card, an error or a question) one blank row apart (`BLOCK_GAP`), then the keys after one more blank row; with a fixed height, spare rows go at the bottom, above the keys, never between a label and its input. The form keeps its 35 rows, position and box heights, so the label stays on the same row through every step but the summary, which now shows its label and hint like the other steps. The select, input and typed-confirmation (making a repository public) dialogs use the same `layout()`; the typed confirmation gains a blank row between "Type … to confirm." and its input. `project-form.test.ts` checks exactly one blank row between hint and input, and no two-row gap anywhere else, on every step and state at five widths; `__snapshots__/form/steps.txt` keeps every step.

### 2026-11-26: a clean exit, and `ui.exit`

Decided by the project owner (seventh UI-polish change). After TapeLoop exited, the banner, the project card, the command hints, the empty input box and its rules and the footer stayed above the shell prompt.

Facts, from Pi 1.6.0 (`docs/settings.md`; `dist/modes/interactive/interactive-mode.js`, `stop`, `stopInteractiveTui`, `shutdown`, `uncaughtCrash`, `registerSignalHandlers`, `formatResumeCommand`; pi-tui `dist/tui.js`, `tui-alt-screen.js`, `tui-main-screen.js`, `terminal.js`), checked in a pseudo-terminal:

1. **Fullscreen mode** (`tuiMode`, Pi's default) draws on the terminal's alternate screen. At exit `fullscreenExitOutput` decides what is left: "transcript" (Pi's default) switches to the regular renderer and prints the whole document into the terminal, banner, chat, widgets (the rail), the input box and the footer included, which is what was left; "resume-hint" leaves the alternate screen, so the shell's screen comes back as it was.
2. **Regular mode** draws in the terminal's own output, which becomes its scrollback. At exit Pi draws nothing more and moves the cursor below the document; everything stays.
3. **On a quit** (`/quit`, Ctrl+D, Ctrl+C twice, an extension's `shutdown()`) Pi stops the TUI, then emits `session_shutdown`, then prints "To resume this session:" and `tapeloop --session <id>`, only when the session file exists. **On SIGTERM or SIGHUP** it emits `session_shutdown` first (disposing extensions, which resets the editor and aborts the running turn), then stops the TUI, and prints no hint. SIGINT is not handled (Ctrl+C is a key in raw mode), so `kill -INT` ended the process without restoring the terminal. **On an uncaught exception** it stops the TUI without keeping the screen (in fullscreen, the whole document is printed) and then prints the error.
4. **Pi's terminal stop** shows the cursor and turns off bracketed paste, the Kitty keyboard protocol, modifyOtherKeys and, in fullscreen, mouse and focus reporting, and the alternate screen. It sets the terminal title and never restores it.
5. **Supported means:** extensions get `session_shutdown`, the TUI object (`render`, `renderNow`, `stop`), the editor API and the turn's abort signal; nothing runs before Pi's own exit drawing. Lines already in the terminal's scrollback cannot be erased by a program.

Decision (no change to how the session is displayed: Pi's fullscreen default already uses the alternate screen):

- **`ui.exit`** in `~/.tapeloop/tapeloop.json`: **"clear"** (the default) or **"keep"**. The launcher makes it Pi's default for `fullscreenExitOutput` in memory, as with `quietStartup`: "clear" gives "resume-hint", "keep" gives "transcript"; a value in the user's or the project's Pi settings wins, and nothing is written.
- **Before Pi draws anything for the exit** the launcher marks it: it wraps `InteractiveMode.prototype.stop` (which starts every graceful exit) to set a process-wide flag and emit `tapeloop:exit`, and wraps `CustomEditor.prototype.render` to give no rows once the flag is set (Pi resets the editor while disposing extensions on a signal, so an editor set through the editor API would not survive). The ui extension's live parts (`live()` in `extensions/ui/exit.ts`: the rail and compact header, the footer, `/dash`, `/pins`, the question tool, every dialog, the new-project form) render nothing from then on. So "keep" leaves the conversation (the banner, card and hints at its top, as they were drawn at the start, included) without the input box, footer, rail or any open panel.
- **The regular renderer** gets one more frame without the live parts when the exit begins. With "clear", after a quit (between Pi's stop and its resume hint, on `session_shutdown`), the extension erases the document from the row it began on when all of it is still on screen (`eraseDocument`); a document that has scrolled into the scrollback is left whole, since erasing only the visible part would leave half a conversation.
- **A crash** goes through the extension's own `uncaughtException` listener, ahead of Pi's: with "clear" in fullscreen it leaves the alternate screen (`tui.stop({ preserveScreen: true })`), otherwise it draws a last frame without the live parts; Pi's handler then prints the error, which stays on screen.
- **The terminal** is restored on every exit the process can run code for: the launcher, for interactive runs only, saves the title at start (`CSI 22;0 t`) and on `exit` restores it (`CSI 23;0 t`) after resetting mouse and focus reporting, bracketed paste, synchronized output, text styles and the cursor; a SIGINT from outside becomes Pi's graceful SIGTERM shutdown.
- **Dialogs follow the turn's abort signal**: the guard's dialogs, the chip tools' setup confirmation and the question tool pass `ctx.signal`, so an aborted run closes them. Without it, closing the terminal while a guard dialog was open left the process running (Pi's disposal waited for a tool that waited for an answer).
- **Unchanged:** print, JSON and RPC modes draw no interface; nothing here runs in them (`startsTui`, and `InteractiveMode` only exists in the TUI).
- **Cannot be cleaned up:** SIGKILL (no code runs; `reset` restores the terminal); in regular mode, whatever has scrolled into the terminal's scrollback; the title in terminals without a title stack.
- **Tests:** `packages/cli/test/launcher/exit.test.ts` runs the launcher in a pseudo-terminal and replays its output into `@xterm/headless` (`afterExit` in `test/screen.ts`) for `/quit`, Ctrl+C, Ctrl+D, SIGHUP with the new-project form open and with a guard dialog open, a cancelled tool run, SIGTERM, SIGINT and a crash, in fullscreen, plus "keep" and the regular renderer: no banner, card, hint, rail, input box, footer or panel line, at most the two-line resume note, the normal screen, the cursor shown, plain text, mouse, focus and bracketed paste off, the title restored, and a crash's error still on screen. Unit tests cover the launcher's wraps and `startsTui`, `live()` and `eraseDocument`; the pi-upgrade-gate suite checks the three wrapped methods and Pi's quit order.


### 2026-11-26: an information view for the form's steps, first for Pins

Beginners reaching the Pins step did not know what it asked for. The owner asked for a plain-words explanation from Tiny Tapeout's own facts, opened with a key, inside the form.

Decision:

- **One mechanism.** A step of `ProjectForm` may carry `info`, an `InfoDoc` (`packages/shared/src/project/pin-help.ts`: a title and blocks of headings, paragraphs, bullets, examples and sources). `extensions/ui/info-view.ts` draws any `InfoDoc` and scrolls it; the form needs nothing per step. Only the Pins step has one today.
- **Keys.** F1 opens the view at any time. i opens it only while a text field is empty (or on a choice step), so the letter stays typeable; the key hints say `i info` or `F1 info`, whichever applies. Esc, i or F1 return to the step with its text and cursor as they were.
- **Same panel.** The view replaces the step's contents in the panel, which keeps its width, height and position: the step line, the title, the text, the keys, with the shared spacing rule (`layout()`, `BLOCK_GAP`). Text longer than the panel scrolls with the arrow keys, page keys, home and end, and a line under it says which lines show and whether there is more above or below. A heading never ends a scrolled window cut from its text.
- **One source for the text.** `data/pin-help.json`, read only through `pin-help.ts`, holds the text in sections and blocks. Every block cites its sources, each with the text it quotes; every source has the date it was checked, and each page the SHA-256 of its text. Blocks are picked by the template's PDK or kind (`when`), so the SKY130 pad figures (3.3 V demo-board supply, inputs not 5 V tolerant, 4 mA drive, 66 MHz in and 33 MHz out, from https://tinytapeout.com/specs/gpio/) show only on sky130A templates, the analog path figures (under 500 Ω and 5 pF, 4 mA, from https://tinytapeout.com/specs/analog/) only on sky-analog, and the IHP and GF templates say that no official figures were found and link the specs page. The view ends with each page's address, the template's files at their pinned commit and the dates checked. The text before the limits is under 200 words on every template.
- **Facts used.** The pin counts and names come from the gpio page and each template's `info.yaml`; the Verilog ports from the template's `src/project.v`; how a design sets a `uio` pin's direction (`uio_oe`, 1 = output, 0 = input) from the template's `src/project.v` comment and https://tinytapeout.com/hdl/important/, since the gpio page does not explain it; the analog pins (`ua[0]` to `ua[5]`, in order, as many as `analog_pins` connect, each at a cost) from the analog page and the template. Every page and file was fetched on 2026-11-26.
- **Reused.** `/pins` opens the view with i (or F1, also while typing a label) in the planner's panel, at the planner's size. The pin-planning skill reads it as `skills/pin-planning/PINS.md`, generated from the data by `scripts/generate-docs.ts` (checked by `npm run check:docs`), instead of restating the pins.
- **One set of facts, a place's own sentences.** The facts are the same in every place; only sentences about the place itself differ, picked by `when.place` (`form`, `pins` or `reference`). The form says how much to enter now and gives an example line in its own format, under the title "Pins: what this step asks"; `/pins` says that names can be added or changed there at any time and that s saves them to info.yaml, under "Pins: what the names are for"; the skill's reference has neither. (Changed on the owner's request the same day: at first `/pins` showed the form's text, which spoke of the form and of how much to enter.)
- **Watched.** The weekly upstream report (`scripts/upstream-report.ts`) fetches each page, compares its text's SHA-256 with the recorded one and checks every quote, and lists a changed page or a lost quote for review.
- **Tests:** `packages/shared/test/pin-help.test.ts` (every fact has a source, a quote and a date; template quotes hold in the fixtures, which are the files at the pinned commits; TapeLoop quotes hold in its files; no SKY130 figure on another PDK; the order; under 200 words), `packages/tapeloop-pack/test/project-form.test.ts` (i types a letter when the field has text and opens the view when empty, F1 always, the text survives, the panel's size and frame at 60 to 100 columns in both themes, scrolling, snapshots of every template at 100 and 60 columns), `ui-units.test.ts` (`/pins`), `scripts/test/upstream-report.test.ts`, and `packages/cli/test/launcher/new-project-info.test.ts`, which checks in a terminal that the panel's rectangle does not move.

Other steps that would benefit from one, not written yet: **Template** (what a template and a shuttle are, digital against analog, and the shuttle's status), **Tile size** (what a tile is, the area per PDK and the price), **Top module** (why the name must be unique and start with `tt_um_`, where it appears), and **Where it lives** (local repository against GitHub, and what is pushed when).

### 2026-11-26: from Create to the new project's screen

When `/new-project` opens the project it created (ADR 0002, Amendments, 2026-11-26), the screen goes from the form to the new project's welcome screen with nothing in between.

- **The creation cover.** On Create, before the form closes, a full-screen overlay takes its place: the form's panel at the same position and size, headed "New project · creating", listing the steps as they run, and blank around it. It is shown with pi-tui's `showOverlay` on the TUI itself, not through `ctx.ui.custom`, because a session switch removes those overlays (`resetExtensionUI`) and would show what Pi draws while it loads the new runtime: its own header and its default footer with the old directory. The cover is removed only after the new session's header, rail and footer are in place.
- **Questions under the cover.** The push question and the "Open the new project?" question are drawn as centred overlays on top of it (`DialogOptions.overlay`), since an inline dialog takes the editor's place, which the cover hides.
- **The first line.** Pi's "Resumed session" status line is replaced in place by TapeLoop's note, "Opened <dir>: a new project from <template>.", with the GitHub result when there is one.
- **Exit.** The clean exit holds: nothing from the first session is printed. When the session ends in another directory than the shell's, the closing note has one more line than before, "Your shell is still in <dir>. To work in the project: cd <project>", after Pi's two-line note on resuming; so at most three lines. Note, 2026-11-26 (later the same day): that extra line is removed at the owner's request (ADR 0002, Amendments), so exit is again at most Pi's two-line note, and nothing when there is no session worth resuming.
- **Regular mode.** In Pi's regular renderer the old session's lines that already scrolled into the terminal's scrollback stay there; only fullscreen mode, Pi's default, hides them.

### 2026-11-26: the agent's activity, folded into one line

The conversation drew every step of the agent as its own block (each read, each command with its output, each tool call), which pushed the answer off screen. The owner asked for the activity to be folded by default, as OpenCode does, into one dim line of counts that opens on demand.

What Pi 1.6.0 allows (`docs/extensions.md`, the named examples, and the source at the pin):

1. **A tool row can be drawn as nothing.** `pi.registerToolRenderer` chooses the renderers of every tool, built-in or not (`next()` gives the ones it would otherwise use). Pi reads a row's `renderShell`, `renderCall` and `renderResult` from that object on every update (`tool-execution.js`, `updateDisplay`), and a row with `renderShell: "self"` whose components draw nothing takes no rows at all, not even its blank line (`render`). Drawn, a "self" row has one blank line above it.
2. **A group's line can be drawn and updated.** A component's `render` runs on every frame, so the first row of a group can draw a line computed from the session's history and what is streaming at that moment.
3. **The expand key** (`app.tools.expand`, ctrl+o) sets one state, `toolOutputExpanded` (`ctx.ui.getToolsExpanded()`), before it updates every expandable row in the chat. It reaches tool rows and custom entries, not assistant messages.
4. **Thinking cannot be folded the same way.** Pi draws thinking inside the assistant message component, which no extension renders and the expand key does not reach. The only control is Pi's own `hideThinkingBlock` (ctrl+t, a saved setting) with one hidden-thinking label for every run, so a run of thinking with no tool call after it would either vanish with no line to open, or leave a second line.
5. **Skill loads** by the model are `read` calls of a skill's `SKILL.md`, so they can be counted apart from other reads.

Decision:

- **The fold** (`extensions/ui/activity.ts`, `ui.activity` "summary" by default). Tool rows between pieces of the agent's own text form a group, worked out from the session's branch plus the message and results still streaming. The group's first row draws one line, `+ 1 command, 1 edit, 1 read, 4 tools`, in the dim colour, its counts in the order commands, edits, thoughts, reads, skills, tools, zeros left out, singular and plural right; reads and searches (`read`, `grep`, `find`, `ls`) count as reads, `edit` and `write` as edits, a `read` of a `SKILL.md` as a skill, everything else (chip tools, sub-agents, MCP tools) as tools. A failure is added in the warning colour, `, 1 failed`: a tool whose result is an error, or a chip tool whose status is "failed"; a shell command that exits non-zero is not flagged. The session's first line ends with the key, ` · ctrl+o to expand`, from Pi's keybindings. The line is one row at every width: the key goes first, then whole counts from the end (marked `…`); the failure stays when it fits. Clicking the line opens everything, as the key does.
- **How it is drawn.** The fold wraps every tool's renderers (registered before the chip tools' own, so opening shows theirs). Each row gets its own object whose `renderShell` is a getter: on its first read, which is the row's constructor choosing its container, it gives the row's own shell; afterwards "self" while folded and the row's own shell when opened, with `renderCall` and `renderResult` switching with it. So an opened row is drawn exactly as Pi draws it. A consumer that never reads `renderShell`, such as `/export`'s HTML, always gets the row's own renderers.
- **Opening** is Pi's expand key: every block, in order, with Pi's expanded output; pressed again, the lines come back. Folding changes only what is drawn.
- **Never folded:** the agent's text and thinking (drawn by Pi), the `question` tool, a tool whose result carries a guard message, the evidence check's notes (custom messages, not tool rows), every tool call of a message that stopped with an error or was aborted, and a tool that failed as the last thing of a run that stopped. Each is drawn as before and ends a group. Visible thinking ends a group too, so the line never stands for blocks drawn on the other side of it.
- **While it runs.** A chip tool or sub-agents, or any tool streaming a chip tool's progress, keep their live row until they finish, then fold into the count. The working indicator's line says what is running now for every tool ("reading src/project.v", "$ make -C test", "tt_harden · step 19 of 70 · tap endcap insertion"), with the elapsed time from the first second; with `ui.activity` "full" it shows the chip tools only, as before.
- **The same everywhere.** A resumed session, a session opened from a handoff, another branch (`/tree`) and a resize draw the same lines, because they are worked out from the session's own history. Print, JSON and RPC output is unchanged: the renderers are only used in the TUI.
- **Not done: thoughts.** Thinking is not folded or counted, for the reason in point 4. The line's order keeps a place for thoughts, so counting them needs only the grouping, if Pi ever lets an extension draw or hide a thinking run.
- **Pi internals** this relies on are checked by the pi-upgrade-gate suite ("what folding the agent's activity relies on"): the row's constructor reads `renderShell` first and each update reads all three again; a "self" row drawing nothing takes no rows; every row gets its renderers from `getRegisteredToolDefinition`; the expand key sets its state before updating the rows; the HTML export never reads `renderShell`; and the assistant message does not take the expand key.
- **Tests:** `packages/tapeloop-pack/test/activity.test.ts` (categories, the line and its snapshot at 100 and 60 columns in both themes with one too long, the groups and everything never folded), and `packages/cli/test/launcher/activity.test.ts` (a turn with thinking, a sentence, a read, a command, an edit and four tools shows one line, one blank row from the text on each side, then opens and folds again; a resumed session draws the same; a failed chip tool is flagged in its colour; a running harden's progress stays until it ends; `ui.activity` "full"; print mode's output is the same either way).
