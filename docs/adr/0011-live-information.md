# 0011. What TapeLoop only displays is read live; what it depends on stays pinned

- Status: Accepted
- Date: 2026-11-27

## Context

Until now every upstream fact lived in `data/versions.json`, including each template's shuttle status (`shuttleStatus`: open or not, the closing date, the day it was checked). The status was shown on the new-project form's template cards, by `tt_status`, at readiness and in the skills. A recorded date goes stale the day after a release. The sky shuttle closes on 30 November 2026, three days after 0.1.0 was prepared, and by then every copy of 0.1.0 would still say "open until 2026-11-30". The only fix was a new release, which is the wrong cost for a date.

The owner set the rule on 2026-11-27:

- Information TapeLoop only displays is fetched live when it starts.
- Anything TapeLoop's behaviour or tests depend on stays pinned in the codebase.
- Changes to the pinned facts reach the owner through a weekly report.

## Decision

### What is live

At startup, in the TUI only, TapeLoop reads in the background:

- **For every template's shuttle:**
  - open, closed or not open yet
  - its closing time and the days left
  - the tiles left
  - whether Tiny Tapeout lists a newer shuttle in the same series
- **Whether the template repository has moved past the pinned commit** TapeLoop was tested with.
- **Whether a newer TapeLoop is published on npm.** This counts only once the registry lists the running version too. Until TapeLoop is published, or if someone else held the name, the check stays silent.

### What stays pinned and is never changed by this

The template commit new projects are created from, tool and image versions, action refs, the sourced pin information (`data/pin-help.json`) and everything else in `data/versions.json`. A moved template is said, never followed: new projects still use the tested commit.

### Sources

All in `packages/shared/src/live/sources.ts`, one implementation shared with `tapeloop doctor --check-pins` and the weekly report.

| Source | Gives | Notes |
|---|---|---|
| Tiny Tapeout's shuttle API, `https://app.tinytapeout.com/api/shuttles/submission-stats` | exact deadlines (an instant, 20:00 UTC so far) and tile counts for every launched shuttle | Linked from the chips page as "data from the API". Preferred, being structured. |
| `https://tinytapeout.com/chips/` | shuttles not launched yet ("Future Chips", with an estimate such as "March 2027"); the reserved mark (†) | The API does not list future shuttles, so this page is still needed. |
| A template repository's HEAD | the current commit | Read over git's smart HTTP (`<repo>.git/info/refs?service=git-upload-pack`), which is what `git ls-remote` reads, not the rate-limited REST API. |
| The npm registry's abbreviated document for `tapeloop` | the latest release | |

### How it behaves

- **Startup never waits.**
  - The last values show at once, from the cache, else from the recorded `shuttleStatus`.
  - Every stale source is read at the same time, each with a 4 s timeout.
  - The views update in place when the answers arrive. They do not poll; a `tapeloop:live-changed` event tells them.
