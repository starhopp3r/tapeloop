import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { PackageJson } from "./paths.js";

/**
 * Writes the one-file identity directory that Pi reads through PI_PACKAGE_DIR at import time
 * (docs/adr/0001-pi-wrapper.md, facts 1 and 2). It copies only Pi's name and version and adds
 * TapeLoop's piConfig, so Pi derives APP_NAME "tapeloop" and CONFIG_DIR_NAME ".tapeloop".
 */
export function writeIdentity(tapeloopHome: string, pi: PackageJson): string {
  const dir = join(tapeloopHome, "pi-identity", pi.version);
  const file = join(dir, "package.json");
  const content = `${JSON.stringify(
    { name: pi.name, version: pi.version, piConfig: { name: "tapeloop", configDir: ".tapeloop" } },
    null,
    2,
  )}\n`;
  let current: string | undefined;
  try {
    current = readFileSync(file, "utf8");
  } catch {
    current = undefined;
  }
  if (current !== content) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(file, content);
  }
  return dir;
}
