/**
 * Whether a project has art and where it stands (ADR 0013), for tt_status, the dashboard, the
 * agent's tt_art and /chip-art outside the TUI. Hardened since: the harden stage passed on its
 * current inputs, which include macros/** (data/templates.json), and started after the art was
 * applied. Analog: whether the exported GDS holds the art's cell yet.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { ProjectStatus } from "../project/state.js";
import { exportHasArt } from "./project.js";
import { type AppliedArt, readAppliedArt } from "./settings.js";

export interface ArtState {
  has: boolean;
  art?: AppliedArt;
  /** Digital: a passed, current harden that started after the art was applied. */
  hardenedSince?: boolean;
  /** Analog: gds/<top>.gds holds the art's cell. */
  exported?: boolean;
  /** Files TapeLoop wrote that are missing now. */
  missing: string[];
  /** One line for tt_status and the dashboard. */
  line: string;
}

export interface HardenView {
  status: string;
  /** The current result's start, when there is one. */
  startedAt?: string;
}

export function artState(
  root: string,
  kind: "digital" | "analog",
  top: string | undefined,
  harden?: HardenView,
): ArtState {
  const art = readAppliedArt(root)[0];
  if (!art) return { has: false, missing: [], line: "no art" };
  const missing = art.files.map((f) => f.path).filter((p) => !existsSync(join(root, p)));
  const where = `${art.cell}, ${art.placement.columns} squares wide at (${art.placement.x}, ${art.placement.y}) µm`;
  const manual =
    art.manual.length > 0
      ? `; ${art.manual.length} edit${art.manual.length === 1 ? "" : "s"} to make by hand`
      : "";
  if (missing.length > 0)
    return {
      has: true,
      art,
      missing,
      line: `art ${where}: ${missing.join(", ")} missing; run /chip-art to apply it again${manual}`,
    };
  if (kind === "analog") {
    const exported = top ? exportHasArt(root, top) === true : false;
    return {
      has: true,
      art,
      missing,
      exported,
      line: `art ${where}: ${exported ? "in the exported files" : "not yet in the exported files (export gds/ and lef/ from Magic)"}${manual}`,
    };
  }
  const passed = harden?.status === "passed";
  const after = harden?.startedAt ? Date.parse(harden.startedAt) >= Date.parse(art.applied) : false;
  const hardenedSince = passed && after;
  return {
    has: true,
    art,
    missing,
    hardenedSince,
    line: `art ${where}: ${hardenedSince ? "hardened since it was applied" : "not hardened since it was applied (harden, then the gate-level test and the precheck)"}${manual}`,
  };
}

/** The picture's kept copy, when there is one, as bytes; for tt_art's details. */
export function keptPictureSize(root: string, art: AppliedArt): number | undefined {
  if (!art.image.kept) return undefined;
  const p = join(root, art.image.kept);
  return existsSync(p) ? readFileSync(p).length : undefined;
}

/** The harden stage as artState reads it: its status and the deciding result's start. */
export function hardenView(status: ProjectStatus): HardenView | undefined {
  const h = status.stages.find((s) => s.id === "harden");
  if (!h) return undefined;
  const ev = h.evidence && "startedAt" in h.evidence ? h.evidence.startedAt : undefined;
  return { status: h.status, ...(ev ? { startedAt: ev } : {}) };
}

/** The art's state for a project's status, or undefined outside a TapeLoop project. */
export function artStateOf(status: ProjectStatus): ArtState | undefined {
  const { root, template } = status.identity;
  if (!template) return undefined;
  return artState(root, template.kind, status.project?.topModule, hardenView(status));
}
