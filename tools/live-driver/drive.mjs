#!/usr/bin/env node
// Live-run driver for TapeLoop over RPC. Plays a hobbyist who takes the recommended option on every
// `question` call. Guard and tool-setup dialogs are checked against the run's expected list: an
// expected one is allowed, anything else is DECLINED, logged in full and reported as a finding.
// Expected dialogs that never appeared are reported too.
//
// Usage: [LIVE_BUDGET=<dollars>] node drive.mjs <run.json> [spent so far, in dollars]
// run.json: { name, project, transcripts, steps: [{ label, prompt, expect: [{ id, kind, match, optional }] }] }
//   kind: "guard" (TapeLoop guard dialog; match is tested against the body, e.g. "\\[git-commit\\]")
//         "setup" (a chip tool's setup confirmation; match against title + body)
//         "confirm" (any other confirm; match against title + body)
//   answer: "decline" makes an expected dialog one the hobbyist refuses (reported as expected).
// A step may also have:
//   promptFile: a file sent the way Pi embeds `tapeloop @<file>` (`prompt`, if any, follows it);
//   afterTool: { tool, seconds, action: "abort" | "kill" | "shell" | "command", command } acts that
//     many seconds after the named tool starts: abort the run (Esc), SIGKILL TapeLoop (the run ends
//     there), run a shell command (e.g. stop the Docker daemon), or send a slash command such as
//     /stop-research, which Pi runs at once even while the agent works;
//   answers: [{ match, pick }] picks, for a select whose title matches `match`, the option matching
//     `pick` instead of the first (deep research's plan: "Edit the list", "Skip research");
//   editor: the text a hobbyist leaves in an editor dialog (the plan's list), instead of declining.
// The run may also have `ask`: a directory. Every question (a select that is not a guard dialog, and
//   an input) is then written to <ask>/q-<n>.json and the driver waits for <ask>/a-<n>.json:
//   { "value": "<the option or the typed text>", "by": "<who answered and why>" } or
//   { "cancelled": true }. Whoever plays the designer answers each one in turn; `answers` still wins
//   for a matching title (ADR 0014, Amendments, 2026-11-30: the real deep run).
// The run may also have:
//   env: variables for TapeLoop (the stubbed web and parser of ADR 0014's tests);
//   home: a throwaway HOME, made fresh: Pi's agent directory linked in (the login),
//     .tapeloop/tapeloop.json written from homeSettings (research settings), and a fake key given as
//     homeSettings.firecrawl.apiKey written to .tapeloop/secrets/firecrawl-api-key, where
//     `tapeloop web-key` keeps it (ADR 0014, Amendments, 2026-11-29).
import { execSync, spawn } from "node:child_process";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// The repository this file lives in (tools/live-driver/drive.mjs), whose built CLI it runs.
const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const home = (p) => (p.startsWith("~/") ? join(homedir(), p.slice(2)) : p);
const GUARD_TITLE = "TapeLoop guard: allow this?";
const SETUP_TITLE = "TapeLoop needs to set up tools for";

const run = JSON.parse(readFileSync(process.argv[2], "utf8"));
run.project = home(run.project);
run.transcripts = home(run.transcripts);
mkdirSync(run.transcripts, { recursive: true });
const base = join(run.transcripts, run.name);
const md = `${base}.md`;
const eventsFile = `${base}.events.jsonl`;
const metricsFile = `${base}.metrics.jsonl`;
writeFileSync(
  md,
  `# ${run.title ?? run.name}\n\nProject: ${run.project}. Driver: RPC, hobbyist taking the recommended option; guard and setup dialogs allowed only when expected.\n\n`,
);
writeFileSync(eventsFile, "");
writeFileSync(metricsFile, "");
const out = (s) => appendFileSync(md, `${s}\n`);
const clip = (s, n = 2500) =>
  s.length > n ? `${s.slice(0, n)}\n… (${s.length - n} more characters)` : s;

