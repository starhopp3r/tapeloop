# TapeLoop

TapeLoop is a chip design agent for [Tiny Tapeout](https://tinytapeout.com). It is a terminal app built on the [Pi](https://github.com/earendil-works/pi) agent harness. You run `tapeloop`, pick a Tiny Tapeout template, and work with the agent from idea to shuttle submission.

Status: project skeleton. The launcher, the Pi package and the test gates work. Templates, chip tools and skills come in later sessions.

## Requirements

- Node 22.19 or newer
- npm

## Develop

```sh
npm ci            # installs with lifecycle scripts off (.npmrc), as Pi's README recommends
npm run check     # TypeScript strict typecheck and Biome lint and format check
npm test          # build, then every test suite
npm run format    # apply Biome formatting
```

Run the launcher from a checkout with `node packages/cli/dist/bin.js` after `npm run build`.

## Commands

| Command | What it does |
|---|---|
| `tapeloop` | Starts Pi's terminal UI with the TapeLoop pack loaded |
| `tapeloop new` | Lists the templates. Creating a project is not built yet |
| `tapeloop doctor` | Checks Node, the installed Pi version against the pin, and the TapeLoop directory |
| `tapeloop --version` | Prints the TapeLoop and Pi versions |
| `tapeloop update` | Refuses: TapeLoop never runs Pi's self-update. `update --extensions`, `update <source>` and `update --models` still work |

Everything else goes to Pi unchanged, for example `tapeloop -p "…"`, `tapeloop --mode rpc` or `tapeloop auth login`. Inside the TUI, `/tapeloop` shows the loaded pack version.

## How TapeLoop wraps Pi

See [ADR 0001](docs/adr/0001-pi-wrapper.md). In short, `packages/cli` depends on the published Pi package at an exact version and launches it in-process:

1. It writes `~/.tapeloop/pi-identity/<pi-version>/package.json` and points `PI_PACKAGE_DIR` at it while Pi loads, so Pi calls itself `tapeloop` and keeps its config, sessions and credentials in `~/.tapeloop/agent`. Your own `~/.pi` is never touched.
2. It removes `PI_PACKAGE_DIR` again, so the agent's shell commands and any `pi` you run yourself see your own Pi.
3. It sets `AI_AGENT=tapeloop` and `PI_CODING_AGENT=true`, the process markers Pi's own launcher sets, and `PI_SKIP_VERSION_CHECK=1`, because pi.dev announces Pi releases rather than TapeLoop releases.
4. It passes the bundled pack, `packages/tapeloop-pack`, to Pi with `-e`.

Some of Pi's own text still says "pi", for example `tapeloop auth --help` and `/share`. ADR 0001, fact 8, lists these strings.

## Telemetry

Telemetry is off by default.

Pi can report installs and updates to pi.dev, and it can add attribution headers to some provider requests. Both are controlled by `PI_TELEMETRY` (see Pi's `docs/settings.md` and `docs/environment-variables.md`). The launcher always sets `PI_TELEMETRY=0`. It also overrides any `PI_TELEMETRY` you set for your own Pi.

To opt in, create `~/.tapeloop/tapeloop.json`:

```json
{ "telemetry": true }
```

Only the literal value `true` opts in. With it, the launcher sets `PI_TELEMETRY=1`. Delete the file or set the value to `false` to opt out again.

`packages/cli/test/pi-upgrade-gate/telemetry.test.ts` checks this. It starts the TUI in a fresh home directory and records every HTTP request. A default run must make no request to pi.dev's install-report endpoint. An opted-in run must make one, which shows that the test can detect the request.

## Repository layout

| Path | Contents |
|---|---|
| `packages/cli` | The `tapeloop` executable: launcher, `new`, `doctor` |
| `packages/tapeloop-pack` | The Pi package: `extensions/` (`core`, `ui`, `eda`, `ci`, `guard`), `skills/`, `prompts/`, `themes/` |
| `packages/shared` | Plain TypeScript with no Pi imports: pins and template registry parsing, the integration-test switch |
| `data/versions.json` | The single source of version pins |
| `data/templates.json` | The template registry |
| `docs/adr/` | Architecture decision records |

`packages/cli` and `packages/shared` compile to `dist/`. Node will not strip TypeScript types inside `node_modules`, and an installed CLI lives there. Pi loads the pack's TypeScript directly through jiti, so the pack has no build step.

## Tests

`npm test` runs three Vitest projects:

- `unit`: pure functions in `packages/shared` and `packages/cli`.
- `launcher`: runs the built launcher in a throwaway home directory with an offline test model, and checks the subcommands and that the pack loads in RPC mode.
- `pi-upgrade-gate`: the checks from ADR 0001 that must pass before any Pi version bump. Run it alone with `npm run test:pi-upgrade-gate`.

Process tests block all network access and use a fake `~/.pi` to prove TapeLoop leaves it alone.

Tests that need Docker, a PDK, the network or GitHub are integration tests and are skipped by default. Enable them with `TAPELOOP_INTEGRATION`, a comma-separated list of `docker`, `pdk`, `network` and `github`, or `all`.

## Updating Pi

1. Change `pi` in `data/versions.json`: version, tag, commit, tarball integrity (`npm view @earendil-works/pi-coding-agent@<version> dist.integrity`) and the verified date.
2. Set the same exact version in `packages/cli/package.json` and run `npm install`.
3. Run `npm run test:pi-upgrade-gate`, then `npm test`. If branding fails, read ADR 0001's fallback before changing anything else.

## Licence

MIT. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
