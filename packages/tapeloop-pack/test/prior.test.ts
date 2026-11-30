// Prior designs in the pack (ADR 0014, Amendments, 2026-11-30, prior-design figures), with the tools
// stubbed: tt_prior_figures' answer and its "Not published" rule, and hardening on request: the
// /harden-prior offer handed to the agent, the one confirmation and what it shows, refusals before
// it (tools not ready, a private repository, no UI), a declined harden, a failed one reported with
// its reason, a passed one labelled "hardened locally", and the guard keeping it from sub-agents.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createEventBus, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import {
  DEFAULT_RESEARCH_SETTINGS,
  type DoctorCheck,
  loadPins,
  type PriorDesign,
  parserImage,
  researchDirs,
  type ServiceDeps,
} from "@tapeloop/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createdFixture, isolateGit, tempDir } from "../../shared/test/helpers.ts";
import { subagentBlockedTool } from "../extensions/guard/index.ts";
import { createResearch } from "../extensions/research/index.ts";
import { currentRun } from "../extensions/research/state.ts";

const tmp = tempDir("tapeloop-pack-prior-");
let restoreGit: () => void;
beforeAll(() => {
  restoreGit = isolateGit(tmp.path);
});
afterAll(() => {
  restoreGit();
  tmp.cleanup();
});
let n = 0;

type Result = { content: { text: string }[]; details: Record<string, unknown>; isError?: boolean };
type Tool = { name: string; execute: (...a: unknown[]) => Promise<Result> };

function fakePi() {
  const tools = new Map<string, Tool>();
  const commands = new Map<string, { handler: (a: string, c: unknown) => Promise<void> }>();
  const sent: string[] = [];
  const pi = {
    events: createEventBus(),
    registerTool: (t: Tool) => tools.set(t.name, t),
    registerCommand: (name: string, c: { handler: (a: string, c: unknown) => Promise<void> }) =>
      commands.set(name, c),
    registerFlag: () => {},
    getFlag: () => undefined,
    on: () => {},
    sendUserMessage: (t: string) => sent.push(t),
  } as unknown as ExtensionAPI;
  return { pi, tools, commands, sent };
}

function deps(home: string, root: string): ServiceDeps {
  const pin = loadPins().research;
  const dirs = researchDirs(home);
  return {
    dirs,
    settings: { ...DEFAULT_RESEARCH_SETTINGS },
    pin,
    run: () => currentRun({}),
    env: {},
    cwd: root,
    image: parserImage(pin.parser, ["eng"], dirs.parser),
  };
}

function ctxFor(cwd: string, confirm = true, mode = "rpc") {
  const asked: { title: string; message: string }[] = [];
  const notes: string[] = [];
  return {
    asked,
    notes,
    ctx: {
      cwd,
      mode,
      hasUI: mode !== "print" && mode !== "json",
      isIdle: () => true,
      ui: {
        confirm: async (title: string, message: string) => {
          asked.push({ title, message });
          return confirm;
        },
        select: async (_t: string, o: string[]) => o[0],
        notify: (m: string) => notes.push(m),
        setStatus: () => {},
      },
    },
  };
}

const DESIGN: PriorDesign = {
  shuttle: "tt06",
  pdk: "sky130A",
  project: "tt_um_y",
  title: "Seven segments",
  tiles: "1x1",
  repo: "TinyTapeout/tinytapeout-06",
  commit: "a0a6d975825bfad0ffda6e3a2d4319b73990bdf0",
  folder: "projects/tt_um_y",
  read: "2026-11-30",
  origin: { repo: "someone/sevenseg", commit: "1111111111111111111111111111111111111111" },
  stats: {
    source: "stats",
    logicCells: 399,
    coreArea: 16493.3,
    flowUtilisation: 0.25,
    setupSlack: 0,
    slackIsWns: true,
    clockPeriod: 20,
  },
  notes: [],
};

