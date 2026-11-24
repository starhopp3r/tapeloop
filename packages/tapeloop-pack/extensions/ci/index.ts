// The template's own GitHub Actions as the final check before submission (docs/adr/0005-ci-checks.md):
// tt_ci_status, tt_ci_watch, tt_ci_logs, tt_ci_artifacts, tt_ci_recover and tt_ci_setup for the
// agent, and /ship and /ci-setup for the user. CI results are recorded as stage evidence through
// the project model (extensions/core/project.ts).
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { projectModel } from "../core/project.ts";
import { registerShip } from "./ship.ts";
import { registerCiTools } from "./tools.ts";

export default function ci(pi: ExtensionAPI) {
  const deps = {
    model: projectModel(pi.events),
    handOff: (message: string, idle: boolean) =>
      idle ? pi.sendUserMessage(message) : pi.sendUserMessage(message, { deliverAs: "followUp" }),
  };
  registerCiTools(pi, deps);
  registerShip(pi, deps);
}
