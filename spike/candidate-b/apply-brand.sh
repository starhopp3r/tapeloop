#!/usr/bin/env bash
# SPIKE (throwaway). Candidate B: re-apply TapeLoop's one-file change to any upstream Pi tag.
# Usage: ./apply-brand.sh <tag> [workdir]
# Result: <workdir>/pi checked out at <tag> on branch tapeloop/<tag> with one commit that edits
# only packages/coding-agent/package.json (piConfig + bin).
set -euo pipefail
TAG="${1:?usage: apply-brand.sh <tag> [workdir]}"
WORK="${2:-$(dirname "$0")/work}"
REPO=https://github.com/earendil-works/pi.git
mkdir -p "$WORK"
if [ ! -d "$WORK/pi/.git" ]; then
  git clone --quiet --depth 1 --branch "$TAG" "$REPO" "$WORK/pi"
else
  git -C "$WORK/pi" fetch --quiet --depth 1 origin "refs/tags/$TAG:refs/tags/$TAG"
fi
cd "$WORK/pi"
git checkout --quiet -B "tapeloop/$TAG" "refs/tags/$TAG"
node --input-type=module - <<'JS'
import { readFileSync, writeFileSync } from "node:fs";
const path = "packages/coding-agent/package.json";
const raw = readFileSync(path, "utf8");
const pkg = JSON.parse(raw);
if (!pkg.bin || Object.keys(pkg.bin).length !== 1) throw new Error(`unexpected bin shape: ${JSON.stringify(pkg.bin)}`);
const target = Object.values(pkg.bin)[0];
pkg.piConfig = { ...(pkg.piConfig ?? {}), name: "tapeloop", configDir: ".tapeloop" };
pkg.bin = { tapeloop: target };
const indent = raw.match(/^\s+/m)?.[0] ?? "\t";
writeFileSync(path, JSON.stringify(pkg, null, indent) + "\n");
JS
git -c user.name=tapeloop-spike -c user.email=spike@invalid commit --quiet -am "Brand coding-agent as tapeloop (piConfig, bin)"
echo "files changed vs $TAG:"; git diff --stat "refs/tags/$TAG" HEAD
