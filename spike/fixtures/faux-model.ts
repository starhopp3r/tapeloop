// Test-only: an offline model so print, JSON and RPC runs need no credentials.
// If SPIKE_BASH_CMD is set, the first reply is a bash tool call running it.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { fauxAssistantMessage, fauxProvider, fauxToolCall } from "@earendil-works/pi-ai";

export default function (pi: ExtensionAPI) {
  const faux = fauxProvider({ provider: "spike-faux", models: [{ id: "echo" }] });
  const steps = [];
  if (process.env.SPIKE_BASH_CMD) {
    steps.push(() => fauxAssistantMessage(fauxToolCall("bash", { command: process.env.SPIKE_BASH_CMD }), { stopReason: "toolUse" }));
  }
  for (let i = 0; i < 20; i++) steps.push(() => fauxAssistantMessage("pong from faux model"));
  faux.setResponses(steps);
  pi.registerProvider(faux.provider);
}
