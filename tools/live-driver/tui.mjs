#!/usr/bin/env node
// Live-run driver for TapeLoop's terminal UI. drive.mjs speaks RPC, which never draws the TUI; this
// one runs the built CLI in a pseudo-terminal with the logged-in provider, keeps what a terminal
// would show in @xterm/headless, and takes one command at a time from a person or an agent playing
// the hobbyist. It stops TapeLoop when the session's spending passes the budget.
//
// Paths are absolute or start with ~/.
// Start:  [LIVE_BUDGET=<dollars>] node tui.mjs start <dir> <out-dir> [cols] [rows] [-- launcher args]
//         (runs in the foreground until TapeLoop exits; start it in the background)
// Send:   node tui.mjs send <out-dir> '<json command>'
//   {"keys": "text"}            types text; \r is Enter, \x1b is Esc, \t is Tab
//   {"click": [col, row]}       a left click at a 1-based cell, as an SGR mouse report
//   {"wait": "text", "timeout": ms, "gone": false}
//                               waits until the screen shows the text (or no longer shows it)
//   {"screen": true}            the screen now
//   {"cost": true}              the session's spending so far, parent and sub-agents
// Every command answers with the screen and the spending. <out-dir> gets raw.log (everything
// TapeLoop wrote), transcript.md (each command and the screen after it) and ctl.sock.
//
// Spending is read from the session files Pi writes under ~/.tapeloop/agent/sessions since the
// driver started: assistant messages' usage.cost.total, plus the sub-agent tool's per-task costs
// (Pi's totals leave them out, ADR 0009).
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { connect, createServer } from "node:net";
import { homedir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const require = createRequire(join(REPO, "package.json"));
const BUDGET = Number(process.env.LIVE_BUDGET ?? 2);
const SESSIONS = join(homedir(), ".tapeloop", "agent", "sessions");

/** A path given on the command line: absolute, or starting with ~/ (TapeLoop's code never reads the process's directory). */
function place(p) {
  if (p.startsWith("~/")) return join(homedir(), p.slice(2));
  if (isAbsolute(p)) return p;
  console.error(`give ${p} as an absolute path or one starting with ~/`);
  process.exit(2);
}

const [verb, ...rest] = process.argv.slice(2);
if (verb === "send") await send(rest[0], rest[1]);
else if (verb === "start") await start(rest);
else {
  console.error(
    "usage: tui.mjs start <dir> <out-dir> [cols] [rows] [-- args] | send <out-dir> <json>",
  );
  process.exit(2);
}

async function send(outDir, json) {
  const sock = connect(join(place(outDir), "ctl.sock"));
  sock.write(`${json}\n`);
  let reply = "";
  sock.on("data", (d) => {
    reply += d;
  });
  await new Promise((r) => sock.on("end", r));
  process.stdout.write(reply);
}

async function start(args) {
  const dashes = args.indexOf("--");
  const own = dashes < 0 ? args : args.slice(0, dashes);
  const extra = dashes < 0 ? [] : args.slice(dashes + 1);
  const [dir, outDir, colsArg, rowsArg] = own;
  const cols = Number(colsArg ?? 100);
  const rows = Number(rowsArg ?? 40);
  const out = place(outDir);
  mkdirSync(out, { recursive: true });
  const rawFile = join(out, "raw.log");
  const md = join(out, "transcript.md");
  writeFileSync(rawFile, "");
  writeFileSync(
    md,
    `# TUI live run\n\nDirectory: ${dir}. ${cols} × ${rows}. Budget $${BUDGET}.\n\n`,
  );
  const started = Date.now();

  const { spawn } = require("@lydell/node-pty");
  const { Terminal } = require("@xterm/headless");
  const term = new Terminal({ cols, rows, allowProposedApi: true, scrollback: 5000 });
  const pty = spawn(process.execPath, [join(REPO, "packages/cli/dist/bin.js"), ...extra], {
    name: "xterm-256color",
    cols,
    rows,
    cwd: place(dir),
    env: { ...process.env, TERM: "xterm-256color" },
  });
  let exited;
  pty.onData((d) => {
    appendFileSync(rawFile, d);
    term.write(d);
  });
  pty.onExit(({ exitCode }) => {
    exited = exitCode;
    appendFileSync(
      md,
      `\nTapeLoop exited with code ${exitCode} after ${Math.round((Date.now() - started) / 1000)} s. Spent $${cost().total.toFixed(4)}.\n`,
    );
    setTimeout(() => {
      server.close();
      rmSync(join(out, "ctl.sock"), { force: true });
      process.exit(0);
    }, 500);
  });

  const screen = () => {
    const b = term.buffer.active;
    return [...Array(rows).keys()]
      .map((y) => b.getLine(b.viewportY + y)?.translateToString(true) ?? "")
      .join("\n");
  };

  function cost() {
    const parent = { total: 0, sub: 0 };
    if (!existsSync(SESSIONS)) return { ...parent, total: 0 };
    for (const d of readdirSync(SESSIONS)) {
      const full = join(SESSIONS, d);
      for (const f of readdirSync(full)) {
        const file = join(full, f);
        if (!f.endsWith(".jsonl") || statSync(file).mtimeMs < started) continue;
        for (const line of readFileSync(file, "utf8").split("\n")) {
          if (!line.includes('"message"')) continue;
          let e;
          try {
            e = JSON.parse(line);
          } catch {
            continue;
          }
          const m = e.message;
          if (m?.role === "assistant") parent.total += m.usage?.cost?.total ?? 0;
          if (m?.role === "toolResult" && m.toolName === "subagent") {
            for (const t of m.details?.tasks ?? []) parent.sub += t.usage?.cost ?? 0;
          }
        }
      }
    }
    return { parent: parent.total, sub: parent.sub, total: parent.total + parent.sub };
  }

  // The budget: checked every five seconds; Esc first, then the process.
  const watch = setInterval(() => {
    const c = cost();
    if (c.total > BUDGET && exited === undefined) {
      appendFileSync(md, `\n**Budget passed** ($${c.total.toFixed(4)} > $${BUDGET}): stopping.\n`);
      pty.write("\x1b");
      setTimeout(() => pty.kill(), 3000);
      clearInterval(watch);
    }
  }, 5000);

  const wait = async (needle, timeout, gone) => {
    const deadline = Date.now() + timeout;
    while (
      screen().includes(needle) === Boolean(gone) &&
      Date.now() < deadline &&
      exited === undefined
    ) {
      await new Promise((r) => setTimeout(r, 250));
    }
    return screen().includes(needle) !== Boolean(gone);
  };

  const server = createServer((sock) => {
    let buf = "";
    sock.on("data", async (d) => {
      buf += d;
      const nl = buf.indexOf("\n");
      if (nl < 0) return;
      const cmd = JSON.parse(buf.slice(0, nl));
      let note = "";
      if (cmd.keys !== undefined) pty.write(cmd.keys);
      if (cmd.click) {
        const [x, y] = cmd.click;
        pty.write(`\x1b[<0;${x};${y}M`);
        await new Promise((r) => setTimeout(r, 40));
        pty.write(`\x1b[<0;${x};${y}m`);
      }
      if (cmd.wait !== undefined) {
        const ok = await wait(cmd.wait, cmd.timeout ?? 60_000, cmd.gone);
        note = ok
          ? ""
          : `timed out waiting for ${JSON.stringify(cmd.wait)}${cmd.gone ? " to go" : ""}`;
      } else {
        await new Promise((r) => setTimeout(r, cmd.settle ?? 600));
      }
      const c = cost();
      const shown = screen();
      appendFileSync(
        md,
        `## ${JSON.stringify(cmd)}\n\n${note ? `${note}\n\n` : ""}Spent $${c.total.toFixed(4)}.\n\n\`\`\`\n${shown}\n\`\`\`\n\n`,
      );
      sock.end(
        `${note ? `${note}\n` : ""}exited: ${exited ?? "no"} · spent $${c.total.toFixed(4)} (parent $${c.parent.toFixed(4)}, sub-agents $${c.sub.toFixed(4)})\n${shown}\n`,
      );
    });
  });
  rmSync(join(out, "ctl.sock"), { force: true });
  server.listen(join(out, "ctl.sock"));
}
