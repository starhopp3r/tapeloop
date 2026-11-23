#!/usr/bin/env node
// SPIKE (throwaway). Candidate A: depend on the published Pi package and brand it from outside.
//
// Mechanism: Pi's config module reads piConfig from `${getPackageDir()}/package.json` once, when the
// module loads, and getPackageDir() honours PI_PACKAGE_DIR (docs/environment-variables.md). We point
// PI_PACKAGE_DIR at a one-file "identity" directory holding Pi's name and version plus our piConfig,
// import Pi, then delete the variable so later lookups (themes, docs, assets) use Pi's real directory
// and child processes (the agent's bash tool, a user's own `pi`) do not inherit TapeLoop's identity.
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const tapeloopHome = process.env.TAPELOOP_HOME ?? join(homedir(), ".tapeloop");
// In the real package this is the bundled TapeLoop Pi package inside our own npm tarball.
const bundledPackageDir = process.env.TAPELOOP_SPIKE_PKG ?? resolve(here, "../../fixtures/tapeloop-pkg");

function findPackageRoot(file) {
  let dir = dirname(file);
  while (dir !== dirname(dir)) {
    if (existsSync(join(dir, "package.json"))) return dir;
    dir = dirname(dir);
  }
  throw new Error(`no package.json above ${file}`);
}

const piRoot = findPackageRoot(fileURLToPath(import.meta.resolve("@earendil-works/pi-coding-agent")));
const piPkg = JSON.parse(readFileSync(join(piRoot, "package.json"), "utf8"));

const identityDir = join(tapeloopHome, "pi-identity", piPkg.version);
mkdirSync(identityDir, { recursive: true });
writeFileSync(
  join(identityDir, "package.json"),
  JSON.stringify({ name: piPkg.name, version: piPkg.version, piConfig: { name: "tapeloop", configDir: ".tapeloop" } }, null, 2),
);

const args = process.argv.slice(2);
const SUBCOMMANDS = new Set(["install", "remove", "uninstall", "update", "list", "config", "auth", "mcp"]);

if (args[0] === "-v" || args[0] === "--version") {
  const own = JSON.parse(readFileSync(join(here, "..", "package.json"), "utf8"));
  console.log(`tapeloop ${own.version} (pi ${piPkg.version})`);
  process.exit(0);
}
const selfUpdate = args[0] === "update" && (args.length === 1 || ["self", "pi", "--self", "--all"].includes(args[1]));
if (selfUpdate) {
  console.error("tapeloop: update TapeLoop with your package manager (npm install -g tapeloop). `tapeloop update --extensions` still updates packages.");
  process.exit(1);
}

process.env.PI_PACKAGE_DIR = identityDir;
process.env.PI_SKIP_VERSION_CHECK = "1"; // pi.dev reports Pi releases, not TapeLoop releases
const { main } = await import("@earendil-works/pi-coding-agent");
delete process.env.PI_PACKAGE_DIR;

// What Pi's own cli/setup.js does (not exported), with our name.
process.title = "tapeloop";
process.env.PI_CODING_AGENT = "true";
process.env.AI_AGENT = "tapeloop";
process.emitWarning = () => {};

// Always load the bundled TapeLoop package, except for subcommands that do not start a session.
const finalArgs = SUBCOMMANDS.has(args[0]) ? args : ["-e", bundledPackageDir, ...args];
await main(finalArgs);
