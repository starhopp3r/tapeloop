// Research depths (ADR 0014, Amendments, 2026-11-30): the three depths and their caps, the
// estimates and the balance check, the rounds' stopping rule, the source log, independence of
// sources, the two-source rule and the deep report's checks.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
  appendLog,
  classifyRead,
  DEEP_REPORT_SECTIONS,
  DEFAULT_RESEARCH_SETTINGS,
  decideRound,
  deepReportProblems,
  depthCap,
  depthOption,
  estimateDepth,
  forgetPages,
  loadPins,
  parserImage,
  type RunLedger,
  readLog,
  readResearchSettings,
  reportProblems,
  researchDirs,
  resetSteps,
  runProgress,
  type ServiceDeps,
  STOP_WORDS,
  selectDepth,
  sourceOrigin,
  tracksFor,
  twoSourceCount,
  twoSourceProblems,
  webRead,
  webSearch,
} from "../src/index.js";
import { tempDir } from "./helpers.ts";

const tmp = tempDir("tapeloop-research-depth-");
afterAll(() => tmp.cleanup());
const S = DEFAULT_RESEARCH_SETTINGS;

describe("the three depths", () => {
  it("have their own caps: Quick 75, Standard 150, Deep 300, each a setting", () => {
    expect(depthCap("quick", S)).toBe(75);
    expect(depthCap("standard", S)).toBe(150);
    expect(depthCap("deep", S)).toBe(300);
    const p = join(tmp.path, "tapeloop.json");
    writeFileSync(
      p,
      JSON.stringify({ research: { deepCreditCap: 500, quickCreditCap: 20, deepTrackSteps: 99 } }),
    );
    const s = readResearchSettings(p);
    expect(s.deepCreditCap).toBe(500);
    expect(s.quickCreditCap).toBe(20);
    expect(s.deepTrackSteps).toBe(20); // out of bounds: the default
    expect(s).toMatchObject({ deepRoundSteps: 10, checkSteps: 12, deepMinSources: 30 });
  });

  it("run the first 3, 5 or all (5 to 8) of the lead's list", () => {
    expect(tracksFor("quick", 8)).toBe(3);
    expect(tracksFor("standard", 8)).toBe(5);
    expect(tracksFor("deep", 8)).toBe(8);
    expect(tracksFor("quick", 2)).toBe(2);
  });

  it("estimate time and credits, never over the cap, and nothing without a key", () => {
    const deep = estimateDepth("deep", 6, S, 2, true);
    const std = estimateDepth("standard", 6, S, 2, true);
    const quick = estimateDepth("quick", 6, S, 2, true);
    // Deep: 6 tracks of 20, two later rounds of 4 tracks of 10, a check of 12.
    expect(deep.steps).toBe(6 * 20 + 2 * 4 * 10 + 12);
    expect(deep.creditsMost).toBe(297); // 212 steps at 1.4
    expect(estimateDepth("deep", 8, S, 2, true).creditsMost).toBe(300); // never over the cap
    expect(deep.creditsUsual).toBeLessThan(deep.creditsMost);
    expect(std.steps).toBe(5 * 12 + 6 + 12);
    expect(quick.steps).toBe(3 * 12 + 6 + 12);
    expect(deep.minutes).toBeGreaterThan(std.minutes);
    expect(std.minutes).toBeGreaterThan(quick.minutes);
    expect(estimateDepth("deep", 6, S, 2, false)).toMatchObject({
      creditsMost: 0,
      creditsUsual: 0,
    });
    expect(depthOption(deep, true)).toMatch(
      /^Deep: 6 tracks, up to 3 rounds, every figure re-checked · about \d+ min · usually about \d+ credits, at most 297 \(cap 300\) \(recommended\)$/,
    );
  });

  it("selects Deep unless the balance cannot cover it, then the deepest one it can", () => {
    const es = (["deep", "standard", "quick"] as const).map((d) => estimateDepth(d, 6, S, 2, true));
    expect(selectDepth(es, undefined)).toEqual({ depth: "deep" });
    expect(selectDepth(es, 932)).toEqual({ depth: "deep" });
    const std = es[1]?.creditsMost as number;
    expect(selectDepth(es, std)).toEqual({ depth: "standard", short: "deep" });
    expect(selectDepth(es, (es[2]?.creditsMost as number) + 1)).toEqual({
      depth: "quick",
      short: "deep",
    });
    expect(selectDepth(es, 3)).toEqual({ depth: "quick", short: "deep" });
    // Deep not offered (fewer than five questions): Standard is wanted, and no Deep is named.
    expect(selectDepth(es.slice(1), 932)).toEqual({ depth: "standard" });
    expect(selectDepth(es.slice(1), 80)).toEqual({ depth: "quick", short: "standard" });
  });
});

