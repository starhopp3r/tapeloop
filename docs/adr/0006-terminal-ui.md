# 0006. Show where the project stands in Pi's header, widget area and footer, from the project model

- Status: Proposed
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
- **The banner** is Pi's header: the wafer, the wordmark and subtitle, then the project card and four command hints (or how to start a project). The wafer has one die per stage before submit (3×3 digital, 4×3 analog; outside a project all lit), folds to 2×2 below about 85 columns, and becomes plain text below 50. It moves for 2.5 s at startup and while a tool works, at most `ui.maxFps` frames a second, never when idle and never with `ui.motion` off (`~/.tapeloop/tapeloop.json`, `TAPELOOP_MOTION=0`, or `/tapeloop motion off`).
- **Because the header scrolls away (fact 1),** the compact header is the first line of the widget above the editor, from the first agent run on. **Because of fact 2,** in regular mode the banner freezes when work starts: it keeps its last picture and never changes again. In fullscreen mode it stays live.
- **Colour.** 24-bit where pi-tui says truecolor; on 256 colours the wafer uses a curated ring of xterm colours (nearest-colour mapping turned the iridescence into noise); with `NO_COLOR`, `TERM=dumb` or `FORCE_COLOR=0` TapeLoop's components draw no colour and the wafer uses shade characters; `TAPELOOP_ASCII=1` or a non-UTF-8 locale gives ASCII stand-ins of the same width.
- **Gaps between dies** are thin lines drawn with `▕` and `▁` in the cells along die edges, which give up their two-pixel split. `ui.waferGaps: "square"` draws one-pixel gaps instead.
- **Rail node shapes** carry the stage's role: circles for design stages, diamonds for advisory ones (label dim and italic, and links run through an unpassed advisory stage), squares for setup stages; `✗` failed, `◌` stale and `◐` local and CI disagreeing for every role; `◎` when ready to submit.
- **Themes** `tapeloop-dark` and `tapeloop-light` take the mock's colours. The launcher passes `--use-theme tapeloop-light/tapeloop-dark` unless Pi's settings name a theme or `--use-theme` is given; no setting is written.
- **Tool rows** for every `tt_` tool come from `registerToolRenderer` in the ui extension (fact 5): the result slot draws the whole row, so a collapsed row is one line as in the mock.
- **Viewer findings** are saved by the CI library in `.tapeloop/ci/viewer.json`, tied to the job id, so the dashboard shows the cause and offer offline.
- **No-model wording.** The launcher rewrites the login help on stderr; the ui extension finds Pi's message among the newest chat entries and rewords it in place (fact 7). A launcher test fails if a Pi release moves it.
- **Skill aliases** are `extensions/ui/skill-aliases.json`. Names Pi or TapeLoop owns are refused (Pi's list is checked against its `docs/slash-commands.md` and `core/slash-commands.js` by a test); other extensions' names cannot be checked at load (fact 8).
- **Inline images:** not built (fact 4 makes it possible later).

## Consequences

- The UI depends on two Pi internals: the order of call and result renderers in a tool row, and where Pi puts its no-model message. Both are covered by tests that run the real launcher.
- In regular mode the banner shows the state at the first prompt; the compact header, rail and footer are the live view.
- `ui-states.ts` builds a project in each state through the real project model; snapshot tests render every component from those projects, and `TAPELOOP_CAPTURE_DIR` records real terminal sessions for replay.
