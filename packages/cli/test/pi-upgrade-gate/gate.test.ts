// pi-upgrade-gate: must pass before any Pi version bump (docs/adr/0001-pi-wrapper.md, Consequences).
// Run alone with `npm run test:pi-upgrade-gate`.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  PI_PROJECT_CONFIG_NAMES,
  TAPELOOP_HOME_ENTRIES,
  TAPELOOP_PROJECT_ENTRIES,
  TOOL_DIR_ENTRIES,
} from "../../../shared/src/eda/move-tools.ts";
import { isolateGit } from "../../../shared/test/helpers.ts";
import { buildState } from "../../../tapeloop-pack/test/ui-states.ts";
import {
  BANNER_DRAWN,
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
        /TAPELOOP_CODING_AGENT_DIR\s+- Config directory \(default: ~\/\.tapeloop\/agent, overridden by --agent-dir\)/,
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
      expect(r.stderr).toMatch(/^Extensions: agents, ci, core, eda, grill, guard, research, ui$/m);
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
        await tui.waitForMatch(BANNER_DRAWN);
        await tui.command("/tapeloop");
        await tui.waitForText("TapeLoop pack ");
        // The pack's extensions loaded; Pi's startup listing is hidden (ADR 0006, Amendments).
        await tui.waitForText("Extensions: agents, ci, core, eda, grill, guard, research, ui");
        await tui.waitForText(`Skills: ${PACK_SKILLS} (/tapeloop skills lists them)`);
        expect(tui.text()).not.toMatch(/\[(Context|Skills|Prompts|Extensions)\]/);
        expect(tui.titles().length).toBeGreaterThan(0);
        for (const title of tui.titles()) expect(title).not.toMatch(/\bpi\b|π/);
      } finally {
        await tui.quit();
      }
      expect(readLines(sb.testLog)).toContain("mode=tui hasUI=true");
    });

    it("Pi's one-time Pi to Radius intro stays off, so no Pi animation plays at startup", () => {
      // Pi 1.9.1 played it once at the first fullscreen start; 1.10.0 turned it off with this
      // constant, which also guards /radius (CHANGELOG, 1.10.0, Changed).
      const tui = readFileSync(
        join(REPO_ROOT, "node_modules", PI, "dist", "modes/interactive/interactive-mode.js"),
        "utf8",
      );
      expect(tui).toContain("const RADIUS_INTRO_ENABLED = false;");
      expect(tui).toContain(
        "if (RADIUS_INTRO_ENABLED && !this.settingsManager.getRadiusIntroShown()",
      );
    });

    it("PI_PACKAGE_DIR and the launcher's own Pi settings do not reach child processes", async () => {
      // In the working directory: the guard asks before writes outside it, and print mode cannot ask.
      const envFile = join(sb.cwd, "child-env.txt");
      // The user had PI_TELEMETRY=1 and no PI_SKIP_VERSION_CHECK. The launcher sets the version
      // check for Pi itself; the agent's shell gets the user's values back (guard extension,
      // docs/security.md). PI_TELEMETRY, which Pi 1.7.0 no longer reads, is left as the user had it.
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
      const files = listFiles(agent).map((f) => relative(agent, f).replace(/\\/g, "/"));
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
        await tui.waitForMatch(BANNER_DRAWN);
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
      expect(text).toMatch(/ci, core, eda, faux-model\.ts, grill, guard, research, ui/);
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

  // Pi's startup migrations read `<cwd>/.tapeloop`, which is ~/.tapeloop itself in the home
  // directory: a legacy name there stops startup with a warning naming Pi's repository and waits
  // for a key (ADR 0004, Amendments, 2026-11-26).
  describe("startup shows no Pi migration warning or prompt, wherever TapeLoop starts", () => {
    const dist = join(REPO_ROOT, "node_modules", PI, "dist");
    const read = (f: string) => readFileSync(join(dist, f), "utf8");

    it("TapeLoop's list of the names Pi reads in a project's config directory is complete", () => {
      // Legacy names the startup migrations act on (commands/ is renamed, hooks/ and tools/ warn).
      const legacy = [...read("migrations.js").matchAll(/join\(baseDir, "([^"]+)"\)/g)].map(
        (m) => m[1] as string,
      );
      expect(legacy).toEqual(expect.arrayContaining(["commands", "hooks", "tools"]));
      // Project resources whose presence asks the user to trust the folder.
      const trust = /TRUST_REQUIRING_PROJECT_CONFIG_RESOURCES = \[([^\]]*)\]/.exec(
        read("core/trust-manager.js"),
      )?.[1];
      const trusted = [...(trust ?? "").matchAll(/"([^"]+)"/g)].map((m) => m[1] as string);
      expect(trusted.length).toBeGreaterThan(0);
      // Everything else read as <cwd>/<config dir>/<name>.
      const files = [
        "core/settings-manager.js",
        "core/resource-loader.js",
        "core/skills.js",
        "core/prompt-templates.js",
        "core/package-manager.js",
        "core/extensions/loader.js",
      ];
      const joined = files.flatMap((f) =>
        [...read(f).matchAll(/CONFIG_DIR_NAME, "([^"]+)"/g)].map((m) => m[1] as string),
      );
      expect(joined.length).toBeGreaterThan(0);
      for (const name of new Set([...legacy, ...trusted, ...joined]))
        expect(PI_PROJECT_CONFIG_NAMES, name).toContain(name);
      // And nothing TapeLoop keeps in ~/.tapeloop or a project's .tapeloop is one of them.
      for (const e of [...TAPELOOP_HOME_ENTRIES, ...TAPELOOP_PROJECT_ENTRIES])
        expect(PI_PROJECT_CONFIG_NAMES, e).not.toContain(e);
    });

    /** A home directory holding everything TapeLoop keeps in ~/.tapeloop. */
    function tapeloopHome(sb: Sandbox): void {
      const t = join(sb.home, ".tapeloop");
      for (const e of TOOL_DIR_ENTRIES)
        mkdirSync(join(t, "toolchain", e, "something"), { recursive: true });
      mkdirSync(join(t, "tmp", "it-harden-1"), { recursive: true });
      writeFileSync(join(t, "tapeloop.json"), "{}\n");
    }

    async function startsCleanly(sb: Sandbox, cwd: string): Promise<void> {
      // No other TapeLoop session is running (the developer's own would postpone a move).
      const tui = new PtySession({ ...sb, cwd }, [], { TAPELOOP_TEST_PS: "" }, { rows: 36 });
      try {
        await tui.waitForMatch(BANNER_DRAWN);
        // The startup listing is hidden (ADR 0006, Amendments): /tapeloop shows the TUI took input.
        await tui.command("/tapeloop");
        await tui.waitForText("TapeLoop pack ");
        const text = tui.text();
        expect(text).not.toContain("Press any key");
        expect(text).not.toMatch(/Warning: (Global|Project) /);
        expect(text).not.toContain("Migrated");
        expect(text).not.toContain("Trust project folder");
        expect(text).not.toMatch(/\bPi\b|earendil|pi\.dev|github\.com\/earendil-works/);
      } finally {
        await tui.quit();
      }
    }

    it("from the home directory", async () => {
      const sb = makeSandbox();
      try {
        tapeloopHome(sb);
        await startsCleanly(sb, sb.home);
      } finally {
        sb.cleanup();
      }
    });

    it("from an empty directory", async () => {
      const sb = makeSandbox();
      try {
        tapeloopHome(sb);
        await startsCleanly(sb, sb.cwd);
      } finally {
        sb.cleanup();
      }
    });

    it("from a project with everything TapeLoop keeps in its .tapeloop", async () => {
      const sb = makeSandbox();
      const restore = isolateGit(sb.root);
      try {
        tapeloopHome(sb);
        const project = buildState("sky", "progress", join(sb.root, "chip"));
        for (const e of TAPELOOP_PROJECT_ENTRIES) {
          const p = join(project, ".tapeloop", e);
          if (existsSync(p)) continue;
          if (e.includes(".")) writeFileSync(p, "");
          else mkdirSync(p, { recursive: true });
        }
        expect(readdirSync(join(project, ".tapeloop")).sort()).toEqual(
          expect.arrayContaining([...TAPELOOP_PROJECT_ENTRIES].sort()),
        );
        await startsCleanly(sb, project);
      } finally {
        restore();
        sb.cleanup();
      }
    });

    it("from the home directory with the old ~/.tapeloop/tools: moved first, so no warning", async () => {
      const sb = makeSandbox();
      try {
        for (const e of TOOL_DIR_ENTRIES)
          mkdirSync(join(sb.home, ".tapeloop", "tools", e, "x"), { recursive: true });
        await startsCleanly(sb, sb.home);
        expect(existsSync(join(sb.home, ".tapeloop", "tools"))).toBe(false);
        expect(existsSync(join(sb.home, ".tapeloop", "toolchain", "pdk", "x"))).toBe(true);
      } finally {
        sb.cleanup();
      }
    });

    it("control: a legacy tools/ folder of custom tools in the home directory still shows Pi's warning", async () => {
      const sb = makeSandbox();
      try {
        mkdirSync(join(sb.home, ".tapeloop", "tools"), { recursive: true });
        writeFileSync(join(sb.home, ".tapeloop", "tools", "my-tool.ts"), "export {}\n");
        const tui = new PtySession({ ...sb, cwd: sb.home });
        try {
          await tui.waitForText("Press any key");
          expect(tui.text()).toContain("Warning: Project tools/ directory contains custom tools.");
        } finally {
          await tui.quit();
        }
      } finally {
        sb.cleanup();
      }
    });
  });

  // A clean exit (ADR 0006, Amendments, 2026-11-26) rests on three Pi methods the launcher wraps in
  // memory, and on Pi's quit order: stop() before session_shutdown, then the resume hint.
  describe("what a clean exit relies on", () => {
    it("Pi still has the methods the launcher wraps, and the quit order the ui extension uses", async () => {
      const pi = await import("@earendil-works/pi-coding-agent");
      expect(typeof pi.InteractiveMode.prototype.stop).toBe("function");
      expect(typeof pi.CustomEditor.prototype.render).toBe("function");
      expect(typeof pi.SettingsManager.prototype.getFullscreenExitOutput).toBe("function");
      const src = readFileSync(
        join(REPO_ROOT, "node_modules", PI, "dist/modes/interactive/interactive-mode.js"),
        "utf8",
      );
      const shutdown = src.slice(src.indexOf("async shutdown(options)"));
      const quit = shutdown.slice(shutdown.indexOf("// Interactive quit"));
      expect(quit.indexOf("this.stop();")).toBeLessThan(quit.indexOf("this.runtimeHost.dispose()"));
      expect(quit.indexOf("this.runtimeHost.dispose()")).toBeLessThan(
        quit.indexOf("To resume this session:"),
      );
    });
  });

  // Opening a created project in the same TUI (ADR 0002 and ADR 0006, Amendments, 2026-11-26)
  // rests on ctx.switchSession() taking the working directory from the session file's header, and
  // on how the TUI behaves around the switch.
  describe("what opening a new project relies on", () => {
    const dist = (f: string) =>
      readFileSync(join(REPO_ROOT, "node_modules", PI, "dist", f), "utf8");
    const docs = (f: string) =>
      readFileSync(join(REPO_ROOT, "node_modules", PI, "docs", f), "utf8");
    const method = (src: string, name: string) => {
      const start = src.indexOf(`    ${name}(`);
      const end = src.indexOf("\n    }\n", start);
      expect(start, name).toBeGreaterThan(-1);
      return src.slice(start, end);
    };

    it("documents that a resumed session runs in its own working directory, and switchSession", () => {
      expect(docs("sessions.md")).toContain(
        "Each session records the working directory it was created in and never changes it.",
      );
      expect(docs("sessions.md")).toMatch(
        /`--resume`, `\/resume`, `--session`, `\/import` \| The session's working directory/,
      );
      const ext = docs("extensions.md");
      expect(ext).toContain("### ctx.switchSession(sessionPath, options?)");
      expect(ext).toContain(
        "`project_trust` runs before trusted project resources load and can run again when session replacement enters a new working directory.",
      );
      expect(ext).toContain("Only user/global extensions and CLI `-e` extensions participate");
    });

    it("switches to the header's cwd, and asks about trust only for trust-requiring resources", () => {
      const runtime = dist("core/agent-session-runtime.js");
      const sw = method(runtime, "async switchSession");
      // Since Pi 1.8.0 the switch keeps the current session's custom session directory (none for
      // the default storage), the same place prepareProjectSession writes the project's file.
      expect(sw).toContain(
        "SessionManager.open(sessionPath, this.session.sessionManager.getCustomSessionDir(), options?.cwdOverride)",
      );
      expect(sw).toContain("cwd: sessionManager.getCwd()");
      const sm = dist("core/session-manager.js");
      expect(method(sm, "static open")).toContain("getSessionHeaderCwd(header)");
      // The project's own folder under the default directory counts as default storage.
      expect(sm).toContain("customSessionDir && !pathsEqual(customSessionDir, defaultSessionDir)");
      // The file is written once a conversation exists, so one is on disk before any switch.
      expect(method(sm, "_persist")).toContain("if (!this._hasConversation())");
      const trust = dist("core/project-trust.js");
      expect(trust).toContain("if (!hasTrustRequiringProjectResources(options.cwd))");
      expect(trust.indexOf("emitProjectTrustEvent")).toBeLessThan(
        trust.indexOf("selectProjectTrustOption(options.cwd"),
      );
    });

    it("the TUI's switch: status line, overlays it removes, fatal errors and the resume note", () => {
      const tui = dist("modes/interactive/interactive-mode.js");
      const resume = method(tui, "async handleResumeSession");
      expect(resume).toContain('this.showStatus("Resumed session")');
      expect(resume).toContain(
        'return this.handleFatalRuntimeError("Failed to resume session", error)',
      );
      // An info notify replaces the last status line in place, so TapeLoop's note takes its place.
      expect(method(tui, "showExtensionNotify")).toContain("this.showStatus(message)");
      expect(method(tui, "showStatus")).toContain("last === this.lastStatusText");
      // A session switch removes ctx.ui.custom overlays only; one shown on the TUI itself stays.
      expect(method(tui, "resetExtensionUI")).toContain("this.extensionOverlays.values()");
      expect(method(tui, "async handleFatalRuntimeError")).toContain("process.exit(1)");
      // No resume note for a session file that is gone (TapeLoop removes an empty opened one).
      // Pi 1.7.0 builds the note in getResumeArgs, which formatResumeCommand calls.
      const fn = (name: string) => {
        const start = tui.indexOf(`\n${name}(`);
        expect(start, name).toBeGreaterThan(-1);
        return tui.slice(start, tui.indexOf("\n}\n", start));
      };
      expect(fn("export function formatResumeCommand")).toContain("getResumeArgs(");
      expect(fn("function getResumeArgs")).toContain("!fs.existsSync(sessionFile)");
      // The note names --agent-dir when the agent directory is not the default, and the launcher
      // takes --agent-dir (args.ts, takeAgentDir), so the command it prints resumes.
      expect(fn("function getResumeArgs")).toContain('args.push("--agent-dir"');
    });

    it("program resume (OSC 7577) repeats the launcher's -e, which a resumed launch does not add again", async () => {
      // Pi reports the resume and extension flags main() got, as typed; the launcher's packArgs
      // must recognise its own -e in them, or a resumed TapeLoop loads the pack twice.
      const { parseArgs } = (await import(
        join(REPO_ROOT, "node_modules", PI, "dist/cli/args.js")
      )) as { parseArgs(a: string[]): { resumeFlags: string[] } };
      const { packArgs } = await import("../../src/launch.ts");
      const noAgentDir = join(REPO_ROOT, "no-agent-dir"); // no settings: the default theme
      const first = packArgs([], "/pack", noAgentDir);
      const flags = parseArgs(first).resumeFlags;
      expect(flags).toEqual(["-e", "/pack"]);
      const resumed = packArgs(["--session", "s", ...flags], "/pack", noAgentDir);
      expect(resumed.filter((a) => a === "/pack")).toHaveLength(1);
    });
  });

  // Folding the agent's activity (ADR 0006, Amendments, 2026-11-26) gives every tool row renderers
  // whose renderShell, renderCall and renderResult are getters, and relies on when Pi reads them.
  describe("what folding the agent's activity relies on", () => {
    const dist = (f: string) =>
      readFileSync(join(REPO_ROOT, "node_modules", PI, "dist", f), "utf8");
    const body = (src: string, start: string) => {
      const i = src.indexOf(start);
      expect(i, start).toBeGreaterThan(-1);
      return src.slice(i, src.indexOf("\n    }\n", i));
    };

    it("a tool row reads its shell first in the constructor, then on every update", () => {
      const row = dist("modes/interactive/components/tool-execution.js");
      const ctor = body(row, "    constructor(toolName");
      // The constructor picks its container from the first read, then updates once.
      expect(ctor).toContain(
        'this.addChild(this.getRenderShell() === "self" ? this.selfRenderContainer : this.contentBox);',
      );
      expect(ctor.indexOf("getRenderShell()")).toBeLessThan(ctor.indexOf("this.updateDisplay();"));
      // Every update reads the shell and both renderers again.
      const update = body(row, "    updateDisplay()");
      expect(update).toContain(
        'this.getRenderShell() === "self" ? this.selfRenderContainer : this.contentBox',
      );
      expect(update).toContain("const callRenderer = this.getCallRenderer();");
      expect(update).toContain("const resultRenderer = this.getResultRenderer();");
      expect(body(row, "    getRenderShell()")).toContain("this.toolDefinition?.renderShell");
      expect(body(row, "    getCallRenderer()")).toContain("this.toolDefinition?.renderCall");
      // A "self" row with nothing to draw takes no rows, and one line above what it draws.
      const render = body(row, "    render(width)");
      expect(render).toContain(
        "if (contentLines.length === 0 && this.imageComponents.length === 0) {",
      );
      expect(render).toContain('lines.push("");');
    });

    it("each row gets its own renderers, and the expand key only sets each row's own state", () => {
      const tui = dist("modes/interactive/interactive-mode.js");
      const creations =
        tui.match(/new ToolExecutionComponent\([^;]*?this\.getRegisteredToolDefinition\(/gs) ?? [];
      expect(creations.length).toBe((tui.match(/new ToolExecutionComponent\(/g) ?? []).length);
      expect(body(tui, "    getRegisteredToolDefinition(toolName)")).toContain(
        "this.session.extensionRunner.resolveToolRenderers(toolName",
      );
      expect(body(tui, "    toggleToolOutputExpansion()")).toContain(
        "this.setToolsExpanded(!this.toolOutputExpanded);",
      );
      expect(body(tui, "    setToolsExpanded(expanded)")).toContain("child.setExpanded(expanded);");
      // A row's expand state is its own field, which reaches the renderers only as `expanded` in
      // their options and context; the fold tells an open group's renderers `expanded` itself.
      const row = dist("modes/interactive/components/tool-execution.js");
      const set = body(row, "    setExpanded(expanded)");
      expect(set).toContain("this.expanded = expanded;");
      expect(set).toContain("this.updateDisplay();");
      expect(body(row, "    getRenderContext(lastComponent)")).toContain(
        "expanded: this.expanded,",
      );
      expect(body(row, "    updateDisplay()")).toContain(
        "{ expanded: this.expanded, isPartial: this.isPartial }",
      );
    });

    it("an open group's first row draws its block as Pi's default shell does", () => {
      const row = dist("modes/interactive/components/tool-execution.js");
      const ctor = body(row, "    constructor(toolName");
      // A blank row, then a Box with padding 1 and the row's background (rowBackground in
      // extensions/ui/activity.ts), its x padding the row's outputPad; call, then result.
      expect(ctor).toContain("this.addChild(new Spacer(1));");
      expect(ctor).toContain(
        'this.contentBox = new Box(1, 1, (text) => theme.bg("toolPendingBg", text));',
      );
      const update = body(row, "    updateDisplay()");
      expect(update.replace(/\s+/g, " ")).toContain(
        'const bgFn = this.isPartial ? (text) => theme.bg("toolPendingBg", text) : this.result?.isError ? (text) => theme.bg("toolErrorBg", text) : (text) => theme.bg("toolSuccessBg", text);',
      );
      expect(update).toContain("renderContainer.setPaddingX(this.outputPad);");
      expect(update.indexOf("callRenderer(this.args")).toBeLessThan(
        update.indexOf("resultRenderer({ content"),
      );
      // The context carries what that needs.
      const context = body(row, "    getRenderContext(lastComponent)");
      for (const field of [
        "isPartial: this.isPartial,",
        "isError: this.result?.isError ?? false,",
        "outputPad: this.outputPad,",
        "lastComponent,",
      ])
        expect(context).toContain(field);
      // A tool without renderers is drawn by Pi's fallback, which follows the row's own state:
      // the fold never folds one.
      expect(body(row, "    createResultFallback()")).toContain(
        "const displayLines = this.expanded ? lines : lines.slice(0, FALLBACK_PREVIEW_LINES);",
      );
    });

    it("a click reaches the line's component first, only in fullscreen mode", () => {
      const row = dist("modes/interactive/components/tool-execution.js");
      // A "self" row hands mouse events to its own container, one row down (its blank line).
      const mouse = body(row, "    handleMouse(event)");
      expect(mouse).toContain("return this.selfRenderContainer.handleMouse({");
      expect(mouse).toContain("y: event.y - 1,");
      // Each component is wrapped in a region that asks the component first, and only otherwise
      // flips that row's expand state.
      expect(body(row, "    createResultRegion(component)")).toContain(
        "this.setExpanded(!this.expanded);",
      );
      const tuiDist = (f: string) =>
        readFileSync(
          join(REPO_ROOT, "node_modules", "@earendil-works", "pi-tui", "dist", f),
          "utf8",
        );
      expect(tuiDist("components/mouse-region.js")).toContain(
        "return childResult ?? this.onMouse(event);",
      );
      // A container routes an event to the child drawn on that line.
      expect(tuiDist("tui.js")).toContain(
        "return dispatchMouseEvent(layout.children[index], { ...event, y: event.y - childY, height: childHeight });",
      );
      // Only the fullscreen renderer turns on mouse reports; regular mode leaves them to the
      // terminal, so the line's hint names the command there.
      expect(tuiDist("tui-alt-screen.js")).toContain("\\x1b[?1006h");
      expect(tuiDist("tui.js")).not.toContain("\\x1b[?1006h");
      expect(readFileSync(join(REPO_ROOT, "node_modules", PI, "docs", "tui.md"), "utf8")).toContain(
        "Regular mode leaves mouse input to the terminal because the terminal owns scrollback.",
      );
    });

    it("a group's first row can draw the other rows' items, and their rows say what they were", () => {
      const tuiDist = (f: string) =>
        readFileSync(
          join(REPO_ROOT, "node_modules", "@earendil-works", "pi-tui", "dist", f),
          "utf8",
        );
      // Every frame draws every child again, so the group's first row draws each opened item's
      // block (made by that item's own row, which draws nothing itself) as it is now.
      expect(tuiDist("tui.js")).toContain(
        "const parts = children.map((child) => child.render(width));",
      );
      // A row's results say how long the tool ran.
      const types = readFileSync(
        join(REPO_ROOT, "node_modules", "@earendil-works", "pi-ai", "dist", "types.d.ts"),
        "utf8",
      );
      expect(types).toContain(
        "/** Milliseconds the tool's execution took, measured with a monotonic clock. Absent for legacy results. */",
      );
      // A command's row gives its exit code from the result's text; an edit's row its lines
      // changed from the result's patch.
      expect(dist("core/tools/bash.js")).toContain(
        "appendStatus(outputText, `Command exited with code $" + "{exitCode}`)",
      );
      expect(dist("core/tools/edit-diff.js")).toContain(
        'return { diff: output.join("\\n"), patch, firstChangedLine };',
      );
      expect(dist("core/tools/edit.js")).toContain("details: editDiff,");
    });

    it("the HTML export never reads renderShell, so it gets every row's own renderers", () => {
      expect(dist("core/export-html/tool-renderer.js")).not.toContain("renderShell");
      expect(dist("core/export-html/index.js")).not.toContain("renderShell");
    });

    it("thinking is drawn by the assistant message, which the expand key does not reach", () => {
      const msg = dist("modes/interactive/components/assistant-message.js");
      expect(msg).not.toContain("setExpanded(");
      expect(msg).toContain(
        "// A hidden run with an empty label renders nothing, including no spacing.",
      );
    });
  });

  describe("what keeping every panel on screen relies on (ADR 0006, Amendments, 2026-11-27)", () => {
    const piDist = (f: string) =>
      readFileSync(join(REPO_ROOT, "node_modules", PI, "dist", f), "utf8");
    const tuiDist = (f: string) =>
      readFileSync(join(REPO_ROOT, "node_modules", "@earendil-works", "pi-tui", "dist", f), "utf8");

    it("Pi calls an overlayOptions function once, when the overlay opens, and passes its object on", () => {
      const src = piDist("modes/interactive/interactive-mode.js");
      expect(src).toContain('typeof options.overlayOptions === "function"');
      expect(src).toContain("this.ui.showOverlay(c, resolveOptions())");
    });

    it("pi-tui keeps the options object and reads its width and maxHeight on every frame", () => {
      const src = tuiDist("tui.js");
      expect(src).toMatch(/\.\.\.\(options === undefined \? \{\} : \{ options \}\)/);
      expect(src).toContain("this.resolveOverlayLayout(options, 0, termWidth, termHeight)");
      expect(src).toContain("parseSizeValue(opt.width, termWidth)");
      expect(src).toContain("parseSizeValue(opt.maxHeight, termHeight)");
    });

    it("pi-tui passes a cell size reply on to extensions first, and queries it with CSI 16 t", () => {
      const src = tuiDist("tui.js");
      expect(src).toContain('this.terminal.write("\\x1b[16t")');
      expect(src.indexOf("this.inputListeners.size > 0")).toBeLessThan(
        src.indexOf("if (this.consumeCellSizeResponse(data))"),
      );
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
