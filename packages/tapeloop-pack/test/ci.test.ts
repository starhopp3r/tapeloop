// The ci extension as the agent and the user see it: tt_ci_* tools and /ship, /ci-setup, against
// gh answers recorded from the scratch repository. Nothing here talks to GitHub. Pushes go to a
// local bare repository that the GitHub URL is rewritten to.
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import {
  createEventBus,
  type ExtensionAPI,
  type ExtensionCommandContext,
  type ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import {
  addRecovery,
  detectProject,
  type GhRun,
  loadTemplates,
  PINS_PUSH_WARNING,
  type Runner,
  type RunResult,
  readState,
  readViewerFindings,
  recordStage,
} from "@tapeloop/shared";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  ciFixture,
  ciJson,
  recordedError,
  SCRATCH,
  SHA_PASS,
  scratchGh,
} from "../../shared/test/ci-helpers.ts";
import { createdFixture, git, isolateGit, tempDir } from "../../shared/test/helpers.ts";
import type { CiDeps } from "../extensions/ci/common.ts";
import ci from "../extensions/ci/index.ts";
import { describePush, handleCiSetup, handleShip, watchRequest } from "../extensions/ci/ship.ts";
import { type CiToolDetails, registerCiTools } from "../extensions/ci/tools.ts";
import {
  PROJECT_CHANGED,
  type ProjectChangedEvent,
  projectModel,
} from "../extensions/core/project.ts";

const tmp = tempDir("tapeloop-pack-ci-");
let restoreGit: () => void;
beforeAll(() => {
  restoreGit = isolateGit(tmp.path);
});
afterAll(() => {
  restoreGit();
  tmp.cleanup();
});

interface Result {
  content: { type: string; text?: string; data?: string }[];
  details: CiToolDetails;
  isError?: boolean;
}
interface Tool {
  name: string;
  execute: (
    id: string,
    params: unknown,
    signal: AbortSignal | undefined,
    onUpdate: ((r: Result) => void) | undefined,
    ctx: ExtensionContext,
  ) => Promise<Result>;
}

function fakePi() {
  const events = createEventBus();
  const tools = new Map<string, Tool>();
  const commands = new Map<string, unknown>();
  const pi = {
    events,
    registerTool: (t: Tool) => tools.set(t.name, t),
    registerCommand: (name: string, c: unknown) => commands.set(name, c),
    on: () => {},
  };
  const seen: ProjectChangedEvent[] = [];
  events.on(PROJECT_CHANGED, (d) => seen.push(d as ProjectChangedEvent));
  return { pi: pi as unknown as ExtensionAPI, tools, commands, seen, events };
}

interface Ui {
  confirms: { title: string; message: string }[];
  selects: { title: string; options: string[] }[];
  inputs: string[];
  notes: { message: string; level?: string }[];
}

function uiCtx(
  cwd: string,
  answers: {
    idle?: boolean;
    confirm?: (title: string) => boolean;
    select?: (options: string[]) => string | undefined;
    input?: string;
  } = {},
): ExtensionCommandContext & { log: Ui } {
  const log: Ui = { confirms: [], selects: [], inputs: [], notes: [] };
  return {
    mode: "rpc",
    hasUI: true,
    cwd,
    log,
    isIdle: () => answers.idle ?? true,
    ui: {
      confirm: async (title: string, message: string) => {
        log.confirms.push({ title, message });
        return answers.confirm?.(title) ?? false;
      },
      select: async (title: string, options: string[]) => {
        log.selects.push({ title, options });
        return answers.select?.(options);
      },
      input: async (title: string) => {
        log.inputs.push(title);
        return answers.input;
      },
      notify: (message: string, level?: string) =>
        log.notes.push({ message, ...(level ? { level } : {}) }),
      setStatus: () => {},
    },
  } as unknown as ExtensionCommandContext & { log: Ui };
}

const printCtx = (cwd: string) =>
  ({ mode: "print", hasUI: false, cwd }) as unknown as ExtensionCommandContext;

let n = 0;
/**
 * A sky project committed to git, whose origin is the scratch repository's GitHub URL, rewritten
 * to a local bare repository so pushes stay on this machine.
 */
// Every test here runs git (and /ship pushes to a local remote): real processes, measured on
// 2026-12-05. Before the projects were copied (below), the slowest took 1.7 s at load 40 and 4.5 to
// 4.9 s under 32 spinning threads (load 120 to 140); on the throttled CPU of that morning (load 137)
// twenty tests passed 5 s. With the copies, 3.4 s under 32 threads and 4.7 s under 64 (load 120 to
// 160). 30 s is six times the slowest measured.
vi.setConfig({ testTimeout: 30_000 });

