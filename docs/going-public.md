# Before making the repository public

What it would take to make this repository public. Nothing here has been done: the repository is private and stays so until the owner decides. Audited on 2026-11-25, when `main` had 213 commits and there were no other branches, tags or stashes.

## Summary

| Area | Finding | Needed before going public? |
|---|---|---|
| Secrets | None in the tree or the history (gitleaks and a pattern scan, below) | No |
| Package tarball | No personal data; a test checks it on every run | No |
| Commit metadata | Every commit carries the owner's personal Gmail address as author and committer | **The owner's choice**: see "The commit history" |
| GitHub username | About 450 mentions in 62 tracked files, mostly recorded CI fixtures, development records and the top-module suggestion's tests | Acceptable if the owner is happy to be linked to the project; otherwise scrub (and rewrite history) |
| Pages custom domain | The owner's personal domain in 4 CI fixture files (6 mentions, 4 commits) | Scrub if the domain should not be linked |
| Home directory paths | None, in the tree or the history | No |
| Development records | `AGENTS.md`, `docs/plans/`, `docs/e2e-report.md`, `tools/live-driver/runs/` describe how TapeLoop was built, with costs, model names and scratch paths | The owner's choice: they are not secret, but they are internal |

## Personal data in the repository

Checked with `git grep` over the tree and `git log -S` over the history of every branch.

