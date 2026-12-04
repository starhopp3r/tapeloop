// TapeLoop's UI through the real launcher in a pseudo-terminal: the banner, rail and footer in each
// state, the dashboard overlay and a running harden's tool row. (The no-model wording is in the
// pi-upgrade-gate suite.)
//
// With TAPELOOP_CAPTURE_DIR set, it also records the raw terminal output of every screen (all four
// templates in every state, two widths, both themes, two colour depths, the working and dashboard
// screens) into that directory with an index.json, for replay in a terminal emulator. Captures run
// only when asked: they take a minute.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isolateGit } from "../../../shared/test/helpers.ts";
import {
  buildState,
  TEMPLATE_IDS,
  UI_STATES,
  type UiState,
} from "../../../tapeloop-pack/test/ui-states.ts";
import { BANNER_DRAWN, makeSandbox, type Sandbox } from "../helpers.ts";
import { PtySession } from "../pty.ts";

const CAPTURE_TOOLS = join(import.meta.dirname, "..", "fixtures", "capture-tools.ts");
const CAPTURE_DIR = process.env.TAPELOOP_CAPTURE_DIR;
const settle = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Screen {
  label: string;
  template?: string;
  state: UiState;
  screen: "welcome" | "working" | "dashboard" | "no-model";
  cols: number;
  rows: number;
  theme: "dark" | "light";
  depth: "truecolor" | "256";
  /** Keys after the dashboard opens: select a stage and open its detail. */
  keys?: string[];
}

let sb: Sandbox;
let restoreGit: () => void;
beforeAll(() => {
  sb = makeSandbox();
  restoreGit = isolateGit(sb.root);
});
afterAll(() => {
  restoreGit();
  sb.cleanup();
});

/** Runs one screen and returns the session after it settles. The caller quits it. */
async function show(s: Screen): Promise<PtySession> {
  const cwd =
    s.template === undefined
      ? join(sb.root, "nowhere")
      : buildState(s.template, s.state, join(sb.root, `${s.label}`), Date.now() - 5 * 60_000);
  mkdirSync(cwd, { recursive: true });
  const env: Record<string, string> = s.depth === "truecolor" ? { COLORTERM: "truecolor" } : {};
  const args =
    s.theme === "light" ? ["--use-theme", "tapeloop-light"] : ["--use-theme", "tapeloop-dark"];
  if (s.screen === "working") {
    env.TAPELOOP_TEST_TOOL = "capture_harden";
    if (s.state === "failed") env.TAPELOOP_CAPTURE_OUTCOME = "failed";
    args.push("-e", CAPTURE_TOOLS);
  }
  const session =
    s.screen === "no-model"
      ? new PtySession({ ...sb, cwd }, ["--tui-mode", "regular", ...args], env, {
          raw: true,
          cols: s.cols,
          rows: s.rows,
        })
      : new PtySession({ ...sb, cwd }, args, env, { cols: s.cols, rows: s.rows });
  if (s.screen === "no-model") await session.waitForText("Warning:");
  else await session.waitForMatch(BANNER_DRAWN);
  if (s.screen === "working") {
    session.write("harden the design\r");
    await session.waitForText(s.state === "failed" ? "pong from faux model" : "step 35/74");
  }
  if (s.screen === "dashboard") {
    await settle(500);
    await session.command("/dash");
    await session.waitForText("Dashboard");
    for (const k of s.keys ?? []) {
      session.write(k);
      await settle(120);
    }
  }
  await settle(800);
  return session;
}

const DOWN = "\x1b[B";

/** The stage index the dashboard opens on for a state, in registry order. */
function detailKeys(template: string, state: UiState): string[] | undefined {
  const analog = template === "sky-analog";
  const index: Partial<Record<UiState, number>> = analog
    ? { failed: 5, disagreement: 5, stale: 5, "viewer-failure": 11 }
    : { failed: 4, disagreement: 4, stale: 3, "viewer-failure": 8 };
  const i = index[state];
  return i === undefined ? undefined : [...Array(i).fill(DOWN), "\r"];
}

