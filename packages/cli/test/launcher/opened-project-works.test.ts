// biome-ignore-all lint/suspicious/noControlCharactersInRegex: these tests match terminal escape sequences.
// After /new-project opens a project, the process's own directory is still where TapeLoop started
// (ADR 0002, Amendments, 2026-11-26). This drives a real terminal: TapeLoop starts in one
// directory, creates and opens a project in another, and the agent then works there: a commit
// (the guard's dialog lists the project's files, the commit lands in its repository), a write to
// the old directory (outside the project), tt_test and tt_harden (their runs are the project's),
// and a sub-agent (it runs in the project). Then /new-project with a relative path resolves
// against the project now open.
//
// Without tools in the sandbox, tt_test and tt_harden stop at their checks; with
// TAPELOOP_INTEGRATION=docker,pdk,network the last test runs them for real with this machine's
// TapeLoop-managed tools (tapeloop doctor) and checks their logs and results.
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { integrationEnabled } from "@tapeloop/shared";
import { afterEach, describe, expect, it } from "vitest";
import {
  BANNER_DRAWN,
  FAUX_EXTENSION,
  makeSandbox,
  OUTSIDE_TEMP,
  type Sandbox,
} from "../helpers.ts";
import { offlineTemplates } from "../offline-template.ts";
import { PtySession } from "../pty.ts";
import { frames, panelAround } from "../screen.ts";

// Wide enough for a whole project path on one line: under macOS's long temporary folder, and the test
// run's own folder inside it (scripts/test/temp-guard.ts), a narrower terminal wraps it.
const COLS = 160;
const ROWS = 45;
const settle = (ms: number) => new Promise((r) => setTimeout(r, ms));
const FLAGS = `--template sky --shuttle later --tile none --title Adder --author Octo --description Adds --tiles 1x1 --top-module tt_um_octo_adder --pins "ui[0]=a, uo[0]=sum"`;
/** The test model from the sandbox's global extensions, so sub-agents (other processes) load it. */
const MODEL = ["--provider", "tapeloop-test-faux", "--model", "echo"];

async function screenText(s: PtySession): Promise<string> {
  const rows = (await frames(s.raw, COLS, ROWS)).at(-1)?.rows ?? [];
  return rows.join(" ").replace(/[\s│]+/g, " ");
}

/** The text inside the panel that shows `anchor`, its rows joined as screenText joins them. */
async function panelText(s: PtySession, anchor: RegExp): Promise<string> {
  const last = (await frames(s.raw, COLS, ROWS)).at(-1);
  const r = last && panelAround(last, anchor);
  if (!last || !r) return screenText(s);
  return last.rows
    .slice(r.y, r.y + r.height)
    .map((row) => row.slice(r.x, r.x + r.width))
    .join(" ")
    .replace(/[\s│]+/g, " ");
}

/** Waits until the screen (not the whole stream) shows `pattern`. */
async function onScreen(s: PtySession, pattern: RegExp, timeoutMs = 30_000): Promise<string> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const t = await screenText(s);
    if (pattern.test(t)) return t;
    if (Date.now() > end) throw new Error(`timed out waiting for ${pattern} on screen:\n${t}`);
    await settle(250);
  }
}

/** The sandbox with the test model installed as a global extension. */
function sandboxWithModel(base?: string): Sandbox {
  const sb = makeSandbox(base);
  const ext = join(sb.home, ".tapeloop", "agent", "extensions");
  mkdirSync(ext, { recursive: true });
  writeFileSync(
    join(ext, "faux-model.ts"),
    `export { default } from ${JSON.stringify(FAUX_EXTENSION)};\n`,
  );
  return sb;
}

/** Creates the project from the form and waits for its welcome screen. */
async function createAndOpen(s: PtySession, dir: string): Promise<void> {
  await s.waitForMatch(BANNER_DRAWN);
  await s.command(`/new-project ${dir} ${FLAGS}`);
  await s.waitForText("step 12 of 13");
  await settle(300);
  s.write("\r");
  await s.waitForText("step 13 of 13");
  await settle(300);
  s.write("\r");
  await s.waitForText("Opened");
  await settle(800);
}

