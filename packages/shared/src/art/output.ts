/**
 * The files art is made of (ADR 0013). Each is a function of the shapes alone, so the same
 * settings write the same bytes.
 *
 * Digital (the guide's macro, with the departures ADR 0013 lists and proves):
 * - macros/<cell>.gds: the cell, its squares on the art layer from (0, 0), and a prBoundary
 *   rectangle over its whole box (the guide: "required for macro placement");
 * - macros/<cell>.lef: CLASS COVER (rows are not cut and cells can be placed under it) with an
 *   obstruction on the art layer over the art between each pair of power-stripe corridors, so the
 *   router keeps out and the power generator never cuts a stripe;
 * - test/<cell>_blackbox.v: the empty module, for the gate-level test (crossstitching01's fix).
 * Analog: mag/<cell>.mag, the squares as a Magic cell, placed in the top cell by one `use` block.
 */
import type { ArtShapes, NmBox } from "./convert.js";
import { writeGds } from "./gds.js";
import type { ArtPdk } from "./rules.js";

/** The art cell's name: the top module's, so two projects on one shuttle never share it. */
export const artCell = (top: string) => `${top}_art`;
/** The one instance's name in the design. */
export const ART_INSTANCE = "art_0";
/** Where digital art's files go (the guide's folder). */
export const MACRO_DIR = "macros";

const shift = (b: NmBox, dx: number, dy: number): NmBox => ({
  x0: b.x0 - dx,
  y0: b.y0 - dy,
  x1: b.x1 - dx,
  y1: b.y1 - dy,
});

/** The art's rectangles relative to its own box's lower-left corner. */
export function localRects(s: ArtShapes): NmBox[] {
  return s.rects.map((r) => shift(r, s.box.x0, s.box.y0));
}

export function artGds(cell: string, s: ArtShapes, p: ArtPdk, withBoundary = true): Buffer {
  const [layer, datatype] = p.layer.gds;
  const [bl, bd] = p.boundary.gds;
  const shapes = localRects(s).map((r) => ({ ...r, layer, datatype }));
  if (withBoundary)
    shapes.push({
      x0: 0,
      y0: 0,
      x1: s.box.x1 - s.box.x0,
      y1: s.box.y1 - s.box.y0,
      layer: bl,
      datatype: bd,
    });
  return writeGds({ name: "TAPELOOP_ART", dbu: 0.001, cells: [{ name: cell, shapes }] });
}

const um = (n: number) => (n / 1000).toFixed(3);

const overlaps = (a: NmBox, b: NmBox) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

/**
 * The obstructions: the art between each pair of keep-out corridors that cross its box, one
 * rectangle each, in die coordinates. A rectangle that would touch a keep-out (a corridor that does
 * not run the box's whole height) is replaced by the art's own rectangles there.
 */
export function obstructions(s: ArtShapes, keepouts: readonly NmBox[]): NmBox[] {
  // Only a corridor that runs the box's whole height divides it. A shorter keep-out (a signal pin
  // at the top edge, when the box reaches into the pin band) used to cut its columns out too,
  // leaving the art under it without an obstruction, where the router took the art layer down from
  // the pin (ADR 0013, Amendments, 2026-12-03); it is handled by the test below instead.
  const cuts = keepouts
    .filter((k) => overlaps(k, s.box) && k.y0 <= s.box.y0 && k.y1 >= s.box.y1)
    .map((k) => [Math.max(k.x0, s.box.x0), Math.min(k.x1, s.box.x1)] as const)
    .sort((a, b) => a[0] - b[0]);
  const edges: number[] = [s.box.x0];
  for (const [a, b] of cuts) {
    const last = edges.at(-1) as number;
    if (a <= last) edges[edges.length - 1] = Math.max(last, b);
    else edges.push(a, b);
  }
  edges.push(s.box.x1);
  const out: NmBox[] = [];
  for (let i = 0; i + 1 < edges.length; i += 2) {
    const x0 = edges[i] as number;
    const x1 = edges[i + 1] as number;
    const inside = s.rects.filter((r) => r.x0 < x1 && x0 < r.x1);
    if (inside.length === 0) continue;
    const bb = inside.reduce(
      (m, r) => ({
        x0: Math.min(m.x0, r.x0),
        y0: Math.min(m.y0, r.y0),
        x1: Math.max(m.x1, r.x1),
        y1: Math.max(m.y1, r.y1),
      }),
      { ...(inside[0] as NmBox) },
    );
    if (keepouts.some((k) => overlaps(k, bb))) out.push(...inside);
    else out.push(bb);
  }
  return out;
}

