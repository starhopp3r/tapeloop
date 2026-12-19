/**
 * Art in a project (ADR 0013): which files it touches, and the free space read from the project's
 * last harden (digital) or export (analog).
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { analogFiles } from "../eda/analog.js";
import { parseInfoYaml } from "../project/info.js";
import { declaredModules } from "../project/verilog.js";
import type { Template } from "../templates.js";
import type { NmBox } from "./convert.js";
import { magUnitNm } from "./edits.js";
import { flattenLayer, polygonBox, readGds, topCells } from "./gds.js";
import { ART_INSTANCE, artCell, MACRO_DIR } from "./output.js";
import type { ArtTarget } from "./plan.js";
import { type ArtData, type ArtPdk, artPdk, loadArtData, maxSpacing } from "./rules.js";
import { analogSpace, digitalSpace, type FreeSpace, parseDefLayer } from "./space.js";

export type ArtTargetResult =
  | { ok: true; target: ArtTarget; cell: string; instance: string }
  | { ok: false; why: string };

/** The art's target in a project, or why there is none. */
export function artTarget(
  root: string,
  template: Pick<Template, "kind" | "pin">,
  data: ArtData = loadArtData(),
): ArtTargetResult {
  const pdk = artPdk(template.pin.pdk, data);
  if (!pdk)
    return { ok: false, why: `TapeLoop has no art rules for the ${template.pin.pdk} PDK yet.` };
  const infoPath = join(root, "info.yaml");
  if (!existsSync(infoPath)) return { ok: false, why: "There is no info.yaml here." };
  const info = parseInfoYaml(readFileSync(infoPath, "utf8")).info;
  const top = info?.project.topModule;
  if (!top)
    return { ok: false, why: "info.yaml names no top_module, so the art has no cell name yet." };
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(top))
    return {
      ok: false,
      why: `info.yaml's top_module "${top}" is not a valid cell identifier.`,
    };
  const cell = artCell(top);
  const base = { root, top, pdk, pdkName: template.pin.pdk };
  if (template.kind === "analog") {
    const f = analogFiles(root);
    return {
      ok: true,
      cell,
      instance: ART_INSTANCE,
      target: { ...base, kind: "analog", ...(f.topMag ? { mag: f.topMag } : {}) },
    };
  }
  const sources = info?.project.sourceFiles ?? [];
  const declaring = sources.filter((s) => {
    const p = join(root, "src", s);
    if (!existsSync(p) || !/\.s?v$/i.test(s)) return false;
    return declaredModules(readFileSync(p, "utf8")).includes(top);
  });
  return {
    ok: true,
    cell,
    instance: ART_INSTANCE,
    target: {
      ...base,
      kind: "digital",
      ...(declaring.length === 1 ? { verilog: `src/${declaring[0]}` } : {}),
    },
  };
}

/** The tile's box from tt-support-tools' tile_sizes.yaml in the project's tt/ (no harden needed). */
export function tileOutline(root: string, pdk: string): NmBox | undefined {
  const infoPath = join(root, "info.yaml");
  const yaml = join(root, "tt", "tech", pdk, "tile_sizes.yaml");
  if (!existsSync(infoPath) || !existsSync(yaml)) return undefined;
  const tiles = parseInfoYaml(readFileSync(infoPath, "utf8")).info?.project.tiles ?? "1x1";
  for (const line of readFileSync(yaml, "utf8").split("\n")) {
    const m = /^\s*"?(\d+x\d+)"?\s*:\s*"?\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)/.exec(line);
    if (m && m[1] === tiles) {
      const [x0, y0, x1, y1] = m.slice(2, 6).map((v) => Math.round(Number(v) * 1000)) as [
        number,
        number,
        number,
        number,
      ];
      return { x0, y0, x1, y1 };
    }
  }
  return undefined;
}

export type SpaceResult =
  | { known: true; space: FreeSpace; written: Date; file: string }
  | { known: false; why: string; outline?: NmBox };

