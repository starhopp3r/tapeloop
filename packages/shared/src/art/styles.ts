/**
 * The four conversion styles, their names and their default settings: the one place they are
 * defined (ADR 0013, Amendments, 2026-12-01). The panel's Style step, its four previews, the
 * comparison sheet, the agent's `tt_art`, the documents and the tests all read them from here, so
 * a style chosen in the panel gives exactly the squares the sheet shows for it.
 *
 * - `STYLES`: each style's id (as recorded in `project.json`), its name and what it does.
 * - `styleConversion`: a style's defaults for a picture (the cut-off from the picture, keep lines
 *   for drawings except with Shaded), keeping the square size, which parts are metal and pixel art.
 * - `suggestedConversion`: the style the picture was taken for, with its defaults: where /chip-art
 *   starts and what "Reset to suggested" returns to.
 * - `stylePreviews`: every style at the current size and place, the current one as adjusted.
 * - `styleLabel`: the name of a conversion as recorded, including a method no longer offered
 *   ("Shaded (old dithering)": Floyd–Steinberg, art applied before 2026-11-30).
 * - `artQuality`: good, fair or poor, with the reason and a suggestion, in plain words.
 */
import { checkArt } from "./check.js";
import {
  type ArtShapes,
  type ArtStyle,
  type Conversion,
  type Placement,
  type Raster,
  styleOf,
} from "./convert.js";
import { type PictureKind, startingThreshold } from "./picture.js";
import { type ArtModel, defaultConversion, shapesOf } from "./session.js";
import type { FitMode } from "./settings.js";
import { type Survival, survival } from "./survival.js";

export interface StyleInfo {
  id: ArtStyle;
  /** The name everywhere: panel, documents, tests, the agent's tool and reports. */
  name: string;
  /** One sentence: what the style does to the picture. */
  what: string;
}

export const STYLES: readonly StyleInfo[] = [
  {
    id: "brightness",
    name: "Brightness",
    what: "Pixels darker than the cut-off become metal.",
  },
  {
    id: "colour",
    name: "Colour counts as dark",
    what: "Coloured areas count as dark as well as dark ones, so a colour picture keeps its coloured parts.",
  },
  {
    id: "outline",
    name: "Outline",
    what: "The edges between colours become metal, with the dark areas.",
  },
  {
    id: "shaded",
    name: "Shaded (clustered dots)",
    what: "Tones become dots that grow from the centre of each 4 × 4 cell of squares, so the picture keeps its shading.",
  },
];

/** The name of the Floyd–Steinberg method, offered until 2026-11-30 and kept for art applied with it. */
export const OLD_DITHERING_NAME = "Shaded (old dithering)";
/** Pixel art's name (a setting on top of a style, not a fifth style). */
export const PIXEL_ART_NAME = "Pixel art";

export function styleInfo(id: ArtStyle): StyleInfo {
  return STYLES.find((s) => s.id === id) as StyleInfo;
}

export function styleName(id: ArtStyle): string {
  return styleInfo(id).name;
}

/** Whether a conversion uses a method no longer offered (Shaded with Floyd–Steinberg dithering). */
export function retiredMethod(c: Pick<Conversion, "style" | "dither" | "halftone">): boolean {
  return styleOf(c) === "shaded" && c.halftone !== "clustered";
}

/** A conversion's style name as recorded: today's names, or the old method's. */
export function styleLabel(c: Pick<Conversion, "style" | "dither" | "halftone">): string {
  return retiredMethod(c) ? OLD_DITHERING_NAME : styleName(styleOf(c));
}

/** Keep lines by default: drawings keep their thin strokes, except with Shaded (dots, not strokes). */
export function keepLinesDefault(kind: Pick<PictureKind, "keepLines">, style: ArtStyle): boolean {
  return kind.keepLines && style !== "shaded";
}

/**
 * A style's defaults for a picture: its own cut-off (Otsu's of the style's values; 128 for
 * Shaded), keep lines for drawings except Shaded, the normal line weight, today's method. The
 * square size, which parts are metal and pixel art are kept from `base`.
 */
export function styleConversion(
  raster: Raster,
  kind: Pick<PictureKind, "keepLines">,
  style: ArtStyle,
  base: Pick<Conversion, "square" | "invert"> & Pick<Partial<Conversion>, "pixel">,
): Conversion {
  return {
    threshold: startingThreshold(raster, style),
    invert: base.invert,
    dither: style === "shaded",
    square: base.square,
    halftone: "clustered",
    style,
    ...(keepLinesDefault(kind, style) && !base.pixel ? { keepLines: true } : {}),
    ...(base.pixel ? { pixel: { ...base.pixel } } : {}),
  };
}

