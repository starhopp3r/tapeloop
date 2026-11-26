# Recorded CI fixtures: starhopp3r/tapeloop-scratch-2026-11-24

**Kept as recordings (2026-11-25).** The github integration test now reads the CI fixture repository (`../fixture/`; `tapeloop-e2e-fallback-2026-11-25` until 2026-11-26), and nothing reads this repository on GitHub any more; the owner may delete it. These files stay because the unit tests use them, and two of their cases (a duplicate `github-pages` artifact on a re-run, and the deploy-pages race right after upload) cannot be produced again at the pinned refs, which name the artifact per attempt and wait for it.

Real `gh` output from the public scratch repository https://github.com/starhopp3r/tapeloop-scratch-2026-11-24 (the sky template, tt-gds-action `ttsky26d`), recorded on 2026-11-24 with gh 2.105.0. CLAUDE.md ("CI session: GitHub Pages for the viewer job") describes the runs. Nothing was pushed and no run was started to record them.

| Commit | Run | Workflow | Attempt | Result |
|---|---|---|---|---|
| `09f94da` (template's initial commit) | 45268169723 | gds | 1 | gds failed (info.yaml fields empty), the rest skipped |
| `09f94da` | 45268170022 | docs | 1 | failed |
| `09f94da` | 45268169809 | test | 1 | passed |
| `4528a85` | 45268172601 | gds | 1 | viewer failed: Pages not enabled (HTTP 404) |
| `4528a85` | 45268172601 | gds | 2 | viewer failed: duplicate `github-pages` artifact (re-run of failed jobs) |
| `4528a85` | 45302743508 | gds | 1 | viewer failed: no `github-pages` artifact right after upload (deploy-pages#451) |
| `4528a85` | 45304198237 | gds | 1 | every job passed |
| `4528a85` | 45268172920 | docs | 1 | failed (docs/info.md placeholder sections) |
| `4528a85` | 45268172721 | test | 1 | passed |

## Files

- `runs/<commit>.json`: `gh api "repos/<repo>/actions/runs?head_sha=<sha>&per_page=100"`. `runs/no-runs.json` is the same for a commit with no runs. `runs/45268172601-attempt-1.json`: `gh api repos/<repo>/actions/runs/45268172601/attempts/1`.
- `jobs/<run>-<attempt>.json`: `gh api "repos/<repo>/actions/runs/<run>/attempts/<attempt>/jobs?per_page=100"`; `jobs/45268172601-latest.json` is `…/runs/45268172601/jobs` (the latest attempt).
- `logs/*.failed.log`: `gh run view <run> -R <repo> --job <job-id> --attempt <n> --log-failed`. Without `--attempt`, gh returned the run's latest attempt even for a job of attempt 1. `logs/viewer-45304198237-1-passed.log` is `--log` (the whole job), because a passing job has no failed steps; `--log-failed` printed nothing for it (`errors/run-view-no-failed.json`).
- `repo/repo.json`: `gh api repos/<repo> --jq '{full_name, private, visibility, default_branch, archived, has_pages, html_url, owner: {login: .owner.login, type: .owner.type}, permissions}'`. `repo/actions-permissions.json`: `gh api repos/<repo>/actions/permissions`. `repo/pages.json`: `gh api repos/<repo>/pages`.
- `artifacts/<run>.json`: `gh api "repos/<repo>/actions/runs/<run>/artifacts?per_page=100"`. `artifacts/precheck_reports/results.xml` and `results.md` come from `gh run download 45304198237 -n precheck_reports`.
- `errors/*.json`: `{command, code, stdout, stderr}` of failing gh commands. `not-logged-in-*` ran with an empty `GH_CONFIG_DIR` and no token. `no-permission` read the Actions settings of `TinyTapeout/ttsky-verilog-template`, which needs admin rights. `repo-not-found` and `pages-not-found` read a repository that does not exist and a repository without Pages.

## Edits

Run objects held the head commit's author and committer (with an email address), the actor and triggering actor, and full copies of the repository. Those fields were removed, keeping `head_commit.{id, tree_id, message, timestamp}` and `repository.{full_name, private}`; nothing TapeLoop reads was changed. Everything else is byte for byte as gh printed it, which is why biome does not format this directory.

The logs are GitHub Actions output: they echo the `run:` scripts of tt-gds-action's composite steps at `ttsky26d` and the tools' banners. `LICENSE` is tt-gds-action's licence (Apache License 2.0) at `ttsky26d`, and NOTICE lists this directory. No published package contains it (`packages/cli/test/unit/package-files.test.ts`).