- **Email in commit metadata.** All 213 commits (and every commit since) are authored and committed as `Nikhil Raghavendra <raghavendranikhil@gmail.com>`. A public repository shows it on every commit page and in every clone (`git log`). No file content, now or in the history, contains it.
- **GitHub noreply address.** `18715837+starhopp3r@users.noreply.github.com` (which carries the account's numeric id) appears in `docs/e2e-report.md` and `tools/live-driver/runs/e2e-f1-default-mode.json`, quoting a confirmation dialog from the end-to-end test. It is the address GitHub publishes for the account anyway.
- **GitHub username `starhopp3r`.** About 450 mentions in 62 tracked files (not counting this page and the package test that looks for it; 400 in 51 before the `ui-polish` branch, recounted 2026-11-26):
  - recorded `gh` output in `packages/shared/test/fixtures/ci/scratch/` and `fixtures/ci/fixture/` (API URLs, repository names, run logs), and the tests that read them;
  - `packages/shared/test/integration/ci-github.test.ts`, which reads the public `tapeloop-ci-fixture` repository (since 2026-11-26);
  - `tools/live-driver/runs/` (the end-to-end test's prompts, which name the repositories it made);
  - `AGENTS.md`, `docs/e2e-report.md`, two ADRs and the fixture READMEs;
  - the top-module suggestion's tests and their snapshot (`ui-polish`, 2026-11-26), which use the account as the example GitHub username in its spellings `starhopp3r`, `Star-Hopp3r` and `star_hopp3r`. No source file uses it since 2026-11-26 (the naming examples say `Octo-Cat`), and the package test now looks for all three spellings.

  The repositories it names are already public. Scrubbing it from fixtures means re-recording them or rewriting the recorded JSON and logs, and the CI tests compare against them.
- **Pages custom domain `nikhilr.io`.** GitHub Pages for the account is served on a personal domain, so the recorded Pages settings (`fixtures/ci/scratch/repo/pages.json`, `fixtures/ci/fixture/repo/pages.json`: `html_url` and the certificate's domains) and the two passing viewer logs (`…/logs/viewer-45304198237-1-passed.log`, `viewer-45825297223-1-passed.log`: the deployed page URL) contain it. The earlier `fixtures/ci/e2e/` copies were replaced on 2026-11-26 but stay in the history. The tests read `pages.json` (`ci-helpers.ts`, `state.test.ts`) but not the domain, so replacing it with a placeholder such as `example.github.io` in those four files is safe; the history still holds it unless rewritten.
- **The owner's name** is in `LICENSE` and `NOTICE` (the MIT copyright line, which the licence needs) and in two live-run prompts (`--author "Nikhil Raghavendra"`).
- **Home directory paths: none.** No `/Users/<name>` or `/home/<name>` of the owner's appears in any file or any commit. Fixtures were recorded with home paths replaced by `/home/user` (each fixture README says so); the `/home/runner` paths are GitHub's runners.
- **Scratch paths.** `~/tapeloop-live/…` appears 142 times in 63 files (docs and live-run records): a directory name, not personal data.

## What is in the package tarball

None of the above. `npm run pack:release` builds `tapeloop-0.1.0.tgz` (227 files since 2026-11-27: the launcher's compiled JavaScript, TapeLoop's two bundled workspaces, `data/`, README, LICENSE, NOTICE and CHANGELOG; the exact list is `packages/cli/test/unit/__snapshots__/package-files.txt`). Two things were fixed for it in this pass:

- NOTICE named the CI fixtures' repositories by account; it now names them by purpose.
- The generated `package.json` had `repository`, `homepage` and `bugs` URLs naming the account; they are left out while the repository is private.

`packages/cli/test/unit/package-files.test.ts` fails if any packed file names the account, a Gmail or GitHub noreply address, or a home directory. The name in LICENSE and NOTICE stays: MIT requires the copyright notice.

When the repository goes public, add `"repository": { "type": "git", "url": "git+https://github.com/<owner>/tapeloop.git" }` to `packages/cli/package.json`; the staging script carries it over, and npm then links the package page to the repository.

## The commit history

No action has been taken. The options, from least to most change:

1. **Publish the history as it is.** Simplest; every commit SHA cited in the docs stays valid (15 distinct SHAs of this repository, cited in `AGENTS.md`, five ADRs and other docs, for example the defect table in `docs/e2e-report.md`). Cost: the Gmail address is public on all 213+ commits, permanently (forks and clones keep it). The username and domain stay in the history even if scrubbed from the tree.
2. **Rewrite the history** with `git filter-repo`: a mailmap to the noreply address, and `--replace-text` for the domain (and the username, if wanted). Keeps the history's shape and authorship dates. Costs: every SHA changes, so the 15 cited SHAs must be mapped (filter-repo writes `commit-map`) and the docs updated; the private repository's `main` must be force-pushed or the rewrite pushed to a new repository; any existing clone must be re-cloned. Scrubbing the username from recorded fixtures also changes test data, so the CI tests must pass on the rewritten tree.
3. **Start the public repository from one commit.** Make a new public repository whose first commit is today's tree (scrubbed as wanted), keeping this private one as the full record. Cleanest for privacy and simplest to do. Costs: the public history starts at release; cited SHAs point into a history the public cannot see (the docs should say so, or drop them); `git blame` starts over.
4. **`.mailmap` only.** Changes how `git log` and GitHub display the author, not the commits: the address stays in every commit object. Not a privacy fix on its own.

Whichever is chosen: set this repository's `git config user.email` to the noreply address first, and turn on GitHub's "Keep my email addresses private" and "Block command line pushes that expose my email", so new commits do not reintroduce it.

## Secrets

- **gitleaks v8.30.1** (`zricethezav/gitleaks:latest`, run read-only in Docker) over the full history of every branch (210 commits at the time of the scan): 10 findings, all the same false positive: `CACHE_KEY: c64598ebb40a937a93d97cceb7dfde03` in `packages/shared/test/fixtures/ci/scratch/logs/gds-45268169723-1-info-yaml.failed.log`, an Actions cache key (a hash of the build's inputs that tt-gds-action prints), not a credential.
- **A pattern scan** of `git log --all -p` for GitHub tokens (`ghp_`, `gho_`, `ghs_`, `ghu_`, `ghr_`, `github_pat_`), npm tokens, OpenAI and Anthropic keys, AWS access keys, Google API keys, Slack tokens, private key blocks and npm `_authToken` lines: no match.
- **Secret-bearing file names** ever committed (`.env*`, `.npmrc` with a token, keys, `auth.json`, `hosts.yml`, credentials): only `.npmrc`, which holds `ignore-scripts`, `save-exact` and `engine-strict`, no token.

Conclusion: no token or key is in the repository or its history. When public, turn on GitHub's secret scanning and push protection (free for public repositories).

## Other things to do when going public

- **CI fixtures expire.** GitHub deletes the CI fixture repository's run logs and artifacts on 2027-02-24 (AGENTS.md, Open questions); the `github` integration test then skips those parts, and the weekly upstream report asks for fresh runs in every weekly report of the last five weeks (from 35 days before).
- **Provenance.** `release.yml` adds `npm publish --provenance` automatically once the repository is public (npm requires a public source repository for it).
- **Scheduled workflows.** GitHub disables a public repository's scheduled workflows after 60 days without activity; the weekly upstream report would stop until re-enabled.
- **Actions minutes.** Free for public repositories; while private, the CI workflow (about 2.5 minutes a push) and the upstream report (one billed minute a week; its first run took 21 s) count against the account's allowance.
- **Development records.** Decide whether `AGENTS.md`, `docs/plans/`, `docs/e2e-report.md` and `tools/live-driver/runs/` should be public. They are useful context for contributors and contain no secrets, but they include costs, model names and repository names.
- **Delete the throwaway repositories** the end-to-end report lists as safe to delete (`docs/e2e-report.md`, "Repositories"), except `tapeloop-ci-fixture`, which the integration test reads.
- **Community files** if outside contributions are wanted: `CONTRIBUTING.md`, `SECURITY.md` (how to report a vulnerability; the guard's limits are already in `docs/security.md`), issue templates, and branch protection on `main`.