/**
 * Where /chip-art starts for a picture, and what "Reset to suggested" returns to: the style it was
 * taken for, at the smallest square, dark parts as metal; pixel art as pixel art.
 */
export function suggestedConversion(
  raster: Raster,
  kind: PictureKind,
  pdk: Parameters<typeof defaultConversion>[0],
): Conversion {
  const base = defaultConversion(pdk);
  return styleConversion(raster, kind, kind.style, {
    square: base.square,
    invert: false,
    ...(kind.kind === "pixel" ? { pixel: { block: kind.block } } : {}),
  });
}

/** Whether a style can be used with pixel art (Shaded cannot: pixel art keeps its own pixels). */
export function styleForPixelArt(style: ArtStyle): boolean {
  return style !== "shaded";
}

export type QualityLevel = "good" | "fair" | "poor";

export interface ArtQuality {
  level: QualityLevel;
  /** One word for the style previews: "Good", "Fair", "Poor". */
  word: string;
  /** Why, in a few words ("fine lines are being lost"); empty when good. */
  reason: string;
  /** What to try ("Try Outline, or make it larger."); empty when good. */
  suggestion: string;
}

const WORDS: Record<QualityLevel, string> = { good: "Good", fair: "Fair", poor: "Poor" };

/**
 * How well the squares keep the picture, in plain words. The figures behind it (what survived,
 * strokes lost, the clean-up, the power lines) are in the information view's Details.
 */
export function artQuality(
  sv: Survival,
  shapes: Pick<ArtShapes, "metal" | "cleanup" | "wanted">,
  c: Pick<Conversion, "style" | "dither" | "pixel" | "keepLines">,
  o: { placement?: boolean } = {},
): ArtQuality {
  // Without the placement (the style previews): only what the conversion itself keeps or loses.
  const placed = o.placement !== false;
  const style = styleOf(c);
  const changed = shapes.cleanup ? shapes.cleanup.added.length + shapes.cleanup.removed.length : 0;
  const cleanShare = changed / Math.max(1, shapes.wanted);
  const issues: { level: QualityLevel; weight: number; reason: string; suggestion: string }[] = [];
  const keptShare = placed ? sv.kept : Math.min(1, sv.kept / Math.max(0.01, 1 - sv.power));
  const kept = Math.round(keptShare * 100);
  if (keptShare < 0.6)
    issues.push({
      level: "poor",
      weight: 3,
      reason: `only ${kept}% of the picture's dark parts are metal`,
      suggestion:
        style === "shaded"
          ? "Make it larger, or try Brightness."
          : "Make it larger, or raise the cut-off.",
    });
  else if (keptShare < 0.8)
    issues.push({
      level: "fair",
      weight: 1,
      reason: `${kept}% of the picture's dark parts are metal`,
      suggestion: "Make it larger, or place it where the power lines clear less.",
    });
  const linesLost = placed ? sv.lost : sv.lost - sv.lostToPower;
  // Fine lines: judged by the share of the picture's strokes with no metal at all.
  if (!c.pixel && style !== "shaded" && sv.strokes > 0 && linesLost / sv.strokes > 0.15) {
    const share = linesLost / sv.strokes;
    issues.push({
      level: share > 0.5 ? "poor" : "fair",
      weight: share > 0.5 ? 4 : 2,
      reason: "fine lines are being lost",
      suggestion:
        style === "outline"
          ? c.keepLines
            ? "Make it larger, or use a heavier line weight."
            : "Turn keep lines on, or make it larger."
          : "Try Outline, or make it larger.",
    });
  }
  if (placed && sv.power >= 0.1)
    issues.push({
      level: sv.power >= 0.3 ? "poor" : "fair",
      weight: sv.power >= 0.3 ? 3.5 : 1.5,
      reason: `the power lines clear ${Math.round(sv.power * 100)}% of the picture`,
      suggestion: "Choose the fit that clears the least, or make it smaller.",
    });
  if (cleanShare >= 0.05)
    issues.push({
      level: cleanShare >= 0.15 ? "poor" : "fair",
      weight: cleanShare >= 0.15 ? 3 : 1.2,
      reason: `the clean-up changed ${Math.round(cleanShare * 100)}% of the squares`,
      suggestion:
        style === "shaded"
          ? "Make it larger, or use larger squares."
          : "Use larger squares, or make it larger.",
    });
  if (issues.length === 0) return { level: "good", word: WORDS.good, reason: "", suggestion: "" };
  const rank = (l: QualityLevel) => (l === "poor" ? 2 : l === "fair" ? 1 : 0);
  const worst = issues.reduce((a, b) =>
    rank(b.level) > rank(a.level) || (rank(b.level) === rank(a.level) && b.weight > a.weight)
      ? b
      : a,
  );
  return {
    level: worst.level,
    word: WORDS[worst.level],
    reason: worst.reason,
    suggestion: worst.suggestion,
  };
}

