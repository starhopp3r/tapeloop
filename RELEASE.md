# Releasing TapeLoop

The exact steps to publish a release to npm, in order. Publishing happens only in GitHub Actions (`.github/workflows/release.yml`), only when a person starts it, and only when its `dry_run` box is unchecked and `confirm` repeats the version. Nothing in this repository publishes, tags or pushes on its own. Commands are for the repository root on `main`.

The package is `tapeloop` (free on npm when checked on 2026-11-25, without registering anything). How it is built is ADR 0010: `npm run pack:release` stages the launcher with TapeLoop's own workspaces bundled and Pi as a dependency at the exact pinned version.

## Before the first release (once)

1. **npm account.** Sign in, and make sure two-factor authentication is on (npm requires it for publishing):

   ```sh
   npm login
   npm whoami
   ```

2. **Check the name is still free.** `npm view tapeloop` must answer `404 Not Found`. If someone has taken it, choose a scoped name under your account (`@<your-npm-user>/tapeloop`): set it as `name` in `packages/cli/package.json`, run `npm install`, update the README's install line, and the `tapeloop` command stays the same.

3. **A publish token for Actions.** On npmjs.com, Access Tokens → Generate New Token → Granular Access Token: read and write for packages, with "Bypass two-factor authentication" so CI can publish, expiring in a few days. (A brand-new package cannot be selected yet, so the first token covers all your packages; narrow it to `tapeloop` after the first publish.) Store it as a repository secret, typed in at the prompt so it never lands in your shell history:

   ```sh
   gh secret set NPM_TOKEN
   ```

   After the first publish you can switch to npm's trusted publishing for this workflow (npm package settings → Trusted publisher → GitHub Actions, workflow `release.yml`) and delete the token; check npm's documentation for its current requirements for private repositories.

4. **The real-terminal check.** Done for Ghostty 1.4.0 on 2026-11-26 (every item confirmed by the owner). Before a release with UI changes, run `docs/terminal-checklist.md` again in at least one of Terminal.app, iTerm2 or Ghostty, and record the result there.

## Each release

1. **Start clean and green.**

   ```sh
   git switch main && git pull --ff-only
   git status            # nothing to commit
   npm ci
   npm run check
   npm test
   ```

2. **Run the slow integration tests locally** (they need Docker, the PDKs and the network; the release workflow runs only `network,github` unless you choose `all`):

   ```sh
   TAPELOOP_INTEGRATION=all npm test
   ```

   **`/view-chip`'s fidelity test is manual.** The release workflow's runner has no PDKs, so it skips this test; it must pass here, with the PDKs installed (run `tapeloop doctor` once in a project of each template), before publishing:

   ```sh
   TAPELOOP_INTEGRATION=pdk,github npx --no vitest run packages/shared/test/integration/view-fidelity.test.ts
   ```

   It checks every layer of each PDK's layer file against KLayout's pixels, the panel's renderer against plain KLayout for fixed regions and zoom levels, and the CI fixture's layout against the render CI published for it (ADR 0012). `TAPELOOP_INTEGRATION=all npm test` above includes it.

   Note when the `github` test says its run logs have expired (after 2027-02-24; AGENTS.md, Open questions), or that the CI fixture repository is missing or has lost its runs: it names the repository and points at `packages/shared/test/fixtures/ci/fixture/README.md` to recreate it.

3. **Check upstream.** `node packages/cli/dist/bin.js doctor --check-pins`, and read the open `upstream` issue if there is one: its "Needs a codebase change" section is what a release may need. Decide whether anything must change before the release; never re-pin as part of a release.

   Shuttle dates no longer need a release. TapeLoop reads every shuttle open for each template's PDK, its tiles, reservations and closing date from Tiny Tapeout when it starts (ADR 0011); `shuttleStatus` in `data/versions.json` is only the fallback shown offline, so a shuttle opening or closing between releases changes nothing here. The issue lists shuttles under "Information only".

4. **Prepare the version.** For a later release, put the changes under "## Unreleased" in `CHANGELOG.md` first. Then:

   ```sh
   node scripts/release.ts prepare 0.1.0     # sets the version everywhere, dates the changelog section
   git diff                                  # review: CHANGELOG.md, plus the three package.json files and
                                             # package-lock.json when the version changed (0.1.0 was already set)
   npm run check && npm test
   git commit -am "Release 0.1.0"
   node scripts/release.ts check 0.1.0       # must say "Ready to release 0.1.0."
   ```

5. **Look at the package yourself.**

   ```sh
   npm run pack:release
   tar tzf .release/tapeloop-0.1.0.tgz       # matches packages/cli/test/unit/__snapshots__/package-files.txt
   node scripts/verify-clean-container.ts .release/tapeloop-0.1.0.tgz   # Node 22.19 in Docker, no other tools
   ```

6. **Push the release commit** and wait for CI:

   ```sh
   git push origin main
   gh run watch "$(gh run list --workflow ci.yml --limit 1 --json databaseId --jq '.[0].databaseId')"
   ```

7. **Dry run the release workflow.** It runs every gate, packs, installs the tarball on Linux, runs `scripts/verify-install.ts` and `npm publish --dry-run`, and stops there:

   ```sh
   gh workflow run release.yml -f version=0.1.0 -f dry_run=true -f integration=network,github
   gh run watch "$(gh run list --workflow release.yml --limit 1 --json databaseId --jq '.[0].databaseId')"
   ```

   Read the "Pack and verify the install" job's `npm publish --dry-run` output: name `tapeloop`, version 0.1.0, 227 files.

