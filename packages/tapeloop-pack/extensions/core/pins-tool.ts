// tt_pins: how the agent names the project's pins (ADR 0003, Amendments, 2026-11-27). It writes the
// labels to info.yaml's pinout through the project model (ProjectModel.editInfo: comments and layout
// kept, the edit re-read and checked, the change announced), the same path /pins saves through, and
// says where the info stage stands afterwards. A project created with its pins planned later passes
// the info stage once one pin is named. Sub-agents never run it: agreed pins are the parent's.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { formatInfoProblem, type StageView } from "@tapeloop/shared";
import { Type } from "typebox";
import { labelProblems, pinEdits, readPinPlan } from "../ui/pins.ts";
import type { ProjectModel } from "./project.ts";

export interface PinsResult {
  ok: boolean;
  message: string;
}

function infoWords(info: StageView | undefined): string {
  if (!info) return "";
  if (info.status === "passed") return " The info stage passes.";
  const why = info.reasons.length > 0 ? `: ${info.reasons.join("; ")}` : "";
  return ` The info stage is ${info.status.replace("-", " ")}${why}`;
}

/** Writes `labels` (pin to label; "" clears one) to the project's info.yaml. */
export function namePins(
  model: ProjectModel,
  cwd: string,
  labels: Record<string, string>,
): PinsResult {
  const status = model.status(cwd);
  const template = status.identity.template;
  if (!template) return { ok: false, message: "tt_pins needs a TapeLoop project: none here." };
  const plan = readPinPlan(status.identity.root, template);
  const problems: string[] = [];
  for (const [pin, raw] of Object.entries(labels)) {
    const label = raw.trim();
    if (!(pin in plan.original)) {
      const pins = plan.groups.map((g) => `${g.pins[0]} to ${g.pins.at(-1)}`).join(", ");
      problems.push(`${pin} is not a pin this project can label (${pins}).`);
      continue;
    }
    const why = labelProblems(plan, pin, label);
    if (why.length > 0) problems.push(...why);
    else plan.labels[pin] = label;
  }
  if (Object.keys(labels).length === 0) problems.push("Give at least one pin and its label.");
  if (problems.length > 0) return { ok: false, message: `Not written: ${problems.join(" ")}` };
  const edits = pinEdits(plan);
  const info = () => model.status(cwd).stages.find((s) => s.id === "info");
  if (Object.keys(edits).length === 0)
    return { ok: true, message: `info.yaml already has these labels.${infoWords(info())}` };
  const result = model.editInfo(cwd, { pinout: edits });
  if (!result.written)
    return {
      ok: false,
      message: `Not written: ${result.problems.map(formatInfoProblem).join("; ")}`,
    };
  const list = Object.entries(edits)
    .map(([pin, label]) => (label === "" ? `${pin} cleared` : `${pin}=${label}`))
    .join(", ");
  return { ok: true, message: `Wrote to info.yaml's pinout: ${list}.${infoWords(info())}` };
}

export function registerPinsTool(pi: ExtensionAPI, model: ProjectModel): void {
  pi.registerTool({
    name: "tt_pins",
    label: "Name pins",
    description:
      'Writes pin labels to the project\'s info.yaml pinout through TapeLoop\'s project model, keeping the file\'s comments and layout, then says where the info stage stands. pins: pin name to label, for example {"ui[0]": "button", "uo[0]": "led"}; "" clears a pin. Only the template\'s pins (ui, uo, uio, and on analog ua up to analog_pins); labels are short, one line, no comma. Write the labels the user agreed or the spec\'s Pinout table holds. Never adds or removes a pin key.',
    promptSnippet: "Name pins in info.yaml's pinout (the info stage passes once one is named)",
    parameters: Type.Object({
      pins: Type.Record(Type.String(), Type.String(), {
        description: 'Pin name to label, e.g. {"ui[0]": "button"}; "" clears a pin',
      }),
    }),
    async execute(_id, params, _signal, _onUpdate, ctx) {
      const r = namePins(model, ctx.cwd, params.pins);
      return {
        content: [{ type: "text", text: r.message }],
        details: { ok: r.ok },
        ...(r.ok ? {} : { isError: true }),
      };
    },
  });
}