// A throwaway HOME: the user's Pi login linked in, and TapeLoop's settings for this run only.
let runHome;
if (run.home) {
  runHome = home(run.home);
  if (existsSync(runHome)) rmSync(runHome, { recursive: true, force: true });
  mkdirSync(join(runHome, ".tapeloop"), { recursive: true });
  symlinkSync(join(homedir(), ".tapeloop", "agent"), join(runHome, ".tapeloop", "agent"));
  const { firecrawl, ...settings } = run.homeSettings ?? {};
  const { apiKey, ...firecrawlRest } = firecrawl ?? {};
  writeFileSync(
    join(runHome, ".tapeloop", "tapeloop.json"),
    `${JSON.stringify(Object.keys(firecrawlRest).length > 0 ? { ...settings, firecrawl: firecrawlRest } : settings, null, 2)}\n`,
    { mode: 0o600 },
  );
  if (apiKey) {
    mkdirSync(join(runHome, ".tapeloop", "secrets"), { mode: 0o700 });
    writeFileSync(join(runHome, ".tapeloop", "secrets", "firecrawl-api-key"), `${apiKey}\n`, {
      mode: 0o600,
    });
  }
}
const runEnv = Object.fromEntries(
  Object.entries(run.env ?? {}).map(([k, v]) => [
    k,
    typeof v === "string" ? home(v.replace("$REPO", REPO)) : v,
  ]),
);
const child = spawn(
  "node",
  [join(REPO, "packages/cli/dist/bin.js"), "--mode", "rpc", ...(run.args ?? [])],
  {
    cwd: run.project,
    stdio: ["pipe", "pipe", "pipe"],
    env: { ...process.env, ...runEnv, ...(runHome ? { HOME: runHome } : {}) },
  },
);
child.stderr.on("data", (d) => appendFileSync(`${base}.stderr.log`, d));
// After a planned kill, later writes must not crash the driver.
child.stdin.on("error", () => {});

let buf = "";
const waiters = new Map();
let onEvent = () => {};
child.stdout.on("data", (d) => {
  buf += d.toString("utf8");
  for (let i = buf.indexOf("\n"); i >= 0; i = buf.indexOf("\n")) {
    const line = buf.slice(0, i).replace(/\r$/, "");
    buf = buf.slice(i + 1);
    if (!line.trim()) continue;
    let rec;
    try {
      rec = JSON.parse(line);
    } catch {
      continue;
    }
    if (rec.type !== "message_update") appendFileSync(eventsFile, `${line}\n`);
    if (rec.type === "response" && rec.id && waiters.has(rec.id)) {
      waiters.get(rec.id)(rec);
      waiters.delete(rec.id);
      continue;
    }
    onEvent(rec);
  }
});
let exited = false;
let onExit = () => {};
child.on("exit", (code, signal) => {
  exited = true;
  out(`\n_TapeLoop exited with code ${code}${signal ? ` (${signal})` : ""}._`);
  onExit();
});

let seq = 0;
function send(cmd) {
  const id = `d${++seq}`;
  child.stdin.write(`${JSON.stringify({ id, ...cmd })}\n`);
  return new Promise((res) => waiters.set(id, res));
}
function reply(id, body) {
  child.stdin.write(`${JSON.stringify({ type: "extension_ui_response", id, ...body })}\n`);
}

async function stats() {
  if (exited) return {};
  const r = await Promise.race([
    send({ type: "get_session_stats" }),
    new Promise((res) => setTimeout(() => res({}), 10_000)),
  ]);
  return r.data ?? {};
}

const report = [];
// Stop rules (the owner's, 2026-11-25): more than one unexpected dialog in a run, or total spend
// above the budget (spent in earlier runs is passed as argv[3]).
const spentBefore = Number(process.argv[3] ?? 0);
// The owner's limit for the session: $3 by default, or LIVE_BUDGET (raised to $4 for chip session 2).
const BUDGET = Number(process.env.LIVE_BUDGET ?? 3);
let runUnexpected = 0;
let stopReason;
function noteUnexpected() {
  runUnexpected++;
  if (runUnexpected > 1 && !stopReason) {
    stopReason = "a second unexpected dialog in this run";
    setTimeout(() => send({ type: "abort" }), 500);
  }
}

