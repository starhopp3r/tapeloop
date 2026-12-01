/**
 * Kitty's graphics protocol as /view-chip uses it (ADR 0012), from the protocol's own description:
 * https://github.com/kovidgoyal/kitty/blob/a82dac6a03aae6c48fc84d7c759caf12c0c3dc25/docs/graphics-protocol.rst
 *
 * - **Detection** asks the terminal, never its name: the protocol's query action with a 1×1 test
 *   image, a feature query for Unicode placeholders, the cell and text-area sizes in pixels
 *   (`CSI 16 t`, `CSI 14 t`) and a device-attributes request (`CSI c`), which every terminal
 *   answers last. A terminal that answers the query with OK can show the picture; one that answers
 *   only the device attributes cannot.
 * - **Drawing** uses Unicode placeholders: the PNG is transmitted once with a virtual placement
 *   (`U=1`, quiet), then the picture is ordinary text, one U+10EEEE per cell, the image id in the
 *   foreground colour and the cell's row and column as combining diacritics. Text moves, clips and
 *   disappears with the panel like any other text, so nothing is left on screen when it closes.
 */

/** The placeholder character. */
export const PLACEHOLDER = "\u{10EEEE}";

/**
 * The diacritics that number placeholder rows and columns, in order (0, 1, 2, …): combining
 * characters of class 230 without decomposition in UnicodeData.txt 6.0.0, less the 19 the protocol
 * excludes. Derived from https://www.unicode.org/Public/6.0.0/ucd/UnicodeData.txt (SHA-256
 * 90b45b77…f771) with the protocol's command, and identical to the protocol's
 * gen/rowcolumn-diacritics.txt at the commit above (checked 2026-11-27).
 */
