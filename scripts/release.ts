// Release helpers. RELEASE.md gives the order; .github/workflows/release.yml uses `check` and
// `notes`. Nothing here publishes, tags or pushes.
//
//   node scripts/release.ts prepare <x.y.z> [--date YYYY-MM-DD]
//       Sets the version in the three workspaces (and their dependencies on each other), refreshes
//       package-lock.json, and moves CHANGELOG.md's "Unreleased" entries under "## x.y.z - date".
//       For the version already set, it only dates its section. Commit the result yourself.
//   node scripts/release.ts check <x.y.z>
//       Exit 1 unless every workspace is at x.y.z, CHANGELOG.md has a dated section for it, the Pi
//       pin in packages/cli/package.json equals data/versions.json, and tag vx.y.z does not exist.
//   node scripts/release.ts notes <x.y.z>
//       Prints that version's CHANGELOG.md section, for the GitHub release.

import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const WORKSPACES = ["packages/cli", "packages/shared", "packages/tapeloop-pack"];
const INTERNAL = ["@tapeloop/pack", "@tapeloop/shared"];
const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

/** The body of one version's section ("## 0.1.0" or "## 0.1.0 - 2026-11-25"), without its heading. */
export function changelogSection(changelog: string, version: string): string | undefined {
  const lines = changelog.split("\n");
  const start = lines.findIndex((l) =>
    new RegExp(`^## \\[?${version.replace(/\./g, "\\.")}\\]?(\\s|$)`).test(l),
  );
  if (start < 0) return undefined;
  const end = lines.findIndex((l, i) => i > start && /^## /.test(l));
  return lines
    .slice(start + 1, end < 0 ? undefined : end)
    .join("\n")
    .trim();
}

/** The date on a version's heading, if it has one. */
export function changelogDate(changelog: string, version: string): string | undefined {
  const re = new RegExp(
    `^## \\[?${version.replace(/\./g, "\\.")}\\]? - (\\d{4}-\\d{2}-\\d{2})\\r?$`,
    "m",
  );
  return re.exec(changelog)?.[1];
}

/**
 * Moves "## Unreleased" entries under a dated "## <version>" heading, keeping an empty
 * "## Unreleased" above it. An existing section for the version keeps its entries (Unreleased ones
 * are added after them) and gets the date.
 */
export function prepareChangelog(changelog: string, version: string, date: string): string {
  const lines = changelog.split(/\r?\n/);
  const unreleased = lines.findIndex((l) => /^## Unreleased\s*$/.test(l));
  if (unreleased < 0) throw new Error('CHANGELOG.md has no "## Unreleased" section');
  const next = lines.findIndex((l, i) => i > unreleased && /^## /.test(l));
  const pending = lines
    .slice(unreleased + 1, next < 0 ? undefined : next)
    .join("\n")
    .trim();
  const before = lines.slice(0, unreleased);
  let rest = next < 0 ? [] : lines.slice(next);
  const heading = `## ${version} - ${date}`;
  const existing = rest.findIndex((l) =>
    new RegExp(`^## \\[?${version.replace(/\./g, "\\.")}\\]?(\\s|$)`).test(l),
  );
  if (existing >= 0) {
    rest = [...rest];
    rest[existing] = heading;
    if (pending) {
      const after = rest.findIndex((l, i) => i > existing && /^## /.test(l));
      const at = after < 0 ? rest.length : after;
      rest.splice(at, 0, pending, "");
    }
  } else {
    if (!pending) throw new Error(`"## Unreleased" is empty: nothing to release as ${version}`);
    rest = [heading, "", pending, "", ...rest];
  }
  return [...before, "## Unreleased", "", ...rest].join("\n").replace(/\n{3,}/g, "\n\n");
}

function readJson(path: string): Record<string, unknown> {
  return JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
}

function setVersions(version: string): void {
  for (const ws of WORKSPACES) {
    const path = join(ROOT, ws, "package.json");
    const pkg = readJson(path);
    pkg.version = version;
    const deps = pkg.dependencies as Record<string, string> | undefined;
    for (const name of INTERNAL) if (deps?.[name]) deps[name] = version;
    writeFileSync(path, `${JSON.stringify(pkg, null, 2)}\n`);
  }
  execFileSync("npm", ["install", "--package-lock-only", "--ignore-scripts"], {
    cwd: ROOT,
    stdio: "inherit",
    shell: process.platform === "win32",
  });
}

function problems(version: string): string[] {
  const out: string[] = [];
  for (const ws of WORKSPACES) {
    const pkg = readJson(join(ROOT, ws, "package.json"));
    if (pkg.version !== version)
      out.push(`${ws}/package.json is at ${String(pkg.version)}, not ${version}`);
  }
  const changelog = readFileSync(join(ROOT, "CHANGELOG.md"), "utf8");
  if (!changelogSection(changelog, version)) out.push(`CHANGELOG.md has no section for ${version}`);
  else if (!changelogDate(changelog, version))
    out.push(
      `CHANGELOG.md's ${version} heading has no date: run node scripts/release.ts prepare ${version}`,
    );
  const pins = readJson(join(ROOT, "data/versions.json")) as {
    pi: { package: string; version: string };
  };
  const cli = readJson(join(ROOT, "packages/cli/package.json")) as {
    dependencies: Record<string, string>;
  };
  if (cli.dependencies[pins.pi.package] !== pins.pi.version) {
    out.push(
      `packages/cli/package.json pins Pi ${cli.dependencies[pins.pi.package]}, data/versions.json ${pins.pi.version}`,
    );
  }
  const tag = execFileSync("git", ["tag", "--list", `v${version}`], {
    cwd: ROOT,
    encoding: "utf8",
  }).trim();
  if (tag) out.push(`tag v${version} already exists`);
  return out;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command, version] = process.argv.slice(2);
  if (!command || !version || !SEMVER.test(version)) {
    process.stderr.write(
      "usage: node scripts/release.ts prepare|check|notes <x.y.z> [--date YYYY-MM-DD]\n",
    );
    process.exit(2);
  }
  const changelogPath = join(ROOT, "CHANGELOG.md");
  if (command === "prepare") {
    const i = process.argv.indexOf("--date");
    const date = i > 0 ? (process.argv[i + 1] ?? "") : new Date().toISOString().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`bad date ${date}`);
    const nextChangelog = prepareChangelog(readFileSync(changelogPath, "utf8"), version, date);
    setVersions(version);
    writeFileSync(changelogPath, nextChangelog);
    process.stdout.write(
      `Prepared ${version} (${date}). Review, then commit: git commit -am "Release ${version}"\n`,
    );
  } else if (command === "check") {
    const found = problems(version);
    for (const p of found) process.stderr.write(`release check: ${p}\n`);
    if (found.length === 0) process.stdout.write(`Ready to release ${version}.\n`);
    process.exit(found.length === 0 ? 0 : 1);
  } else if (command === "notes") {
    const section = changelogSection(readFileSync(changelogPath, "utf8"), version);
    if (!section) {
      process.stderr.write(`CHANGELOG.md has no section for ${version}\n`);
      process.exit(1);
    }
    process.stdout.write(`${section}\n`);
  } else {
    process.stderr.write(`unknown command ${command}\n`);
    process.exit(2);
  }
}
