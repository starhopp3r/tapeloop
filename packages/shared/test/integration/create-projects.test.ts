// Integration test (network): creates a project from each real template at its pinned commit and
// runs tt-support-tools' own info.yaml check on it. Run with TAPELOOP_INTEGRATION=network (or all).
// Needs git and python3: the check runs from a shallow clone of tt-support-tools' main (the ref the
// templates' CI uses, see docs/templates.md) in a throwaway venv with the PyYAML version its
// requirements.txt pins. The GitHub path (`gh repo create`) is not run here because it would create
// real repositories; create.test.ts covers it with a fake gh.
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createProject,
  filesDeclaringModule,
  integrationEnabled,
  loadTemplates,
  readProjectField,
} from "../../src/index.ts";
import { git, isolateGit, tempDir } from "../helpers.ts";

const enabled = integrationEnabled("network");
const TOOLS_REPO = "https://github.com/TinyTapeout/tt-support-tools";

describe.skipIf(!enabled)("tapeloop new against the real templates", { timeout: 180_000 }, () => {
  let tmp: ReturnType<typeof tempDir>;
  let restore: () => void;
  let tools: string;
  let python: string;

  /** tt-support-tools' check_info_yaml, as `tt_tool.py --check-docs` runs it in the docs workflow. */
  function checkInfoYaml(projectDir: string, pdk: string): string[] {
    const script = [
      "import json, sys",
      "sys.path.insert(0, sys.argv[1])",
      "from project_checks import check_info_yaml",
      "print(json.dumps(check_info_yaml(sys.argv[2], sys.argv[3])))",
    ].join("\n");
    const out = execFileSync(python, ["-I", "-c", script, tools, projectDir, pdk], {
      encoding: "utf8",
    });
    return JSON.parse(out) as string[];
  }

  beforeAll(() => {
    tmp = tempDir("tapeloop-integration-");
    restore = isolateGit(tmp.path);
    tools = join(tmp.path, "tt-support-tools");
    execFileSync("git", ["clone", "-q", "--depth", "1", TOOLS_REPO, tools]);
    const pyyaml = /^pyyaml==\S+$/im.exec(readFileSync(join(tools, "requirements.txt"), "utf8"));
    if (!pyyaml) throw new Error("tt-support-tools requirements.txt no longer pins pyyaml");
    const venv = join(tmp.path, "venv");
    execFileSync("python3", ["-m", "venv", venv]);
    python = join(venv, "bin", "python");
    execFileSync(python, ["-m", "pip", "install", "-q", "--disable-pip-version-check", pyyaml[0]]);
    // A clone, a venv and a pip install over the network: well past vitest's 10 s default for
    // hooks when other integration tests share the machine (the full run of 2026-11-25 timed out).
  }, 180_000);
  afterAll(() => {
    restore();
    tmp.cleanup();
  });

  it.each(loadTemplates().map((t) => [t.id, t] as const))(
    "creates a %s project",
    async (id, template) => {
      const topModule = `tt_um_tapeloop_it_${id.replace(/-/g, "_")}`;
      const tiles = template.tiles.allowed[template.tiles.allowed.length - 1] as string;
      const pin = template.kind === "analog" ? "ua[0]" : "uo[0]";
      const targetDir = join(tmp.path, id);
      const created = await createProject({
        template,
        fields: {
          title: `Integration ${id}`,
          author: "TapeLoop",
          description: "TapeLoop integration test project",
          tiles,
          topModule,
          pins: { [pin]: "out" },
        },
        targetDir,
      });

      expect(created.committed).toBe(true);
      const dir = created.dir;
      expect(git(dir, "rev-list", "--count", "HEAD")).toBe("1");
      expect(git(dir, "status", "--porcelain")).toBe("");
      const info = readFileSync(join(dir, "info.yaml"), "utf8");
      expect(readProjectField(info, "top_module")).toBe(topModule);
      expect(readProjectField(info, "tiles")).toBe(tiles);
      expect(filesDeclaringModule(dir, topModule)).toEqual([join(dir, "src", "project.v")]);
      // git grep exits 1 when nothing matches, which is the expected outcome.
      const leftover = spawnSync(
        "git",
        [
          "grep",
          "-l",
          "-w",
          template.placeholderTopModule,
          "--",
          "src",
          "test",
          "info.yaml",
          ":!*.md",
        ],
        { cwd: dir, encoding: "utf8" },
      );
      expect({ status: leftover.status, files: leftover.stdout }).toEqual({ status: 1, files: "" });

      // The template as shipped fails the check; the created project passes it untouched.
      const shipped = join(tmp.path, `${id}-shipped`);
      execFileSync("git", ["clone", "-q", template.repository, shipped]);
      execFileSync("git", ["checkout", "-q", template.pin.commit], { cwd: shipped });
      expect(checkInfoYaml(shipped, template.pin.pdk)).toEqual(
        expect.arrayContaining([
          "Project title cannot be empty",
          "Project author cannot be empty",
          "Project description cannot be empty",
          "Please fill in the 'pinout' section",
        ]),
      );
      expect(checkInfoYaml(targetDir, template.pin.pdk)).toEqual([]);
    },
  );

  // Pins planned later (ADR 0002, Amendments, 2026-11-27): no label invented, so Tiny Tapeout's
  // check fails on the pinout alone, which is why the info stage stays in progress.
  it.each(loadTemplates().map((t) => [t.id, t] as const))(
    "creates a %s project with its pins planned later",
    async (id, template) => {
      const targetDir = join(tmp.path, `${id}-later`);
      const created = await createProject({
        template,
        fields: {
          title: `Integration ${id}`,
          author: "TapeLoop",
          description: "TapeLoop integration test project",
          tiles: template.tiles.default,
          topModule: `tt_um_tapeloop_it_later_${id.replace(/-/g, "_")}`,
          pins: {},
        },
        targetDir,
      });
      expect(created.pinsLater).toBe(true);
      expect(checkInfoYaml(targetDir, template.pin.pdk)).toEqual([
        "Please fill in the 'pinout' section",
      ]);
    },
  );
});
