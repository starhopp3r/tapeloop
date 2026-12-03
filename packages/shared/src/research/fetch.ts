/**
 * Getting a page or a file without Firecrawl (ADR 0014): a direct HTTPS download, which costs no
 * credits, with a size cap and a timeout; what kind of file came back, decided from its bytes as well
 * as its name; and a plain reading of an HTML page as text.
 */
import { extname } from "node:path";
import { inflateRawSync } from "node:zlib";
import type { FetchFn } from "./firecrawl.js";

/** The nineteen document types LiteParse reads and Firecrawl never parses (the owner's list). */
export const DOCUMENT_TYPES = [
  "pdf",
  "doc",
  "docx",
  "docm",
  "odt",
  "rtf",
  "pages",
  "ppt",
  "pptx",
  "pptm",
  "odp",
  "key",
  "xls",
  "xlsx",
  "xlsm",
  "ods",
  "csv",
  "tsv",
  "numbers",
] as const;
export type DocumentType = (typeof DOCUMENT_TYPES)[number];

const IMAGE_TYPES = ["png", "jpg", "jpeg", "gif", "webp", "bmp", "tiff", "tif"] as const;

export type Kind =
  | { kind: "document"; type: DocumentType; encrypted?: boolean }
  | { kind: "html" }
  | { kind: "text" }
  | { kind: "image"; type: string }
  | { kind: "unknown"; why: string };

export interface DownloadedFile {
  bytes: Buffer;
  url: string;
  contentType: string;
  status: number;
}

export class DownloadError extends Error {
  readonly reason: "too-large" | "status" | "network" | "timeout" | "scheme";
  readonly status: number | undefined;
  constructor(message: string, reason: DownloadError["reason"], status?: number) {
    super(message);
    this.reason = reason;
    this.status = status;
  }
}

const UA = "TapeLoop-research/1";

/**
 * Downloads `url` directly, refusing anything larger than `maxBytes` (by Content-Length, and while
 * reading, so a server that lies is cut off). Only http and https.
 */
export async function download(
  url: string,
  o: { maxBytes: number; timeoutMs?: number; fetchFn?: FetchFn; signal?: AbortSignal },
): Promise<DownloadedFile> {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new DownloadError(`not an address: ${url}`, "scheme");
  }
  if (u.protocol !== "https:" && u.protocol !== "http:")
    throw new DownloadError(`only http and https addresses are read, not ${u.protocol}`, "scheme");
  const timeout = AbortSignal.timeout(o.timeoutMs ?? 60_000);
  let res: Response;
  try {
    res = await (o.fetchFn ?? fetch)(u.toString(), {
      redirect: "follow",
      headers: { "User-Agent": UA, Accept: "*/*" },
      signal: o.signal ? AbortSignal.any([o.signal, timeout]) : timeout,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new DownloadError(msg, /timeout|abort/i.test(msg) ? "timeout" : "network");
  }
  if (!res.ok) {
    await res.body?.cancel().catch(() => {});
    throw new DownloadError(`the server answered HTTP ${res.status}`, "status", res.status);
  }
  const declared = Number(res.headers.get("content-length") ?? Number.NaN);
  if (Number.isFinite(declared) && declared > o.maxBytes) {
    await res.body?.cancel().catch(() => {});
    throw new DownloadError(tooLarge(declared, o.maxBytes), "too-large");
  }
  const chunks: Buffer[] = [];
  let total = 0;
  if (res.body) {
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > o.maxBytes) {
        await reader.cancel().catch(() => {});
        throw new DownloadError(tooLarge(total, o.maxBytes, true), "too-large");
      }
      chunks.push(Buffer.from(value));
    }
  }
  return {
    bytes: Buffer.concat(chunks),
    url: res.url || u.toString(),
    contentType: res.headers.get("content-type") ?? "",
    status: res.status,
  };
}

export function tooLarge(bytes: number, max: number, partial = false): string {
  const mb = (n: number) => `${(n / 1e6).toFixed(1)} MB`;
  return `${partial ? "more than " : ""}${mb(bytes)}, over the ${mb(max)} limit (research.maxDownloadMB)`;
}

