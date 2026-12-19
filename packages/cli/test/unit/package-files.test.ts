// What a published `tapeloop` contains. scripts/stage-package.ts builds the one publishable package
// (the launcher, with packages/shared and the pack bundled, and data/); this stages it, asks
// `npm pack --dry-run` for the exact file list, and checks:
//   - the list matches __snapshots__/package-files.txt, so any file added or removed is a reviewed
//     change (update with `npx --no vitest run --project unit -u packages/cli/test/unit/package-files.test.ts`);
//   - no test, fixture, development tool, plan, scratch file, source map or declaration is in it
//     (fixtures hold copies of upstream files that NOTICE lists as test-only);
//   - Pi is a dependency at exactly the pinned version, and nothing of Pi's is bundled;
//   - no file names the owner's GitHub account, email or home directory (docs/going-public.md).
// It also checks that the workspace packages stay private, so none is ever published on its own.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ROOT, stage } from "../../../../scripts/stage-package.ts";

const WORKSPACES = ["packages/cli", "packages/shared", "packages/tapeloop-pack"];

let dir: string;
let staged: string;
let files: string[];

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "tapeloop-stage-"));
  staged = stage(join(dir, "package")).dir;
  const out = execFileSync("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"], {
    cwd: staged,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    shell: process.platform === "win32",
  });
  const [entry] = JSON.parse(out) as { files: { path: string }[] }[];
  files = (entry?.files ?? []).map((f) => f.path).sort();
}, 60_000);
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("published package contents", () => {
  it("is exactly the reviewed file list", async () => {
    await expect(`${files.join("\n")}\n`).toMatchFileSnapshot("./__snapshots__/package-files.txt");
  });

  it("has the launcher, the bundled workspaces, the data files and the licence texts", () => {
    for (const f of [
      "package.json",
      "README.md",
      "LICENSE",
      "NOTICE",
      "CHANGELOG.md",
      "data/versions.json",
      "data/templates.json",
      "dist/bin.js",
      "node_modules/@tapeloop/shared/dist/index.js",
      "node_modules/@tapeloop/pack/package.json",
      "node_modules/@tapeloop/pack/extensions/core/index.ts",
      "node_modules/@tapeloop/pack/skills/tdd/SKILL.md",
    ]) {
      expect(files).toContain(f);
    }
  });

  it("has every data file packages/shared reads", () => {
    const source = readFileSync(join(ROOT, "packages/shared/src/data.ts"), "utf8");
    const union = source.match(/export function readDataJson\(\s*name: ([^,)]+)/)?.[1] ?? "";
    const names = [...union.matchAll(/"([a-z-]+\.json)"/g)].map((m) => m[1]);
    expect(names).toContain("art.json");
    for (const n of names) expect(files).toContain(`data/${n}`);
  });

  it("packs no test, fixture, development tool, plan, scratch file, map or declaration", () => {
    const bad = files.filter(
      (f) =>
        /(^|\/)(test|tests|fixtures|__snapshots__|tools|live-driver|scripts|spike|plans|docs|\.release|\.github)\//.test(
          f,
        ) ||
        /\.(test\.ts|map|d\.ts|tsbuildinfo|log)$/.test(f) ||
        /(^|\/)(\.DS_Store|\.env.*|CLAUDE\.md|RELEASE\.md)$/.test(f),
    );
    expect(bad).toEqual([]);
  });

  it("ships compiled JavaScript for the launcher and shared, TypeScript only in the pack", () => {
    const ts = files.filter((f) => f.endsWith(".ts"));
    expect(ts.every((f) => f.startsWith("node_modules/@tapeloop/pack/extensions/"))).toBe(true);
  });

  it("depends on Pi at exactly the pinned version and bundles only TapeLoop's own workspaces", () => {
    const pins = JSON.parse(readFileSync(join(ROOT, "data/versions.json"), "utf8")) as {
      pi: { package: string; version: string };
    };
    const manifest = JSON.parse(readFileSync(join(staged, "package.json"), "utf8")) as {
      dependencies: Record<string, string>;
      bundleDependencies: string[];
      private?: boolean;
    };
    expect(manifest.private).toBeUndefined();
    expect(manifest.dependencies[pins.pi.package]).toBe(pins.pi.version);
    expect(manifest.bundleDependencies.sort()).toEqual(["@tapeloop/pack", "@tapeloop/shared"]);
    const bundled = new Set(
      files
        .filter((f) => f.startsWith("node_modules/"))
        .map((f) => f.split("/").slice(1, 3).join("/")),
    );
    expect([...bundled].sort()).toEqual(["@tapeloop/pack", "@tapeloop/shared"]);
  });

  it("names no personal account, email address or home directory", () => {
    const hits: string[] = [];
    for (const f of files) {
      const text = readFileSync(join(staged, f), "utf8");
      const m =
        /star[-_ ]?hopp3r|@gmail\.com|users\.noreply\.github\.com|\/Users\/[a-z]|\/home\/[a-z]+\//i.exec(
          text,
        );
      if (m) hits.push(`${f}: ${m[0]}`);
    }
    expect(hits).toEqual([]);
  });

  it("keeps every workspace private, so none is published on its own", () => {
    for (const ws of WORKSPACES) {
      const pkg = JSON.parse(readFileSync(join(ROOT, ws, "package.json"), "utf8")) as {
        private?: boolean;
      };
      expect(pkg.private, ws).toBe(true);
    }
  });
});
