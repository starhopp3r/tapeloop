# 0005. Read the template's GitHub Actions through gh and record each job as stage evidence for its commit

- Status: Accepted
- Date: 2026-11-24

## Context

AGENTS.md makes the template's own GitHub Actions the final check before submission. The brief for this session asked for `extensions/ci`:

- a per-template map from every workflow job to a flow stage, as registry data, with evidence per job;
- agent tools on the gh CLI: `tt_ci_status`, `tt_ci_watch`, `tt_ci_logs`, `tt_ci_artifacts`;
- CI results recorded as evidence for the commit they ran on, stale once a stage's inputs change; the analog DRC rule; the docs job as docs evidence;
- the owner's decisions on viewer failures (below);
- `/ship`; first-time setup of Actions and Pages; local against CI; clear failure messages;
- fixtures and one integration test from the scratch repository `starhopp3r/tapeloop-scratch-2026-11-24`.

The owner's decisions on viewer failures: viewer stays blocking; each failure is one of the three known causes or unknown; for a known cause TapeLoop says it is not the design, explains it in a sentence or two and offers the right recovery (enable Pages, a fresh run, or re-running the failed job where the pinned ref supports it, derived from the refs); it never starts or re-runs a workflow without asking; after two failed recoveries for one cause it stops offering and says the issue is upstream; a private repository whose plan cannot have Pages gets the two ways out, and the user is told the site is public anyway.

Facts this rests on, checked on 2026-11-24 with gh 2.105.0 against the scratch repository (its recorded output is in `packages/shared/test/fixtures/ci/scratch/`) and tt-gds-action at the pinned refs.

1. **Workflows and jobs.** docs/templates.md lists each template's workflows and jobs. Every job of a workflow that runs on push already had a stage; the fpga workflow runs only on manual dispatch (`push: branches: none`).
2. **Runs.** `gh api "repos/<repo>/actions/runs?head_sha=<sha>"` returns every run on a commit with its workflow `path`, `run_attempt` and conclusion. A push and a later `workflow_dispatch` are separate runs. `…/runs/<id>/jobs` returns the latest attempt's jobs; after "re-run failed jobs", attempt 2 of run 45268172601 listed all four jobs (with new ids), so the latest attempt holds every job.
3. **Composite steps.** tt-gds-action's jobs are composite actions, so a job is often one step ("Run TinyTapeout/tt-gds-action/viewer@ttsky26d"). The log marks each sub-step with `##[start-action display=<name>;id=<id>]` and `##[end-action id=<id>;outcome=<outcome>…]`.
4. **Failed-step logs.** `gh run view <run> --job <id> --log-failed` without `--attempt` printed the run's latest attempt even for a job of attempt 1 (attempt 1's 404 log came back as attempt 2's duplicate-artifact log). With `--attempt <n>` it printed the right one. `gh api …/actions/jobs/<id>/logs` refused to print the log ("the response contains terminal escape sequences").
5. **Precheck.** On failure `precheck.py` logs "Markdown report:" and a table, one `| <check> | ✅ |` or `| <check> | ❌ Fail: <reason> |` row per check, and writes the same to `results.md` and JUnit `results.xml`. The action uploads `tt/precheck/reports` as `precheck_reports` with `if: always()` (tt-support-tools `precheck/precheck.py` at `7d2d2ef`; tt-gds-action `precheck/action.yml` at `ttsky26d`). A failure in `main()` before the checks (for example "info.yaml not found") prints no table.
6. **Viewer at the refs.** tt-gds-action's `viewer/action.yml` uploads with `actions/upload-pages-artifact@v5` and deploys with `actions/deploy-pages@v5` in one job. At `ttihp27a` and `ttgf26c` it names the artifact `github-pages-${{ github.run_attempt }}` (commit 16c727e); at `ttsky26d` it uses the default `github-pages`. `gh api repos/TinyTapeout/tt-gds-action/compare/16c727e...<ref>` agrees: `ttsky26d` is behind it, the other two contain it.
7. **The three known viewer failures**, each seen once in the scratch repository, whose viewer passed once (run 45304198237):
   - Pages not enabled: "Failed to create deployment (status: 404) … Ensure GitHub Pages has been enabled" (run 45268172601, attempt 1).
   - A re-run on a ref with a fixed artifact name: "Multiple artifacts named "github-pages" were unexpectedly found for this workflow run" (run 45268172601, attempt 2, after "re-run failed jobs"). Only a fresh run (`gh workflow run gds.yaml`) can pass on such a ref.
   - The upstream race: the upload finished at 01:11:46.866 and deploy-pages looked 0.4 s later and found nothing, "No artifacts named "github-pages" were found for this workflow run", although the artifact (ID 14880095713) exists (run 45302743508). The passing run looked 226 ms after its upload, so the gap alone does not decide it. actions/deploy-pages issue #451 (open since 2026-10-07) reports the same race (1 failure in 63 deploys; a 2026-11-22 comment says "most of the time"). tt-gds-action uploads and deploys in one job at every pinned ref, so every template is exposed; 16c727e does not touch the race. Re-running the failed job can recover it only on a ref with per-attempt names.
