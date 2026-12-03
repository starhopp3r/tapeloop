// The art's state in words (ADR 0013): /chip-art outside the TUI, tt_art and the dashboard.
import { artStateOf, type ProjectStatus, styleLabel } from "@tapeloop/shared";

/** The art's one line for a project, or undefined when it has none. */
export function artLine(status: ProjectStatus): string | undefined {
  const s = artStateOf(status);
  return s?.has ? s.line : undefined;
}

export function artStateWords(status: ProjectStatus): string[] {
  const s = artStateOf(status);
  if (!s?.has || !s.art) return ["This project has no silicon art."];
  const a = s.art;
  return [
    `Art: ${s.line}.`,
    `Picture ${a.image.name}${a.image.kept ? ` (a copy kept at ${a.image.kept})` : " (no copy in the project)"}; style ${a.conversion.pixel ? "Pixel art" : styleLabel(a.conversion)}; cut-off ${a.conversion.threshold}, ${a.conversion.invert ? "light" : "dark"} is metal, squares ${a.conversion.square} µm; angle ${a.placement.angle}°; applied ${a.applied}.`,
    `Files: ${a.files.map((f) => f.path).join(", ")}.`,
    ...(a.manual.length > 0
      ? [`To do by hand: ${a.manual.map((m) => `${m.path} (${m.where})`).join("; ")}.`]
      : []),
  ];
}
