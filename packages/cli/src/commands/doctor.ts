import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parsePins } from "@tapeloop/shared";
import { cliRoot, dataDir, piRoot, readPackageJson, tapeloopDir } from "../paths.js";

/** Compares dotted numeric versions, ignoring any prerelease suffix. */
export function compareVersions(a: string, b: string): number {
  const parse = (v: string) =>
    v
      .replace(/^v/, "")
      .split("-")[0]
      ?.split(".")
      .map((n) => Number.parseInt(n, 10) || 0) ?? [];
  const pa = parse(a);
  const pb = parse(b);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return Math.sign(diff);
  }
  return 0;
}

export interface Check {
  name: string;
  ok: boolean;
  detail: string;
}

export function doctorChecks(nodeVersion: string = process.version): Check[] {
  const cli = readPackageJson(cliRoot());
  const minNode = cli.engines?.node?.replace(/^>=\s*/, "") ?? "0.0.0";
  const pins = parsePins(JSON.parse(readFileSync(join(dataDir(), "versions.json"), "utf8")));
  const installedPi = readPackageJson(piRoot()).version;
  return [
    {
      name: "Node",
      ok: compareVersions(nodeVersion, minNode) >= 0,
      detail: `${nodeVersion} (needs >= ${minNode})`,
    },
    {
      name: "Pi",
      ok: installedPi === pins.pi.version,
      detail: `${installedPi} installed, ${pins.pi.version} pinned`,
    },
    { name: "TapeLoop directory", ok: true, detail: tapeloopDir() },
  ];
}

/** Stub: core checks only. Chip tool detection is added with the EDA stages. */
export function runDoctor(_args: string[], out: (line: string) => void): number {
  const checks = doctorChecks();
  for (const c of checks) out(`${c.ok ? "ok  " : "FAIL"} ${c.name}: ${c.detail}`);
  return checks.every((c) => c.ok) ? 0 : 1;
}
