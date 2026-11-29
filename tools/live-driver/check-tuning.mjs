#!/usr/bin/env node
// Checks a deep-research tuning run (runs/research-t1.json, and the real run, ADR 0014, Amendments,
// 2026-11-29): the plan dialog and the report list the angles left out, each track keeps to its
// steps, a textbook fact (8N1's bit order) takes no more than one step of a track, and the follow-up
// pass goes only to unresolved items a spec decision depends on, within its own steps.
//
// Usage: node tools/live-driver/check-tuning.mjs <project> <transcripts/<run>.events.jsonl>
import { readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const home = (p) => (p ?? "").replace(/^~\//, `${homedir()}/`);
const project = home(process.argv[2]);
const events = readFileSync(home(process.argv[3]), "utf8")
  .split("\n")
  .flatMap((l) => {
    try {
      return [JSON.parse(l)];
    } catch {
      return [];
    }
  });
const report = readFileSync(join(project, "docs/research.md"), "utf8");
const ANGLES = ["prior art", "architecture", "standards", "limits", "verification", "pitfalls"];
const TEXTBOOK = /\blsb\b|least[- ]significant|bit[- ]order|lsb[- ]first/i;

let failures = 0;
const say = (ok, text) => {
  if (!ok) failures++;
  console.log(`${ok ? "ok  " : "FAIL"} ${text}`);
};
const section = (title) => {
  const m = report.split(/^## /m).find((s) => s.startsWith(title));
  return m ? m.slice(title.length).trim() : undefined;
};

// The lead's tool calls and dialogs, from the driver's events log (the transcript shortens arguments).
const leadCalls = [];
const pending = new Map();
for (const [at, e] of events.entries()) {
  if (e.type === "tool_execution_start")
    pending.set(e.toolCallId, { tool: e.toolName, args: e.args ?? {}, at });
  if (e.type === "tool_execution_end" && pending.has(e.toolCallId)) {
    const c = pending.get(e.toolCallId);
    c.result = (e.result?.content ?? []).map((x) => x.text ?? "").join("");
    leadCalls.push(c);
  }
}
const dialogs = events
  .filter((e) => e.type === "extension_ui_request")
  .map((e) => `${e.title ?? ""}\n${e.message ?? ""}`);

// 1. The dialog lists the angles left out, each with its reason; the report lists the same.
const plan = leadCalls.find((c) => c.tool === "tt_research" && c.args.action === "plan");
const dialog = dialogs.find((d) => d.includes("Deep research:")) ?? "";
const covered = new Set(
  (plan?.args.subQuestions ?? []).flatMap((s) =>
    ANGLES.filter((a) => s.angle?.toLowerCase().includes(a)),
  ),
);
const leftOut = ANGLES.filter((a) => !covered.has(a));
say(
  Boolean(plan),
  `the lead planned ${plan?.args.subQuestions?.length ?? 0} sub-questions; left out: ${leftOut.join(", ") || "none"}`,
);
for (const a of leftOut) {
  const line = dialog.split("\n").find((l) => l.startsWith(`- ${a}:`));
  say(
    Boolean(line && line.length > a.length + 6),
    `the dialog lists ${a} with a reason${line ? `: ${line.slice(a.length + 4, a.length + 90)}` : ""}`,
  );
}
const angleSection = section("Angles left out") ?? "";
for (const a of leftOut)
  say(angleSection.toLowerCase().includes(a), `the report's "Angles left out" names ${a}`);
say(
  /each has 12 steps/.test(plan?.result ?? ""),
  "the plan gave each track 12 steps (research.trackSteps)",
);

// 2. Each researcher's steps, and the textbook fact.
const runsDir = join(project, ".tapeloop/runs");
// The n-th subagent call wrote the n-th "-subagents" folder; its tasks say which are the pass's.
const agentCalls = leadCalls.filter((c) => c.tool === "subagent" && c.args.tasks);
const logs = readdirSync(runsDir)
  .filter((d) => d.endsWith("-subagents"))
  .sort()
  .flatMap((d, k) =>
    readdirSync(join(runsDir, d))
      .filter((f) => f.endsWith("-researcher.jsonl"))
      .map((f) => ({
        file: join(runsDir, d, f),
        pass: agentCalls[k]?.args.tasks[Number(f.split("-")[0]) - 1]?.pass ?? "track",
      })),
  );
const researchers = logs.map(({ file, pass }) => {
  const calls = [];
  const pend = new Map();
  let task = "";
  for (const l of readFileSync(file, "utf8").split("\n")) {
    let e;
    try {
      e = JSON.parse(l);
    } catch {
      continue;
    }
    if (!task && e.type === "message_end" && e.message?.role === "user")
      task = (e.message.content ?? []).map((c) => c.text ?? "").join("");
    if (e.type === "tool_execution_start" && e.toolName?.startsWith("tt_web"))
      pend.set(e.toolCallId, { tool: e.toolName, args: e.args });
    if (e.type === "tool_execution_end" && pend.has(e.toolCallId)) {
      const c = pend.get(e.toolCallId);
      pend.delete(e.toolCallId);
      c.result = (e.result?.content ?? []).map((x) => x.text ?? "").join("");
      calls.push(c);
    }
  }
  const refused = (c) =>
    /budget of \d+ searches and reads is spent|follow-up pass's \d+ steps are spent/.test(c.result);
  // The tool's own rule (webRead's memo): an address this researcher already read is read again
  // at no cost, whatever pages or text it asks for, and takes no step.
  const free = (c) =>
    c.tool === "tt_web_read" &&
    calls.some(
      (d) =>
        calls.indexOf(d) < calls.indexOf(c) &&
        d.args.target?.trim() === c.args.target?.trim() &&
        !refused(d),
    );
  const steps = calls.filter((c) => !refused(c) && !free(c));
  return { file, task, calls, steps, followup: pass === "followup" };
});
for (const r of researchers) {
  const name = `${r.file.split("/").slice(-2).join("/")}${r.followup ? " (follow-up pass)" : ""}`;
  const textbook = r.steps.filter((c) => TEXTBOOK.test(JSON.stringify(c.args)));
  if (!r.followup) say(r.steps.length <= 12, `${name}: ${r.steps.length} steps (at most 12)`);
  say(
    textbook.length <= 1,
    `${name}: ${textbook.length} step(s) on 8N1's bit order${textbook.length ? ` (${textbook.map((c) => JSON.stringify(c.args).slice(0, 70)).join("; ")})` : ""}`,
  );
}

// 3. The follow-up pass: its items each tied to a decision, its steps within 6 in all, its reads on them.
const fu = leadCalls.find((c) => c.tool === "tt_research" && c.args.action === "followup");
say(
  Boolean(fu),
  `the lead called tt_research followup${fu ? ` with ${fu.args.items?.length ?? 0} item(s)` : ""}`,
);
const items = (fu?.args.items ?? []).filter((i) => i.item?.trim() && i.decision?.trim());
for (const [k, i] of items.entries()) console.log(`     ${k + 1}. ${i.item} -> ${i.decision}`);
if (fu && items.length > 0) {
  say(
    items.length === (fu.args.items ?? []).length,
    "every follow-up item names the decision it settles",
  );
  const passResearchers = researchers.filter((r) => r.followup);
  const leadSteps = leadCalls.filter(
    (c) => c.at > fu.at && c.tool.startsWith("tt_web") && !/steps are spent/.test(c.result),
  );
  const passSteps = passResearchers.reduce((n, r) => n + r.steps.length, 0) + leadSteps.length;
  say(passSteps <= 6, `the follow-up pass took ${passSteps} step(s) in all (at most 6)`);
  for (const r of passResearchers)
    for (const c of r.steps)
      console.log(`     pass: ${c.tool} ${JSON.stringify(c.args).slice(0, 110)}`);
  for (const c of leadSteps)
    console.log(`     pass (lead): ${c.tool} ${JSON.stringify(c.args).slice(0, 110)}`);
}
const pass = section("Follow-up pass");
say(
  Boolean(pass && pass.length > 20),
  `the report's "Follow-up pass" says what it tried and settled${pass ? `: ${pass.replace(/\s+/g, " ").slice(0, 160)}` : ""}`,
);
console.log(failures === 0 ? "All tuning checks passed." : `${failures} tuning check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
