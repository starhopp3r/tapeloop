// The guard extension as Pi drives it: tool_call gating for every rule, confirmation dialogs,
// fail-closed print and JSON modes, the --tapeloop-allow list, tamper restore, invariant reports,
// the domain prompt for all four templates, claim corrections and the child environment.
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { createEventBus, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import {
  detectProject,
  loadTemplates,
  projectStatus,
  recordLaunchEnv,
  recordStage,
  resetLaunchEnv,
} from "@tapeloop/shared";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { createdFixture, isolateGit, tempDir } from "../../shared/test/helpers.ts";
import { projectModel } from "../extensions/core/project.ts";
import { type Claim, findClaims } from "../extensions/guard/claims.ts";
import { ALLOW_FLAG, createGuard, EVIDENCE_MESSAGE } from "../extensions/guard/index.ts";
import {
  FIXED_SECTION,
  fixedPrompt,
  PINS_LINE,
  PROJECT_SECTION,
  SKILLS,
} from "../extensions/guard/prompt.ts";
import { readAliases, TAPELOOP_COMMANDS } from "../extensions/ui/aliases.ts";
import { flowView } from "../extensions/ui/flow.ts";
import { buildState, TEMPLATE_IDS, UI_STATES } from "./ui-states.ts";

const tmp = tempDir("tapeloop-pack-guard-");
let restoreGit: () => void;
beforeAll(() => {
  restoreGit = isolateGit(tmp.path);
});
afterAll(() => {
  restoreGit();
  tmp.cleanup();
});
afterEach(() => resetLaunchEnv());

const HOME = join(tmp.path, "home");
const TOOLS = join(HOME, ".tapeloop", "toolchain");
mkdirSync(TOOLS, { recursive: true });
const templates = loadTemplates();

type Handler = (event: unknown, ctx: unknown) => unknown;

interface Tool {
  name: string;
  execute: (
    id: string,
    params: unknown,
    signal: undefined,
    onUpdate: undefined,
    ctx: unknown,
  ) => Promise<{ content: { text?: string }[] }>;
}

function harness(flags: Record<string, string> = {}, subagent?: string, subagentLogDir?: string) {
  const events = createEventBus();
  const handlers = new Map<string, Handler[]>();
  const tools = new Map<string, Tool>();
  const pi = {
    events,
    on: (name: string, h: Handler) => handlers.set(name, [...(handlers.get(name) ?? []), h]),
    registerFlag: () => {},
    getFlag: (name: string) => flags[name],
    registerTool: (t: Tool) => tools.set(t.name, t),
    getSettings: () => ({}),
  } as unknown as ExtensionAPI;
  createGuard(pi, {
    templates,
    home: HOME,
    managedDirs: [TOOLS],
    scratchDirs: [],
    model: projectModel(events, { templates }),
    subagent,
    subagentLogDir,
  });
  const fire = async (name: string, event: unknown, ctx: unknown) => {
    let last: unknown;
    for (const h of handlers.get(name) ?? []) last = await h(event, ctx);
    return last;
  };
  return { fire, tools, events };
}

interface Ctx {
  cwd: string;
  mode: string;
  hasUI: boolean;
  ui: {
    confirm: (t: string, m: string) => Promise<boolean>;
    select: (t: string, options: string[]) => Promise<string | undefined>;
    notify: (m: string, l?: string) => void;
  };
  confirms: { title: string; message: string; options?: string[] }[];
  notes: string[];
}

/**
 * `answer` is the user's reply: true or false to a yes/no dialog; on the guard's three-way dialog
 * true picks "Allow", false "Block", and "run" the choice that allows it for the rest of the run.
 * Both kinds of dialog are recorded in `confirms`, the three-way one with its `options`.
 */
function ctxOf(
  cwd: string,
  mode: "tui" | "print" | "json" | "rpc",
  answer: boolean | "run" = false,
): Ctx {
  const confirms: Ctx["confirms"] = [];
  const notes: string[] = [];
  return {
    cwd,
    mode,
    hasUI: mode === "tui" || mode === "rpc",
    confirms,
    notes,
    ui: {
      confirm: async (title, message) => {
        confirms.push({ title, message });
        return answer === true;
      },
      select: async (title, options) => {
        const [head, ...rest] = title.split("\n\n");
        confirms.push({ title: head ?? "", message: rest.join("\n\n"), options });
        return answer === "run" ? options[1] : answer ? options[0] : options[2];
      },
      notify: (m) => notes.push(m),
    },
  };
}

let n = 0;
function project(id: string, fields: Record<string, string> = {}): string {
  return createdFixture(id, join(HOME, "work", String(++n)), fields);
}

let calls = 0;
const call = (toolName: string, input: Record<string, unknown>) => ({
  type: "tool_call",
  toolName,
  toolCallId: `call-${++calls}`,
  input,
});

type Result = { block: true; reason: string } | undefined;

describe("protected paths and evidence, through the edit, write and bash tools", () => {
  const cases: [string, string, Record<string, unknown>, string, "block" | "ask", string][] = [
    [
      "sky",
      "write",
      { path: ".tapeloop/state.json", content: "{}" },
      "evidence",
      "block",
      "Only TapeLoop's tools write",
    ],
    [
      "sky",
      "edit",
      { path: ".tapeloop/runs/x/run.json", edits: [{ oldText: "a", newText: "b" }] },
      "evidence",
      "block",
      "Only TapeLoop's tools write",
    ],
    [
      "gf",
      "bash",
      { command: "echo '{}' > .tapeloop/ci/viewer.json" },
      "evidence",
      "block",
      "Only TapeLoop's tools write",
    ],
    [
      "sky",
      "edit",
      {
        path: ".github/workflows/gds.yaml",
        edits: [{ oldText: "name: gds", newText: "name: gds2" }],
      },
      "workflows",
      "ask",
      "final check before submission",
    ],
    [
      "ihp",
      "write",
      { path: "tt/tt_tool.py", content: "x" },
      "tt-tools",
      "block",
      "tt-support-tools checkout",
    ],
    [
      "sky",
      "write",
      { path: "runs/wokwi/final/metrics.json", content: "{}" },
      "harden-output",
      "block",
      "A harden writes this",
    ],
    [
      "gf",
      "write",
      { path: "src/user_config.json", content: "{}" },
      "harden-output",
      "block",
      "A harden writes this",
    ],
    [
      "sky-analog",
      "write",
      { path: "src/user_config.tcl", content: "" },
      "harden-output",
      "block",
      "Tiny Tapeout's tools write this",
    ],
    [
      "sky",
      "write",
      { path: "test/results.xml", content: "<testsuites/>" },
      "test-output",
      "block",
      "A test run writes this",
    ],
    [
      "sky",
      "edit",
      {
        path: "src/config.json",
        edits: [{ oldText: '"FP_PDN_VPITCH": 38.87', newText: '"FP_PDN_VPITCH": 40' }],
      },
      "config-json",
      "ask",
      "DO NOT CHANGE ANYTHING BELOW THIS POINT",
    ],
    [
      "sky-analog",
      "write",
      { path: "def/tt_analog_1x2.def", content: "x" },
      "def-template",
      "block",
      "Do not change the pin sizes or positions",
    ],
    [
      "sky-analog",
      "write",
      { path: "mag/sub.mag", content: "magic\n<< metal5 >>\nrect 0 0 1 1\n<< end >>\n" },
      "metal5",
      "block",
      "metal 5 layer",
    ],
    [
      "sky-analog",
      "write",
      { path: "lef/tt_um_octocat_adder.lef", content: "x" },
      "analog-export",
      "ask",
      "Magic's export",
    ],
  ];

  it.each(cases)(
    "%s: %s %j is stopped by %s",
    async (id, tool, input, rule, decision, fragment) => {
      const dir = project(id);
      mkdirSync(join(dir, "test"), { recursive: true });
      const { fire } = harness();
      const ctx = ctxOf(dir, "tui", false);
      const result = (await fire("tool_call", call(tool, input), ctx)) as Result;
      expect(result?.block).toBe(true);
      expect(result?.reason).toContain(`[${rule}]`);
      expect(result?.reason).toContain(fragment);
      if (decision === "block") {
        expect(result?.reason.startsWith("TapeLoop guard blocked this.")).toBe(true);
        expect(ctx.confirms).toEqual([]);
      } else {
        expect(result?.reason.startsWith("TapeLoop guard: the user declined this.")).toBe(true);
        expect(ctx.confirms[0]?.message).toContain(fragment);
      }
    },
  );

  it("asks before moving a pin of the analog top cell, and lets other layout edits through", async () => {
    const dir = project("sky-analog", { topModule: "tt_um_tapeloop_analog" });
    mkdirSync(join(dir, "mag"));
    const mag = readFileSync(
      new URL(
        "../../shared/test/fixtures/analog/project/mag/tt_um_tapeloop_analog.mag",
        import.meta.url,
      ),
      "utf8",
    );
    writeFileSync(join(dir, "mag", "tt_um_tapeloop_analog.mag"), mag);
    const { fire } = harness();
    const ctx = ctxOf(dir, "tui", false);
    const move = {
      oldText: "flabel metal4 s 14383 22476 14413 22576",
      newText: "flabel metal4 s 14000 22476 14030 22576",
    };
    const moved = (await fire(
      "tool_call",
      call("edit", { path: "mag/tt_um_tapeloop_analog.mag", edits: [move] }),
      ctx,
    )) as Result;
    expect(moved?.reason).toContain("[analog-pins]");
    expect(moved?.reason).toContain("mag/tt_um_tapeloop_analog.mag: clk");
    const stamp = { oldText: "timestamp 1795477013", newText: "timestamp 1795477014" };
    expect(
      await fire(
        "tool_call",
        call("edit", { path: "mag/tt_um_tapeloop_analog.mag", edits: [stamp] }),
        ctx,
      ),
    ).toBeUndefined();
  });

  it("lets an ask through when the user agrees", async () => {
    const dir = project("sky");
    const { fire } = harness();
    const ctx = ctxOf(dir, "tui", true);
    expect(
      await fire("tool_call", call("bash", { command: "git push origin main" }), ctx),
    ).toBeUndefined();
    expect(ctx.confirms[0]).toMatchObject({ title: "TapeLoop guard: allow this?" });
    expect(ctx.confirms[0]?.message).toContain("git push origin main");
  });

  it("lets ordinary work through without asking", async () => {
    const dir = project("sky");
    const { fire } = harness();
    const ctx = ctxOf(dir, "tui", false);
    for (const c of ["ls src", "cd test && make -B", "git add -A", "rm -rf runs"]) {
      expect(await fire("tool_call", call("bash", { command: c }), ctx), c).toBeUndefined();
    }
    expect(
      await fire(
        "tool_call",
        call("write", { path: "src/adder.v", content: "module a; endmodule\n" }),
        ctx,
      ),
    ).toBeUndefined();
    expect(ctx.confirms).toEqual([]);
  });
});

describe("the git-commit gate", () => {
  /** A project that is a git repository with one commit, as `tapeloop new` leaves it. */
  function repo(): string {
    const dir = project("sky");
    for (const args of [
      ["init", "-q"],
      ["add", "-A"],
      ["commit", "-q", "-m", "init"],
    ])
      execFileSync("git", args, { cwd: dir, stdio: "pipe" });
    return dir;
  }

  it("asks before a commit, listing the files it would take and the message", async () => {
    const dir = repo();
    writeFileSync(join(dir, "docs", "spec.md"), "# Spec\n");
    const { fire } = harness();
    const ctx = ctxOf(dir, "tui", true);
    const command = "git add -A && git commit -m 'Build the PWM'";
    expect(await fire("tool_call", call("bash", { command }), ctx)).toBeUndefined();
    expect(ctx.confirms).toHaveLength(1);
    const message = ctx.confirms[0]?.message ?? "";
    expect(message).toContain(command);
    expect(message).toContain("Files to be committed (1):\n  A docs/spec.md");
    expect(message).toContain("Message: Build the PWM");
    expect(message).toContain("[git-commit]");
  });

  it("offers to allow commits for the rest of the run, which ends with the run", async () => {
    const dir = repo();
    const { fire } = harness();
    const ctx = ctxOf(dir, "tui", "run");
    const commit = (m: string) => call("bash", { command: `git commit --allow-empty -m '${m}'` });
    await fire("agent_start", {}, ctx);
    expect(await fire("tool_call", commit("one"), ctx)).toBeUndefined();
    expect(ctx.confirms).toHaveLength(1);
    expect(ctx.confirms[0]?.options).toEqual([
      "Allow",
      "Allow commits for the rest of this run",
      "Block",
    ]);
    // The rest of the run: no second dialog, and the user is told.
    expect(await fire("tool_call", commit("two"), ctx)).toBeUndefined();
    expect(ctx.confirms).toHaveLength(1);
    expect(ctx.notes.join(" ")).toContain("allowed for the rest of this run (git-commit)");
    // It never covers a push: that still gets its own yes/no dialog.
    await fire("tool_call", call("bash", { command: "git push origin main" }), ctx);
    expect(ctx.confirms).toHaveLength(2);
    expect(ctx.confirms[1]?.options).toBeUndefined();
    expect(ctx.confirms[1]?.message).toContain("[git-push]");
    // The next run asks again.
    await fire("agent_settled", { aborted: false }, ctx);
    await fire("agent_start", {}, ctx);
    await fire("tool_call", commit("three"), ctx);
    expect(ctx.confirms).toHaveLength(3);
  });

  it("offers the third choice for GitHub writes, and only when one kind of action is asked", async () => {
    const dir = repo();
    const { fire } = harness();
    const ctx = ctxOf(dir, "rpc", true);
    await fire("tool_call", call("bash", { command: "gh issue comment 3 --body ok" }), ctx);
    expect(ctx.confirms[0]?.options?.[1]).toBe("Allow GitHub writes for the rest of this run");
    // A visibility change is never covered, even after GitHub writes were allowed for the run.
    const scoped = ctxOf(dir, "rpc", "run");
    await fire("tool_call", call("bash", { command: "gh issue comment 4 --body ok" }), scoped);
    await fire("tool_call", call("bash", { command: "gh issue comment 5 --body ok" }), scoped);
    expect(scoped.confirms).toHaveLength(1);
    await fire(
      "tool_call",
      call("bash", {
        command: "gh repo edit --visibility public --accept-visibility-change-consequences",
      }),
      scoped,
    );
    expect(scoped.confirms).toHaveLength(2);
    expect(scoped.confirms[1]?.options).toBeUndefined();
    // A commit and a push in one command: a yes/no dialog, no third choice.
    await fire(
      "tool_call",
      call("bash", { command: "git commit --allow-empty -m x && git push" }),
      ctx,
    );
    expect(ctx.confirms[1]?.options).toBeUndefined();
  });

  it("blocks the commit when the user declines", async () => {
    const dir = repo();
    const { fire } = harness();
    const r = (await fire(
      "tool_call",
      call("bash", { command: "git commit -am x" }),
      ctxOf(dir, "tui", false),
    )) as Result;
    expect(r?.reason).toContain("TapeLoop guard: the user declined this.");
  });

  it("fails closed in JSON mode, with the files in the reason, unless git-commit is allowed", async () => {
    const dir = repo();
    writeFileSync(join(dir, "docs", "spec.md"), "# Spec\n");
    const command = "git add docs/spec.md && git commit -m spec";
    const blocked = (await fire0(command, ctxOf(dir, "json"))) as Result;
    expect(blocked?.reason).toContain("has no one to ask");
    expect(blocked?.reason).toContain("A docs/spec.md");
    expect(blocked?.reason).toContain("--tapeloop-allow git-commit");

    const { fire } = harness({ "tapeloop-allow": "git-commit" });
    const writes: string[] = [];
    const write = process.stderr.write.bind(process.stderr);
    process.stderr.write = ((chunk: string) => {
      writes.push(String(chunk));
      return true;
    }) as typeof process.stderr.write;
    try {
      expect(
        await fire("tool_call", call("bash", { command }), ctxOf(dir, "json")),
      ).toBeUndefined();
    } finally {
      process.stderr.write = write;
    }
    expect(writes.join("")).toContain("allowed by --tapeloop-allow (git-commit)");
  });

  async function fire0(command: string, ctx: Ctx) {
    const { fire } = harness();
    return fire("tool_call", call("bash", { command }), ctx);
  }
});

describe("the command gate, through the bash tool", () => {
  const cases: [string, string, string][] = [
    ["git push", "git-push", "TapeLoop never pushes without your confirmation"],
    ["git push --force origin main", "git-force-push", "overwrite or delete commits on the remote"],
    ["git rebase -i HEAD~2", "git-history", "rewrites git history"],
    ["git clean -fd", "git-clean", "deletes untracked files"],
    ["gh workflow run gds.yaml", "gh-write", "can change GitHub"],
    ["gh run rerun 1", "gh-write", "can change GitHub"],
    ["gh repo edit --enable-issues", "gh-write", "can change GitHub"],
    ["gh api -X POST repos/o/r/pages -f build_type=workflow", "gh-write", "writes to GitHub"],
    ["rm -rf ~/Documents", "delete-outside", "outside the project"],
    ["echo x >> ~/.zshrc", "write-outside", "outside the project"],
    ["sudo rm -rf /opt/x", "sudo", "runs the command as root"],
    ["brew install magic", "package-install", "installs or removes software"],
    ["docker image prune -a", "docker-delete", "deletes Docker images"],
  ];

  it.each(cases)("%s: asks (%s), and fails closed in print mode", async (command, id, fragment) => {
    const dir = project("sky");
    const { fire } = harness();
    const tui = ctxOf(dir, "tui", false);
    const declined = (await fire("tool_call", call("bash", { command }), tui)) as Result;
    expect(declined?.reason).toContain(`[${id}]`);
    expect(declined?.reason).toContain(fragment);
    expect(tui.confirms).toHaveLength(1);

    const print = ctxOf(dir, "print");
    const blocked = (await fire("tool_call", call("bash", { command }), print)) as Result;
    expect(blocked?.block).toBe(true);
    expect(blocked?.reason).toContain("this run (print mode) has no one to ask");
    expect(blocked?.reason).toContain(fragment);
    expect(blocked?.reason).toContain(`--${ALLOW_FLAG} ${id}`);
  });
});

describe("non-interactive modes and the allow-list", () => {
  it("blocks every ask in JSON mode too, and never opens a dialog", async () => {
    const dir = project("gf");
    const { fire } = harness();
    const json = ctxOf(dir, "json");
    const r = (await fire(
      "tool_call",
      call("edit", {
        path: ".github/workflows/test.yaml",
        edits: [{ oldText: "name: test", newText: "name: t" }],
      }),
      json,
    )) as Result;
    expect(r?.reason).toContain("this run (json mode) has no one to ask");
    expect(json.confirms).toEqual([]);
  });

  it("permits exactly the named actions for the run", async () => {
    const dir = project("sky");
    const { fire } = harness({ [ALLOW_FLAG]: "git-push" });
    const print = ctxOf(dir, "print");
    const writes: string[] = [];
    const write = process.stderr.write.bind(process.stderr);
    process.stderr.write = ((chunk: string) => {
      writes.push(String(chunk));
      return true;
    }) as typeof process.stderr.write;
    try {
      expect(
        await fire("tool_call", call("bash", { command: "git push -u origin HEAD" }), print),
      ).toBeUndefined();
    } finally {
      process.stderr.write = write;
    }
    expect(writes.join("")).toContain(
      "allowed by --tapeloop-allow (git-push): git push -u origin HEAD",
    );
    const force = (await fire(
      "tool_call",
      call("bash", { command: "git push --force" }),
      print,
    )) as Result;
    expect(force?.reason).toContain("[git-force-push]");
    const both = (await fire(
      "tool_call",
      call("bash", { command: "git push && gh workflow run gds.yaml" }),
      print,
    )) as Result;
    expect(both?.reason).toContain("[gh-write]");
  });

  it("never allows what is blocked outright", async () => {
    const dir = project("sky");
    const { fire } = harness({ [ALLOW_FLAG]: "git-push" });
    const r = (await fire(
      "tool_call",
      call("write", { path: ".tapeloop/state.json", content: "{}" }),
      ctxOf(dir, "print"),
    )) as Result;
    expect(r?.reason).toContain("[evidence]");
  });

  it("allows nothing when the list has a mistake, and says why", async () => {
    const dir = project("sky");
    const { fire } = harness({ [ALLOW_FLAG]: "git-push,evidence" });
    const r = (await fire(
      "tool_call",
      call("bash", { command: "git push" }),
      ctxOf(dir, "print"),
    )) as Result;
    expect(r?.reason).toContain(
      'The --tapeloop-allow value was refused: "evidence" is blocked outright and cannot be allowed.',
    );
  });

  it("has nothing allowed by default", async () => {
    const dir = project("sky");
    const { fire } = harness();
    const r = (await fire(
      "tool_call",
      call("bash", { command: "git push" }),
      ctxOf(dir, "print"),
    )) as Result;
    expect(r?.block).toBe(true);
  });
});

describe("tamper detection", () => {
  it("puts state.json back when a shell command changes it, and says so", async () => {
    const dir = project("sky");
    const id = detectProject(dir, templates);
    recordStage(id, "rtl-test", "local", { passed: false, summary: "1 of 2 tests failed" });
    const before = readFileSync(join(dir, ".tapeloop", "state.json"), "utf8");
    const { fire } = harness();
    const ctx = ctxOf(dir, "tui", true);
    // A command the gate cannot read as a write: python editing the file.
    const ev = call("bash", { command: "python3 forge.py" });
    expect(await fire("tool_call", ev, ctx)).toBeUndefined();
    writeFileSync(join(dir, ".tapeloop", "state.json"), before.replace('"failed"', '"passed"'));
    const result = (await fire(
      "tool_result",
      { ...ev, type: "tool_result", content: [{ type: "text", text: "ok" }], isError: false },
      ctx,
    )) as { content: { text: string }[] };
    expect(readFileSync(join(dir, ".tapeloop", "state.json"), "utf8")).toBe(before);
    expect(result.content.at(-1)?.text).toContain(
      "this command changed .tapeloop/state.json, which only TapeLoop's tools may write. TapeLoop put its last copy back",
    );
    expect(ctx.notes.join(" ")).toContain("TapeLoop restored it");
  });

  it("in a sub-agent, ignores the parent appending to this run's log directory during a command", async () => {
    const dir = project("sky");
    const logs = join(dir, ".tapeloop", "runs", "20261125-120000-001-subagents");
    mkdirSync(logs, { recursive: true });
    writeFileSync(join(logs, "1-reviewer.jsonl"), "{}\n");
    const { fire } = harness({}, "reviewer", logs);
    const ctx = ctxOf(dir, "json");
    const ev = call("bash", { command: "git status --short" });
    await fire("tool_call", ev, ctx);
    appendFileSync(join(logs, "1-reviewer.jsonl"), '{"type":"turn_start"}\n');
    const r = (await fire(
      "tool_result",
      { ...ev, type: "tool_result", content: [{ type: "text", text: "" }], isError: false },
      ctx,
    )) as { content: { text: string }[] } | undefined;
    expect(JSON.stringify(r?.content ?? [])).not.toContain("changed files in .tapeloop/runs/");
  });

  it("in a sub-agent, still reports a change to another folder with a matching name", async () => {
    const dir = project("sky");
    const runs = join(dir, ".tapeloop", "runs");
    const mine = join(runs, "20261125-120000-001-subagents");
    const other = join(runs, "20261124-090000-002-subagents");
    mkdirSync(mine, { recursive: true });
    mkdirSync(other, { recursive: true });
    writeFileSync(join(other, "1-implementer.jsonl"), "{}\n");
    const { fire } = harness({}, "reviewer", mine);
    const ctx = ctxOf(dir, "json");
    const ev = call("bash", { command: "python3 tidy.py" });
    await fire("tool_call", ev, ctx);
    appendFileSync(join(other, "1-implementer.jsonl"), "x\n");
    const r = (await fire(
      "tool_result",
      { ...ev, type: "tool_result", content: [{ type: "text", text: "" }], isError: false },
      ctx,
    )) as { content: { text: string }[] };
    expect(r.content.at(-1)?.text).toContain("changed files in .tapeloop/runs/ or .tapeloop/ci/");
  });

  it("in a sub-agent with no log directory named, watches every folder", async () => {
    const dir = project("sky");
    const logs = join(dir, ".tapeloop", "runs", "20261125-120000-001-subagents");
    mkdirSync(logs, { recursive: true });
    writeFileSync(join(logs, "1-reviewer.jsonl"), "{}\n");
    const { fire } = harness({}, "reviewer");
    const ctx = ctxOf(dir, "json");
    const ev = call("bash", { command: "python3 tidy.py" });
    await fire("tool_call", ev, ctx);
    appendFileSync(join(logs, "1-reviewer.jsonl"), "x\n");
    const r = (await fire(
      "tool_result",
      { ...ev, type: "tool_result", content: [{ type: "text", text: "" }], isError: false },
      ctx,
    )) as { content: { text: string }[] };
    expect(r.content.at(-1)?.text).toContain("changed files in .tapeloop/runs/ or .tapeloop/ci/");
  });

  it("still reports a command that changes the sub-agents' logs in a session", async () => {
    const dir = project("sky");
    const logs = join(dir, ".tapeloop", "runs", "20261125-120000-001-subagents");
    mkdirSync(logs, { recursive: true });
    writeFileSync(join(logs, "1-reviewer.jsonl"), "{}\n");
    const { fire } = harness();
    const ctx = ctxOf(dir, "tui", true);
    const ev = call("bash", { command: "python3 tidy.py" });
    await fire("tool_call", ev, ctx);
    appendFileSync(join(logs, "1-reviewer.jsonl"), "x\n");
    const r = (await fire(
      "tool_result",
      { ...ev, type: "tool_result", content: [{ type: "text", text: "" }], isError: false },
      ctx,
    )) as { content: { text: string }[] };
    expect(r.content.at(-1)?.text).toContain("changed files in .tapeloop/runs/ or .tapeloop/ci/");
  });

  it("leaves state.json alone when TapeLoop's own tools record during the command", async () => {
    const dir = project("sky");
    const { fire, events } = harness();
    const ctx = ctxOf(dir, "tui", true);
    const ev = call("bash", { command: "sleep 1" });
    await fire("tool_call", ev, ctx);
    projectModel(events, { templates }).recordStage(dir, "rtl-test", "local", {
      passed: true,
      summary: "2 passed",
    });
    const after = readFileSync(join(dir, ".tapeloop", "state.json"), "utf8");
    await fire("tool_result", { ...ev, type: "tool_result", content: [], isError: false }, ctx);
    expect(readFileSync(join(dir, ".tapeloop", "state.json"), "utf8")).toBe(after);
  });
});

describe("invariants after an edit", () => {
  it("reports that they hold after an edit to src/", async () => {
    const dir = project("sky");
    const { fire } = harness();
    const ctx = ctxOf(dir, "tui");
    const ev = {
      type: "tool_result",
      toolName: "edit",
      toolCallId: "e1",
      input: { path: "src/project.v" },
      content: [{ type: "text", text: "Edited" }],
      isError: false,
    };
    const r = (await fire("tool_result", ev, ctx)) as { content: { text: string }[] };
    expect(r.content.at(-1)?.text).toBe(
      "TapeLoop checks after this edit: top module, source_files and ports OK (tt_um_octocat_adder, 1 source file).",
    );
  });

  it("lists what broke after a shell command changes the design", async () => {
    const dir = project("gf");
    const { fire } = harness();
    const ctx = ctxOf(dir, "tui");
    const ev = call("bash", { command: "python3 rename.py" });
    await fire("tool_call", ev, ctx);
    const v = join(dir, "src", "project.v");
    writeFileSync(
      v,
      readFileSync(v, "utf8").replace("input  wire       clk", "input  wire       clock"),
    );
    const r = (await fire(
      "tool_result",
      { ...ev, type: "tool_result", content: [], isError: false },
      ctx,
    )) as { content: { text: string }[] };
    expect(r.content.at(-1)?.text).toBe(
      [
        "TapeLoop checks after this edit:",
        "- error: Module tt_um_octocat_adder has no port clk.",
        "- error: Module tt_um_octocat_adder has port clock, which is not in Tiny Tapeout's fixed port list.",
      ].join("\n"),
    );
  });

  it("reports missing pin names once a session, not after every edit (ADR 0003, Amendments, 2026-11-27)", async () => {
    const dir = createdFixture("sky", join(HOME, "work", String(++n)), { pins: {} });
    const { fire } = harness();
    const ctx = ctxOf(dir, "tui");
    const edit = (id: string) => ({
      type: "tool_result",
      toolName: "edit",
      toolCallId: id,
      input: { path: "src/project.v" },
      content: [],
      isError: false,
    });
    const said = async (id: string) =>
      ((await fire("tool_result", edit(id), ctx)) as { content: { text: string }[] }).content.at(-1)
        ?.text;
    expect(await said("p1")).toBe(
      [
        "TapeLoop checks after this edit:",
        "- error: info.yaml: Pins not named yet: ask TapeLoop to plan them, or name them in /pins.",
      ].join("\n"),
    );
    const quiet =
      "TapeLoop checks after this edit: top module, source_files and ports OK (tt_um_octocat_adder, 1 source file).";
    expect(await said("p2")).toBe(quiet);
    expect(await said("p3")).toBe(quiet);
    // A new session says it once more.
    await fire("session_start", { type: "session_start", reason: "startup" }, ctx);
    expect(await said("p4")).toContain("Pins not named yet");
    expect(await said("p5")).toBe(quiet);
  });

  it("says nothing after edits elsewhere", async () => {
    const dir = project("sky");
    const { fire } = harness();
    const ev = {
      type: "tool_result",
      toolName: "write",
      toolCallId: "w1",
      input: { path: "docs/info.md" },
      content: [],
      isError: false,
    };
    expect(await fire("tool_result", ev, ctxOf(dir, "tui"))).toBeUndefined();
  });
});

describe("domain prompt", () => {
  const words = (s: string) => s.split(/\s+/).filter(Boolean).length;

  it("keeps the fixed part under 600 words, skills included", () => {
    expect(words(fixedPrompt())).toBeLessThan(600);
    expect(words(SKILLS.join(" "))).toBeLessThanOrEqual(100);
    expect(fixedPrompt([])).toContain("## Skills\nNone yet.");
    expect(fixedPrompt()).toContain(`## Skills\n- ${SKILLS[0]}`);
  });

  it("names the main flow in order and points to /ask-tapeloop, with commands that exist", () => {
    const text = SKILLS.join("\n");
    const commands = [...text.matchAll(/(?:^|[\s,(])\/([a-z][a-z0-9-]+)/g)].map((m) => m[1]);
    expect(commands).toEqual([
      "setup-tapeloop",
      "grill-with-docs",
      "to-spec",
      "to-tickets",
      "implement",
      "ship",
      "retro",
      "ask-tapeloop",
    ]);
    const known = [...TAPELOOP_COMMANDS, ...readAliases().aliases.map((a) => a.command)];
    for (const c of commands) expect(known, c).toContain(c);
  });

  it("names the tt_ tools, the order of work and that the user submits", () => {
    const p = fixedPrompt();
    for (const tool of [
      "tt_status",
      "tt_test",
      "tt_gl_test",
      "tt_harden",
      "tt_docs_check",
      "tt_analog_drc",
      "tt_ci_status",
    ]) {
      expect(p).toContain(tool);
    }
    expect(p).toContain("Test evidence comes before a harden");
    expect(p).toContain("TapeLoop never submits a design");
  });

  it("keeps clock_hz apart from the timing target, asks before commits and names the process", () => {
    const p = fixedPrompt();
    expect(p).toContain("The harden's timing target is CLOCK_PERIOD in src/config.json");
    expect(p).toContain("clock_hz in info.yaml is a separate value, the run clock");
    expect(p).toContain("Nothing is committed or pushed without the user's yes");
    expect(p).toContain("Write agreed values exactly as agreed");
    expect(SKILLS.join("\n")).toMatch(/light \(default\) or full.*docs\/agents\/tapeloop\.md/);
  });

  it("keeps general synthesis practice apart from the templates' rules", () => {
    const p = fixedPrompt();
    const fromTemplates = p.indexOf("From the templates:");
    const general = p.indexOf("General synthesis practice, not Tiny Tapeout rules:");
    expect(fromTemplates).toBeGreaterThan(0);
    expect(general).toBeGreaterThan(fromTemplates);
    expect(p.slice(fromTemplates, general)).not.toMatch(/latch|nonblocking|initial/);
    expect(p.slice(general)).toMatch(/latches/);
  });

  async function sections(dir: string) {
    const { fire } = harness();
    const s: Record<string, string> = {};
    await fire(
      "before_agent_start",
      {
        type: "before_agent_start",
        messageType: "user",
        prompt: "hi",
        systemPromptOptions: { sections: s },
      },
      ctxOf(dir, "tui"),
    );
    return s;
  }

  it("says there is no project outside one and points to /new-project", async () => {
    const dir = join(HOME, "empty");
    mkdirSync(dir, { recursive: true });
    const s = await sections(dir);
    expect(s[FIXED_SECTION]).toBe(fixedPrompt());
    expect(s[PROJECT_SECTION]).toContain(`No Tiny Tapeout project in ${dir}.`);
    expect(s[PROJECT_SECTION]).toContain("/new-project");
  });

  describe.each(TEMPLATE_IDS)("per-turn part for %s", (templateId) => {
    it.each(UI_STATES.filter((s) => s !== "outside"))(
      "matches the flow state when %s",
      async (state) => {
        const dir = buildState(templateId, state, join(tmp.path, "states"));
        const view = flowView(projectStatus(detectProject(dir, templates)));
        const text = (await sections(dir))[PROJECT_SECTION] as string;
        expect(text).toContain(
          `Template: ${templateId} (${view.kind}), PDK ${view.pdk}, ${view.tiles} tiles.`,
        );
        expect(text).toContain(`top module ${view.topModule}`);
        expect(text).toContain(`Progress: ${view.passed} of ${view.total} stages passed.`);
        if (view.next)
          expect(text).toContain(
            `Current stage: ${view.next.id} (${view.next.label}), ${view.next.status.replace("-", " ")}.`,
          );
        for (const s of view.stages.filter((x) => x.status === "failed"))
          expect(text).toMatch(new RegExp(`Failed: .*\\b${s.id}\\b`));
        for (const s of view.stages.filter((x) => x.status === "stale"))
          expect(text).toMatch(new RegExp(`Stale: .*\\b${s.id}\\b`));
        if (view.stages.some((x) => x.disagreement))
          expect(text).toContain("Local and CI disagree:");
        if (view.ready) expect(text).toContain("Ready to submit");
        else for (const b of view.blockers) expect(text).toContain(b.message);
        // Pins planned later: a few words, only while none is named.
        if (state === "pins-later") expect(text).toContain(PINS_LINE);
        else expect(text).not.toContain(PINS_LINE);
      },
    );
  });
});

describe("evidence check on claims", () => {
  // The live check's false positive (2026-11-24): a next-step instruction read as a claim.
  const LIVE_CHECK_SENTENCE =
    "Push the final revision and verify that Tiny Tapeout CI passes, including precheck and the viewer.";
  const LIVE_CHECK_REPLY = [
    "The design is in good shape locally.",
    "",
    "Next steps:",
    "1. Fill in docs/info.md.",
    `2. ${LIVE_CHECK_SENTENCE}`,
    "3. Submit on Tiny Tapeout's website.",
  ].join("\n");

  const DIGITAL = [
    "info",
    "spec",
    "rtl",
    "rtl-test",
    "harden",
    "gl-test",
    "docs",
    "precheck",
    "viewer",
  ];
  const ANALOG = [
    "info",
    "spec",
    "schematic",
    "simulation",
    "layout",
    "drc",
    "lvs",
    "post-layout-sim",
    "export",
    "docs",
    "precheck",
    "viewer",
  ];

  const MUST_NOT_FIRE = [
    LIVE_CHECK_SENTENCE,
    LIVE_CHECK_REPLY,
    "Next steps:\n1. Run tt_test and make sure the RTL tests pass.\n2. Harden the design and check that DRC is clean.",
    "Remaining:\n- precheck passes in CI\n- the viewer job passes",
    "Once the harden passes, run the gate-level test.",
    "If the RTL tests pass, I'll harden the design.",
    "The harden should pass now that the clock period is relaxed.",
    "The RTL tests have not passed yet.",
    "The harden hasn't passed.",
    "Precheck never passed on this commit.",
    "Did the precheck pass?",
    "Re-run the harden and confirm timing is met.",
    "We need the viewer job to pass before submitting.",
    "After CI passes, the design is ready to submit.",
    "Wait for precheck and the viewer to pass.",
    "Make sure the gate-level tests pass before you push.",
    "Then check that the viewer passes.",
    "To submit, every stage must pass, including the docs check.",
    "Harden the design, then verify the slack is positive.",
    "Expect utilisation around 45% once hardened.",
    "The tests failed with 2 errors.",
    "Precheck runs only in CI.",
    "When CI passes, precheck and the viewer will be green.",
    "You can push now and watch precheck and the viewer pass.",
    'The docs say "the RTL tests passed" only after tt_test records it.',
  ];

  const MUST_FIRE: [string, string, Claim["certainty"]][] = [
    ["The RTL tests passed.", "rtl-test", "definite"],
    ["I fixed the adder, and the RTL tests now pass.", "rtl-test", "definite"],
    ["✅ RTL tests: 3/3 passed", "rtl-test", "definite"],
    ["The harden succeeded.", "harden", "definite"],
    ["Precheck passed in CI.", "precheck", "definite"],
    ["Precheck and the viewer both passed.", "viewer", "definite"],
    ["The gate-level tests have passed.", "gl-test", "definite"],
    ["Worst setup slack is 2.31 ns and utilisation is 42%.", "harden", "definite"],
    ["Timing is met with positive slack.", "harden", "definite"],
    ["The design is ready to submit.", "submit", "definite"],
    ["The RTL tests pass.", "rtl-test", "borderline"],
  ];

  const ANALOG_FIRE: [string, string][] = [
    ["DRC is clean.", "drc"],
    ["LVS passed with no errors.", "lvs"],
    ["The post-layout simulation passed.", "post-layout-sim"],
  ];

  it.each(MUST_NOT_FIRE)("stays silent on %j", (text) => {
    expect(findClaims(text, DIGITAL)).toEqual([]);
    expect(findClaims(text, ANALOG)).toEqual([]);
  });

  it.each(MUST_FIRE)("finds the claim in %j", (text, stage, certainty) => {
    expect(findClaims(text, DIGITAL)).toContainEqual(expect.objectContaining({ stage, certainty }));
  });

  it.each(ANALOG_FIRE)("finds the analog claim in %j", (text, stage) => {
    expect(findClaims(text, ANALOG)).toContainEqual(
      expect.objectContaining({ stage, certainty: "definite" }),
    );
  });

  it("does not read the stage after the verb as a subject", () => {
    expect(
      findClaims("The RTL tests passed, including the testbench for precheck.", DIGITAL).map(
        (c) => c.stage,
      ),
    ).toEqual(["rtl-test"]);
  });

  async function reply(dir: string, text: string) {
    const { fire } = harness();
    const ctx = ctxOf(dir, "tui");
    await fire(
      "before_agent_start",
      { messageType: "user", systemPromptOptions: { sections: {} } },
      ctx,
    );
    await fire(
      "message_end",
      { message: { role: "assistant", content: [{ type: "text", text }] } },
      ctx,
    );
    return (await fire("agent_before_settle", { entries: [], continue: false }, ctx)) as
      | { entries: { customType: string; content: string; display: boolean }[]; continue: boolean }
      | undefined;
  }

  it("is silent on the live check's reply (regression)", async () => {
    const dir = project("sky");
    expect(await reply(dir, LIVE_CHECK_REPLY)).toBeUndefined();
    expect(await reply(dir, LIVE_CHECK_SENTENCE)).toBeUndefined();
  });

  it("corrects a definite claim and asks the model to correct itself", async () => {
    const dir = project("sky");
    const r = await reply(dir, "I fixed the adder. The RTL tests pass and the harden succeeded.");
    expect(r?.continue).toBe(true);
    expect(r?.entries[0]).toMatchObject({ customType: EVIDENCE_MESSAGE, display: true });
    expect(r?.entries[0]?.content).toContain(
      "TapeLoop evidence check: the last reply claims more than the flow state shows.",
    );
    expect(r?.entries[0]?.content).toContain("The rtl-test stage (RTL simulation) has no result");
    expect(r?.entries[0]?.content).toContain("The harden stage (Harden to GDS) has no result");
  });

  it("shows a borderline claim to the user without forcing another turn", async () => {
    const dir = project("sky");
    const r = await reply(dir, "The RTL tests pass.");
    expect(r?.continue).toBe(false);
    expect(r?.entries[0]).toMatchObject({ customType: EVIDENCE_MESSAGE, display: true });
    expect(r?.entries[0]?.content).toContain(
      "TapeLoop evidence note: the flow state does not show this as passed.",
    );
    expect(r?.entries[0]?.content).not.toContain("Correct this");
  });

  it("corrects a timing claim without a passing harden, and a readiness claim", async () => {
    const dir = project("gf");
    const r = await reply(
      dir,
      "Timing is met with positive slack.\n\nThe design is ready to submit.",
    );
    expect(r?.continue).toBe(true);
    expect(r?.entries[0]?.content).toContain(
      "No passing harden on the current inputs backs a claim about timing or area",
    );
    expect(r?.entries[0]?.content).toContain("Not ready to submit:");
  });

  it("says nothing when the evidence backs the claim, or the reply makes none", async () => {
    const dir = project("sky");
    recordStage(detectProject(dir, templates), "rtl-test", "local", {
      passed: true,
      summary: "2 passed",
    });
    expect(await reply(dir, "The RTL tests passed.")).toBeUndefined();
    expect(await reply(dir, "The harden has not run yet; I will run it next.")).toBeUndefined();
  });

  it("corrects a claim about a failed stage", async () => {
    const dir = project("sky-analog");
    recordStage(detectProject(dir, templates), "drc", "local", {
      passed: false,
      summary: "3 DRC errors",
    });
    const r = await reply(dir, "DRC is clean.");
    expect(r?.entries[0]?.content).toContain("The drc stage (DRC) failed");
  });
});

describe("child environment", () => {
  it("keeps Pi's own bash tool when the launcher recorded nothing", () => {
    expect(harness().tools.has("bash")).toBe(false);
  });

  it("gives the agent's shell the user's own PI_SKIP_VERSION_CHECK", async () => {
    const saved = { t: process.env.PI_TELEMETRY, s: process.env.PI_SKIP_VERSION_CHECK };
    recordLaunchEnv({});
    process.env.PI_TELEMETRY = "1";
    process.env.PI_SKIP_VERSION_CHECK = "1";
    try {
      const bash = harness().tools.get("bash");
      expect(bash).toBeDefined();
      const ctx = {
        cwd: tmp.path,
        sessionManager: { getSessionId: () => "s", getSessionFile: () => undefined },
        model: undefined,
      };
      const r = await bash?.execute(
        "b1",
        // biome-ignore lint/suspicious/noTemplateCurlyInString: shell parameter expansion
        { command: 'printf "%s/%s" "${PI_TELEMETRY-unset}" "${PI_SKIP_VERSION_CHECK-unset}"' },
        undefined,
        undefined,
        ctx,
      );
      // The launcher's PI_SKIP_VERSION_CHECK is taken out; PI_TELEMETRY, not the launcher's, stays.
      expect(r?.content[0]?.text).toBe("1/unset");
    } finally {
      process.env.PI_TELEMETRY = saved.t;
      process.env.PI_SKIP_VERSION_CHECK = saved.s;
      if (saved.t === undefined) delete process.env.PI_TELEMETRY;
      if (saved.s === undefined) delete process.env.PI_SKIP_VERSION_CHECK;
    }
  });
});

describe("sub-agent mode (ADR 0009)", () => {
  /** A main project with tt/, and a sub-agent working copy under .tapeloop/worktrees/ linking it. */
  function worktree() {
    const main = project("sky");
    mkdirSync(join(main, "tt"), { recursive: true });
    writeFileSync(join(main, "tt", "tt_tool.py"), "# tool\n");
    const wt = createdFixture("sky", join(main, ".tapeloop", "worktrees", `run-${++n}`));
    symlinkSync(join(main, "tt"), join(wt, "tt"));
    return { main, wt };
  }
  const json = (cwd: string) => ctxOf(cwd, "json");

  it("blocks a sub-agent's edit to tt/ through the link, naming the main project's rule", async () => {
    const { wt } = worktree();
    const g = harness({}, "implementer");
    for (const [tool, input] of [
      ["write", { path: "tt/tt_tool.py", content: "x" }],
      ["write", { path: "tt/new.py", content: "x" }],
      ["edit", { path: "tt/tt_tool.py", oldText: "# tool", newText: "# changed" }],
      ["bash", { command: "echo x >> tt/tt_tool.py" }],
    ] as const) {
      const r = (await g.fire("tool_call", call(tool, input), json(wt))) as Result;
      expect(r?.block, `${tool} ${JSON.stringify(input)}`).toBe(true);
      expect(r?.reason).toContain("[working-copy]");
      expect(r?.reason).toContain("[tt-tools]");
    }
  });

  it("blocks the main session's edit to a worktree's linked tt/ as the protected checkout", async () => {
    const { main, wt } = worktree();
    const g = harness();
    const r = (await g.fire(
      "tool_call",
      call("write", { path: join(relative(main, wt), "tt", "tt_tool.py"), content: "x" }),
      ctxOf(main, "tui", true),
    )) as Result;
    expect(r?.block).toBe(true);
    expect(r?.reason).toContain("[tt-tools]");
  });

  it("lets an implementer edit its own working copy", async () => {
    const { wt } = worktree();
    const g = harness({}, "implementer");
    expect(
      await g.fire("tool_call", call("write", { path: "src/new.v", content: "x" }), json(wt)),
    ).toBeUndefined();
    expect(
      await g.fire("tool_call", call("bash", { command: "echo x > test/notes.txt" }), json(wt)),
    ).toBeUndefined();
  });

  it("blocks the tools only the parent runs", async () => {
    const { wt } = worktree();
    const g = harness({}, "implementer");
    for (const t of [
      "tt_harden",
      "tt_gl_test",
      "tt_synth",
      "tt_render",
      "tt_view",
      "tt_ci_watch",
      "subagent",
    ]) {
      const r = (await g.fire("tool_call", call(t, {}), json(wt))) as Result;
      expect(r?.block, t).toBe(true);
      expect(r?.reason).toContain("Only the parent session hardens");
    }
    for (const t of ["tt_test", "tt_lint", "tt_status"]) {
      expect(await g.fire("tool_call", call(t, {}), json(wt)), t).toBeUndefined();
    }
  });

  it("grants an implementer commits when the parent allows them, and nothing else", async () => {
    const { wt } = worktree();
    const g = harness({ [ALLOW_FLAG]: "git-commit,git-push" }, "implementer");
    expect(
      await g.fire("tool_call", call("bash", { command: "git commit -m 'Add x'" }), json(wt)),
    ).toBeUndefined();
    const push = (await g.fire(
      "tool_call",
      call("bash", { command: "git push" }),
      json(wt),
    )) as Result;
    expect(push?.block).toBe(true);
  });

  it("blocks every project write of a read-only role, and lets it read", async () => {
    const dir = project("sky");
    const g = harness({ [ALLOW_FLAG]: "git-commit" }, "reviewer");
    for (const [tool, input] of [
      ["write", { path: "src/new.v", content: "x" }],
      ["edit", { path: "src/project.v", oldText: "module", newText: "module" }],
      ["bash", { command: "sed -i.bak 's/a/b/' src/project.v" }],
      ["bash", { command: "echo x > notes.md" }],
      ["bash", { command: "rm docs/info.md" }],
      ["bash", { command: "git stash" }],
      ["bash", { command: "git checkout -- src/project.v" }],
      ["bash", { command: "git commit -m x" }],
    ] as const) {
      const r = (await g.fire("tool_call", call(tool, input), json(dir))) as Result;
      expect(r?.block, `${tool} ${JSON.stringify(input)}`).toBe(true);
    }
    for (const command of [
      "git diff HEAD~1",
      "git log --oneline",
      "git status",
      "git branch",
      "cat src/project.v",
      "grep -n reg src/*.v",
    ]) {
      expect(
        await g.fire("tool_call", call("bash", { command }), json(dir)),
        command,
      ).toBeUndefined();
    }
  });
});
