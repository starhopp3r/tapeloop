# Recorded CI fixtures: starhopp3r/tapeloop-ci-fixture

Real `gh` output from the public repository https://github.com/starhopp3r/tapeloop-ci-fixture, recorded on 2026-11-26 with gh 2.105.0 by `record.mjs`. The github integration test (`packages/shared/test/integration/ci-github.test.ts`) reads the same repository live, and the release workflow runs that test. `fixture.json` names the repository, the commit, the runs and when they expire; the tests, `record.mjs` and the weekly upstream report (`scripts/upstream-report.ts`) all read it.

**Do not delete the repository.** Its description says so. GitHub can restore a deleted repository for 90 days, but it comes back without its Actions runs, logs and artifacts, which are what the test reads (this happened to the previous fixture repository, `tapeloop-e2e-fallback-2026-11-25`, on 2026-11-26). If it is missing or has lost its runs, the integration test fails at once saying so, and the weekly upstream report says so too.

The repository holds one commit, `eecd5d8`: the sky template at its pinned commit `a42e6662`, made with `tapeloop new` (title "CI fixture", top module `tt_um_tapeloop_ci_fixture`, the template's example design unchanged), authored and committed by the owner's GitHub noreply address only. Its workflows run tt-gds-action at `ttsky26d` (`df73a1e7`).

| Commit | Run | Workflow | Attempt | Result |
|---|---|---|---|---|
| `eecd5d8` | 45824042724 | gds | 1 | gds, precheck and gl_test passed; viewer failed: Pages not enabled (HTTP 404) |
| `eecd5d8` | 45825297223 | gds | 1 | every job passed (a `workflow_dispatch` fresh run after Pages was enabled) |
| `eecd5d8` | 45824042756 | docs | 1 | failed (docs/info.md placeholder sections) |
| `eecd5d8` | 45824042806 | test | 1 | passed |

GitHub deletes these runs' logs and artifacts on 2027-02-24 (the artifacts API's `expires_at`, apart from the Pages artifact, which lives one day). The integration test then skips its log and artifact parts with a note, and the upstream report asks for fresh runs in every weekly report of the last five weeks (from 35 days before), each with a message to the owner (AGENTS.md, Open questions).

The pinned refs no longer produce the other two viewer failures, a duplicate artifact on a re-run and the deploy race (ADR 0005, Amendments, 2026-11-25): their real logs stay in `../scratch/`.

## Files

- `fixture.json`: the repository, commit, run ids, recording date and expiry.
- `runs/commit.json`: `gh api "repos/<repo>/actions/runs?head_sha=<sha>&per_page=100"`.
- `jobs/<run>-1.json`: `gh api "repos/<repo>/actions/runs/<run>/attempts/1/jobs?per_page=100"`.
- `logs/*.failed.log`: `gh run view <run> -R <repo> --job <job-id> --attempt 1 --log-failed`; `logs/viewer-<run>-1-passed.log` is `--log`, because a passing job has no failed steps.
- `repo/repo.json`: `gh api repos/<repo> --jq '{full_name, private, visibility, default_branch, archived, has_pages, html_url, owner: {login: .owner.login, type: .owner.type}, permissions}'`; `repo/actions-permissions.json` and `repo/pages.json`: `gh api repos/<repo>/actions/permissions` and `…/pages`.
- `artifacts/<run>.json`: `gh api "repos/<repo>/actions/runs/<run>/artifacts?per_page=100"` for the passing gds run; `artifacts/precheck_reports/results.md` and `results.xml` from `gh run download <run> -n precheck_reports` (the other report files left out, as in `../scratch/`).
- `record.mjs`: writes all of the above from `fixture.json`.

## Edits

