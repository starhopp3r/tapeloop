// Builds the publishable `tapeloop` package (ADR 0001, Candidate A).
//
// The repository is three workspaces: packages/cli (the launcher), packages/shared and
// packages/tapeloop-pack. shared and the pack are private and never published on their own, and
// the pins and template registry live in data/ at the repository root. So `npm pack` in
// packages/cli alone cannot produce a package that installs: this script stages one directory with
//
//   package.json            generated: name, version, bin, the exact Pi pin, bundleDependencies
//   README.md LICENSE NOTICE CHANGELOG.md
//   data/                   versions.json, templates.json, pin-help.json, shuttle-help.json and art.json (packages/shared finds them by walking up)
//   dist/                   the launcher's compiled JavaScript (no maps, no declarations)
//   node_modules/@tapeloop/shared   compiled JavaScript, bundled
//   node_modules/@tapeloop/pack     the Pi package (extensions, skills, agents, prompts, themes), bundled
//
// and runs `npm pack` there. Pi itself is a normal dependency at the exact pinned version: npm
// installs it, and nothing of Pi's is in the tarball.
//
// Usage: node scripts/stage-package.ts [--out <dir>] [--pack <destination dir>]
// Run `npm run build` first. The default output is .release/package (git-ignored).

import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

interface Manifest {
  name: string;
  version: string;
  description?: string;
  license?: string;
  dependencies?: Record<string, string>;
  pi?: unknown;
  files?: string[];
  engines?: Record<string, string>;
  bin?: Record<string, string>;
  repository?: unknown;
}

function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, "utf8")) as T;
}

function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...walk(path));
    else out.push(path);
  }
  return out;
}

function copy(from: string, to: string): void {
  mkdirSync(dirname(to), { recursive: true });
  copyFileSync(from, to);
}

/**
 * Copies a workspace's compiled JavaScript: only `dist/<x>.js` whose source `src/<x>.ts` still
 * exists, so a stale file left in dist/ by an incremental build never ships.
 */
function copyCompiled(workspace: string, to: string): void {
  const dist = join(workspace, "dist");
  if (!existsSync(dist))
    throw new Error(`${relative(ROOT, dist)} is missing: run npm run build first`);
  let copied = 0;
  for (const file of walk(dist)) {
    if (!file.endsWith(".js")) continue;
    const rel = relative(dist, file);
    if (!existsSync(join(workspace, "src", rel.replace(/\.js$/, ".ts")))) continue;
    copy(file, join(to, "dist", rel));
    copied++;
  }
  if (copied === 0) throw new Error(`no compiled files in ${relative(ROOT, dist)}`);
}

/** Pack files that are never shipped even inside a listed directory. */
function packFileShips(rel: string): boolean {
  const norm = rel.replace(/\\/g, "/");
  const name = norm.split("/").pop() ?? "";
  if (name === ".DS_Store") return false;
  if (name === ".gitkeep" && !norm.startsWith("prompts/")) return false;
  return !/(^|\/)(test|tests|fixtures|__snapshots__)\//.test(norm) && !/\.test\.ts$/.test(norm);
}

