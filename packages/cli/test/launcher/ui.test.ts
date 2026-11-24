// TapeLoop's UI through the real launcher in a pseudo-terminal: the banner, rail and footer in each
// state, the dashboard overlay, a running harden's tool row, and TapeLoop's wording when no model is
// set up.
//
// With TAPELOOP_CAPTURE_DIR set, it also records the raw terminal output of every screen (all four
// templates in every state, two widths, both themes, two colour depths, the working and dashboard
// screens) into that directory with an index.json, for replay in a terminal emulator. Captures run
// only when asked: they take a minute.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { NO_MODELS_CLI, NO_MODELS_TUI } from "@tapeloop/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isolateGit } from "../../../shared/test/helpers.ts";
import {
  buildState,
  TEMPLATE_IDS,
  UI_STATES,
  type UiState,
} from "../../../tapeloop-pack/test/ui-states.ts";
import { makeSandbox, runLauncher, type Sandbox } from "../helpers.ts";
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
  await session.waitForText(
    s.screen === "no-model" ? "Warning:" : "Chip design harness for Tiny Tapeout",
  );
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
  // Let the startup movement finish, so the capture is the still picture.
  await settle(3200);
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
    expect(text).toContain("Chip design harness for Tiny Tapeout");
    expect(text).toContain("No Tiny Tapeout project here");
    expect(text).toContain("no project · /new-project");
    expect(text).not.toMatch(/theme.*(not found|invalid)/i);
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
    expect(text).toMatch(/harden ◉ running \d\d:\d\d/);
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
    expect(text).toContain("TapeLoop  Adder · tt_um_octocat_adder · sky130A · 1x1");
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

  it("says how to log in when no model is set up, in the TUI and in print mode", async () => {
    const s = await show({
      label: "t-nomodel",
      state: "outside",
      screen: "no-model",
      cols: 160,
      rows: 30,
      theme: "dark",
      depth: "truecolor",
    });
    await settle(500);
    const text = s.text();
    await s.quit();
    expect(text).toContain(NO_MODELS_TUI);
    // The output holds every frame: Pi's own message shows for a moment before it is reworded.
    expect(text.lastIndexOf(NO_MODELS_TUI)).toBeGreaterThan(text.lastIndexOf("node_modules"));
    const r = await runLauncher(sb, ["-p", "hello"]);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain(NO_MODELS_CLI);
    expect(r.stderr).not.toContain("node_modules");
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
