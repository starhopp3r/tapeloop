// The state lock and the sub-agent overlay store (docs/adr/0009-subagents.md).
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  detectProject,
  ensureIgnoredDir,
  fileStateStore,
  finishStage,
  loadTemplates,
  overlayStateStore,
  projectStatus,
  readState,
  recordStage,
  STATE_FILE,
  STATE_LOCK_FILE,
  StageError,
  setStateStore,
  startStage,
  stateStore,
  withStateLock,
} from "../src/index.ts";
import { createdFixture, tempDir } from "./helpers.ts";

const templates = loadTemplates();

let tmp: ReturnType<typeof tempDir>;
beforeEach(() => {
  tmp = tempDir();
});
afterEach(() => {
  setStateStore(undefined);
  delete process.env.TAPELOOP_SUBAGENT;
  tmp.cleanup();
});

const detect = (dir: string) => detectProject(dir, templates);

describe("withStateLock", () => {
  it("holds the lock file while it runs and removes it after", () => {
    const dir = createdFixture("sky", tmp.path);
    const lock = join(dir, STATE_LOCK_FILE);
    let held = false;
    withStateLock(dir, () => {
      held = existsSync(lock);
      expect(JSON.parse(readFileSync(lock, "utf8")).pid).toBe(process.pid);
    });
    expect(held).toBe(true);
    expect(existsSync(lock)).toBe(false);
  });

  it("removes the lock when the work throws", () => {
    const dir = createdFixture("sky", tmp.path);
    expect(() =>
      withStateLock(dir, () => {
        throw new Error("boom");
      }),
    ).toThrow("boom");
    expect(existsSync(join(dir, STATE_LOCK_FILE))).toBe(false);
  });

  it("waits for a live holder and gives up with a StageError", () => {
    const dir = createdFixture("sky", tmp.path);
    withStateLock(dir, () => {
      // A second taker in the same (live) process sees a fresh lock and times out.
      expect(() => withStateLock(dir, () => undefined, { timeoutMs: 60, retryMs: 10 })).toThrow(
        StageError,
      );
    });
  });

  it("takes over a lock whose process has exited", () => {
    const dir = createdFixture("sky", tmp.path);
    const dead = spawnSync(process.execPath, ["-e", ""]).pid;
    writeFileSync(join(dir, STATE_LOCK_FILE), JSON.stringify({ pid: dead, at: Date.now() }));
    expect(withStateLock(dir, () => 42, { timeoutMs: 100 })).toBe(42);
  });

  it("takes over a lock older than staleMs", () => {
    const dir = createdFixture("sky", tmp.path);
    writeFileSync(
      join(dir, STATE_LOCK_FILE),
      JSON.stringify({ pid: process.pid, at: Date.now() - 60_000 }),
    );
    expect(withStateLock(dir, () => "ok", { timeoutMs: 100, staleMs: 30_000 })).toBe("ok");
  });

  it("keeps both results when two processes record at once", async () => {
    const dir = createdFixture("sky", tmp.path);
    // The built package (npm test builds first): plain node cannot load the .ts sources.
    const index = pathToFileURL(join(import.meta.dirname, "..", "dist", "index.js")).href;
    // Each child records many results for its own stage; without the lock their read-modify-write
    // cycles interleave and one stage's latest result is lost.
    const script = (stage: string) => `
      import { detectProject, loadTemplates, recordStage } from ${JSON.stringify(index)};
      const id = detectProject(${JSON.stringify(dir)}, loadTemplates());
      for (let i = 0; i < 120; i++) {
        recordStage(id, ${JSON.stringify(stage)}, "ci", { passed: true, summary: "run " + i });
      }`;
    const run = (stage: string) =>
      new Promise<number>((resolve, reject) => {
        const child = spawn(process.execPath, ["--input-type=module", "-e", script(stage)], {
          stdio: ["ignore", "ignore", "pipe"],
        });
        let err = "";
        child.stderr.on("data", (d) => {
          err += String(d);
        });
        child.on("error", reject);
        child.on("close", (code) => (code === 0 ? resolve(0) : reject(new Error(err))));
      });
    await Promise.all([run("harden"), run("precheck")]);
    const { state } = readState(dir);
    expect(state.stages.harden?.ci?.evidence.summary).toBe("run 119");
    expect(state.stages.precheck?.ci?.evidence.summary).toBe("run 119");
    expect(existsSync(join(dir, STATE_LOCK_FILE))).toBe(false);
  }, 60_000);
});

describe("the overlay store", () => {
  it("is the store in a sub-agent process, and the file store otherwise", () => {
    expect(stateStore()).toBe(fileStateStore);
    process.env.TAPELOOP_SUBAGENT = "implementer";
    expect(stateStore().persistent).toBe(false);
  });

  it("reads the project's results and keeps its own in memory, never writing the file", () => {
    const dir = createdFixture("sky", tmp.path);
    recordStage(detect(dir), "harden", "ci", { passed: true, summary: "parent's result" });
    const file = join(dir, STATE_FILE);
    const before = readFileSync(file, "utf8");
    const mtime = statSync(file).mtimeMs;

    const overlay = overlayStateStore(fileStateStore, new Map());
    setStateStore(overlay);
    const run = startStage(detect(dir), "rtl-test", { command: "make -B" });
    finishStage(detect(dir), "rtl-test", run.id, { passed: true, summary: "5 tests passed" });

    expect(readFileSync(file, "utf8")).toBe(before);
    expect(statSync(file).mtimeMs).toBe(mtime);
    expect(existsSync(join(dir, STATE_LOCK_FILE))).toBe(false);
    // Through the overlay, both the parent's result and the sub-agent's own are visible.
    const seen = readState(dir).state.stages;
    expect(seen.harden?.ci?.evidence.summary).toBe("parent's result");
    expect(seen["rtl-test"]?.local?.result).toBe("passed");
    expect(projectStatus(detect(dir)).stages.find((s) => s.id === "rtl-test")?.status).toBe(
      "passed",
    );
    expect(overlay.unrecorded?.(dir)).toEqual([{ stage: "rtl-test", source: "local" }]);

    // The file store alone still sees only the parent's result.
    setStateStore(undefined);
    expect(readState(dir).state.stages["rtl-test"]).toBeUndefined();
  });

  it("creates no state.json in a project that has none", () => {
    const dir = createdFixture("sky", tmp.path);
    setStateStore(overlayStateStore(fileStateStore, new Map()));
    recordStage(detect(dir), "harden", "local", { passed: false, summary: "x" });
    expect(existsSync(join(dir, STATE_FILE))).toBe(false);
  });
});

describe("ensureIgnoredDir", () => {
  it("creates the directory with a .gitignore that ignores everything", () => {
    const dir = createdFixture("sky", tmp.path);
    const made = ensureIgnoredDir(dir, "worktrees");
    expect(made).toBe(join(dir, ".tapeloop", "worktrees"));
    expect(readFileSync(join(made, ".gitignore"), "utf8")).toContain("\n*\n");
  });
});
