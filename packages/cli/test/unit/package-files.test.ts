// Test fixtures hold copies of upstream files (Tiny Tapeout templates, tool reports, GitHub Actions
// logs that echo tt-gds-action's scripts). NOTICE lists them as test-only, so no package TapeLoop
// could publish may contain them: this checks what `npm pack` would put in each workspace package.
// Development tools (tools/live-driver) must not be packed either.
import { execFileSync } from "node:child_process";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");
const WORKSPACES = ["packages/cli", "packages/shared", "packages/tapeloop-pack"];

function packedFiles(workspace: string): string[] {
  const out = execFileSync("npm", ["pack", "--dry-run", "--json", "--workspace", workspace], {
    cwd: ROOT,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  });
  const [entry] = JSON.parse(out) as { files: { path: string }[] }[];
  return (entry?.files ?? []).map((f) => f.path);
}

describe("published package contents", { timeout: 60_000 }, () => {
  // Development tools live outside every workspace: tools/live-driver (the live-run driver).
  it("packs no development tool", () => {
    for (const ws of WORKSPACES) {
      expect(packedFiles(ws).filter((f) => /(^|\/)(tools|live-driver)\//.test(f))).toEqual([]);
    }
    for (const ws of WORKSPACES) {
      expect(relative(join(ROOT, ws), join(ROOT, "tools", "live-driver")).startsWith("..")).toBe(
        true,
      );
    }
  });

  for (const ws of WORKSPACES) {
    it(`${ws} packs no test fixture or test file`, () => {
      const files = packedFiles(ws);
      expect(files.length).toBeGreaterThan(0);
      expect(
        files.filter((f) => /(^|\/)(test|fixtures)\//.test(f) || /\.test\.ts$/.test(f)),
      ).toEqual([]);
    });
  }
});
