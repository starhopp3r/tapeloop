/**
 * Where art's settings live (ADR 0013).
 *
 * - Applied art is recorded in `.tapeloop/project.json` under `art`, a list (one entry for now, so
 *   more can be allowed later): the picture (its name and hash, and the kept copy's path when the
 *   person chose to keep one), the conversion and placement, the files TapeLoop wrote with their
 *   hashes, and the exact text it inserted into existing files. That is what rebuilds the art and
 *   what removing it undoes. It never holds a path outside the project: the repository is usually
 *   public, and a home directory's path does not belong in it.
 * - Work not yet applied is kept in `.tapeloop/art/draft.json` (git-ignored), with the picture's
 *   path on this machine, so /chip-art reopens as it was left.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ensureIgnoredDir, PROJECT_FILE, writeFileAtomic } from "../project/manifest.js";
import { ART_STYLES, type ArtStyle, type Conversion, type Placement } from "./convert.js";
import type { Insertion, ManualEdit } from "./edits.js";

export type FitMode = "gap" | "whole";

export interface ArtImage {
  /** The picture's file name, without its directory. */
  name: string;
  sha256: string;
  /** Project-relative path of the kept copy, when the person chose to keep one. */
  kept?: string;
}

export interface ArtSettings {
  cell: string;
  instance: string;
  image: ArtImage;
  conversion: Conversion;
  placement: Placement & { fit: FitMode };
  /** The image library the picture was decoded with: the same version gives the same squares. */
  pillow: string;
}

