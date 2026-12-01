// /chip-art's text (ADR 0013; ADR 0006 and ADR 0013, Amendments, 2026-12-01): the step bar, each
// step's list of settings (a plain label and its value), the hints, the two status lines, the key
// list (?) with every letter beside the setting it changes, and the information view with its
// Details. Pure functions of the panel's state, so they are tested without a terminal. The picture
// itself is drawn by chip-art.ts through /view-chip's panel (chip-view.ts).

import { visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import {
  type ArtPdk,
  type ArtQuality,
  type ArtShapes,
  type ArtView,
  type FreeSpace,
  largestGap,
  minSquare,
  type PictureKind,
  type PlacementStatus,
  qualityForms,
  STYLES,
  type Survival,
  squareRules,
  wholeSquare,
} from "@tapeloop/shared";
import { fit } from "./box.ts";
import { FRAME_COLS, FRAME_ROWS, MIN_AREA } from "./chip-panel.ts";
import type { Ink } from "./ink.ts";
import type { PanelSizing } from "./panel-host.ts";

/** Below this many screen pixels a square, the layout view cannot show the art's detail. */
export const SMALL_SQUARE_PX = 2;

/** The steps, in order, with what each is for (said once, the first time it is reached). */
export const ART_STEPS = [
  {
    id: "picture",
    name: "Picture",
    purpose: ["Choose the picture to put on your chip.", "Choose a picture."],
  },
  {
    id: "style",
    name: "Style",
    purpose: [
      "Choose how the picture becomes metal: all four styles, at the current size.",
      "Choose how the picture becomes metal.",
      "Choose a style.",
    ],
  },
  {
    id: "adjust",
    name: "Adjust",
    purpose: [
      "Fine-tune the chosen style: your picture on the left, its squares on the right.",
      "Fine-tune the chosen style.",
      "Fine-tune it.",
    ],
  },
  {
    id: "place",
    name: "Place",
    purpose: [
      "Put the art on your tile: the arrows move it; Enter opens its settings.",
      "Put the art on your tile.",
      "Place it.",
    ],
  },
  {
    id: "apply",
    name: "Apply",
    purpose: [
      "See what will be written, choose whether to keep a copy, then write it.",
      "See what will be written, then write it.",
      "Write it.",
    ],
  },
] as const;

export type ArtStep = (typeof ART_STEPS)[number]["id"];

/** Rows under the picture: the headline and the quality line. */
export const STATUS_ROWS = 2;
/** The settings list beside the picture: its width, and the panel width it needs. */
export const SIDE_MIN = 34;
export const SIDE_MAX = 48;
/** Below this many columns of content, the list goes under the picture. */
export const SIDE_FROM = 96;
/** Rows the list takes under the picture when there is no room beside it. */
export const LIST_BELOW = 5;

export const CHIP_ART_SIZING: PanelSizing = {
  want: () => ({ width: 240 + FRAME_COLS, height: 200 + FRAME_ROWS + STATUS_ROWS + 3 }),
  min: {
    width: MIN_AREA.columns + FRAME_COLS + 14,
    height: MIN_AREA.rows + FRAME_ROWS + STATUS_ROWS + LIST_BELOW + 3,
  },
};

/** A setting (or an action) in a step's list. */
export interface ArtRow {
  id: string;
  /** The plain label. */
  label: string;
  /** The current value, in words. */
  value?: string;
  kind: "choice" | "number" | "action" | "text" | "note";
  /** Action rows: the word Enter does ("open", "save", "write"). */
  verb?: string;
  /** Change by one step (or ten, with shift). */
  change?: (dir: -1 | 1, big: boolean) => void;
  /** A typed number; returns an error in words, or undefined when taken. */
  set?: (text: string) => string | undefined;
  /** A typed number may start with a minus sign. */
  signed?: boolean;
  act?: () => void;
  /** Why it cannot be used now. */
  disabled?: string;
  /** Letter shortcuts for this setting, with what they do, for the key list (?). */
  keys?: string[];
  /** The conversion and placement fields this row sets (the completeness test). */
  fields?: string[];
}

/** The step bar: every step, the current one marked; shorter forms when narrow. */
export function stepBar(step: ArtStep, width: number, ink: Ink): string {
  const ascii = ink.caps.glyphs === "ascii";
  const on = ascii ? "*" : "●";
  const off = ascii ? "o" : "○";
  const sep = ascii ? " > " : " › ";
  const at = ART_STEPS.findIndex((s) => s.id === step);
  const forms = [
    ART_STEPS.map((s, i) =>
      i === at
        ? ink.fg("accent", `${on} ${i + 1} ${s.name}`)
        : ink.fg("dim", `${off} ${i + 1} ${s.name}`),
    ).join(ink.fg("dim", sep)),
    ART_STEPS.map((s, i) =>
      i === at ? ink.fg("accent", `${on} ${s.name}`) : ink.fg("dim", s.name),
    ).join(ink.fg("dim", sep)),
    ART_STEPS.map((s, i) =>
      i === at ? ink.fg("accent", `${on} ${s.name}`) : ink.fg("dim", String(i + 1)),
    ).join(ink.fg("dim", sep)),
    ink.fg("accent", `Step ${at + 1} of ${ART_STEPS.length}: ${ART_STEPS[at]?.name ?? ""}`),
  ];
  return forms.find((f) => visibleWidth(f) <= width) ?? (forms.at(-1) as string);
}

/** The longest form that fits; forms are whole sentences, so nothing is cut with "…". */
export function fitForms(forms: readonly string[], width: number): string {
  return forms.find((f) => visibleWidth(f) <= width) ?? forms.at(-1) ?? "";
}

/** The rows of a settings list, the chosen one marked; a row wraps rather than being cut. */
export function listLines(
  rows: readonly ArtRow[],
  cursor: number,
  active: boolean,
  width: number,
  ink: Ink,
  editing?: { id: string; text: string; error?: string | undefined },
): { lines: string[]; focus: [number, number] } {
  const ascii = ink.caps.glyphs === "ascii";
  const mark = ascii ? ">" : "›";
  const lines: string[] = [];
  let focus: [number, number] = [0, 0];
  rows.forEach((r, i) => {
    const here = i === cursor && active;
    const start = lines.length;
    if (r.kind === "note") {
      for (const l of wrapTextWithAnsi(ink.fg("dim", r.label), width)) lines.push(l);
      return;
    }
    const edit = editing && editing.id === r.id ? editing : undefined;
    let value = edit ? `${edit.text}${ascii ? "_" : "▏"}` : (r.value ?? "");
    if (r.disabled && !edit) value = r.disabled;
    const changeable = here && !edit && !r.disabled && (r.kind === "choice" || r.kind === "number");
    const [lt, rt] = changeable ? (ascii ? ["< ", " >"] : ["‹ ", " ›"]) : ["", ""];
    const colour = r.disabled ? "dim" : here ? "accent" : "text";
    const head = `${here ? ink.fg("accent", mark) : " "} ${ink.fg(colour, r.label)}`;
    const vc = r.disabled ? "dim" : here ? "accent" : "muted";
    const one = value ? `${head}  ${ink.fg(vc, `${lt}${value}${rt}`)}` : head;
    if (visibleWidth(one) <= width) lines.push(one);
    else {
      lines.push(...wrapTextWithAnsi(head, width));
      if (value) {
        // The value under its label, the arrows kept with its first and last words.
        const parts = wrapTextWithAnsi(`${lt}${value}${rt}`, Math.max(1, width - 4));
        for (const l of parts) lines.push(`    ${ink.fg(vc, l)}`);
      }
    }
    if (edit?.error)
      for (const l of wrapTextWithAnsi(ink.fg("error", edit.error), width - 4))
        lines.push(`    ${l}`);
    if (i === cursor) focus = [start, lines.length - 1];
  });
  return { lines, focus };
}

/** The list in a height: the chosen row always in view, "↑ N more" and "↓ N more" at the ends. */
export function listWindow(
  lines: readonly string[],
  focus: [number, number],
  height: number,
  width: number,
  ink: Ink,
  head: readonly string[] = [],
): string[] {
  const room = Math.max(1, height - head.length);
  const all = [...lines];
  if (all.length <= room) return [...head, ...all].map((l) => fit(l, width));
  const view = Math.max(1, room - 2);
  let top = Math.max(0, Math.min(focus[0], all.length - view));
  if (focus[1] >= top + view) top = Math.max(0, focus[1] - view + 1);
  const out = [
    ...head,
    ink.fg("dim", top > 0 ? `↑ ${top} more` : ""),
    ...all.slice(top, top + view),
    ink.fg("dim", top + view < all.length ? `↓ ${all.length - top - view} more` : ""),
  ];
  return out.map((l) => fit(l, width));
}

/**
 * The hints line's forms, longest first. It names only: choose, change, next (or what Enter does on
 * an action row), back, help and close. A bare letter never appears: shortcuts are in the key list.
 */
export function hintForms(o: {
  step: ArtStep;
  row?: ArtRow;
  overlay?: "offer" | "diff" | "removal" | "export" | "message";
  placeFocus?: "art" | "list";
  editing?: boolean;
  /** No picture yet: Esc closes from the first step. */
  first?: boolean;
}): string[] {
  const tail = (back: string) => [`${back} · ? help · q close`, `${back} · q close`, back];
  if (o.editing)
    return ["type a number · enter change · esc back", "enter change · esc back", "esc back"];
  if (o.overlay === "diff" || o.overlay === "removal") {
    const enter = o.overlay === "removal" ? "enter remove · " : "";
    return [
      `↑↓ scroll · ${enter}esc back · ? help · q close`,
      `↑↓ scroll · ${enter}esc back`,
      "esc back",
    ];
  }
  if (o.overlay) {
    const verb = o.row?.verb ?? "next";
    return [`↑↓ choose · enter ${verb} · esc back`, `enter ${verb} · esc back`, "esc back"];
  }
  if (o.step === "picture") {
    const verb = o.row?.kind === "action" ? (o.row.verb ?? "open") : "next";
    return [
      `↑↓ choose · enter ${verb} · esc close · F1 help`,
      `↑↓ choose · enter ${verb} · esc close`,
      "esc close",
    ];
  }
  if (o.step === "place" && o.placeFocus === "art")
    return [
      "←↑↓→ change position · enter next · esc back · ? help · q close",
      "←↑↓→ change position · enter next · esc back · q close",
      "←↑↓→ change position · esc back · q close",
      "esc back · q close",
    ];
  if (o.step === "style" && o.row?.kind === "action")
    return [
      `↑↓ choose · enter ${o.row.verb ?? "next"} · esc back · ? help · q close`,
      `enter ${o.row.verb ?? "next"} · esc back · q close`,
      "esc back · q close",
    ];
  if (o.step === "style")
    return [
      "←→ choose · enter next · esc back · ? help · q close",
      "←→ choose · enter next · esc back · q close",
      ...tail("esc back").slice(1),
    ];
  const r = o.row;
  const enter =
    r?.kind === "action" && !r.disabled
      ? `enter ${r.verb ?? "next"}`
      : o.step === "apply"
        ? "enter write"
        : "enter next";
  const change =
    r && (r.kind === "choice" || r.kind === "number") && !r.disabled ? "←→ change · " : "";
  return [
    `↑↓ choose · ${change}${enter} · esc back · ? help · q close`,
    `↑↓ choose · ${change}${enter} · esc back · q close`,
    `${change}${enter} · esc back · q close`,
    "esc back · q close",
  ];
}

/** The headline's forms: that the art fits and passes the checks, or the most important problem. */
export function headlineForms(o: {
  hasPicture: boolean;
  status?: PlacementStatus;
  check: {
    state: "absent" | "pdk" | "setup" | "idle" | "running" | "done" | "stale";
    result?: { ran: boolean; clean: boolean; line: string };
  };
}): { forms: string[]; level: "success" | "warning" | "error" | "muted" } {
  if (!o.hasPicture)
    return {
      forms: [
        "Choose a picture: type its path, drop the file here, or pick one from the list.",
        "Choose a picture.",
      ],
      level: "muted",
    };
  const st = o.status;
  if (st && !st.okay) {
    const line = st.line.replace(/^Not okay( yet)?: /, "");
    const cap = line.charAt(0).toUpperCase() + line.slice(1);
    const first = cap.includes(". ") ? `${cap.slice(0, cap.indexOf(". ") + 1)}` : cap;
    return {
      forms: [cap, first, "It does not fit yet: see Place."],
      level: st.level === "warning" ? "warning" : "error",
    };
  }
  const c = o.check;
  if (c.state === "done" && c.result?.ran && !c.result.clean)
    return {
      forms: [
        `The real check failed: ${c.result.line.replace(/\.$/, "")}. Change the art and it runs again.`,
        "The real check failed: change the art and it runs again.",
        "The real check failed.",
      ],
      level: "error",
    };
  if (c.state === "running")
    return {
      forms: ["Fits the free space; the real check is checking it now.", "Checking."],
      level: "warning",
    };
  if (c.state === "setup")
    return {
      forms: [
        "Fits the free space; the real check's tools are being set up.",
        "Setting up the real check.",
      ],
      level: "warning",
    };
  if (c.state === "done" && c.result?.ran && c.result.clean)
    return {
      forms: [
        "Fits and passes the checks: the instant check and the real check with precheck's own rules.",
        "Fits and passes the checks.",
      ],
      level: "success",
    };
  if (c.state === "done" && c.result && !c.result.ran)
    return {
      forms: [
        `Fits and passes the instant check. The real check did not run: ${c.result.line.replace(/\.$/, "")}.`,
        "Fits and passes the instant check.",
      ],
      level: "warning",
    };
  if (c.state === "absent" || c.state === "pdk")
    return {
      forms: [
        "Fits and passes the instant check. The real check is not set up: Apply offers it.",
        "Fits and passes the instant check.",
      ],
      level: "success",
    };
  return {
    forms: [
      "Fits and passes the instant check; the real check runs when the art stops changing.",
      "Fits and passes the instant check.",
    ],
    level: "success",
  };
}

/** The quality line in a width, in its level's colour. */
export function qualityLine(q: ArtQuality | undefined, width: number, ink: Ink): string {
  if (!q) return "";
  const colour = q.level === "good" ? "success" : q.level === "fair" ? "warning" : "error";
  return ink.fg(colour, fitForms(qualityForms(q), width));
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
        "The Style, Adjust and Apply steps draw metal dark on a light ground (Adjust can switch to bright on dark), so the squares compare directly with your picture. Enlarged, a square gets a whole number of screen pixels; shrunk, squares are averaged, so shaded art reads as tones.",
        "The Place step draws the art as TapeLoop's own bright overlay over KLayout's drawing of your layout: dimmed (the default), as drawn, or the art alone. The power lines' corridors are a thin outline with a faint tint, the free space a dashed outline. The title always says which colour is metal.",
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
        ? "The real check runs CI precheck's own Magic and KLayout rules on the art alone, in a few seconds, when the art stops changing."
        : "The real check (CI precheck's own rules on the art alone) has not run: its tools image is not installed. The Apply step offers to set it up.",
      "The harden and the precheck in CI are the final judges.",
    ],
  });
  return blocks;
}

/** The key list (?): every key, and each letter beside the setting it changes. */
export function keyList(
  steps: readonly { step: ArtStep; rows: readonly ArtRow[] }[],
  extra: readonly string[],
): string[] {
  const out = [
    "Every step: ↑↓ choose a setting · ←→ change it (shift: ten at a time) · type a number on a number row · Enter next · Esc back · ? this list · i or F1 information and Details · q close.",
    "Place: the arrows move the art until Enter opens its settings; Esc goes back to moving.",
  ];
  for (const { step, rows } of steps) {
    const withKeys = rows.filter((r) => r.keys && r.keys.length > 0);
    if (withKeys.length === 0) continue;
    const name = ART_STEPS.find((s) => s.id === step)?.name ?? step;
    out.push(`${name}:`);
    for (const r of withKeys) out.push(`  ${r.label}: ${(r.keys ?? []).join(", ")}`);
  }
  out.push(...extra);
  return out;
}