export const DIACRITICS: readonly number[] = [
  0x0305, 0x030d, 0x030e, 0x0310, 0x0312, 0x033d, 0x033e, 0x033f, 0x0346, 0x034a, 0x034b, 0x034c,
  0x0350, 0x0351, 0x0352, 0x0357, 0x035b, 0x0363, 0x0364, 0x0365, 0x0366, 0x0367, 0x0368, 0x0369,
  0x036a, 0x036b, 0x036c, 0x036d, 0x036e, 0x036f, 0x0483, 0x0484, 0x0485, 0x0486, 0x0487, 0x0592,
  0x0593, 0x0594, 0x0595, 0x0597, 0x0598, 0x0599, 0x059c, 0x059d, 0x059e, 0x059f, 0x05a0, 0x05a1,
  0x05a8, 0x05a9, 0x05ab, 0x05ac, 0x05af, 0x05c4, 0x0610, 0x0611, 0x0612, 0x0613, 0x0614, 0x0615,
  0x0616, 0x0617, 0x0657, 0x0658, 0x0659, 0x065a, 0x065b, 0x065d, 0x065e, 0x06d6, 0x06d7, 0x06d8,
  0x06d9, 0x06da, 0x06db, 0x06dc, 0x06df, 0x06e0, 0x06e1, 0x06e2, 0x06e4, 0x06e7, 0x06e8, 0x06eb,
  0x06ec, 0x0730, 0x0732, 0x0733, 0x0735, 0x0736, 0x073a, 0x073d, 0x073f, 0x0740, 0x0741, 0x0743,
  0x0745, 0x0747, 0x0749, 0x074a, 0x07eb, 0x07ec, 0x07ed, 0x07ee, 0x07ef, 0x07f0, 0x07f1, 0x07f3,
  0x0816, 0x0817, 0x0818, 0x0819, 0x081b, 0x081c, 0x081d, 0x081e, 0x081f, 0x0820, 0x0821, 0x0822,
  0x0823, 0x0825, 0x0826, 0x0827, 0x0829, 0x082a, 0x082b, 0x082c, 0x082d, 0x0951, 0x0953, 0x0954,
  0x0f82, 0x0f83, 0x0f86, 0x0f87, 0x135d, 0x135e, 0x135f, 0x17dd, 0x193a, 0x1a17, 0x1a75, 0x1a76,
  0x1a77, 0x1a78, 0x1a79, 0x1a7a, 0x1a7b, 0x1a7c, 0x1b6b, 0x1b6d, 0x1b6e, 0x1b6f, 0x1b70, 0x1b71,
  0x1b72, 0x1b73, 0x1cd0, 0x1cd1, 0x1cd2, 0x1cda, 0x1cdb, 0x1ce0, 0x1dc0, 0x1dc1, 0x1dc3, 0x1dc4,
  0x1dc5, 0x1dc6, 0x1dc7, 0x1dc8, 0x1dc9, 0x1dcb, 0x1dcc, 0x1dd1, 0x1dd2, 0x1dd3, 0x1dd4, 0x1dd5,
  0x1dd6, 0x1dd7, 0x1dd8, 0x1dd9, 0x1dda, 0x1ddb, 0x1ddc, 0x1ddd, 0x1dde, 0x1ddf, 0x1de0, 0x1de1,
  0x1de2, 0x1de3, 0x1de4, 0x1de5, 0x1de6, 0x1dfe, 0x20d0, 0x20d1, 0x20d4, 0x20d5, 0x20d6, 0x20d7,
  0x20db, 0x20dc, 0x20e1, 0x20e7, 0x20e9, 0x20f0, 0x2cef, 0x2cf0, 0x2cf1, 0x2de0, 0x2de1, 0x2de2,
  0x2de3, 0x2de4, 0x2de5, 0x2de6, 0x2de7, 0x2de8, 0x2de9, 0x2dea, 0x2deb, 0x2dec, 0x2ded, 0x2dee,
  0x2def, 0x2df0, 0x2df1, 0x2df2, 0x2df3, 0x2df4, 0x2df5, 0x2df6, 0x2df7, 0x2df8, 0x2df9, 0x2dfa,
  0x2dfb, 0x2dfc, 0x2dfd, 0x2dfe, 0x2dff, 0xa66f, 0xa67c, 0xa67d, 0xa6f0, 0xa6f1, 0xa8e0, 0xa8e1,
  0xa8e2, 0xa8e3, 0xa8e4, 0xa8e5, 0xa8e6, 0xa8e7, 0xa8e8, 0xa8e9, 0xa8ea, 0xa8eb, 0xa8ec, 0xa8ed,
  0xa8ee, 0xa8ef, 0xa8f0, 0xa8f1, 0xaab0, 0xaab2, 0xaab3, 0xaab7, 0xaab8, 0xaabe, 0xaabf, 0xaac1,
  0xfe20, 0xfe21, 0xfe22, 0xfe23, 0xfe24, 0xfe25, 0xfe26, 0x10a0f, 0x10a38, 0x1d185, 0x1d186,
  0x1d187, 0x1d188, 0x1d189, 0x1d1aa, 0x1d1ab, 0x1d1ac, 0x1d1ad, 0x1d242, 0x1d243, 0x1d244,
];

/** The most rows or columns a placeholder picture can number. */
export const MAX_PLACEHOLDER_CELLS = DIACRITICS.length;

const ESC = "\x1b";
const ST = `${ESC}\\`;

/**
 * The probe: the query action (a 1×1 RGB test image, never stored), the placeholder feature query,
 * the cell size, the text area size and the device attributes, in that order.
 */
export function probeSequence(queryId: number, featureId: number): string {
  return (
    `${ESC}_Gi=${queryId},s=1,v=1,a=q,t=d,f=24;AAAA${ST}` +
    `${ESC}_Ga=q,i=${featureId},e=T,U=1${ST}` +
    `${ESC}[16t${ESC}[14t${ESC}[c`
  );
}

/**
 * In-band resize reports (mode 2048): while it is on, the terminal sends
 * `CSI 48 ; rows ; columns ; height px ; width px t` at once and on every resize, a font size change
 * included, so the cell size is known without asking. Ghostty implements it
 * (src/terminal/size_report.zig at 19da8d4c); a terminal that does not ignores the mode.
 */
