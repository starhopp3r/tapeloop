# 0010. Publish one `tapeloop` package with TapeLoop's workspaces bundled

- Status: Accepted
- Date: 2026-11-25

## Context

ADR 0001 decided that `tapeloop` is a launcher depending on the published Pi package at an exact version. It did not decide how the launcher and TapeLoop's own code reach a user's machine. The repository has three npm workspaces:

- `packages/cli` (`tapeloop`): the launcher, compiled to `dist/`.
- `packages/shared` (`@tapeloop/shared`): plain TypeScript compiled to `dist/`, the only code that reads `data/`.
- `packages/tapeloop-pack` (`@tapeloop/pack`): the Pi package, loaded by Pi from TypeScript through jiti, so it has no build step.

All three were `private`, and `data/versions.json` and `data/templates.json` sit at the repository root, outside every workspace. `packages/shared` finds `data/` by walking up from its own file (`dataDir()`). So `npm pack` in `packages/cli` produced a tarball whose dependencies `@tapeloop/shared@0.0.0` and `@tapeloop/pack@0.0.0` exist on no registry and which had no `data/`: it could not install. `.npmrc` sets `ignore-scripts=true` (Pi's README recommends installing without lifecycle scripts), so a `prepack` step would not run either.

Facts checked on 2026-11-25 with npm 11.12.1 and npm 10.9.3 (Node 22.19.0):

- A package's `bundleDependencies` are installed from its own tarball, and npm counts a bundled package's own `dependencies` as part of the bundle: with `yaml` declared by the bundled `@tapeloop/shared` but absent from the tarball, `npm install -g` created an empty `node_modules/yaml` and the launcher failed with `ERR_MODULE_NOT_FOUND`. Declared by the top-level package instead, npm installs it normally and Node finds it by walking up.
- Pi aliases `@earendil-works/pi-coding-agent`, `pi-tui`, `pi-ai` and `typebox` for every extension it loads (`dist/core/extensions/loader.js`, `getAliases()`), so the pack's peer dependencies need not be installed separately.

## Options

1. **Publish three packages** (`tapeloop`, `@tapeloop/shared`, `@tapeloop/pack`). Needs the `@tapeloop` npm scope, three publishes in step for every release, and `data/` moved into `shared`. Lets a user install the pack into their own Pi, which no decision asks for.
2. **One package, workspaces bundled.** A script stages one directory: the launcher's compiled code, `shared` and the pack under `node_modules/@tapeloop/` as `bundleDependencies`, `data/`, README, LICENSE, NOTICE and CHANGELOG; Pi and `yaml` stay normal dependencies. One name, one publish, and the file layout `dataDir()` and `import.meta.resolve("@tapeloop/pack/package.json")` already expect.
3. **One package with everything compiled into one file** (a bundler). Adds a build tool and changes how the pack is loaded (Pi loads it from TypeScript files on disk), for no gain over option 2.

## Decision

Option 2. `scripts/stage-package.ts` builds the package in `.release/package/` and `npm run pack:release` packs it. The workspaces stay `private` and versioned together; the published name is `tapeloop` (free on npm on 2026-11-25; checked without registering anything). Only TapeLoop's own code is bundled: every third-party package is installed by npm from its own tarball.

## Consequences

- `npm pack` in `packages/cli` is not the release artifact; `npm run pack:release` is. RELEASE.md and `.github/workflows/release.yml` use it.
- `packages/cli/test/unit/package-files.test.ts` stages the real package and pins its exact file list in a snapshot, so any added or removed file is a reviewed change. It also checks that no test, fixture, development tool, plan, map or declaration ships, that Pi is pinned exactly and nothing of Pi's is bundled, and that no file names the owner's account, email or home directory.
- `scripts/verify-install.ts` checks an installed package (`--version`, `doctor`, `new`, the TUI in a pseudo-terminal with and without a model); `scripts/verify-clean-container.ts` runs it in `node:22.19.0-slim`. Both passed on 2026-11-25 (macOS into a temporary prefix, and the container), after the `yaml` fix above.
- An install from npm resolves Pi's own version ranges afresh, so transitive patch versions can differ from `package-lock.json`. TapeLoop ships no `npm-shrinkwrap.json`; if a transitive release ever breaks an install, shipping one is the fix to consider.
- The package's `repository` field is left out while the repository is private (it would name the account and lead nowhere); `stage-package.ts` carries it over from `packages/cli/package.json` once it is added there (docs/going-public.md).

## Amendments

### 2026-12-05: a test that passes only on a retry is flaky, and fails the run

The owner's rule: "'Failed, then passed when run again' is not a pass. … From now on a test that passes only on a re-run is reported as flaky, by name, in every final report." Since 2026-11-30 the release workflow retried a failed test up to twice (`TAPELOOP_TEST_RETRY=2`, ADR 0014, Amendments) and counted a pass on a retry as a pass, without naming the test, so a release run could hide exactly what the rule asks to show.

Every test run now loads `scripts/test/flaky-reporter.ts` beside Vitest's default reporter. At the end of a run it names every test that passed only after a retry (`FLAKY <file> > <test> (passed after N retries)`), adds them to GitHub's step summary and as error annotations when it runs in Actions, and fails the run. The release workflow keeps its retries for one reason only: a test that fails every try is a failure, one that passed on a retry is flaky, and the run says which. Local runs and pull requests' CI set no retries, so a flaky test fails there as it always did. Tests: `scripts/test/flaky-reporter.test.ts` (the report's words, and a child Vitest running a test that fails the first time: named and exit 1 with a retry, a plain failure without one, exit 0 when it passes first time) and `scripts/test/release-retry.test.ts`.