As in `../scratch/`: run objects keep `head_commit.{id, tree_id, message, timestamp}` and `repository`/`head_repository` as `{full_name, private}`; the actor, the triggering actor and the head commit's author and committer were removed. No file here holds an email address. Everything else is as gh printed it, including the account's Pages domain in `repo/pages.json` and the passing viewer log (`docs/going-public.md`). The logs echo tt-gds-action's composite steps; `LICENSE` is tt-gds-action's (Apache License 2.0), identical at `df73a1e7`.

## Recreating the repository

When the repository is gone, has lost its runs, or its runs are about to expire. Each step that changes GitHub is the owner's to approve.

1. **The project.** In a scratch directory, with the owner's noreply address as the only identity (`GIT_AUTHOR_NAME`, `GIT_AUTHOR_EMAIL`, `GIT_COMMITTER_NAME` and `GIT_COMMITTER_EMAIL` set to it, and `git config user.email` in the new repository):

   ```sh
   tapeloop new tapeloop-ci-fixture --template sky --title "CI fixture" --author "TapeLoop" \
     --description "The template's example design, kept as a test fixture for TapeLoop's CI tools" \
     --top-module tt_um_tapeloop_ci_fixture --pins "ui[0]=enable" --tiles 1x1 --no-open
   ```

2. **The repository**, public, with Pages off so the first viewer job fails:

   ```sh
   gh repo create <owner>/tapeloop-ci-fixture --public \
     --description "Do not delete: test fixture read by TapeLoop's integration tests and release workflow."
   git remote add origin https://github.com/<owner>/tapeloop-ci-fixture.git && git push -u origin main
   ```

   Wait for the three workflows: gds (about 15 minutes; its viewer job fails with Pages not enabled), docs (fails on the placeholder datasheet) and test (passes). If the viewer job passes instead, upstream has fixed the failure: keep the recorded failing log and say so here.

3. **The passing run.** Enable Pages for Actions and start gds again:

   ```sh
   gh api -X POST repos/<owner>/tapeloop-ci-fixture/pages -f build_type=workflow
   gh workflow run gds.yaml -R <owner>/tapeloop-ci-fixture --ref main
   ```

4. **Record.** Put the repository, the commit and the four run ids in `fixture.json`, run `node record.mjs`, set `expires` to the date it prints, update the run table above, and run `TAPELOOP_INTEGRATION=github npx --no vitest run packages/shared/test/integration/ci-github.test.ts` and `npx --no vitest run packages/shared/test/ci.test.ts`. Update the expiry date in AGENTS.md (Open questions, "CI runs expire").

## Refreshing the runs before they expire

Keep the commit; only the runs are new. What the integration test reads live: the newest gds run's jobs, the passing viewer log and the layout render artifact (from the passing gds run), the failing viewer log (from the run whose viewer failed with Pages not enabled), and the docs and test runs' conclusions.

- **Three runs need nothing but new workflow runs** (each workflow has `workflow_dispatch`, and Pages is enabled since step 3):

  ```sh
  gh workflow run gds.yaml  -R <owner>/tapeloop-ci-fixture --ref main   # every job passes
  gh workflow run docs.yaml -R <owner>/tapeloop-ci-fixture --ref main   # fails on the placeholders
  gh workflow run test.yaml -R <owner>/tapeloop-ci-fixture --ref main   # passes
  ```

- **The failing viewer run needs a repository setting changed**: it fails only while Pages is off, so it takes turning Pages off (`gh api -X DELETE repos/<owner>/tapeloop-ci-fixture/pages`), a gds run, and turning Pages on again (`gh api -X POST repos/<owner>/tapeloop-ci-fixture/pages -f build_type=workflow`). Without it, the integration test's classification of that log skips with its note once the old log is deleted; everything else stays live.

Then record as in step 4 (the new run ids in `fixture.json`, `node record.mjs`, `expires` from its output, the run table, the tests, AGENTS.md's date).

Every one of these commands changes GitHub and is the owner's to run. No script does it: the failing viewer run cannot be made without changing a setting (owner's condition, 2026-12-05).
