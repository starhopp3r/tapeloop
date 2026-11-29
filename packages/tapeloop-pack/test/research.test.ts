// Deep research in the pack (ADR 0014): the plan dialog's go, edit and skip paths, finish's checks and
// record, researchers' environment, budget, stragglers and kept findings, the concurrency limit, the
// guard's protection of the key and its blocks for read-only roles, and the list editor.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createEventBus, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import {
  analyzeCommand,
  childEnv,
  compileRules,
  DEFAULT_RESEARCH_SETTINGS,
  loadPins,
  loadTemplates,
  parserImage,
  readLedger,
  readResearchRecord,
  researchDirs,
  type ServiceDeps,
} from "@tapeloop/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createdFixture, isolateGit, tempDir } from "../../shared/test/helpers.ts";
import { createAgents, researchEnvFor } from "../extensions/agents/index.ts";
import { projectModel } from "../extensions/core/project.ts";
import { createGuard, KEY_REDACTED } from "../extensions/guard/index.ts";
import { createResearch, estimateCredits } from "../extensions/research/index.ts";
import { currentRun, researchState } from "../extensions/research/state.ts";
import { listEditorComponent } from "../extensions/ui/dialogs.ts";

const tmp = tempDir("tapeloop-pack-research-");
let restoreGit: () => void;
beforeAll(() => {
  restoreGit = isolateGit(tmp.path);
});
afterAll(() => {
  restoreGit();
  tmp.cleanup();
});

const KEY = "fc-TESTKEY0000aaaabbbbccccdddd";
const FIX = join(import.meta.dirname, "..", "..", "shared", "test", "fixtures", "research");
let n = 0;

type Tool = {
  name: string;
  execute: (...a: unknown[]) => Promise<{
    content: { text: string }[];
    details: Record<string, unknown>;
    isError?: boolean;
  }>;
};

function fakePi() {
  const tools = new Map<string, Tool>();
  const commands = new Map<string, { handler: (a: string, c: unknown) => Promise<void> }>();
  const pi = {
    events: createEventBus(),
    registerTool: (t: Tool) => tools.set(t.name, t),
    registerCommand: (name: string, c: { handler: (a: string, c: unknown) => Promise<void> }) =>
      commands.set(name, c),
    registerFlag: () => {},
    getFlag: () => undefined,
    on: () => {},
  } as unknown as ExtensionAPI;
  return { pi, tools, commands };
}

function serviceDeps(home: string, over: Partial<ServiceDeps> = {}): ServiceDeps {
  const pin = loadPins().research;
  const dirs = researchDirs(home);
  return {
    dirs,
    settings: { ...DEFAULT_RESEARCH_SETTINGS },
    pin,
    key: KEY,
    run: () => currentRun({}),
    env: { TAPELOOP_TEST_WEB: join(FIX, "web"), TAPELOOP_TEST_PARSER: join(FIX, "parsed") },
    cwd: home,
    image: parserImage(pin.parser, ["eng"], dirs.parser),
    ...over,
  };
}

interface Asked {
  selects: { title: string; options: string[] }[];
  editors: { title: string; prefill: string }[];
}

function ctxWith(
  cwd: string,
  answers: { select?: string; editor?: string | undefined },
  mode = "rpc",
) {
  const asked: Asked = { selects: [], editors: [] };
  return {
    asked,
    ctx: {
      cwd,
      mode,
      hasUI: mode !== "print" && mode !== "json",
      ui: {
        select: async (title: string, options: string[]) => {
          asked.selects.push({ title, options });
          return answers.select === undefined
            ? options[0]
            : options.find((o) => o.startsWith(answers.select as string));
        },
        confirm: async () => true,
        input: async () => undefined,
        editor: async (title: string, prefill?: string) => {
          asked.editors.push({ title, prefill: prefill ?? "" });
          return answers.editor;
        },
        notify: () => {},
      },
    },
  };
}

const SUBS = [
  {
    question: "What UART transmitters were taped out on Tiny Tapeout, how big?",
    angle: "prior art",
    sources: "Tiny Tapeout projects",
  },
  {
    question: "What does 8N1 framing require at the pins?",
    angle: "standards",
    sources: "the primary document",
  },
];

