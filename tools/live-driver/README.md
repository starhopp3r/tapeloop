# Live-run driver

A development tool for TapeLoop's live skill runs: it drives the built CLI over RPC with the logged-in provider, plays a hobbyist, and records what happened. It is not part of any published package (`packages/cli/test/unit/package-files.test.ts` checks that).

```sh
npm run build
node tools/live-driver/drive.mjs tools/live-driver/runs/13c-sim-judge.json 0
```

The second argument is what earlier runs of the session have spent, in dollars.

- **Questions** from the `question` tool get the first option, which skills make the recommended one.
- **Dialogs** (TapeLoop's guard, a chip tool's setup confirmation, any other confirm) are allowed only when the step's `expect` list names them: `kind` is `guard`, `setup` or `confirm`, and `match` is a regular expression tested against the dialog's title and text (a guard dialog's gate shows as `[git-commit]`). Anything else is **declined**, logged in full and reported as a finding. An expected dialog that never appeared is reported too, unless it is `optional`.
- **Declined on purpose**: an expected dialog with `"answer": "decline"` is one the hobbyist refuses (a guard check, an offer the run is meant to turn down). It is reported as expected, not as a finding.
- **Timed actions**: a step's `afterTool` (`{ "tool", "seconds", "action", "command" }`) acts that many seconds after the named tool starts: `abort` (as Esc), `kill` (SIGKILL TapeLoop; the run ends there, for resume tests) or `shell` (runs `command`, for example stopping the Docker daemon).
- **Files as Pi embeds them**: a step's `promptFile` is sent as `tapeloop @<file>` would send it (`<file name="…">` with the text), followed by `prompt` if there is one. RPC refuses `@file` arguments, so this is how a session starts from a handoff file over RPC.
- **Stops**: the run stops at a second unexpected dialog, and when total spending passes $3, or `LIVE_BUDGET` dollars when set (the owner raised it to $4 for the second chip session).
- **Output**: `<transcripts>/<name>.md` (the transcript), `.events.jsonl`, `.metrics.jsonl` (per step: questions, dialogs, turns, tokens, cost, tools), `.report.json` and `.stderr.log`. `project` and `transcripts` may start with `~/`.

`runs/` holds the run files of the chip-skills sessions (11 to 16) (ADR 0008, Amendments, 2026-11-25), with their expected dialogs. The projects they name are scratch, made by hand with `tapeloop new` as the ADR describes.

## The terminal UI: `tui.mjs`

`drive.mjs` speaks RPC, which never draws the TUI. `tui.mjs` runs the built CLI in a pseudo-terminal with the logged-in provider (Pi's fullscreen mode, so clicks reach it), keeps what a terminal would show in `@xterm/headless`, and takes one command at a time from whoever plays the hobbyist:

```sh
npm run build
LIVE_BUDGET=2 node tools/live-driver/tui.mjs start ~/tapeloop-live/ui-run ~/tapeloop-live/transcripts/ui-run 100 40 &
node tools/live-driver/tui.mjs send ~/tapeloop-live/transcripts/ui-run '{"keys":"/new-project\r"}'
node tools/live-driver/tui.mjs send ~/tapeloop-live/transcripts/ui-run '{"wait":"step 1 of","timeout":20000}'
node tools/live-driver/tui.mjs send ~/tapeloop-live/transcripts/ui-run '{"click":[3,12]}'
```

The paths are examples, and `start` makes the folders it is given. `~/tapeloop-live/ui-run` and `~/tapeloop-live/transcripts/ui-run` were not there on 2026-12-05, and no session's record shows a run in them, so they held no evidence. The live UI run the driver was built for is `~/tapeloop-live/ui-2026-11-26`, with its transcript in `~/tapeloop-live/transcripts/2026-11-26-ui-live/` (docs/e2e-report.md).

Commands: `keys` (typed as is: `\r` Enter, `\x1b` Esc), `click` (a 1-based cell, sent as an SGR press and release), `wait` (until the screen shows a text, or with `"gone": true` no longer shows it), `screen` and `cost`. Each answers with the screen and the spending so far, read from the session files Pi writes (sub-agents' costs added, ADR 0009). It sends Esc and then stops TapeLoop when spending passes `LIVE_BUDGET` dollars ($2 by default). Paths are absolute or start with `~/`. The output directory gets `raw.log` (everything TapeLoop wrote, for checking the terminal after exit), `transcript.md` (each command and the screen after it) and the control socket.
