// Grilling to the end and three depths of research (ADR 0014 and ADR 0008, Amendments, 2026-11-30),
// through the tools with stubbed dialogs and the stubbed web: tt_decisions' map, batches, follow-ups,
// progress and "That's enough"; tt_research's depths and caps, the balance check, the rounds and why
// they stop, the check pass, the progress line, the two-source rule and a deep report's finish.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createEventBus, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import {
  appendLog,
  DEFAULT_RESEARCH_SETTINGS,
  ENOUGH,
  loadPins,
  PASS_NAME_ENV,
  parserImage,
  readLedger,
  readMap,
  readResearchRecord,
  readReview,
  researchDirs,
  reviewPath,
  type ServiceDeps,
  STOP_WORDS,
  sourceOrigin,
} from "@tapeloop/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createdFixture, isolateGit, tempDir } from "../../shared/test/helpers.ts";
import { researchEnvFor, reviewerEnv } from "../extensions/agents/index.ts";
import { createGrill } from "../extensions/grill/index.ts";
import { createResearch } from "../extensions/research/index.ts";
import { currentRun, researchState } from "../extensions/research/state.ts";
import type { Question, QuestionDetails } from "../extensions/ui/question.ts";

const tmp = tempDir("tapeloop-pack-depth-");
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

type Result = { content: { text: string }[]; details: Record<string, unknown>; isError?: boolean };
type Tool = { name: string; execute: (...a: unknown[]) => Promise<Result> };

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

function ctxFor(cwd: string, select?: (title: string, options: string[]) => string | undefined) {
  const asked: { title: string; options: string[] }[] = [];
  const statuses: (string | undefined)[] = [];
  return {
    asked,
    statuses,
    ctx: {
      cwd,
      mode: "rpc",
      hasUI: true,
      ui: {
        select: async (title: string, options: string[]) => {
          asked.push({ title, options });
          return select ? select(title, options) : options[0];
        },
        confirm: async () => true,
        input: async () => undefined,
        editor: async () => undefined,
        notify: () => {},
        setStatus: (_k: string, t: string | undefined) => statuses.push(t),
      },
    },
  };
}

// ---------------------------------------------------------------- the grilling

