// tt_status: the agent's way to find out where the project stands. It returns the project summary
// and the stage table as short text (one line per stage), and a compact copy in `details`.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import {
  formatProjectStatus,
  liveInfo,
  liveNow,
  loadTemplates,
  newerWords,
  type ProjectStatus,
  shuttleFacts,
  stateStore,
  type Template,
} from "@tapeloop/shared";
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

/**
 * Outside a project: the templates TapeLoop offers, each with its PDK and its shuttle as last read
 * from Tiny Tapeout (ADR 0011), so the agent can help choose one without the new-project form the
 * user sees. Only validated fields: ids, dates, counts, commits.
 */
export function templateOffer(templates: readonly Template[], now: Date = liveNow()): string {
  const info = liveInfo(templates, now);
  return [
    "Templates TapeLoop offers (/new-project or tapeloop new creates a project from one):",
    ...templates.flatMap((t) => {
      const live = info.templates[t.id];
      if (!live) return [];
      const newer = live.newer.length
        ? `; ${live.newer.every((s) => s.state === "open") ? "also open" : "next"} on ${t.pin.pdk}: ${newerWords(live.newer, now)}`
        : "";
      const moved = live.head?.value.moved
        ? `; the template repository has moved past the tested commit ${t.pin.commit.slice(0, 7)} (new projects still use the tested commit)`
        : "";
      return [
        `  ${t.id}: ${t.label}, PDK ${t.pin.pdk}, ${t.kind}; shuttle ${shuttleFacts(t.pin.shuttle, live.shuttle, now)}${newer}${moved}`,
      ];
    }),
  ].join("\n");
}

/**
 * The status text, with a note in a sub-agent (ADR 0009): its own results are kept in memory and
 * never recorded in the project's state.json, so it must not report them as the project's evidence.
 */
export function statusText(status: ProjectStatus): string {
  const text = status.identity.isTinyTapeout
    ? formatProjectStatus(status)
    : `${formatProjectStatus(status)}\n${templateOffer(loadTemplates())}`;
  const store = stateStore();
  if (store.persistent) return text;
  const mine = store.unrecorded?.(status.identity.root) ?? [];
  const which =
    mine.length > 0
      ? ` This sub-agent's own runs, not recorded: ${mine.map((m) => `${m.stage} (${m.source})`).join(", ")}.`
      : "";
  return `${text}\n\nSub-agent: results of runs made here are kept in memory and are not recorded in the project's state.json. Only the parent session records stage evidence.${which}`;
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
        content: [{ type: "text", text: statusText(status) }],
        details: ttStatusDetails(status),
      };
    },
  });
}