/** Content types of the nineteen document types (IANA names and the ones servers commonly send). */
export const DOCUMENT_CONTENT_TYPES: Readonly<Record<string, DocumentType>> = {
  "application/pdf": "pdf",
  "application/x-pdf": "pdf",
  "application/msword": "doc",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "application/vnd.ms-word.document.macroenabled.12": "docm",
  "application/vnd.oasis.opendocument.text": "odt",
  "application/rtf": "rtf",
  "text/rtf": "rtf",
  "application/vnd.apple.pages": "pages",
  "application/x-iwork-pages-sffpages": "pages",
  "application/vnd.ms-powerpoint": "ppt",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx",
  "application/vnd.ms-powerpoint.presentation.macroenabled.12": "pptm",
  "application/vnd.oasis.opendocument.presentation": "odp",
  "application/vnd.apple.keynote": "key",
  "application/x-iwork-keynote-sffkey": "key",
  "application/vnd.ms-excel": "xls",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
  "application/vnd.ms-excel.sheet.macroenabled.12": "xlsm",
  "application/vnd.oasis.opendocument.spreadsheet": "ods",
  "text/csv": "csv",
  "application/csv": "csv",
  "text/tab-separated-values": "tsv",
  "application/vnd.apple.numbers": "numbers",
  "application/x-iwork-numbers-sffnumbers": "numbers",
};

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** The document type a response's headers say, from Content-Type or Content-Disposition's name. */
export function documentFromHeaders(
  contentType: string,
  disposition: string,
  url: string,
): DocumentType | undefined {
  const ct = contentType.split(";")[0]?.trim().toLowerCase() ?? "";
  const byType = DOCUMENT_CONTENT_TYPES[ct];
  if (byType) return byType;
  const name = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(disposition)?.[1];
  if (name) {
    const ext = extname(safeDecode(name)).slice(1).toLowerCase();
    if ((DOCUMENT_TYPES as readonly string[]).includes(ext)) return ext as DocumentType;
  }
  // A generic binary type at an address that names a document.
  if (ct === "application/octet-stream" || ct === "binary/octet-stream") return namedDocument(url);
  return undefined;
}

export interface HeaderProbe {
  /** The document type the headers say, when they say one. */
  document?: DocumentType;
  contentType: string;
  url: string;
  status: number;
}

/**
 * What an address serves, from its headers alone (free): a HEAD request, or, when the server
 * refuses HEAD, a GET whose body is dropped as soon as the headers arrive. Undefined when the
 * address cannot be reached directly.
 */
export async function probeHeaders(
  url: string,
  o: { fetchFn?: FetchFn; timeoutMs?: number; signal?: AbortSignal } = {},
): Promise<HeaderProbe | undefined> {
  const f = o.fetchFn ?? fetch;
  const once = async (method: "HEAD" | "GET") => {
    const timeout = AbortSignal.timeout(o.timeoutMs ?? 15_000);
    const res = await f(url, {
      method,
      redirect: "follow",
      headers: { "User-Agent": UA, Accept: "*/*" },
      signal: o.signal ? AbortSignal.any([o.signal, timeout]) : timeout,
    });
    if (method === "GET") await res.body?.cancel().catch(() => {});
    return res;
  };
  try {
    let res = await once("HEAD");
    if ([400, 403, 405, 501].includes(res.status)) res = await once("GET");
    if (!res.ok) return undefined;
    const contentType = res.headers.get("content-type") ?? "";
    const finalUrl = res.url || url;
    const document = documentFromHeaders(
      contentType,
      res.headers.get("content-disposition") ?? "",
      finalUrl,
    );
    return { ...(document ? { document } : {}), contentType, url: finalUrl, status: res.status };
  } catch {
    return undefined;
  }
}

/** The file name's extension, lower case, from a path or an address. */
export function extensionOf(name: string): string {
  let path = name;
  try {
    path = new URL(name).pathname;
  } catch {
    // A path, not an address.
  }
  return extname(safeDecode(path)).slice(1).toLowerCase();
}

function startsWith(b: Buffer, sig: number[]): boolean {
  return sig.every((x, i) => b[i] === x);
}

interface ZipEntry {
  name: string;
  method: number;
  compressedSize: number;
  localOffset: number;
}

