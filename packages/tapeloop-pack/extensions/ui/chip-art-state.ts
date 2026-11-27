// The art's state in words (ADR 0013): /chip-art outside the TUI, tt_art, tt_status and the dashboard.
import { artState, type ProjectStatus, type Template } from "@tapeloop/shared";

/** The harden stage as artState reads it: its status and the deciding result's start. */
export function hardenView(
  status: ProjectStatus,
): { status: string; startedAt?: string } | undefined {
  const h = status.stages.find((s) => s.id === "harden");
  if (!h) return undefined;
  const ev = h.evidence && "startedAt" in h.evidence ? h.evidence.startedAt : undefined;
  return { status: h.status, ...(ev ? { startedAt: ev } : {}) };
}

/** The art's one line for a project, or undefined when it has none. */
export function artLine(status: ProjectStatus): string | undefined {
  const { root, template } = status.identity;
  if (!template) return undefined;
  const s = artState(root, template.kind, status.project?.topModule, hardenView(status));
  return s.has ? s.line : undefined;
}

export function artStateWords(root: string, template: Template, status: ProjectStatus): string[] {
  const s = artState(root, template.kind, status.project?.topModule, hardenView(status));
  if (!s.has || !s.art) return ["This project has no silicon art."];
  const a = s.art;
  return [
    `Art: ${s.line}.`,
    `Picture ${a.image.name}${a.image.kept ? ` (a copy kept at ${a.image.kept})` : " (no copy in the project)"}; cut-off ${a.conversion.threshold}, ${a.conversion.invert ? "light" : "dark"} is metal, dithering ${a.conversion.dither ? "on" : "off"}, squares ${a.conversion.square} µm; angle ${a.placement.angle}°; applied ${a.applied}.`,
    `Files: ${a.files.map((f) => f.path).join(", ")}.`,
    ...(a.manual.length > 0
      ? [`To do by hand: ${a.manual.map((m) => `${m.path} (${m.where})`).join("; ")}.`]
      : []),
  ];
}