describe("tt_decisions: grilling until everything is settled", () => {
  const OPT = (label: string, cost: string) => ({ label, cost });
  const MAP = {
    action: "map",
    design: "an 8-bit CPU on one GF180 tile",
    process: "light",
    topics: [
      { id: "purpose", title: "Purpose and use" },
      { id: "pins", title: "Inputs, outputs and pins" },
      { id: "behaviour", title: "Behaviour and protocol" },
      { id: "clock-reset", title: "Clock and reset" },
      { id: "speed", title: "Speed" },
      { id: "area", title: "Area and tile size" },
      { id: "testing", title: "How it will be tested" },
      { id: "demo", title: "Showing it working on the demo board" },
      { id: "risks", title: "Risks and unknowns" },
      { id: "scope", title: "Out of scope" },
    ],
    decisions: [
      {
        id: "goal",
        topic: "purpose",
        question: "What does best mean for this CPU?",
        kind: "judgment",
        proposal: "Most work per clock",
        options: [
          OPT("Most work per clock", "more logic per instruction"),
          OPT("Smallest that runs real programs", "slower"),
        ],
      },
      {
        id: "ports",
        topic: "pins",
        question: "Top module ports",
        kind: "known",
        proposal: "the fixed port list",
        source: "src/project.v",
      },
      {
        id: "program-source",
        topic: "pins",
        question: "Where do programs come from?",
        kind: "judgment",
        proposal: "External program bus",
        options: [
          OPT("External program bus", "a companion board"),
          OPT("Built-in ROM", "ROM area"),
        ],
      },
      {
        id: "isa",
        topic: "behaviour",
        question: "Which instruction set?",
        kind: "judgment",
        proposal: "Custom 8-bit",
        options: [OPT("Custom 8-bit", "no compiler"), OPT("RV32E subset", "more area")],
      },
      {
        id: "reset",
        topic: "clock-reset",
        question: "Reset",
        kind: "known",
        proposal: "rst_n, synchronous",
        source: "src/project.v",
      },
      {
        id: "run-clock",
        topic: "speed",
        question: "Run clock",
        kind: "judgment",
        proposal: "1 MHz",
        options: [
          OPT("1 MHz", "safe for an external bus"),
          OPT("10 MHz", "bus timing must be checked"),
        ],
      },
      {
        id: "tiles",
        topic: "area",
        question: "Tiles",
        kind: "known",
        proposal: "1x1",
        source: "info.yaml",
      },
      {
        id: "tests",
        topic: "testing",
        question: "Tests",
        kind: "known",
        proposal: "cocotb at the pins",
        source: "test/Makefile",
      },
      {
        id: "demo",
        topic: "demo",
        question: "Demo",
        kind: "judgment",
        proposal: "Companion FPGA",
        options: [
          OPT("Companion FPGA", "extra hardware"),
          OPT("RP2350 serves the program", "firmware work"),
        ],
      },
      {
        id: "bus-timing",
        topic: "risks",
        question: "Is the board's bus timing known?",
        kind: "known",
        proposal: "not published: research it",
        source: "tinytapeout.com/specs/clock",
      },
      {
        id: "no-ram",
        topic: "scope",
        question: "Data RAM",
        kind: "known",
        proposal: "none",
        source: "default: the 1x1 budget leaves no room for RAM",
      },
    ],
  };

  function setup(answers: (q: Question) => string | { typed: string }) {
    const root = createdFixture("gf", join(tmp.path, `g${++n}`));
    const f = fakePi();
    const asked: Question[] = [];
    createGrill(f.pi, {
      ask: async (_ctx, qs): Promise<QuestionDetails> => {
        const q = qs[0] as Question;
        asked.push(q);
        const a = answers(q);
        return typeof a === "string"
          ? {
              questions: qs,
              answers: [{ id: q.id, label: a, wasCustom: false, index: 1 }],
              cancelled: false,
            }
          : {
              questions: qs,
              answers: [{ id: q.id, label: a.typed, wasCustom: true }],
              cancelled: false,
            };
      },
    });
    const tool = f.tools.get("tt_decisions") as Tool;
    const run = (p: Record<string, unknown>) =>
      tool.execute("1", p, undefined, undefined, { cwd: root, mode: "rpc", hasUI: true });
    return { root, run, asked };
  }

  it("refuses to ask before the map covers every default topic, then puts known decisions in one batch per topic", async () => {
    const { run, asked, root } = setup((q) => q.options[0]?.label as string);
    const bad = await run({
      ...MAP,
      topics: MAP.topics.slice(0, 9),
      decisions: MAP.decisions.slice(0, 10),
    });
    expect(bad.isError).toBe(true);
    expect(bad.content[0]?.text).toContain(
      'topic "scope" (Out of scope) is neither mapped nor dropped',
    );
    expect((await run({ action: "next" })).isError).toBe(true); // no map yet
    const ok = await run(MAP);
    expect(ok.content[0]?.text).toContain(
      "10 topics, 11 decisions (6 known, put as one batch per topic; 5 for the user's judgment",
    );
    // Topic 1: the judgment, with costs and the two ways out.
    await run({ action: "next" });
    expect(asked[0]?.prompt.split("\n")[0]).toBe(
      "Topic 1 of 10: Purpose and use, 1 decision left here, 11 in all",
    );
    expect(asked[0]?.options.map((o) => o.label)).toEqual([
      "Most work per clock (recommended)",
      "Smallest that runs real programs",
      "Not sure: research it first",
      ENOUGH,
    ]);
    expect(asked[0]?.options[1]?.description).toBe("slower");
    // Topic 2: the known batch first, then its judgment.
    const r2 = await run({ action: "next" });
    expect(asked[1]?.prompt).toContain(
      "Topic 2 of 10: Inputs, outputs and pins, 2 decisions left here, 10 in all",
    );
    expect(asked[1]?.prompt).toContain("I will assume these; say if any is wrong");
    expect(r2.content[0]?.text).toContain("Agreed as proposed: ports.");
    await run({ action: "next" });
    expect(asked[2]?.prompt).toContain("Where do programs come from?");
    expect(readMap(root)?.decisions.find((d) => d.id === "ports")?.status).toBe("agreed");
  });

  it("takes a typed correction to a batch, asks a follow-up next, and ends with the summary", async () => {
    let i = 0;
    const { run, asked, root } = setup((q) => {
      i++;
      if (q.id === "confirm-pins") return { typed: "1: use uio for the address too" };
      if (q.id === "goal") return "Most work per clock (recommended)";
      return q.options[0]?.label as string;
    });
    await run(MAP);
    await run({ action: "next" }); // goal
    const corr = await run({ action: "next" }); // the pins batch, corrected
    expect(corr.content[0]?.text).toContain(
      'corrected the batch for "Inputs, outputs and pins": "1: use uio for the address too"',
    );
    const rev = await run({
      action: "revise",
      id: "ports",
      answer: "the fixed port list; uio carries the address high bits",
    });
    expect(rev.content[0]?.text).toContain("(agreed)");
    const add = await run({
      action: "add",
      decision: {
        id: "addr-width",
        topic: "pins",
        question: "How many address bits?",
        kind: "judgment",
        proposal: "7 on uo",
        options: [OPT("7 on uo", "128 bytes"), OPT("15 on uo and uio", "no uio left")],
        after: "ports",
      },
    });
    expect(add.isError).toBeUndefined();
    await run({ action: "next" });
    expect(asked.at(-1)?.prompt).toContain('Your answer to "Top module ports" opened this.');
    expect(asked.at(-1)?.id).toBe("addr-width");
    while (!(await run({ action: "next" })).details.done && i < 40) {}
    const fin = await run({ action: "finish" });
    const t = fin.content[0]?.text ?? "";
    expect(t).toContain("Agreed (");
    expect(t).toContain("Assumed, not agreed (0)");
    expect(t).toContain(
      "- **Agreed — Inputs, outputs and pins: Top module ports** the fixed port list; uio carries the address high bits",
    );
    expect(readMap(root)?.finished).toBeTruthy();
  });

  it('decides the rest on "That\'s enough", marked assumed, and research first leaves a decision open', async () => {
    const { run, root } = setup((q) =>
      q.id === "goal"
        ? "Not sure: research it first"
        : q.id === "confirm-pins"
          ? ENOUGH
          : (q.options[0]?.label as string),
    );
    await run(MAP);
    const g = await run({ action: "next" });
    expect(g.details.status).toBe("open");
    const e = await run({ action: "next" });
    expect(e.details.enough).toBe(true);
    expect(e.content[0]?.text).toContain("each is marked assumed, not agreed");
    expect((await run({ action: "next" })).details.done).toBe(true);
    const m = readMap(root);
    expect(m?.decisions.filter((d) => d.status === "assumed")).toHaveLength(10);
    const fin = (await run({ action: "finish" })).content[0]?.text ?? "";
    expect(fin).toContain(
      "Open questions handed to research (1):\n- What does best mean for this CPU?",
    );
    expect(fin).toContain("(assumed, not agreed: the user said that's enough)");
  });
});

