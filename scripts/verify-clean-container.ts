// Installs a packed tapeloop tarball in a clean container that has only Node (node:<version>-slim:
// no git, Python, Docker or gh) and runs scripts/verify-install.ts there, twice:
//   1. bare: --version, doctor and the TUI; `tapeloop new` must refuse with guidance, not a stack trace
//   2. after `apt-get install git`: the full check, including `tapeloop new` for a local project
// Needs Docker on this machine and the network (npm and GitHub, from inside the container).
//
// Usage: node scripts/verify-clean-container.ts <tapeloop-x.y.z.tgz> [--node 22.19.0]

import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const tarball = args.find((a) => a.endsWith(".tgz"));
if (!tarball) {
  process.stderr.write(
    "usage: node scripts/verify-clean-container.ts <tapeloop-x.y.z.tgz> [--node 22.19.0]\n",
  );
  process.exit(2);
}
const nodeVersion = args.includes("--node") ? args[args.indexOf("--node") + 1] : "22.19.0";
const version = /tapeloop-(\d+\.\d+\.\d+.*)\.tgz$/.exec(basename(tarball))?.[1] ?? "";
// The PTY harness's library, at the version the repository's tests use.
const ptyVersion = (
  JSON.parse(
    spawnSync("node", ["-p", "JSON.stringify(require('./package.json').devDependencies)"], {
      cwd: ROOT,
      encoding: "utf8",
    }).stdout,
  ) as Record<string, string>
)["@lydell/node-pty"];

// Under the repository, not $TMPDIR: Docker in a VM (Colima, Docker Desktop) shares only the home
// directory by default, so a mount from /var/folders would arrive empty.
mkdirSync(join(ROOT, ".release"), { recursive: true });
const ctx = mkdtempSync(join(ROOT, ".release", "container-"));
copyFileSync(resolve(tarball), join(ctx, "tapeloop.tgz"));
copyFileSync(join(ROOT, "scripts/verify-install.ts"), join(ctx, "verify-install.ts"));
copyFileSync(join(ROOT, "packages/cli/test/fixtures/faux-model.ts"), join(ctx, "faux-model.ts"));

const script = `
set -u -o pipefail
echo "--- machine: node $(node --version), npm $(npm --version)"
for t in git python3 docker gh; do command -v $t >/dev/null && echo "has $t" || echo "no $t"; done
npm install -g --ignore-scripts /in/tapeloop.tgz 2>&1 | tail -2 || exit 1
mkdir -p /pty && cd /pty && npm init -y >/dev/null && npm install --silent @lydell/node-pty@${ptyVersion} 2>&1 | tail -2
cd /
echo; echo "######## 1. bare: no git, Python, Docker or gh"
node /in/verify-install.ts --bin "$(command -v tapeloop)" --pty /pty --expect-version ${version} --skip-new; bare=$?
mkdir -p /tmp/nogit && cd /tmp/nogit
echo; echo "=== tapeloop new without git (must refuse with guidance)"
tapeloop new demo --template sky --title "Demo" --author "Release check" --description "A check" \\
  --top-module tt_um_release_check --pins "ui[0]=a" --tiles 1x1; echo "exit $?"
cd /
echo; echo "######## 2. with git"
apt-get update -qq >/dev/null && apt-get install -y -qq --no-install-recommends git ca-certificates >/dev/null 2>&1 || exit 1
git --version
node /in/verify-install.ts --bin "$(command -v tapeloop)" --pty /pty --expect-version ${version} --faux /in/faux-model.ts; full=$?
echo; echo "bare=$bare full=$full"
[ $bare -eq 0 ] && [ $full -eq 0 ]
`;

const r = spawnSync(
  "docker",
  ["run", "--rm", "-v", `${ctx}:/in:ro`, `node:${nodeVersion}-slim`, "bash", "-c", script],
  { stdio: "inherit" },
);
rmSync(ctx, { recursive: true, force: true });
process.exit(r.status ?? 1);
