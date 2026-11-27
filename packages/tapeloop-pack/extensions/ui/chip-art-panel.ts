// /chip-art's text (ADR 0013): the rows under the picture, each step's keys, the forms and views
// that take the drawing area's place, and the information view. Pure functions of the panel's
// state, so they are tested without a terminal. The picture itself is /view-chip's (chip-view.ts).

import { visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import {
  type ArtCheckResult,
  type ArtPdk,
  type ArtShapes,
  type ArtStatus,
  type Conversion,
  type FitMode,
  maxSquare,
  minSquare,
  type Placement,
} from "@tapeloop/shared";
import { fit } from "./box.ts";
import { FRAME_COLS, FRAME_ROWS, MIN_AREA } from "./chip-panel.ts";
import type { Ink } from "./ink.ts";
import type { PanelSizing } from "./panel-host.ts";

/** Rows /chip-art adds under the drawing area: the values, the status and the real check. */
export const ART_ROWS = 3;

export const CHIP_ART_SIZING: PanelSizing = {
  want: () => ({ width: 200 + FRAME_COLS, height: 200 + FRAME_ROWS + ART_ROWS + 2 }),
  min: {
    width: MIN_AREA.columns + FRAME_COLS + 10,
    height: MIN_AREA.rows + FRAME_ROWS + ART_ROWS + 2,
  },
};

export type ArtStep =
  | "picture"
  | "keep"
  | "convert"
  | "place"
  | "exact"
  | "review"
  | "export"
  | "message";

const µm = (nm: number) => (nm / 1000).toFixed(2);

export function angleWords(angle: number): string {
  if (angle === 0) return "0°";
  return `${Math.abs(angle)}° ${angle > 0 ? "clockwise" : "anticlockwise"}`;
}

/** The values row: where the art is and how big, its angle and its metal. */
export function valuesRow(s: ArtShapes, p: Placement): string {
  return `x ${µm(s.box.x0)} y ${µm(s.box.y0)} µm · ${µm(s.box.x1 - s.box.x0)} × ${µm(s.box.y1 - s.box.y0)} µm · ${s.columns} × ${s.rows} squares of ${s.squareNm / 1000} µm · ${angleWords(p.angle)} · ${Math.round((100 * s.metal) / Math.max(1, s.columns * s.rows))}% metal`;
}

/** The conversion row: cut-off, swap, dithering and square size. */
export function conversionRow(c: Conversion, pdk: ArtPdk): string {
  const min = minSquare(pdk).size;
  const max = maxSquare(pdk);
  const limit =
    c.square <= min
      ? " (the smallest the rules allow)"
      : c.square >= max - 1e-9
        ? " (the largest the rules leave room for)"
        : "";
  return `cut-off ${c.threshold} · ${c.invert ? "light is metal" : "dark is metal"} · dithering ${c.dither ? "on" : "off"} · squares ${c.square} µm${limit}`;
}

export function statusRow(st: ArtStatus, fit: FitMode, ink: Ink): string {
  const colour = st.legal
    ? st.state === "cleared"
      ? "accent"
      : "success"
    : st.state === "unknown"
      ? "warning"
      : "error";
  const mode =
    fit === "gap" ? "fitted to the largest unbroken gap" : "fitted to the whole free space";
  return ink.fg(colour, `${st.line}${st.legal ? ` (${mode})` : ""}`);
}

/** The real check's row. */
export function checkRow(
  c: {
    state: "absent" | "pdk" | "idle" | "running" | "done" | "stale";
    result?: ArtCheckResult;
    why?: string;
  },
  ink: Ink,
): string {
  if (c.state === "absent")
    return ink.fg(
      "warning",
      `Real check not run: ${c.why ?? "the precheck tools image is not installed"}. The instant check ran; the harden and CI are the judges.`,
    );
  if (c.state === "pdk")
    return ink.fg(
      "warning",
      `Real check not run: ${c.why ?? "the PDK at precheck's version is not installed"}.`,
    );
  if (c.state === "running")
    return ink.fg("dim", "Real check running: precheck's own rules on the art alone…");
  if (c.state === "idle" || c.state === "stale" || !c.result)
    return ink.fg("dim", "Real check: runs when the art stops changing.");
  if (!c.result.ran) return ink.fg("warning", c.result.line);
  return ink.fg(c.result.clean ? "success" : "error", c.result.line);
}

const PLACE_KEYS = [
  "←↑↓→ move (shift ×10) · [ ] size ({ } ×10) · , . turn (< > 15°) · p fit · r reset · e exact · tab pan · enter apply · c convert · x remove · +/- zoom · l layers · i info · s save · q close",
  "←↑↓→ move · [ ] size · , . turn · p fit · r reset · e exact · tab pan · enter apply · c convert · +/- zoom · i info · q close",
  "←↑↓→ [ ] , . p r e tab enter c +- i q close",
  "arrows [ ] , . p e enter q close",
];

export function artKeys(
  step: ArtStep,
  opts: { panning: boolean; applied: boolean; pictures: boolean },
): string[] {
  switch (step) {
    case "picture":
      return [
        `enter open · ${opts.applied ? "x remove the art · " : ""}F1 info · esc close`,
        "enter open · F1 info · esc close",
        "enter · esc close",
      ];
    case "keep":
      return ["y keep a copy · n don't · esc back", "y keep · n don't · esc back"];
    case "convert":
      return [
        "←→ cut-off (shift ×10) · n swap · d dither · [ ] squares · enter place · esc back · +/- zoom · l layers · i info · s save · q close",
        "←→ cut-off · n swap · d dither · [ ] squares · enter place · esc back · i info · q close",
        "←→ n d [ ] enter esc i q close",
      ];
    case "place":
      if (opts.panning)
        return [
          "←↑↓→ pan · tab move the art again · +/- zoom · f fit view · l layers · i info · s save · q close",
          "←↑↓→ pan · tab move the art · +/- zoom · q close",
        ];
      return opts.applied ? PLACE_KEYS : PLACE_KEYS.map((k) => k.replace(" · x remove", ""));
    case "exact":
      return ["tab next field · enter set · esc cancel", "tab next · enter set · esc cancel"];
    case "review":
      return [
        "↑↓ scroll · enter write these changes · esc back",
        "↑↓ scroll · enter write · esc back",
      ];
    case "export":
      return ["enter run the export · esc not now", "enter export · esc not now"];
    default:
      return ["enter or esc continue", "esc continue"];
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

/** The information view (i, F1): what silicon art is, this PDK's layer and rules, the judges. */
export function artInfo(o: {
  pdk: ArtPdk;
  pdkName: string;
  kind: "digital" | "analog";
  checkImage: boolean;
}): { heading: string; text: string[] }[] {
  const p = o.pdk;
  const min = minSquare(p);
  const rules = p.rules
    .filter((r) => r.kind !== "angle")
    .map((r) => `${r.id}: ${r.words}${r.precheck ? "" : " (not in CI's precheck)"}.`);
  const blocks: { heading: string; text: string[] }[] = [
    {
      heading: "Silicon art",
      text: [
        "A picture made of metal on the chip: TapeLoop turns your image into squares, places them in your tile, and writes the files the chip is built from. It is decoration, with no connection to your design.",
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
      text: [
        `Every square is at least ${min.size} µm, the smallest these rules allow on their own (${min.from.map((r) => r.id).join(", ")}). No two squares touch only at a corner, every shape is a rectangle, and runs of squares are merged.`,
        ...rules,
      ],
    },
  ];
  if (o.kind === "digital")
    blocks.push({
      heading: "How TapeLoop places it",
      text: [
        "Tiny Tapeout's guide adds art as a block macro. On designs with logic that failed the harden when TapeLoop tried it on all three digital templates: power lines ran through the art and shorted, or rows of cells were cut off from power. So TapeLoop's art is a cover macro with obstructions on its own layer, the picture is cleared where power lines pass, and an empty module lets the gate-level test run (ADR 0013).",
        "Logic can still be placed under the art: it uses only the top layer, and the router keeps out of it.",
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
        : "The real check (CI precheck's own rules on the art alone) has not run: its tools image is not installed.",
      "The harden and the precheck in CI are the final judges.",
    ],
  });
  return blocks;
}
