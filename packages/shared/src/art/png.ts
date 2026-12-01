/**
 * A small PNG codec for /chip-art's quick preview (ADR 0013): while a key is held, TapeLoop draws
 * the art's squares onto the last picture KLayout rendered, then sends that. It decodes the 8-bit
 * truecolour and greyscale PNGs KLayout and the test renderer write, with or without alpha, and
 * every filter type; it encodes RGBA with no filter.
 */
import { deflateSync, inflateSync, crc32 as zlibCrc32 } from "node:zlib";

/** An RGBA picture: 4 bytes a pixel, rows top to bottom. */
export interface Rgba {
  width: number;
  height: number;
  data: Uint8Array;
}

const SIGNATURE = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Channels per colour type, for the types decoded here. */
const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 4: 2, 6: 4 };

export function decodePng(file: Uint8Array): Rgba {
  for (let i = 0; i < 8; i++) if (file[i] !== SIGNATURE[i]) throw new Error("not a PNG file");
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  let pos = 8;
  let width = 0;
  let height = 0;
  let depth = 0;
  let type = 0;
  let interlace = 0;
  const idat: Uint8Array[] = [];
  while (pos + 8 <= file.length) {
    const len = view.getUint32(pos);
    const kind = String.fromCharCode(...file.subarray(pos + 4, pos + 8));
    const body = file.subarray(pos + 8, pos + 8 + len);
    if (kind === "IHDR") {
      const h = new DataView(body.buffer, body.byteOffset, body.byteLength);
      width = h.getUint32(0);
      height = h.getUint32(4);
      depth = body[8] ?? 0;
      type = body[9] ?? 0;
      interlace = body[12] ?? 0;
    } else if (kind === "IDAT") idat.push(body);
    else if (kind === "IEND") break;
    pos += 12 + len;
  }
  const channels = CHANNELS[type];
  if (!channels || depth !== 8 || interlace !== 0)
    throw new Error(
      `unsupported PNG (colour type ${type}, depth ${depth}, interlace ${interlace})`,
    );
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const out = new Uint8Array(width * height * 4);
  let prev = new Uint8Array(stride);
  let cur = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)] ?? 0;
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let i = 0; i < stride; i++) {
      const a = i >= channels ? (cur[i - channels] ?? 0) : 0;
      const b = prev[i] ?? 0;
      const c = i >= channels ? (prev[i - channels] ?? 0) : 0;
      const x = line[i] ?? 0;
      let v: number;
      if (filter === 0) v = x;
      else if (filter === 1) v = x + a;
      else if (filter === 2) v = x + b;
      else if (filter === 3) v = x + ((a + b) >> 1);
      else {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        v = x + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
      }
      cur[i] = v & 0xff;
    }
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      const s = x * channels;
      if (channels === 1 || channels === 2) {
        const g = cur[s] ?? 0;
        out[o] = g;
        out[o + 1] = g;
        out[o + 2] = g;
        out[o + 3] = channels === 2 ? (cur[s + 1] ?? 255) : 255;
      } else {
        out[o] = cur[s] ?? 0;
        out[o + 1] = cur[s + 1] ?? 0;
        out[o + 2] = cur[s + 2] ?? 0;
        out[o + 3] = channels === 4 ? (cur[s + 3] ?? 255) : 255;
      }
    }
    [prev, cur] = [cur, prev];
  }
  return { width, height, data: out };
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes: Uint8Array): number {
  // Node's own (22.2 and later), the same checksum; the table is kept for older runtimes.
  if (typeof zlibCrc32 === "function") return zlibCrc32(bytes) >>> 0;
  let c = 0xffffffff;
  for (const b of bytes) c = (CRC_TABLE[(c ^ b) & 0xff] as number) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(kind: string, body: Uint8Array): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(body.length, 0);
  head.write(kind, 4, "latin1");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), body])));
  return Buffer.concat([head, body, crc]);
}

export interface PngOptions {
  /** zlib level (1 fastest). */
  level?: number;
  /** "rgba" (default), "rgb" (opaque pictures: a quarter smaller), or "grey" (black and white). */
  channels?: "rgba" | "rgb" | "grey";
  /** PNG filter for every row: 0 none, 1 sub (the panel's frames: smaller for the same time). */
  filter?: 0 | 1;
  /** tEXt chunks: keyword to Latin-1 text (TapeLoop's drawing sheets carry where they belong). */
  text?: Record<string, string>;
}

/** RGBA to PNG. With a number, the zlib level, RGBA and no filter, as before. */
export function encodePng(img: Rgba, options: number | PngOptions = 1): Buffer {
  const o: PngOptions = typeof options === "number" ? { level: options } : options;
  const kind = o.channels ?? "rgba";
  const ch = kind === "rgba" ? 4 : kind === "rgb" ? 3 : 1;
  const filter = o.filter ?? 0;
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(img.width, 0);
  ihdr.writeUInt32BE(img.height, 4);
  ihdr[8] = 8;
  ihdr[9] = kind === "rgba" ? 6 : kind === "rgb" ? 2 : 0;
  const stride = img.width * ch;
  const raw = Buffer.alloc((stride + 1) * img.height);
  const d = img.data;
  for (let y = 0; y < img.height; y++) {
    const at = y * (stride + 1);
    raw[at] = filter;
    const row = y * img.width * 4;
    if (ch === 4) raw.set(d.subarray(row, row + stride), at + 1);
    else if (ch === 3)
      for (let x = 0, src = row, dst = at + 1; x < img.width; x++, src += 4, dst += 3) {
        raw[dst] = d[src] as number;
        raw[dst + 1] = d[src + 1] as number;
        raw[dst + 2] = d[src + 2] as number;
      }
    else
      for (let x = 0; x < img.width; x++) {
        const src = row + x * 4;
        raw[at + 1 + x] = Math.round(
          (2126 * (d[src] as number) +
            7152 * (d[src + 1] as number) +
            722 * (d[src + 2] as number)) /
            10000,
        );
      }
    if (filter === 1)
      for (let i = stride - 1; i >= ch; i--)
        raw[at + 1 + i] = ((raw[at + 1 + i] ?? 0) - (raw[at + 1 + i - ch] ?? 0)) & 0xff;
  }
  const text = Object.entries(o.text ?? {}).map(([k, v]) =>
    chunk(
      "tEXt",
      Buffer.concat([Buffer.from(k, "latin1"), Buffer.from([0]), Buffer.from(v, "latin1")]),
    ),
  );
  return Buffer.concat([
    Buffer.from(SIGNATURE),
    chunk("IHDR", ihdr),
    ...text,
    chunk("IDAT", deflateSync(raw, { level: o.level ?? 1 })),
    chunk("IEND", new Uint8Array(0)),
  ]);
}

/** A PNG's tEXt chunks, keyword to text. */
export function pngText(file: Uint8Array): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i < 8; i++) if (file[i] !== SIGNATURE[i]) return out;
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  let pos = 8;
  while (pos + 8 <= file.length) {
    const len = view.getUint32(pos);
    const kind = String.fromCharCode(...file.subarray(pos + 4, pos + 8));
    if (kind === "tEXt") {
      const body = Buffer.from(file.subarray(pos + 8, pos + 8 + len));
      const z = body.indexOf(0);
      if (z > 0)
        out[body.subarray(0, z).toString("latin1")] = body.subarray(z + 1).toString("latin1");
    }
    if (kind === "IEND") break;
    pos += 12 + len;
  }
  return out;
}