function runDirs(root: string): string[] {
  const runs = join(root, ".tapeloop", "runs");
  return existsSync(runs) ? readdirSync(runs) : [];
}

/** The end of each setup run's logs in a project, for a failure's message. */
function setupLogs(root: string): string {
  return runDirs(root)
    .filter((d) => d.endsWith("-setup"))
    .flatMap((d) => {
      const run = join(root, ".tapeloop", "runs", d);
      return readdirSync(run)
        .sort()
        .map((f) => `\n--- ${d}/${f}:\n${readFileSync(join(run, f), "utf8").slice(-2000)}`);
    })
    .join("");
}

describe("an opened project is where the agent works", () => {
  let sb: Sandbox | undefined;
  afterEach(() => sb?.cleanup());

  it("commits, the guard, tt_test, tt_harden and a sub-agent all work in the new project", {
    timeout: 240_000,
  }, async () => {
    // The old directory must be one the guard asks about. The guard always lets the agent write to
    // /tmp and /var/tmp, where the system's temporary directory is on Linux; there the sandbox goes
    // to ~/.cache/tapeloop-tests. (On macOS the launcher's own temporary folder is the run's
    // launched/, beside the sandbox, not around it: sandboxEnv.) A ~/.agents/skills in the real home makes Pi ask about trust there, as on any
    // directory below it; CI's runners have none.
    const temp = realpathSync(tmpdir());
    sb = sandboxWithModel(/^\/(private\/)?(var\/)?tmp(\/|$)/.test(temp) ? OUTSIDE_TEMP : undefined);
    const old = realpathSync(sb.cwd);
    const dir = join(realpathSync(sb.root), "adder");
    const env = {
      ...offlineTemplates(sb),
      TAPELOOP_TEST_STEPS: JSON.stringify([
        { tool: "bash", args: { command: "echo hello > note.txt" } },
        { tool: "bash", args: { command: "git add -A && git commit -q -m 'Add a note'" } },
        { tool: "bash", args: { command: `echo leak > ${old}/leak.txt` } },
        { tool: "tt_test", args: {} },
        { tool: "tt_harden", args: {} },
        {
          tool: "subagent",
          args: { tasks: [{ title: "Where", role: "researcher", task: "Say where you are." }] },
        },
      ]),
      TAPELOOP_TEST_SUBAGENT_STEPS: JSON.stringify([{ tool: "bash", args: { command: "pwd" } }]),
    };
    writeFileSync(join(old, "only-in-old.txt"), "the old directory\n");
    const s = new PtySession(sb, MODEL, env, { raw: true, cols: COLS, rows: ROWS });
    try {
      await createAndOpen(s, dir);
      s.write("go\r");

      // The commit: the guard's dialog lists the new project's file, read from its repository,
      // and nothing of the old directory's; allow it.
      const commit = await onScreen(s, /Files to be committed \(\d+\):/);
      // The dialog is a centred panel: other screen text may sit between its lines.
      expect(commit).toMatch(/Files to be committed \(1\):[^│]{0,120}A note\.txt/);
      expect(commit).not.toContain("only-in-old.txt");
      await settle(300);
      s.write("\r");

      // The write to the old directory is outside the project: the guard asks; decline.
      await onScreen(s, /outside the project/i);
      // The dialog's own text, its rows joined without spaces: a long path wraps inside it.
      const outside = (await panelText(s, /outside the project/i)).replace(/\s+/g, "");
      expect(outside).toContain(`${old}/leak.txt`);
      await settle(300);
      s.write("\x1b");

      // tt_test and tt_harden check the project's tools first; the sandbox has none. Each offers
      // the setup it can (declined here), or, where nothing can be offered (a runner without what
      // the fix needs), stops at its checks; either way it ends there and the run goes on.
      for (const tool of ["tt_test", "tt_harden"]) {
        const shown = await onScreen(
          s,
          new RegExp(`TapeLoop needs to set up tools for ${tool}|pong from faux model`),
          60_000,
        );
        if (shown.includes(`TapeLoop needs to set up tools for ${tool}`)) {
          await settle(300);
          s.write("\x1b");
        }
      }

      await onScreen(s, /pong from faux model/, 120_000);
      await settle(1000);
    } finally {
      await s.quit();
    }
    // The commit is in the new project's repository; the old directory has no repository and no
    // leak.
    const log = execFileSync("git", ["log", "--format=%s"], { cwd: dir, encoding: "utf8" });
    expect(log.split("\n")[0]).toBe("Add a note");
    expect(existsSync(join(old, ".git"))).toBe(false);
    expect(existsSync(join(old, "leak.txt"))).toBe(false);
    // Nothing TapeLoop keeps appeared in the old directory.
    expect(existsSync(join(old, ".tapeloop"))).toBe(false);
    // The sub-agent ran in the project: its log is the project's, and its shell printed the project.
    const sub = runDirs(dir).find((d) => d.endsWith("-subagents"));
    expect(sub, `runs: ${runDirs(dir).join(", ")}`).toBeDefined();
    const subLog = readdirSync(join(dir, ".tapeloop", "runs", sub as string))
      .map((f) => readFileSync(join(dir, ".tapeloop", "runs", sub as string, f), "utf8"))
      .join("\n");
    expect(subLog).toContain(dir);
    // tt_test and tt_harden judged the project in the new directory.
    expect(s.text()).toMatch(/tt_test/);
    expect(s.text()).toMatch(/tt_harden/);
  });

  it("resolves a relative path typed into /new-project against the project now open", async () => {
    sb = sandboxWithModel();
    const dir = join(realpathSync(sb.root), "adder");
    const s = new PtySession(sb, MODEL, offlineTemplates(sb), {
      raw: true,
      cols: COLS,
      rows: ROWS,
    });
    try {
      await createAndOpen(s, dir);
      await s.command(`/new-project second ${FLAGS}`);
      // The form stops at the directory, whose relative path is taken from the open project: it
      // is inside that project's repository, which the form asks about.
      await onScreen(s, /step 11 of 13/);
      await settle(300);
      s.write("\r");
      const shown = await onScreen(s, /Create the project inside a git repository\?/);
      expect(shown).toContain(`${dir}/second`);
      expect(shown).not.toContain(`${realpathSync(sb.cwd)}/second`);
      s.write("\x1b");
      await settle(300);
      // Every value came from flags, so cancelling closes the form without asking.
      s.write("\x1b");
      await s.waitForText("No project created.");
    } finally {
      await s.quit();
    }
  });
});