describe("a deep run's rounds", () => {
  const ledger = (o: Partial<RunLedger> = {}): RunLedger => ({
    run: "r",
    cap: 300,
    used: 40,
    reserved: 0,
    requests: 40,
    startedAt: "x",
    ...o,
  });
  const gap = {
    gaps: [{ gap: "the board's bus timing", decision: "run clock" }],
    contradictions: [],
  };

  it("open another round while a gap a decision depends on remains", () => {
    expect(decideRound(1, gap, ledger(), S)).toEqual({ open: true, round: 2 });
    expect(decideRound(2, gap, ledger(), S)).toEqual({ open: true, round: 3 });
    expect(
      decideRound(
        1,
        { gaps: [], contradictions: [{ claim: "A says 3.3 V, B 1.8 V", decision: "levels" }] },
        ledger(),
        S,
      ),
    ).toEqual({ open: true, round: 2 });
  });

  it("stop when no gap that matters remains, after three rounds, at the budget, or by the user", () => {
    expect(decideRound(1, { gaps: [], contradictions: [] }, ledger(), S)).toEqual({
      open: false,
      stop: "no-gaps",
    });
    // A gap no decision depends on does not count.
    expect(
      decideRound(1, { gaps: [{ gap: "trivia", decision: "" }], contradictions: [] }, ledger(), S),
    ).toEqual({
      open: false,
      stop: "no-gaps",
    });
    expect(decideRound(3, gap, ledger(), S)).toEqual({ open: false, stop: "rounds" });
    expect(decideRound(1, gap, ledger({ used: 297 }), S)).toEqual({ open: false, stop: "budget" });
    expect(decideRound(1, gap, ledger({ capReached: true }), S)).toEqual({
      open: false,
      stop: "budget",
    });
    expect(decideRound(1, gap, ledger({ stopped: true }), S)).toEqual({
      open: false,
      stop: "user",
    });
    expect(STOP_WORDS["no-gaps"]).toBe("the reviewer found no gap that matters to a decision");
    expect(STOP_WORDS.budget).toBe("the budget ended");
  });
});

