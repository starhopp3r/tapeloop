#!/usr/bin/env node
import { homedir } from "node:os";
import { resolve } from "node:path";
import { route, takeAgentDir } from "./args.js";
import { STARTUP_DIRECTORY } from "./startup.js";

const out = (line: string) => process.stdout.write(`${line}\n`);
// `--agent-dir <dir>` (Pi 1.7.0) is applied first, as Pi applies it, so the rest routes as usual.
const taken = takeAgentDir(process.argv.slice(2));
if ("error" in taken) {
  process.stderr.write(`tapeloop: ${taken.error}\n`);
  process.exit(1);
}
if (taken.agentDir !== undefined) {
  const dir = taken.agentDir.replace(/^~(?=$|\/)/, homedir());
  process.env.TAPELOOP_CODING_AGENT_DIR = resolve(STARTUP_DIRECTORY, dir);
}
const r = route(taken.args);

if (r.kind === "version") {
  const { versionLine } = await import("./commands/version.js");
  out(versionLine());
} else if (r.kind === "self-update") {
  const { SELF_UPDATE_MESSAGE } = await import("./commands/self-update.js");
  process.stderr.write(`${SELF_UPDATE_MESSAGE}\n`);
  process.exitCode = 1;
} else {
  const { keyMigrationMessage, migrateLegacyKey, moveLegacyToolDir, moveMessage, takeEnvKey } =
    await import("@tapeloop/shared");
  // FIRECRAWL_API_KEY leaves the process's environment before anything else runs, and is kept in
  // memory: no program TapeLoop starts (the agent's shell, chip tools, git, Docker) inherits it
  // (ADR 0014, Amendments, 2026-11-29).
  takeEnvKey(process.env);

  // TapeLoop's tool directory used to be ~/.tapeloop/tools, which Pi reads as old custom tools when
  // started from the home directory (ADR 0004, Amendments, 2026-11-26). Move it before Pi starts.
  if (r.kind === "pi" || r.kind === "new" || r.kind === "doctor") {
    const note = moveMessage(moveLegacyToolDir());
    if (note) process.stderr.write(`${note}\n`);
    // A Firecrawl key in tapeloop.json (where it was kept before 2026-11-29) moves to its own file.
    const keyNote = keyMigrationMessage(migrateLegacyKey());
    if (keyNote) process.stderr.write(`${keyNote}\n`);
  }

  switch (r.kind) {
    case "new": {
      const [{ runNew }, { launchPi }, { STARTUP_DIRECTORY }, shared, { tapeloopDir }] =
        await Promise.all([
          import("./commands/new.js"),
          import("./launch.js"),
          import("./startup.js"),
          import("@tapeloop/shared"),
          import("./paths.js"),
        ]);
      // Test-only, as in the pack's live-info.ts: the launcher tests fix the time shown and keep
      // the cache out of the real ~/.tapeloop.
      const fixed = new Date(process.env.TAPELOOP_TEST_NOW ?? "");
      if (!Number.isNaN(fixed.getTime())) shared.setLiveClock(() => fixed);
      const liveHome = process.env.TAPELOOP_TEST_LIVE_HOME ?? tapeloopDir();
      process.exitCode = await runNew(r.args, {
        liveSources: shared.readLiveCache(shared.liveCachePath(liveHome)),
        cwd: STARTUP_DIRECTORY,
        interactive: process.stdin.isTTY === true && process.stdout.isTTY === true,
        out,
        err: (line) => process.stderr.write(`${line}\n`),
        launch: (piArgs) => launchPi(piArgs, { loadPack: true, help: false }),
      });
      break;
    }
    case "doctor": {
      const [{ runDoctor }, { STARTUP_DIRECTORY }] = await Promise.all([
        import("./commands/doctor.js"),
        import("./startup.js"),
      ]);
      process.exitCode = await runDoctor(r.args, {
        out,
        cwd: STARTUP_DIRECTORY,
        interactive: process.stdin.isTTY === true && process.stdout.isTTY === true,
      });
      break;
    }
    case "web-key": {
      const [{ homedir }, { runWebKey }] = await Promise.all([
        import("node:os"),
        import("./commands/web-key.js"),
      ]);
      process.exitCode = await runWebKey(r.args, { out, home: homedir() });
      break;
    }
    case "pi": {
      const { launchPi } = await import("./launch.js");
      await launchPi(r.args, { loadPack: r.loadPack, help: r.help });
      break;
    }
  }
}