const REAL_TOOLS =
  integrationEnabled("docker") && integrationEnabled("pdk") && integrationEnabled("network");

describe.skipIf(!REAL_TOOLS)("with real tools, after the project is opened", () => {
  let root = "";
  afterEach(() => {
    if (root) rmSync(root, { recursive: true, force: true, maxRetries: 10 });
    root = "";
  });

  it("tt_test and tt_harden run in the new project and record their results there", {
    timeout: 45 * 60_000,
  }, async () => {
    // The real home directory, so this machine's TapeLoop-managed tools (tapeloop doctor) are found
    // where they were made; only TapeLoop's agent directory (sessions, settings, extensions) is
    // the test's own. In ~/tapeloop-live (AGENTS.md, the live runs' scratch folder), because
    // LibreLane's container (and Colima) sees only the home directory and a project is never
    // created inside ~/.tapeloop; removed afterwards.
    root = join(homedir(), "tapeloop-live", `it-open-${process.pid}`);
    const agent = join(root, "agent");
    const ext = join(agent, "extensions");
    mkdirSync(ext, { recursive: true });
    mkdirSync(join(root, "work"), { recursive: true });
    writeFileSync(
      join(ext, "faux-model.ts"),
      `export { default } from ${JSON.stringify(FAUX_EXTENSION)};\n`,
    );
    const sb = makeSandbox();
    rmSync(sb.root, { recursive: true, force: true });
    Object.assign(sb, {
      root,
      cwd: join(root, "work"),
      home: homedir(),
      testLog: join(root, "test.log"),
      fetchLog: join(root, "fetch.log"),
    });
    const dockerHost =
      process.env.DOCKER_HOST ??
      execFileSync("docker", ["context", "inspect", "--format", "{{.Endpoints.docker.Host}}"], {
        cwd: homedir(),
        encoding: "utf8",
      }).trim();
    const old = realpathSync(sb.cwd);
    const dir = join(realpathSync(root), "adder");
    const env = {
      ...offlineTemplates(sb),
      HOME: homedir(),
      TAPELOOP_CODING_AGENT_DIR: agent,
      DOCKER_HOST: dockerHost,
      TAPELOOP_TEST_STEPS: JSON.stringify([
        { tool: "tt_test", args: {} },
        { tool: "tt_harden", args: {} },
      ]),
    };
    // The tests' throwaway home lies under the real one (Docker mounts only the home directory), so
    // a ~/.agents/skills there is an ancestor's project resource and Pi would ask about trust for
    // this scratch folder: --no-approve ignores such files for this run and saves nothing.
    let lastScreen = "";
    const s = new PtySession(sb, [...MODEL, "--no-approve"], env, {
      raw: true,
      cols: COLS,
      rows: ROWS,
    });
    try {
      await createAndOpen(s, dir);
      s.write("go\r");
      // Accept only the setup this run needs, which stays in the project: cloning
      // tt-support-tools into its tt/. Anything else (above all, a change to the tools in
      // ~/.tapeloop/toolchain) is declined, and the test fails with the screen.
      const end = Date.now() + 40 * 60_000;
      for (;;) {
        const t = await screenText(s);
        lastScreen = t;
        if (/pong from faux model/.test(t)) break;
        if (/TapeLoop needs to set up tools/.test(t) && /› Yes/.test(t)) {
          // The commands it would run ("$ …"), up to the dialog's choices, read inside the dialog's
          // panel: it is centred, and the chat beside it shares the screen's rows.
          const inside = await panelText(s, /TapeLoop needs to set up tools/);
          const commands = [...inside.matchAll(/\$ (.+?)(?= # | \$ | › )/g)].map((m) =>
            (m[1] ?? "").trim(),
          );
          const onlyTt =
            commands.length > 0 &&
            commands.every(
              (c) => c === "git clone https://github.com/TinyTapeout/tt-support-tools tt",
            );
          s.write(onlyTt ? "\r" : "\x1b");
          if (!onlyTt)
            throw new Error(
              `an unexpected setup was offered (${commands.join("; ")}); declined:\n${t}`,
            );
          await settle(3000);
        }
        if (Date.now() > end) throw new Error(`timed out:\n${t}`);
        await settle(2000);
      }
    } finally {
      await s.quit();
    }
    const runs = runDirs(dir);
    const test = runs.find((d) => d.endsWith("-test"));
    const hard = runs.find((d) => d.endsWith("-harden"));
    // The last screen says what a tool answered when a run is missing, and a setup run's logs what
    // its commands printed (a harden whose setup failed returns before making a run of its own).
    const seen = `runs: ${runs.join(", ")}; the last screen:\n${lastScreen.slice(-4000)}${setupLogs(dir)}`;
    expect(test, seen).toBeDefined();
    expect(hard, seen).toBeDefined();
    for (const d of [test, hard] as string[])
      expect(readdirSync(join(dir, ".tapeloop", "runs", d)).length).toBeGreaterThan(0);
    // The results are recorded in the project's state, citing those runs.
    const state = readFileSync(join(dir, ".tapeloop", "state.json"), "utf8");
    expect(state).toContain(test);
    expect(state).toContain(hard);
    // LibreLane's run is in the project; nothing appeared in the old directory.
    expect(existsSync(join(dir, "runs", "wokwi"))).toBe(true);
    expect(readdirSync(old)).toEqual([]);
  });
});