describe("the source log", () => {
  it("counts distinct sources read and their origins, apart from searches, failures and refusals", () => {
    const runs = join(tmp.path, "runs");
    mkdirSync(runs, { recursive: true });
    const at = "2026-11-30T00:00:00.000Z";
    const e = (
      kind: "search" | "read" | "not-read" | "refused",
      target: string,
      round = 1,
      what?: string,
    ) =>
      appendLog(runs, "run-a", {
        at,
        kind,
        target,
        round,
        pass: "track",
        ...(kind === "read" ? { origin: sourceOrigin(target) } : {}),
        ...(what ? { what } : {}),
      });
    e("search", "tinytapeout");
    e("read", "https://github.com/a/x/blob/1/info.yaml", 1, "repository file");
    e("read", "https://github.com/a/x/blob/1/src/cpu.v", 1, "repository file");
    e("read", "https://tinytapeout.com/specs/clock/", 1, "page");
    e("read", "https://tinytapeout.com/specs/clock", 2, "page"); // the same source again
    e("read", "https://www.ti.com/lit/ds/x.pdf#page=3", 2, "document");
    e("not-read", "https://tinytapeout.com/specs/gf/");
    e("refused", "https://example.com");
    const p = runProgress(readLog(runs, "run-a"));
    expect(p).toMatchObject({
      searches: 1,
      reads: 5,
      sources: 4,
      origins: 3,
      notRead: 1,
      refused: 1,
      documents: 1,
    });
    expect(p.byRound[2]).toEqual({ reads: 2, sources: 1 });
  });

  it("names origins by GitHub owner or registrable domain", () => {
    expect(sourceOrigin("https://github.com/TinyTapeout/tt-demo-pcb")).toBe("github:tinytapeout");
    expect(sourceOrigin("https://raw.githubusercontent.com/Arlet/verilog-6502/x/ALU.v")).toBe(
      "github:arlet",
    );
    expect(sourceOrigin("https://app.tinytapeout.com/shuttles/ttgf26d")).toBe("tinytapeout.com");
    expect(sourceOrigin("https://www.cl.cam.ac.uk/x")).toBe("cam.ac.uk");
    expect(sourceOrigin("/tmp/a/datasheet.pdf")).toBe("local:datasheet.pdf");
  });

  it("reads what a tt_web_read answer says happened", () => {
    expect(classifyRead("Page https://x, read 2026-11-30 by Firecrawl (1 credit).")).toBe("read");
    expect(classifyRead("Not read: https://x: the address answered HTTP 404")).toBe("not-read");
    expect(classifyRead("Page https://x, read 2026-11-30 (again, at no cost).")).toBe("again");
    expect(classifyRead("This track's budget of 12 searches and reads is spent. Stop")).toBe(
      "refused",
    );
    expect(classifyRead("The check pass's 12 steps are spent. Stop")).toBe("refused");
  });
});

const L = (u: string) => `[source](${u})`;
const DEEP = (
  findings: string,
  method = `Three rounds, 7 tracks, 34 sources read from 15 origins, 120 credits used and 180 left; the gathering stopped because ${STOP_WORDS["no-gaps"]}. At the end the reviewer said the draft was complete for its decisions.`,
) =>
  [
    "# Research: a CPU",
    "",
    "Researched 2026-11-30 for tt_um_x, gf180mcuD.",
    "",
    "## Summary",
    "",
    "One. Two.",
    "",
    "## Brief",
    "",
    "Short.",
    "",
    "## Prior designs",
    "",
    "| Design | Tiles | Cells | Utilisation | Clock |",
    "|---|---|---|---|---|",
    "| A | 1x1 | 412 | 38% | 10 Hz |",
    "",
    "## Options",
    "",
    "| Option | Area | Speed |",
    "|---|---|---|",
    "| Accumulator | small | slow |",
    "",
    "Recommendation: the accumulator.",
    "",
    "## Requirements checklist",
    "",
    "- [ ] Top module name starts with tt_um_",
    "",
    "## Limits",
    "",
    "One tile is 340 x 160 µm on this template (info.yaml).",
    "",
    "## Testing",
    "",
    `Vectors from ${L("https://github.com/k/tests/blob/1/t.py")}.`,
    "",
    "## Pitfalls",
    "",
    "None.",
    "",
    "## Risks",
    "",
    "None.",
    "",
    "## Findings",
    "",
    "### F1. Q",
    "",
    findings,
    "",
    "## Checks",
    "",
    "None.",
    "",
    "## Conflicts with what we agreed",
    "",
    "None.",
    "",
    "## Open questions",
    "",
    "None.",
    "",
    "## Angles left out",
    "",
    "None.",
    "",
    "## Documents not read",
    "",
    "None.",
    "",
    "## Method",
    "",
    method,
    "",
    "## Sources",
    "",
    "- A",
  ].join("\n");