8. **Retention.** The artifacts API reports `expires_at`: 90 days for the runs' artifacts and logs (2027-02-21 for these runs), one day for the `github-pages` artifact.
9. **Artifacts** uploaded by name, identical at the three refs: `GDS_logs`, `tt_submission`, `gds_render` (gds; `custom_gds` uploads the last two), `gatelevel_test_results` (gl_test), `precheck_reports` (precheck), `PDF` (docs); the template's own `test.yaml` uploads `test-results`.
10. **Pages.** `gh api -X POST repos/<repo>/pages -f build_type=workflow` enables Pages with GitHub Actions as the source, and creates the `github-pages` environment with a branch policy (scratch repository, 2026-11-24). https://docs.github.com/en/get-started/learning-about-github/githubs-plans lists "GitHub Pages in public repositories" for GitHub Free for personal accounts, and GitHub Pro adds "GitHub Pages" among its "Advanced tools and insights in private repositories". On a free plan the API refuses a private repository with HTTP 422, "Your current plan does not support GitHub Pages for this repository". "GitHub Pages sites are publicly available on the internet, even if the repository for the site is private" (https://docs.github.com/en/pages/getting-started-with-github-pages/creating-a-github-pages-site); publishing privately needs an organization on GitHub Enterprise Cloud. `gh api user` reports the authenticated user's `plan.name`.
11. **gh errors.** Logged out, `gh api` exits 4 and says to run `gh auth login`; an API error prints the body on stdout and `gh: <message> (HTTP <status>)` on stderr (403 for missing rights, 404 for a missing or invisible repository).
12. **The project model** keeps one result per stage in `.tapeloop/state.json`, which is local and ignored by git (ADR 0003). `recordStage` accepts a fingerprint other than the working tree's.

## Options

**Where the job-to-stage map lives.**
- Keep `stages[].ci` as the only place. One stage, one job; but the analog precheck job proves two stages, a job that proves nothing (fpga) has nowhere to say why, and nothing guarantees every job is mapped.
- Map from the job: `workflows[].jobs[]` lists the stages each job proves and the artifacts it uploads. Chosen. A stage's `ci` is derived from it, so the fact is stated once; the registry refuses a stage that states `ci`, a stage proved by two jobs, an unmapped job in a push workflow, and a job without stages that does not say why.

**When CI results become evidence.** Record on every read (`tt_ci_status`, `tt_ci_watch`, `/ship`), or only on request. Chosen: on every read, following rules that never let an older CI result displace a newer one.

**What "stale" means for a CI result.** Compare the commit with HEAD, or compare inputs. A commit comparison would call a result stale after a commit that touched only the README, and current after an uncommitted edit. Chosen: the result carries the fingerprint of the stage's inputs *at the commit it ran on* (Fingerprinter reads the commit's tree), so it is stale exactly when the working tree's inputs differ from the commit's, like any local result.

