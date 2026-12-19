/**
 * GDSII for silicon art (ADR 0013): a writer that gives the same bytes for the same shapes (fixed
 * dates, no timestamps), and a reader that lists a library's cells and flattens one layer through
 * cell references, for the analog template's free space and to tell whether an export holds the
 * art. Only what TapeLoop needs: BOUNDARY, BOX and PATH (with width) elements, SREF and AREF with
 * reflection, rotation and magnification; TEXT and NODE are skipped.
 */

/** A rectangle in database units. */
export interface DbuBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface GdsShape extends DbuBox {
  layer: number;
  datatype: number;
}

export interface GdsCellOut {
  name: string;
  shapes: GdsShape[];
}

export interface GdsLibraryOut {
  name: string;
  /** Micrometres per database unit (0.001: one nanometre). */
  dbu: number;
  cells: GdsCellOut[];
}

/** 2000-01-01 00:00:00, twice: the library's and each structure's dates are fixed. */
const FIXED_DATE = [2000, 1, 1, 0, 0, 0, 2000, 1, 1, 0, 0, 0];

/** GDSII's 8-byte real: excess-64, base 16, 56-bit mantissa. */
export function gdsReal(value: number): Uint8Array {
  const out = new Uint8Array(8);
  if (value === 0) return out;
  let v = Math.abs(value);
  let exp = 64;
  while (v >= 1) {
    v /= 16;
    exp++;
  }
  while (v < 1 / 16) {
    v *= 16;
    exp--;
  }
  let mant = BigInt(Math.round(v * 2 ** 56));
  if (mant >= 1n << 56n) {
    mant >>= 4n;
    exp++;
  }
  out[0] = (value < 0 ? 0x80 : 0) | exp;
  for (let i = 7; i >= 1; i--) {
    out[i] = Number(mant & 0xffn);
    mant >>= 8n;
  }
  return out;
}

export function readGdsReal(b: Uint8Array): number {
  const b0 = b[0] ?? 0;
  const sign = b0 & 0x80 ? -1 : 1;
  const exp = (b0 & 0x7f) - 64;
  let mant = 0n;
  for (let i = 1; i < 8; i++) mant = (mant << 8n) | BigInt(b[i] ?? 0);
  return (sign * Number(mant) * 16 ** exp) / 2 ** 56;
}

class Writer {
  private parts: Buffer[] = [];
  record(type: number, dataType: number, body: Uint8Array = new Uint8Array(0)): void {
    const head = Buffer.alloc(4);
    head.writeUInt16BE(4 + body.length, 0);
    head[2] = type;
    head[3] = dataType;
    this.parts.push(head, Buffer.from(body));
  }
  int2(type: number, values: number[]): void {
    const b = Buffer.alloc(values.length * 2);
    values.forEach((v, i) => {
      b.writeInt16BE(v, i * 2);
    });
    this.record(type, 0x02, b);
  }
  int4(type: number, values: number[]): void {
    const b = Buffer.alloc(values.length * 4);
    values.forEach((v, i) => {
      b.writeInt32BE(v, i * 4);
    });
    this.record(type, 0x03, b);
  }
  str(type: number, s: string): void {
    const bytes = Buffer.from(s, "latin1");
    const padded = Buffer.alloc(bytes.length + (bytes.length % 2));
    bytes.copy(padded);
    this.record(type, 0x06, padded);
  }
  done(): Buffer {
    return Buffer.concat(this.parts);
  }
}

/** Shapes in a fixed order, so the same set gives the same bytes whatever order it came in. */
function sorted(shapes: readonly GdsShape[]): GdsShape[] {
  return [...shapes].sort(
    (a, b) =>
      a.layer - b.layer ||
      a.datatype - b.datatype ||
      a.y0 - b.y0 ||
      a.x0 - b.x0 ||
      a.y1 - b.y1 ||
      a.x1 - b.x1,
  );
}

