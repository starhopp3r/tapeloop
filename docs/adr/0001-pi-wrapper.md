# 0001. Ship `tapeloop` as a launcher that depends on published Pi

- Status: Accepted
- Date: 2026-11-23

## Context

TapeLoop needs a `tapeloop` executable that:

- (a) shows TapeLoop's name instead of Pi's,
- (b) keeps config, sessions and credentials in its own directory, apart from a user's Pi install,
- (c) always loads the bundled TapeLoop Pi package,
- (d) takes new Pi releases with little work.

This ADR records a time-boxed spike that built both candidates from AGENTS.md. The spike code is throwaway and lives under `spike/`.

### Pi version tested

| Item | Value |
|---|---|
| npm package | `@earendil-works/pi-coding-agent@1.6.0` (npm `latest` on 2026-11-23) |
| tarball integrity | `sha512-zX1BVEsshx7A2MRuQ6jfr3RJGWw4Wn+vLq5ZfmlvS1RskhRmByaSZVXH/zcwRrWHO7qPgs98pNCbPOEti/t0fQ==` |
| source tag | `v1.6.0` in https://github.com/earendil-works/pi, commit `faac585884ae2c013a6b1400f3e9e77f10b34bac` |
| install | `npm install --ignore-scripts`, as the package README recommends (`README.md:40`, `README.md:78`) |
| Node | v26.0.0 on macOS (Pi requires `>=22.19.0`, `package.json` `engines`) |

The scaffold session should copy these values into the pins data file. They must not be hardcoded anywhere else.

### Facts from Pi 1.6.0

File paths are relative to the installed package `node_modules/@earendil-works/pi-coding-agent/`, unless marked as coming from the source tag.

1. **Branding comes from a `package.json` that Pi reads at run time.**
   - `docs/cli-integration.md` §"Fork and rebrand Pi" (line 82) says a source fork sets `piConfig.name`, `piConfig.configDir` and `bin`.
   - `dist/config.js:476-496` (source `packages/coding-agent/src/config.ts:578-606` at the tag) reads `piConfig` from `getPackageJsonPath()` when the module loads. From it Pi derives `APP_NAME`, `CONFIG_DIR_NAME`, `ENV_AGENT_DIR` (`${APP_NAME}_CODING_AGENT_DIR`) and `ENV_SESSION_DIR`.
   - The published 1.6.0 `package.json` sets only `piConfig.configDir: ".pi"`. It has no `name`, so `APP_NAME` falls back to `"pi"`.
   - The bundle build does not inline `package.json`. `scripts/build-coding-agent-bundle.mjs` at the tag defines only `PI_BUNDLED_NODE`. A fork that changes only `package.json` therefore builds code that behaves the same as upstream. It is not byte-identical: a local build of the fork produced different bundle chunk hashes from the published tarball (13 differing files in `dist/bundle`).
2. **The package directory can be set from outside.**
   - `docs/environment-variables.md` §"Pi Process Configuration" (line 75) documents `PI_PACKAGE_DIR` ("Override the package directory, useful for Nix/Guix store paths").
   - `dist/config.js:334-345`: `getPackageDir()` returns `PI_PACKAGE_DIR` when it is set. Because of that, it also decides which `package.json` supplies `piConfig`.
   - The variable name is fixed. It is not derived from `APP_NAME`.
3. **The agent directory follows the brand.**
   - `docs/configuration.md` §"Agent directory" (line 7): `settings.json`, `auth.json`, `models.json`, `mcp.json`, extensions, skills and sessions all live under `<agent-dir>`.
   - `dist/config.js:510-516`: `<agent-dir>` defaults to `~/${CONFIG_DIR_NAME}/agent`.
   - The project directory is `CONFIG_DIR_NAME` too, so a project gets `.tapeloop/` instead of `.pi/`.