/** Entries of a ZIP archive, from its central directory (no extraction). */
function zipEntries(b: Buffer): ZipEntry[] {
  // The end-of-central-directory record is in the last 64 kB + 22 bytes.
  const from = Math.max(0, b.length - 65_557);
  let eocd = -1;
  for (let i = b.length - 22; i >= from; i--) {
    if (b.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return [];
  const count = b.readUInt16LE(eocd + 10);
  let p = b.readUInt32LE(eocd + 16);
  const out: ZipEntry[] = [];
  for (let n = 0; n < count && p + 46 <= b.length; n++) {
    if (b.readUInt32LE(p) !== 0x02014b50) break;
    const nameLen = b.readUInt16LE(p + 28);
    const extraLen = b.readUInt16LE(p + 30);
    const commentLen = b.readUInt16LE(p + 32);
    out.push({
      name: b.subarray(p + 46, p + 46 + nameLen).toString("utf8"),
      method: b.readUInt16LE(p + 10),
      compressedSize: b.readUInt32LE(p + 20),
      localOffset: b.readUInt32LE(p + 42),
    });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

/** Names inside a ZIP archive. */
export function zipNames(b: Buffer): string[] {
  return zipEntries(b).map((e) => e.name);
}

/** The text of a small stored or deflated member (ODF's mimetype and manifest). */
function zipMember(b: Buffer, name: string): string | undefined {
  const e = zipEntries(b).find((x) => x.name === name);
  if (!e || e.compressedSize > 1_000_000 || e.localOffset + 30 > b.length) return undefined;
  if (b.readUInt32LE(e.localOffset) !== 0x04034b50) return undefined;
  const start =
    e.localOffset + 30 + b.readUInt16LE(e.localOffset + 26) + b.readUInt16LE(e.localOffset + 28);
  const data = b.subarray(start, start + e.compressedSize);
  try {
    if (e.method === 0) return data.toString("utf8");
    if (e.method === 8)
      return inflateRawSync(data, { maxOutputLength: 1_000_000 }).toString("utf8");
  } catch {
    return undefined;
  }
  return undefined;
}

/** Stream names in an OLE2 compound file's root directory (Word 97, Excel 97, encrypted OOXML). */
export function oleNames(b: Buffer): string[] {
  if (b.length < 512) return [];
  const sectorSize = 1 << b.readUInt16LE(30);
  const dirStart = b.readUInt32LE(48);
  const names: string[] = [];
  // Read the first directory sector only: the root's streams are listed there in small files.
  const off = (dirStart + 1) * sectorSize;
  for (let e = 0; e < sectorSize / 128 && off + (e + 1) * 128 <= b.length; e++) {
    const at = off + e * 128;
    const len = b.readUInt16LE(at + 64);
    if (len < 2 || len > 64) continue;
    names.push(b.subarray(at, at + len - 2).toString("utf16le"));
  }
  return names;
}

function looksLikeText(b: Buffer): boolean {
  const n = Math.min(b.length, 4096);
  for (let i = 0; i < n; i++) {
    const c = b[i] as number;
    if (c === 0) return false;
  }
  return true;
}

/**
 * What a file is, from its bytes first and its name and Content-Type second. A name never makes a
 * file a document its bytes contradict; a CSV or TSV has no signature, so for those the name and
 * plain text decide.
 */
export function detectKind(bytes: Buffer, name: string, contentType = ""): Kind {
  const ext = extensionOf(name);
  const ct = contentType.toLowerCase();
  if (startsWith(bytes, [0x25, 0x50, 0x44, 0x46])) return { kind: "document", type: "pdf" };
  if (startsWith(bytes, [0x7b, 0x5c, 0x72, 0x74, 0x66])) return { kind: "document", type: "rtf" };
  if (startsWith(bytes, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) {
    const streams = oleNames(bytes);
    // Office's password protection wraps an OOXML file in an OLE2 container (MS-OFFCRYPTO).
    if (streams.includes("EncryptionInfo") || streams.includes("EncryptedPackage")) {
      const t = (["docx", "docm", "xlsx", "xlsm", "pptx", "pptm"] as const).find((x) => x === ext);
      return { kind: "document", type: t ?? "docx", encrypted: true };
    }
    if (streams.includes("WordDocument")) return { kind: "document", type: "doc" };
    if (streams.includes("Workbook") || streams.includes("Book"))
      return { kind: "document", type: "xls" };
    if (streams.includes("PowerPoint Document")) return { kind: "document", type: "ppt" };
    const t = (["doc", "xls", "ppt"] as const).find((x) => x === ext);
    return t
      ? { kind: "document", type: t }
      : { kind: "unknown", why: "an OLE2 file of no known Office type" };
  }
  if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04]) || startsWith(bytes, [0x50, 0x4b, 0x05, 0x06])) {
    const names = zipNames(bytes);
    const mimetype = names.includes("mimetype") ? zipMember(bytes, "mimetype")?.trim() : undefined;
    if (mimetype?.startsWith("application/vnd.oasis.opendocument.")) {
      const manifest = zipMember(bytes, "META-INF/manifest.xml") ?? "";
      const encrypted = manifest.includes("encryption-data");
      const type = mimetype.endsWith(".text")
        ? "odt"
        : mimetype.endsWith(".spreadsheet")
          ? "ods"
          : mimetype.endsWith(".presentation")
            ? "odp"
            : undefined;
      if (type) return { kind: "document", type, ...(encrypted ? { encrypted } : {}) };
    }
    if (names.includes("[Content_Types].xml")) {
      const macro = names.some((n) => /vbaProject\.bin$/i.test(n));
      if (names.some((n) => n.startsWith("word/")))
        return { kind: "document", type: macro || ext === "docm" ? "docm" : "docx" };
      if (names.some((n) => n.startsWith("xl/")))
        return { kind: "document", type: macro || ext === "xlsm" ? "xlsm" : "xlsx" };
      if (names.some((n) => n.startsWith("ppt/")))
        return { kind: "document", type: macro || ext === "pptm" ? "pptm" : "pptx" };
    }
    // iWork: Index/Document.iwa inside, told apart by the name.
    if (names.some((n) => n.startsWith("Index/") && n.endsWith(".iwa"))) {
      const t = (["pages", "key", "numbers"] as const).find((x) => x === ext);
      if (t) return { kind: "document", type: t };
      return {
        kind: "unknown",
        why: "an Apple iWork file whose name does not say Pages, Keynote or Numbers",
      };
    }
    return { kind: "unknown", why: "a ZIP archive of no known document type" };
  }
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47])) return { kind: "image", type: "png" };
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return { kind: "image", type: "jpg" };
  if (startsWith(bytes, [0x47, 0x49, 0x46, 0x38])) return { kind: "image", type: "gif" };
  if (
    bytes.subarray(0, 4).toString("latin1") === "RIFF" &&
    bytes.subarray(8, 12).toString("latin1") === "WEBP"
  )
    return { kind: "image", type: "webp" };
  if (looksLikeText(bytes)) {
    const head = bytes.subarray(0, 2048).toString("utf8").trimStart().toLowerCase();
    if (ext === "csv" || ct.includes("text/csv")) return { kind: "document", type: "csv" };
    if (ext === "tsv" || ct.includes("tab-separated")) return { kind: "document", type: "tsv" };
    if (
      head.startsWith("<!doctype html") ||
      head.startsWith("<html") ||
      ct.includes("text/html") ||
      ct.includes("xhtml")
    )
      return { kind: "html" };
    return { kind: "text" };
  }
  if ((IMAGE_TYPES as readonly string[]).includes(ext)) return { kind: "image", type: ext };
  return { kind: "unknown", why: `a binary file TapeLoop does not read${ext ? ` (.${ext})` : ""}` };
}

