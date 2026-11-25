// Chip tools: the digital flow's local tools (tt_lint, tt_synth, tt_test, tt_harden, tt_gl_test,
// tt_render, tt_view, tt_docs_check), tt_wave, the analog checks and tool wrappers, and /doctor.
// Every run that is stage evidence records it through the project model (extensions/core/project.ts).
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { linkPdk, toolEnv } from "@tapeloop/shared";
import { projectModel } from "../core/project.ts";
import { registerAnalogTools } from "./analog-tools.ts";
import { registerDigitalTools } from "./digital-tools.ts";
import { registerDoctor } from "./doctor-command.ts";
import { registerWaveTool } from "./wave-tool.ts";

export default function eda(pi: ExtensionAPI) {
  const model = projectModel(pi.events);
  registerDigitalTools(pi, { model });
  registerAnalogTools(pi, { model });
  registerDoctor(pi, { model });
  registerWaveTool(pi);
  // Analog testbenches include the PDK models through .tapeloop/pdk/<pdk>, which is git-ignored:
  // recreate it at the start of a session when it is missing, as after a fresh clone.
  pi.on("session_start", async (_event, ctx) => {
    try {
      const { identity } = model.status(ctx.cwd);
      const t = identity.template;
      if (t?.kind === "analog") linkPdk(identity.root, toolEnv(t.pin).pdkRoot, t.pin.pdk);
    } catch {
      // Never block a session on it; tt_analog_sim and doctor make it too.
    }
  });
}
