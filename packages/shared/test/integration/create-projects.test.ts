// Integration test (network): creates a project from each real template at its pinned commit.
// Run with TAPELOOP_INTEGRATION=network (or all). The GitHub path (`gh repo create`) is not run
// here because it would create real repositories; create.test.ts covers it with a fake gh.
import { spawnSync } from "node:child_process";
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

describe.skipIf(!enabled)("tapeloop new against the real templates", { timeout: 180_000 }, () => {
  let tmp: ReturnType<typeof tempDir>;
  let restore: () => void;
  beforeAll(() => {
    tmp = tempDir("tapeloop-integration-");
    restore = isolateGit(tmp.path);
  });
  afterAll(() => {
    restore();
    tmp.cleanup();
  });

  it.each(loadTemplates().map((t) => [t.id, t] as const))(
    "creates a %s project",
    async (id, template) => {
      const topModule = `tt_um_tapeloop_it_${id.replace(/-/g, "_")}`;
      const tiles = template.tiles.allowed[template.tiles.allowed.length - 1] as string;
      const created = await createProject({
        template,
        fields: { title: `Integration ${id}`, author: "TapeLoop", tiles, topModule },
        targetDir: join(tmp.path, id),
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
    },
  );
});
