// /chip-art's words (ADR 0013; ADR 0006 and ADR 0013, Amendments, 2026-12-02): the steps, each
// setting's value in words, the help for every row, the hints, the help view (?) with every key and
// letter beside the setting it changes, and the information with its Details. Pure functions of the
// panel's state, so they are tested without a terminal. The frame is chip-art-frame.ts; the picture
// is drawn by chip-art.ts.

import { visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import {
  type ArtPdk,
  type ArtShapes,
  type ArtView,
  type FreeSpace,
  largestGap,
  minSquare,
  type PictureKind,
  STYLES,
  type Survival,
  squareRules,
  wholeSquare,
} from "@tapeloop/shared";
import { fit } from "./box.ts";
import type { Ink } from "./ink.ts";

/** Below this many screen pixels a square, the layout view cannot show the art's detail. */
export const SMALL_SQUARE_PX = 2;

/** The steps, in order, with what each is for (said once, the first time it is reached). */
/** The steps, in order. */
export const ART_STEPS = [
  { id: "picture", name: "Picture" },
  { id: "style", name: "Style" },
  { id: "adjust", name: "Adjust" },
  { id: "place", name: "Place" },
  { id: "apply", name: "Apply" },
] as const;

export type ArtStep = (typeof ART_STEPS)[number]["id"];

/** A setting or an action in a step's column. */
export interface ArtRow {
  id: string;
  /** The plain label. */
  label: string;
  /** The value's forms, longest first. */
  value?: string[];
  /** A second value on an aligned line of its own (the size in µm under the squares). */
  second?: string;
  kind: "setting" | "action" | "blank";
  /** Action rows: the word Enter does ("save", "write"). */
  verb?: string;
  /** Change by one step (or ten, with shift). */
  change?: (dir: -1 | 1, big: boolean) => void;
  /** A typed number; returns an error in words, or undefined when taken. */
  set?: (text: string) => string | undefined;
  /** A typed number may start with a minus sign. */
  signed?: boolean;
  act?: () => void;
  /** Why it cannot be used now, with the step to go back to (dims the row; its help says it). */
  disabled?: string;
  /** Not a stop for ↑↓: a figure, not a setting. */
  passive?: boolean;
  /** The help for this row: one plain sentence or two. */
  help: string[];
  /** Letter shortcuts for this setting, with what they do, for the help view (?). */
  keys?: string[];
  /** The conversion and placement fields this row sets (the completeness test). */
  fields?: string[];
}

/** The line weight in words: thinner, normal or heavier, by degree. */
export const LINE_WEIGHT_WORDS: Record<number, string> = {
  [-2]: "thinnest",
  [-1]: "thinner",
  0: "normal",
  1: "heavier",
  2: "heavier still",
  3: "heaviest",
};
export function lineWeightWords(weight: number): string {
  return LINE_WEIGHT_WORDS[weight] ?? (weight < 0 ? "thinnest" : "heaviest");
}

/** A square size in words: "0.30 µm (smallest)", "0.49 µm (whole)". */
export function squareWords(square: number, min: number, whole: number): string[] {
  const v = `${square.toFixed(2)} µm`;
  if (Math.abs(square - min) < 1e-9) return [`${v} (smallest)`, v];
  if (Math.abs(square - whole) < 1e-9) return [`${v} (whole)`, v];
  return [v];
}

/** The keys line's forms for what the panel is doing, longest first; "? help" and the way out stay. */
export function hintForms(o: {
  step: ArtStep;
  focus: "picture" | "column";
  row?: ArtRow;
  editing?: "number" | "path";
  overlay?: "offer" | "diff" | "removal" | "export" | "message";
  view?: "help" | "layers";
}): string[] {
  const tail = (back: string) => [`${back} · ? help`, back];
  if (o.view === "help") return ["↑↓ scroll · esc back", "esc back"];
  if (o.view === "layers") return ["↑↓ choose · space show or hide · esc back", "esc back"];
  if (o.editing === "number")
    return ["type a number · enter set · esc cancel", "enter set · esc cancel", "esc cancel"];
  if (o.editing === "path")
    return [
      "type or drop a path · ↑↓ pictures found · enter open · esc cancel",
      "type a path · enter open · esc cancel",
      "esc cancel",
    ];
  if (o.overlay === "diff") return ["↑↓ scroll · esc back", "esc back"];
  if (o.overlay) {
    const verb = o.row?.verb ?? "next";
    return [`↑↓ choose · enter ${verb} · esc back`, `enter ${verb} · esc back`, "esc back"];
  }
  const back = o.step === "picture" ? "esc close" : "esc back";
  const r = o.row;
  const enter =
    r?.kind === "action"
      ? r.disabled
        ? ""
        : `enter ${r.verb ?? "next"}`
      : o.step === "apply"
        ? ""
        : "enter next";
  const parts = (xs: string[]) => xs.filter((x) => x !== "").join(" · ");
  if (o.step === "style" && o.focus === "picture")
    return [
      parts(["←↑↓→ choose a style", "tab settings", "enter next", ...tail(back).slice(0, 1)]),
      parts(["←↑↓→ choose", "tab settings", "enter next", ...tail(back).slice(0, 1)]),
      parts(["enter next", ...tail(back).slice(0, 1)]),
      ...tail(back).slice(1),
    ];
  if (o.step === "place" && o.focus === "picture")
    return [
      parts(["arrows move the art", "tab settings", "enter next", ...tail(back).slice(0, 1)]),
      parts(["arrows move", "tab settings", "enter next", ...tail(back).slice(0, 1)]),
      parts(["enter next", ...tail(back).slice(0, 1)]),
      ...tail(back).slice(1),
    ];
  const change = r && r.kind === "setting" && r.change && !r.disabled ? "←→ change" : "";
  const tab =
    o.step === "style" || o.step === "place"
      ? o.step === "style"
        ? "tab styles"
        : "tab picture"
      : "";
  return [
    parts(["↑↓ choose", change, tab, enter, ...tail(back).slice(0, 1)]),
    parts(["↑↓ choose", change, enter, ...tail(back).slice(0, 1)]),
    parts([change, enter, ...tail(back).slice(0, 1)]),
    parts([enter, ...tail(back).slice(0, 1)]),
    ...tail(back).slice(1),
  ];
}

const µm = (nm: number) => (nm / 1000).toFixed(2);
const pct = (v: number) => `${Math.round(v * 100)}%`;

export function angleWords(angle: number): string {
  if (angle === 0) return "0°";
  return `${Math.abs(angle)}° ${angle > 0 ? "clockwise" : "anticlockwise"}`;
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
    "Black-and-white drawings work best: strokes at least two squares thick, and no two dark areas joined only at a corner. Text needs about seven squares of height per letter. Photographs and coloured pictures work too: the Style step shows four ways to turn them into metal.",
    cap
      ? `This chip's free space holds ${cap.whole[0]} × ${cap.whole[1]} squares of ${squareUm} µm; the widest stretch between power lines holds ${cap.gap[0]} × ${cap.gap[1]}. A picture drawn at that many pixels can go on one square per pixel.`
      : "The free space is known once the design is hardened (or, on analog, exported).",
  ];
}

