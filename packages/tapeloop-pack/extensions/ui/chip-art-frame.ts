// /chip-art's frame (ADR 0013 and ADR 0006, Amendments, 2026-12-02): one frame, identical on every
// step. Only the picture area's contents, the settings column and the two status lines change;
// nothing else moves. Pure functions of a box, so the geometry is tested at every size.
//
//   ╭─ Chip art · tt_um_x ───────────────────────────────────────── sky130A · met4 ─╮
//   │                                                                               │
//   │  ● 1 Picture  ›  ○ 2 Style  ›  ○ 3 Adjust  ›  ○ 4 Place  ›  ○ 5 Apply         │
//   │                                                                               │
//   │  ┌──────────────────────────────────┐   HEADING                               │
//   │  │                                  │   Label                       value    │
//   │  │            picture area          │   …                                    │
//   │  │                                  │   ────────────────────────────────────  │
//   │  └──────────────────────────────────┘   Help for the selected row.           │
//   │   caption                                                                     │
//   │                                                                               │
//   │  Status.                                                                      │
//   │  Advice.                                                                      │
//   │  ↑↓ choose · ←→ change · enter next · esc back · ? help                       │
//   ╰───────────────────────────────────────────────────────────────────────────────╯
//
// The settings column is COLUMN_WIDTH wide: an edge, a space, LABEL_WIDTH columns for the label and
// its value (the value right-aligned, "‹ " before it on the selected row), two columns for " ›", a
// space and an edge. So values line up whether or not their row is selected, and the selected row
// is a full-width bar. The help for the selected row is in the column's last HELP_ROWS rows, under a
// rule, and never between rows.
import { visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { MAX_PLACEHOLDER_CELLS } from "@tapeloop/shared";
import { card, fit } from "./box.ts";
import { finish, type Ink } from "./ink.ts";
import { PANEL_PAD_X, PANEL_PAD_Y, panel } from "./panel.ts";
import type { PanelSizing, Size } from "./panel-host.ts";

export const COLUMN_WIDTH = 38;
/** Label and value together, between the selected bar's edge and the arrow's slot. */
export const LABEL_WIDTH = COLUMN_WIDTH - 6;
/** The width help text wraps to. */
export const HELP_WIDTH = COLUMN_WIDTH - 2;
export const HELP_ROWS = 3;
/** Columns between the picture box and the settings column. */
export const COLUMN_GAP = 3;
/** The smallest picture area the frame is drawn with. */
export const MIN_AREA = { columns: 24, rows: 8 };
/** Card borders and the card's inner space, both sides. */
const CARD_COLS = 4;
/** Content columns around the area: the indent, the picture box's borders, the gap, the column. */
const AROUND_AREA = 1 + 2 + COLUMN_GAP + COLUMN_WIDTH;
/** Rows around the area: panel padding, card borders, blank, step bar, blank, the picture box's
 * borders, caption, blank, two status lines, keys. */
export const FRAME_ROWS = 2 * PANEL_PAD_Y + 2 + 3 + 2 + 2 + 2 + 1;
export const FRAME_COLS = 2 * PANEL_PAD_X + CARD_COLS + AROUND_AREA;

export const CHIP_ART_SIZING: PanelSizing = {
  want: () => ({
    width: MAX_PLACEHOLDER_CELLS + FRAME_COLS,
    height: MAX_PLACEHOLDER_CELLS + FRAME_ROWS,
  }),
  min: { width: MIN_AREA.columns + FRAME_COLS, height: MIN_AREA.rows + FRAME_ROWS },
};

/** Where everything is, in the panel's own cells. */
export interface ArtGeometry {
  width: number;
  height: number;
  /** The content width inside the card. */
  content: number;
  areaColumns: number;
  areaRows: number;
  /** The picture area's top-left cell. */
  areaX: number;
  areaY: number;
  /** The settings column's top-left cell (on the picture box's top border row). */
  columnX: number;
  columnY: number;
  columnRows: number;
  /** The rows of the caption, the status, the advice and the keys. */
  captionY: number;
  statusY: number;
  adviceY: number;
  keysY: number;
  stepBarY: number;
}

/** The frame in a box; undefined below the minimum. */
export function artGeometry(box: Size): ArtGeometry | undefined {
  const content = box.width - 2 * PANEL_PAD_X - CARD_COLS;
  const areaColumns = content - AROUND_AREA;
  const areaRows = box.height - FRAME_ROWS;
  if (areaColumns < MIN_AREA.columns || areaRows < MIN_AREA.rows) return undefined;
  // Card content starts after the panel padding, the border and one space.
  const x0 = PANEL_PAD_X + 2;
  const y0 = PANEL_PAD_Y + 1;
  return {
    width: box.width,
    height: box.height,
    content,
    areaColumns,
    areaRows,
    areaX: x0 + 2,
    areaY: y0 + 4,
    columnX: x0 + 1 + areaColumns + 2 + COLUMN_GAP,
    columnY: y0 + 3,
    columnRows: areaRows + 2,
    stepBarY: y0 + 1,
    captionY: y0 + 4 + areaRows + 1,
    statusY: y0 + 4 + areaRows + 3,
    adviceY: y0 + 4 + areaRows + 4,
    keysY: y0 + 4 + areaRows + 5,
  };
}

export const ART_STEP_NAMES = ["Picture", "Style", "Adjust", "Place", "Apply"] as const;

/** The step bar: every step, the current one marked; a shorter form when narrow. */
export function stepBar(at: number, width: number, ink: Ink): string {
  const ascii = ink.caps.glyphs === "ascii";
  const on = ascii ? "*" : "●";
  const off = ascii ? "o" : "○";
  const forms = [
    ART_STEP_NAMES.map((n, i) =>
      i === at ? ink.fg("accent", `${on} ${i + 1} ${n}`) : ink.fg("dim", `${off} ${i + 1} ${n}`),
    ).join(ink.fg("dim", ascii ? "  >  " : "  ›  ")),
    ART_STEP_NAMES.map((n, i) =>
      i === at ? ink.fg("accent", `${on} ${i + 1} ${n}`) : ink.fg("dim", `${off} ${i + 1} ${n}`),
    ).join(ink.fg("dim", ascii ? " > " : " › ")),
    ART_STEP_NAMES.map((n, i) =>
      i === at ? ink.fg("accent", `${on} ${n}`) : ink.fg("dim", String(i + 1)),
    ).join(ink.fg("dim", ascii ? " > " : " › ")),
  ];
  return forms.find((f) => visibleWidth(f) <= width) ?? (forms.at(-1) as string);
}

/** The longest form that fits; every form is a whole phrase, so nothing is cut with "…". */
export function fitForms(forms: readonly string[], width: number): string {
  return forms.find((f) => visibleWidth(f) <= width) ?? forms.at(-1) ?? "";
}

/** A row of the settings column. */
export interface ColumnRow {
  id: string;
  kind: "setting" | "action" | "blank" | "note";
  label: string;
  /** The value's forms, longest first: the longest that fits beside the label is shown. */
  value?: readonly string[];
  /** A second value, on an aligned line of its own under the first (a size in µm). */
  second?: string;
  /** Can be changed with ←→ (the arrows show around its value when selected and active). */
  changeable?: boolean;
  /** Shown dimmed, still selectable (an action that cannot run now). */
  dimmed?: boolean;
  /** Being typed: the text and the cursor. */
  editing?: { text: string; error?: string };
  /** Not a stop for ↑↓ (a second line, a note). */
  passive?: boolean;
}

/** Splits text into lines of `width`, breaking long paths only at a slash. */
export function wrapAtSlash(text: string, width: number): string[] {
  const words = text.split(" ");
  const pieces: string[] = [];
  for (const w of words) {
    if (visibleWidth(w) <= width || !w.includes("/")) {
      pieces.push(w);
      continue;
    }
    // A path wider than the line: break after a slash, as late as fits.
    let rest = w;
    while (visibleWidth(rest) > width) {
      const cut = rest.lastIndexOf("/", width - 1);
      if (cut <= 0) break;
      pieces.push(`${rest.slice(0, cut + 1)}\u0000`);
      rest = rest.slice(cut + 1);
    }
    pieces.push(rest);
  }
  const lines: string[] = [];
  let cur = "";
  for (const p of pieces) {
    const glued = p.endsWith("\u0000");
    const word = glued ? p.slice(0, -1) : p;
    const joinWith = cur === "" || cur.endsWith("/") ? "" : " ";
    if (cur !== "" && visibleWidth(cur + joinWith + word) > width) {
      lines.push(cur);
      cur = word;
    } else cur = cur + joinWith + word;
    if (glued) {
      lines.push(cur);
      cur = "";
    }
  }
  if (cur !== "") lines.push(cur);
  return lines.flatMap((l) => (visibleWidth(l) <= width ? [l] : wrapTextWithAnsi(l, width)));
}

/** One column line of label and value: exactly COLUMN_WIDTH columns. */
function columnLine(
  r: ColumnRow,
  selected: boolean,
  active: boolean,
  ink: Ink,
): { lines: string[] } {
  const ascii = ink.caps.glyphs === "ascii";
  const bar = selected && active;
  const arrows = bar && r.changeable && !r.editing && !r.dimmed;
  const [lt, rt] = arrows ? (ascii ? ["< ", " >"] : ["‹ ", " ›"]) : ["", "  "];
  const labelColour = r.dimmed ? "dim" : bar ? "accent" : r.kind === "action" ? "text" : "muted";
  const valueColour = r.dimmed ? "dim" : bar ? "accent" : "text";
  let valueText = "";
  if (r.editing) valueText = `${r.editing.text}${ascii ? "_" : "▏"}`;
  else if (r.value && r.value.length > 0) {
    const room = LABEL_WIDTH - visibleWidth(r.label) - 1 - visibleWidth(lt);
    valueText = fitForms(r.value, room);
    if (visibleWidth(valueText) > room) valueText = "";
  }
  const lines: string[] = [];
  const make = (label: string, value: string, l: string, rr: string, first: boolean) => {
    const pad = Math.max(
      0,
      LABEL_WIDTH - visibleWidth(label) - visibleWidth(l) - visibleWidth(value),
    );
    const body =
      ink.fg(labelColour, label) +
      " ".repeat(pad) +
      (l ? ink.fg("accent", l) : "") +
      ink.fg(valueColour, value) +
      (rr.trim() ? ink.fg("accent", rr) : rr);
    const edgeL = bar && first ? ink.fg("accent", ascii ? "[" : "▌") : " ";
    const edgeR = bar && first ? ink.fg("accent", ascii ? "]" : "▐") : " ";
    const text = `${edgeL} ${body} ${edgeR}`;
    return bar && first ? (ink.bar ? ink.bar(text) : text) : text;
  };
  lines.push(make(r.label, valueText, lt, rt, true));
  // A value too long beside its label: on its own aligned line, as is the second value.
  if (!r.editing && r.value && r.value.length > 0 && valueText === "")
    lines.push(make("", fitForms(r.value, LABEL_WIDTH), "", "  ", false));
  if (r.second) lines.push(make("", r.second, "", "  ", false));
  if (r.editing?.error)
    for (const l of wrapAtSlash(r.editing.error, LABEL_WIDTH))
      lines.push(
        `  ${ink.fg("error", l)}${" ".repeat(Math.max(0, COLUMN_WIDTH - 2 - visibleWidth(l)))}`,
      );
  return { lines };
}

/**
 * The settings column, exactly `height` rows of COLUMN_WIDTH: the heading, the rows (scrolled with
 * "↑ N more" / "↓ N more" so the selected one is in view), then the rule and the help in the last
 * HELP_ROWS rows.
 */
export function columnLines(o: {
  heading: string;
  rows: readonly ColumnRow[];
  cursor: number;
  active: boolean;
  help: readonly string[];
  helpColour?: "text" | "muted" | "warning" | "error";
  height: number;
  ink: Ink;
}): string[] {
  const { ink } = o;
  const W = COLUMN_WIDTH;
  const out: string[] = [];
  const pad = (s: string) => fit(s, W);
  out.push(pad(`  ${ink.fg(o.active ? "accent" : "muted", o.heading)}`));
  const listRoom = Math.max(1, o.height - 1 - (HELP_ROWS + 1));
  const lines: string[] = [];
  let focus: [number, number] = [0, 0];
  o.rows.forEach((r, i) => {
    const start = lines.length;
    if (r.kind === "blank") lines.push(" ".repeat(W));
    else if (r.kind === "note")
      for (const l of wrapAtSlash(r.label, LABEL_WIDTH)) lines.push(pad(`  ${ink.fg("dim", l)}`));
    else lines.push(...columnLine(r, i === o.cursor, o.active, ink).lines.map(pad));
    if (i === o.cursor) focus = [start, lines.length - 1];
  });
  if (lines.length <= listRoom) {
    out.push(...lines);
    while (out.length < 1 + listRoom) out.push(" ".repeat(W));
  } else {
    const view = Math.max(1, listRoom - 2);
    let top = Math.max(0, Math.min(focus[0] - 1, lines.length - view));
    if (focus[1] >= top + view) top = focus[1] - view + 1;
    out.push(pad(`  ${ink.fg("dim", top > 0 ? `↑ ${top} more` : "")}`));
    out.push(...lines.slice(top, top + view));
    const below = lines.length - top - view;
    out.push(pad(`  ${ink.fg("dim", below > 0 ? `↓ ${below} more` : "")}`));
  }
  const ascii = ink.caps.glyphs === "ascii";
  out.push(pad(` ${ink.fg("dim", (ascii ? "-" : "─").repeat(W - 2))}`));
  const help = o.help.flatMap((t) => wrapAtSlash(t, HELP_WIDTH)).slice(0, HELP_ROWS);
  for (let i = 0; i < HELP_ROWS; i++)
    out.push(pad(help[i] ? `  ${ink.fg(o.helpColour ?? "text", help[i] as string)}` : ""));
  return finish(out.slice(0, o.height), ink);
}

/** What the frame shows: everything but the frame itself. */
export interface FrameContent {
  title: string;
  /** The title's right side: the PDK and the layer, nothing else. */
  hint: string;
  step: number;
  /** Exactly areaRows rows of areaColumns columns (placeholder cells or text). */
  area: readonly string[];
  /** The picture takes keys now (Tab): its border is bright. */
  areaActive: boolean;
  /** Exactly columnRows rows of COLUMN_WIDTH. */
  column: readonly string[];
  caption: string;
  status: string;
  advice: string;
  keys: string;
}

/** The panel's rows: the frame with its content, exactly the geometry's size. */
export function frameRows(g: ArtGeometry, c: FrameContent, ink: Ink): string[] {
  const ascii = ink.caps.glyphs === "ascii";
  const b = ascii
    ? { tl: "+", tr: "+", bl: "+", br: "+", h: "-", v: "|" }
    : { tl: "┌", tr: "┐", bl: "└", br: "┘", h: "─", v: "│" };
  const border = (s: string) => ink.fg(c.areaActive ? "accent" : "dim", s);
  const A = g.areaColumns;
  const gap = " ".repeat(COLUMN_GAP);
  const right = g.content - AROUND_AREA - A;
  const tail = " ".repeat(Math.max(0, right));
  const col = (i: number) => c.column[i] ?? " ".repeat(COLUMN_WIDTH);
  const one = (s: string) => finish([s], ink)[0] ?? "";
  const rows: string[] = [
    "",
    ` ${stepBar(c.step, g.content - 1, ink)}`,
    "",
    ` ${one(border(b.tl + b.h.repeat(A) + b.tr))}${gap}${col(0)}${tail}`,
  ];
  for (let r = 0; r < g.areaRows; r++) {
    // Placeholder rows go in as they are: finish() would replace their characters.
    const cell = c.area[r] ?? " ".repeat(A);
    rows.push(` ${one(border(b.v))}${cell}${one(border(b.v))}${gap}${col(r + 1)}${tail}`);
  }
  rows.push(` ${one(border(b.bl + b.h.repeat(A) + b.br))}${gap}${col(g.areaRows + 1)}${tail}`);
  rows.push(one(`  ${fit(c.caption, A)}`));
  rows.push("");
  rows.push(one(` ${c.status}`));
  rows.push(one(` ${c.advice}`));
  rows.push(one(` ${c.keys}`));
  const boxed = card(ink, g.width - 2 * PANEL_PAD_X, c.title, c.hint, rows);
  return panel({ width: g.width, maxRows: g.height, fill: ink.fill }, () => boxed);
}
