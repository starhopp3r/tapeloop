import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * The repository's data/ directory: data/versions.json (pins), data/templates.json (registry),
 * data/pin-help.json (the Pins step's information view), data/shuttle-help.json (the Shuttle
 * step's) and data/art.json (silicon art's layers and rules, ADR 0013).
 * packages/shared is the only code that reads these files. Other packages call loadPins() and
 * loadTemplates() instead of opening them.
 */
export function dataDir(from: string = fileURLToPath(import.meta.url)): string {
  let dir = dirname(from);
  while (dir !== dirname(dir)) {
    if (
      existsSync(join(dir, "data", "versions.json")) &&
      existsSync(join(dir, "data", "templates.json"))
    ) {
      return join(dir, "data");
    }
    dir = dirname(dir);
  }
  throw new Error(`data/versions.json and data/templates.json not found above ${from}`);
}

export function readDataJson(
  name: "versions.json" | "templates.json" | "pin-help.json" | "shuttle-help.json" | "art.json",
  dir: string = dataDir(),
): unknown {
  return JSON.parse(readFileSync(join(dir, name), "utf8"));
}