describe("tt_research's plan: one dialog, go, edit the list, or skip", () => {
  function setup() {
    const home = join(tmp.path, `h${++n}`);
    mkdirSync(home, { recursive: true });
    const f = fakePi();
    createResearch(f.pi, { deps: () => serviceDeps(home) });
    return { ...f, home, tool: f.tools.get("tt_research") as Tool };
  }

  it("shows the questions, the credits, the balance and the third-party notice, and starts a run on go", async () => {
    const { tool, home } = setup();
    const { ctx, asked } = ctxWith(home, {});
    delete researchState.active;
    const r = await tool.execute(
      "1",
      { action: "plan", question: "a UART transmitter", subQuestions: SUBS },
      undefined,
      undefined,
      ctx,
    );
    expect(asked.selects).toHaveLength(1);
    const title = asked.selects[0]?.title ?? "";
    expect(title).toContain("1. What UART transmitters");
    expect(title).toContain(
      `About ${estimateCredits(2, 150, true)} credits, within this run's cap of 150`,
    );
    expect(title).toContain("1000 credits left this month");
    expect(title).toContain("Firecrawl, a third-party service");
    expect(asked.selects[0]?.options).toEqual([
      "Go: research these 2 questions",
      "Edit the list",
      "Skip research",
    ]);
    expect(r.details.decision).toBe("go");
    const run = r.details.run as string;
    expect((researchState.active as { id: string } | undefined)?.id).toBe(run);
    expect(readLedger(researchDirs(home).runs, run)).toMatchObject({ cap: 150, used: 0 });
    expect(r.content[0]?.text).toContain("Run it without further questions");
    expect(r.content[0]?.text).toContain("budget 10, cancelStragglersAfterSeconds 120");
  });

  it("runs the edited list without asking again", async () => {
    const { tool, home } = setup();
    const { ctx, asked } = ctxWith(home, {
      select: "Edit",
      editor: "1. What UART transmitters were taped out?\nWhat test vectors do others use?\n\n",
    });
    const r = await tool.execute(
      "1",
      { action: "plan", question: "a UART transmitter", subQuestions: SUBS },
      undefined,
      undefined,
      ctx,
    );
    expect(asked.editors).toHaveLength(1);
    expect(asked.editors[0]?.prefill).toContain("What does 8N1 framing require");
    expect(r.details).toMatchObject({
      decision: "edit",
      questions: ["What UART transmitters were taped out?", "What test vectors do others use?"],
    });
    expect(asked.selects).toHaveLength(1);
  });

  it("writes nothing and says research was skipped", async () => {
    const { tool, home } = setup();
    delete researchState.active;
    const { ctx } = ctxWith(home, { select: "Skip" });
    const r = await tool.execute(
      "1",
      { action: "plan", question: "q", subQuestions: SUBS },
      undefined,
      undefined,
      ctx,
    );
    expect(r.details.decision).toBe("skip");
    expect(r.content[0]?.text).toContain("to-spec says in one line that research was skipped");
    expect(researchState.active).toBeUndefined();
  });

  it("asks no one in print or JSON mode, and a researcher never plans", async () => {
    const { tool, home } = setup();
    const { ctx, asked } = ctxWith(home, {}, "print");
    const r = await tool.execute(
      "1",
      { action: "plan", question: "q", subQuestions: SUBS },
      undefined,
      undefined,
      ctx,
    );
    expect(asked.selects).toHaveLength(0);
    expect(r.details.decision).toBe("no-ui");
    process.env.TAPELOOP_SUBAGENT = "researcher";
    try {
      const f = fakePi();
      createResearch(f.pi, { deps: () => serviceDeps(home) });
      const sub = await (f.tools.get("tt_research") as Tool).execute(
        "1",
        { action: "plan", question: "q", subQuestions: SUBS },
        undefined,
        undefined,
        ctx,
      );
      expect(sub.isError).toBe(true);
    } finally {
      delete process.env.TAPELOOP_SUBAGENT;
    }
  });

  it("says the balance cannot be searched without a key, and estimates no credits", async () => {
    const home = join(tmp.path, `h${++n}`);
    mkdirSync(home, { recursive: true });
    const f = fakePi();
    createResearch(f.pi, {
      deps: () => {
        const d = serviceDeps(home);
        delete (d as { key?: string }).key;
        return d;
      },
    });
    const { ctx, asked } = ctxWith(home, {});
    const r = await (f.tools.get("tt_research") as Tool).execute(
      "1",
      { action: "plan", question: "q", subQuestions: SUBS },
      undefined,
      undefined,
      ctx,
    );
    expect(asked.selects[0]?.title).toContain("No Firecrawl key: free sources only");
    expect(r.content[0]?.text).toContain("tell the user which angles could not be searched");
  });
});

