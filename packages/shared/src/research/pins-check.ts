/**
 * Deep research's pins against upstream (ADR 0014), for `tapeloop doctor --check-pins` and the weekly
 * report: LiteParse on PyPI, LibreOffice in Debian's current security update, tessdata_best's main,
 * and Firecrawl's OpenAPI document (its version, the endpoints and fields TapeLoop sends, and the
 * costs TapeLoop's credit estimates rest on).
 */
import type { ResearchPin } from "../pins.js";

export interface ResearchPinFinding {
  status: "ok" | "warn" | "info";
  message: string;
}

type FetchText = (url: string, options?: { accept?: string }) => Promise<string>;

export const PYPI_LITEPARSE_URL = "https://pypi.org/pypi/liteparse/json";
export const DEBIAN_MADISON_URL =
  "https://qa.debian.org/madison.php?package=libreoffice-writer-nogui&s=trixie,trixie-updates,trixie-security&text=on";

function debCharOrder(ch: string | undefined): number {
  if (ch === "~") return -1;
  if (ch === undefined) return 0;
  const c = ch.charCodeAt(0);
  if ((c >= 65 && c <= 90) || (c >= 97 && c <= 122)) return c;
  return c + 256;
}

function compareDebPart(a: string, b: string): number {
  let ia = 0;
  let ib = 0;
  while (ia < a.length || ib < b.length) {
    // Non-digit prefix: compare character by character with dpkg ordering (~ < end < letters < symbols).
    while (
      (ia < a.length && !/\d/.test(a[ia] as string)) ||
      (ib < b.length && !/\d/.test(b[ib] as string))
    ) {
      const ca = ia < a.length && !/\d/.test(a[ia] as string) ? a[ia] : undefined;
      const cb = ib < b.length && !/\d/.test(b[ib] as string) ? b[ib] : undefined;
      const d = debCharOrder(ca) - debCharOrder(cb);
      if (d !== 0) return Math.sign(d);
      if (ca !== undefined) ia++;
      if (cb !== undefined) ib++;
    }
    // Digit run: compare numerically.
    const sa = ia;
    while (ia < a.length && /\d/.test(a[ia] as string)) ia++;
    const sb = ib;
    while (ib < b.length && /\d/.test(b[ib] as string)) ib++;
    const na = ia > sa ? BigInt(a.slice(sa, ia)) : 0n;
    const nb = ib > sb ? BigInt(b.slice(sb, ib)) : 0n;
    if (na !== nb) return na < nb ? -1 : 1;
  }
  return 0;
}

/** dpkg-style comparison of two Debian versions (epoch, upstream, revision), enough for the pins. */
export function compareDebian(a: string, b: string): number {
  const split = (v: string) => {
    const colon = v.indexOf(":");
    const epoch = colon >= 0 ? Number(v.slice(0, colon)) : 0;
    const rest = colon >= 0 ? v.slice(colon + 1) : v;
    const dash = rest.lastIndexOf("-");
    return dash >= 0
      ? { epoch, upstream: rest.slice(0, dash), revision: rest.slice(dash + 1) }
      : { epoch, upstream: rest, revision: "0" };
  };
  const pa = split(a);
  const pb = split(b);
  if (pa.epoch !== pb.epoch) return Math.sign(pa.epoch - pb.epoch);
  const up = compareDebPart(pa.upstream, pb.upstream);
  if (up !== 0) return up;
  return compareDebPart(pa.revision, pb.revision);
}

/** The newest version madison lists. */
export function madisonNewest(text: string): string | undefined {
  const versions = text
    .split("\n")
    .map((l) => l.split("|")[1]?.trim())
    .filter((v): v is string => typeof v === "string" && v.length > 0);
  return versions.sort(compareDebian).at(-1);
}

function cmpRelease(a: string, b: string): number {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return Math.sign(d);
  }
  return 0;
}