/** The figures, for the information view's Details (they are not on the panel's face). */
export function detailsText(o: {
  shapes: ArtShapes;
  survival: Survival;
  kind?: "power" | "layout";
  screenPx?: number;
  check?: { line: string; ms?: number } | undefined;
  pixel: boolean;
  timing?: string;
}): string[] {
  const s = o.shapes;
  const sv = o.survival;
  const lines = [
    `Size: ${s.columns} × ${s.rows} squares of ${s.squareNm / 1000} µm (${µm(s.box.x1 - s.box.x0)} × ${µm(s.box.y1 - s.box.y0)} µm) at x ${µm(s.box.x0)}, y ${µm(s.box.y0)} µm; ${s.metal} metal squares (${Math.round((100 * s.metal) / Math.max(1, s.columns * s.rows))}%), ${s.rects.length} rectangles.`,
    `Survived: ${pct(sv.kept)} of the picture's dark parts are on metal${sv.strokes ? `; ${sv.strokes - sv.lost} of ${sv.strokes} strokes kept${sv.lostToPower ? ` (${sv.lostToPower} lost to the power lines)` : ""}` : ""}.`,
    o.pixel
      ? `Thinnest kept: every pixel of the picture is ${sv.thinnestUm.toFixed(2)} µm on the chip.`
      : sv.thinnestPx < 1
        ? "Thinnest kept: every pixel of the picture is kept at this size."
        : `Thinnest kept: strokes thinner than ${sv.thinnestPx.toFixed(1)} pixels of the picture (${sv.thinnestUm.toFixed(2)} µm) are lost at this size.`,
    s.cleanup
      ? `Clean-up: ${s.cleanup.added.length} squares added and ${s.cleanup.removed.length} removed so every shape and hole meets the area rules${s.cleanup.latticeHoles ? `; ${s.cleanup.latticeHoles} holes opened for the solid-metal limit` : ""}.`
      : `Repairs: ${s.filled} squares added where two met only at a corner${s.holes ? `; ${s.holes} holes opened for the solid-metal limit` : ""}.`,
    `${o.kind === "layout" ? "Your layout's own metal clears" : "Power lines clear"} ${pct(sv.power)} of the picture (${s.cleared} squares).`,
    ...(o.check ? [`Real check: ${o.check.line}`] : []),
    ...(o.screenPx !== undefined
      ? [
          `Screen: each square is ${o.screenPx >= 10 ? Math.round(o.screenPx) : o.screenPx.toFixed(1)} screen pixels in this view${o.screenPx < SMALL_SQUARE_PX ? ", too few to show its detail: Adjust shows the squares beside the picture, and + zooms in" : ""}.`,
        ]
      : []),
    ...(o.timing ? [o.timing] : []),
  ];
  return lines;
}