describe("tt_prior_figures", () => {
  it("answers with the figures, the row and its label, and says when the design is on another PDK", async () => {
    const root = createdFixture("gf", join(tmp.path, `p${++n}`));
    const home = join(tmp.path, `h${n}`);
    const f = fakePi();
    createResearch(f.pi, {
      deps: () => deps(home, root),
      prior: async () => DESIGN,
      klayout: () => undefined,
    });
    const r = await (f.tools.get("tt_prior_figures") as Tool).execute(
      "1",
      { shuttle: "tt06", project: "tt_um_y" },
      undefined,
      undefined,
      ctxFor(root).ctx,
    );
    const t = r.content[0]?.text ?? "";
    expect(t).toContain(
      "Published stats (https://github.com/TinyTapeout/tinytapeout-06/blob/a0a6d975825bfad0ffda6e3a2d4319b73990bdf0/projects/tt_um_y/stats/metrics.csv): 399 logic cells",
    );
    expect(t).toContain(
      "It is on sky130A, not this project's gf180mcuD: its figures are not directly comparable",
    );
    expect(t).toContain(
      "| Seven segments | tt06, sky130A (another PDK: not directly comparable) | 1x1 | 399 |",
    );
    expect(t).toContain("published in the shuttle repository's stats");
    expect(t).toContain("still not evidence for any stage of this design");
  });

  it('says a "Not published" paragraph must name both the stats folder and the layout as checked', async () => {
    const root = createdFixture("gf", join(tmp.path, `p${++n}`));
    const f = fakePi();
    createResearch(f.pi, {
      deps: () => deps(join(tmp.path, `h${n}`), root),
      prior: async () => {
        const { stats: _none, ...rest } = DESIGN;
        return {
          ...rest,
          notes: ["no stats/metrics.csv in …", "no layout (tt_um_y.oas or .gds) in …"],
        };
      },
      klayout: () => undefined,
    });
    const r = await (f.tools.get("tt_prior_figures") as Tool).execute(
      "1",
      { shuttle: "tt06", project: "tt_um_y" },
      undefined,
      undefined,
      ctxFor(root).ctx,
    );
    expect(r.content[0]?.text).toContain(
      'A "Not published" paragraph for this design must say that the shuttle repository\'s stats folder and its layout were both checked',
    );
  });
});

