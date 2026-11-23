#!/usr/bin/env node
import { route } from "./args.js";
import { runDoctor } from "./commands/doctor.js";
import { runNew } from "./commands/new.js";
import { SELF_UPDATE_MESSAGE } from "./commands/self-update.js";
import { versionLine } from "./commands/version.js";
import { launchPi } from "./launch.js";

const out = (line: string) => process.stdout.write(`${line}\n`);
const r = route(process.argv.slice(2));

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
      cwd: process.cwd(),
      interactive: process.stdin.isTTY === true && process.stdout.isTTY === true,
      out,
      err: (line) => process.stderr.write(`${line}\n`),
      launch: (piArgs) => launchPi(piArgs, { loadPack: true, help: false }),
    });
    break;
  case "doctor":
    process.exitCode = await runDoctor(r.args, {
      out,
      cwd: process.cwd(),
      interactive: process.stdin.isTTY === true && process.stdout.isTTY === true,
    });
    break;
  case "pi":
    await launchPi(r.args, { loadPack: r.loadPack, help: r.help });
    break;
}