8. **Publish.** This is the deliberate step. In the browser: Actions → Release → Run workflow, version `0.1.0`, uncheck "Dry run", type `0.1.0` in "To publish: type the version again". Or:

   ```sh
   gh workflow run release.yml -f version=0.1.0 -f dry_run=false -f confirm=0.1.0 -f integration=network,github
   gh run watch "$(gh run list --workflow release.yml --limit 1 --json databaseId --jq '.[0].databaseId')"
   ```

   The workflow runs the gates again, publishes the tarball it tested, pushes tag `v0.1.0`, and makes a GitHub release with the changelog section and the tarball.

## After publishing, check

1. npm has it:

   ```sh
   npm view tapeloop version dist-tags.latest dist.integrity engines dependencies
   ```

   `dependencies` shows `@earendil-works/pi-coding-agent` at exactly the pinned version.

2. A clean install from the registry works, on Node 22.19 with nothing else installed:

   ```sh
   node scripts/verify-clean-container.ts tapeloop@0.1.0
   ```

   And on your own machine, into a throwaway prefix:

   ```sh
   prefix=$(mktemp -d) && npm install -g --prefix "$prefix" tapeloop@0.1.0
   node scripts/verify-install.ts --bin "$prefix/bin/tapeloop" --pty . \
     --faux packages/cli/test/fixtures/faux-model.ts --expect-version 0.1.0
   ```

3. The tag and release exist: `git fetch --tags && git tag -l v0.1.0` and `gh release view v0.1.0`.
4. The npm page (https://www.npmjs.com/package/tapeloop) shows the README, the MIT licence and no repository link (none until the repository is public).
5. Narrow or delete the npm token (step 3 above), and remove `NPM_TOKEN` if you moved to trusted publishing.

## If something went wrong

- **Before publishing**, fix it on `main` and start again from step 4; nothing has left the repository.
- **A bad release**: publish a fixed patch version and deprecate the bad one: `npm deprecate tapeloop@0.1.0 "Use 0.1.1: <reason>"`. npm allows `npm unpublish tapeloop@0.1.0` only within 72 hours and only if nothing depends on it, and a version number can never be reused.
- **The workflow published but the tag or release failed**: create them by hand from the release commit: `git tag v0.1.0 <sha> && git push origin v0.1.0`, then `gh release create v0.1.0 --notes "$(node scripts/release.ts notes 0.1.0)"`.

## Making the repository public (optional, separate)

Publishing to npm does not require a public repository. If you decide to make it public:

1. Work through `docs/going-public.md`: the commit email, the account name and personal domain in fixtures, and the choice of what to do with the history. Do this before the switch, because a public history cannot be taken back.
2. Add `repository` to `packages/cli/package.json` (`docs/going-public.md` gives the value), so the next release links to the repository.
3. Switch visibility:

   ```sh
   gh repo edit --visibility public --accept-visibility-change-consequences
   ```

4. Turn on secret scanning and push protection (Settings → Code security), and "Keep my email addresses private" and "Block command line pushes that expose my email" on your GitHub account.
5. The next release gets npm provenance automatically (`release.yml` adds `--provenance` when the repository is public).

## Open questions in AGENTS.md, sorted for publishing

Reviewed 2026-11-25.

**Must be done before publishing**

- *Real terminals*: done in Ghostty 1.4.0 on 2026-11-26 (`docs/terminal-checklist.md`); Terminal.app and iTerm2 are not yet confirmed.

**Should be documented (and now are)**

- *Not yet verified with real tools*: `docs/unverified.md`, linked from the README, chiefly xschem's LVS netlist, local KLayout and Magic, and post-layout simulation from a drawn layout.
- *Precheck locally*: precheck runs in the template's CI only (README, "Where TapeLoop stops", and `docs/troubleshooting.md`).
- *The IHP shuttle*: TTIHP27a is under Future Chips; readiness says nothing can be submitted until it opens (`docs/troubleshooting.md`).
- *Pi's licence text*: the package bundles none of Pi's code (ADR 0010; the package-contents test checks that only TapeLoop's workspaces are bundled), so it need not carry Pi's licence; NOTICE credits Pi.
- *The first gate-level run builds the simulation image* (about 4 minutes, 825 MB) and *Colima's context reset*: `CHANGELOG.md` and `docs/troubleshooting.md`.

**Can wait**

- *CI runs expire on 2027-02-24*: start fresh runs in `tapeloop-ci-fixture` and record them before then (`fixtures/ci/fixture/README.md`); the weekly upstream report reminds in every weekly report of the last five weeks (from 35 days before).
- *cocotb test selection*: move to `COCOTB_TEST_FILTER` once cocotb quotes it; the weekly upstream report now watches cocotb's releases and the templates' pins.
- *Precheck locally*: building `tt_precheck` (a pinned image, a KLayout Python module, the precheck PDKs).
- *Scratch `~/tapeloop-live/`* and the throwaway e2e repositories: delete when convenient (not the fallback repository the integration test reads).
- *ihp-analog*: left out deliberately.
- *O3* (the tdd rule skipped once by the model): left as the owner decided.

Everything else under Open questions is recorded as done.