4. **`main()` is exported but not documented.**
   - `dist/index.d.ts:35` exports `main(args, { extensionFactories })`.
   - `docs/sdk.md` does not mention `main()`. It documents `createAgentSession` and `InteractiveMode`, `runPrintMode` and `runRpcMode`.
   - `dist/main.js:483-514`: `main()` parses the CLI, dispatches the subcommands (`install`, `update`, `config`, `auth`, `mcp`) and sets up the HTTP dispatcher itself.
   - The only setup it leaves to the bin is `dist/cli/setup.js`. That file sets `process.title`, `PI_CODING_AGENT=true` and `AI_AGENT=pi`, and it is not exported.
5. **A local package loads with `-e`.**
   - `docs/cli.md` §"Resources" (line 188) says `-e <path>` loads a directory and is repeatable. `-ne` does not disable explicit `-e` paths.
   - `docs/packages.md` §"Create a package": a directory follows normal package discovery, so one `-e` brings in the package's extensions, skills and prompts.
6. **Self-update follows Pi's releases, not TapeLoop's.**
   - `docs/cli.md` §"Update Pi or packages" (line 271): `update` with no target updates Pi itself.
   - `dist/package-manager-cli.js` `getSelfUpdatePlan()` asks `https://pi.dev/api/latest-version` and installs `latestRelease.packageName ?? PACKAGE_NAME`. If that name differs from `PACKAGE_NAME`, it runs the update and uninstalls the current package.
   - `PI_SELF_UPDATE_COMMAND` (§"Custom update command", line 287) runs only when pi.dev reports a newer Pi release. It cannot express "update TapeLoop".
   - The background update notice is turned off by `PI_SKIP_VERSION_CHECK` (`dist/utils/version-check.js:66`). There is no setting for it.
7. **Install telemetry goes to pi.dev.** `dist/modes/interactive/interactive-mode.js` `reportInstallTelemetry()` calls `https://pi.dev/api/report-install` unless `PI_TELEMETRY` or the `enableInstallTelemetry` setting turns it off (`docs/settings.md` §"Updates, telemetry, and warnings").
8. **Some "pi" strings ignore `piConfig`.** These are hardcoded in 1.6.0, so a package.json-only fork does not change them either:
   - `tapeloop auth --help` prints `pi auth login …` and `Credentials are stored in ~/.pi/agent/auth.json` (`dist/cli/auth-command.js:20-28`).
   - The untrusted-project notice ends "then restart pi".
   - `update --help` says "Update pi".
   - The `--help` environment list names `PI_*` variables.
   - `/share` titles a session "Pi session" (`dist/modes/interactive/session-share.js:108`).
   - These URLs stay on pi.dev: the share viewer, the changelog, the model catalog and telemetry.
   - The first-time setup flow is turned off for any non-official name (`dist/cli/startup-ui.js:15-21, 92-113`). That is harmless here.
9. **The extension UI covers visible branding.**
   - `docs/extensions.md` §"Widgets, Status, and Footer" (line 2891) documents `ctx.ui.setHeader` and `ctx.ui.setTitle`.
   - §`ctx.mode` (line 1171) and §`ctx.hasUI` (line 1175) give the guards for print, JSON and RPC modes.
   - §`resources_discover` (line 448) lets an extension add skill, prompt and theme paths.

## Options

### Candidate A: dependency wrapper (`spike/candidate-a/`)

A separate npm package depends on `@earendil-works/pi-coding-agent` at an exact version. Its bin (`spike/candidate-a/bin/tapeloop.mjs`, about 60 lines) does five things:

1. Writes a one-file identity directory `~/.tapeloop/pi-identity/<pi-version>/package.json`. It holds Pi's own `name` and `version` plus `piConfig: { name: "tapeloop", configDir: ".tapeloop" }`. This directory is inside the TapeLoop-managed directory.
2. Sets `PI_PACKAGE_DIR` to that directory and imports Pi, so `config.js` reads TapeLoop's identity. It then deletes `PI_PACKAGE_DIR`. Later lookups of themes, docs and assets therefore use Pi's real directory, and child processes do not inherit the override.
3. Does what `cli/setup.js` does, with TapeLoop's name (`process.title`, the process markers). It also sets `PI_SKIP_VERSION_CHECK=1`.
4. Handles `--version` itself (`tapeloop 0.0.0-spike (pi 1.6.0)`). It intercepts the self-update forms of `update` and points the user at TapeLoop's own update path. `update --extensions` and `update --models` still reach Pi.
5. Calls Pi's `main()` with `-e <bundled TapeLoop package>` in front of the user's arguments. It skips this for subcommands that start no session.

