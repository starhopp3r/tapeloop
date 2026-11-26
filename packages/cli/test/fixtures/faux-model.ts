// Test-only Pi extension: an offline model so runs need no credentials or network.
// TAPELOOP_TEST_BASH_CMD: the first reply is a bash tool call running that command.
// TAPELOOP_TEST_TOOL: the first reply calls that tool (after the bash call), with the JSON object
// in TAPELOOP_TEST_TOOL_ARGS as its arguments, or none.
// TAPELOOP_TEST_LOG: each session_start appends "mode=<mode> hasUI=<bool>".
// TAPELOOP_TEST_CRASH: registers /test-crash, which throws outside any handler (an uncaught
// exception), as an extension bug would.
// TAPELOOP_TEST_PROMPT_LOG: each user prompt that starts a run is appended as one JSON line.
// TAPELOOP_TEST_STEPS: a JSON list of tool calls, [{ "tool": "bash", "args": { … } }, …], one
// reply each, after the two above; in a sub-agent (TAPELOOP_SUBAGENT set) TAPELOOP_TEST_SUBAGENT_STEPS
// instead, so a sub-agent does not repeat its parent's script.
// TAPELOOP_TEST_CANCEL_SWITCH: cancels every session switch (session_before_switch), as another
// extension may.
import { appendFileSync } from "node:fs";
import { fauxAssistantMessage, fauxProvider, fauxToolCall } from "@earendil-works/pi-ai";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function fauxModel(pi: ExtensionAPI) {
  const faux = fauxProvider({ provider: "tapeloop-test-faux", models: [{ id: "echo" }] });
  const steps = [];
  const bash = process.env.TAPELOOP_TEST_BASH_CMD;
  if (bash) {
    steps.push(() =>
      fauxAssistantMessage(fauxToolCall("bash", { command: bash }), { stopReason: "toolUse" }),
    );
  }
  const tool = process.env.TAPELOOP_TEST_TOOL;
  if (tool) {
    const args = JSON.parse(process.env.TAPELOOP_TEST_TOOL_ARGS || "{}");
    steps.push(() => fauxAssistantMessage(fauxToolCall(tool, args), { stopReason: "toolUse" }));
  }
  const script = process.env.TAPELOOP_SUBAGENT
    ? process.env.TAPELOOP_TEST_SUBAGENT_STEPS
    : process.env.TAPELOOP_TEST_STEPS;
  type Args = Parameters<typeof fauxToolCall>[1];
  for (const step of JSON.parse(script || "[]") as { tool: string; args?: Args }[]) {
    steps.push(() =>
      fauxAssistantMessage(fauxToolCall(step.tool, step.args ?? {}), { stopReason: "toolUse" }),
    );
  }
  for (let i = 0; i < 20; i++) steps.push(() => fauxAssistantMessage("pong from faux model"));
  faux.setResponses(steps);
  pi.registerProvider(faux.provider);

  if (process.env.TAPELOOP_TEST_CRASH) {
    pi.registerCommand("test-crash", {
      description: "Test only: crash with an uncaught exception",
      handler: async () => {
        setTimeout(() => {
          throw new Error("test crash from the faux extension");
        }, 0);
      },
    });
  }

  if (process.env.TAPELOOP_TEST_CANCEL_SWITCH) {
    pi.on("session_before_switch", async () => ({ cancel: true }));
  }

  pi.on("before_agent_start", async (event) => {
    const log = process.env.TAPELOOP_TEST_PROMPT_LOG;
    if (log && event.messageType === "user")
      appendFileSync(log, `${JSON.stringify(event.prompt)}\n`);
  });

  pi.on("session_start", async (_event, ctx) => {
    const log = process.env.TAPELOOP_TEST_LOG;
    if (log) appendFileSync(log, `mode=${ctx.mode} hasUI=${ctx.hasUI}\n`);
  });
}