describe("hardening a prior design on request", () => {
  const OK: DoctorCheck[] = [];
  function setup(o: { blockers?: DoctorCheck[]; publicRepo?: boolean; passed?: boolean } = {}) {
    const root = createdFixture("gf", join(tmp.path, `p${++n}`));
    const home = join(tmp.path, `h${n}`);
    const work = join(tmp.path, `w${n}`);
    mkdirSync(work, { recursive: true });
    const f = fakePi();
    const ran: string[] = [];
    createResearch(f.pi, {
      deps: () => deps(home, root),
      klayout: () => undefined,
      harden: {
        doctor: async () => o.blockers ?? OK,
        facts: async () => ({ public: o.publicRepo ?? true, licence: "Apache-2.0", sizeKB: 120 }),
        prepare: async () => {
          ran.push("prepare");
          return {
            work,
            repo: "someone/sap",
            commit: "d01698d87ac8e777d2383236f59a4ebafa14e362",
            licence: "Apache-2.0",
            top: "tt_um_sap",
            tiles: "1x1",
            sources: ["sap.v"],
            clockPeriod: 100,
            taken: ["info.yaml (top module, tiles, source list)", "src/sap.v"],
            leftOut: ["test/Makefile", "test/test.py"],
          };
        },
        run: (async () => {
          ran.push("harden");
          if (o.passed !== false) {
            mkdirSync(join(work, "runs", "wokwi", "final"), { recursive: true });
            writeFileSync(
              join(work, "runs", "wokwi", "final", "metrics.json"),
              JSON.stringify({
                design__instance__count__stdcell: 900,
                design__instance__area__stdcell: 20000,
                "design__instance__count__class:tap_cell": 348,
                "design__instance__area__class:tap_cell": 1500,
                design__core__area: 51967,
                timing__setup__ws: 61.2,
                timing__hold__ws: 0.3,
              }),
            );
          }
          return {
            tool: "tt_harden",
            passed: o.passed !== false,
            cancelled: false,
            headline: "x",
            command: "x",
            log: "x",
            exitCode: o.passed === false ? 1 : 0,
            steps: [],
            summary: {
              stage: "harden",
              passed: o.passed !== false,
              drc: {},
              warnings: [],
              errors:
                o.passed === false
                  ? [
                      {
                        message: "[GPL-0301] Utilization 146.959 % exceeds 100%",
                        path: "x",
                        line: 1,
                      },
                    ]
                  : [],
              reports: "x",
              ...(o.passed === false ? { failedAt: "OpenROAD.GlobalPlacement" } : {}),
            },
          };
        }) as never,
      },
    });
    const tool = f.tools.get("tt_prior_harden") as Tool;
    const go = (c: ReturnType<typeof ctxFor>) =>
      tool.execute(
        "1",
        { repo: "someone/sap", commit: "d01698d87ac8e777d2383236f59a4ebafa14e362" },
        undefined,
        undefined,
        c.ctx,
      );
    return { root, f, ran, go };
  }

  it("is offered by /harden-prior, which hands the request to the agent (so Esc can stop it)", async () => {
    const { f, root } = setup();
    const c = ctxFor(root);
    await f.commands
      .get("harden-prior")
      ?.handler("someone/sap@d01698d87ac8e777d2383236f59a4ebafa14e362", c.ctx);
    expect(f.sent).toEqual([
      "Harden the prior design someone/sap at d01698d87ac8e777d2383236f59a4ebafa14e362 locally with tt_prior_harden (I asked), then add its row to docs/research.md's prior-designs table.",
    ]);
    await f.commands.get("harden-prior")?.handler("someone/sap@main", c.ctx);
    expect(f.sent).toHaveLength(1);
    expect(c.notes[0]).toContain("owner/repo@commit");
  });

  it("asks once, showing the design, the commit, the licence, the time and what is downloaded, then hardens", async () => {
    const { go, ran, root } = setup();
    const c = ctxFor(root);
    const r = await go(c);
    expect(c.asked).toHaveLength(1);
    const m = c.asked[0]?.message ?? "";
    expect(c.asked[0]?.title).toBe("Harden a prior design locally?");
    expect(m).toContain(
      "Design: someone/sap at d01698d87ac8e777d2383236f59a4ebafa14e362 (licence: Apache-2.0).",
    );
    expect(m).toContain(
      "Downloads: the design's source archive from GitHub (the repository is about 120 KB",
    );
    expect(m).toContain("Time: about 10 to 30 minutes");
    expect(m).toContain(
      "its scripts, Makefiles and tests are not, and nothing from it runs outside LibreLane's container",
    );
    expect(ran).toEqual(["prepare", "harden"]);
    const t = r.content[0]?.text ?? "";
    expect(t).toContain("| someone/sap (tt_um_sap) | this project's flow, gf180mcuD | 1x1 | 552 |");
    expect(t).toContain("hardened locally");
    expect(t).toContain("setup +61.20 ns, hold +0.30 ns at 100 ns");
    expect(t).toContain("Licence: Apache-2.0");
    expect(t).toContain("Left out: 2 files");
    // This project has no harden yet: no row of its own, and it says so.
    expect(t).toContain("This project has no harden yet");
  });

  it("puts this project's own row beside it, by the same definitions, when it has a harden", async () => {
    const { go, root } = setup();
    mkdirSync(join(root, "runs", "wokwi", "final"), { recursive: true });
    writeFileSync(
      join(root, "runs", "wokwi", "final", "metrics.json"),
      JSON.stringify({
        design__instance__count__stdcell: 700,
        design__instance__area__stdcell: 15000,
        "design__instance__count__class:tap_cell": 348,
        "design__instance__area__class:tap_cell": 1500,
        design__core__area: 51967,
        timing__setup__ws: 2.9,
        timing__hold__ws: 0.4,
      }),
    );
    const t = (await go(ctxFor(root))).content[0]?.text ?? "";
    expect(t).toContain(
      "| this project, its last harden | this project's flow, gf180mcuD | 1x1 | 352 | 26.0% |",
    );
    expect(t).toContain("the prior design's beside this project's own (the same definitions");
  });

  it("reports a failed harden with its reason, and guesses nothing", async () => {
    const { go, root } = setup({ passed: false });
    const r = await go(ctxFor(root));
    const t = r.content[0]?.text ?? "";
    expect(t).toContain(
      "failed: failed at OpenROAD.GlobalPlacement: [GPL-0301] Utilization 146.959 % exceeds 100%",
    );
    expect(t).toContain(
      "| not hardened | not hardened | not hardened | hardened locally: failed at OpenROAD.GlobalPlacement",
    );
  });

  it("runs nothing when declined, when the tools are not ready, for a private repository, or with no one to ask", async () => {
    const declined = setup();
    const c = ctxFor(declined.root, false);
    expect((await declined.go(c)).details.declined).toBe(true);
    expect(declined.ran).toEqual([]);
    const blocked = setup({
      blockers: [{ id: "docker", name: "Docker", status: "fail", detail: "Docker is not running" }],
    });
    const cb = ctxFor(blocked.root);
    const rb = await blocked.go(cb);
    expect(rb.isError).toBe(true);
    expect(rb.content[0]?.text).toContain("Run /doctor");
    expect(cb.asked).toHaveLength(0);
    const priv = setup({ publicRepo: false });
    const cp = ctxFor(priv.root);
    expect((await priv.go(cp)).content[0]?.text).toContain("not a public repository");
    expect(cp.asked).toHaveLength(0);
    const print = setup();
    expect((await print.go(ctxFor(print.root, true, "print"))).isError).toBe(true);
    expect(print.ran).toEqual([]);
  });

  it("is never run by a sub-agent", () => {
    expect(subagentBlockedTool("tt_prior_harden")).toBe(true);
    expect(subagentBlockedTool("tt_prior_figures")).toBe(false);
  });
});