export function writeGds(lib: GdsLibraryOut): Buffer {
  const w = new Writer();
  w.int2(0x00, [600]);
  w.int2(0x01, FIXED_DATE);
  w.str(0x02, lib.name);
  const units = Buffer.concat([gdsReal(lib.dbu), gdsReal(lib.dbu * 1e-6)]);
  w.record(0x03, 0x05, units);
  for (const cell of lib.cells) {
    w.int2(0x05, FIXED_DATE);
    w.str(0x06, cell.name);
    for (const s of sorted(cell.shapes)) {
      w.record(0x08, 0x00);
      w.int2(0x0d, [s.layer]);
      w.int2(0x0e, [s.datatype]);
      w.int4(0x10, [s.x0, s.y0, s.x1, s.y0, s.x1, s.y1, s.x0, s.y1, s.x0, s.y0]);
      w.record(0x11, 0x00);
    }
    w.record(0x07, 0x00);
  }
  w.record(0x04, 0x00);
  return w.done();
}

/** A polygon in database units. */
export type Polygon = [number, number][];

interface Ref {
  name: string;
  reflect: boolean;
  angle: number;
  mag: number;
  origin: [number, number];
  /** AREF: columns, rows and the two displacement vectors. */
  array?: { cols: number; rows: number; col: [number, number]; row: [number, number] };
}

interface CellIn {
  name: string;
  polygons: { layer: number; datatype: number; points: Polygon }[];
  refs: Ref[];
}

export interface GdsLibraryIn {
  name: string;
  /** User units per database unit. */
  dbu: number;
  /** Nanometres per database unit (from the metres the library states). */
  nmPerDbu: number;
  cells: Map<string, CellIn>;
}

function pathPolygon(points: Polygon, width: number, extend: number): Polygon[] {
  // Each Manhattan segment as a rectangle; a non-Manhattan one by its bounding box widened.
  const out: Polygon[] = [];
  const h = width / 2;
  for (let i = 0; i + 1 < points.length; i++) {
    const [ax, ay] = points[i] as [number, number];
    const [bx, by] = points[i + 1] as [number, number];
    const ex0 = i === 0 ? extend : h;
    const ex1 = i + 2 === points.length ? extend : h;
    let x0: number;
    let y0: number;
    let x1: number;
    let y1: number;
    if (ay === by) {
      x0 = Math.min(ax, bx) - (ax <= bx ? ex0 : ex1);
      x1 = Math.max(ax, bx) + (ax <= bx ? ex1 : ex0);
      y0 = ay - h;
      y1 = ay + h;
    } else if (ax === bx) {
      y0 = Math.min(ay, by) - (ay <= by ? ex0 : ex1);
      y1 = Math.max(ay, by) + (ay <= by ? ex1 : ex0);
      x0 = ax - h;
      x1 = ax + h;
    } else {
      x0 = Math.min(ax, bx) - h;
      x1 = Math.max(ax, bx) + h;
      y0 = Math.min(ay, by) - h;
      y1 = Math.max(ay, by) + h;
    }
    out.push([
      [x0, y0],
      [x1, y0],
      [x1, y1],
      [x0, y1],
    ]);
  }
  return out;
}

