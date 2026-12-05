# 0011. What TapeLoop only displays is read live; what it depends on stays pinned

- Status: Accepted, amended 2026-11-27 (see Amendments)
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


### 2026-11-27 (later): workshop shuttles, every open shuttle per PDK, and words that are true

TapeLoop is used at Tiny Tapeout workshops, where some or all of a shuttle's tiles are reserved and unused ones are released to the public later. It treated "no tiles for the public" as "full", warned that a project could not be submitted, and left reserved shuttles out: on the gf template it called ttgf26c full, offered ttgf26e and never showed ttgf26d, which the chips page lists as open and reserved. The owner asked for the sources to be read first, then decided (2026-11-27).

**What the sources say (read 2026-11-27).**

- *The shuttle API* (`submission-stats`) gives each shuttle only `id`, `slug`, `name`, `deadline`, `tiles_total`, `tiles_used` and `tiles_reserved`, and a list of submissions. It names no reservation, workshop or PDK. `tiles_used` counts more than submitted designs: ttgf26c had 160 used while its submissions held 92 tiles, the rest paid for and not yet submitted. `tiles_reserved` is the tiles reservations still hold. What the public can get is total − used − reserved, which equals `tiles.available` in the per-shuttle endpoint the homepage uses (`/api/shuttles/<id>`).
- *The chips page's open table* has one mark today, "†" after TTGF26d, and one footnote under the table: "Currently reserved for ArtScience Museum Singapore. Unused tiles will be made available two days before the deadline." A note under it: "Tiles and PCBs for open shuttles can be prepurchased at app.tinytapeout.com/prepurchase."
- *Several reservations* (ttsky26d, ttsky26e) are listed only on each shuttle's page on app.tinytapeout.com, which builds them in the browser from its own code and an internal server function. That is not a published interface, and its code holds coupon prefixes. **Decision: TapeLoop does not read it**; it uses only the API's counts and the chips page. None of that code is kept anywhere in the repository.
- *In the API, not on the chips page:* ttgf26e (12 public tiles, 140 held) and ttboat26. They are never offered; `check-pins` and the weekly report list them under "Information only".
- *The homepage* lists only SKY26d and SKY26e under "Our open shuttles". The chips page wins (CLAUDE.md, Known source conflicts, 18).
- *No page says* whether a template's `tt-gds-action@<shuttle>` must match the shuttle a project is submitted to, or whether a workshop coupon is tied to one shuttle (the FAQ answered the second on 2026-12-02: ADR 0002, Amendments, 2026-12-06). The advanced workshop guide says a workshop tile is a coupon from an assistant. The FAQ says "There are often no tiles available near the submission deadline". As a fact, not documentation: the action tags ttsky26d, ttsky26e, ttgf26c, ttgf26d, ttboat26 and ttihp27a all pointed at `df73a1e7`.

**Decision.**

- **Every open shuttle per PDK.** `TemplateLive.open` is each shuttle the chips page shows as open in the template's series (`ttgf` for gf180mcuD), with the API's counts, ordered for a newcomer: public tiles first, then reserved (tiles held, or a reserving note, none for the public), then none available; then by closing time. `TemplateLive.next` is the next coming one when none open has public tiles; `TemplateLive.unlisted` is open by the API alone. It replaces `newer`. Without the chips page, the template's own shuttle stands in when open.
- **Marks and footnotes read generally** (`ShuttleNote` in `shuttle.ts`): any one to three characters after the run's name that are not letters, digits or plain punctuation are marks, each paired with the footnote under the table that starts with it. From a footnote TapeLoop reads "reserved for <name>" and "<n or a number word> days|hours before the deadline". A new mark, a second reservation, a note it cannot read or a mark with no footnote needs no code change: the note is shown as written. A bare mark no longer means reserved; only a note that says so does.
- **Fetched text is data.** A note is plain text (markup, control, format and private-use characters removed), at most 240 characters; a name at most 80 and only when it reads as one; both checked again when the cache is read. The model gets them only as quoted fields labelled as data (`reserved_for (data) "…"`).
- **Words that are true.** "Full" only when every tile is taken (taken counts tiles in submitted designs and tiles already paid for), said once in the Shuttle step's information view. With none for the public and tiles held: "no tiles available to the public; 45 held for reservations". With counts not known: "no tiles available to the public; tiles may be held for workshops". A reserved shuttle is "reserved for <name>; unused tiles released <local time>", never full or closed. With tiles held and no name or rule on the page (ttsky26e), only what is known ("89 tiles available, 65 more held for reservations") and the shuttle's own page; no release time is ever stated that Tiny Tapeout has not published. A release is the deadline less the rule, in the user's time zone; with several reservations, each is named with its own.
- **Pinned addresses.** The prepurchase address and the shuttle page pattern are in `data/shuttle-help.json` with the chips page as their source, never taken from a fetched page; the weekly report checks the chips page still holds them.
- **Where it shows.** The template card lists the open shuttles under one heading with the shared closing time ("Open on gf180mcuD, closing in 11 days, Tuesday 8 December, 04:00 SGT (7 December, 20:00 UTC):"); where rows are few it leaves out page addresses and notes, then release times and the date (the Shuttle step still says them). Nothing on a card is a warning unless no shuttle is open for the PDK. `tt_status`, the per-turn prompt outside a project (`templateShuttleFacts`), `tapeloop new --help` and the RPC list say the same.
- **The project's shuttle** (ADR 0002, Amendments): the user's recorded choice, else the template's own as before (`projectShuttle`). With a tile held, the project card says only the shuttle, the tile and the deadline ("Shuttle ttgf26d · workshop tile · closes in 11 days, …"), and readiness, `/shuttle-submission` and the notices say nothing about tiles left. Without one, a reserved shuttle's release is said calmly (not in the warning colour) and a full one plainly. A deadline a week or less away is still in the warning colour.
- **Notices.** The per-template warning lines when `/new-project` starts are gone; the cards carry the shuttles. Print and JSON `/new-project` say one line for the template and shuttle given, only when a person without a tile needs it, and always when the shuttle has closed. The closed-shuttle notice in a project is about the project's shuttle.
- **The weekly report**, under "Information only": shuttles the API lists that the chips page does not, and a change in the API's fields (`SHUTTLE_API_FIELDS`). Under "Needs a codebase change": a source of `data/shuttle-help.json` that lost a quote or a pinned link. The chips page and the API carry no `sha256` there (they change with every shuttle); only their quotes are checked.
- **Unchanged:** nothing delays startup; everything is cached (the cache keeps version 1, its new fields optional) and validated; offline shows the last values with their date.