// ---------------------------------------------------------------- research depths

const SIX = [
  [
    "Which one-tile CPUs exist on Tiny Tapeout, with their tiles, cells and clocks?",
    "prior art",
    "Tiny Tapeout index",
  ],
  ["Which datapath organisations fit one tile?", "architecture", "open CPU RTL"],
  ["What does the demo board allow on the pins and clock?", "limits", "board files"],
  ["How do other CPUs test their RTL, and where are test vectors?", "verification", "testbenches"],
  ["What went wrong for other Tiny Tapeout CPUs?", "pitfalls", "issues"],
  ["Which instruction-set standards could it follow?", "standards", "specifications"],
].map(([question, angle, sources]) => ({ question, angle, sources }));

function deps(home: string, root: string): ServiceDeps {
  const pin = loadPins().research;
  const dirs = researchDirs(home);
  return {
    dirs,
    settings: { ...DEFAULT_RESEARCH_SETTINGS },
    pin,
    key: KEY,
    run: () => currentRun({}),
    env: { TAPELOOP_TEST_WEB: join(FIX, "web"), TAPELOOP_TEST_PARSER: join(FIX, "parsed") },
    cwd: root,
    image: parserImage(pin.parser, ["eng"], dirs.parser),
  };
}

function setupResearch(balance?: number) {
  const root = createdFixture("gf", join(tmp.path, `r${++n}`));
  const home = join(tmp.path, `rh${n}`);
  mkdirSync(home, { recursive: true });
  if (balance !== undefined) {
    mkdirSync(researchDirs(home).runs, { recursive: true });
    writeFileSync(
      join(researchDirs(home).runs, "stub-balance.json"),
      JSON.stringify({ left: balance }),
    );
  }
  const f = fakePi();
  createResearch(f.pi, { deps: () => deps(home, root) });
  delete researchState.active;
  delete researchState.followup;
  delete researchState.check;
  const tool = f.tools.get("tt_research") as Tool;
  return { root, home, tool, commands: f.commands };
}