/** Parses a GDSII library. */
export function readGds(file: Uint8Array): GdsLibraryIn {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const cells = new Map<string, CellIn>();
  let libName = "";
  let dbu = 0.001;
  let nmPerDbu = 1;
  let cell: CellIn | undefined;
  let el:
    | {
        kind: "boundary" | "box" | "path" | "sref" | "aref" | "other";
        layer: number;
        datatype: number;
        xy: number[];
        width: number;
        pathtype: number;
        name: string;
        reflect: boolean;
        angle: number;
        mag: number;
        colrow: [number, number];
      }
    | undefined;
  const fresh = (kind: NonNullable<typeof el>["kind"]) => ({
    kind,
    layer: 0,
    datatype: 0,
    xy: [] as number[],
    width: 0,
    pathtype: 0,
    name: "",
    reflect: false,
    angle: 0,
    mag: 1,
    colrow: [1, 1] as [number, number],
  });
  const str = (b: Uint8Array) => {
    let end = b.length;
    while (end > 0 && b[end - 1] === 0) end--;
    return Buffer.from(b.subarray(0, end)).toString("latin1");
  };
  let pos = 0;
  while (pos + 4 <= file.length) {
    const len = view.getUint16(pos);
    if (len < 4 || pos + len > file.length) break;
    const type = file[pos + 2] ?? 0;
    const body = file.subarray(pos + 4, pos + len);
    const bv = new DataView(body.buffer, body.byteOffset, body.byteLength);
    const int2 = (i: number) => ((i + 1) * 2 <= body.length ? bv.getInt16(i * 2) : 0);
    switch (type) {
      case 0x02:
        libName = str(body);
        break;
      case 0x03:
        if (body.length >= 16) {
          dbu = readGdsReal(body.subarray(0, 8));
          nmPerDbu = readGdsReal(body.subarray(8, 16)) * 1e9;
        }
        break;
      case 0x06:
        cell = { name: str(body), polygons: [], refs: [] };
        cells.set(cell.name, cell);
        break;
      case 0x07:
        cell = undefined;
        break;
      case 0x08:
        el = fresh("boundary");
        break;
      case 0x2d:
        el = fresh("box");
        break;
      case 0x09:
        el = fresh("path");
        break;
      case 0x0a:
        el = fresh("sref");
        break;
      case 0x0b:
        el = fresh("aref");
        break;
      case 0x0c:
      case 0x15:
        el = fresh("other");
        break;
      case 0x0d:
        if (el && body.length >= 2) el.layer = int2(0);
        break;
      case 0x0e:
      case 0x2e:
        if (el && body.length >= 2) el.datatype = int2(0);
        break;
      case 0x0f:
        if (el && body.length >= 4) el.width = Math.abs(bv.getInt32(0));
        break;
      case 0x21:
        if (el && body.length >= 2) el.pathtype = int2(0);
        break;
      case 0x12:
        if (el) el.name = str(body);
        break;
      case 0x1a:
        if (el && body.length >= 1) el.reflect = ((body[0] ?? 0) & 0x80) !== 0;
        break;
      case 0x1b:
        if (el && body.length >= 8) el.mag = readGdsReal(body);
        break;
      case 0x1c:
        if (el && body.length >= 8) el.angle = readGdsReal(body);
        break;
      case 0x13:
        if (el && body.length >= 4) el.colrow = [int2(0), int2(1)];
        break;
      case 0x10:
        if (el) for (let i = 0; i + 4 <= body.length; i += 4) el.xy.push(bv.getInt32(i));
        break;
      case 0x11:
        if (el && cell) {
          const pts: Polygon = [];
          for (let i = 0; i + 1 < el.xy.length; i += 2)
            pts.push([el.xy[i] as number, el.xy[i + 1] as number]);
          if (el.kind === "boundary" || el.kind === "box") {
            if (pts.length > 1) {
              const [f, l] = [pts[0], pts.at(-1)];
              if (f && l && f[0] === l[0] && f[1] === l[1]) pts.pop();
            }
            cell.polygons.push({ layer: el.layer, datatype: el.datatype, points: pts });
          } else if (el.kind === "path") {
            const extend = el.pathtype === 2 ? el.width / 2 : 0;
            for (const p of pathPolygon(pts, el.width, extend))
              cell.polygons.push({ layer: el.layer, datatype: el.datatype, points: p });
          } else if (el.kind === "sref" || el.kind === "aref") {
            const origin = pts[0] ?? [0, 0];
            const ref: Ref = {
              name: el.name,
              reflect: el.reflect,
              angle: el.angle,
              mag: el.mag,
              origin: [origin[0], origin[1]],
            };
            if (el.kind === "aref" && pts.length >= 3) {
              const [cols, rows] = el.colrow;
              if (cols > 0 && rows > 0 && cols * rows <= 1_000_000) {
                const c = pts[1] as [number, number];
                const r = pts[2] as [number, number];
                ref.array = {
                  cols,
                  rows,
                  col: [(c[0] - origin[0]) / cols, (c[1] - origin[1]) / cols],
                  row: [(r[0] - origin[0]) / rows, (r[1] - origin[1]) / rows],
                };
              }
            }
            cell.refs.push(ref);
          }
        }
        el = undefined;
        break;
      default:
        break;
    }
    pos += len;
  }
  return { name: libName, dbu, nmPerDbu, cells };
}

