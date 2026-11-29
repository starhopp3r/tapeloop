#!/usr/bin/env node
import { homedir } from "node:os";
import {
  keyMigrationMessage,
  migrateLegacyKey,
  moveLegacyToolDir,
  moveMessage,
  takeEnvKey,
} from "@tapeloop/shared";
import { route } from "./args.js";
import { runDoctor } from "./commands/doctor.js";
import { runNew } from "./commands/new.js";
import { SELF_UPDATE_MESSAGE } from "./commands/self-update.js";
import { versionLine } from "./commands/version.js";
import { runWebKey } from "./commands/web-key.js";
import { launchPi } from "./launch.js";
import { STARTUP_DIRECTORY } from "./startup.js";

// FIRECRAWL_API_KEY leaves the process's environment before anything else runs, and is kept in
// memory: no program TapeLoop starts (the agent's shell, chip tools, git, Docker) inherits it
// (ADR 0014, Amendments, 2026-11-29).
takeEnvKey(process.env);

const out = (line: string) => process.stdout.write(`${line}\n`);
const r = route(process.argv.slice(2));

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
  case "version":
    out(versionLine());
    break;
  case "self-update":
    process.stderr.write(`${SELF_UPDATE_MESSAGE}\n`);
    process.exitCode = 1;
    break;
  case "new":
    process.exitCode = await runNew(r.args, {
      cwd: STARTUP_DIRECTORY,
      interactive: process.stdin.isTTY === true && process.stdout.isTTY === true,
      out,
      err: (line) => process.stderr.write(`${line}\n`),
      launch: (piArgs) => launchPi(piArgs, { loadPack: true, help: false }),
    });
    break;
  case "doctor":
    process.exitCode = await runDoctor(r.args, {
      out,
      cwd: STARTUP_DIRECTORY,
      interactive: process.stdin.isTTY === true && process.stdout.isTTY === true,
    });
    break;
  case "web-key":
    process.exitCode = await runWebKey(r.args, { out, home: homedir() });
    break;
  case "pi":
    await launchPi(r.args, { loadPack: r.loadPack, help: r.help });
    break;
}
