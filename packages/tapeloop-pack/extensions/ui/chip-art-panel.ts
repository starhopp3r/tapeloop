// /chip-art's text (ADR 0013): the rows under the picture, each step's keys, the forms and views
// that take the drawing area's place, and the information view. Pure functions of the panel's
// state, so they are tested without a terminal. The picture itself is /view-chip's (chip-view.ts).

import { visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import {
  type ArtCheckResult,
  type ArtPdk,
  type ArtShapes,
  type ArtStyle,
  type ArtView,
  type CleanupStats,
  type Conversion,
  type FitMode,
  type FreeSpace,
  largestGap,
  lineWeight,
  maxSquare,
  minSquare,
  type PictureKind,
  type Placement,
  type PlacementStatus,
  type Survival,
  squareRules,
  styleOf,
  wholeSquare,
} from "@tapeloop/shared";
import { fit } from "./box.ts";
import { FRAME_COLS, FRAME_ROWS, MIN_AREA } from "./chip-panel.ts";
import type { Ink } from "./ink.ts";
import type { PanelSizing } from "./panel-host.ts";

/**
 * Rows /chip-art adds under the drawing area: the values (or the conversion), the placement's
 * status, what survived, the power lines' cost (or the size), the real check, and how many screen
 * pixels a square gets (with a warning when too few to judge the art).
 */
export const ART_ROWS = 6;

/** Below this many screen pixels a square, the view cannot show the art (ADR 0013, Amendments, 2026-11-30, smaller squares). */
export const SMALL_SQUARE_PX = 2;

/** How many screen pixels a square gets in the view, and what to do when it is too few. */
export function screenRow(pxPerSquare: number | undefined, ink: Ink): string {
  if (pxPerSquare === undefined) return "";
  const px = pxPerSquare >= 10 ? Math.round(pxPerSquare).toString() : pxPerSquare.toFixed(1);
  if (pxPerSquare < SMALL_SQUARE_PX)
    return ink.fg(
      "warning",
      `Each square is ${px} screen pixels here, too small to judge the art: b shows the picture beside its squares, + zooms in.`,
    );
  return ink.fg("dim", `Each square is ${px} screen pixels here.`);
}

export const CHIP_ART_SIZING: PanelSizing = {
  want: () => ({ width: 200 + FRAME_COLS, height: 200 + FRAME_ROWS + ART_ROWS + 2 }),
  min: {
    width: MIN_AREA.columns + FRAME_COLS + 10,
    height: MIN_AREA.rows + FRAME_ROWS + ART_ROWS + 2,
  },
};

export type ArtStep =
  | "picture"
  | "convert"
  | "place"
  | "exact"
  | "offer"
  | "reviewArt"
  | "review"
  | "export"
  | "message";

const µm = (nm: number) => (nm / 1000).toFixed(2);
const pct = (v: number) => `${Math.round(v * 100)}%`;

export function angleWords(angle: number): string {
  if (angle === 0) return "0°";
  return `${Math.abs(angle)}° ${angle > 0 ? "clockwise" : "anticlockwise"}`;
}

export const STYLE_WORDS: Record<ArtStyle, string> = {
  brightness: "brightness",
  colour: "colour counts as dark",
  outline: "outline",
  shaded: "shaded (dithered)",
};

/** The values row: where the art is and how big, its angle and its metal. */
export function valuesRow(s: ArtShapes, p: Placement, multiple?: number): string {
  const size = `${s.columns} × ${s.rows} squares of ${s.squareNm / 1000} µm`;
  const pixel = multiple ? ` · pixel art, each pixel ${multiple} × ${multiple} squares` : "";
  return `x ${µm(s.box.x0)} y ${µm(s.box.y0)} µm · ${µm(s.box.x1 - s.box.x0)} × ${µm(s.box.y1 - s.box.y0)} µm · ${size}${pixel} · ${angleWords(p.angle)}${p.mirror ? " · mirrored" : ""} · ${Math.round((100 * s.metal) / Math.max(1, s.columns * s.rows))}% metal`;
}

/** The conversion row: style, cut-off, swap, lines and square size. */
export function conversionRow(c: Conversion, pdk: ArtPdk): string {
  const min = minSquare(pdk).size;
  const whole = wholeSquare(pdk).size;
  const max = maxSquare(pdk);
  const limit =
    c.square <= min
      ? " (the smallest, legal after clean-up)"
      : c.square >= max - 1e-9
        ? " (the largest the rules leave room for)"
        : Math.abs(c.square - whole) < 1e-9
          ? " (every shape legal on its own)"
          : c.square < whole
            ? " (legal after clean-up)"
            : "";
  const style = c.pixel ? "pixel art" : STYLE_WORDS[styleOf(c)];
  const lines = c.pixel
    ? ""
    : c.keepLines
      ? ` · keep lines, weight ${(c.weight ?? 0) > 0 ? "+" : ""}${c.weight ?? 0}`
      : " · keep lines off";
  return `${style} · cut-off ${c.threshold} · ${c.invert ? "light is metal" : "dark is metal"}${lines} · squares ${c.square} µm${limit}`;
}

/**
 * What survived: the share of the dark parts kept, the thinnest stroke kept, strokes lost, and what
 * the clean-up changed (ADR 0013, Amendments, 2026-11-30, smaller squares).
 */
export function survivalRow(
  sv: Survival,
  c: Conversion,
  repaired: number,
  ink: Ink,
  cleanup?: CleanupStats,
): string {
  const thin = c.pixel
    ? `every pixel is ${sv.thinnestUm.toFixed(2)} µm`
    : sv.thinnestPx < 1
      ? "every pixel of the picture is kept at this size"
      : `strokes thinner than ${sv.thinnestPx.toFixed(1)} px of the picture (${sv.thinnestUm.toFixed(2)} µm) are lost at this size`;
  const lost =
    sv.strokes === 0
      ? ""
      : sv.lost === 0
        ? ` · all ${sv.strokes} strokes kept`
        : ` · ${sv.lost} of ${sv.strokes} strokes lost${sv.lostToPower ? ` (${sv.lostToPower} to power lines)` : ""}`;
  let rep = "";
  if (cleanup) {
    const added = cleanup.added.length;
    const removed = cleanup.removed.length;
    rep =
      added + removed === 0
        ? " · clean-up changed nothing"
        : ` · clean-up +${added} −${removed} squares${c.pixel ? " (orange, red)" : ""}`;
  }
  const corners =
    !cleanup && c.pixel && repaired > 0
      ? ` · ${repaired} squares added where pixels met only at a corner (orange)`
      : "";
  // The clean-up's count comes second, so a narrow panel still shows it.
  const text = `${pct(sv.kept)} of the picture's dark parts survived${rep} · ${thin}${lost}${corners}`;
  return ink.fg(sv.damaged ? "warning" : "muted", text);
}

/** The free space's size in squares: the whole of it and the largest unbroken gap. */
export function capacity(
  space: FreeSpace | undefined,
  squareNm: number,
): { whole: [number, number]; gap: [number, number] } | undefined {
  if (!space) return undefined;
  const r = space.room;
  const g = largestGap(space) ?? r;
  const sq = (b: typeof r): [number, number] => [
    Math.max(0, Math.floor((b.x1 - b.x0) / squareNm)),
    Math.max(0, Math.floor((b.y1 - b.y0) / squareNm)),
  ];
  return { whole: sq(r), gap: sq(g) };
}

/** The conversion step's size row: how big the art is now and how to change it. */
export function sizeRow(s: ArtShapes, space: FreeSpace | undefined): string {
  const cap = capacity(space, s.squareNm);
  const room = cap ? ` The free space holds ${cap.whole[0]} × ${cap.whole[1]} squares.` : "";
  return `Size: ${s.columns} × ${s.rows} squares (${µm(s.box.x1 - s.box.x0)} × ${µm(s.box.y1 - s.box.y0)} µm).${room} To change the size: enter, then [ and ] ({ } for ten).`;
}

export function statusRow(st: PlacementStatus, fitMode: FitMode, ink: Ink): string {
  const mode = fitMode === "gap" ? " (fit: largest gap)" : " (fit: whole free space)";
  return ink.fg(st.level, st.okay ? `${st.line.replace(/\.$/, "")}${mode}.` : st.line);
}

/** What the power lines (or, on analog, the layout's own metal) clear, and where they clear least. */
export function powerRow(
  kind: "power" | "layout" | undefined,
  now: number,
  best: number | undefined,
  ink: Ink,
): string {
  const what = kind === "layout" ? "Your layout's own metal clears" : "Power lines clear";
  if (now <= 0) return ink.fg("muted", `${what} none of the picture here.`);
  const there =
    best !== undefined && best < now - 0.005
      ? ` g moves it to the nearest place where they clear ${pct(best)}.`
      : " Nowhere nearby clears less.";
  return ink.fg(now >= 0.1 ? "warning" : "muted", `${what} ${pct(now)} of the picture.${there}`);
}

/** The real check's row. */
export function checkRow(
  c: {
    state: "absent" | "pdk" | "setup" | "idle" | "running" | "done" | "stale";
    result?: ArtCheckResult;
    why?: string;
  },
  ink: Ink,
): string {
  if (c.state === "absent" || c.state === "pdk")
    return ink.fg(
      "warning",
      `Real check not set up${c.why ? `: ${c.why}` : ""}. R sets it up; the instant check ran; the harden and CI are the judges.`,
    );
  if (c.state === "setup")
    return ink.fg("dim", "Setting up the real check… (log: .tapeloop/art/setup.log)");
  if (c.state === "running")
    return ink.fg("dim", "Real check running: precheck's own rules on the art alone…");
  if (c.state === "idle" || c.state === "stale" || !c.result)
    return ink.fg("dim", "Real check: runs when the art stops changing.");
  if (!c.result.ran) return ink.fg("warning", c.result.line);
  return ink.fg(c.result.clean ? "success" : "error", c.result.line);
}

const ALWAYS =
  "v view · b picture · w blank sheet · W art as pixels · R real check · +/- zoom · l layers · s save · i info · ? all keys · q close";

/** Each step's key forms, the complete one first (chip-panel.ts keysWithMore adds "? all keys"). */
export function artKeys(
  step: ArtStep,
  opts: {
    panning: boolean;
    applied: boolean;
    pictures: boolean;
    pixel: boolean;
    offerDocs?: boolean;
  },
): string[] {
  switch (step) {
    case "picture":
      return [
        `type or drop a path · enter open · ${opts.applied ? "x remove the art (path empty) · " : ""}F1 info · esc close`,
        "enter open · F1 info · esc close",
        "enter · esc close",
      ];
    case "convert": {
      const lines = opts.pixel
        ? "P pixel art off"
        : "t style · k keep lines · ( ) thinner/thicker · P pixel art";
      return [
        `←→ cut-off (shift ×10) · n swap · ${lines} · [ ] squares · z smallest/whole squares · enter place · esc back · ${ALWAYS}`,
        `←→ cut-off · n swap · ${opts.pixel ? "P" : "t k ( ) P"} · [ ] squares · z · enter place · esc back · q close`,
        "←→ n t k [ ] z enter esc q",
      ];
    }
    case "place":
      if (opts.panning)
        return [
          "←↑↓→ pan · tab move the art again · +/- zoom · f fit view · l layers · i info · s save · ? all keys · q close",
          "←↑↓→ pan · tab move the art · q close",
          "←↑↓→ pan · q close",
        ];
      return [
        `←↑↓→ move (shift ×10) · ${opts.pixel ? "[ ] size by whole multiples · , . quarter turn · m mirror" : "[ ] size ({ } ×10) · , . turn (< > 15°)"} · p fit · g least power-line cost · z smallest/whole squares · r reset · e exact · tab pan · enter apply · c convert${opts.applied ? " · x remove" : ""} · ${ALWAYS}`,
        `←↑↓→ move · [ ] size · ${opts.pixel ? ", . m" : ", ."} turn · p fit · g · enter apply · c convert · q close`,
        "←↑↓→ [ ] , . p g enter q",
      ];
    case "exact":
      return ["tab next field · enter set · esc cancel", "tab next · enter set · esc cancel"];
    case "offer":
      return ["y or enter set it up · n or esc not now", "y set up · n not now"];
    case "reviewArt":
      return [
        "y keep a copy of the picture · n don't · v view · b picture · esc back",
        "y keep · n don't · esc back",
      ];
    case "review":
      return [
        "↑↓ scroll · enter write these changes · esc back",
        "↑↓ scroll · enter write · esc back",
      ];
    case "export":
      return ["enter run the export · esc not now", "enter export · esc not now"];
    default:
      return opts.offerDocs
        ? ["y save the picture to docs/ · enter or esc continue", "y save · esc continue"]
        : ["enter or esc continue", "esc continue"];
  }
}

/** A text field: a label, the value with a cursor, and an error or note under it. */
export function fieldRows(
  label: string,
  value: string,
  focused: boolean,
  ink: Ink,
  width: number,
): string[] {
  const shown = value.length > width - 4 ? `…${value.slice(-(width - 5))}` : value;
  return [
    ink.fg(focused ? "accent" : "muted", label),
    `${focused ? ink.fg("accent", "›") : " "} ${shown}${focused ? ink.fg("accent", "▏") : ""}`,
  ];
}

/** Wraps paragraphs of text to the area, a blank row between them. */
export function paragraphs(
  texts: readonly string[],
  ink: Ink,
  width: number,
  colour: Parameters<Ink["fg"]>[0] = "text",
): string[] {
  const out: string[] = [];
  for (const t of texts) {
    if (out.length > 0) out.push("");
    for (const line of t.split("\n")) out.push(...wrapTextWithAnsi(ink.fg(colour, line), width));
  }
  return out;
}

/** A scrolled window of lines with "↑ N more" / "↓ N more". */
export function scrolled(
  lines: readonly string[],
  scroll: number,
  height: number,
  width: number,
  ink: Ink,
): string[] {
  if (lines.length <= height) return lines.map((l) => fit(l, width));
  const room = Math.max(1, height - 2);
  const top = Math.max(0, Math.min(scroll, lines.length - room));
  const out = [ink.fg("dim", top > 0 ? `↑ ${top} more` : "")];
  out.push(...lines.slice(top, top + room));
  const below = lines.length - (top + room);
  out.push(ink.fg("dim", below > 0 ? `↓ ${below} more` : ""));
  return out.map((l) => fit(l, width));
}

/** A diff's lines, coloured. */
export function diffLines(text: string, ink: Ink): string[] {
  return text.split("\n").map((l) => {
    if (l.startsWith("+++") || l.startsWith("---")) return ink.fg("accent", l);
    if (l.startsWith("@@")) return ink.fg("dim", l);
    if (l.startsWith("+")) return ink.fg("success", l);
    if (l.startsWith("-")) return ink.fg("error", l);
    return ink.fg("text", l);
  });
}

/** Centres short text in the area, for a terminal without pictures. */
export function numbersArea(
  lines: readonly string[],
  ink: Ink,
  width: number,
  height: number,
): string[] {
  const body = lines.flatMap((l) => wrapTextWithAnsi(ink.fg("text", l), width));
  const top = Math.max(0, Math.floor((height - body.length) / 2));
  return [...Array.from({ length: top }, () => ""), ...body].map((l) => {
    const pad = Math.max(0, Math.floor((width - visibleWidth(l)) / 2));
    return fit(" ".repeat(pad) + l, width);
  });
}

/** What kind of picture works, and how many squares this chip's space holds (the picture step). */
export function pictureAdvice(space: FreeSpace | undefined, squareUm: number): string[] {
  const cap = capacity(space, Math.round(squareUm * 1000));
  return [
    "Black-and-white drawings work best: strokes at least two squares thick, and no two dark areas joined only at a corner. Text needs about seven squares of height per letter. Photographs and coloured pictures work too; the conversion step offers styles for them.",
    cap
      ? `This chip's free space holds ${cap.whole[0]} × ${cap.whole[1]} squares of ${squareUm} µm; the widest stretch between power lines holds ${cap.gap[0]} × ${cap.gap[1]}. A picture drawn at that many pixels can go on one square per pixel: after opening any picture, w saves a blank sheet of exactly that size.`
      : "The free space is known once the design is hardened (or, on analog, exported).",
  ];
}

/** The information view (i, F1): what silicon art is, this PDK's layer and rules, the judges. */
export function artInfo(o: {
  pdk: ArtPdk;
  pdkName: string;
  kind: "digital" | "analog";
  checkImage: boolean;
  square?: number;
  picture?: PictureKind;
  view?: ArtView;
}): { heading: string; text: string[] }[] {
  const p = o.pdk;
  const min = minSquare(p);
  const whole = wholeSquare(p);
  const sq = o.square ?? min.size;
  const sr = squareRules(p, sq);
  const rules = p.rules
    .filter((r) => r.kind !== "angle")
    .map((r) => `${r.id}: ${r.words}${r.precheck ? "" : " (not in CI's precheck)"}.`);
  const holes =
    sr.period !== undefined && sr.limit !== undefined
      ? `Holes: in solid areas ${sr.holeSize === 1 ? "one square is" : `${sr.holeSize} × ${sr.holeSize} squares are`} left out every ${sr.period} squares (${(sr.period * sq).toFixed(2)} µm) at ${sq} µm squares, so no ${sr.limit} µm of metal is solid (${sr.limitRules.map((r) => r.id).join(", ")}); the spacing depends on the square size.`
      : undefined;
  const squareText = sr.whole
    ? `Squares of ${sq} µm: at ${whole.size} µm and above every shape is legal on its own (${whole.from.map((r) => r.id).join(", ")}). No two squares touch only at a corner, every shape is a rectangle, and runs of squares are merged. z goes to ${min.size} µm, the smallest, legal after clean-up.`
    : `Squares of ${sq} µm${Math.abs(sq - min.size) < 1e-9 ? `, the smallest the width and spacing allow (${min.from.map((r) => r.id).join(", ")})` : ""}. Below ${whole.size} µm one square is not legal on its own, so the art is legal after clean-up: no two squares touch only at a corner${sr.nShape > 1 ? `; every shape is at least ${sr.nShape} squares (${sr.shapeRule?.id})` : ""}${sr.nHole > 1 ? `; every enclosed hole at least ${sr.nHole} squares (${sr.holeRule?.id})` : ""}. A shape too small grows where the picture is nearly dark and is removed elsewhere${sr.nHole > 1 ? "; a hole too small grows where the picture is nearly light and is filled elsewhere" : ""}. Lone dots and single pixels go: dithered pictures and pixel art change most, and the survival line counts the squares changed. z goes to ${whole.size} µm, where nothing needs cleaning up.`;
  const blocks: { heading: string; text: string[] }[] = [
    {
      heading: "Silicon art",
      text: [
        "A picture made of metal on the chip: TapeLoop turns your image into squares, places them in your tile, and writes the files the chip is built from. It is decoration, with no connection to your design.",
      ],
    },
    {
      heading: "Pictures that work",
      text: [
        "Black and white, with strokes at least two squares thick: thinner strokes are kept one square wide by keep lines (k), but they break up at corners and look thin on the chip. No two dark areas joined only at a corner: the rules forbid it, so TapeLoop adds a square there.",
        "Text: about seven squares of height for each letter. Photographs: shaded (dithering) shows tones; a high-contrast photograph also works by brightness.",
        "Pixel art drawn at exactly the number of squares works best of all: one pixel per square, nothing resampled. w saves a blank sheet the size of the space, with the power lines left transparent; draw on it and load it back. W saves the art as it is at one pixel per square, to touch up.",
        ...(o.picture ? [`This picture was taken for ${o.picture.why}.`] : []),
      ],
    },
    {
      heading: "What the panel shows",
      text: [
        "The art is TapeLoop's own drawing over the layout, a solid bright fill, so it is the clearest thing on screen; the layout under it is KLayout's drawing with the PDK's colours. v cycles three views: the art over the layout dimmed (the default), the art over the layout as drawn, and the art alone. b shows the picture beside the squares. The power lines' corridors are a thin outline with a faint tint, the free space a dashed outline.",
      ],
    },
    {
      heading: `On ${o.pdkName}`,
      text: [
        `It goes on ${p.layer.name} (GDS ${p.layer.gds.join("/")}), the top layer a project may use. Above it lie ${p.above}, and the metal fill added across the whole chip, so the art cannot be seen on the finished chip without removing layers. Tiny Tapeout's guide shows chips imaged that way.`,
        ...(p.layer.conflict ? [p.layer.conflict] : []),
      ],
    },
    {
      heading: "The rules it meets",
      text: [squareText, ...(holes ? [holes] : []), ...rules],
    },
  ];
  if (o.kind === "digital")
    blocks.push({
      heading: "How TapeLoop places it",
      text: [
        "Tiny Tapeout's guide adds art as a block macro. On designs with logic that failed the harden when TapeLoop tried it on all three digital templates: power lines ran through the art and shorted, or rows of cells were cut off from power. So TapeLoop's art is a cover macro with obstructions on its own layer, the picture is cleared where power lines pass, and an empty module lets the gate-level test run (ADR 0013).",
        "Logic can still be placed under the art: it uses only the top layer, and the router keeps out of it.",
        "The picture CI renders (gds_render.png) will not show the art: Tiny Tapeout's renderer draws the standard cells over it. After applying, TapeLoop can save its own picture of the art on your layout into docs/.",
      ],
    });
  else
    blocks.push({
      heading: "In an analog layout",
      text: [
        "The art is a Magic cell of its own, placed in your top cell by one `use` line; your own cells are not touched. The picture is cleared around your layout's metal on the same layer.",
        "Art over your circuit adds capacitance to it, which a post-layout extraction will see. Keep it clear of sensitive nodes.",
        "LVS with art on a layout that has devices has not been proven yet (docs/unverified.md).",
      ],
    });
  blocks.push({
    heading: "The judges",
    text: [
      "The instant check runs on every change: it checks how the squares were made and where they sit.",
      o.checkImage
        ? "The real check runs CI precheck's own Magic and KLayout rules on the art alone, in a few seconds, when the art stops changing."
        : "The real check (CI precheck's own rules on the art alone) has not run: its tools image is not installed. R sets it up.",
      "The harden and the precheck in CI are the final judges.",
    ],
  });
  return blocks;
}

/** The line weight in words, for tests and the info view. */
export function weightWords(weight: number): string {
  const w = lineWeight(weight);
  return w.grow > 0
    ? `strokes kept and widened by ${w.grow} square${w.grow > 1 ? "s" : ""}`
    : `strokes kept where they cover ${Math.round(w.share * 100)}% of a square`;
}