describe("the deep report", () => {
  const two = `- <a id="f1-1"></a>**F1.1** (decision: tile size) (claim) 1x1 ${L("https://github.com/a/x/blob/1/info.yaml")} and ${L("https://tinytapeout.com/chips/ttgf26a/")}.`;
  const one = `- <a id="f1-2"></a>**F1.2** (decision: run clock) 10 Hz ${L("https://github.com/a/x/blob/1/info.yaml")}.`;
  const oneSaid = `- <a id="f1-3"></a>**F1.3** (decision: pins) (one source: only the board's own repository says it) ${L("https://github.com/tinytapeout/pcb")}.`;
  const plain = `- <a id="f1-4"></a>**F1.4** background ${L("https://a.org/x")}.`;

  it("has every section in order and passes the common and deep checks", () => {
    const t = DEEP([two, oneSaid, plain].join("\n"));
    expect(reportProblems(t, DEEP_REPORT_SECTIONS)).toEqual([]);
    expect(deepReportProblems(t, "no-gaps")).toEqual([]);
    expect(twoSourceCount(t)).toEqual({ decision: 2, twoSources: 1, oneSource: 1 });
  });

  it("refuses a finding a decision rests on with one origin and no reason", () => {
    const t = DEEP([two, one].join("\n"));
    expect(twoSourceProblems(t)).toEqual([
      expect.stringContaining('F1.2 is marked "(decision …)" but cites one origin (github:a)'),
    ]);
  });

  it("refuses a report without a comparison table, an options table, linked test vectors or the stop reason", () => {
    const t = DEEP(two, "Two rounds and tracks, sources and credits.")
      .replace("| A | 1x1 | 412 | 38% | 10 Hz |", "")
      .replace("Recommendation: the accumulator.", "")
      .replace(
        `Vectors from ${L("https://github.com/k/tests/blob/1/t.py")}.`,
        "Vectors: none found.",
      );
    const p = deepReportProblems(t, "budget");
    expect(p.join("\n")).toContain('"## Prior designs" needs a table');
    expect(p.join("\n")).toContain('"## Options" needs a table');
    expect(p.join("\n")).toContain('"## Testing" needs the sources of test vectors');
    expect(p.join("\n")).toContain(`"${STOP_WORDS.budget}"`);
    expect(
      reportProblems(
        "# Research: x\n\n2026-11-30\n\n## Summary\n\nOne.\n",
        DEEP_REPORT_SECTIONS,
      ).join("\n"),
    ).toContain('no "## Prior designs" section');
  });
});

describe("reads logged by the service (the stubbed web)", () => {
  it("logs searches and reads per run, and reports an error page as not read", async () => {
    const t = tempDir("tapeloop-depth-svc-");
    try {
      const pin = loadPins().research;
      const dirs = researchDirs(t.path);
      const run = "research-depth-svc";
      const d: ServiceDeps = {
        dirs,
        settings: { ...DEFAULT_RESEARCH_SETTINGS },
        pin,
        key: "fc-TESTKEY0000aaaabbbbccccdddd",
        run: () => run,
        env: {
          TAPELOOP_TEST_WEB: join(import.meta.dirname, "fixtures", "research", "web"),
          TAPELOOP_RESEARCH_ROUND: "2",
        },
        cwd: t.path,
        image: parserImage(pin.parser, ["eng"], dirs.parser),
      };
      resetSteps();
      forgetPages();
      await webSearch(d, "uart framing", "web");
      const ok = await webRead(d, { target: "https://fixtures.tapeloop.test/uart-framing" });
      expect(ok).toMatch(
        /^Page https:\/\/fixtures\.tapeloop\.test\/uart-framing, read .* by Firecrawl/,
      );
      const missing = await webRead(d, { target: "https://fixtures.tapeloop.test/specs/gf/" });
      expect(missing).toContain(
        "Not read: https://fixtures.tapeloop.test/specs/gf/: the address answered HTTP 404",
      );
      await webRead(d, { target: "https://fixtures.tapeloop.test/uart-framing", pages: "1" }); // again, free
      const log = readLog(dirs.runs, run);
      expect(log.map((e) => [e.kind, e.round])).toEqual([
        ["search", 2],
        ["read", 2],
        ["not-read", 2],
      ]);
      expect(log[1]).toMatchObject({ origin: "tapeloop.test", what: "page" });
    } finally {
      t.cleanup();
    }
  });
});
