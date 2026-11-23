import { cliRoot, piRoot, readPackageJson } from "../paths.js";

export function versionLine(): string {
  return `tapeloop ${readPackageJson(cliRoot()).version} (pi ${readPackageJson(piRoot()).version})`;
}
