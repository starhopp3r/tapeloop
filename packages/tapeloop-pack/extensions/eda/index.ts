// Chip tools: the digital flow's local tools (tt_lint, tt_synth, tt_test, tt_harden, tt_gl_test,
// tt_render, tt_view, tt_docs_check), tt_wave, the analog checks and tool wrappers, and /doctor.
// Every run that is stage evidence records it through the project model (extensions/core/project.ts).
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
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
}