describe("tt_research's finish", () => {
  it("refuses an unfinished report, then records research in project.json and says the credits", async () => {
    const root = createdFixture("sky", join(tmp.path, `p${++n}`));
    const home = join(tmp.path, `h${++n}`);
    mkdirSync(join(root, "docs"), { recursive: true });
    const f = fakePi();
    createResearch(f.pi, { deps: () => serviceDeps(home, { cwd: root }) });
    const tool = f.tools.get("tt_research") as Tool;
    const { ctx } = ctxWith(root, {});
    await tool.execute(
      "1",
      { action: "plan", question: "a UART transmitter", subQuestions: SUBS },
      undefined,
      undefined,
      ctx,
    );
    writeFileSync(join(root, "docs", "research.md"), "# Research: x\n\n## Summary\n\nOne.\n");
    const bad = await tool.execute(
      "2",
      { action: "finish", question: "a UART transmitter" },
      undefined,
      undefined,
      ctx,
    );
    expect(bad.isError).toBe(true);
    expect(bad.content[0]?.text).toContain('no "## Brief" section');
    writeFileSync(
      join(root, "docs", "research.md"),
      readFileSync(
        join(import.meta.dirname, "..", "..", "shared", "test", "research.test.ts"),
        "utf8",
      )
        .split("const GOOD_REPORT = `")[1]
        ?.split("`;")[0] ?? "",
    );
    const ok = await tool.execute(
      "3",
      { action: "finish", question: "a UART transmitter", basis: "the grilling's decisions" },
      undefined,
      undefined,
      ctx,
    );
    expect(ok.isError).toBeUndefined();
    expect(ok.content[0]?.text).toMatch(
      /This run used 0 Firecrawl credits \(cap 150\)\. 1000 left this month\./,
    );
    expect(readResearchRecord(root)).toMatchObject({
      report: "docs/research.md",
      question: "a UART transmitter",
      completeness: "complete",
    });
    expect(researchState.active).toBeUndefined();
  });
});

// A fake TapeLoop bin for researchers: it records its environment, writes a finding as it goes, and
// hangs when its task says HANG.
const FAKE_BIN = `
const fs = require("node:fs");
const args = process.argv.slice(2);
const say = (e) => process.stdout.write(JSON.stringify(e) + "\\n");
const msg = (text) => say({ type: "message_end", message: { role: "assistant", model: "fake", content: [{ type: "text", text }], usage: { input: 10, output: 5, cacheRead: 0, cost: { total: 0.0001 } } } });
const task = args.at(-1);
fs.appendFileSync(process.env.FAKE_RECORD, JSON.stringify({ role: process.env.TAPELOOP_SUBAGENT, run: process.env.TAPELOOP_RESEARCH_RUN, steps: process.env.TAPELOOP_RESEARCH_STEPS, key: process.env.FIRECRAWL_API_KEY ?? null, start: Date.now(), task: task.slice(0, 80) }) + "\\n");
msg("Verified so far: claim A, quote, link, 2026-11-29.");
if (task.includes("HANG")) { setInterval(() => {}, 1000); return; }
setTimeout(() => { msg("Final report for " + task.split("\\n")[0]); }, 250);
`;

