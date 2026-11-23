/**
 * Small readers for the layout files an analog project submits: GDSII (gds/<top>.gds), LEF
 * (lef/<top>.lef), the DEF pin templates in tt-support-tools (tech/<pdk>/def/analog/), and KLayout
 * layer property files (.lyp) from the PDK. They read only what tt_analog_check needs.
 */

/** A rectangle in microns: x1 < x2, y1 < y2. */
export interface Rect {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface GdsCell {
  name: string;
  /** Names of the cells this one places (SREF and AREF). */
  refs: string[];
  /** Shapes per "layer/datatype": count of boundaries, paths and boxes. */
  layers: Record<string, number>;
  /** Text labels with their layer/datatype. */
  texts: { text: string; layer: string }[];
}

export interface GdsLibrary {
  /** Database units in metres, for example 1e-9. */
  dbuMeters: number;
  cells: Map<string, GdsCell>;
  /** Cells no other cell places. */
  tops: string[];
}

const R = {
  BGNSTR: 0x05,
  STRNAME: 0x06,
  ENDSTR: 0x07,
  BOUNDARY: 0x08,
  PATH: 0x09,
  SREF: 0x0a,
  AREF: 0x0b,
  TEXT: 0x0c,
  LAYER: 0x0d,
  DATATYPE: 0x0e,
  XY: 0x10,
  ENDEL: 0x11,
  SNAME: 0x12,
  TEXTTYPE: 0x16,
  STRING: 0x19,
  UNITS: 0x03,
  BOX: 0x2d,
  BOXTYPE: 0x2e,
} as const;

function real8(buf: Buffer, off: number): number {
  // GDSII 8-byte excess-64 real.
  const b0 = buf[off] as number;
  const sign = b0 & 0x80 ? -1 : 1;
  const exp = (b0 & 0x7f) - 64;
  let mant = 0;
  for (let i = 1; i < 8; i++) mant = mant * 256 + (buf[off + i] as number);
  return sign * (mant / 2 ** 56) * 16 ** exp;
}

function ascii(buf: Buffer, off: number, len: number): string {
  return buf.toString("latin1", off, off + len).replace(/\0+$/, "");
}

/** Reads a GDSII stream. Throws on a malformed record. */
export function parseGds(buf: Buffer): GdsLibrary {
  const cells = new Map<string, GdsCell>();
  let cell: GdsCell | undefined;
  let element: number | undefined;
  let layer = -1;
  let dtype = 0;
  let text = "";
  let dbuMeters = 1e-9;
  let off = 0;
  while (off + 4 <= buf.length) {
    const len = buf.readUInt16BE(off);
    const type = buf[off + 2] as number;
    if (len < 4 || off + len > buf.length) throw new Error(`GDS: bad record at byte ${off}`);
    const data = off + 4;
    const dlen = len - 4;
    switch (type) {
      case R.UNITS:
        if (dlen >= 16) dbuMeters = real8(buf, data + 8);
        break;
      case R.BGNSTR:
        cell = { name: "", refs: [], layers: {}, texts: [] };
        break;
      case R.STRNAME:
        if (cell) {
          cell.name = ascii(buf, data, dlen);
          cells.set(cell.name, cell);
        }
        break;
      case R.ENDSTR:
        cell = undefined;
        break;
      case R.BOUNDARY:
      case R.PATH:
      case R.BOX:
      case R.TEXT:
      case R.SREF:
      case R.AREF:
        element = type;
        layer = -1;
        dtype = 0;
        text = "";
        break;
      case R.LAYER:
        layer = buf.readInt16BE(data);
        break;
      case R.DATATYPE:
      case R.TEXTTYPE:
      case R.BOXTYPE:
        dtype = buf.readInt16BE(data);
        break;
      case R.SNAME:
        if (cell) cell.refs.push(ascii(buf, data, dlen));
        break;
      case R.STRING:
        text = ascii(buf, data, dlen);
        break;
      case R.ENDEL:
        if (cell && element !== undefined && layer >= 0) {
          const key = `${layer}/${dtype}`;
          if (element === R.TEXT) cell.texts.push({ text, layer: key });
          else if (element !== R.SREF && element !== R.AREF)
            cell.layers[key] = (cell.layers[key] ?? 0) + 1;
        }
        element = undefined;
        break;
      default:
        break;
    }
    off += len;
    if (type === 0x04) break; // ENDLIB
  }
  const placed = new Set<string>();
  for (const c of cells.values()) for (const r of c.refs) placed.add(r);
  return { dbuMeters, cells, tops: [...cells.keys()].filter((n) => !placed.has(n)) };
}

/** Every layer/datatype used by a cell and everything below it, with shape counts. */
export function layersUnder(lib: GdsLibrary, top: string): Record<string, number> {
  const out: Record<string, number> = {};
  const seen = new Set<string>();
  const walk = (name: string) => {
    if (seen.has(name)) return;
    seen.add(name);
    const c = lib.cells.get(name);
    if (!c) return;
    for (const [k, n] of Object.entries(c.layers)) out[k] = (out[k] ?? 0) + n;
    for (const r of c.refs) walk(r);
  };
  walk(top);
  return out;
}

export interface LefPin {
  name: string;
  use?: string;
  /** Rectangles per layer name. */
  rects: { layer: string; rect: Rect }[];
}

export interface LefMacro {
  name: string;
  size?: { width: number; height: number };
  pins: Map<string, LefPin>;
  /** Line of `MACRO <name>`. */
  line: number;
}

/** Reads the MACROs of a LEF file: SIZE and each PIN's USE and port rectangles. */
export function parseLef(text: string): Map<string, LefMacro> {
  const macros = new Map<string, LefMacro>();
  const all = text.split(/\r?\n/);
  let macro: LefMacro | undefined;
  let pin: LefPin | undefined;
  let layer = "";
  let inPort = false;
  all.forEach((raw, i) => {
    const line = raw.replace(/#.*$/, "").trim();
    if (line === "") return;
    const tok = line.replace(/;/g, " ; ").split(/\s+/).filter(Boolean);
    const kw = tok[0];
    if (kw === "MACRO" && tok[1]) {
      macro = { name: tok[1], pins: new Map(), line: i + 1 };
      macros.set(tok[1], macro);
      return;
    }
    if (!macro) return;
    if (kw === "SIZE" && tok[2] === "BY") {
      macro.size = { width: Number(tok[1]), height: Number(tok[3]) };
    } else if (kw === "PIN" && tok[1]) {
      pin = { name: tok[1], rects: [] };
      macro.pins.set(tok[1], pin);
    } else if (kw === "USE" && pin && !inPort && tok[1]) {
      pin.use = tok[1];
    } else if (kw === "PORT") {
      inPort = true;
    } else if (kw === "LAYER" && inPort) {
      layer = tok[1] ?? "";
    } else if (kw === "RECT" && inPort && pin) {
      const n = tok
        .slice(1)
        .filter((t) => t !== ";" && t !== "MASK")
        .map(Number)
        .filter((x) => !Number.isNaN(x));
      const [a, b, c, d] = n.slice(-4) as [number, number, number, number];
      pin.rects.push({
        layer,
        rect: { x1: Math.min(a, c), y1: Math.min(b, d), x2: Math.max(a, c), y2: Math.max(b, d) },
      });
    } else if (kw === "END") {
      if (inPort && tok.length === 1) inPort = false;
      else if (pin && tok[1] === pin.name) pin = undefined;
      else if (tok[1] === macro.name) macro = undefined;
    }
  });
  return macros;
}

export interface DefPin {
  name: string;
  use?: string;
  layer?: string;
  /** Absolute rectangle in microns, after placement and orientation. */
  rect?: Rect;
}

export interface DefTemplate {
  design?: string;
  die?: Rect;
  pins: Map<string, DefPin>;
}

type Box4 = [number, number, number, number];

function orient(o: string, [x1, y1, x2, y2]: Box4): Box4 {
  // DEF orientations rotate the pin shape about the placement point.
  switch (o) {
    case "S":
      return [-x2, -y2, -x1, -y1];
    case "E":
      return [-y2, x1, -y1, x2];
    case "W":
      return [y1, -x2, y2, -x1];
    case "FN":
      return [-x2, y1, -x1, y2];
    case "FS":
      return [x1, -y2, x2, -y1];
    case "FE":
      return [y1, x1, y2, x2];
    case "FW":
      return [-y2, -x2, -y1, -x1];
    default:
      return [x1, y1, x2, y2];
  }
}

/** Reads DIEAREA and PINS from a DEF file (Tiny Tapeout's analog pin templates). */
export function parseDef(text: string): DefTemplate {
  const units = Number(/UNITS\s+DISTANCE\s+MICRONS\s+(\d+)/.exec(text)?.[1] ?? "1000");
  const out: DefTemplate = { pins: new Map() };
  const design = /^\s*DESIGN\s+(\S+)\s*;/m.exec(text)?.[1];
  if (design) out.design = design;
  const die = /DIEAREA\s*\(\s*(-?\d+)\s+(-?\d+)\s*\)\s*\(\s*(-?\d+)\s+(-?\d+)\s*\)/.exec(text);
  if (die) {
    const [a, b, c, d] = die.slice(1, 5).map((x) => Number(x) / units) as [
      number,
      number,
      number,
      number,
    ];
    out.die = { x1: a, y1: b, x2: c, y2: d };
  }
  const section = /^PINS\s+\d+\s*;([\s\S]*?)^END PINS/m.exec(text)?.[1] ?? "";
  for (const stmt of section.split(/;\s*$/m)) {
    const name = /^\s*-\s+(\S+)/.exec(stmt)?.[1];
    if (!name) continue;
    const pin: DefPin = { name };
    const use = /\+\s*USE\s+(\w+)/.exec(stmt)?.[1];
    if (use) pin.use = use;
    const lay =
      /\+\s*LAYER\s+(\S+)\s*\(\s*(-?\d+)\s+(-?\d+)\s*\)\s*\(\s*(-?\d+)\s+(-?\d+)\s*\)/.exec(stmt);
    const place = /\+\s*(?:PLACED|FIXED)\s*\(\s*(-?\d+)\s+(-?\d+)\s*\)\s*(\w+)/.exec(stmt);
    if (lay) {
      pin.layer = lay[1] as string;
      if (place) {
        const [x1, y1, x2, y2] = orient(place[3] as string, lay.slice(2, 6).map(Number) as Box4);
        const px = Number(place[1]);
        const py = Number(place[2]);
        pin.rect = {
          x1: (px + x1) / units,
          y1: (py + y1) / units,
          x2: (px + x2) / units,
          y2: (py + y2) / units,
        };
      }
    }
    out.pins.set(name, pin);
  }
  return out;
}

/** Layer/datatype for each named layer in a KLayout .lyp file ("met5.drawing" -> "72/20"). */
export function parseLyp(xml: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of xml.matchAll(/<properties>([\s\S]*?)<\/properties>/g)) {
    const body = m[1] as string;
    const name = /<name>([^<]*)<\/name>/.exec(body)?.[1]?.trim();
    const source = /<source>\s*(\d+)\/(\d+)(?:@\d+)?\s*<\/source>/.exec(body);
    if (!name || !source) continue;
    const label = name.replace(/\s*-\s*\d+\/\d+\s*$/, "").trim();
    out.set(label, `${source[1]}/${source[2]}`);
  }
  return out;
}