export function artLef(cell: string, s: ArtShapes, p: ArtPdk, keepouts: readonly NmBox[]): string {
  const w = s.box.x1 - s.box.x0;
  const h = s.box.y1 - s.box.y0;
  const obs = obstructions(s, keepouts).map((r) => shift(r, s.box.x0, s.box.y0));
  const lines = [
    `# Silicon art written by TapeLoop (ADR 0013): a cover macro, so cells can be placed under it,`,
    `# with obstructions on ${p.layer.lef} over the art, so routing keeps out and power stripes pass by.`,
    "VERSION 5.8 ;",
    'BUSBITCHARS "[]" ;',
    'DIVIDERCHAR "/" ;',
    "UNITS",
    "  DATABASE MICRONS 1000 ;",
    "END UNITS",
    "",
    `MACRO ${cell}`,
    "  CLASS COVER ;",
    `  FOREIGN ${cell} 0 0 ;`,
    "  ORIGIN 0 0 ;",
    `  SIZE ${um(w)} BY ${um(h)} ;`,
    "  SYMMETRY X Y ;",
  ];
  if (obs.length > 0) {
    lines.push("  OBS", `    LAYER ${p.layer.lef} ;`);
    for (const r of obs) lines.push(`      RECT ${um(r.x0)} ${um(r.y0)} ${um(r.x1)} ${um(r.y1)} ;`);
    lines.push("  END");
  }
  lines.push(`END ${cell}`, "", "END LIBRARY", "");
  return lines.join("\n");
}

/** The gate-level test's definition of the art module (test/<cell>_blackbox.v). */
export function blackboxVerilog(cell: string): string {
  return [
    "// Written by TapeLoop for the silicon art (ADR 0013): the gate-level netlist instantiates the",
    "// art's macro, which has no logic; this empty module lets the gate-level test elaborate it.",
    "(* blackbox *) (* keep *)",
    `module ${cell} ();`,
    "endmodule",
    "",
  ].join("\n");
}

/** A deterministic Magic timestamp from the shapes, shared by the cell and its use. */
export function magTimestamp(s: ArtShapes): number {
  let h = 2166136261;
  for (const r of s.rects)
    for (const v of [r.x0, r.y0, r.x1, r.y1]) {
      h ^= v & 0xffff;
      h = Math.imul(h, 16777619) >>> 0;
      h ^= v >>> 16;
      h = Math.imul(h, 16777619) >>> 0;
    }
  // Within Magic's range of plausible times (after 2001), never zero.
  return 1_000_000_000 + (h % 900_000_000);
}

/**
 * The art as a Magic cell (analog): `magscale 1 2`, so units are half a lambda, 5 nm in sky130A's
 * tech, the precheck grid. The layer is Magic's name for the art layer (sky130A: metal4).
 */
export function artMag(s: ArtShapes, magLayer: string, tech: string): string {
  const lines = ["magic", `tech ${tech}`, "magscale 1 2", `timestamp ${magTimestamp(s)}`];
  lines.push(`<< ${magLayer} >>`);
  for (const r of localRects(s)) lines.push(`rect ${r.x0 / 5} ${r.y0 / 5} ${r.x1 / 5} ${r.y1 / 5}`);
  lines.push("<< end >>", "");
  return lines.join("\n");
}

/** Magic's name for each PDK's art layer, in its tech file. */
export const MAG_LAYER: Record<string, string> = { sky130A: "metal4" };