export interface AppliedArt extends ArtSettings {
  /** ISO time of the apply. */
  applied: string;
  /** Files TapeLoop wrote, project-relative, with their SHA-256. */
  files: { path: string; sha256: string }[];
  /** The exact text inserted into existing files. */
  insertions: Insertion[];
  /** Edits the person was asked to make by hand. */
  manual: ManualEdit[];
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

const num = (v: unknown) => typeof v === "number" && Number.isFinite(v);

/** Checks one settings object; undefined when it is not usable. */
export function parseArtSettings(v: unknown): ArtSettings | undefined {
  if (!isRecord(v)) return undefined;
  const img = v.image;
  const c = v.conversion;
  const p = v.placement;
  if (!isRecord(img) || !isRecord(c) || !isRecord(p)) return undefined;
  if (typeof v.cell !== "string" || !/^[A-Za-z0-9_$-]+$/.test(v.cell)) return undefined;
  if (typeof v.instance !== "string" || !/^[A-Za-z_][\w$]*$/.test(v.instance)) return undefined;
  if (
    typeof img.name !== "string" ||
    typeof img.sha256 !== "string" ||
    !/^[0-9a-f]{64}$/.test(img.sha256)
  )
    return undefined;
  if (
    img.kept !== undefined &&
    (typeof img.kept !== "string" || img.kept.startsWith("/") || img.kept.includes(".."))
  )
    return undefined;
  if (
    !num(c.threshold) ||
    typeof c.invert !== "boolean" ||
    typeof c.dither !== "boolean" ||
    !num(c.square)
  )
    return undefined;
  if (!num(p.x) || !num(p.y) || !num(p.columns) || !num(p.angle)) return undefined;
  const fit: FitMode = p.fit === "whole" ? "whole" : "gap";
  return {
    cell: v.cell,
    instance: v.instance,
    image: {
      name: img.name,
      sha256: img.sha256,
      ...(typeof img.kept === "string" ? { kept: img.kept } : {}),
    },
    conversion: {
      threshold: c.threshold as number,
      invert: c.invert,
      dither: c.dither,
      square: c.square as number,
      ...(typeof c.style === "string" && (ART_STYLES as readonly string[]).includes(c.style)
        ? { style: c.style as ArtStyle }
        : {}),
      ...(c.keepLines === true ? { keepLines: true } : {}),
      ...(num(c.weight) && c.weight !== 0 ? { weight: Math.round(c.weight as number) } : {}),
      ...(isRecord(c.pixel) && num(c.pixel.block) && (c.pixel.block as number) >= 1
        ? { pixel: { block: Math.floor(c.pixel.block as number) } }
        : {}),
      ...(c.halftone === "clustered" ? { halftone: "clustered" as const } : {}),
    },
    placement: {
      x: p.x as number,
      y: p.y as number,
      columns: Math.max(1, Math.floor(p.columns as number)),
      angle: p.angle as number,
      ...(p.mirror === true ? { mirror: true } : {}),
      fit,
    },
    pillow: typeof v.pillow === "string" ? v.pillow : "",
  };
}

export function parseAppliedArt(v: unknown): AppliedArt | undefined {
  const s = parseArtSettings(v);
  if (!s || !isRecord(v)) return undefined;
  const files = Array.isArray(v.files)
    ? v.files.flatMap((f) =>
        isRecord(f) && typeof f.path === "string" && typeof f.sha256 === "string"
          ? [{ path: f.path, sha256: f.sha256 }]
          : [],
      )
    : [];
  const insertions = Array.isArray(v.insertions)
    ? v.insertions.flatMap((i) =>
        isRecord(i) && typeof i.path === "string" && typeof i.text === "string"
          ? [{ path: i.path, text: i.text }]
          : [],
      )
    : [];
  const manual = Array.isArray(v.manual)
    ? v.manual.flatMap((m) =>
        isRecord(m) && typeof m.path === "string" && typeof m.lines === "string"
          ? [
              {
                path: m.path,
                lines: m.lines,
                where: String(m.where ?? ""),
                why: String(m.why ?? ""),
              },
            ]
          : [],
      )
    : [];
  return {
    ...s,
    applied: typeof v.applied === "string" ? v.applied : "",
    files,
    insertions,
    manual,
  };
}

/** The art recorded in project.json (an empty list when there is none or no project.json). */
export function readAppliedArt(root: string): AppliedArt[] {
  const path = join(root, PROJECT_FILE);
  if (!existsSync(path)) return [];
  try {
    const raw = JSON.parse(readFileSync(path, "utf8")) as unknown;
    if (!isRecord(raw) || !Array.isArray(raw.art)) return [];
    return raw.art.flatMap((a) => {
      const p = parseAppliedArt(a);
      return p ? [p] : [];
    });
  } catch {
    return [];
  }
}

/** Writes the art list into project.json, keeping every other key as it is; [] removes the key. */
export function writeAppliedArt(root: string, art: readonly AppliedArt[]): void {
  const path = join(root, PROJECT_FILE);
  const raw = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
  if (!isRecord(raw)) throw new Error(`${PROJECT_FILE} is not a JSON object`);
  if (art.length === 0) delete raw.art;
  else raw.art = art;
  writeFileAtomic(path, `${JSON.stringify(raw, null, 2)}\n`);
}

export interface ArtDraft {
  settings: ArtSettings;
  /** The picture's absolute path on this machine (never written to project.json). */
  imagePath: string;
  /** Whether the person chose to keep a copy in the project. */
  keepCopy: boolean;
  saved: string;
}

export function artDir(root: string): string {
  return ensureIgnoredDir(root, "art");
}

export function readDraft(root: string): ArtDraft | undefined {
  const path = join(root, ".tapeloop", "art", "draft.json");
  if (!existsSync(path)) return undefined;
  try {
    const raw = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
    const s = parseArtSettings(raw.settings);
    if (!s || typeof raw.imagePath !== "string") return undefined;
    return {
      settings: s,
      imagePath: raw.imagePath,
      keepCopy: raw.keepCopy === true,
      saved: String(raw.saved ?? ""),
    };
  } catch {
    return undefined;
  }
}

export function writeDraft(root: string, draft: ArtDraft): void {
  writeFileAtomic(join(artDir(root), "draft.json"), `${JSON.stringify(draft, null, 2)}\n`);
}

export function clearDraft(root: string): void {
  const path = join(root, ".tapeloop", "art", "draft.json");
  if (existsSync(path)) writeFileAtomic(path, "{}\n");
}