const call = (tool: Tool, ctx: unknown, p: Record<string, unknown>) =>
  tool.execute("1", { question: "an 8-bit CPU", ...p }, undefined, undefined, ctx);

describe("tt_research: three depths, deep by default", () => {
  it("offers Deep, Standard and Quick with time and credits, Deep selected, and the balance", async () => {
    const { tool, root, home } = setupResearch();
    const { ctx, asked, statuses } = ctxFor(root);
    const r = await call(tool, ctx, { action: "plan", subQuestions: SIX, anglesLeftOut: [] });
    const opts = asked[0]?.options ?? [];
    expect(opts[0]).toMatch(
      /^Deep: 6 tracks, up to 3 rounds, every figure re-checked · about \d+ min · usually about \d+ credits, at most \d+ \(cap 300\) \(recommended\)$/,
    );
    expect(opts[1]).toMatch(
      /^Standard: 5 tracks and a follow-up pass · about \d+ min · .*\(cap 150\)$/,
    );
    expect(opts[2]).toMatch(/^Quick: 3 tracks .*\(cap 75\)$/);
    expect(opts.slice(3)).toEqual(["Edit the list (then run it Deep)", "Skip research"]);
    expect(asked[0]?.title).toContain("Your balance: 1000 credits left this month.");
    expect(asked[0]?.title).toContain("Quick runs questions 1-3, Standard 1-5, Deep all 6.");
    expect(r.details).toMatchObject({ depth: "deep", cap: 300 });
    expect(readLedger(researchDirs(home).runs, r.details.run as string)?.cap).toBe(300);
    expect(r.content[0]?.text).toContain("Round 1 of 3: start one researcher per question");
    expect(r.content[0]?.text).toContain("Target: 30 distinct sources read");
    expect(statuses.at(-1)).toMatch(
      /^Research \(Deep\) · round 1 of 3 · 6 tracks · 0 of 30 sources read from 0 origins · 0 of 300 credits/,
    );
  });

  it("says when the balance cannot cover Deep and selects the deepest depth it covers", async () => {
    // Standard may spend at most 109 credits (78 steps at 1.4); Deep at most 297.
    const { tool, root } = setupResearch(120);
    const { ctx, asked } = ctxFor(root);
    const r = await call(tool, ctx, { action: "plan", subQuestions: SIX, anglesLeftOut: [] });
    expect(asked[0]?.title).toMatch(
      /Your balance \(120 credits\) cannot cover Deep \(at most \d+ credits\): Standard is selected, the deepest it covers\./,
    );
    expect(asked[0]?.options.find((o) => o.endsWith("(recommended)"))).toMatch(/^Standard:/);
    // The RPC select starts at the first option; the user here took Deep anyway: its cap is lowered to the balance.
    expect(r.details).toMatchObject({ depth: "deep", cap: 120 });
  });

  it("runs Quick and Standard with their own caps and the first 3 or 5 questions", async () => {
    for (const [label, cap, tracks] of [
      ["Quick", 75, 3],
      ["Standard", 150, 5],
    ] as const) {
      const { tool, root } = setupResearch();
      const { ctx } = ctxFor(root, (_t, o) => o.find((x) => x.startsWith(`${label}:`)));
      const r = await call(tool, ctx, { action: "plan", subQuestions: SIX, anglesLeftOut: [] });
      expect(r.details.cap).toBe(cap);
      expect((r.details.questions as string[]).length).toBe(tracks);
      expect(r.content[0]?.text).toContain("tt_research followup");
      expect((await call(tool, ctx, { action: "round", gaps: [] })).isError).toBe(true);
    }
  });

  it("shows what the grilling handed over", async () => {
    const { tool, root } = setupResearch();
    mkdirSync(join(root, ".tapeloop"), { recursive: true });
    writeFileSync(
      join(root, ".tapeloop", "grilling.json"),
      JSON.stringify({
        version: 1,
        design: "cpu",
        process: "light",
        topics: [{ id: "pins", title: "Pins" }],
        dropped: [],
        decisions: [
          {
            id: "a",
            topic: "pins",
            question: "Program source",
            kind: "judgment",
            proposal: "bus",
            status: "agreed",
            answer: "bus",
          },
          {
            id: "b",
            topic: "pins",
            question: "Run clock",
            kind: "judgment",
            proposal: "1 MHz",
            status: "assumed",
            answer: "1 MHz",
          },
          {
            id: "c",
            topic: "pins",
            question: "Bus timing",
            kind: "known",
            proposal: "?",
            status: "open",
            answer: "?",
          },
        ],
        createdAt: "x",
        updatedAt: "x",
      }),
    );
    const { ctx, asked } = ctxFor(root);
    const r = await call(tool, ctx, { action: "plan", subQuestions: SIX, anglesLeftOut: [] });
    expect(asked[0]?.title).toContain("From the grilling: 1 agreed, 1 assumed, 1 open question.");
    expect(r.content[0]?.text).toContain("Open questions, research these first: Bus timing.");
    expect(r.content[0]?.text).toContain(
      "Assumed, not agreed (the next candidates; a source may revise one, asked as a conflict with the sourced value first): Run clock = 1 MHz.",
    );
    expect(r.content[0]?.text).toContain("Ask the user nothing more unless the scope is unclear.");
  });
});