- **Cache.** `~/.tapeloop/live-info.json`, a name Pi does not read (`TAPELOOP_HOME_ENTRIES`, checked by the pi-upgrade-gate suite against Pi's names). It keeps each source's last good answer with the time it was read. A source read within 6 hours is not read again.
- **Derived when shown.** Values are worked out from the sources at the moment they are displayed, so "closes in 3 days" is right on any day, even from the cache.
- **Fallback.** A failed or changed source keeps its last good answer. With none, the recorded value stands in.
  - Anything not read within 6 hours is shown with the date it is from ("as of 25 November").
  - Nothing alarming is said offline.
- **Validation.** Every reader checks the shape and each value it keeps before using it: shuttle ids, ISO dates, estimates of a few plain words, counts, commit hashes, x.y.z versions. The cache is checked the same way when read.
  - Fetched content is data. Nothing but those fields is shown or reaches the model.
  - The skills no longer fetch the chips page themselves; they use `tt_status`.
- **Privacy.** The requests carry a generic `user-agent: tapeloop` and nothing about the user or the project.
- **Other modes.** Print, JSON and RPC make no request on their own; they show the cached or recorded values. Sub-agents run in JSON mode, so they never read either.
- **Turning it off.** `--no-startup-checks`, or `"startupChecks": false` in `~/.tapeloop/tapeloop.json`, turns all of it off.
- **Not telemetry.** This sends nothing about use. Telemetry stays off as before (ADR 0001).

### Where it shows

- **The new-project form's template card.** A closed shuttle is in the warning colour with "a project made now cannot be submitted to it". Also shown there: a newer shuttle, a moved template, and the summary step's shuttle line.
  - The card leaves out its summary, then its extra lines, when rows are short.
  - The form keeps the panel width it had (`SHUTTLE_LINE_COLUMNS`), so fresh values never move the panel.
- **The project card.** A shuttle line, in the warning colour when the shuttle is closed or a week or less is left.
- **For the model, with exact dates (`shuttleFacts`):**
  - `tt_status`, readiness and the per-turn part of the domain prompt, with each template's shuttle outside a project.
  - The model is told to quote shuttle dates only from there.
- **`tapeloop new --help` and the RPC template list.**

Wording is plain: "closes in 3 days (30 November, 20:00 UTC)", "closes today", "closed on 30 November", "not open yet, expected March 2027". Dates are UTC, as Tiny Tapeout gives them.

### Notices

One line each, shown once per session where relevant, through `ctx.ui.notify`: never a dialog and never "press any key".

| Notice | Where |
|---|---|
| The project's shuttle has closed | in that project |
| A template's shuttle has closed | when creating a project, before anything is chosen |
| A template moved upstream: new projects still use the tested version; updating TapeLoop is how to get the new one | when creating a project |
| A newer TapeLoop, with `npm install -g tapeloop@latest` | anywhere |

Print and JSON `/new-project` print the closed-shuttle line for the template they were given.

### The weekly report

`.github/workflows/upstream.yml` and `scripts/upstream-report.ts` sort what moved into two sections:

- **"Needs a codebase change":** a Pi release, a moved template, a changed tool or ref, a ported skill's upstream change, cocotb, the pages behind the pin information, the CI fixture repository. Each says what moved, why it matters to TapeLoop and what the update involves.
- **"Information only":** shuttles, which users already see live, and commits to skills TapeLoop did not port.

`check-pins` findings carry a topic (`template`, `tool`, `shuttle`, `source`) for this. A shuttle that differs from the recorded fallback is information, no longer a warning.

**How it reaches the owner.** By email through GitHub's own notifications, without mail credentials: the issue is assigned to the repository owner and mentions them.

**When it sends a message.** A new issue, or a comment on the open one, goes out only when something needing a change is new since the last report.

- The body records the keys of what needs a change (`<!-- upstream-keys: … -->`).
- When nothing is new, the open issue's body is updated quietly.
- When nothing is left, the issue is closed.
- Information-only changes never send a message.

**A new Pi release.** The workflow first runs the pi-upgrade-gate suite against it in a throwaway worktree (`scripts/try-pi-upgrade.ts`), and the issue says whether it passed.

## Consequences

- **Shuttle dates no longer need a release.** `shuttleStatus` in `data/versions.json` is only the offline fallback. Refresh it when re-pinning, but a stale one is harmless while users are online.
- **TapeLoop contacts three services at startup:** tinytapeout.com (and its app subdomain), github.com and the npm registry. The README and `docs/security.md` say so.
- **The behaviour rests on upstream formats** (the chips page's table ids, the API's field names). A change there shows the last values with their date, and `--check-pins` and the weekly report say a source could not be read.
- **Tests never touch the network.**
  - Unit tests read answers recorded on 2026-11-27 (`packages/shared/test/fixtures/live/`) at a fixed time (`live-clock.setup.ts`).
  - The launcher tests' fetch preload serves the same answers, held back to prove startup does not wait (`packages/cli/test/launcher/live-info.test.ts`).
  - `TAPELOOP_INTEGRATION=network` runs `scripts/test/try-pi-upgrade.test.ts` against the real registry, and `check-pins` reads the real sources in the integration suite.

## Amendments

### 2026-11-27: local time, and what matters first

The owner asked for two wording changes, everywhere the live shuttle information appears (the template card, the summary step, the project card, `tt_status`, readiness, the notices and the per-turn prompt):

- **Local time.** Deadlines are shown in the user's time zone, named, with UTC beside it where there is room: "closes in 4 days, Tuesday 1 December, 04:00 SGT (30 November, 20:00 UTC)". The days left are counted from the user's local date. Where both do not fit in two rows of a card, the local time stays ("closes in 4 days, Tuesday 1 December, 04:00 SGT"); `tapeloop new --help` and the RPC list use the local time alone. The model gets both, labelled: "closes 2026-12-01 04:00 SGT user's local time (Asia/Singapore, UTC+08:00) = 2026-11-30 20:00 UTC; 4 days left by the user's local date". The zone is the system's (`TZ` where set). Its short name comes from ICU through `Intl`, trying the user's locale and then a few English ones (ICU gives "SGT" only for en-SG, "PST" for en-US, "CET" for en-GB); a zone with no short name in any of them shows its offset ("GMT+9"). A date without a time (the chips page, the recorded fallback) is Tiny Tapeout's date and is shown as it is. Unit tests run in UTC, Singapore (where the local date differs from UTC), Los Angeles, Berlin and Auckland; the PTY test runs in Singapore.
- **What matters first.** A shuttle that is open with no tiles left is said first and plainly, in the warning colour: "Shuttle ttsky26d is full (closes 1 December)". Wherever TapeLoop warns before a project is created (the template card, the summary step, the notice when `/new-project` starts, print and JSON `/new-project`), a full shuttle is treated like a closed one: "no tiles are left for a new project". Readiness still counts a full shuttle as open, since a project may already hold a tile on it. A later shuttle on the same PDK that is open with tiles left is named on the next line with its tile count and deadline: "Also open on sky130A: ttsky26e, 89 tiles left, closes in 4 days, Tuesday 1 December, 04:00 SGT". Only when the template's own shuttle is closed or full and none is open with tiles does the next coming one show ("Next on sky130A: ttsky27a, not open yet, expected May 2027").
- **No suggestion to move shuttles.** Checked on 2026-11-27: Tiny Tapeout's FAQ says a submission fails when the project "was hardened for one process" but is submitted "onto a shuttle which uses a different process", and that the fix is to migrate to the correct template; the submission guides (`/guides/workshop/submit-your-design/`, `/guides/advanced-workshop/submit-your-design/`) say only to give app.tinytapeout.com the repository and submit a revision before the shuttle's closing date. No page says a project from a template whose workflows target one shuttle (`tt-gds-action@ttsky26d`) can be submitted to another shuttle on the same PDK, or that it cannot. So the newer shuttle is said as a fact and nothing suggests submitting there; the skills that quote it (template-select, shuttle-submission) say not to promise it.