/** The library's top cells: those no other cell references, in file order. */
export function topCells(lib: GdsLibraryIn): string[] {
  const used = new Set<string>();
  for (const c of lib.cells.values()) for (const r of c.refs) used.add(r.name);
  return [...lib.cells.keys()].filter((n) => !used.has(n));
}

type Affine = [number, number, number, number, number, number];

function compose(outer: Affine, inner: Affine): Affine {
  const [a, b, c, d, e, f] = outer;
  const [a2, b2, c2, d2, e2, f2] = inner;
  return [
    a * a2 + b * c2,
    a * b2 + b * d2,
    c * a2 + d * c2,
    c * b2 + d * d2,
    a * e2 + b * f2 + e,
    c * e2 + d * f2 + f,
  ];
}

function refTransform(r: Ref, offset: [number, number]): Affine {
  const t = (r.angle * Math.PI) / 180;
  const quarter = Math.round(r.angle / 90);
  const exact = Math.abs(r.angle - quarter * 90) < 1e-9;
  const cos = exact ? ([1, 0, -1, 0][((quarter % 4) + 4) % 4] as number) : Math.cos(t);
  const sin = exact ? ([0, 1, 0, -1][((quarter % 4) + 4) % 4] as number) : Math.sin(t);
  const m = r.mag;
  const fy = r.reflect ? -1 : 1;
  return [
    m * cos,
    -m * sin * fy,
    m * sin,
    m * cos * fy,
    r.origin[0] + offset[0],
    r.origin[1] + offset[1],
  ];
}

/** Every polygon on one layer of a cell, references flattened, in database units. */
export function flattenLayer(
  lib: GdsLibraryIn,
  top: string,
  layer: number,
  datatype: number,
  skip: (cell: string) => boolean = () => false,
): Polygon[] {
  const out: Polygon[] = [];
  const walk = (name: string, m: Affine, depth: number) => {
    const c = lib.cells.get(name);
    if (!c || depth > 64 || skip(name)) return;
    for (const p of c.polygons)
      if (p.layer === layer && p.datatype === datatype)
        out.push(
          p.points.map(([x, y]) => [
            Math.round(m[0] * x + m[1] * y + m[4]),
            Math.round(m[2] * x + m[3] * y + m[5]),
          ]),
        );
    for (const r of c.refs) {
      const cols = r.array?.cols ?? 1;
      const rows = r.array?.rows ?? 1;
      for (let i = 0; i < cols; i++)
        for (let j = 0; j < rows; j++) {
          const off: [number, number] = r.array
            ? [i * r.array.col[0] + j * r.array.row[0], i * r.array.col[1] + j * r.array.row[1]]
            : [0, 0];
          walk(r.name, compose(m, refTransform(r, off)), depth + 1);
        }
    }
  };
  walk(top, [1, 0, 0, 1, 0, 0], 0);
  return out;
}

/** A polygon's bounding box. */
export function polygonBox(p: Polygon): DbuBox {
  let x0 = Number.POSITIVE_INFINITY;
  let y0 = Number.POSITIVE_INFINITY;
  let x1 = Number.NEGATIVE_INFINITY;
  let y1 = Number.NEGATIVE_INFINITY;
  for (const [x, y] of p) {
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  }
  return { x0, y0, x1, y1 };
}