/** The quality line's forms, longest first, each a whole sentence. */
export function qualityForms(q: ArtQuality): string[] {
  if (q.level === "good") return ["Good: the squares keep the picture well.", "Good."];
  const reason = q.reason.charAt(0).toLowerCase() + q.reason.slice(1);
  return [`${q.word}: ${reason}. ${q.suggestion}`, `${q.word}: ${reason}.`, `${q.word}.`];
}

export interface StylePreview {
  style: ArtStyle;
  name: string;
  conversion: Conversion;
  shapes: ArtShapes;
  survival: Survival;
  quality: ArtQuality;
  /** Legal where it stands (the instant check). */
  legal: boolean;
  /** The style TapeLoop suggests for this picture. */
  suggested: boolean;
  /** The current style, shown as adjusted. */
  current: boolean;
  /** Not available (Shaded with pixel art). */
  unavailable?: string;
}

const previewCache = new WeakMap<Raster, Map<string, StylePreview>>();

/**
 * Every style at the current size, place and square: the current style as it stands (with the
 * person's adjustments), the others at their defaults (`styleConversion`). Choosing a style in the
 * panel takes its preview's conversion, so the result is the preview's squares exactly.
 */
export function stylePreviews(
  m: ArtModel,
  kind: PictureKind,
  current: ArtStyle | undefined = styleOf(m.conversion),
): StylePreview[] {
  let per = previewCache.get(m.raster);
  if (!per) {
    per = new Map();
    previewCache.set(m.raster, per);
  }
  const out: StylePreview[] = [];
  for (const info of STYLES) {
    const isCurrent = info.id === current && !retiredMethod(m.conversion);
    const conversion = isCurrent
      ? m.conversion
      : styleConversion(m.raster, kind, info.id, {
          square: m.conversion.square,
          invert: m.conversion.invert,
          ...(m.conversion.pixel ? { pixel: m.conversion.pixel } : {}),
        });
    const unavailable =
      m.conversion.pixel && !styleForPixelArt(info.id)
        ? "Pixel art keeps its own pixels: no shading."
        : undefined;
    const key = JSON.stringify([
      conversion,
      m.placement,
      m.space?.room ?? null,
      m.space?.keepouts ?? [],
      m.pdk.pdk,
      m.pdk.layer.name,
      m.gridNm ?? null,
    ]);
    let p = per.get(key);
    if (!p) {
      const shapes = shapesOf({ ...m, conversion });
      const sv = survival(m.raster, conversion, m.placement, shapes);
      p = {
        style: info.id,
        name: info.name,
        conversion,
        shapes,
        survival: sv,
        quality: artQuality(sv, shapes, conversion),
        legal: checkArt(shapes, m.pdk, m.space, m.gridNm).legal,
        suggested: false,
        current: false,
      };
      if (per.size >= 32) {
        const oldest = per.keys().next().value;
        if (oldest !== undefined) per.delete(oldest);
      }
      per.set(key, p);
    }
    out.push({
      ...p,
      suggested: info.id === kind.style,
      current: isCurrent,
      ...(unavailable ? { unavailable } : {}),
    });
  }
  return out;
}

/** Every setting a conversion and a placement record, for the panel's completeness test. */
export const CONVERSION_FIELDS = [
  "threshold",
  "invert",
  "dither",
  "square",
  "style",
  "keepLines",
  "weight",
  "pixel",
  "halftone",
] as const satisfies readonly (keyof Conversion)[];
export const PLACEMENT_FIELDS = [
  "x",
  "y",
  "columns",
  "angle",
  "mirror",
  "fit",
] as const satisfies readonly (keyof (Placement & { fit: FitMode }))[];

// Compile-time: every key of Conversion and Placement is listed above (a new field fails the build).
type MissingConversion = Exclude<keyof Conversion, (typeof CONVERSION_FIELDS)[number]>;
type MissingPlacement = Exclude<
  keyof (Placement & { fit: FitMode }),
  (typeof PLACEMENT_FIELDS)[number]
>;
const _everyField: [MissingConversion, MissingPlacement] extends [never, never] ? true : never =
  true;
void _everyField;
