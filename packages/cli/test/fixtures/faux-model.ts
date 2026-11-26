// Test-only Pi extension: an offline model so runs need no credentials or network.
// TAPELOOP_TEST_BASH_CMD: the first reply is a bash tool call running that command.
// TAPELOOP_TEST_TOOL: the first reply calls that tool (after the bash call), with the JSON object
// in TAPELOOP_TEST_TOOL_ARGS as its arguments, or none.
// TAPELOOP_TEST_LOG: each session_start appends "mode=<mode> hasUI=<bool>".
// TAPELOOP_TEST_CRASH: registers /test-crash, which throws outside any handler (an uncaught
// exception), as an extension bug would.
// TAPELOOP_TEST_PROMPT_LOG: each user prompt that starts a run is appended as one JSON line.
// TAPELOOP_TEST_STEPS: a JSON list of replies, after the two above, each one tool call
// ({ "tool": "bash", "args": { … } }) or one message of blocks ({ "blocks": [{ "text": "…" },
// { "thinking": "…" }, { "tool": "read", "args": { … } }, …] }); in a sub-agent (TAPELOOP_SUBAGENT
// set) TAPELOOP_TEST_SUBAGENT_STEPS instead, so a sub-agent does not repeat its parent's script.
// TAPELOOP_TEST_SLOW_TOOL: registers tt_fake_harden, which streams a harden's progress (step 1 to
// 3 of 3, one a second) and then passes, or fails when called with { "fail": true }.
// TAPELOOP_TEST_CANCEL_SWITCH: cancels every session switch (session_before_switch), as another
// extension may.
import { appendFileSync } from "node:fs";
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxThinking,
  fauxToolCall,
} from "@earendil-works/pi-ai";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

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
  type Block = { text?: string; thinking?: string; tool?: string; args?: Args };
  for (const step of JSON.parse(script || "[]") as (Block & { blocks?: Block[] })[]) {
    const blocks = step.blocks ?? [step];
    const content = blocks.map((b) =>
      b.tool !== undefined
        ? fauxToolCall(b.tool, b.args ?? {})
        : b.thinking !== undefined
          ? fauxThinking(b.thinking)
          : fauxText(b.text ?? ""),
    );
    const usesTools = blocks.some((b) => b.tool !== undefined);
    steps.push(() => fauxAssistantMessage(content, usesTools ? { stopReason: "toolUse" } : {}));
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

  if (process.env.TAPELOOP_TEST_SLOW_TOOL) {
    pi.registerTool({
      name: "tt_fake_harden",
      label: "tt_fake_harden",
      description: "Test only: streams a harden's progress, then passes or fails.",
      parameters: Type.Object({ fail: Type.Optional(Type.Boolean()) }),
      async execute(_id, params, _signal, onUpdate) {
        for (let step = 1; step <= 3; step++) {
          onUpdate?.({
            content: [{ type: "text", text: "" }],
            details: {
              tool: "tt_harden",
              status: "running",
              progress: `Harden: step ${step} of 3, ${["Yosys synthesis", "OpenROAD global placement", "Magic DRC"][step - 1]}`,
            },
          });
          await new Promise((r) => setTimeout(r, 1000));
        }
        const fail = params.fail === true;
        return {
          content: [
            { type: "text", text: fail ? "tt_harden: failed in Magic DRC" : "tt_harden: passed" },
          ],
          details: { tool: "tt_harden", status: fail ? "failed" : "passed" },
        };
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
