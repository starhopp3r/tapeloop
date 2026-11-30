// The grilling's decision map (ADR 0008 and ADR 0014, Amendments, 2026-11-30): every default topic
// mapped or dropped with a reason, the batch of known decisions per topic, judgment decisions one at a
// time with their costs, follow-ups asked next, the progress line, "That's enough" marking the rest
// assumed, and the summary.
import { afterAll, describe, expect, it } from "vitest";
import {
  ALL_CORRECT,
  addDecision,
  answerDecision,
  askQuestion,
  confirmBatch,
  confirmQuestion,
  DEFAULT_TOPICS,
  decisionLines,
  ENOUGH,
  grillProgress,
  KNOWN_MAX,
  knownSource,
  type MapInput,
  mapProblems,
  type NextStep,
  newMap,
  nextStep,
  RESEARCH_FIRST,
  readMap,
  sayEnough,
  summarize,
  summaryText,
  writeMap,
} from "../src/index.js";
import { tempDir } from "./helpers.ts";

const tmp = tempDir("tapeloop-grill-");
afterAll(() => tmp.cleanup());

const TOPICS = DEFAULT_TOPICS.filter((t) => t.id !== "speed" && t.id !== "risks").map((t) => ({
  id: t.id,
  title: t.title,
}));
const OPT = (label: string, cost: string) => ({ label, cost });

function input(): MapInput {
  return {
    design: "an 8-bit CPU on one GF180 tile",
    process: "light",
    topics: TOPICS,
    dropped: [
      { topic: "speed", reason: "the run clock settles it under Clock and reset" },
      { topic: "risks", reason: "folded into each topic's decisions" },
    ],
    decisions: [
      {
        id: "goal",
        topic: "purpose",
        question: "What is it for?",
        kind: "judgment",
        proposal: "Learn CPU design",
        options: [
          OPT("Learn CPU design", "none"),
          OPT("Fastest CPU possible", "more area, harder timing"),
        ],
      },
      {
        id: "top-ports",
        topic: "pins",
        question: "Top module ports",
        kind: "known",
        proposal: "the fixed Tiny Tapeout port list",
        source: "src/project.v",
      },
      {
        id: "uio-dir",
        topic: "pins",
        question: "uio directions",
        kind: "known",
        proposal: "set by uio_oe",
        source: "src/project.v",
      },
      {
        id: "program-source",
        topic: "pins",
        question: "Where do programs come from?",
        kind: "judgment",
        proposal: "External program bus",
        options: [
          OPT("External program bus", "needs a companion board"),
          OPT("Built-in ROM", "ROM takes area"),
        ],
      },
      {
        id: "isa",
        topic: "behaviour",
        question: "Which instruction set?",
        kind: "judgment",
        proposal: "Custom 8-bit",
        options: [
          OPT("Custom 8-bit", "no toolchain"),
          OPT("RISC-V RV32E subset", "more area, a real toolchain"),
        ],
      },
      {
        id: "reset",
        topic: "clock-reset",
        question: "Reset style",
        kind: "known",
        proposal: "synchronous, active low rst_n",
        source: "the template's src/project.v",
      },
      {
        id: "tiles",
        topic: "area",
        question: "Tile budget",
        kind: "known",
        proposal: "1x1",
        source: "info.yaml and docs/agents/tapeloop.md",
      },
      {
        id: "tests",
        topic: "testing",
        question: "Test driver",
        kind: "known",
        proposal: "cocotb through the top module's pins",
        source: "test/Makefile",
      },
      {
        id: "demo",
        topic: "demo",
        question: "How is it shown working?",
        kind: "judgment",
        proposal: "LEDs on uo",
        options: [OPT("LEDs on uo", "no bus visible"), OPT("Logic analyser", "needs equipment")],
      },
      {
        id: "no-ram",
        topic: "scope",
        question: "Data RAM",
        kind: "known",
        proposal: "none in this tile",
        source: "default: the 1x1 budget leaves no room for RAM",
      },
    ],
  };
}