/** The information view (i, F1): Details first, then what silicon art is, this PDK, the judges. */
export function artInfo(o: {
  pdk: ArtPdk;
  pdkName: string;
  kind: "digital" | "analog";
  checkImage: boolean;
  square?: number;
  picture?: PictureKind;
  view?: ArtView;
  details?: string[];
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
    ? `Squares of ${sq} µm: at ${whole.size} µm and above every shape is legal on its own (${whole.from.map((r) => r.id).join(", ")}). No two squares touch only at a corner, every shape is a rectangle, and runs of squares are merged. ${min.size} µm, the smallest, is legal after clean-up.`
    : `Squares of ${sq} µm${Math.abs(sq - min.size) < 1e-9 ? `, the smallest the width and spacing allow (${min.from.map((r) => r.id).join(", ")})` : ""}. Below ${whole.size} µm one square is not legal on its own, so the art is legal after clean-up: no two squares touch only at a corner${sr.nShape > 1 ? `; every shape is at least ${sr.nShape} squares (${sr.shapeRule?.id})` : ""}${sr.nHole > 1 ? `; every enclosed hole at least ${sr.nHole} squares (${sr.holeRule?.id})` : ""}. A shape too small grows where the picture is nearly dark and is removed elsewhere${sr.nHole > 1 ? "; a hole too small grows where the picture is nearly light and is filled elsewhere" : ""}. Shaded pictures and pixel art change most; Details counts the squares changed. At ${whole.size} µm nothing needs cleaning up.`;
  const blocks: { heading: string; text: string[] }[] = [];
  if (o.details && o.details.length > 0) blocks.push({ heading: "Details", text: o.details });
  blocks.push(
    {
      heading: "Silicon art",
      text: [
        "A picture made of metal on the chip: TapeLoop turns your image into squares, places them in your tile, and writes the files the chip is built from. It is decoration, with no connection to your design.",
      ],
    },
    {
      heading: "The styles",
      text: [
        ...STYLES.map((s) => `${s.name}: ${s.what}`),
        "Pixel art (in Adjust): one picture pixel becomes a whole number of squares, nothing resampled; for pictures drawn at the chip's own size.",
        ...(o.picture ? [`This picture was taken for ${o.picture.why}.`] : []),
      ],
    },
    {
      heading: "Pictures that work",
      text: [
        "Black and white, with strokes at least two squares thick: thinner strokes are kept one square wide by keep lines, but they break up at corners and look thin on the chip. No two dark areas joined only at a corner: the rules forbid it, so TapeLoop adds a square there.",
        "Text: about seven squares of height for each letter. Photographs: Shaded (clustered dots) shows tones; a high-contrast photograph also works with Brightness.",
        "Pixel art drawn at exactly the number of squares works best of all. The letters w and W save a blank sheet the size of the space, and the art one pixel per square, to draw on and load back.",
      ],
    },
    {
      heading: "What the panel shows",
      text: [
        "Every step draws metal the same way: dark on a light ground by default, or bright on dark (Drawn as, in Adjust). Enlarged, a square gets a whole number of screen pixels; shrunk, squares are averaged, so shaded art reads as tones.",
        "Place and Apply show the art on your chip: KLayout's drawing of your layout, faint behind the art (View: or as drawn, or left out), the power lines' corridors as a faint tint with thin sides, the free space as a dashed outline. The art's edges are blended where a square covers part of a screen pixel, so they stay smooth at any size.",
        "The art is its own picture over the layout when the terminal can place one picture over another (Ghostty can): moving it moves only that picture. In other terminals the two are sent as one picture.",
      ],
    },
    {
      heading: `On ${o.pdkName}`,
      text: [
        `It goes on ${p.layer.name} (GDS ${p.layer.gds.join("/")}), the top layer a project may use. Above it lie ${p.above}, and the metal fill added across the whole chip, so the art cannot be seen on the finished chip without removing layers. Tiny Tapeout's guide shows chips imaged that way.`,
        ...(p.layer.conflict ? [p.layer.conflict] : []),
      ],
    },
    { heading: "The rules it meets", text: [squareText, ...(holes ? [holes] : []), ...rules] },
  );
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
        ? "The real check runs CI precheck's own Magic and KLayout rules on the art alone, and its Magic LEF read and Special CL check where CI runs them, in a few seconds, when the art stops changing."
        : "The real check (CI precheck's own rules on the art alone) has not run: its tools image is not installed. The Apply step offers to set it up.",
      "The harden and the precheck in CI are the final judges.",
    ],
  });
  return blocks;
}

/**
 * The help view (?): the keys every step shares, then each step's settings with the letters that
 * change them, then the information and its Details (`artInfo`).
 */
export function helpLines(
  steps: readonly { step: ArtStep; rows: readonly ArtRow[] }[],
  extra: readonly string[],
): string[] {
  const out = [
    "Every step: ↑↓ choose a setting, ←→ change it (shift: ten at a time), type a number on a number row, Enter goes to the next step (on an action, does it), Esc goes back, ? opens this help. Style and Place: Tab moves between the picture and the settings.",
    "Place: while the picture is active, the arrows move the art (shift: ten squares).",
    "Letters do the same as the settings they are listed beside:",
  ];
  for (const { step, rows } of steps) {
    const withKeys = rows.filter((r) => r.keys && r.keys.length > 0);
    if (withKeys.length === 0) continue;
    const name = ART_STEPS.find((x) => x.id === step)?.name ?? step;
    out.push(`${name}:`);
    for (const r of withKeys) out.push(`  ${r.label}: ${(r.keys ?? []).join(", ")}`);
  }
  out.push(...extra);
  return out;
}