Verified in a sandbox `HOME` with a fake `~/.pi/agent/settings.json`. Runs used the offline `fauxProvider` from `@earendil-works/pi-ai` (`spike/fixtures/faux-model.ts`), so no credentials were needed.

| Check | Result |
|---|---|
| `--help` | Starts "tapeloop - AI coding assistant", every usage line reads `tapeloop …`, and the env list shows `TAPELOOP_CODING_AGENT_DIR (default: ~/.tapeloop/agent)` |
| Interactive (pseudo-terminal, `--tui-mode regular`) | Trust prompt says "allows tapeloop to load .tapeloop settings". The extension's `setHeader` replaced Pi's header. Terminal title went `tapeloop - spike`, then `TapeLoop`. No "π" or "pi" appeared on screen |
| Print (`-p`) | Correct answer, exit 0. Extension saw `mode=print hasUI=false` |
| JSON (`--mode json`) | Full event stream from `session` to `agent_settled`. Extension saw `mode=json` |
| RPC (`--mode rpc`) | `get_commands` lists `tapeloop-ping` (extension), `tl-spike` (prompt) and `skill:hello-chip` (skill). `prompt` works. Extension saw `mode=rpc hasUI=true`, and `setTitle` arrived as an `extension_ui_request` |
| Directories | Sessions, `auth.json` and `models-store.json` were written under `~/.tapeloop/agent`. `~/.pi` was unchanged |
| Agent's bash tool env | `AI_AGENT=tapeloop`, `PI_CODING_AGENT=true`, the `PI_SESSION_*` variables and `PI_SKIP_VERSION_CHECK=1`. No `PI_PACKAGE_DIR`, so a `pi` run by the agent is the user's own Pi |
| `tapeloop update` | Intercepted, exit 1, with TapeLoop's message. Without the intercept it would install Pi from pi.dev |

Taking a Pi update: change the exact version in the pins file and `package.json`, reinstall, and run the branding tests below. No rebase and no rebuild of Pi.

What does not work, or rests on an implementation detail:

- The fact 8 strings still say "pi". The same is true of the fork.
- The approach depends on two things the docs do not promise. One is that `config.js` reads `package.json` once, at import time. The other is the `main()` export. If either changes, branding fails visibly: the help text would say "pi" and paths would point at `~/.pi`. It does not fail silently. Branding tests in TapeLoop's own suite catch it on every Pi bump.
- If Pi stopped reading `PI_PACKAGE_DIR` at import time, there is a fallback. Keep `PI_PACKAGE_DIR` set for the whole process and give the identity directory symlinks to Pi's `dist/`, `docs/`, `examples/`, `README.md` and `CHANGELOG.md`. The cost is that TapeLoop must then remove the variable from the agent's shell environment with a `spawnHook` (`docs/extensions.md` line 2433). This fallback was not built.
- A child-process launcher (spawn Pi's `dist/bundle/cli.js` with env vars) would avoid `main()` but needs that fallback. It also costs a second Node startup and signal forwarding. It was not built.

### Candidate B: thin fork (`spike/candidate-b/`)

`spike/candidate-b/apply-brand.sh <tag>` clones Pi at the tag, creates branch `tapeloop/<tag>` and commits one edit to `packages/coding-agent/package.json`: `piConfig.name`, `piConfig.configDir` and `bin`. Against `v1.6.0` the diff is that one file, 3 insertions and 2 deletions.

The spike tested two artifacts:

- **The published 1.6.0 tarball with only its `package.json` replaced** by the forked one (`spike/candidate-b/overlay/`). Every check in the table below ran against this.
- **A full monorepo build of the fork.** `npm ci --ignore-scripts && npm run build` at the tag succeeded in about 5 minutes and left a 690 MB checkout. Its `--help` starts "tapeloop - …", `--version` prints `1.6.0`, and the RPC probe gave the same results as the overlay when the package was passed with `-e`.

| Check | Result |
|---|---|
| `--help`, paths, env names | Same as A: `tapeloop …`, `~/.tapeloop/agent`, `TAPELOOP_CODING_AGENT_DIR` |
| Print, JSON, RPC | Work, as in A, when the package is passed with `-e` |
| `--version` | `1.6.0`. That is Pi's version, and there is nowhere to show TapeLoop's |
| Bundled TapeLoop package | **Not loaded.** RPC `get_commands` without `-e` showed none of the package's commands. Meeting (c) needs a launcher script (which is Candidate A again), a `packages` entry written into the user's settings (which they can remove), or source edits beyond `package.json` |
| Update notices and `update` | Pi's background check stays on, because nothing can set `PI_SKIP_VERSION_CHECK`. Users see notices for Pi releases. Publishing the fork needs a new package `name`, since `@earendil-works` is not ours. Then `getSelfUpdatePlan()` sees `packageName !== PACKAGE_NAME`, installs `@earendil-works/pi-coding-agent` and uninstalls TapeLoop (fact 6) |
| Agent's bash tool env | `AI_AGENT=pi`, `PI_CODING_AGENT=true`, because the fork's `cli/setup.js` is unchanged |

Taking a Pi update: run `apply-brand.sh <new-tag>`, build the monorepo (11 packages: the root `build` script in `package.json` at the tag), and publish the forked coding-agent under TapeLoop's own npm name. That publish has to repeat Pi's release checks (`prepublishOnly`, `check:install-lock:coding-agent`). Bumping Pi's other packages (`pi-ai`, `pi-tui` and so on) needs no fork work, because they stay as published dependencies.

## Licence obligations

Pi is MIT, "Copyright (c) 2025 Mario Zechner" (`LICENSE` at the tag; `package.json` `license`).

- **A:** TapeLoop's tarball contains none of Pi's code. npm installs Pi with its own `LICENSE`. MIT asks for nothing more, but TapeLoop's `NOTICE` should still credit Pi as a runtime dependency, alongside mattpocock/skills. The identity `package.json` written at run time copies Pi's `name` and `version` only.
- **B:** TapeLoop redistributes a modified copy of Pi. The fork must keep Pi's `LICENSE` and copyright notice untouched, `NOTICE` must list Pi (AGENTS.md already requires this for the fork route), and the published fork package must carry the licence.

Both candidates install Pi's npm dependencies, which have their own licences. Neither candidate bundles them.

## Decision

Chosen: **Candidate A**, the dependency wrapper on the published `@earendil-works/pi-coding-agent`, pinned to an exact version in the pins data file. Branding comes from the `PI_PACKAGE_DIR` identity directory, the TapeLoop package is passed with `-e` on every session start, the launcher handles `--version` and self-update itself, and the TapeLoop extension sets the visible header and title with `setHeader` and `setTitle` behind `ctx.mode` and `ctx.hasUI` checks.

Why:

- A meets (a) to (d). B meets (a), (b) and (d). It fails (c) unless a launcher is added, and with one it becomes A plus a fork.
- B's change is small, but it buys nothing A lacks. Both leave the same hardcoded "pi" strings (fact 8). B adds a monorepo build, a separate npm publish, Pi update notices that are wrong for TapeLoop, and an `update` path that replaces TapeLoop with Pi.
- A's weak point is its reliance on two undocumented behaviours (fact 4 and the import-time read in fact 1). Tests that fail loudly cover that, and the documented `PI_PACKAGE_DIR` limits the exposure.

The project owner chose Candidate A on 2026-11-23, after reviewing this spike.

## Consequences

- The scaffold pins the exact Pi version above, in the pins data file only.
- The scaffold adds unit tests that run the launcher in a temporary `HOME` with the faux provider. They assert:
  - `--help` says `tapeloop` and `~/.tapeloop/agent`,
  - sessions and `auth.json` are written under `~/.tapeloop/agent` and nothing is written under `~/.pi`,
  - print, JSON and RPC modes run and load the bundled package,
  - `PI_PACKAGE_DIR` is not in the agent shell's environment,
  - `tapeloop update` never runs Pi's self-update.

  These tests are the gate for every Pi bump.
- TapeLoop must own its update path and its `--version` output.
- Open choices for the scaffold session, not settled here:
  - whether to set `PI_TELEMETRY=0` by default, so pi.dev does not receive install pings attributed to Pi,
  - what `AI_AGENT` should be,
  - whether to ask upstream to make the fact 8 strings use `APP_NAME`, which would help both routes.
- The user's projects get a `.tapeloop/` project directory, and Pi's project trust prompt reads `.tapeloop`.
- If a future Pi release reads `package.json` lazily or removes `main()`, use the symlinked identity directory fallback described under Candidate A, or reopen this ADR.

## Corrections

Factual corrections only. The decision above is unchanged.

- 2026-11-23: Licence obligations, option A, says "npm installs Pi with its own `LICENSE`". That is wrong for 1.6.0. The installed `@earendil-works/pi-coding-agent@1.6.0` package has no `LICENSE` file. It declares the licence only as `"license": "MIT"` in its `package.json`. TapeLoop's `NOTICE` carries Pi's copyright line, "Copyright (c) 2025 Mario Zechner".

## Amendments

### 2026-11-26: ~/.tapeloop is also a project config directory

A consequence of fact 3 the spike missed: Pi's project config directory is `<cwd>/.tapeloop`, so when TapeLoop starts in the home directory it is ~/.tapeloop, the directory that holds Pi's agent directory and TapeLoop's own files. Pi's startup migrations read it, and TapeLoop's tool directory, then `~/.tapeloop/tools`, was taken for legacy custom tools: Pi printed a warning with links to its own repository and waited for a key. The tool directory is now `~/.tapeloop/toolchain`, and nothing TapeLoop keeps in `~/.tapeloop` may use a name Pi reads in a project config directory; the pi-upgrade-gate suite checks those names against Pi's source on every bump (ADR 0004, Amendments, 2026-11-26).

### 2026-11-27: Pi 1.6.1

TapeLoop now depends on `@earendil-works/pi-coding-agent@1.6.1` (tag `v1.6.1`, commit `ef4a1cfcca62b77ad3558337ff3e1c7f6beeadfe`, released 2026-11-25), pinned in `data/versions.json`. The facts above were re-checked in the 1.6.1 package. `dist/config.js`, `dist/index.d.ts` (the `main()` export), `dist/cli/setup.js`, `dist/utils/version-check.js` and `dist/cli/auth-command.js` are byte-identical to 1.6.0, so facts 1 to 4, 6 and 8 hold as written. `dist/cli/startup-ui.js` still turns first-time setup off for any name but the official one: the setup itself changed (it now asks only about analytics), and that does not reach TapeLoop. `getSelfUpdatePlan()` gained only a refusal to update a Windows install run from WSL; the launcher still intercepts self-update. Pi's built-in slash commands, its migrations and the names it reads in a project config directory are unchanged. The pi-upgrade-gate suite passed without changes.

### 2026-12-04: Pi 1.7.0

TapeLoop now depends on `@earendil-works/pi-coding-agent@1.7.0` (tag `v1.7.0`, commit `fb0fe823539f6d04850f6e34748c01f01f212e1f`, released 2026-11-27), pinned in `data/versions.json`. The facts above were re-checked in the 1.7.0 package. `dist/index.d.ts`, `dist/cli/setup.js`, `dist/utils/version-check.js`, `dist/cli/auth-command.js`, `dist/cli/startup-ui.js` and `dist/migrations.js` are byte-identical to 1.6.1, so facts 1 to 4, 6 and 8 hold as written. Four changes reached TapeLoop. The pi-upgrade-gate suite failed three tests on the first three until TapeLoop adapted, and the fourth was found reading the CHANGELOG; Pi was not patched.

- **Fact 7 no longer holds.** Pi removed install telemetry (CHANGELOG, 1.7.0, Breaking Changes: "Removed telemetry reporting from pi for new installs and updates (`/api/report-install`)"): there is no `reportInstallTelemetry()`, no `enableInstallTelemetry` setting, and `PI_TELEMETRY` is read nowhere. Until 1.6.1 the same switch also turned off the headers that attribute provider requests to Pi; 1.7.0 sends them always (`dist/core/client-identity.js`, `attribution: PI_ATTRIBUTION`; pi-ai `dist/utils/identity.js`, `getAttributionHeaders`: OpenRouter's `HTTP-Referer`, `X-OpenRouter-Title` and `X-OpenRouter-Categories`, NVIDIA's `X-BILLING-INVOKE-ORIGIN` and OpenCode's `x-opencode-client`). TapeLoop keeps its promise that nothing is attributed unless the user opts in: the launcher records the `"telemetry": true` choice in the process (`recordAttributionChoice`), and the core extension's `before_provider_headers` hook, Pi's documented way to remove a header (`docs/extensions.md`), sets each attribution header to null unless the user opted in, leaving a header the user configured themselves. The launcher no longer sets `PI_TELEMETRY`, and the agent's shell no longer has it taken out. What the setting does has narrowed: it used to allow install reports and attribution, and now allows attribution only, because Pi has nothing else. The gate's control test, which proved the opt-in let Pi report an install, cannot exist any more; it is replaced by one that sends a real request through Pi's providers to the test's fetch recorder and checks the header names, by default and opted in, for OpenRouter's OpenAI-compatible and Anthropic-compatible models, and by one that fails when `getAttributionHeaders` can add a header TapeLoop does not remove.
- **`--agent-dir <dir>`** is a new Pi option, the command-line form of the agent directory variable (`dist/cli/agent-dir-arg.js`), and Pi's help names it ("default: ~/.tapeloop/agent, overridden by --agent-dir"). Pi's resume note now adds `--agent-dir` when the directory is not the default (`getResumeArgs` in `dist/modes/interactive/interactive-mode.js`), so the launcher takes it too: `takeAgentDir` in `packages/cli/src/args.ts` removes it before routing, as Pi's `main()` does, and sets `TAPELOOP_CODING_AGENT_DIR`, so `tapeloop --agent-dir X update` is still TapeLoop's self-update and the theme and bundled pack read the directory Pi does.
- **Program resume (OSC 7577).** In a terminal that sets `OSC7577_TOKEN` (Pi names Superlogical's Rex; Ghostty, iTerm2 and Terminal.app are not documented to set it), Pi now tells the terminal a command that resumes the session, repeating the extension and resource flags `main()` got, as typed (`docs/terminal-setup.md`, "Program resume"; `RESUME_FLAGS` in `dist/cli/args.js`). The launcher's own `-e <pack>` is among them, so a resumed `tapeloop` would have loaded the pack twice: `packArgs` in `packages/cli/src/launch.ts` leaves its `-e` out when the command line already loads the pack, and the gate checks the round trip with Pi's own `parseArgs`. `--use-theme`, which the launcher also adds, is not repeated. TapeLoop does not turn the feature off: a user of such a terminal gets their TapeLoop session back, which 1.6.1 could not do.
- **The resume note** moved from `formatResumeCommand` into `getResumeArgs`, which it calls; it still leaves out a session file that is gone, which TapeLoop relies on when it removes an empty opened session (ADR 0002, Amendments, 2026-11-26).

Unchanged and still relied on: Pi reads an overlay's options only when it opens (`resolveOptions` in `showOverlay`, `dist/modes/interactive/interactive-mode.js`), so the panel host keeps its width and height as getters (ADR 0006, Amendments, 2026-11-27). pi-tui's image, compositing and alternate-screen code is unchanged.

Pi 1.8.0 was also published by 2026-12-04. It was not taken: this bump is 1.7.0, as the upstream issue of 2026-11-30 asked, and the gate fails one more test on 1.8.0 (the session switch's "switches to the header's cwd" text).


### 2026-12-12: Pi 1.10.0

TapeLoop now depends on `@earendil-works/pi-coding-agent@1.10.0` (tag `v1.10.0`, commit `23b38e60d3506a7fefc2b31db65e680f4d7a8350`, released 2026-12-11), pinned in `data/versions.json`. It skips 1.8.0, 1.9.0 and 1.9.1, whose CHANGELOG entries were read with 1.10.0's. The facts above were re-checked in the 1.10.0 package. `dist/config.js`, `dist/cli/setup.js`, `dist/cli/args.js`, `dist/cli/agent-dir-arg.js`, `dist/utils/version-check.js`, `dist/cli/auth-command.js`, `dist/cli/startup-ui.js` and `dist/migrations.js` are byte-identical to 1.7.0, and `dist/index.d.ts` only adds exports, so facts 1 to 4, 6 and 8 hold as written. pi-ai's `dist/utils/identity.js` is unchanged, so the attribution headers TapeLoop removes are the same. Pi's built-in slash commands are unchanged. The pi-upgrade-gate suite failed one test until it followed Pi's source; Pi was not patched and TapeLoop's own code did not change.

- **The session switch keeps a custom session directory.** Since 1.8.0 `switchSession` opens the new session file with `this.session.sessionManager.getCustomSessionDir()` instead of `undefined` (CHANGELOG, 1.8.0, Breaking Changes: `SessionManager.open(path)` without `sessionDir` now creates new sessions in the default directory of the session's cwd instead of the opened file's folder). The working directory still comes from the file's header and the new runtime still runs in `sessionManager.getCwd()`, which is what opening a new project relies on (ADR 0002 and ADR 0006, Amendments, 2026-11-26). The directory Pi now keeps is the one `prepareProjectSession` already writes the project's session file into: the custom one when the session has one, else the project's own folder under the default directory, which the `SessionManager` constructor counts as default storage. The gate's text check follows the new call and also checks that constructor.
- **The Pi to Radius intro.** 1.9.1 played a one-time "Pi to Radius" animation at the first fullscreen start; 1.10.0 turned it off (CHANGELOG, 1.10.0, Changed; `RADIUS_INTRO_ENABLED = false` in `dist/modes/interactive/interactive-mode.js`, which also guards `/radius`). It would have shown Pi's branding inside TapeLoop, so 1.9.1 is not a version to pin, and a new gate test fails if a later Pi turns the intro back on.
- **Rendering.** 1.10.0's regular mode reuses a row above the screen when its line is unchanged since the last frame (`prepareFrame` in pi-tui's `dist/tui-main-screen.js`). Rows an overlay covers and rows holding a Kitty image are prepared again, and a changed line is always redrawn, so the frozen banner, the folded activity lines and the panels are drawn as before; the launcher and panel tests passed unchanged. pi-tui's `terminal-image.js` changed only for GNU screen, which now gets 256 colours unless `PI_TRUE_COLOR=1`.
- **Not taken up.** `pi.appendUsage()` (1.8.0) lets an extension add usage that Pi's footer and session stats count, such as a sub-agent's; TapeLoop's footer still shows sub-agent tokens and cost beside the session's own (ADR 0009, Amendments). The system prompt's new `model` section (1.9.1) sits beside TapeLoop's two sections and changes neither.

Unchanged and still relied on: Pi reads an overlay's options only when it opens, and pi-tui reads their width and height on every frame (gate, "what keeping every panel on screen relies on").