describe("researcher sub-agents", () => {
  const bin = join(tmp.path, "fake-researcher.cjs");
  writeFileSync(bin, FAKE_BIN);

  it("get the run, a budget of 8 to 12 and an environment key; no other role sees the key", () => {
    researchState.active = {
      id: "research-20261129-aaaa",
      cap: 150,
      question: "q",
      questions: [],
      startedAt: "x",
    };
    try {
      expect(researchEnvFor(3, { FIRECRAWL_API_KEY: KEY })).toEqual({
        TAPELOOP_RESEARCH_RUN: "research-20261129-aaaa",
        TAPELOOP_RESEARCH_STEPS: "8",
        FIRECRAWL_API_KEY: KEY,
      });
      expect(researchEnvFor(undefined, {}).TAPELOOP_RESEARCH_STEPS).toBe("10");
      expect(researchEnvFor(99, {}).TAPELOOP_RESEARCH_STEPS).toBe("12");
      expect(childEnv({ FIRECRAWL_API_KEY: KEY, PATH: "/bin" })).toEqual({ PATH: "/bin" });
    } finally {
      delete researchState.active;
    }
  });

  it("run at most maxConcurrent at once, cancel a straggler, and keep what it verified", async () => {
    const root = createdFixture("sky", join(tmp.path, `p${++n}`));
    const record = join(tmp.path, `rec-${n}.jsonl`);
    process.env.FAKE_RECORD = record;
    process.env.FIRECRAWL_API_KEY = KEY;
    researchState.active = {
      id: "research-20261129-bbbb",
      cap: 150,
      question: "q",
      questions: [],
      startedAt: "x",
    };
    try {
      const f = fakePi();
      createAgents(f.pi, { settings: () => ({ maxConcurrent: 2 }), bin: () => bin });
      const r = (await (f.tools.get("subagent") as Tool).execute(
        "1",
        {
          tasks: [
            { role: "researcher", title: "Prior art", task: "Prior art question", budget: 10 },
            { role: "researcher", title: "Standards", task: "Standards question HANG", budget: 9 },
            { role: "researcher", title: "Pitfalls", task: "Pitfalls question", budget: 11 },
            { role: "reviewer", title: "Review", task: "Review question" },
          ],
          cancelStragglersAfterSeconds: 1,
        },
        undefined,
        undefined,
        { cwd: root, model: { provider: "p", id: "m" } },
      )) as unknown as { content: { text: string }[]; details: { tasks: { status: string }[] } };
      const rows = readFileSync(record, "utf8")
        .trim()
        .split("\n")
        .map((l) => JSON.parse(l));
      const researchers = rows.filter((x) => x.role === "researcher");
      expect(researchers.map((x) => x.steps).sort()).toEqual(["10", "11", "9"]);
      for (const x of researchers) {
        expect(x.run).toBe("research-20261129-bbbb");
        expect(x.key).toBe(KEY);
      }
      expect(rows.find((x) => x.role === "reviewer")?.key).toBeNull();
      // Never more than two started before an earlier one could finish: the third waited.
      const starts = rows.map((x) => x.start).sort((a, b) => a - b);
      expect((starts[2] as number) - (starts[0] as number)).toBeGreaterThan(150);
      expect(r.details.tasks.map((t) => t.status)).toEqual(["done", "cancelled", "done", "done"]);
      const text = r.content[0]?.text ?? "";
      expect(text).toContain("Cancelled: still running 1 s after the other tasks finished.");
      expect(text).toContain("Verified so far: claim A");
    } finally {
      delete researchState.active;
      delete process.env.FIRECRAWL_API_KEY;
    }
  }, 30_000);
});