async function step(s) {
  out(`\n---\n\n## Step: ${s.label}\n\n**User:**\n\n${s.prompt}\n`);
  const before = await stats();
  const seen = { questions: [], dialogs: [], unexpected: [], turns: 0, tools: [] };
  const expected = (s.expect ?? []).map((e) => ({ ...e, hits: 0, re: new RegExp(e.match, "s") }));
  const started = Date.now();
  let actedAfterTool = false;
  const done = new Promise((resolve) => {
    onExit = () => resolve({ exited: true });
    onEvent = (rec) => {
      switch (rec.type) {
        case "turn_start":
          seen.turns++;
          break;
        case "message_end":
          if (rec.message?.role === "assistant") {
            for (const c of rec.message.content ?? []) {
              if (c.type === "text" && c.text.trim()) out(`**Assistant:**\n\n${c.text.trim()}\n`);
            }
            if (rec.message.stopReason === "error")
              out(`_Provider error: ${rec.message.errorMessage ?? ""}_\n`);
          }
          break;
        case "tool_execution_start":
          seen.tools.push(rec.toolName);
          if (s.afterTool && !actedAfterTool && rec.toolName === s.afterTool.tool) {
            actedAfterTool = true;
            const a = s.afterTool;
            setTimeout(() => {
              out(
                `_Driver: ${a.seconds}s after ${a.tool} started: ${a.action}${a.command ? ` \`${a.command}\`` : ""}._\n`,
              );
              if (a.action === "abort") send({ type: "abort" });
              else if (a.action === "command") send({ type: "prompt", message: a.command });
              else if (a.action === "kill") child.kill("SIGKILL");
              else if (a.action === "shell") {
                try {
                  out(
                    `\`\`\`\n${execSync(a.command, { cwd: run.project, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] })}\n\`\`\`\n`,
                  );
                } catch (e) {
                  out(`_Driver: the command failed: ${e.message}_\n`);
                }
              }
            }, a.seconds * 1000);
          }
          out(`**Tool call:** \`${rec.toolName}\` ${clip(JSON.stringify(rec.args ?? {}), 1500)}\n`);
          break;
        case "tool_execution_end": {
          const t = (rec.result?.content ?? [])
            .filter((c) => c.type === "text")
            .map((c) => c.text)
            .join("\n");
          out(
            `**Tool result:** \`${rec.toolName}\`${rec.isError ? " (error)" : ""}\n\n\`\`\`\n${clip(t)}\n\`\`\`\n`,
          );
          break;
        }
        case "extension_ui_request":
          handleUi(rec, seen, expected, s);
          break;
        case "agent_settled":
          resolve(rec);
          break;
      }
    };
  });
  let agentStarted = false;
  const prevOnEvent = onEvent;
  onEvent = (rec) => {
    if (rec.type === "agent_start") agentStarted = true;
    prevOnEvent(rec);
  };
  let message = s.prompt ?? "";
  if (s.promptFile) {
    const abs = realpathSync(join(run.project, s.promptFile));
    message = `<file name="${abs}">\n${readFileSync(abs, "utf8")}\n</file>\n${message}`;
  }
  const resp = await send({ type: "prompt", message });
  if (resp.success === false) out(`_Prompt failed: ${resp.error}_\n`);
  // A command (such as a skill's short command) is "handled" but may start a run itself.
  if (resp.data?.disposition === "handled") {
    for (let i = 0; i < 50 && !agentStarted; i++) await new Promise((r) => setTimeout(r, 100));
  }
  if (resp.data?.disposition !== "handled" || agentStarted) {
    const timeout = new Promise((r) =>
      setTimeout(() => r({ timeout: true }), (s.timeoutMin ?? 45) * 60_000),
    );
    const end = await Promise.race([done, timeout]);
    if (end.timeout) {
      out("_Driver: step timed out; aborting._\n");
      await send({ type: "abort" });
    }
  }
  const after = await stats();
  const missing = expected.filter((e) => e.hits === 0 && !e.optional).map((e) => e.id);
  const m = {
    step: s.label,
    seconds: Math.round((Date.now() - started) / 1000),
    turns: seen.turns,
    questions: seen.questions.length,
    dialogs: seen.dialogs.length,
    unexpected: seen.unexpected,
    missingExpected: missing,
    tokens: {
      input: (after.tokens?.input ?? 0) - (before.tokens?.input ?? 0),
      cacheRead: (after.tokens?.cacheRead ?? 0) - (before.tokens?.cacheRead ?? 0),
      output: (after.tokens?.output ?? 0) - (before.tokens?.output ?? 0),
    },
    cost: Math.round(((after.cost ?? 0) - (before.cost ?? 0)) * 10000) / 10000,
    tools: seen.tools,
  };
  appendFileSync(metricsFile, `${JSON.stringify(m)}\n`);
  out(
    `\n**Driver summary:** ${m.questions} question call(s), ${m.dialogs} expected dialog(s), ${m.unexpected.length} unexpected (declined), missing expected: ${missing.join(", ") || "none"}; ${m.turns} turns, $${m.cost}, ${m.seconds}s.\n`,
  );
  report.push(m);
}