**Tests.** `packages/shared/test/workshop-shuttles.test.ts` has one case each: a shuttle with public tiles, one with none available, one fully reserved, several reservations, a mark not seen before (with a footnote written as an instruction), a shuttle in the API but not on the page, a user with a held tile, and a project with no choice recorded, from fixtures in `packages/shared/test/fixtures/live/cases/`. `packages/tapeloop-pack/test/shuttle.test.ts` covers `/shuttle`, `tt_shuttle_choice`, the panel, print-mode notes, the prompt and readiness. The views (`packages/tapeloop-pack/test/__snapshots__/live/views.txt`) show the sky and gf cards, the Shuttle and Tile steps and the project card for a workshop attendee at 100 and 60 columns. `TAPELOOP_INTEGRATION=network` reads the real sources (`live-sources.test.ts`).

**What Tiny Tapeout does not publish that this needs.** A documented list of reservations (name, tiles, release time) for shuttles that have several; the PDK of each shuttle in the API (TapeLoop matches by the id's series, which a shuttle such as TTBOAT26 would escape); documentation of the API's fields; whether a project's shuttle reference must match the shuttle it is submitted to; whether a workshop coupon is tied to one shuttle.

### 2026-12-05: tt-gds-action's tags and what CI runs

One more source, for one more thing TapeLoop only displays: whether a project's CI runs other tools than TapeLoop's pins (ADR 0004, Amendments, 2026-12-05). tt-gds-action's tags are read over git's smart HTTP, as a template's HEAD is, and only for a pinned shuttle tag that no longer points to its `shuttleCommit`, `action.yml` and `precheck/action.yml` at the tag's commit from raw.githubusercontent.com. Both are cached in `~/.tapeloop/live-info.json` (`gdsTags`, read again after 6 hours; `gdsAction`, by commit, never stale because a commit's files do not change, and dropped when no tag points there), validated field by field, read in the background in the TUI only, never in print, JSON or RPC, and off with `--no-startup-checks`. Doctor and `tt_status` say it in one line; nothing else changed.

### 2026-12-05: when no shuttle has a tile for the public

On 2026-12-04 no template had a tile a newcomer could get: TTSKY26d and TTSKY26e had closed on 2026-11-30, and the chips page listed TTGF26c, d, e and f as open, all closing on 2026-12-07, with "† Tiles currently reserved for workshops. Unused tiles will be made available before the shuttle deadline." after d, e and f. The shuttle API counted ttgf26c and ttgf26d 160 taken of 160, none held; ttgf26e 69 taken and 90 held of 159; ttgf26f 50 taken and 110 held of 160. A read-only walk-through found that nothing said so plainly: ttgf26d was called "reserved for workshops" though every tile was taken, the held counts were hidden behind the name, `tapeloop new --help` showed the recorded values, the command line printed nothing about the shuttle, and a closing date read "1 December" in Singapore where the chips page says 30 November. The owner decided to fix all of it (2026-12-04). The cache TapeLoop wrote that day is a test fixture (`packages/shared/test/fixtures/live/cases/live-info-2026-12-04.json`).

- **The API's counts win over the chips page's mark.** A shuttle is full when every tile is taken and none is held, whatever its note says (`isFull`, `usefulness` in `live.ts`); the reservation is over and nothing is left to release. The Shuttle step's detail for it adds "tinytapeout.com/chips still marks it reserved for workshops, but Tiny Tapeout's shuttle API counts every tile taken." and no longer points to the shuttle's page for its reservations. Without the API's counts (an older cache), a reserving note still means reserved.
- **The held count is said with the name.** "no tiles for the public; 90 held for workshops" (`tilesWords`), "ttgf26e · no tiles for the public; 90 held for workshops" in the choices, "ttgf26e has no tiles for the public: 90 are held for workshops." on the Tile step, and the same in readiness and the summary. A release time follows only when the chips page gives one; this footnote gives none, so none is said.
- **A heading for newcomers.** Wherever a PDK's open shuttles are listed and none has a tile for the public, one line says so and what a person can do (`newcomerWords`, `pdkOutlook`): "No tile is available to the public on gf180mcuD now: you need a workshop coupon. Next: ttgf27a, expected April 2027." "You need a workshop coupon" is said only when every reservation is named "workshops"; otherwise "only tiles held for <names> are left", or "every open shuttle is full", with the earliest published release. Prepurchase is not offered there: the API counts tiles already paid for as taken, so a full shuttle has none to sell, and the Tile step's hint still names the prepurchase page. With nothing open: "No shuttle is open on sky130A. Next: ttsky27a, expected May 2027." It is on the template card, the Shuttle step, `/shuttle`, `tapeloop new --help` and the RPC list, and the model gets "none has a tile available to the public: a person without a tile cannot submit to any of them now".
- **Dates with their zone.** A closing time shown as a date says the local zone, with Tiny Tapeout's own date beside it when they differ (`closingDay`): "closed on 1 December, 04:00 SGT (30 November, 20:00 UTC)"; short places keep the local part ("closes 8 December, 04:00 SGT"). A recorded date without a time is Tiny Tapeout's own and is shown as it is.
- **The closed-project notice says what comes next**: the outlook for the PDK, as above. At startup the notice is said from what TapeLoop already has (the cache, else the recorded values, which know no next sky130A shuttle).
- **One notice for templates that moved** (`movedTemplatesWords`): "Newer versions of the ihp, sky and sky-analog templates are upstream (this TapeLoop was tested with older ones). New projects still use the tested versions; update TapeLoop to get the new ones." In the TUI it is drawn inside the new-project form (ADR 0006, Amendments, 2026-12-05), not as a notification the form covers; print and JSON still say it once.
- **The command line reads the cache.** `tapeloop new` reads `~/.tapeloop/live-info.json` (no request of its own, as for every print path) for its help, the `--shuttle` check and a note after creating, before "Next:": the closed, full or no-tiles-for-the-public line `creationShuttleNote` gives print and JSON `/new-project`, now in `packages/shared`, prefixed "Warning:" when it is a warning, with the outlook for the PDK. `TAPELOOP_TEST_NOW` and `TAPELOOP_TEST_LIVE_HOME` fix its clock and cache for tests, as in the TUI.

**Tests.** `packages/shared/test/no-public-tiles.test.ts` reads the 2026-12-04 cache at 20:30 in Singapore and checks each sentence above; `workshop-shuttles.test.ts`, `live.test.ts` and `form.test.ts` have the held counts and the zones. `packages/tapeloop-pack/test/live-info.test.ts` has the combined notice, the closed notice with its outlook, and the 2026-12-04 views in `__snapshots__/live/views.txt`. `packages/cli/test/unit/new.test.ts` checks the help and the note after creating; the launcher's `live-info.test.ts` runs `tapeloop new --help` with the cache in a sandbox home and checks that nothing is fetched.

### 2026-12-05: a moved template's tag

One more read for one more thing TapeLoop only displays: whether a template that moved upstream waits for newer tools (ADR 0004, Amendments, 2026-12-05, "templates that need newer tools wait"). For a template whose HEAD is not the pinned commit, the tt-gds-action tag its `.github/workflows/gds.yaml` names at that commit is read from raw.githubusercontent.com and cached in `~/.tapeloop/live-info.json` by commit (`workflowTags`: never stale, because a commit's files do not change; dropped when no template's HEAD is there; only a tag of a shuttle id's shape is kept). `gdsTags` now keeps every tag in the series of the templates' pinned shuttles ("ttsky", "ttihp", "ttgf"), so the tag a moved template names is known with the pinned ones, and what tt-gds-action installs is read at that tag's commit as at a moved pinned tag (`movedGdsCommits` takes the named tags). The reads run in the background in the TUI only, after the HEADs and the tags; never in print, JSON or RPC on their own, and off with `--no-startup-checks`. The cache keeps version 1, the new field optional. The moved-template notice and doctor's CI-tools check say it in one sentence per template; nothing else changed.