describe("the guard and the key", () => {
  const home = join(tmp.path, "guard-home");
  mkdirSync(join(home, ".tapeloop"), { recursive: true });
  const settings = join(home, ".tapeloop", "tapeloop.json");
  writeFileSync(settings, "{}");
  const templates = loadTemplates();
  function harness(subagent?: string) {
    const events = createEventBus();
    const handlers = new Map<string, ((e: unknown, c: unknown) => unknown)[]>();
    const pi = {
      events,
      on: (name: string, h: (e: unknown, c: unknown) => unknown) =>
        handlers.set(name, [...(handlers.get(name) ?? []), h]),
      registerFlag: () => {},
      getFlag: () => undefined,
      registerTool: () => {},
      getSettings: () => ({}),
    } as unknown as ExtensionAPI;
    createGuard(pi, {
      templates,
      home,
      managedDirs: [],
      scratchDirs: [],
      model: projectModel(events, { templates }),
      subagent,
      firecrawlKey: () => KEY,
    });
    return async (name: string, event: unknown) => {
      let last: unknown;
      for (const h of handlers.get(name) ?? [])
        last = await h(event, { cwd: home, mode: "print", hasUI: false, ui: {} });
      return last as { block?: boolean; reason?: string; content?: { text: string }[] } | undefined;
    };
  }

  it("blocks reading the settings file, a command that names the key or the file, and writing the key", async () => {
    const fire = harness();
    expect(
      (await fire("tool_call", { toolName: "read", input: { path: settings }, toolCallId: "1" }))
        ?.block,
    ).toBe(true);
    for (const command of [
      "echo $FIRECRAWL_API_KEY",
      "cat ~/.tapeloop/tapeloop.json",
      "env | grep FIRECRAWL_API_KEY",
    ])
      expect(
        (await fire("tool_call", { toolName: "bash", input: { command }, toolCallId: "2" }))?.block,
        command,
      ).toBe(true);
    const w = await fire("tool_call", {
      toolName: "write",
      input: { path: join(home, "x.txt"), content: `key=${KEY}` },
      toolCallId: "3",
    });
    expect(w?.block).toBe(true);
    expect(w?.reason).not.toContain(KEY);
  });

  it("removes the key from any tool's output before the model sees it", async () => {
    const fire = harness();
    const r = await fire("tool_result", {
      toolName: "bash",
      toolCallId: "9",
      input: { command: "x" },
      content: [{ type: "text", text: `token ${KEY} here` }],
      isError: false,
    });
    const text = r?.content?.map((c) => c.text).join("\n") ?? "";
    expect(text).not.toContain(KEY);
    expect(text).toContain(KEY_REDACTED);
  });

  it("makes a researcher fetch through tt_web_read only; other roles keep curl", async () => {
    const researcher = harness("researcher");
    for (const command of [
      "curl -sL https://example.com",
      "wget https://example.com/x.pdf",
      "cd /tmp && curl https://x",
    ])
      expect(
        (await researcher("tool_call", { toolName: "bash", input: { command }, toolCallId: "1" }))
          ?.block,
        command,
      ).toBe(true);
    expect(
      (
        await researcher("tool_call", {
          toolName: "bash",
          input: { command: "git log --oneline -3" },
          toolCallId: "2",
        })
      )?.block,
    ).toBeUndefined();
    const reviewer = harness("reviewer");
    expect(
      (
        await reviewer("tool_call", {
          toolName: "bash",
          input: { command: "curl -sL https://example.com" },
          toolCallId: "3",
        })
      )?.block,
    ).toBeUndefined();
  });

  it("lets only the lead plan research", async () => {
    const fire = harness("researcher");
    expect(
      (await fire("tool_call", { toolName: "tt_research", input: {}, toolCallId: "1" }))?.block,
    ).toBe(true);
    expect(
      (
        await fire("tool_call", {
          toolName: "tt_web_search",
          input: { query: "x" },
          toolCallId: "2",
        })
      )?.block,
    ).toBeUndefined();
  });

  it("blocks chip tools by shell in a read-only sub-agent, and nothing else that only reads", () => {
    const gctx = {
      projectRoot: home,
      home,
      managedDirs: [],
      scratchDirs: [],
      rules: compileRules(undefined, undefined),
      readOnly: true,
    };
    for (const c of [
      "make -C test",
      "iverilog -o x src/a.v",
      "python3 tt/tt_tool.py --harden",
      "docker run x",
      "cd test && make",
      "yosys -p synth",
    ])
      expect(
        analyzeCommand(c, gctx, home).some((f) => f.id === "chip-tool"),
        c,
      ).toBe(true);
    for (const c of ["grep make src/a.v", "cat test/Makefile", "ls test"])
      expect(
        analyzeCommand(c, gctx, home).some((f) => f.id === "chip-tool"),
        c,
      ).toBe(false);
    expect(
      analyzeCommand("make -C test", { ...gctx, readOnly: false } as never, home).some(
        (f) => f.id === "chip-tool",
      ),
    ).toBe(false);
  });
});

describe("the list editor", () => {
  const theme = {
    fg: (_c: string, s: string) => s,
    bg: (_c: string, s: string) => s,
    bold: (s: string) => s,
  } as never;
  const keys = {
    matches: (data: string, id: string) =>
      (id === "tui.select.confirm" && data === "\r") ||
      (id === "tui.select.cancel" && data === "\x1b") ||
      (id === "tui.select.up" && data === "\x1b[A") ||
      (id === "tui.select.down" && data === "\x1b[B"),
  };
  it("edits, adds, deletes and saves; Esc keeps the list as it was", () => {
    let out: string[] | undefined | "unset" = "unset";
    const c = listEditorComponent(
      "Edit",
      ["one", "two", "three"],
      theme,
      keys as never,
      (v) => {
        out = v;
      },
      { color: "truecolor", glyphs: "unicode" },
    );
    c.handleInput("\x1b[B");
    c.handleInput("d");
    expect(c.items).toEqual(["one", "three"]);
    c.handleInput("a");
    for (const ch of "four") c.handleInput(ch);
    c.handleInput("\r");
    expect(c.items).toEqual(["one", "three", "four"]);
    c.handleInput("s");
    expect(out).toEqual(["one", "three", "four"]);
    const d = listEditorComponent(
      "Edit",
      ["one"],
      theme,
      keys as never,
      (v) => {
        out = v;
      },
      { color: "truecolor", glyphs: "unicode" },
    );
    d.handleInput("\x1b");
    expect(out).toBeUndefined();
  });
});