describe("a deep run's rounds, check and report", () => {
  async function deepRun() {
    const s = setupResearch();
    const c = ctxFor(s.root);
    const r = await call(s.tool, c.ctx, { action: "plan", subQuestions: SIX, anglesLeftOut: [] });
    return { ...s, ...c, run: r.details.run as string };
  }
  /** The verdict a research-reviewer records with tt_research_verdict for a round. */
  function review(
    s: { home: string; run: string },
    round: number,
    gaps: { part: string; missing: string; decision: string; matters: boolean }[] = [],
    summary = "The draft covers its decisions.",
  ) {
    const runs = researchDirs(s.home).runs;
    mkdirSync(runs, { recursive: true });
    writeFileSync(
      reviewPath(runs, s.run, round),
      JSON.stringify({ round, at: "x", gaps, summary }),
    );
  }
  const GAP = [{ gap: "the board's bus timing", decision: "run clock" }];
  const RGAP = [
    { part: "Prior designs", missing: "no cell counts", decision: "tile budget", matters: true },
  ];
  const T = (q: string) => ({ question: q, angle: "limits", sources: "board files" });

  it("needs the round's review before it decides anything, and says how to get one", async () => {
    const { tool, ctx } = await deepRun();
    const r = await call(tool, ctx, { action: "round", gaps: [] });
    expect(r.isError).toBe(true);
    expect(r.content[0]?.text).toContain("Round 1 has no review yet");
    expect(r.content[0]?.text).toContain("research-reviewer");
    expect(r.content[0]?.text).toContain("REPORT.md");
    expect(reviewerEnv()).toMatchObject({ TAPELOOP_RESEARCH_ROUND: "1" });
  });

  it("opens rounds 2 and 3 aimed at the reviewer's gaps, with shorter tracks, and stops after three", async () => {
    const s = await deepRun();
    const { tool, ctx } = s;
    expect(
      (researchEnvFor(undefined, {}, "track") as Record<string, string>).TAPELOOP_RESEARCH_STEPS,
    ).toBe("20");
    review(s, 1, RGAP, "Prior designs has no cell counts.");
    // The lead names no gap, but the reviewer did: the rounds go on.
    const need = await call(tool, ctx, { action: "round", gaps: [], subQuestions: [] });
    expect(need.isError).toBe(true);
    expect(need.content[0]?.text).toContain("Prior designs: no cell counts");
    expect(need.content[0]?.text).toContain("Gaps that matter remain, so round 2 runs");
    const r2 = await call(tool, ctx, {
      action: "round",
      gaps: GAP,
      subQuestions: [T("cell counts from the shuttle repository")],
    });
    expect(r2.content[0]?.text).toContain("Round 2 of 3 open: 1 track, 10 steps each");
    expect(r2.content[0]?.text).toContain('Its summary: "Prior designs has no cell counts."');
    expect(researchEnvFor(undefined, {}, "track")).toMatchObject({
      TAPELOOP_RESEARCH_STEPS: "10",
      TAPELOOP_RESEARCH_ROUND: "2",
    });
    expect((await call(tool, ctx, { action: "round", gaps: GAP })).content[0]?.text).toContain(
      "Round 2 has no review yet",
    );
    review(s, 2, RGAP);
    expect(
      (
        await call(tool, ctx, {
          action: "round",
          gaps: [],
          subQuestions: [T("a"), T("b"), T("c"), T("d"), T("e")],
        })
      ).isError,
    ).toBe(true);
    await call(tool, ctx, { action: "round", gaps: [], subQuestions: [T("again")] });
    review(s, 3, RGAP, "Still no cell counts.");
    const stop = await call(tool, ctx, { action: "round", gaps: [], subQuestions: [T("more")] });
    expect(stop.details).toMatchObject({ stop: "rounds", round: 3 });
    const t = stop.content[0]?.text ?? "";
    expect(t).toContain(STOP_WORDS.rounds);
    expect(t).toContain("the credits left");
    expect(t).toContain('"Not published"');
    expect(researchEnvFor(undefined, {}, "track")).toMatch(/stopped gathering/);
    const st = (await call(tool, ctx, { action: "status" })).content[0]?.text ?? "";
    expect(st).toContain('Review of round 3: 1 gap(s) that matter. "Still no cell counts."');
  });

  it("counts an empty or mostly empty required part of the draft as a gap, until the draft says what was tried", async () => {
    const s = await deepRun();
    mkdirSync(join(s.root, "docs"), { recursive: true });
    const report = readFileSync(join(import.meta.dirname, "fixtures", "deep-report.md"), "utf8");
    const thinTable = report.replace(
      "| SAP 8 Bit Computer | ttgf26a, gf180mcuD | 1x1 | 1,216 | 82.9% | setup +42.26 ns, hold +0.49 ns at 100 ns | published in the shuttle repository's stats, [TinyTapeout/tinytapeout-gf-26a@35e7026](https://github.com/TinyTapeout/tinytapeout-gf-26a/tree/35e70261e686a9f7a51b6fccbdee815c3cefaaab/projects/tt_um_8bitcustomcomputer), read 2026-11-30 |",
      "| SAP 8 Bit Computer | ttgf26a, gf180mcuD | 1x1 | not stated | not stated | not stated | none found |",
    );
    writeFileSync(join(s.root, "docs", "research.md"), thinTable);
    review(s, 1); // the reviewer found nothing
    const r = await call(s.tool, s.ctx, { action: "round", gaps: [], subQuestions: [] });
    expect(r.isError).toBe(true);
    expect(r.content[0]?.text).toContain("Prior designs: cells not stated for 1 of 1 designs");
    // Said under "Not published", with what was tried and where else it could come from: closed.
    writeFileSync(
      join(s.root, "docs", "research.md"),
      thinTable.replace(
        "## Options",
        "Not published: the shuttle repository's stats folder and its layout were both checked, [stats](https://github.com/TinyTapeout/tinytapeout-gf-26a/tree/35e7026/projects/tt_um_x/stats) and [layout](https://github.com/TinyTapeout/tinytapeout-gf-26a/tree/35e7026/projects/tt_um_x), and neither gave figures; they could come from a harden here (/harden-prior) or from the authors.\n\n## Options",
      ),
    );
    const stop = await call(s.tool, s.ctx, { action: "round", gaps: [], subQuestions: [] });
    expect(stop.details).toMatchObject({ stop: "no-gaps" });
  });

  it("stops when the reviewer finds no gap that matters, at the budget, or when the user stops it", async () => {
    const a = await deepRun();
    review(a, 1, [{ part: "Style", missing: "wordy", decision: "", matters: false }]);
    expect(
      (await call(a.tool, a.ctx, { action: "round", gaps: [{ gap: "trivia", decision: "" }] }))
        .details.stop,
    ).toBe("no-gaps");
    const b = await deepRun();
    const ledger = join(researchDirs(b.home).runs, `${b.run}.json`);
    const l = JSON.parse(readFileSync(ledger, "utf8"));
    writeFileSync(ledger, JSON.stringify({ ...l, used: 296 }));
    review(b, 1, RGAP);
    const bud = await call(b.tool, b.ctx, { action: "round", gaps: GAP, subQuestions: [T("x")] });
    expect(bud.details).toMatchObject({ stop: "budget", left: 4 });
    const c = await deepRun();
    await c.commands.get("stop-research")?.handler("", c.ctx);
    expect(researchState.active?.stop).toBe("user");
    expect((await call(c.tool, c.ctx, { action: "round", gaps: GAP })).isError).toBe(true);
  });

  it("takes a verdict only from a research-reviewer, which has no web tool", async () => {
    const s = await deepRun();
    expect(
      (await call(s.tool, s.ctx, { action: "round", gaps: [] })).isError, // no review yet
    ).toBe(true);
    const lead = fakePi();
    createResearch(lead.pi, { deps: () => deps(s.home, s.root) });
    const leadVerdict = await (lead.tools.get("tt_research_verdict") as Tool).execute("1", {
      gaps: [],
      summary: "x",
    });
    expect(leadVerdict.isError).toBe(true);
    const env = reviewerEnv() as Record<string, string>;
    const realHome = process.env.HOME;
    const realUserProfile = process.env.USERPROFILE;
    process.env.TAPELOOP_SUBAGENT = "research-reviewer";
    Object.assign(process.env, env, { HOME: s.home, USERPROFILE: s.home });
    try {
      const f = fakePi();
      createResearch(f.pi, { deps: () => deps(s.home, s.root) });
      const v = await (f.tools.get("tt_research_verdict") as Tool).execute("1", {
        gaps: [
          { part: "Prior designs", missing: "no cells", decision: "tile budget", matters: true },
          { part: "Brief", missing: "long", decision: "", matters: true },
        ],
        summary: "Cells missing.",
      });
      expect(v.content[0]?.text).toBe(
        "Verdict recorded for round 1: 1 gap(s) that matter, 1 other.",
      );
    } finally {
      delete process.env.TAPELOOP_SUBAGENT;
      delete process.env.TAPELOOP_RESEARCH_RUN;
      delete process.env.TAPELOOP_RESEARCH_ROUND;
      if (realHome === undefined) delete process.env.HOME;
      else process.env.HOME = realHome;
      if (realUserProfile === undefined) delete process.env.USERPROFILE;
      else process.env.USERPROFILE = realUserProfile;
    }
    expect(readReview(researchDirs(s.home).runs, s.run, 1)?.gaps).toHaveLength(2);
    const role = readFileSync(
      join(import.meta.dirname, "..", "agents", "research-reviewer.md"),
      "utf8",
    );
    expect(role).toMatch(/^tools: read, grep, find, ls, tt_status, tt_research_verdict$/m);
    expect(role).toContain("edits: false");
  });

  it("opens the check pass only after the rounds, and its researcher shares its steps", async () => {
    const s = await deepRun();
    const { tool, ctx } = s;
    expect(
      (
        await call(tool, ctx, {
          action: "check",
          figures: [{ figure: "1x1", finding: "F1.1", source: "https://x" }],
        })
      ).isError,
    ).toBe(true);
    review(s, 1);
    await call(tool, ctx, { action: "round", gaps: [] });
    const c = await call(tool, ctx, {
      action: "check",
      figures: [
        {
          figure: "SAP declares 1x1",
          finding: "F1.1",
          source: "https://github.com/a/x/blob/1/info.yaml",
        },
      ],
    });
    expect(c.content[0]?.text).toContain("Check pass open: 1 figure, 12 steps in all");
    const env = researchEnvFor(undefined, {}, "check") as Record<string, string>;
    expect(env[PASS_NAME_ENV]).toBe("check");
    expect((await call(tool, ctx, { action: "followup", items: [] })).content[0]?.text).toContain(
      "rounds instead of a follow-up pass",
    );
  });

  it("refuses a thin deep report or one whose Sources leave a source out, counts sources and two-source findings, and records the method", async () => {
    const s = await deepRun();
    const { tool, ctx, root, home, run } = s;
    // Sources read in the run: 31 pages on 31 origins, by two sub-questions, as the tools log them.
    for (let i = 0; i < 31; i++) {
      const u = `https://site${i}.org/page`;
      appendLog(researchDirs(home).runs, run, {
        at: "2026-11-30T10:00:00.000Z",
        kind: "read",
        target: u,
        origin: sourceOrigin(u),
        what: "page",
        round: 1,
        pass: "track",
        track: i < 16 ? "Q1. Prior designs" : "Q2. The board",
      });
    }
    mkdirSync(join(root, "docs"), { recursive: true });
    const report = readFileSync(join(import.meta.dirname, "fixtures", "deep-report.md"), "utf8");
    writeFileSync(
      join(root, "docs", "research.md"),
      report.replace("## Prior designs", "## Prior work"),
    );
    const thin = await call(tool, ctx, { action: "finish" });
    expect(thin.isError).toBe(true);
    const t = thin.content[0]?.text ?? "";
    expect(t).toContain('no "## Prior designs" section');
    expect(t).toContain("the rounds were never closed");
    expect(t).toContain("the check pass has not run");
    expect(t).toContain('"## Sources" leaves out 31 sources the run read');
    // The draft the reviewer and round read is the whole one.
    writeFileSync(join(root, "docs", "research.md"), report);
    review(s, 1);
    await call(tool, ctx, { action: "round", gaps: [] });
    await call(tool, ctx, {
      action: "check",
      figures: [{ figure: "1x1", finding: "F1.1", source: "https://site0.org/page" }],
    });
    const list = (await call(tool, ctx, { action: "sources" })).content[0]?.text ?? "";
    expect(list).toContain(
      "### Q1. Prior designs\n\n- https://site0.org/page — read 2026-11-30 (page)",
    );
    expect(list).toContain("### Q2. The board");
    const md = list.slice(list.indexOf("### Q1"));
    writeFileSync(
      join(root, "docs", "research.md"),
      report.replace(/## Sources[\s\S]*$/, `## Sources\n\n${md}\n`),
    );
    const ok = await call(tool, ctx, { action: "finish", basis: "the grilling" });
    expect(ok.isError, ok.content[0]?.text).toBeUndefined();
    const text = ok.content[0]?.text ?? "";
    expect(text).toContain(
      "Method: 1 round, 6 tracks, 0 searches, 31 reads, 31 distinct sources read from 31 origins.",
    );
    expect(text).toContain(
      "Findings a decision rests on: 2; 1 on two independent sources, 1 on one (each says why).",
    );
    const rec = readResearchRecord(root);
    expect(rec).toMatchObject({
      depth: "deep",
      completeness: "complete",
      method: { rounds: 1, tracks: 6, sources: 31, stop: STOP_WORDS["no-gaps"] },
    });
  });

  it("records a deep run below the source target as partial", async () => {
    const s = await deepRun();
    const { tool, ctx, root } = s;
    review(s, 1);
    await call(tool, ctx, { action: "round", gaps: [] });
    await call(tool, ctx, { action: "check", figures: [] });
    mkdirSync(join(root, "docs"), { recursive: true });
    writeFileSync(
      join(root, "docs", "research.md"),
      readFileSync(join(import.meta.dirname, "fixtures", "deep-report.md"), "utf8"),
    );
    const r = await call(tool, ctx, { action: "finish" });
    expect(r.content[0]?.text).toContain(
      "Below the Deep target of 30 distinct sources (0 read): recorded as partial",
    );
    expect(readResearchRecord(root)?.completeness).toBe("partial");
  });
});