**Which result wins.** state.json holds one result per stage. Chosen, in this order: never touch a local run in progress; skip a CI job already recorded; when the commit's inputs equal the working tree's, record CI (the final check) unless a current local result already says the same; when they differ, record CI only over nothing or over an older stale result. A local result and a CI result whose inputs are equal ran on the same content; when their outcomes differ TapeLoop says so, whatever it records, and the recorded CI summary notes it.

**How to talk to GitHub.** Call the REST API with `fetch` and a token, or use gh. Chosen: gh. It uses the user's own login (no token handling in TapeLoop), and `run view --log-failed` and `run download` already do what the REST API makes awkward (fact 4).

**Which precheck failures fail DRC.** AGENTS.md names Magic DRC and KLayout FEOL/BEOL as the DRC precheck runs. Chosen: those three, as registry data on the precheck job (`precheckChecks`), read from the failure table in the log (fact 5). The other KLayout decks precheck runs (offgrid, zero area, pin label overlap, the nwell checks) are not counted; changing that is a data change.

**Re-run support.** Hardcode the templates, or derive it. Chosen: read `viewer/action.yml` at the ref the viewer job ran (from its step name; the project's workflow ref and then the pin are fallbacks) and look for a per-attempt artifact name (fact 6). It clears itself when a template is re-pinned to a ref with the fix.

**Counting failed recoveries.** state.json is rewritten by every recorder and drops keys it does not know. Chosen: `.tapeloop/ci/recoveries.json`, one entry per recovery the user agreed to. A recovery has failed when a viewer job that started after it failed again with the same cause. A passing viewer clears the file's entries for the repository.

## Decision

`packages/shared/src/ci` reads a commit's latest run of each workflow through gh, matches every job to the registry, reads the failed-step logs of failed jobs, judges each job (stage outcomes, the precheck rule, the viewer cause), and decides what to record with the rules above. `extensions/ci` exposes it to the agent as `tt_ci_status`, `tt_ci_watch`, `tt_ci_logs`, `tt_ci_artifacts`, `tt_ci_recover` and `tt_ci_setup`, and to the user as `/ship` and `/ci-setup`, and records evidence through `extensions/core/project.ts`.

- **Workflows that prove no stage** (fpga) are shown with their result and the registry's reason; they record nothing and never block. **Workflows the template does not ship**, and jobs missing from the registry, are shown as "not a template check" and never block; a missing job also gets a note that the registry may be behind.
- **Logs and artifacts** go to `.tapeloop/ci/` (`logs/<run>-<attempt>-<job>.failed.log`, `artifacts/<commit>-<run>/<name>/`), which writes its own `.gitignore`. A finished job's log is fetched once. The default artifacts are those the registry marks `render` or `report`.
- **Watching** polls every 20 s, waits up to 3 minutes for runs to appear and 90 minutes for them to finish, backs off on rate limits and network errors, and stops on cancel.
- **Viewer failures.** A failed viewer job is classified from its log as `pages-not-enabled`, `duplicate-artifact`, `missing-artifact` (only when a successful upload precedes the error) or `unknown`. The advice for a known cause starts "This is not a problem with your design", explains the cause, and offers: enable Pages then a fresh run; a fresh run; or, for the race, re-running the failed job first where the ref supports it. Unknown failures get no offer and no claim about the design. After two failed recoveries for a cause TapeLoop stops offering and gives the upstream link: the Tiny Tapeout Pages FAQ, tt-gds-action commit 16c727e, or actions/deploy-pages#451.
- **Asking first.** `tt_ci_recover`, `tt_ci_setup`, `/ci-setup` and `/ship` show the exact command in a dialog and run it only on agreement; without a UI they run nothing and print the command. Making a repository public is never bundled with another change: it has its own dialog listing what becomes public (commits with author emails, workflow logs, artifacts), and the repository's name must be typed back.
- **`/ship`** refuses a working tree with changes (untracked files included), shows the commits, the diff stat, the remote and URL, the remote branch and the exact `git push` command, runs the setup check, pushes only on confirmation (never with `--force`), then watches and reports by stage, and offers any viewer recovery. With nothing to push it watches HEAD.
- **Failures** are CiErrors with a kind and a message: gh not installed, not logged in, no permission, not found, rate limited, offline, not a git repository, no remote, a non-GitHub remote, an unknown commit; a commit with no runs says whether it was pushed.

## Consequences

- Every CI read is two or three API calls per workflow plus one per failed job's log; watching costs that every 20 s, well inside gh's hourly limit.
- Evidence for an older commit is recorded only where nothing newer is there, so asking about an old commit does not undo current results.
- A commit that is not in the local repository cannot be fingerprinted; its results are reported but not recorded until it is fetched.
- The DRC rule depends on precheck's table format. If tt-support-tools changes it, drc stays silent on a precheck failure rather than failing wrongly; `precheckFromXml` reads the artifact's `results.xml` as a second source if that is ever needed.
- The integration test depends on the scratch repository's logs and artifacts, which GitHub deletes after 90 days (2027-02-21); its log and artifact parts skip once they are gone. The recorded fixtures stay.
- Recoveries change the user's GitHub state and spend Actions minutes, so they exist only behind a dialog. The guard extension (a later session) should treat `gh workflow run`, `gh run rerun`, `gh repo edit` and `gh api -X` as outward-facing in the agent's own shell commands too.

## Amendments

### 2026-11-24: the owner's decisions on this ADR

- **Precheck and DRC.** Accepted: Magic DRC, KLayout FEOL and KLayout BEOL fail the drc stage; any other precheck check fails only the precheck stage.
- **Both results are kept** (ADR 0003, "Evidence per source"). CI writes only its own slot, so the "Which result wins" table above no longer applies to local results. Within the CI slot: the same job and outcome is not written again; a result on the working tree's inputs is written; otherwise it is written only over no CI result or an older CI result on other inputs, never over one on the working tree's inputs. A stage fails while any current result failed, and shows a disagreement when local and CI differ on the same inputs. CI summaries no longer carry a note about the local result.
- **Recording on read.** Accepted, on two conditions, both met: `tt_ci_status` and `tt_ci_watch` say in their descriptions that they record what they read, and `tapeloop:project-changed` fires only for a result actually written. Reading the same results again writes nothing and announces nothing.
- **Copied upstream text.** The recorded logs echo tt-gds-action's scripts. tt-gds-action is listed in NOTICE (Apache License 2.0), its LICENSE sits beside the fixtures in `packages/shared/test/fixtures/ci/scratch/`, and `packages/cli/test/unit/package-files.test.ts` checks that `npm pack` of every workspace package contains no test file or fixture.
- **`/ship` no longer watches inside the command.** Pi gives extension commands no abort signal (Pi `docs/extensions.md`, `ctx.signal`: "usually `undefined` in idle or non-turn contexts such as session events, extension commands, and shortcuts"), so a watch there could not be stopped. After the confirmed push (or when there is nothing to push), `/ship` hands the watch to the agent with `pi.sendUserMessage`, as a follow-up when the agent is busy, asking it to run `tt_ci_watch` for that commit and offer any viewer recovery through `tt_ci_recover`. `tt_ci_watch` is a tool, so Esc cancels it. Without a way to hand off, `/ship` says how to watch.
- **Expiry.** The integration test's log and artifact parts skip with a note naming the expiry and the AGENTS.md follow-up to refresh the scratch runs.
- **Guard.** The guard session gates the agent's own shell for gh commands that write and for `git push` (AGENTS.md, Open questions).


### 2026-11-25: the shuttle tags moved to df73a1e7; what it changes for the viewer

tt-gds-action's tags `ttsky26d`, `ttihp27a` and `ttgf26c` all point to `df73a1e7` since 2026-11-24 ("fix(viewer): wait until the pages artifact is listed before deploying"); fact 6 described `ttsky26d` at `395eedb`, `ttihp27a` at `e7a50f8` and `ttgf26c` at `d4783db`. The templates' workflows and CI follow the tags, so the owner re-pinned to the new commit (`shuttleCommit` in `data/versions.json`; ADR 0004, Amendments, 2026-11-25, owner's decisions). Read 2026-11-25 by comparing `viewer/action.yml` at `395eedb` and at `df73a1e7`.

- **Re-running a failed viewer job now works for every template.** `ttsky26d` now contains 16c727e (the Pages artifact is named `github-pages-${{ github.run_attempt }}`, and deploy-pages is given that name). TapeLoop already derived re-run support from the ref at run time (`rerunSupport`, reading `viewer/action.yml` at the ref the job ran), so nothing in the code changed: on the old `ttsky26d` commit it derives "not supported", on `df73a1e7` "supported", for all three refs. The difference from fact 6 is that sky is no longer the exception.
- **The duplicate-artifact failure cannot happen on the pinned refs any more**, because every attempt uploads under its own name. The classifier and its advice stay for a project whose workflows name an older ref.
- **The deploy race is mitigated upstream.** `df73a1e7` adds a step before deploy-pages that polls the Actions artifact listing every 2 s until the artifact is listed twice in a row, for up to 180 s; on a timeout or an error it warns ("was not listed after …s, deploying anyway" or "Could not check whether artifact … is listed") and deploys as before. So the missing-artifact failure of fact 7 should be rare, but it is not impossible. TapeLoop's classification (an error after a successful upload) and its advice still hold, and where it appears the warning line in the log says the wait ran out. With re-runs now supported on every pinned ref, the advice for that failure offers re-running the failed job first.
- The scratch repository's recorded runs (fixtures) are evidence of the old refs and are kept as they are.

### 2026-11-26: the CI fixture repository, and failing loudly when it is gone

The github integration test read `starhopp3r/tapeloop-e2e-fallback-2026-11-25`. That repository was deleted; GitHub's restore brought it back without its Actions runs, logs and artifacts, so four of the test's seven cases failed (the first with a bare `git clone` error). The owner approved a new repository for the purpose, `starhopp3r/tapeloop-ci-fixture`, public, described as "Do not delete: test fixture read by TapeLoop's integration tests and release workflow.", with one commit by the owner's noreply address: the sky template at its pinned commit, made with `tapeloop new`. Its runs reach the same states as before: a gds run whose viewer failed because Pages was off (the pinned tt-gds-action still produces it, classified `pages-not-enabled`), a passing gds run started by hand after Pages was enabled, docs failing on the placeholder datasheet, and test passing. The recordings replaced `fixtures/ci/e2e/` with `fixtures/ci/fixture/`, whose `fixture.json` names the repository, commit, runs and expiry (2027-02-24) for every reader, and whose `record.mjs` and README record and recreate it.

Two safeguards: the integration test first asks GitHub for the repository and its recorded runs, and fails with a message that names the repository, says the github tests and the release workflow need it, and points at "Recreating the repository" (unit-tested with a fake gh); and the weekly upstream report checks the same, plus a reminder from 30 days before the runs expire.

### 2026-12-05: the fixture reminder every week of the last five weeks

The owner's decision: one message is not enough. The weekly upstream report (`scripts/upstream-report.ts`, `fixtureFindings`) now asks for fresh CI fixture runs in every report from 35 days before `fixture.json`'s `expires` (`FIXTURE_WARN_DAYS`), and each of those reports sends a message: the item's key carries the report's date (`fixture:expiring:<expires>:<date>`), so `decideIssue` finds it new each week and comments on the open issue, or opens one, mentioning the owner. With the report on Mondays and the runs expiring on Wednesday 2027-02-24, that is five messages (2027-01-25, 02-01, 02-08, 02-15 and 02-22), then one more when they have expired (`fixture:expired:<expires>`), after which the issue body keeps saying so. Tests cover 36 and 35 days, tomorrow, today, after the expiry, the eight Mondays around it, and a message after the owner closed the issue (`scripts/test/upstream-report.test.ts`).

How the runs can be refreshed is in `packages/shared/test/fixtures/ci/fixture/README.md` ("Refreshing the runs before they expire"). Three of the four need only new workflow runs; the run whose viewer fails with Pages not enabled needs Pages turned off and on again, a repository setting, so no script was added (the owner asked for one only if workflow runs alone would do).

### 2026-12-05: two more precheck checks fail the analog drc stage

tt-support-tools `53ac72e` added "Magic LEF read" (sky130A, gf180mcuD) and "Special CL check" (sky130A) to `precheck.py`. By the owner's decision of 2026-12-05, sky-analog's `precheckChecks` lists them beside Magic DRC and KLayout FEOL and BEOL, so a failed LEF read or Special CL check in CI fails the analog drc stage as well as precheck. The parsers already matched a check by its exact name; the test uses two real `precheck.py` reports, each failing only one of the new checks (ADR 0013, Amendments, 2026-12-05). This changes the Decision's "those three" and the Consequences' list.

### 2026-12-05: sky-analog follows its template to ttsky27a

The sky-analog template moved to `d774a89a` (2026-12-04), and `data/versions.json` follows it: commit `d774a89a`, shuttle `ttsky27a`, `shuttleCommit` `c3bc88b5` (the tag tt-gds-action's `ttsky27a` points to, read 2026-12-05), shuttle status "future, May 2027" from the chips page, checked and verified 2026-12-05; `precheckPdk` is unchanged. The other templates' pins are not part of this change.

What changed upstream, read at the two commits:

- **The template.** Against the old pin (`301590bc`), only the two workflows changed: the four tt-gds-action uses (`docs`, `custom_gds`, `precheck`, `viewer`) name `ttsky27a` instead of `ttsky26d`, `actions/checkout` is `v7` instead of `v4`, and the runners are `ubuntu-26.04` instead of `ubuntu-24.04`. The fixture copy (`fixtures/templates/sky-analog/`) is the `git archive` of `d774a89a`, byte for byte; the jobs and their names are the same, so the registry's job map is unchanged.
- **The tag.** At `c3bc88b5` the four actions the analog template calls change only the versions of the actions they call. `custom_gds` installs KLayout 0.30.12 from the Debian package Tiny Tapeout builds per Ubuntu release, which exists for `ubuntu26.04`; `precheck/action.yml` installs the same sky130A PDK (`0536d02d`) and checks out tt-support-tools at `main`; the root `action.yml`'s LibreLane change does not reach the analog template, which never hardens. docs/templates.md has the details.
- **Viewer re-runs.** `viewer/action.yml` at `c3bc88b5` still names the Pages artifact `github-pages-${{ github.run_attempt }}`, so `rerunSupport` derives "supported"; the github integration test's expectation now includes `ttsky27a` and passed against GitHub.

**Proof.** A project made with this branch's `tapeloop new` (throwaway home, the real toolchain linked in) carried the resistive divider of the 2026-11-25 end-to-end test through every local analog stage, this time with a drawn layout (two `sky130_fd_pr__res_xhigh_po_0p35` resistors, L 5 µm, from Magic's device generator, wired to `ua[0]`, `VDPWR` and `VGND`). The tools ran through the `eda` extension with a script standing in for the model (`tools/drive.mjs`); Magic drawing, export and extraction are the person's steps (`skills/analog-flow/STEPS.md`) and ran in Magic in `tapeloop-analog`. The analog template has no `test`, `harden` or gate-level stages (ADR 0003, "Analog"), so none was run. Everything is in `~/tapeloop-live/analog-repin-2026-12-05/`; run directories are in `divider/.tapeloop/runs/`.

| Stage | Command | Result | Log |
|---|---|---|---|
| pins | `tapeloop doctor --check-pins` | sky-analog: template HEAD is the pinned `d774a89a`; `ttsky27a` still `c3bc88b5`; precheck's sky130A at `0536d02d`; `ttsky27a` not open, May 2027 | `logs/00-check-pins.log` |
| new | `tapeloop new --template sky-analog … --top-module tt_um_tapeloop_divider --pins "ua[0]=vout"` | created; `project.json` from `d774a89a`, shuttle `ttsky27a`; workflows name `@ttsky27a` | `logs/01-new.log` |
| export (untouched) | `tt_analog_check` | failed as it should: `gds/` and `lef/` missing; tt-support-tools cloned at `53ac72e` after the dialog | `20261205T031946Z-analog-check` |
| simulation | `tt_analog_sim` | passed: `vout_dc` 0.9 V inside 0.88–0.92 V (container ngspice) | `20261205T035343Z-analog-sim` |
| drc | `tt_analog_drc` | Magic DRC clean (an earlier draft's 2 errors were found and fixed) | `20261205T035404Z-analog-drc` |
| lvs | `tt_analog_lvs` | "Circuits match uniquely." | `20261205T032923Z-analog-lvs` |
| lvs, control: L 4 µm in the netlist | `tt_analog_lvs` | failed: connections match, property errors (`l` 5 against 4) | `20261205T032857Z-analog-lvs` |
| lvs, control: a miswired netlist | `tt_analog_lvs` | failed: pin matching | `20261205T032906Z-analog-lvs` |
| export | Magic `gds write`, `lef write -pinonly` in `mag/`, then `tt_analog_check` | passed (9 rule groups, 7 checklist items for the person) | `logs/10-magic-export.log`, `20261205T032939Z-analog-check` |
| post-layout-sim | Magic `extract all`, `ext2spice lvs`, `cthresh 0.1`; then `tt_analog_sim` stage `post-layout-sim` | passed: `vout_dc` 0.9 V inside 0.88–0.92 V | `logs/12-magic-pex.log`, `20261205T035005Z-analog-sim` |
| docs | `tt_docs_check` | passed (`tt_tool.py --check-docs`, tt-support-tools `53ac72e`) after the fix below | `20261205T035143Z-docs-check` |
| precheck | `precheck.py --gds tt_submission/tt_um_tapeloop_divider.gds --tech sky130A`, tt-support-tools `main` (`53ac72e`), Magic 8.3.568, KLayout 0.30.8, Python 3.11, sky130A `0536d02d`, `tt_submission/` arranged as `custom_gds` arranges it | all 19 checks pass, Magic LEF read and Special CL check included | `logs/15-precheck.out`, `precheck/run/` |

`tt_status` afterwards (`logs/18-status.txt`): every local stage passed except `schematic` (no xschem drawing; the netlist is hand-written, as `analog-flow` allows until xschem's export replaces it); precheck and viewer wait for CI, and submit says no shuttle is open for `ttsky27a`. The first post-layout run was stopped by hand after 9 minutes, when the machine's load average was above 200 from other sessions' containers, and recorded a failure (`20261205T033030Z-analog-sim`, ngspice exit 137); the same run took 34 s once the load fell. The person's checklist item of tying off unused digital outputs was not done in the proof layout; the precheck does not check it.

**Found by the proof: `tt_docs_check` refused analog projects.** The analog docs stage is local (registry `docs`: `mode` run, `local` true) and `analog-flow` names `tt_docs_check` as its evidence, but the tool was declared digital only, so on sky-analog the docs stage could pass only from CI. It now runs on any template with tt-support-tools' environment (`venvs/tt-support-tools` for templates that pin no LibreLane, ADR 0004); the other digital tools still refuse analog projects (`packages/tapeloop-pack/test/eda.test.ts`).

A temporary image for the precheck run (`tapeloop-precheck-full:analog-repin`, built from the 2026-12-05 new-checks proof's Dockerfile) was removed afterwards; TapeLoop's pinned images were kept.
