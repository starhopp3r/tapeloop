// pi-upgrade-gate: must pass before any Pi version bump (docs/adr/0001-pi-wrapper.md, Consequences).
// Run alone with `npm run test:pi-upgrade-gate`.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  FAUX_ARGS,
  listFiles,
  makeSandbox,
  PACK_ROOT,
  REPO_ROOT,
  RpcSession,
  readLines,
  runLauncher,
  type Sandbox,
  snapshotTree,
} from "../helpers.ts";
import { PtySession } from "../pty.ts";

interface Pins {
  pi: { package: string; version: string; commit: string; integrity: string };
}
const readJson = <T>(path: string): T => JSON.parse(readFileSync(path, "utf8")) as T;
const pins = readJson<Pins>(join(REPO_ROOT, "data/versions.json"));
const PI = pins.pi.package;
/** The pack's skills: one directory with a SKILL.md each. */
const PACK_SKILLS = readdirSync(join(PACK_ROOT, "skills")).filter((d) =>
  existsSync(join(PACK_ROOT, "skills", d, "SKILL.md")),
).length;

describe("pi-upgrade-gate", () => {
  describe("pins", () => {
    it("the CLI depends on exactly the pinned Pi version", () => {
      const cli = readJson<{ dependencies: Record<string, string> }>(
        join(REPO_ROOT, "packages/cli/package.json"),
      );
      expect(cli.dependencies[PI]).toBe(pins.pi.version);
    });

    it("the lockfile resolves Pi to the pinned version and integrity hash", () => {
      const lock = readJson<{ packages: Record<string, Record<string, string>> }>(
        join(REPO_ROOT, "package-lock.json"),
      );
      const entry = lock.packages[`node_modules/${PI}`];
      expect(entry?.version).toBe(pins.pi.version);
      expect(entry?.integrity).toBe(pins.pi.integrity);
      expect(entry?.resolved).toMatch(
        new RegExp(`-${pins.pi.version.replaceAll(".", "\\.")}\\.tgz$`),
      );
    });

    it("the installed Pi is the pinned version", () => {
      const installed = readJson<{ version: string }>(
        join(REPO_ROOT, "node_modules", PI, "package.json"),
      );
      expect(installed.version).toBe(pins.pi.version);
    });

    it("no workspace installs a Pi package through a version range", () => {
      for (const dir of ["", "packages/cli", "packages/shared", "packages/tapeloop-pack"]) {
        const pkg = readJson<Record<string, Record<string, string> | undefined>>(
          join(REPO_ROOT, dir, "package.json"),
        );
        for (const field of ["dependencies", "devDependencies", "optionalDependencies"]) {
          for (const [name, spec] of Object.entries(pkg[field] ?? {})) {
            if (name.startsWith("@earendil-works/"))
              expect(spec, `${dir} ${name}`).toMatch(/^\d+\.\d+\.\d+$/);
          }
        }
      }
    });

    it("only the pins file, the lockfile and ADR 0001 hold Pi's commit and integrity hash", () => {
      const allowed = new Set([
        "data/versions.json",
        "package-lock.json",
        "docs/adr/0001-pi-wrapper.md",
      ]);
      const files = execFileSync(
        "git",
        ["ls-files", "--cached", "--others", "--exclude-standard"],
        {
          cwd: REPO_ROOT,
          encoding: "utf8",
        },
      )
        .split("\n")
        .filter((f) => f && !allowed.has(f) && existsSync(join(REPO_ROOT, f)));
      const offenders = files.filter((f) => {
        const text = readFileSync(join(REPO_ROOT, f), "utf8");
        return text.includes(pins.pi.commit) || text.includes(pins.pi.integrity);
      });
      expect(offenders).toEqual([]);
    });
  });

  describe("launcher against the installed Pi", () => {
    let sb: Sandbox;
    let piBefore: Record<string, string>;

    beforeAll(() => {
      sb = makeSandbox();
      piBefore = snapshotTree(sb.piDir);
    });
    afterAll(() => sb.cleanup());

    it("--version shows TapeLoop's version and the pinned Pi version", async () => {
      const r = await runLauncher(sb, ["--version"]);
      expect(r.code).toBe(0);
      expect(r.stdout.trim()).toMatch(new RegExp(`^tapeloop \\S+ \\(pi ${pins.pi.version}\\)$`));
    });

    it("help text and paths show TapeLoop", async () => {
      const r = await runLauncher(sb, ["--help"]);
      expect(r.code).toBe(0);
      expect(r.stdout).toContain("tapeloop - AI coding assistant");
      expect(r.stdout).toMatch(/^Usage:\n {2}tapeloop \[options\]/m);
      expect(r.stdout).toMatch(
        /TAPELOOP_CODING_AGENT_DIR\s+- Config directory \(default: ~\/\.tapeloop\/agent\)/,
      );
      expect(r.stdout).not.toMatch(/^ {2}pi /m);
      expect(r.stdout).not.toContain("~/.pi/");
      expect(r.stdout).not.toContain("PI_CODING_AGENT_DIR");
    });

    it("writes the identity directory Pi reads its branding from", () => {
      const identity = readJson<Record<string, unknown>>(
        join(sb.home, ".tapeloop/pi-identity", pins.pi.version, "package.json"),
      );
      expect(identity).toEqual({
        name: PI,
        version: pins.pi.version,
        piConfig: { name: "tapeloop", configDir: ".tapeloop" },
      });
    });

    it("print mode runs and loads the pack", async () => {
      const r = await runLauncher(sb, [...FAUX_ARGS, "-p", "/tapeloop"]);
      expect(r.code, r.stderr).toBe(0);
      // Pi sends extension output to stderr outside the TUI.
      expect(r.stderr).toMatch(/^TapeLoop pack \S+$/m);
      expect(r.stderr).toMatch(/^Extensions: agents, ci, core, eda, guard, ui$/m);
      const answer = await runLauncher(sb, [...FAUX_ARGS, "-p", "hello"]);
      expect(answer.code, answer.stderr).toBe(0);
      expect(answer.stdout).toContain("pong from faux model");
      expect(readLines(sb.testLog)).toContain("mode=print hasUI=false");
    });

    it("JSON mode runs and loads the pack", async () => {
      const r = await runLauncher(sb, [...FAUX_ARGS, "--mode", "json", "hello"]);
      expect(r.code, r.stderr).toBe(0);
      const events = r.stdout
        .split("\n")
        .filter(Boolean)
        .map((l) => JSON.parse(l) as { type: string });
      expect(events[0]?.type).toBe("session");
      expect(events.map((e) => e.type)).toContain("agent_end");
      expect(r.stdout).toContain("pong from faux model");
      const cmd = await runLauncher(sb, [...FAUX_ARGS, "--mode", "json", "/tapeloop"]);
      expect(cmd.stderr).toMatch(/^TapeLoop pack \S+$/m);
      expect(readLines(sb.testLog)).toContain("mode=json hasUI=false");
    });

    it("RPC mode runs and loads the pack", async () => {
      const rpc = new RpcSession(sb, FAUX_ARGS);
      try {
        rpc.send({ id: "cmds", type: "get_commands" });
        const cmds = await rpc.waitFor((m) => m.id === "cmds");
        const names = (cmds.data as { commands: { name: string; sourceInfo: { path: string } }[] })
          .commands;
        const tapeloop = names.find((c) => c.name === "tapeloop");
        expect(tapeloop?.sourceInfo.path.startsWith(PACK_ROOT)).toBe(true);
        rpc.send({ id: "p", type: "prompt", message: "hello" });
        await rpc.waitFor((m) => m.type === "agent_end");
        rpc.send({ id: "t", type: "get_last_assistant_text" });
        const text = await rpc.waitFor((m) => m.id === "t");
        expect(JSON.stringify(text.data)).toContain("pong from faux model");
      } finally {
        await rpc.close();
      }
      expect(readLines(sb.testLog)).toContain("mode=rpc hasUI=true");
    });

    it("interactive mode opens the TUI with TapeLoop's header and pack", async () => {
      const tui = new PtySession(sb);
      try {
        await tui.waitForText("Chip design harness for Tiny Tapeout");
        await tui.command("/tapeloop");
        await tui.waitForText("TapeLoop pack ");
        // The pack's extensions loaded; Pi's startup listing is hidden (ADR 0006, Amendments).
        await tui.waitForText("Extensions: agents, ci, core, eda, guard, ui");
        await tui.waitForText(`Skills: ${PACK_SKILLS} (/tapeloop skills lists them)`);
        expect(tui.text()).not.toMatch(/\[(Context|Skills|Prompts|Extensions)\]/);
        expect(tui.titles().length).toBeGreaterThan(0);
        for (const title of tui.titles()) expect(title).not.toMatch(/\bpi\b|π/);
      } finally {
        await tui.quit();
      }
      expect(readLines(sb.testLog)).toContain("mode=tui hasUI=true");
    });

    it("PI_PACKAGE_DIR and the launcher's own Pi settings do not reach child processes", async () => {
      // In the working directory: the guard asks before writes outside it, and print mode cannot ask.
      const envFile = join(sb.cwd, "child-env.txt");
      // The user had PI_TELEMETRY=1 and no PI_SKIP_VERSION_CHECK. The launcher sets 0 and 1 for Pi
      // itself; the agent's shell gets the user's values back (guard extension, docs/security.md).
      const r = await runLauncher(sb, [...FAUX_ARGS, "-p", "run the command"], {
        TAPELOOP_TEST_BASH_CMD: `env > '${envFile}'`,
        PI_TELEMETRY: "1",
      });
      expect(r.code, r.stderr).toBe(0);
      const env = readLines(envFile);
      expect(env.some((l) => l.startsWith("PI_PACKAGE_DIR="))).toBe(false);
      expect(env).toContain("AI_AGENT=tapeloop");
      expect(env).toContain("PI_CODING_AGENT=true");
      expect(env.some((l) => l.startsWith("PI_SKIP_VERSION_CHECK="))).toBe(false);
      expect(env).toContain("PI_TELEMETRY=1");
    });

    it.each([
      [["update"]],
      [["update", "self"]],
      [["update", "pi"]],
      [["update", "--self"]],
      [["update", "--all"]],
      [["update", "--self", "--extensions"]],
      [["update", "pi", "--force"]],
    ])("%j never runs Pi's self-update", async (args) => {
      const before = readLines(sb.fetchLog).length;
      const r = await runLauncher(sb, args, { TAPELOOP_TEST_LATEST_PI: "999.0.0" });
      expect(r.code).toBe(1);
      expect(r.stderr).toContain("does not update Pi or TapeLoop");
      expect(
        readLines(sb.fetchLog)
          .slice(before)
          .filter((u) => u.includes("latest-version")),
      ).toEqual([]);
    });

    it("update --extensions still reaches Pi and does not update Pi", async () => {
      const before = readLines(sb.fetchLog).length;
      const r = await runLauncher(sb, ["update", "--extensions"], {
        TAPELOOP_TEST_LATEST_PI: "999.0.0",
      });
      expect(r.code, r.stderr).toBe(0);
      expect(r.stderr).not.toContain("does not update Pi or TapeLoop");
      expect(
        readLines(sb.fetchLog)
          .slice(before)
          .filter((u) => u.includes("latest-version")),
      ).toEqual([]);
    });

    it("sessions and auth.json are written under ~/.tapeloop/agent", () => {
      const agent = join(sb.home, ".tapeloop/agent");
      const files = listFiles(agent).map((f) => relative(agent, f));
      expect(files).toContain("auth.json");
      expect(files.some((f) => f.startsWith("sessions/") && f.endsWith(".jsonl"))).toBe(true);
    });

    it("nothing is written to ~/.pi (runs last)", () => {
      expect(snapshotTree(sb.piDir)).toEqual(piBefore);
      expect(existsSync(join(sb.home, ".pi/agent/sessions"))).toBe(false);
    });
  });

  // TapeLoop makes Pi's quietStartup "header" its default without writing a setting (launch.ts,
  // ADR 0006 Amendments). These rest on Pi's SettingsManager.getQuietStartup and its startup
  // listing, so they belong to the gate.
  describe("startup listing", () => {
    const LISTING = /\[(Context|Skills|Prompts|Extensions)\]/;
    let sb: Sandbox;
    beforeEach(() => {
      sb = makeSandbox();
    });
    afterEach(() => sb.cleanup());

    const startup = async (wait: string): Promise<string> => {
      const tui = new PtySession(sb);
      try {
        await tui.waitForText("Chip design harness for Tiny Tapeout");
        await tui.waitForText(wait);
        await new Promise((r) => setTimeout(r, 500));
        return tui.text();
      } finally {
        await tui.quit();
      }
    };
    const writeFile = (path: string, text: string) => {
      mkdirSync(join(path, ".."), { recursive: true });
      writeFileSync(path, text);
    };

    it("is hidden by default, and no Pi setting is written", async () => {
      const text = await startup("no project");
      expect(text).not.toMatch(LISTING);
      expect(text).toContain("████████╗");
      const settings = join(sb.home, ".tapeloop/agent/settings.json");
      if (existsSync(settings))
        expect(readFileSync(settings, "utf8")).not.toContain("quietStartup");
    });

    it("shows when the user's Pi settings set quietStartup to false", async () => {
      writeFile(join(sb.home, ".tapeloop/agent/settings.json"), '{ "quietStartup": false }\n');
      const text = await startup("[Extensions]");
      expect(text).toMatch(/\[Skills\]/);
      expect(text).toMatch(/ci, core, eda, faux-model\.ts, guard, ui/);
    });

    it("shows when ui.startupListing is on in tapeloop.json", async () => {
      writeFile(join(sb.home, ".tapeloop/tapeloop.json"), '{ "ui": { "startupListing": true } }\n');
      const text = await startup("[Extensions]");
      expect(text).toMatch(/\[Skills\]/);
    });

    it("still shows a broken skill's warning when hidden", async () => {
      writeFile(
        join(sb.home, ".tapeloop/agent/skills/broken-skill/SKILL.md"),
        "---\nname: broken-skill\ndescription: [unclosed\n---\n\nBody.\n",
      );
      const text = await startup("[Skill warnings]");
      expect(text).toContain("broken-skill");
      expect(text).not.toMatch(LISTING);
    });
  });

  describe("control: the checks can see Pi's own self-update", () => {
    it("Pi's own bin asks pi.dev for the latest version on `update`", async () => {
      const sb = makeSandbox();
      try {
        const piPkg = readJson<{ bin: Record<string, string> }>(
          join(REPO_ROOT, "node_modules", PI, "package.json"),
        );
        const piBin = join(REPO_ROOT, "node_modules", PI, piPkg.bin.pi as string);
        // pi.dev (faked) reports the installed version, so Pi only checks and installs nothing.
        const r = await runLauncher(
          sb,
          ["update"],
          { TAPELOOP_TEST_LATEST_PI: pins.pi.version },
          piBin,
        );
        expect(r.stdout).toContain("already up to date");
        expect(
          readLines(sb.fetchLog).some((u) => u.startsWith("https://pi.dev/api/latest-version")),
        ).toBe(true);
      } finally {
        sb.cleanup();
      }
    });
  });
});