/**
 * Each kind of project is made with git once and copied after: 29 projects at seven git processes
 * each were most of this file's time, and on a throttled CPU (load 137, 2026-12-05) twenty of its
 * tests ran past their budget making them. The copy is the same repository (the same commit) in a
 * directory of its own, with its remote's path rewritten.
 */
const made = new Map<string, { base: string; dir: string; head: string; bare: string }>();

function project(opts: { remote?: boolean; pushed?: boolean; pinsLater?: boolean } = {}): {
  dir: string;
  head: string;
  bare: string;
} {
  const key = JSON.stringify([opts.remote !== false, !!opts.pushed, !!opts.pinsLater]);
  let first = made.get(key);
  if (!first) {
    const base = join(tmp.path, `made-${made.size}`);
    const dir = createdFixture("sky", base, opts.pinsLater ? { pins: {} } : {});
    git(dir, "init", "-q", "-b", "main");
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "init");
    const bare = join(base, "remote.git");
    if (opts.remote !== false) {
      git(base, "init", "-q", "--bare", bare);
      git(
        dir,
        "config",
        `url.${bare.replace(/\\/g, "/")}.insteadOf`,
        `https://github.com/${SCRATCH}.git`,
      );
      git(dir, "remote", "add", "origin", `https://github.com/${SCRATCH}.git`);
      if (opts.pushed) git(dir, "push", "-q", "--set-upstream", "origin", "main");
    }
    first = { base, dir, head: git(dir, "rev-parse", "HEAD"), bare };
    made.set(key, first);
  }
  const base = join(tmp.path, `p${n++}`);
  cpSync(first.base, base, { recursive: true });
  const dir = join(base, relative(first.base, first.dir));
  const config = join(dir, ".git", "config");
  writeFileSync(
    config,
    readFileSync(config, "utf8")
      .replaceAll(first.base.replace(/\\/g, "/"), base.replace(/\\/g, "/"))
      .replaceAll(first.base, base),
  );
  return { dir, head: first.head, bare: join(base, "remote.git") };
}

const runsBody = (file: string, keep?: (r: GhRun) => boolean) => {
  const body = ciJson<{ total_count: number; workflow_runs: GhRun[] }>(file);
  if (keep) body.workflow_runs = body.workflow_runs.filter(keep);
  return JSON.stringify(body);
};

const FIXED_VIEWER = Buffer.from(
  "runs:\n  steps:\n    - name: Upload artifact\n      uses: actions/upload-pages-artifact@v5\n      with:\n        path: 'html/'\n    - name: Deploy to GitHub Pages\n      uses: actions/deploy-pages@v5\n",
).toString("base64");

/**
 * gh answering for the local HEAD as if it were a scratch commit: `runsFor` picks the runs JSON
 * (and an optional filter) the HEAD query gets.
 */
function ghFor(head: string, runs: string, extra?: (args: string[]) => RunResult | undefined) {
  return scratchGh({
    override: (a) => {
      const hit = extra?.(a);
      if (hit) return hit;
      if (a[0] === "api" && String(a[1]).includes(`head_sha=${head}`)) {
        return { code: 0, stdout: runs, stderr: "" };
      }
      if (
        a[0] === "api" &&
        String(a[1]).startsWith("repos/TinyTapeout/tt-gds-action/contents/viewer/action.yml")
      ) {
        return {
          code: 0,
          stdout: JSON.stringify({ encoding: "base64", content: FIXED_VIEWER }),
          stderr: "",
        };
      }
      return undefined;
    },
  });
}

function setup(deps: Partial<CiDeps> & { run: Runner }) {
  const f = fakePi();
  const model = projectModel(f.events);
  const full: CiDeps = { model, sleep: async () => {}, intervalMs: 1, ...deps };
  registerCiTools(f.pi, full);
  return { ...f, deps: full };
}

async function call(
  tools: Map<string, Tool>,
  name: string,
  params: unknown,
  ctx: ExtensionContext,
  signal?: AbortSignal,
  onUpdate?: (r: Result) => void,
) {
  const tool = tools.get(name);
  if (!tool) throw new Error(`no tool ${name}`);
  return tool.execute("1", params, signal, onUpdate, ctx);
}

const textOf = (r: Result) =>
  r.content
    .filter((c) => c.type === "text")
    .map((c) => c.text)
    .join("\n");

describe("the ci extension", () => {
  it("registers the CI tools and /ship and /ci-setup", () => {
    const f = fakePi();
    ci(f.pi);
    expect([...f.tools.keys()].sort()).toEqual([
      "tt_ci_artifacts",
      "tt_ci_logs",
      "tt_ci_recover",
      "tt_ci_setup",
      "tt_ci_status",
      "tt_ci_watch",
    ]);
    expect([...f.commands.keys()].sort()).toEqual(["ci-setup", "ship"]);
  });
});