describe("the decision map", () => {
  it("needs every default topic mapped or dropped with a reason, and options with costs", () => {
    expect(mapProblems(input())).toEqual([]);
    const bad = input();
    bad.dropped = [{ topic: "speed", reason: "" }];
    bad.decisions[0] = {
      ...(bad.decisions[0] as MapInput["decisions"][number]),
      options: [OPT("Learn CPU design", "")],
    };
    const p = mapProblems(bad).join("\n");
    expect(p).toContain('topic "speed" (Speed) is neither mapped nor dropped with a reason');
    expect(p).toContain('topic "risks"');
    expect(p).toContain('decision "goal" needs two to five options');
    const known = input();
    delete known.decisions[1]?.source;
    expect(mapProblems(known).join("\n")).toContain("say where the answer comes from");
  });

  it("asks topic by topic: the known batch first, then each judgment alone, with the progress", () => {
    const m = newMap(input());
    let s = nextStep(m);
    expect(s).toMatchObject({ kind: "ask", decision: { id: "goal" } });
    expect(grillProgress(m)).toBe("Topic 1 of 8: Purpose and use, 1 decision left here, 10 in all");
    const q = askQuestion(m, (s as Extract<NextStep, { kind: "ask" }>).decision);
    expect(q.prompt.split("\n")[0]).toBe(
      "Topic 1 of 8: Purpose and use, 1 decision left here, 10 in all",
    );
    expect(q.options.map((o) => o.label)).toEqual([
      "Learn CPU design (recommended)",
      "Fastest CPU possible",
      RESEARCH_FIRST,
      ENOUGH,
    ]);
    expect(q.options[1]?.description).toBe("more area, harder timing");
    answerDecision(m, "goal", "Learn CPU design (recommended)");
    s = nextStep(m);
    expect(s.kind).toBe("confirm");
    const c = confirmQuestion(
      m,
      (s as Extract<NextStep, { kind: "confirm" }>).topic,
      (s as Extract<NextStep, { kind: "confirm" }>).decisions,
    );
    expect(c.prompt).toContain(
      "Topic 2 of 8: Inputs, outputs and pins, 3 decisions left here, 9 in all",
    );
    expect(c.prompt).toContain("I will assume these; say if any is wrong");
    expect(c.prompt).toContain(
      "1. Top module ports: the fixed Tiny Tapeout port list (src/project.v)",
    );
    expect(c.options.map((o) => o.label)).toEqual([ALL_CORRECT, ENOUGH]);
    confirmBatch(m, ["top-ports", "uio-dir"]);
    expect(nextStep(m)).toMatchObject({ kind: "ask", decision: { id: "program-source" } });
  });

  it("asks a follow-up an answer opened before going on", () => {
    const m = newMap(input());
    answerDecision(m, "goal", "Fastest CPU possible");
    const problems = addDecision(m, {
      id: "fetch-width",
      topic: "behaviour",
      question: "How wide is the program fetch?",
      kind: "judgment",
      proposal: "8 bits",
      options: [OPT("8 bits", "8 input pins"), OPT("4 bits, two beats", "half the speed")],
      after: "goal",
    });
    expect(problems).toEqual([]);
    const s = nextStep(m);
    expect(s).toMatchObject({ kind: "ask", decision: { id: "fetch-width" } });
    expect(askQuestion(m, (s as Extract<NextStep, { kind: "ask" }>).decision).prompt).toContain(
      'Your answer to "What is it for?" opened this.',
    );
    expect(
      addDecision(m, {
        id: "x",
        topic: "pins",
        question: "q",
        kind: "known",
        proposal: "p",
        source: "src/project.v",
      }),
    ).toEqual([expect.stringContaining("say which answer opened it")]);
  });

  it('marks everything left assumed, not agreed, on "That\'s enough", and asks nothing more', () => {
    const m = newMap(input());
    answerDecision(m, "goal", "Learn CPU design");
    confirmBatch(m, ["top-ports", "uio-dir"]);
    answerDecision(m, "program-source", RESEARCH_FIRST);
    const assumed = sayEnough(m);
    expect(assumed.map((d) => d.id)).toEqual(["isa", "reset", "tiles", "tests", "demo", "no-ram"]);
    expect(nextStep(m)).toEqual({ kind: "done" });
    const s = summarize(m);
    expect(s.agreed.map((d) => d.id)).toEqual(["goal", "top-ports", "uio-dir"]);
    expect(s.open.map((d) => d.id)).toEqual(["program-source"]);
    expect(s.assumed).toHaveLength(6);
    const text = summaryText(m);
    expect(text).toContain("Agreed (3):");
    expect(text).toContain("Assumed, not agreed (6):");
    expect(text).toContain(
      "Open questions handed to research (1):\n- Where do programs come from?",
    );
    const lines = decisionLines(m);
    expect(lines[0]).toBe("- **Agreed — Purpose and use: What is it for?** Learn CPU design");
    expect(lines.find((l) => l.includes("Which instruction set?"))).toBe(
      "- **Assumed — Behaviour and protocol: Which instruction set?** Custom 8-bit (assumed, not agreed: the user said that's enough)",
    );
    expect(lines.find((l) => l.includes("programs"))).toContain("**Open — ");
  });

  it("is kept in .tapeloop/grilling.json", () => {
    const m = newMap(input());
    writeMap(tmp.path, m);
    expect(readMap(tmp.path)?.decisions).toHaveLength(10);
  });
});

describe("what counts as known (found in the real run of 2026-11-30)", () => {
  it("needs a file or document as its source, or a stated default, and one decision per item", () => {
    expect(knownSource("src/project.v")).toBe(true);
    expect(knownSource("info.yaml and docs/agents/tapeloop.md")).toBe(true);
    expect(knownSource("https://tinytapeout.com/specs/clock/")).toBe(true);
    expect(
      knownSource("default: inputs from switches are synchronised; a beginner cannot judge it"),
    ).toBe(true);
    expect(knownSource("Design assumption: demonstrate real addressing")).toBe(false);
    expect(knownSource("src/config.json and design assumption: include transport costs")).toBe(
      false,
    );
    expect(
      knownSource("Custom parallel protocol proposal; SPI follows pin-planning/PINOUTS.md."),
    ).toBe(false);
    expect(knownSource("User's answer to performance-objective.")).toBe(false);
    const m = input();
    m.decisions.push({
      id: "bundle",
      topic: "behaviour",
      question: "Baseline functionality",
      kind: "known",
      proposal: "x".repeat(KNOWN_MAX + 1),
      source: "Design assumption for the custom option",
    });
    const p = mapProblems(m).join("\n");
    expect(p).toContain('decision "bundle" is known, but its source');
    expect(p).toContain("one decision per item");
  });
});