### 2026-12-06: local test runs use at most 4 workers, and the release retries stay

The owner's decisions. Vitest runs one fewer test file at once than the machine has cores (7 on the owner's 8-core laptop). Measured on 2026-12-05 on main with 16 spinning threads beside the full run: with that default the load had a median of 49 and peaked at 115; with 4 workers, a median of 28 and a peak of 34, for 15 min 13 s instead of 13 min 48 s, and every test passed in both. Local runs now use at most 4 (`scripts/test/workers.ts`, read by `vitest.config.ts`); `TAPELOOP_TEST_WORKERS` changes it (a whole number, or a percentage of the cores), and `--maxWorkers` on the command line still wins. CI keeps Vitest's default: this repository is private, and GitHub gives a private repository's `ubuntu-latest` runner 2 CPUs (GitHub's runner reference, checked 2026-12-06), so Vitest already runs 1 file at a time there and a cap of 4 would change nothing. Tests: `scripts/test/workers.test.ts`.

The release workflow keeps `TAPELOOP_TEST_RETRY=2`. A pass on a retry still fails the run (above); the retry only tells a flaky test from a broken one.

### 2026-12-06: tools run through npm scripts or `npx --no`, never a bare `npx`

The owner's rule, after a session ran `biome` through a bare `npx` twice, at 04:46 and 04:47 on 2026-12-06 (UTC+8), in a fresh git worktree where `npm ci` had not yet run. `npx` found no `biome` installed there and fetched the package of that name from npm: `biome` 0.3.3, "A simple way to manage environment variables on a per-project basis", by Ryan Gaus (npm user 1egoman), published 2016-07-12 and its latest version, with 106 dependencies, unrelated to Biome (`@biomejs/biome`). The archive in npm's cache matched the registry's SHA-512. Read as information: it has no install script of its own; of its dependencies only core-js 2.6.12 runs one, which prints a banner and may write `core-js-banners` in the temporary directory. Its command first creates `~/.biome` if it is missing, then hands the arguments to commander 2.20.3; `check` and `format` are not among its commands (`init`, `add`, `use`, `edit`, `vars`), and it has no handler for an unknown one, so it did nothing more. Its code makes a network request only from `biome init` with a template URL, starts a program only from `use` (`$SHELL -i`) and `edit` (`$EDITOR`), and reads only its own files (`~/.biome`, `Biomefile` in the directory it runs in) and, of the environment, its own settings (`BIOME_*`), `SHELL`, `EDITOR`, `VISUAL`, the home folder and what its colour library checks for colour support. Nothing else in the home folder changed in those minutes apart from two macOS system files; no launch agent or daemon and no shell start-up file changed that day. The session removed the empty `~/.biome` and npx's copy at 04:47. The session judged it harmless and reported how to the owner.

`npx --no <tool>` runs the tool `npm ci` installed and, when it is missing, stops with npm's error "missing packages and no YES option" (npm 11.12.1, checked 2026-12-06). It may still ask the registry which version the name would be, but downloads and runs nothing. Options after the tool's subcommand reach the tool (`npx --no vitest run --project unit -u <file>`); one directly after the tool's name that npm also knows, such as `--version`, is taken by npm, so that form needs `--` (`npx --no -- vitest --version`). The repository's commands now say `npx --no vitest` (the release workflow, README, RELEASE.md, ADR 0014, the CI fixture's README, a test comment and the KLayout re-pin step in `pins-check.ts`), and `scripts/test/no-bare-npx.test.ts` fails on a bare `npx`, `npm exec` or `npm x` in any file git tracks: one followed by whitespace and anything but `--no`. A name alone in backticks passes, so prose can still name the command.