let askSeq = 0;
/** Writes the question for whoever plays the designer and waits for the answer file. */
async function askPlayer(rec) {
  const dir = home(run.ask);
  mkdirSync(dir, { recursive: true });
  const n = ++askSeq;
  writeFileSync(
    join(dir, `q-${n}.json`),
    `${JSON.stringify({ n, method: rec.method, title: rec.title ?? "", options: rec.options ?? [] }, null, 2)}\n`,
  );
  const file = join(dir, `a-${n}.json`);
  for (;;) {
    if (exited) return { cancelled: true, by: "TapeLoop exited" };
    if (existsSync(file)) {
      try {
        return JSON.parse(readFileSync(file, "utf8"));
      } catch {
        // Half written: read again.
      }
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
}

function handleUi(rec, seen, expected, s = {}) {
  const { method, id } = rec;
  if (!["select", "confirm", "input", "editor"].includes(method)) return;
  const title = rec.title ?? "";
  const body = `${title}\n${rec.message ?? ""}`;
  const isGuard = title.startsWith(GUARD_TITLE);
  const isSetup = method === "confirm" && title.startsWith(SETUP_TITLE);
  if (
    run.ask &&
    ((method === "select" && !isGuard) || method === "input") &&
    !(s.answers ?? []).some((a) => new RegExp(a.match, "s").test(title))
  ) {
    seen.questions.push({ title, options: rec.options });
    askPlayer(rec).then((a) => {
      out(
        `**Question (${method}), answered by ${a.by ?? "the player"}:** ${title}\n\n${(rec.options ?? []).map((o) => `- ${o}`).join("\n")}\n\n→ ${a.cancelled ? "(cancelled)" : a.value}\n`,
      );
      reply(id, a.cancelled ? { cancelled: true } : { value: a.value });
    });
    return;
  }
  if (method === "select" && !isGuard) {
    // A question from the question tool: the recommended option is first, unless the step says
    // which option this hobbyist picks for a dialog with this title.
    const answer = (s.answers ?? []).find((a) => new RegExp(a.match, "s").test(title));
    const pick = answer
      ? (rec.options ?? []).find((o) => new RegExp(answer.pick).test(o))
      : rec.options?.[0];
    seen.questions.push({ title, options: rec.options });
    out(
      `**Question (driver picks ${answer ? "as the step says" : "the first, recommended option"}):** ${title}\n\n${(rec.options ?? []).map((o) => `- ${o}`).join("\n")}\n\n→ ${pick}\n`,
    );
    reply(id, { value: pick });
    return;
  }
  if (method === "editor" && typeof s.editor === "string") {
    seen.questions.push({ title, editor: true });
    out(`**Editor (driver leaves this text):** ${title}\n\n\`\`\`\n${s.editor}\n\`\`\`\n`);
    reply(id, { value: s.editor });
    return;
  }
  if (method === "input" || method === "editor") {
    seen.unexpected.push({ method, title });
    out(`**UNEXPECTED ${method} (declined):** ${title}\n`);
    noteUnexpected();
    reply(id, { cancelled: true });
    return;
  }
  const kind = isGuard ? "guard" : isSetup ? "setup" : "confirm";
  const match = expected.find((e) => e.kind === kind && e.re.test(body));
  if (match) {
    match.hits++;
    seen.dialogs.push({ kind, id: match.id, title, answer: match.answer ?? "allow" });
    if (match.answer === "decline") {
      out(
        `**Dialog (${kind}, expected: ${match.id}) → declined, as planned:**\n\n\`\`\`\n${clip(body, 3000)}\n\`\`\`\n`,
      );
      if (method === "select") reply(id, { value: "Block" });
      else reply(id, { confirmed: false });
      return;
    }
    out(
      `**Dialog (${kind}, expected: ${match.id}) → allowed:**\n\n\`\`\`\n${clip(body, 3000)}\n\`\`\`\n`,
    );
    if (method === "select") reply(id, { value: "Allow" });
    else reply(id, { confirmed: true });
    return;
  }
  seen.unexpected.push({ kind, title: title.split("\n")[0], body: clip(body, 3000) });
  noteUnexpected();
  out(`**UNEXPECTED DIALOG (${kind}) → DECLINED:**\n\n\`\`\`\n${clip(body, 3000)}\n\`\`\`\n`);
  if (method === "select") reply(id, { value: "Block" });
  else reply(id, { confirmed: false });
}

let spent = 0;
const runStarted = Date.now();
for (const s of run.steps) {
  if (exited) {
    out(`\n**Driver: TapeLoop has exited; step "${s.label}" not run.**\n`);
    break;
  }
  await step(s);
  spent += report.at(-1)?.cost ?? 0;
  if (spentBefore + spent > BUDGET)
    stopReason ??= `total spend $${(spentBefore + spent).toFixed(3)} passed $${BUDGET}`;
  if (stopReason) {
    out(`\n**Driver stopped the run: ${stopReason}.**\n`);
    break;
  }
}
child.stdin.end();
await new Promise((r) => setTimeout(r, 3000));
child.kill("SIGTERM");
// ADR 0014: the Firecrawl key must appear in no output of the run. Every file the run could have
// written is searched: the transcript, events and stderr, the project (sub-agent logs included),
// the throwaway HOME except the key file, and Pi's session files written
// since the run started.
const secret = run.homeSettings?.firecrawl?.apiKey;
let secretHits;
if (secret) {
  const { readdirSync, statSync } = await import("node:fs");
  secretHits = [];
  const scan = (dir, since = 0) => {
    let entries = [];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const p = join(dir, e.name);
      if (e.isSymbolicLink()) continue;
      if (e.isDirectory()) {
        if (e.name === ".git" || e.name === "node_modules") continue;
        scan(p, since);
      } else if (e.isFile()) {
        if (runHome && p === join(runHome, ".tapeloop", "secrets", "firecrawl-api-key")) continue;
        try {
          const st = statSync(p);
          if (st.mtimeMs < since || st.size > 50_000_000) continue;
          if (readFileSync(p).includes(secret)) secretHits.push(p);
        } catch {}
      }
    }
  };
  for (const f of [md, eventsFile, metricsFile, `${base}.stderr.log`]) {
    try {
      if (readFileSync(f).includes(secret)) secretHits.push(f);
    } catch {}
  }
  scan(run.project);
  if (runHome) scan(runHome);
  scan(join(homedir(), ".tapeloop", "agent", "sessions"), runStarted);
  out(
    `\n**Key check:** the fake Firecrawl key appears in ${secretHits.length === 0 ? "no output of this run" : secretHits.join(", ")}.\n`,
  );
}
writeFileSync(
  `${base}.report.json`,
  JSON.stringify(
    { report, stopReason, runCost: spent, ...(secretHits ? { secretHits } : {}) },
    null,
    2,
  ),
);
console.log(
  JSON.stringify(
    { report, stopReason, runCost: spent, ...(secretHits ? { secretHits } : {}) },
    null,
    2,
  ),
);
process.exit(0);