describe("TapeLoop's UI in a real terminal", () => {
  it("shows the banner, how to start a project and the footer outside a project", async () => {
    const s = await show({
      label: "t-outside",
      state: "outside",
      screen: "welcome",
      cols: 100,
      rows: 30,
      theme: "dark",
      depth: "truecolor",
    });
    const text = s.text();
    await s.quit();
    expect(text).toContain("████████╗");
    expect(text).not.toContain("Chip design harness");
    expect(text).toContain("No Tiny Tapeout project here");
    expect(text).toContain("no project · /new-project");
    expect(text).not.toMatch(/theme.*(not found|invalid)/i);
  });

  it("says where it stopped when a wait runs out: the screen as drawn now and the end of the output", async () => {
    const s = await show({
      label: "t-wait",
      state: "outside",
      screen: "welcome",
      cols: 100,
      rows: 30,
      theme: "dark",
      depth: "truecolor",
    });
    s.write("typed last");
    await s.waitForText("typed last");
    const why = await s.waitForText("never shown", 300).then(
      () => "",
      (e: Error) => e.message,
    );
    await s.quit();
    const [head = "", screen = "", tail = ""] = why.split(
      /; the screen now:\n|\n--- the last of the output:\n/,
    );
    expect(head).toBe('timed out waiting for "never shown"');
    // The screen is the terminal's rows, with the editor holding what was typed last.
    expect(screen.split("\n")).toHaveLength(30);
    expect(screen).toContain("typed last");
    expect(tail.length).toBeLessThanOrEqual(3000);
    expect(tail).toContain("typed last");
  });

  it("shows the project card, the rail and the running stage in a project", async () => {
    const s = await show({
      label: "t-progress",
      template: "sky",
      state: "progress",
      screen: "welcome",
      cols: 100,
      rows: 30,
      theme: "dark",
      depth: "truecolor",
    });
    const text = s.text();
    await s.quit();
    expect(text).toContain("tt_um_octocat_adder");
    expect(text).toContain("next: Harden to GDS (running)");
    expect(text).toMatch(
      /info {3}spec {3}rtl {4}test {3}harden gl {5}docs {3}check {2}viewer submit/,
    );
    expect(text).toMatch(/harden ◉ running since \d\d:\d\d/);
  });

  it("streams a running harden as one header, its step and a progress bar", async () => {
    const s = await show({
      label: "t-working",
      template: "sky",
      state: "progress",
      screen: "working",
      cols: 100,
      rows: 30,
      theme: "dark",
      depth: "truecolor",
    });
    const text = s.text();
    await s.quit();
    expect(text).toMatch(/▾ tt_harden {2}running · 00:\d\d/);
    expect(text).toContain("step 35/74  detailed routing");
    expect(text).toMatch(/━+┄+ {2}47%/);
    // The compact header starts with the project's title (ADR 0006, Amendments, 2026-11-24).
    expect(text).toContain(" Adder · tt_um_octocat_adder · sky130A · 1x1");
    expect(text).not.toContain("TapeLoop  Adder");
  });

  it("opens the dashboard with /dash", async () => {
    const s = await show({
      label: "t-dash",
      template: "sky",
      state: "viewer-failure",
      screen: "dashboard",
      cols: 100,
      rows: 40,
      theme: "dark",
      depth: "truecolor",
      keys: detailKeys("sky", "viewer-failure") ?? [],
    });
    const text = s.text();
    await s.quit();
    expect(text).toContain("Dashboard · Adder");
    expect(text).toContain("missing artifact");
    expect(text).toContain("TapeLoop can start a fresh run of the gds workflow");
  });
});

describe.skipIf(!CAPTURE_DIR)("captures for replay (TAPELOOP_CAPTURE_DIR)", () => {
  const screens: Screen[] = [];
  const add = (s: Omit<Screen, "label" | "rows"> & { rows?: number }) =>
    screens.push({
      rows: 34,
      ...s,
      label: [s.template ?? "none", s.state, s.screen, s.cols, s.theme, s.depth].join("-"),
    } as Screen);
  for (const template of TEMPLATE_IDS) {
    for (const state of UI_STATES) {
      add({
        template: state === "outside" ? undefined : template,
        state,
        screen: "welcome",
        cols: 100,
        theme: "dark",
        depth: "truecolor",
      } as Screen);
    }
  }
  for (const template of ["sky", "sky-analog"]) {
    for (const state of ["outside", "progress", "ready"] as UiState[]) {
      add({
        template: state === "outside" ? undefined : template,
        state,
        screen: "welcome",
        cols: 60,
        theme: "dark",
        depth: "truecolor",
      } as Screen);
    }
    for (const state of ["progress", "failed", "ready"] as UiState[]) {
      add({
        template,
        state,
        screen: "welcome",
        cols: 100,
        theme: "light",
        depth: "truecolor",
      } as Screen);
    }
    for (const state of [
      "ready",
      "failed",
      "disagreement",
      "stale",
      "viewer-failure",
    ] as UiState[]) {
      const keys = detailKeys(template, state);
      add({
        template,
        state,
        screen: "dashboard",
        cols: 100,
        rows: 42,
        theme: "dark",
        depth: "truecolor",
        ...(keys ? { keys } : {}),
      } as Screen);
    }
  }
  add({
    template: "sky",
    state: "ready",
    screen: "welcome",
    cols: 100,
    theme: "dark",
    depth: "256",
  } as Screen);
  add({
    template: "sky",
    state: "ready",
    screen: "welcome",
    cols: 50,
    theme: "dark",
    depth: "truecolor",
  } as Screen);
  // The banner at every width in both themes.
  for (const [cols, theme] of [
    [50, "dark"],
    [60, "light"],
    [50, "light"],
    [34, "dark"],
    [34, "light"],
  ] as const) {
    add({
      template: "sky",
      state: "progress",
      screen: "welcome",
      cols,
      theme,
      depth: "truecolor",
    } as Screen);
  }
  add({
    template: "sky",
    state: "progress",
    screen: "working",
    cols: 100,
    theme: "dark",
    depth: "truecolor",
  } as Screen);
  add({
    template: "sky",
    state: "failed",
    screen: "working",
    cols: 100,
    theme: "dark",
    depth: "truecolor",
  } as Screen);
  add({
    template: "sky",
    state: "progress",
    screen: "working",
    cols: 80,
    theme: "light",
    depth: "truecolor",
  } as Screen);
  add({
    state: "outside",
    screen: "no-model",
    cols: 100,
    theme: "dark",
    depth: "truecolor",
  } as Screen);

  it(`records ${screens.length} screens`, { timeout: 600_000 }, async () => {
    const dir = CAPTURE_DIR as string;
    mkdirSync(dir, { recursive: true });
    const index: (Screen & { file: string })[] = [];
    for (let i = 0; i < screens.length; i += 6) {
      await Promise.all(
        screens.slice(i, i + 6).map(async (s) => {
          const session = await show(s);
          const file = `${s.label}.raw`;
          writeFileSync(join(dir, file), session.raw);
          index.push({ ...s, file });
          await session.quit();
        }),
      );
    }
    index.sort((a, b) => screens.indexOf(a) - screens.indexOf(b));
    writeFileSync(join(dir, "index.json"), `${JSON.stringify(index, null, 2)}\n`);
    expect(index).toHaveLength(screens.length);
  });
});