/** True when the address's name says it is one of the document types. */
export function namedDocument(url: string): DocumentType | undefined {
  const ext = extensionOf(url);
  return (DOCUMENT_TYPES as readonly string[]).includes(ext) ? (ext as DocumentType) : undefined;
}

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  mdash: "—",
  ndash: "–",
  hellip: "…",
  micro: "µ",
  deg: "°",
  plusmn: "±",
  times: "×",
  ohm: "Ω",
};

function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const code =
        e[1] === "x" || e[1] === "X" ? Number.parseInt(e.slice(2), 16) : Number(e.slice(1));
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

/**
 * An HTML page read as plain text: scripts, styles, navigation, headers, footers and forms are
 * dropped; headings, list items, table cells and paragraphs keep their line breaks; links keep their
 * address in brackets so a reader can follow them.
 */
export function htmlToText(html: string, base?: string): { title: string; text: string } {
  const title = decodeEntities(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1]?.trim() ?? "");
  let s = html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(
      /<(script|style|noscript|svg|nav|header|footer|form|iframe|template)\b[\s\S]*?<\/\1\s*>/gi,
      "",
    );
  s = s.replace(
    /<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi,
    (_m, href: string, inner: string) => {
      let abs = href;
      try {
        abs = base ? new URL(href, base).toString() : href;
      } catch {
        // Keep it as written.
      }
      const text = inner.replace(/<[^>]+>/g, "").trim();
      return /^(https?:)?\/\//.test(abs) && text ? `${text} [${abs}]` : text;
    },
  );
  s = s
    .replace(/<h([1-6])\b[^>]*>/gi, (_m, n: string) => `\n\n${"#".repeat(Number(n))} `)
    .replace(/<\/h[1-6]>/gi, "\n")
    .replace(/<li\b[^>]*>/gi, "\n- ")
    .replace(/<(br|hr)\b[^>]*>/gi, "\n")
    .replace(/<\/(p|div|section|article|tr|table|ul|ol|pre|blockquote)>/gi, "\n")
    .replace(/<\/t[dh]>/gi, " | ")
    .replace(/<[^>]+>/g, "");
  const text = decodeEntities(s)
    .replace(/[ \t\f\v]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { title, text };
}
