import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** The TapeLoop-managed directory. Pi's agent directory is `<this>/agent` (CONFIG_DIR_NAME). */
export function tapeloopDir(): string {
  return join(homedir(), ".tapeloop");
}

export function findPackageRoot(file: string): string {
  let dir = dirname(file);
  while (dir !== dirname(dir)) {
    if (existsSync(join(dir, "package.json"))) return dir;
    dir = dirname(dir);
  }
  throw new Error(`no package.json above ${file}`);
}

export interface PackageJson {
  name: string;
  version: string;
  engines?: { node?: string };
}

export function readPackageJson(dir: string): PackageJson {
  return JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as PackageJson;
}

/** This CLI package's root (packages/cli, or the installed `tapeloop` package). */
export function cliRoot(): string {
  return findPackageRoot(fileURLToPath(import.meta.url));
}

/** Root of the installed Pi package. */
export function piRoot(): string {
  return findPackageRoot(fileURLToPath(import.meta.resolve("@earendil-works/pi-coding-agent")));
}

/** Root of the bundled TapeLoop Pi package, passed to Pi with -e. */
export function packRoot(): string {
  return dirname(fileURLToPath(import.meta.resolve("@tapeloop/pack/package.json")));
}

/** The repository's data/ directory (pins and template registry). */
export function dataDir(): string {
  let dir = cliRoot();
  while (dir !== dirname(dir)) {
    if (existsSync(join(dir, "data", "versions.json"))) return join(dir, "data");
    dir = dirname(dir);
  }
  throw new Error("data/versions.json not found above the TapeLoop CLI package");
}
