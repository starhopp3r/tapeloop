# Recorded CI fixtures: starhopp3r/tapeloop-e2e-fallback-2026-11-25

Real `gh` output from the public repository https://github.com/starhopp3r/tapeloop-e2e-fallback-2026-11-25, recorded on 2026-11-25 with gh 2.105.0. The repository was made by the end-to-end test (`docs/e2e-report.md`, item 12): the sky template at its then-pinned commit's parent, created empty, with one commit, `ca2d2ab`, whose author and committer are the owner's GitHub noreply address. Its workflows run tt-gds-action at `ttsky26d` (`df73a1e7`). It replaced `starhopp3r/tapeloop-scratch-2026-11-24` as the repository the github integration test reads (`packages/shared/test/integration/ci-github.test.ts`). Nothing was pushed and no run was started to record these files.

| Commit | Run | Workflow | Attempt | Result |
|---|---|---|---|---|
| `ca2d2ab` | 45554351832 | gds | 1 | gds, precheck and gl_test passed; viewer failed: Pages not enabled (HTTP 404) |
| `ca2d2ab` | 45555112074 | gds | 1 | every job passed (a `workflow_dispatch` fresh run after Pages was enabled) |
| `ca2d2ab` | 45554351703 | docs | 1 | failed (docs/info.md placeholder sections) |
| `ca2d2ab` | 45554351649 | test | 1 | passed |

GitHub deletes these runs' logs and artifacts on 2027-02-23 (the artifacts API's `expires_at`); the integration test then skips its log and artifact parts with a note (CLAUDE.md, Open questions).

## Files

- `runs/ca2d2ab.json`: `gh api "repos/<repo>/actions/runs?head_sha=<sha>&per_page=100"`.
- `jobs/<run>-1.json`: `gh api "repos/<repo>/actions/runs/<run>/attempts/1/jobs?per_page=100"`.
- `logs/*.failed.log`: `gh run view <run> -R <repo> --job <job-id> --attempt 1 --log-failed`; `logs/viewer-45555112074-1-passed.log` is `--log`, because a passing job has no failed steps.
- `repo/repo.json`: `gh api repos/<repo> --jq '{full_name, private, visibility, default_branch, archived, has_pages, html_url, owner: {login: .owner.login, type: .owner.type}, permissions}'`; `repo/actions-permissions.json` and `repo/pages.json`: `gh api repos/<repo>/actions/permissions` and `…/pages`.
- `artifacts/45555112074.json`: `gh api "repos/<repo>/actions/runs/45555112074/artifacts?per_page=100"`; `artifacts/precheck_reports/results.md` and `results.xml` from `gh run download 45555112074 -n precheck_reports` (the other report files left out, as in `../scratch/`).

## Edits

As in `../scratch/`: run objects keep `head_commit.{id, tree_id, message, timestamp}` and `repository`/`head_repository` as `{full_name, private}`; the actor, the triggering actor and the head commit's author and committer were removed. No file here holds an email address. Everything else is as gh printed it. The logs echo tt-gds-action's composite steps; `LICENSE` is tt-gds-action's (Apache License 2.0), identical at `df73a1e7`.