/** Free space from the last harden's DEF (digital) or the exported GDS (analog). */
export function loadFreeSpace(
  root: string,
  target: ArtTarget,
  data: ArtData = loadArtData(),
): SpaceResult {
  const p: ArtPdk = target.pdk;
  const spacingNm = Math.round(maxSpacing(p) * 1000);
  const marginNm = Math.round(data.corridorMargin * 1000);
  const outline = tileOutline(root, target.pdkName);
  if (target.kind === "digital") {
    const rel = `runs/wokwi/final/def/${target.top}.def`;
    const file = join(root, rel);
    if (!existsSync(file))
      return {
        known: false,
        why: "Free space cannot be judged until the design is hardened: harden it, then open /chip-art again.",
        ...(outline ? { outline } : {}),
      };
    const def = parseDefLayer(readFileSync(file, "utf8"), p.layer.lef);
    return {
      known: true,
      space: digitalSpace(def, {
        spacingNm,
        marginNm,
        pinBandNm: Math.round(data.pinBand * 1000),
        source: rel,
      }),
      written: statSync(file).mtime,
      file: rel,
    };
  }
  const rel = `gds/${target.top}.gds`;
  const file = join(root, rel);
  if (!existsSync(file))
    return {
      known: false,
      why: `Free space cannot be judged until the layout is exported: export ${rel} from Magic, then open /chip-art again.`,
      ...(outline ? { outline } : {}),
    };
  const lib = readGds(new Uint8Array(readFileSync(file)));
  const top = topCells(lib).includes(target.top) ? target.top : (topCells(lib)[0] ?? target.top);
  const cell = artCell(target.top);
  const s = lib.nmPerDbu;
  const toNm = (b: NmBox): NmBox => ({
    x0: Math.round(b.x0 * s),
    y0: Math.round(b.y0 * s),
    x1: Math.round(b.x1 * s),
    y1: Math.round(b.y1 * s),
  });
  const [L, D] = p.layer.gds;
  const shapes = flattenLayer(lib, top, L, D, (c) => c === cell).map((poly) =>
    toNm(polygonBox(poly)),
  );
  const [bl, bd] = p.boundary.gds;
  const boundary = flattenLayer(lib, top, bl, bd, (c) => c === cell).map((poly) =>
    toNm(polygonBox(poly)),
  );
  const die =
    boundary[0] ??
    outline ??
    shapes.reduce<NmBox>(
      (m, b) => ({
        x0: Math.min(m.x0, b.x0),
        y0: Math.min(m.y0, b.y0),
        x1: Math.max(m.x1, b.x1),
        y1: Math.max(m.y1, b.y1),
      }),
      { x0: 0, y0: 0, x1: 0, y1: 0 },
    );
  return {
    known: true,
    space: analogSpace(die, shapes, { spacingNm, marginNm, source: rel }),
    written: statSync(file).mtime,
    file: rel,
  };
}

/** Whether the analog export holds the art's cell (it is written by Magic's export). */
export function exportHasArt(root: string, top: string): boolean | undefined {
  const file = join(root, "gds", `${top}.gds`);
  if (!existsSync(file)) return undefined;
  try {
    return readGds(new Uint8Array(readFileSync(file))).cells.has(artCell(top));
  } catch {
    return undefined;
  }
}

/**
 * Applied art's rectangles in die coordinates (nm), read from the art's own files: the macro's GDS
 * (digital) or its Magic cell (analog), placed at the applied lower-left corner. /view-chip draws
 * them as its art view (ADR 0012, Amendments, 2026-11-30). Undefined when the files are missing.
 */
export function appliedArtRects(
  root: string,
  applied: { cell: string; placement: { x: number; y: number } },
  target: Pick<ArtTarget, "kind" | "pdk"> & { mag?: string },
): NmBox[] | undefined {
  const x = Math.round(applied.placement.x * 1000);
  const y = Math.round(applied.placement.y * 1000);
  if (target.kind === "digital") {
    const file = join(root, MACRO_DIR, `${applied.cell}.gds`);
    if (!existsSync(file)) return undefined;
    try {
      const lib = readGds(new Uint8Array(readFileSync(file)));
      const [L, D] = target.pdk.layer.gds;
      const s = lib.nmPerDbu;
      return flattenLayer(lib, applied.cell, L, D).map((poly) => {
        const b = polygonBox(poly);
        return {
          x0: Math.round(b.x0 * s) + x,
          y0: Math.round(b.y0 * s) + y,
          x1: Math.round(b.x1 * s) + x,
          y1: Math.round(b.y1 * s) + y,
        };
      });
    } catch {
      return undefined;
    }
  }
  const magDir = target.mag ? dirname(target.mag) : "mag";
  const file = join(root, magDir, `${applied.cell}.mag`);
  if (!existsSync(file)) return undefined;
  const text = readFileSync(file, "utf8");
  const unit = magUnitNm(text);
  const out: NmBox[] = [];
  for (const m of text.matchAll(/^rect (-?\d+) (-?\d+) (-?\d+) (-?\d+)\r?$/gm))
    out.push({
      x0: Number(m[1]) * unit + x,
      y0: Number(m[2]) * unit + y,
      x1: Number(m[3]) * unit + x,
      y1: Number(m[4]) * unit + y,
    });
  return out;
}