export function stage(out: string): { dir: string; version: string } {
  const cliDir = join(ROOT, "packages/cli");
  const sharedDir = join(ROOT, "packages/shared");
  const packDir = join(ROOT, "packages/tapeloop-pack");
  const cli = readJson<Manifest>(join(cliDir, "package.json"));
  const shared = readJson<Manifest>(join(sharedDir, "package.json"));
  const pack = readJson<Manifest>(join(packDir, "package.json"));
  const pins = readJson<{ pi: { package: string; version: string } }>(
    join(ROOT, "data/versions.json"),
  );

  // The Pi pin lives in data/versions.json; npm needs the same exact version (AGENTS.md, ADR 0001).
  const piSpec = cli.dependencies?.[pins.pi.package];
  if (piSpec !== pins.pi.version) {
    throw new Error(
      `packages/cli/package.json pins ${pins.pi.package}@${piSpec}, data/versions.json says ${pins.pi.version}`,
    );
  }
  if (shared.version !== cli.version || pack.version !== cli.version) {
    throw new Error(
      `workspace versions differ: cli ${cli.version}, shared ${shared.version}, pack ${pack.version}`,
    );
  }

  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });

  // The launcher.
  copyCompiled(cliDir, out);

  // packages/shared, bundled. Its dependencies (yaml) are declared by the top-level package instead:
  // npm counts a bundled package's own dependencies as part of the bundle and installs an empty
  // directory for any the tarball lacks. Declared at the top, npm installs them normally and Node
  // finds them by walking up, so no third-party code is bundled.
  const sharedOut = join(out, "node_modules/@tapeloop/shared");
  copyCompiled(sharedDir, sharedOut);
  writeJson(join(sharedOut, "package.json"), {
    name: shared.name,
    version: shared.version,
    description: shared.description,
    license: shared.license,
    type: "module",
    exports: { ".": "./dist/index.js" },
    engines: shared.engines,
  });

  // The Pi package, bundled. Pi aliases pi-coding-agent, pi-tui and typebox for every extension it
  // loads (its extensions/loader.js), so the pack's peer dependencies are not installed separately.
  const packOut = join(out, "node_modules/@tapeloop/pack");
  for (const dir of pack.files ?? []) {
    for (const file of walk(join(packDir, dir))) {
      const rel = relative(packDir, file);
      if (packFileShips(rel)) copy(file, join(packOut, rel));
    }
  }
  writeJson(join(packOut, "package.json"), {
    name: pack.name,
    version: pack.version,
    description: pack.description,
    license: pack.license,
    type: "module",
    keywords: ["pi-package"],
    exports: { "./package.json": "./package.json" },
    pi: pack.pi,
    dependencies: { [shared.name]: shared.version },
  });

  // Pins and registry, found by packages/shared's dataDir() walking up from its dist/.
  for (const name of [
    "versions.json",
    "templates.json",
    "pin-help.json",
    "shuttle-help.json",
    "art.json",
  ])
    copy(join(ROOT, "data", name), join(out, "data", name));
  for (const name of ["README.md", "LICENSE", "NOTICE", "CHANGELOG.md"])
    copy(join(ROOT, name), join(out, name));

  writeJson(join(out, "package.json"), {
    name: cli.name,
    version: cli.version,
    description: cli.description,
    license: cli.license,
    // No author, homepage, repository or bugs URL while the repository is private: they would name
    // the owner's GitHub account and lead nowhere. Add `repository` to packages/cli/package.json when
    // it goes public (docs/going-public.md) and it is carried over.
    ...(cli.repository ? { repository: cli.repository } : {}),
    keywords: ["tiny-tapeout", "asic", "chip-design", "verilog", "eda", "agent"],
    type: "module",
    bin: cli.bin,
    engines: cli.engines,
    files: ["dist", "data", "CHANGELOG.md", "NOTICE"],
    dependencies: {
      [pins.pi.package]: pins.pi.version,
      [pack.name]: pack.version,
      [shared.name]: shared.version,
      ...shared.dependencies,
    },
    bundleDependencies: [pack.name, shared.name],
  });
  return { dir: out, version: cli.version };
}

/** Runs `npm pack` in a staged directory and returns the tarball's path. */
export function packStaged(dir: string, destination: string): string {
  mkdirSync(destination, { recursive: true });
  const json = execFileSync(
    "npm",
    ["pack", "--json", "--ignore-scripts", "--pack-destination", destination],
    {
      cwd: dir,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "inherit"],
      shell: process.platform === "win32",
    },
  );
  const [entry] = JSON.parse(json) as { filename: string }[];
  if (!entry) throw new Error("npm pack returned nothing");
  return join(destination, entry.filename);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const flag = (name: string) => {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const out = resolve(flag("--out") ?? join(ROOT, ".release/package"));
  const { dir, version } = stage(out);
  process.stdout.write(`staged tapeloop ${version} in ${relative(process.cwd(), dir) || "."}\n`);
  const dest = flag("--pack");
  if (dest !== undefined) process.stdout.write(`${packStaged(dir, resolve(dest))}\n`);
}
