// tt_status: the agent's way to find out where the project stands. It returns the project summary
// and the stage table as short text (one line per stage), and a compact copy in `details`.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { formatProjectStatus, type ProjectStatus } from "@tapeloop/shared";
import { Type } from "typebox";
import type { ProjectModel } from "./project.ts";

/** What tt_status stores in the session: enough to render or compare, without the registry entry. */
export interface TtStatusDetails {
  root: string;
  isTinyTapeout: boolean;
  template?: string;
  pdk?: string;
  stages: { id: string; status: string }[];
  ready?: boolean;
}

export function ttStatusDetails(status: ProjectStatus): TtStatusDetails {
  const { identity } = status;
  return {
    root: identity.root,
    isTinyTapeout: identity.isTinyTapeout,
    ...(identity.template ? { template: identity.template.id } : {}),
    ...(identity.pdk ? { pdk: identity.pdk } : {}),
    stages: status.stages.map((s) => ({ id: s.id, status: s.status })),
    ...(status.readiness ? { ready: status.readiness.ready } : {}),
  };
}

export function registerTtStatus(pi: ExtensionAPI, model: ProjectModel): void {
  pi.registerTool({
    name: "tt_status",
    label: "Tiny Tapeout status",
    description:
      "Where the Tiny Tapeout project in the working directory stands: its template, PDK and shuttle, then one line per flow stage with its status (not started, in progress, passed, failed, stale) and the evidence or reason. Stale means the stage's inputs changed after its result. The submit stage is never passed: TapeLoop stops at readiness and the user submits on the Tiny Tapeout website. Takes no arguments.",
    promptSnippet: "Show the Tiny Tapeout project's template, PDK and flow stage table",
    promptGuidelines: [
      "Call tt_status before planning chip design work, and again after changing project files, because edits make earlier stage results stale.",
    ],
    parameters: Type.Object({}),
    async execute(_toolCallId, _params, _signal, _onUpdate, ctx) {
      const status = model.refresh(ctx.cwd);
      return {
        content: [{ type: "text", text: formatProjectStatus(status) }],
        details: ttStatusDetails(status),
      };
    },
  });
}