export const IN_BAND_RESIZE_ON = "\x1b[?2048h";
export const IN_BAND_RESIZE_OFF = "\x1b[?2048l";

/** Asks the cell size and the text area size again (after a resize). */
export const CELL_QUERY = "\x1b[16t\x1b[14t";

/** One reply the probe can receive. */
export type ProbeReply =
  | { kind: "graphics"; id: number; keys: Record<string, string>; message: string }
  | { kind: "cell"; widthPx: number; heightPx: number }
  | { kind: "textArea"; widthPx: number; heightPx: number }
  | { kind: "resize"; rows: number; columns: number; heightPx: number; widthPx: number }
  | { kind: "attributes" };

// biome-ignore lint/suspicious/noControlCharactersInRegex: terminal replies start with ESC.
const GRAPHICS_REPLY = /\x1b_G([^;\x1b]*);([^\x1b]*)\x1b\\/g;
// biome-ignore lint/suspicious/noControlCharactersInRegex: terminal replies start with ESC.
const SIZE_REPLY = /\x1b\[([46]);(\d+);(\d+)t/g;
// biome-ignore lint/suspicious/noControlCharactersInRegex: terminal replies start with ESC.
const RESIZE_REPORT = /\x1b\[48;(\d+);(\d+);(\d+);(\d+)t/g;
// biome-ignore lint/suspicious/noControlCharactersInRegex: terminal replies start with ESC.
const ATTRIBUTES_REPLY = /\x1b\[\?[\d;]*c/g;

/** The probe replies in a piece of terminal input, in order. */
export function parseReplies(data: string): ProbeReply[] {
  const found: { at: number; reply: ProbeReply }[] = [];
  for (const m of data.matchAll(GRAPHICS_REPLY)) {
    const keys: Record<string, string> = {};
    for (const kv of (m[1] ?? "").split(",")) {
      const [k, v] = kv.split("=");
      if (k) keys[k] = v ?? "";
    }
    const id = Number(keys.i);
    if (Number.isInteger(id))
      found.push({ at: m.index, reply: { kind: "graphics", id, keys, message: m[2] ?? "" } });
  }
  for (const m of data.matchAll(SIZE_REPLY)) {
    const heightPx = Number(m[2]);
    const widthPx = Number(m[3]);
    if (heightPx > 0 && widthPx > 0)
      found.push({
        at: m.index,
        reply: { kind: m[1] === "6" ? "cell" : "textArea", widthPx, heightPx },
      });
  }
  for (const m of data.matchAll(RESIZE_REPORT)) {
    const [rows, columns, heightPx, widthPx] = [m[1], m[2], m[3], m[4]].map(Number) as [
      number,
      number,
      number,
      number,
    ];
    if (rows > 0 && columns > 0)
      found.push({ at: m.index, reply: { kind: "resize", rows, columns, heightPx, widthPx } });
  }
  for (const m of data.matchAll(ATTRIBUTES_REPLY))
    found.push({ at: m.index, reply: { kind: "attributes" } });
  return found.sort((a, b) => a.at - b.at).map((f) => f.reply);
}

/** What the probe learned. */
export interface GraphicsSupport {
  /** The terminal answered the query with OK. */
  graphics: boolean;
  /**
   * Unicode placeholders: true when the feature query listed `U=1`, false when it answered without
   * it, undefined when the terminal does not answer feature queries.
   */
  placeholders: boolean | undefined;
  /** The terminal's answer when it was not OK, for the panel's information. */
  error?: string;
  /** The cell size the terminal reported, or the text area divided by the grid. */
  cell?: { widthPx: number; heightPx: number; source: "cell" | "textArea" };
  /** The device attributes arrived, so the terminal has answered everything it will. */
  complete: boolean;
}

/** Folds the replies into what the probe learned. */
export function supportFrom(
  replies: readonly ProbeReply[],
  ids: { query: number; feature: number },
  grid: { columns: number; rows: number },
): GraphicsSupport {
  const out: GraphicsSupport = { graphics: false, placeholders: undefined, complete: false };
  let textArea: { widthPx: number; heightPx: number } | undefined;
  for (const r of replies) {
    if (r.kind === "graphics" && r.id === ids.query) {
      out.graphics = r.message === "OK";
      if (!out.graphics) out.error = r.message;
    } else if (r.kind === "graphics" && r.id === ids.feature) {
      if ("e" in r.keys) out.placeholders = r.keys.U === "1";
    } else if (r.kind === "cell") {
      out.cell = { widthPx: r.widthPx, heightPx: r.heightPx, source: "cell" };
    } else if (r.kind === "textArea") {
      textArea = r;
    } else if (r.kind === "attributes") {
      out.complete = true;
    }
  }
  if (!out.cell && textArea && grid.columns > 0 && grid.rows > 0) {
    out.cell = {
      widthPx: textArea.widthPx / grid.columns,
      heightPx: textArea.heightPx / grid.rows,
      source: "textArea",
    };
  }
  return out;
}

/** A cell's size from an in-band resize report, or undefined when it has no pixel size. */
export function cellFromResize(r: {
  rows: number;
  columns: number;
  heightPx: number;
  widthPx: number;
}): { widthPx: number; heightPx: number } | undefined {
  if (!(r.widthPx > 0 && r.heightPx > 0 && r.columns > 0 && r.rows > 0)) return undefined;
  return { widthPx: r.widthPx / r.columns, heightPx: r.heightPx / r.rows };
}

/** Whether the picture can be shown: the query answered OK and placeholders are not refused. */
export function canShow(s: GraphicsSupport): boolean {
  return s.graphics && s.placeholders !== false;
}

/**
 * Transmits a PNG and creates its virtual placement of `columns × rows` cells, quietly (`q=2`), in
 * chunks of 4096 base64 characters as the protocol requires.
 */
export function transmitPng(
  base64: string,
  id: number,
  columns: number,
  rows: number,
  placement?: number,
): string {
  const p = placement !== undefined ? `,p=${placement}` : "";
  return chunked(`a=T,f=100,t=d,U=1,q=2,i=${id}${p},c=${columns},r=${rows}`, base64);
}

/** Transmits a PNG without placing it (the art layer, placed by `placeRelative`). */
export function transmitOnly(base64: string, id: number): string {
  return chunked(`a=t,f=100,t=d,q=2,i=${id}`, base64);
}

function chunked(head: string, base64: string): string {
  const size = 4096;
  if (base64.length <= size) return `${ESC}_G${head};${base64}${ST}`;
  const parts: string[] = [];
  for (let at = 0; at < base64.length; at += size) {
    const chunk = base64.slice(at, at + size);
    const more = at + size < base64.length ? 1 : 0;
    parts.push(
      at === 0 ? `${ESC}_G${head},m=1;${chunk}${ST}` : `${ESC}_Gm=${more},q=2;${chunk}${ST}`,
    );
  }
  return parts.join("");
}

/**
 * Places a transmitted image relative to another image's placement (Kitty's relative placements,
 * ADR 0012, Amendments, 2026-12-02): `parent`'s virtual placement, drawn as placeholder cells, is
 * the anchor (its top-left cell); `columns`/`rows` are whole cells from it and `x`/`y` pixels within
 * that cell, so the image lands on the exact pixel. `source` crops the image (pixels) so it never
 * reaches outside the drawing area. Above the placeholder pictures (z 1). Re-sending it with the same
 * ids moves the placement: no image data is sent again.
 */
export function placeRelative(o: {
  id: number;
  placement: number;
  parent: number;
  parentPlacement: number;
  columns: number;
  rows: number;
  x: number;
  y: number;
  source?: { x: number; y: number; width: number; height: number };
  quiet?: boolean;
}): string {
  const src = o.source
    ? `,x=${o.source.x},y=${o.source.y},w=${o.source.width},h=${o.source.height}`
    : "";
  return `${ESC}_Ga=p,i=${o.id},p=${o.placement},P=${o.parent},Q=${o.parentPlacement},H=${o.columns},V=${o.rows},X=${o.x},Y=${o.y}${src},z=1,C=1,q=${o.quiet === false ? 0 : 2}${ST}`;
}

/** Deletes one placement of an image, keeping its data (the art layer while it is not shown). */
export function deletePlacement(id: number, placement: number): string {
  return `${ESC}_Ga=d,d=i,i=${id},p=${placement},q=2${ST}`;
}

/**
 * Asks whether the terminal places an image relative to a virtual placement: two 1×1 transparent
 * images, the first with a virtual placement, the second placed relative to it with replies on. A
 * terminal that has relative placements answers OK for the second (Ghostty 1.4.0 does; its parent's
 * anchor is a placeholder cell, and with none on screen nothing is drawn); one that does not answers
 * an error, or nothing. Both images are deleted afterwards (`relativeProbeEnd`).
 */
export function relativeProbe(parent: number, child: number): string {
  const px = "AAAAAA=="; // one RGBA pixel, fully transparent
  return (
    `${ESC}_Ga=t,f=32,s=1,v=1,t=d,q=2,i=${parent};${px}${ST}` +
    `${ESC}_Ga=p,U=1,i=${parent},p=1,q=2${ST}` +
    `${ESC}_Ga=t,f=32,s=1,v=1,t=d,q=2,i=${child};${px}${ST}` +
    `${ESC}_Ga=p,i=${child},p=2,P=${parent},Q=1,H=0,V=0,z=1,C=1,q=0${ST}`
  );
}
export function relativeProbeEnd(parent: number, child: number): string {
  return deleteImage(child) + deleteImage(parent);
}

/** Deletes an image and frees its data. */
export function deleteImage(id: number): string {
  return `${ESC}_Ga=d,d=I,i=${id},q=2${ST}`;
}

/** The foreground colour that carries an image id (24 bits). */
export function idColour(id: number): string {
  return `${ESC}[38;2;${(id >> 16) & 255};${(id >> 8) & 255};${id & 255}m`;
}

/**
 * The picture as text: `rows` lines of `columns` placeholder cells. The first cell of each line
 * carries its row and column 0; the others carry nothing and continue the run to their left, as the
 * protocol defines ("specifying only row diacritics of the first column"; Ghostty implements it in
 * src/terminal/kitty/graphics_unicode.zig at 19da8d4c). pi-tui writes a changed line from its
 * start, so a run is never begun mid-line.
 */
export function placeholderRows(id: number, columns: number, rows: number): string[] {
  const n = MAX_PLACEHOLDER_CELLS;
  if (columns > n || rows > n)
    throw new Error(`a placeholder picture has at most ${n} rows and columns`);
  const colour = idColour(id);
  const first = String.fromCodePoint(DIACRITICS[0] as number);
  const rest = PLACEHOLDER.repeat(Math.max(0, columns - 1));
  return Array.from({ length: rows }, (_, r) => {
    const row = String.fromCodePoint(DIACRITICS[r] as number);
    return columns > 0 ? `${colour}${PLACEHOLDER}${row}${first}${rest}${ESC}[39m` : "";
  });
}

/** One row of `placeholderRows`, without making the others. */
export function placeholderRow(id: number, columns: number, row: number): string {
  if (columns <= 0) return "";
  if (columns > MAX_PLACEHOLDER_CELLS || row >= MAX_PLACEHOLDER_CELLS)
    throw new Error(`a placeholder picture has at most ${MAX_PLACEHOLDER_CELLS} rows and columns`);
  return `${idColour(id)}${PLACEHOLDER}${String.fromCodePoint(DIACRITICS[row] as number)}${String.fromCodePoint(DIACRITICS[0] as number)}${PLACEHOLDER.repeat(columns - 1)}${ESC}[39m`;
}

/** An image id in 1 … 2^24 - 1, so it fits the 24-bit foreground colour. */
export function newImageId(random: () => number = Math.random): number {
  return 1 + Math.floor(random() * (2 ** 24 - 2));
}