describe("tt_ci_status", () => {
  it("reports by stage and records CI results as evidence for the commit", async () => {
    const p = project();
    const { run } = ghFor(p.head, runsBody("scratch/runs/4528a85.json"));
    const { tools, seen } = setup({ run });
    const r = await call(tools, "tt_ci_status", {}, printCtx(p.dir));
    const out = textOf(r);
    expect(r.isError).toBeUndefined();
    expect(out).toMatch(
      /^CI for [0-9a-f]{7} in starhopp3r\/tapeloop-scratch-2026-11-24: docs run 45268172920/,
    );
    expect(out).toMatch(/harden +gds\.yaml gds passed in CI/);
    expect(out).toMatch(
      /docs +docs\.yaml docs failed in CI: Errors in docs\/info\.md \[log \.tapeloop\/ci\/logs\/45268172920-1-docs\.failed\.log/,
    );
    expect(out).toMatch(/viewer +gds\.yaml viewer passed in CI/);
    expect(r.details.recorded).toEqual([
      "rtl-test",
      "harden",
      "gl-test",
      "docs",
      "precheck",
      "viewer",
    ]);
    const state = readState(p.dir).state.stages;
    expect(state.precheck?.ci).toMatchObject({
      source: "ci",
      result: "passed",
      evidence: {
        job: "precheck",
        jobId: 138145470502,
        runId: 45304198237,
        attempt: 1,
        commit: p.head,
      },
    });
    // The job's own times (jobs/45304198237-1.json), not the time TapeLoop read them.
    expect(state.precheck?.ci?.startedAt).toBe("2026-11-24T01:23:26Z");
    expect(state.precheck?.ci?.finishedAt).toBe("2026-11-24T01:24:53Z");
    expect(seen.filter((e) => e.reason === "recorded").map((e) => e.stage)).toEqual(
      r.details.recorded,
    );
    // Asking again records nothing new, and announces nothing.
    const events = seen.length;
    const again = await call(tools, "tt_ci_status", {}, printCtx(p.dir));
    expect(again.details.recorded).toEqual([]);
    expect(textOf(again)).toMatch(/already recorded/);
    expect(seen.length).toBe(events);
  });

  it("flags a local harden that passed where CI's gds job failed on the same commit", async () => {
    const p = project();
    const identity = detectProject(p.dir, loadTemplates());
    recordStage(identity, "harden", "local", { passed: true, summary: "local harden passed" });
    const { run } = ghFor(p.head, runsBody("scratch/runs/09f94da.json"));
    const { tools, deps } = setup({ run });
    const out = textOf(await call(tools, "tt_ci_status", {}, printCtx(p.dir)));
    expect(out).toMatch(
      /Local and CI disagree:\n {2}harden: the local run passed but CI's gds job failed on the same inputs/,
    );
    expect(out).toMatch(
      /harden +gds\.yaml gds failed in CI: Error loading .*info\.yaml: Project title cannot be empty/,
    );
    // Both results are kept; the failure is not hidden by the local pass.
    expect(readState(p.dir).state.stages.harden?.local).toMatchObject({ result: "passed" });
    expect(readState(p.dir).state.stages.harden?.ci).toMatchObject({ result: "failed" });
    const harden = deps.model.status(p.dir).stages.find((s) => s.id === "harden");
    expect(harden?.status).toBe("failed");
    expect(harden?.disagreement).toMatchObject({ passed: "local", failed: "ci" });
    expect(harden?.reasons[0]).toBe("the local run passed but CI failed on the same inputs");
    expect(deps.model.summary(p.dir)).toMatch(
      /harden +failed +the local run passed but CI failed on the same inputs; gds\.yaml gds failed in CI/,
    );
  });

  it("explains a missing artifact as the upstream race and offers a fresh run on ttsky26d", async () => {
    const p = project();
    const runs = runsBody("scratch/runs/4528a85.json", (r) => r.id !== 45304198237);
    const { run } = ghFor(p.head, runs);
    const { tools } = setup({ run });
    const r = await call(tools, "tt_ci_status", {}, printCtx(p.dir));
    const out = textOf(r);
    expect(out).toMatch(
      /Viewer: This is not a problem with your design: the Pages artifact uploaded/,
    );
    expect(out).toContain("https://github.com/actions/deploy-pages/issues/451");
    expect(out).toMatch(
      /Re-running: tt-gds-action@ttsky26d uploads every attempt's Pages artifact/,
    );
    expect(out).toMatch(/TapeLoop can start a fresh run of the gds workflow\. It asks first/);
    expect(r.details.viewer).toEqual([{ cause: "missing-artifact", offers: ["fresh-run"] }]);
    const viewer = readState(p.dir).state.stages.viewer?.ci;
    expect(viewer).toMatchObject({ result: "failed" });
    // The finding is kept for views, tied to the job the viewer stage's evidence names.
    const [saved] = readViewerFindings(p.dir);
    expect(saved).toMatchObject({
      cause: "missing-artifact",
      jobId: viewer?.evidence.jobId,
      runId: viewer?.evidence.runId,
      offers: ["fresh-run"],
      notYourDesign: true,
      rerun: { supported: false },
    });
    expect(saved?.explanation).toMatch(/^This is not a problem with your design/);
  });

  it("says a commit with no runs has not been pushed", async () => {
    const p = project();
    const { run } = scratchGh();
    const { tools } = setup({ run });
    const out = textOf(await call(tools, "tt_ci_status", {}, printCtx(p.dir)));
    expect(out).toMatch(/No GitHub Actions runs for [0-9a-f]{7}/);
    expect(out).toMatch(/not on GitHub yet: push it \(\/ship/);
  });

  it("explains a missing remote, gh missing and gh logged out", async () => {
    const noRemote = project({ remote: false });
    const { tools } = setup({ run: scratchGh().run });
    const a = await call(tools, "tt_ci_status", {}, printCtx(noRemote.dir));
    expect(a.isError).toBe(true);
    expect(textOf(a)).toMatch(/no git remote/);

    const p = project();
    const missing = setup({
      run: scratchGh({
        override: () => ({ code: 127, stdout: "", stderr: "gh: command not found" }),
      }).run,
    });
    expect(textOf(await call(missing.tools, "tt_ci_status", {}, printCtx(p.dir)))).toMatch(
      /gh\) is not installed/,
    );
    const out = setup({
      run: scratchGh({ override: () => recordedError("not-logged-in-api") }).run,
    });
    expect(textOf(await call(out.tools, "tt_ci_status", {}, printCtx(p.dir)))).toMatch(
      /gh auth login/,
    );
  });
});

describe("tt_ci_recover", () => {
  const missingRuns = () => runsBody("scratch/runs/4528a85.json", (r) => r.id !== 45304198237);

  it("runs nothing without a UI and returns the command", async () => {
    const p = project();
    const gh = ghFor(p.head, missingRuns());
    const { tools } = setup({ run: gh.run });
    const out = textOf(await call(tools, "tt_ci_recover", {}, printCtx(p.dir)));
    expect(out).toMatch(/never starts or re-runs a workflow without asking/);
    expect(out).toContain(`gh workflow run gds.yaml --ref main -R ${SCRATCH}`);
    expect(gh.calls.some((c) => c[0] === "workflow")).toBe(false);
  });

  it("asks with the exact command, and starts a fresh run only when the user agrees", async () => {
    const p = project();
    const gh = ghFor(p.head, missingRuns(), (a) =>
      a[0] === "workflow" ? { code: 0, stdout: "", stderr: "" } : undefined,
    );
    const { tools } = setup({ run: gh.run, now: () => new Date("2026-11-24T02:00:00Z") });
    const declined = uiCtx(p.dir, { confirm: () => false });
    expect(textOf(await call(tools, "tt_ci_recover", {}, declined))).toBe("No recovery started.");
    expect(declined.log.confirms[0]?.message).toContain(
      `$ gh workflow run gds.yaml --ref main -R ${SCRATCH}`,
    );
    expect(declined.log.confirms[0]?.message).toMatch(/uses Actions minutes/);
    expect(gh.calls.some((c) => c[0] === "workflow")).toBe(false);

    const agreed = uiCtx(p.dir, { confirm: () => true });
    expect(textOf(await call(tools, "tt_ci_recover", {}, agreed))).toMatch(
      /^Started: Start a fresh run of gds\.yaml/,
    );
    expect(gh.calls.filter((c) => c[0] === "workflow")).toEqual([
      ["workflow", "run", "gds.yaml", "--ref", "main", "-R", SCRATCH],
    ]);
    const saved = JSON.parse(readFileSync(join(p.dir, ".tapeloop/ci/recoveries.json"), "utf8"));
    expect(saved.recoveries).toEqual([
      expect.objectContaining({
        cause: "missing-artifact",
        action: "fresh-run",
        fromRun: 45302743508,
      }),
    ]);
  });

  it("refuses a re-run where the pinned ref cannot pass one", async () => {
    const p = project();
    const { tools } = setup({ run: ghFor(p.head, missingRuns()).run });
    const out = textOf(
      await call(
        tools,
        "tt_ci_recover",
        { action: "rerun-failed" },
        uiCtx(p.dir, { confirm: () => true }),
      ),
    );
    expect(out).toMatch(/Re-run only the failed viewer job is not a recovery for this failure/);
  });

  it("stops offering after two failed recoveries and points upstream", async () => {
    const p = project();
    for (const at of ["2026-11-24T00:10:00Z", "2026-11-24T00:20:00Z"]) {
      addRecovery(p.dir, {
        repo: SCRATCH,
        cause: "missing-artifact",
        action: "fresh-run",
        at,
        fromRun: 1,
        commit: SHA_PASS,
      });
    }
    const gh = ghFor(p.head, missingRuns());
    const { tools } = setup({ run: gh.run });
    const ctx = uiCtx(p.dir, { confirm: () => true });
    const out = textOf(await call(tools, "tt_ci_recover", {}, ctx));
    expect(out).toMatch(/stopped offering/);
    expect(out).toContain("https://github.com/actions/deploy-pages/issues/451");
    expect(ctx.log.confirms).toEqual([]);
    expect(gh.calls.some((c) => c[0] === "workflow" || (c[0] === "run" && c[1] === "rerun"))).toBe(
      false,
    );
  });
});

describe("tt_ci_logs and tt_ci_artifacts", () => {
  it("summarises only the failed steps, citing lines in the saved log", async () => {
    const p = project();
    const { tools } = setup({ run: ghFor(p.head, runsBody("scratch/runs/09f94da.json")).run });
    const r = await call(tools, "tt_ci_logs", {}, printCtx(p.dir));
    const out = textOf(r);
    expect(out).toMatch(
      /^gds \(\.github\/workflows\/gds\.yaml, run 45268169723 attempt 1\) failed\. Log: \.tapeloop\/ci\/logs\/45268169723-1-gds\.failed\.log/m,
    );
    expect(out).toMatch(/Failed parts: Fetch verilog and build config; Linter output/);
    expect(out).toMatch(/line \d+: Error loading .*Project title cannot be empty/);
    expect(out).toMatch(/^docs .* failed/m);
    expect(r.details.files).toHaveLength(2);
    const only = await call(tools, "tt_ci_logs", { job: "viewer" }, printCtx(p.dir));
    expect(textOf(only)).toMatch(/No failed viewer job/);
  });

  it("downloads the render and reports into .tapeloop/ci/ and shows the render", async () => {
    const p = project();
    const { run } = ghFor(p.head, runsBody("scratch/runs/4528a85.json"), (a) => {
      if (a[0] === "run" && a[1] === "download") {
        const out = a[a.indexOf("--dir") + 1] as string;
        const name = a[a.indexOf("--name") + 1] as string;
        mkdirSync(out, { recursive: true });
        writeFileSync(join(out, name === "gds_render" ? "gds_render.png" : `${name}.txt`), "data");
        return { code: 0, stdout: "", stderr: "" };
      }
      if (a[0] === "api" && /runs\/\d+\/artifacts/.test(String(a[1]))) {
        return { code: 0, stdout: ciFixture("scratch/artifacts/45304198237.json"), stderr: "" };
      }
      return undefined;
    });
    const { tools } = setup({ run });
    const r = await call(tools, "tt_ci_artifacts", { kinds: ["render"] }, printCtx(p.dir));
    expect(textOf(r)).toMatch(
      /gds_render \(render, 0 KB\) → \.tapeloop\/ci\/artifacts\/[0-9a-f]{7}-45304198237\/gds_render: gds_render\.png/,
    );
    expect(r.content.some((c) => c.type === "image")).toBe(true);
    expect(existsSync(join(p.dir, ".tapeloop/ci/.gitignore"))).toBe(true);
  });
});

describe("tt_ci_watch", () => {
  it("streams job states until the runs finish, then reports", async () => {
    const p = project();
    const done = runsBody("scratch/runs/4528a85.json");
    const busy = JSON.stringify({
      workflow_runs: JSON.parse(done).workflow_runs.map((r: GhRun) => ({
        ...r,
        status: "in_progress",
        conclusion: null,
      })),
    });
    let round = 0;
    const { run } = ghFor(p.head, done, (a) =>
      a[0] === "api" && String(a[1]).includes(`head_sha=${p.head}`) && round++ === 0
        ? { code: 0, stdout: busy, stderr: "" }
        : undefined,
    );
    const { tools } = setup({ run });
    const updates: string[] = [];
    const r = await call(tools, "tt_ci_watch", {}, printCtx(p.dir), undefined, (u) =>
      updates.push(u.content[0]?.text ?? ""),
    );
    expect(updates.length).toBeGreaterThanOrEqual(1);
    expect(updates.at(-1)).toMatch(/gds: gds passed/);
    expect(textOf(r)).toMatch(/^CI for/);
  });

  it("stops on cancel and says the runs carry on", async () => {
    const p = project();
    const ac = new AbortController();
    ac.abort();
    const { tools } = setup({ run: ghFor(p.head, runsBody("scratch/runs/4528a85.json")).run });
    const r = await call(tools, "tt_ci_watch", {}, printCtx(p.dir), ac.signal);
    expect(r.details.status).toBe("cancelled");
    expect(textOf(r)).toMatch(/runs on GitHub carry on/);
  });
});

describe("/ship", () => {
  function shipDeps(run: Runner): CiDeps {
    return { model: projectModel(createEventBus()), run, sleep: async () => {}, intervalMs: 1 };
  }

  it("stops on a dirty working tree", async () => {
    const p = project();
    writeFileSync(join(p.dir, "src", "project.v"), "// edited\n");
    const gh = ghFor(p.head, runsBody("scratch/runs/4528a85.json"));
    const ctx = uiCtx(p.dir, { confirm: () => true });
    await handleShip(ctx, shipDeps(gh.run));
    expect(ctx.log.notes[0]?.message).toMatch(/working tree is not clean[\s\S]* M src\/project\.v/);
    expect(ctx.log.confirms).toEqual([]);
    expect(git(p.bare, "for-each-ref")).toBe("");
  });

  it("shows exactly what would be pushed and pushes nothing without a UI", async () => {
    const p = project();
    const gh = ghFor(p.head, runsBody("scratch/runs/4528a85.json"));
    const lines: string[] = [];
    const write = process.stderr.write.bind(process.stderr);
    process.stderr.write = ((s: string, cb?: () => void) => {
      lines.push(String(s));
      cb?.();
      return true;
    }) as typeof process.stderr.write;
    try {
      await handleShip(printCtx(p.dir), shipDeps(gh.run));
    } finally {
      process.stderr.write = write;
    }
    const out = lines.join("");
    expect(out).toMatch(
      /Push 1 commit from main to origin \(https:\/\/github\.com\/starhopp3r\/tapeloop-scratch-2026-11-24\.git\), branch main:/,
    );
    expect(out).toMatch(/Command: git push --set-upstream origin main:main/);
    expect(out).toMatch(/Not pushed: \/ship pushes only after an explicit confirmation/);
    expect(git(p.bare, "for-each-ref")).toBe("");
  });

  it("does not push when the user declines", async () => {
    const p = project();
    const gh = ghFor(p.head, runsBody("scratch/runs/4528a85.json"));
    const ctx = uiCtx(p.dir, { confirm: (t) => !t.startsWith("Push") });
    await handleShip(ctx, shipDeps(gh.run));
    const push = ctx.log.confirms.find((c) => c.title.startsWith("Push"));
    expect(push?.title).toBe(`Push to ${SCRATCH}?`);
    expect(push?.message).toMatch(/[0-9a-f]{7} init/);
    expect(ctx.log.notes.at(-1)?.message).toBe("Not pushed.");
    expect(git(p.bare, "for-each-ref")).toBe("");
  });

  it("warns before the push when no pin is named, and lets the user stop or continue (ADR 0002, Amendments, 2026-11-27)", async () => {
    const stop = project({ pinsLater: true });
    const gh = ghFor(stop.head, runsBody("scratch/runs/4528a85.json"));
    const declined = uiCtx(stop.dir, { confirm: (t) => !t.startsWith("Push") });
    await handleShip(declined, shipDeps(gh.run));
    const asked = declined.log.confirms.find((c) => c.title.startsWith("Push"));
    expect(asked?.message.startsWith(PINS_PUSH_WARNING)).toBe(true);
    expect(PINS_PUSH_WARNING).toBe(
      "No pin is named in info.yaml yet, so the template's docs job will fail on this push (Tiny Tapeout's check needs at least one). To avoid it, stop here and ask TapeLoop to plan them, or name them in /pins; or push anyway and name them later.",
    );
    expect(git(stop.bare, "for-each-ref")).toBe("");
    const go = project({ pinsLater: true });
    const gh2 = ghFor(go.head, runsBody("scratch/runs/4528a85.json"));
    await handleShip(uiCtx(go.dir, { confirm: (t) => t.startsWith("Push") }), shipDeps(gh2.run));
    expect(git(go.bare, "rev-parse", "refs/heads/main")).toBe(go.head);
    // Pins named: no warning.
    const named = project();
    const gh3 = ghFor(named.head, runsBody("scratch/runs/4528a85.json"));
    const ctx = uiCtx(named.dir, { confirm: () => false });
    await handleShip(ctx, shipDeps(gh3.run));
    expect(ctx.log.confirms.find((c) => c.title.startsWith("Push"))?.message).not.toContain(
      "No pin is named",
    );
  });

  it("pushes after confirmation, then hands the watch to the agent's cancellable tt_ci_watch", async () => {
    const p = project();
    const gh = ghFor(p.head, runsBody("scratch/runs/4528a85.json"));
    const handed: { message: string; idle: boolean }[] = [];
    const ctx = uiCtx(p.dir, { confirm: (t) => t.startsWith("Push") });
    await handleShip(ctx, {
      ...shipDeps(gh.run),
      handOff: (message, idle) => handed.push({ message, idle }),
    });
    expect(git(p.bare, "rev-parse", "refs/heads/main")).toBe(p.head);
    expect(handed).toEqual([{ message: watchRequest(p.head), idle: true }]);
    expect(handed[0]?.message).toContain(`tt_ci_watch (commit "${p.head}")`);
    expect(ctx.log.notes.at(-1)?.message).toMatch(
      /^Pushed [0-9a-f]{7} to origin\/main\. The agent now watches the runs .* with tt_ci_watch .* Press Esc to stop watching/,
    );
    // /ship itself polls nothing: watching is the tool's job.
    expect(gh.calls.some((c) => c[0] === "api" && String(c[1]).includes("head_sha="))).toBe(false);
  });

  it("queues the hand-off while the agent is busy, and says how to watch when it cannot hand off", async () => {
    const p = project();
    const gh = ghFor(p.head, runsBody("scratch/runs/4528a85.json"));
    const handed: boolean[] = [];
    const busy = uiCtx(p.dir, { confirm: (t) => t.startsWith("Push"), idle: false });
    await handleShip(busy, { ...shipDeps(gh.run), handOff: (_m, idle) => handed.push(idle) });
    expect(handed).toEqual([false]);

    const q = project({ pushed: true });
    const ctx = uiCtx(q.dir, { confirm: () => false });
    await handleShip(ctx, shipDeps(ghFor(q.head, runsBody("scratch/runs/4528a85.json")).run));
    expect(ctx.log.notes.at(-1)?.message).toMatch(
      /^Nothing to push: main is already on origin\/main\. To watch the runs for [0-9a-f]{7}, ask the agent to run tt_ci_watch \(Esc stops it\)/,
    );
    expect(ctx.log.confirms.some((c) => c.title.startsWith("Push"))).toBe(false);
  });
});

describe("/ci-setup and tt_ci_setup", () => {
  it("offers enabling Pages with the exact command and runs it only when accepted", async () => {
    const p = project();
    const gh = scratchGh({
      pagesMissing: true,
      override: (a) =>
        a[0] === "api" && a[1] === "-X" ? { code: 0, stdout: "{}", stderr: "" } : undefined,
    });
    const no = uiCtx(p.dir, { confirm: () => false });
    await handleCiSetup(no, { model: projectModel(createEventBus()), run: gh.run });
    expect(no.log.confirms[0]?.message).toContain(
      `$ gh api -X POST repos/${SCRATCH}/pages -f build_type=workflow`,
    );
    expect(gh.calls.some((c) => c[1] === "-X")).toBe(false);
    const yes = uiCtx(p.dir, { confirm: () => true });
    await handleCiSetup(yes, { model: projectModel(createEventBus()), run: gh.run });
    expect(gh.calls.filter((c) => c[1] === "-X")).toEqual([
      ["api", "-X", "POST", `repos/${SCRATCH}/pages`, "-f", "build_type=workflow"],
    ]);
  });

  it("changes nothing without a UI", async () => {
    const p = project();
    const gh = scratchGh({ pagesMissing: true });
    const { tools } = setup({ run: gh.run });
    const out = textOf(await call(tools, "tt_ci_setup", {}, printCtx(p.dir)));
    expect(out).toMatch(/GitHub Pages: needs fixing\. Not enabled/);
    expect(out).toMatch(/Nothing was changed/);
    expect(gh.calls.some((c) => c[1] === "-X")).toBe(false);
  });

  it("on a free private repository, offers the two ways out and changes visibility only after its own confirmation and the typed name", async () => {
    const p = project();
    const privateRepo = ciFixture("scratch/repo/repo.json").replace(
      '"private":false',
      '"private":true',
    );
    const gh = scratchGh({
      pagesMissing: true,
      override: (a) => {
        if (a[0] === "api" && a[1] === `repos/${SCRATCH}`)
          return { code: 0, stdout: privateRepo, stderr: "" };
        if (a[0] === "api" && a[1] === "user")
          return { code: 0, stdout: '{"login":"starhopp3r","plan":{"name":"free"}}', stderr: "" };
        if (a[0] === "repo" && a[1] === "edit") return { code: 0, stdout: "", stderr: "" };
        return undefined;
      },
    });
    const deps = { model: projectModel(createEventBus()), run: gh.run };
    const wrongName = uiCtx(p.dir, {
      select: (o) => o[0],
      confirm: () => true,
      input: "someone/else",
    });
    await handleCiSetup(wrongName, deps);
    expect(wrongName.log.selects[0]?.title).toMatch(
      /Way out 1: make the repository public[\s\S]*Way out 2: Upgrade/,
    );
    expect(wrongName.log.selects[0]?.title).toMatch(/public either way/);
    expect(wrongName.log.confirms[0]?.title).toBe(`Make ${SCRATCH} public?`);
    expect(wrongName.log.confirms[0]?.message).toMatch(/author name and email/);
    expect(gh.calls.some((c) => c[0] === "repo")).toBe(false);

    const right = uiCtx(p.dir, { select: (o) => o[0], confirm: () => true, input: SCRATCH });
    await handleCiSetup(right, deps);
    expect(gh.calls.filter((c) => c[0] === "repo")).toEqual([
      [
        "repo",
        "edit",
        SCRATCH,
        "--visibility",
        "public",
        "--accept-visibility-change-consequences",
      ],
    ]);
  });

  it("turns GitHub's plan refusal into the ways out", async () => {
    const p = project();
    const privateRepo = ciFixture("scratch/repo/repo.json").replace(
      '"private":false',
      '"private":true',
    );
    const gh = scratchGh({
      pagesMissing: true,
      override: (a) => {
        if (a[0] === "api" && a[1] === `repos/${SCRATCH}`)
          return { code: 0, stdout: privateRepo, stderr: "" };
        if (a[0] === "api" && a[1] === "user")
          return { code: 0, stdout: '{"login":"someone-else"}', stderr: "" };
        // GitHub's answer recorded in AGENTS.md for a private repository on GitHub Free.
        if (a[0] === "api" && a[1] === "-X") {
          return {
            code: 1,
            stdout:
              '{"message":"Your current plan does not support GitHub Pages for this repository.","status":"422"}',
            stderr:
              "gh: Your current plan does not support GitHub Pages for this repository. (HTTP 422)\n",
          };
        }
        return undefined;
      },
    });
    const ctx = uiCtx(p.dir, { confirm: (t) => t.startsWith("Enable"), select: (o) => o[2] });
    await handleCiSetup(ctx, { model: projectModel(createEventBus()), run: gh.run });
    expect(ctx.log.selects[0]?.title).toMatch(
      /plan does not support Pages for private repositories/,
    );
    expect(gh.calls.some((c) => c[0] === "repo")).toBe(false);
  });
});

describe("evidence for an earlier commit", () => {
  it("reads any commit's CI again and records it as stale when the working tree moved on", async () => {
    const p = project();
    writeFileSync(join(p.dir, "src", "project.v"), "// newer work\n");
    git(p.dir, "commit", "-q", "-am", "newer");
    const { run } = ghFor(p.head, runsBody("scratch/runs/4528a85.json"));
    const { tools, deps } = setup({ run });
    const r = await call(tools, "tt_ci_status", { commit: "HEAD~1" }, printCtx(p.dir));
    expect(r.details.commit).toBe(p.head);
    const harden = deps.model.status(p.dir).stages.find((s) => s.id === "harden");
    expect(harden?.status).toBe("stale");
    expect(harden?.reasons).toEqual(["src/project.v changed"]);
  });
});

describe("the push confirmation", () => {
  // ADR 0002, Amendments, 2026-11-25: a public repository shows the commits' author email.
  const plan = {
    target: {
      repo: "octo/proj",
      remote: "origin",
      url: "https://github.com/octo/proj.git",
      branch: "main",
    },
    branch: "main",
    remoteBranch: "main",
    setUpstream: false,
    commits: ["abc1234 first"],
    stat: "",
    authors: ["octo@example.com"],
    argv: ["push", "origin", "main:main"],
    head: "abc1234",
  } as unknown as Parameters<typeof describePush>[0];
  it("names the author email when the repository is public, and not otherwise", () => {
    expect(describePush(plan, true)).toMatch(
      /\nAuthor email on these commits, which the public repository will show: octo@example\.com\.$/,
    );
    expect(describePush(plan, false)).not.toMatch(/Author email/);
  });
});
