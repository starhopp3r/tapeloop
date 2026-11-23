import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseTemplateRegistry } from "@tapeloop/shared";
import { dataDir } from "../paths.js";

/** Stub: lists the registry's templates. Project creation is built in a later session. */
export function runNew(_args: string[], out: (line: string) => void): number {
  const registry = parseTemplateRegistry(
    JSON.parse(readFileSync(join(dataDir(), "templates.json"), "utf8")),
  );
  out("Templates:");
  for (const t of registry) out(`  ${t.id.padEnd(12)} ${t.title}  ${t.repository}`);
  out("");
  out("tapeloop new: creating a project is not built yet.");
  return 1;
}