/** What TapeLoop's requests need from Firecrawl's OpenAPI document; missing ones are findings. */
export function firecrawlApiProblems(
  openapi: string,
  api: string,
): { problems: string[]; version?: string } {
  let doc: Record<string, unknown>;
  try {
    doc = JSON.parse(openapi) as Record<string, unknown>;
  } catch {
    return { problems: ["the OpenAPI document is not JSON"] };
  }
  const version =
    ((doc.info as Record<string, unknown> | undefined)?.version as string | undefined) ?? undefined;
  const problems: string[] = [];
  if (version !== api) problems.push(`its version is ${version ?? "(none)"}, not ${api}`);
  const paths = (doc.paths ?? {}) as Record<string, Record<string, unknown>>;
  for (const p of ["/search", "/scrape", "/team/credit-usage"])
    if (!paths[p]) problems.push(`${p} is gone`);
  const text = openapi;
  for (const field of [
    "ignoreInvalidURLs",
    "onlyMainContent",
    "parsers",
    "removeBase64Images",
    "blockAds",
    "rawBase64",
    "remainingCredits",
    "creditsUsed",
  ])
    if (!text.includes(`"${field}"`)) problems.push(`the field ${field} is no longer described`);
  if (!/flat rate of 1 credit/.test(text))
    problems.push("the parsers description no longer says an unparsed PDF costs a flat 1 credit");
  return { problems, ...(version ? { version } : {}) };
}

export async function checkResearchPins(
  pin: ResearchPin,
  fetchText: FetchText,
): Promise<ResearchPinFinding[]> {
  const out: ResearchPinFinding[] = [];
  const tryFetch = async (url: string) => {
    try {
      return await fetchText(url);
    } catch (err) {
      return err instanceof Error ? err : new Error(String(err));
    }
  };
  const pypi = await tryFetch(PYPI_LITEPARSE_URL);
  if (pypi instanceof Error)
    out.push({ status: "warn", message: `Could not read ${PYPI_LITEPARSE_URL}: ${pypi.message}` });
  else {
    let latest: string | undefined;
    try {
      latest = (JSON.parse(pypi) as { info?: { version?: string } }).info?.version;
    } catch {
      latest = undefined;
    }
    if (!latest)
      out.push({ status: "warn", message: `Could not read ${PYPI_LITEPARSE_URL}: no version` });
    else if (cmpRelease(latest, pin.parser.liteparse.version) > 0)
      out.push({
        status: "warn",
        message: `LiteParse ${latest} is on PyPI; the document parser image pins ${pin.parser.liteparse.version} (research.parser.liteparse in data/versions.json). Re-pin the version, both wheels' sha256 and the repository commit, rebuild the image, and run the parser integration test (TAPELOOP_INTEGRATION=docker) on the nineteen fixtures (ADR 0014).`,
      });
    else
      out.push({
        status: "ok",
        message: `LiteParse ${pin.parser.liteparse.version}, the document parser, is the newest on PyPI.`,
      });
  }
  const madison = await tryFetch(DEBIAN_MADISON_URL);
  if (madison instanceof Error)
    out.push({
      status: "warn",
      message: `Could not read ${DEBIAN_MADISON_URL}: ${madison.message}`,
    });
  else {
    const newest = madisonNewest(madison);
    if (!newest)
      out.push({
        status: "warn",
        message: `Could not read ${DEBIAN_MADISON_URL}: no version listed`,
      });
    else if (compareDebian(newest, pin.parser.libreoffice) > 0)
      out.push({
        status: "warn",
        message: `Debian trixie has LibreOffice ${newest}; the document parser image pins ${pin.parser.libreoffice} from snapshot ${pin.parser.snapshot}. A newer Debian revision is usually a security fix for documents TapeLoop parses: move research.parser.snapshot to a time after it, re-pin libreoffice, rebuild, and run the parser integration test (ADR 0014).`,
      });
    else
      out.push({
        status: "ok",
        message: `LibreOffice ${pin.parser.libreoffice} is Debian trixie's newest.`,
      });
  }
  const api = await tryFetch(pin.firecrawl.openapi);
  if (api instanceof Error)
    out.push({
      status: "warn",
      message: `Could not read ${pin.firecrawl.openapi}: ${api.message}`,
    });
  else {
    const { problems } = firecrawlApiProblems(api, pin.firecrawl.api);
    if (problems.length > 0)
      out.push({
        status: "warn",
        message: `Firecrawl's API changed: ${problems.join("; ")}. tt_web_search and tt_web_read call ${pin.firecrawl.baseUrl}; read the change, update packages/shared/src/research/firecrawl.ts and research.firecrawl in data/versions.json, and run TAPELOOP_INTEGRATION=firecrawl (at most 10 credits).`,
      });
    else
      out.push({
        status: "ok",
        message: `Firecrawl's API is still ${pin.firecrawl.api} with every endpoint and field TapeLoop sends.`,
      });
  }
  return out;
}
