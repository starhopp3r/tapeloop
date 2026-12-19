/**
 * The upstream sources TapeLoop reads for information it only displays (ADR 0011): Tiny Tapeout's
 * shuttles, a template repository's HEAD and the tt-gds-action tag its gds.yaml names there,
 * tt-gds-action's shuttle tags and what the action installs at a moved tag (ADR 0004, Amendments,
 * 2026-12-05), and TapeLoop's own npm package. One implementation,
 * shared by the startup check (live.ts), `tapeloop doctor --check-pins` (eda/pins-check.ts) and
 * the weekly report (scripts/upstream-report.ts).
 *
 * Everything fetched is data. Each reader validates the shape and the values it keeps (ids,
 * dates, counts, commit hashes, versions) and throws a SourceError when they do not fit, so no
 * free text from a source is ever shown or given to the model.
 */
import {
  NAME_MAX,
  NOTE_MAX,
  parseChipsPage,
  type ShuttleNote,
  type ShuttleStatus,
} from "../shuttle.js";

/** Tiny Tapeout's shuttle API, linked from https://tinytapeout.com/chips/ ("data from the API"). */
export const SHUTTLE_API_URL = "https://app.tinytapeout.com/api/shuttles/submission-stats";

/** Each request's limit. A source that does not answer in time counts as failed. */
export const SOURCE_TIMEOUT_MS = 4000;
/**
 * The largest answer read. On 2026-11-27 the chips page was 100 kB and the shuttle API 700 kB (it
 * also lists every submission; about 100 kB compressed), growing with each shuttle.
 */
export const SOURCE_MAX_BYTES = 8_000_000;

export interface FetchOptions {
  accept?: string;
  timeoutMs?: number;
}

/**
 * Fetches a URL as text. Rejects on a network error, a timeout, an HTTP status other than 2xx
 * (an HttpError carries it) or an answer over SOURCE_MAX_BYTES.
 */
export type LiveFetch = (url: string, options?: FetchOptions) => Promise<string>;

export class HttpError extends Error {
  readonly status: number;
  constructor(status: number, url: string) {
    super(`HTTP ${status} for ${url}`);
    this.status = status;
  }
}

/** A source answered, but not in the shape TapeLoop reads. */
export class SourceError extends Error {}

/**
 * The default fetch: no cookies, no credentials, a generic user agent naming only TapeLoop, and
 * nothing about the user or the project in the URL or headers.
 */
export const httpFetch: LiveFetch = async (url, options = {}) => {
  const res = await fetch(url, {
    headers: {
      "user-agent": "tapeloop",
      ...(options.accept ? { accept: options.accept } : {}),
    },
    credentials: "omit",
    redirect: "follow",
    signal: AbortSignal.timeout(options.timeoutMs ?? SOURCE_TIMEOUT_MS),
  });
  if (!res.ok) throw new HttpError(res.status, url);
  const text = await res.text();
  if (text.length > SOURCE_MAX_BYTES) throw new SourceError(`${url} answered too much`);
  return text;
};

// ---------------------------------------------------------------------------------------------
// Shuttles

/** A shuttle id as Tiny Tapeout writes it, lower case: "ttsky26d", "ttihp27a", "tt10". */
const SHUTTLE_ID = /^tt[a-z0-9]{1,16}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** A future shuttle's estimated deadline as the chips page writes it: "March 2027", "Q1 2028". */
const ESTIMATE = /^[A-Za-z0-9][A-Za-z0-9 ,.-]{0,39}$/;

export interface ApiShuttle {
  id: string;
  /** The submission deadline, an ISO instant ("2026-11-30T20:00:00.000Z"). */
  closesAt: string;
  /**
   * Tiles a member of the public can still get: total, less taken, less held. Undefined when the
   * API's counts do not add up.
   */
  tilesLeft?: number;
  /** The shuttle's capacity (`tiles_total`). */
  tilesTotal?: number;
  /**
   * Tiles taken (`tiles_used`): in submitted designs or already paid for. On 2026-11-27 ttgf26c had
   * 160 taken while its submissions held 92 tiles; the rest were prepurchased.
   */
  tilesTaken?: number;
  /** Tiles held for reservations, such as a workshop's, not yet used or released (`tiles_reserved`). */
  tilesHeld?: number;
}

/**
 * The fields each shuttle in the API's answer had when TapeLoop was written (2026-11-27). The
 * weekly report says when the answer's fields differ; TapeLoop reads only slug, deadline and the
 * three tile counts.
 */
export const SHUTTLE_API_FIELDS = [
  "id",
  "slug",
  "name",
  "deadline",
  "tiles_total",
  "tiles_used",
  "tiles_reserved",
] as const;

/** The fields the API's shuttles have now, against SHUTTLE_API_FIELDS: added and missing. */
export function shuttleApiShape(text: string): { added: string[]; missing: string[] } {
  let list: unknown;
  try {
    list = (JSON.parse(text) as { shuttles?: unknown })?.shuttles;
  } catch {
    return { added: [], missing: [...SHUTTLE_API_FIELDS] };
  }
  if (!Array.isArray(list)) return { added: [], missing: [...SHUTTLE_API_FIELDS] };
  const seen = new Set<string>();
  const everywhere = new Set<string>(SHUTTLE_API_FIELDS);
  for (const raw of list) {
    if (typeof raw !== "object" || raw === null) continue;
    const keys = Object.keys(raw).filter((k) => /^[A-Za-z0-9_]{1,40}$/.test(k));
    for (const k of keys) seen.add(k);
    for (const k of [...everywhere]) if (!keys.includes(k)) everywhere.delete(k);
  }
  const expected = new Set<string>(SHUTTLE_API_FIELDS);
  return {
    added: [...seen].filter((k) => !expected.has(k)).sort(),
    missing: SHUTTLE_API_FIELDS.filter((k) => !everywhere.has(k)),
  };
}

const count = (v: unknown) =>
  typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 1_000_000 ? v : undefined;

/** The shuttle API's answer: every shuttle it lists, by id. Throws a SourceError on any other shape. */
export function parseShuttleApi(text: string): Map<string, ApiShuttle> {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new SourceError("the shuttle API did not answer with JSON");
  }
  const list = (json as { shuttles?: unknown })?.shuttles;
  if (!Array.isArray(list)) throw new SourceError("the shuttle API's answer has no shuttles list");
  const out = new Map<string, ApiShuttle>();
  for (const raw of list) {
    if (typeof raw !== "object" || raw === null) continue;
    const r = raw as Record<string, unknown>;
    const id = typeof r.slug === "string" ? r.slug.toLowerCase() : "";
    const deadline = typeof r.deadline === "string" ? r.deadline : "";
    const ms = Date.parse(deadline);
    if (!SHUTTLE_ID.test(id) || !/^\d{4}-\d{2}-\d{2}T/.test(deadline) || Number.isNaN(ms)) continue;
    const total = count(r.tiles_total);
    const used = count(r.tiles_used);
    const reserved = count(r.tiles_reserved) ?? 0;
    const sane = total !== undefined && used !== undefined;
    const left = sane ? Math.max(0, total - used - reserved) : undefined;
    out.set(id, {
      id,
      closesAt: new Date(ms).toISOString(),
      ...(left === undefined ? {} : { tilesLeft: left }),
      ...(sane ? { tilesTotal: total, tilesTaken: used, tilesHeld: reserved } : {}),
    });
  }
  if (out.size === 0) throw new SourceError("the shuttle API listed no shuttle TapeLoop can read");
  return out;
}

/** A shuttle as https://tinytapeout.com/chips/ lists it, checked field by field. */
export type ChipsShuttle = Omit<ShuttleStatus, "checked"> & { id: string };

/**
 * The chips page's three tables (open, future, past), validated. It is the only source for
 * shuttles not launched yet ("Future Chips"), which the API does not list. Throws a SourceError
 * when the page no longer has the tables TapeLoop reads.
 */
export function parseChipsSource(html: string): Map<string, ChipsShuttle> {
  const out = new Map<string, ChipsShuttle>();
  for (const [id, s] of parseChipsPage(html)) {
    if (!SHUTTLE_ID.test(id)) continue;
    if (s.closes !== undefined && !DAY.test(s.closes)) continue;
    if (s.deadline !== undefined && !ESTIMATE.test(s.deadline)) continue;
    if (s.state === "open" && !s.closes) continue;
    if (s.notes && !s.notes.every(isNote)) {
      const { notes: _, reserved: __, ...rest } = s;
      out.set(id, { id, ...rest });
      continue;
    }
    out.set(id, { id, ...s });
  }
  if (out.size === 0) throw new SourceError("the chips page has none of the tables TapeLoop reads");
  return out;
}

/**
 * A note as TapeLoop keeps it: a mark, plain text within NOTE_MAX (no control or format
 * characters, no angle brackets), a name within NAME_MAX, a release of whole days or hours.
 */
export function isNote(n: unknown): n is ShuttleNote {
  if (typeof n !== "object" || n === null) return false;
  const x = n as Record<string, unknown>;
  const plain = (v: unknown, max: number) =>
    typeof v === "string" && v.length <= max && !/[\p{Cc}\p{Cf}\p{Co}\p{Cn}<>]/u.test(v);
  if (!plain(x.mark, 3) || (x.mark as string).length === 0) return false;
  if (!plain(x.text, NOTE_MAX)) return false;
  if (x.reservedFor !== undefined && (!plain(x.reservedFor, NAME_MAX) || x.reservedFor === ""))
    return false;
  if (x.releaseBefore !== undefined) {
    const r = x.releaseBefore as { amount?: unknown; unit?: unknown };
    if (
      typeof r !== "object" ||
      r === null ||
      !Number.isInteger(r.amount) ||
      (r.amount as number) < 1 ||
      (r.amount as number) > 1440 ||
      (r.unit !== "day" && r.unit !== "hour")
    )
      return false;
  }
  return true;
}

// ---------------------------------------------------------------------------------------------
// Template repositories

/** The URL git itself asks for a repository's refs (smart HTTP); not rate-limited like the API. */
export function refsUrl(githubRepo: string): string {
  return `https://github.com/${githubRepo}.git/info/refs?service=git-upload-pack`;
}

/**
 * HEAD's commit from a smart-HTTP ref advertisement: the first ref line, which git writes as
 * `<pkt-len><sha> HEAD\0<capabilities>`.
 */
export function parseRefsHead(text: string): string {
  // The 40 characters before " HEAD\0" are the commit, whatever packet length precedes them.
  const sha = /([0-9a-f]{40}) HEAD\0/.exec(text)?.[1];
  if (!sha) throw new SourceError("the repository's refs name no HEAD");
  return sha;
}

// ---------------------------------------------------------------------------------------------
// tt-gds-action: the shuttle tags the templates' workflows name, and what the action installs

/** The action every template's workflows run as `TinyTapeout/tt-gds-action@<shuttle>`. */
export const GDS_ACTION_REPO = "TinyTapeout/tt-gds-action";

const COMMIT = /^[0-9a-f]{40}$/;

/**
 * Tag name to the commit it points to, from `git ls-remote --tags` (tab-separated) or from a
 * smart-HTTP ref advertisement (`<pkt-len><sha> refs/tags/<tag>`). An annotated tag is listed twice;
 * its peeled `^{}` line, the commit, wins.
 */
export function parseTagCommits(text: string): Map<string, string> {
  const out = new Map<string, string>();
  // The 40 hex characters right before the separator are the object, whatever packet length
  // precedes them (as parseRefsHead reads HEAD).
  for (const m of text.matchAll(
    /([0-9a-f]{40})[\t ]refs\/tags\/([A-Za-z0-9._-]+?)(\^\{\})?(?=\0|\n|$)/gm,
  )) {
    const [, sha, tag, peeled] = m as unknown as [string, string, string, string | undefined];
    if (peeled || !out.has(tag)) out.set(tag, sha);
  }
  return out;
}

export interface ActionDefaults {
  /** The `librelane-version` input's default, when not empty. */
  inputDefault?: string;
  /** PDK-specific defaults from the action's "PDK-specific overrides" shell. */
  byPdk: Record<string, string>;
  /** The `else` branch: every other PDK. */
  otherwise?: string;
}

/**
 * The LibreLane version tt-gds-action installs, per PDK. The action sets it in shell:
 * `if [ "$PDK" == "ihp-sg13cmos5l" ]; then LIBRELANE_VERSION="3.1.0.dev4" else LIBRELANE_VERSION="3.0.14" fi`,
 * inside `if [ -z "$LIBRELANE_VERSION" ]`. Older refs set the input's default instead.
 */
export function parseActionDefaults(yml: string): ActionDefaults {
  const out: ActionDefaults = { byPdk: {} };
  const input = /librelane-version:[\s\S]*?default:\s*'([^']*)'/.exec(yml);
  if (input?.[1]) out.inputDefault = input[1];
  const lines = yml.split("\n");
  let pdks: string[] | null = null;
  let inElse = false;
  for (const line of lines) {
    const cond =
      /^\s*(?:el)?if \[ "\$PDK" == "([^"]+)" \](?:\s*\|\|\s*\[ "\$PDK" == "([^"]+)" \])?/.exec(
        line,
      );
    if (cond) {
      pdks = [cond[1], cond[2]].filter((x): x is string => Boolean(x));
      inElse = false;
      continue;
    }
    if (/^\s*else\s*$/.test(line)) {
      pdks = null;
      inElse = true;
      continue;
    }
    if (/^\s*fi\s*$/.test(line)) {
      pdks = null;
      inElse = false;
      continue;
    }
    const set = /^\s*LIBRELANE_VERSION="([^"$]+)"/.exec(line);
    if (set) {
      if (pdks) for (const p of pdks) out.byPdk[p] = set[1] as string;
      else if (inElse) out.otherwise = set[1] as string;
    }
  }
  return out;
}

export function actionLibrelane(d: ActionDefaults, pdk: string): string | undefined {
  return d.byPdk[pdk] ?? d.otherwise ?? d.inputDefault;
}

/** PDK name to PDK_VERSION in precheck/action.yml. */
export function parsePrecheckPdks(yml: string): Record<string, string> {
  const out: Record<string, string> = {};
  let pdk: string | undefined;
  for (const line of yml.split("\n")) {
    const cond = /if \[ "\$PDK" == "([^"]+)" \]/.exec(line);
    if (cond) {
      pdk = cond[1];
      continue;
    }
    const v = /PDK_VERSION="([0-9a-f]{40})"/.exec(line);
    if (v && pdk) {
      out[pdk] = v[1] as string;
      pdk = undefined;
    }
  }
  return out;
}

/** A PDK name as the pins and the action write it: "sky130A", "ihp-sg13cmos5l". */
export const PDK_NAME = /^[A-Za-z0-9][A-Za-z0-9-]{0,39}$/;
/** A tool version of a safe shape: "3.0.14", "3.1.0.dev8", "2.4.2rc1". Nothing else is kept. */
export const TOOL_VERSION = /^\d{1,4}(\.\d{1,6}){1,3}(\.?(a|b|rc|dev|post)\d{0,6})?$/;

/** What tt-gds-action installs at one commit, for the PDKs asked about; only validated values. */
export interface GdsActionTools {
  /** PDK to the LibreLane version action.yml installs for it. */
  librelane: Record<string, string>;
  /** PDK to the PDK commit precheck/action.yml installs for it. */
  precheckPdk: Record<string, string>;
}

/** A file of tt-gds-action at a commit, on raw.githubusercontent.com. */
export function gdsActionFileUrl(commit: string, path: string): string {
  return `https://raw.githubusercontent.com/${GDS_ACTION_REPO}/${commit}/${path}`;
}

/**
 * The validated tools from action.yml's and precheck/action.yml's text: for `pdks`, and for every
 * PDK either file names (at most 16), so one read of a commit answers for every template on it.
 */
export function gdsActionTools(
  actionYml: string,
  precheckYml: string,
  pdks: readonly string[],
): GdsActionTools {
  const defaults = parseActionDefaults(actionYml);
  const precheck = parsePrecheckPdks(precheckYml);
  const out: GdsActionTools = { librelane: {}, precheckPdk: {} };
  const all = [...new Set([...pdks, ...Object.keys(defaults.byPdk), ...Object.keys(precheck)])];
  for (const pdk of all.slice(0, 16)) {
    if (!PDK_NAME.test(pdk)) continue;
    const l = actionLibrelane(defaults, pdk);
    if (l && TOOL_VERSION.test(l)) out.librelane[pdk] = l;
    const p = precheck[pdk];
    if (p && COMMIT.test(p)) out.precheckPdk[pdk] = p;
  }
  return out;
}

/** The tt-gds-action ref and `pdk:` input in a template's gds.yaml. */
export function parseGdsWorkflow(yml: string): { ref?: string; pdk?: string } {
  const ref = /TinyTapeout\/tt-gds-action(?:\/[A-Za-z_]+)?@([A-Za-z0-9._-]+)/.exec(yml)?.[1];
  const pdk = /^\s*pdk:\s*([A-Za-z0-9-]+)/m.exec(yml)?.[1];
  return { ...(ref ? { ref } : {}), ...(pdk ? { pdk } : {}) };
}

/**
 * The LibreLane a template's `.devcontainer/Dockerfile` installs (`pip install librelane==3.0.17`),
 * when it is of a safe shape. A second source for what a template needs, never the deciding one:
 * the gf template's devcontainer installs an older LibreLane than its CI (CLAUDE.md, Known source
 * conflicts, 7).
 */
export function parseDevcontainerLibrelane(dockerfile: string): string | undefined {
  const v = /pip3?\s+install\s+(?:[^\n]*\s)?librelane==([0-9][0-9A-Za-z.]*)/.exec(dockerfile)?.[1];
  return v && TOOL_VERSION.test(v) ? v : undefined;
}

/** A file of a template repository at a commit, on raw.githubusercontent.com. */
export function templateFileUrl(githubRepo: string, commit: string, path: string): string {
  return `https://raw.githubusercontent.com/${githubRepo}/${commit}/${path}`;
}

/**
 * Reads the tt-gds-action tag a template's `.github/workflows/gds.yaml` names at a commit (ADR
 * 0004, Amendments, 2026-12-05, "templates that need newer tools wait"). Read by commit, so the
 * answer never changes. Throws when the file cannot be read or names no tag of a shuttle's shape.
 */
export async function readTemplateWorkflowTag(
  fetchText: LiveFetch,
  githubRepo: string,
  commit: string,
): Promise<string> {
  if (!COMMIT.test(commit)) throw new SourceError("not a commit");
  const ref = parseGdsWorkflow(
    await fetchText(templateFileUrl(githubRepo, commit, ".github/workflows/gds.yaml")),
  ).ref;
  if (!ref || !SHUTTLE_ID.test(ref)) throw new SourceError("gds.yaml names no tt-gds-action tag");
  return ref;
}

/** Reads the commit each of tt-gds-action's tags points to (git's smart HTTP, as readRepoHead). */
export async function readGdsActionTags(fetchText: LiveFetch): Promise<Map<string, string>> {
  const tags = parseTagCommits(await fetchText(refsUrl(GDS_ACTION_REPO)));
  if (tags.size === 0) throw new SourceError("tt-gds-action's refs name no tag");
  return tags;
}

/**
 * Reads what tt-gds-action installs at a commit for `pdks`: action.yml's LibreLane and
 * precheck/action.yml's PDK. Read by commit, so the answer never changes. Throws when either file
 * cannot be read or neither names anything for the PDKs.
 */
export async function readGdsActionAt(
  fetchText: LiveFetch,
  commit: string,
  pdks: readonly string[],
): Promise<GdsActionTools> {
  if (!COMMIT.test(commit)) throw new SourceError("not a commit");
  const [action, precheck] = await Promise.all([
    fetchText(gdsActionFileUrl(commit, "action.yml")),
    fetchText(gdsActionFileUrl(commit, "precheck/action.yml")),
  ]);
  const tools = gdsActionTools(action, precheck, pdks);
  if (Object.keys(tools.librelane).length + Object.keys(tools.precheckPdk).length === 0)
    throw new SourceError("tt-gds-action names no tool version TapeLoop reads");
  return tools;
}

/**
 * Compares two tool versions ("3.1.0.dev8" with "3.1.0.dev4", "3.0.17" with "3.0.14"): -1, 0 or 1,
 * or undefined when either is not of TOOL_VERSION's shape. A dev release comes before an alpha,
 * beta and release candidate, those before the release, and a post release after it.
 */
export function compareToolVersions(a: string, b: string): number | undefined {
  const parse = (v: string) => {
    if (!TOOL_VERSION.test(v)) return undefined;
    const m = /^([\d.]+?)\.?(?:(a|b|rc|dev|post)(\d*))?$/.exec(v);
    if (!m) return undefined;
    const rank = { dev: 0, a: 1, b: 2, rc: 3, post: 5 } as Record<string, number>;
    return {
      release: (m[1] as string).split(".").map(Number),
      phase: m[2] ? (rank[m[2]] as number) : 4,
      n: Number(m[3] || 0),
    };
  };
  const x = parse(a);
  const y = parse(b);
  if (!x || !y) return undefined;
  for (let i = 0; i < Math.max(x.release.length, y.release.length); i++) {
    const d = (x.release[i] ?? 0) - (y.release[i] ?? 0);
    if (d !== 0) return Math.sign(d);
  }
  if (x.phase !== y.phase) return Math.sign(x.phase - y.phase);
  return Math.sign(x.n - y.n);
}

// ---------------------------------------------------------------------------------------------
// npm

const VERSION = /^\d+\.\d+\.\d+$/;

export interface NpmPackage {
  /** False when the registry does not know the package (404): nothing published yet. */
  published: boolean;
  latest?: string;
  /** Every release version (no prereleases). */
  versions: string[];
}

export function npmUrl(name: string): string {
  return `https://registry.npmjs.org/${name.replace("/", "%2f")}`;
}

export const NPM_ACCEPT = "application/vnd.npm.install-v1+json";

/** The registry's abbreviated document for a package. Throws a SourceError on any other shape. */
export function parseNpmPackage(text: string): NpmPackage {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new SourceError("the npm registry did not answer with JSON");
  }
  if (typeof json !== "object" || json === null || Array.isArray(json))
    throw new SourceError("the npm registry's answer was not a JSON object");
  const j = json as { "dist-tags"?: { latest?: unknown }; versions?: unknown };
  const latest = j["dist-tags"]?.latest;
  if (typeof latest !== "string" || !VERSION.test(latest))
    throw new SourceError("the npm registry's answer has no release as latest");
  const versions =
    typeof j.versions === "object" && j.versions !== null
      ? Object.keys(j.versions).filter((v) => VERSION.test(v))
      : [];
  return { published: true, latest, versions };
}

/** Numeric compare of x.y.z versions. */
export function compareRelease(a: string, b: string): number {
  const x = a.split(".").map(Number);
  const y = b.split(".").map(Number);
  const len = Math.max(x.length, y.length);
  for (let i = 0; i < len; i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d !== 0) return Math.sign(d);
  }
  return 0;
}

// ---------------------------------------------------------------------------------------------
// Reading

/** Reads the shuttle API. */
export async function readShuttleApi(fetchText: LiveFetch): Promise<Map<string, ApiShuttle>> {
  return parseShuttleApi(await fetchText(SHUTTLE_API_URL, { accept: "application/json" }));
}

/** Reads the chips page. */
export async function readChips(
  fetchText: LiveFetch,
  url = "https://tinytapeout.com/chips/",
): Promise<Map<string, ChipsShuttle>> {
  return parseChipsSource(await fetchText(url, { accept: "text/html" }));
}

/** Reads a GitHub repository's HEAD commit. */
export async function readRepoHead(fetchText: LiveFetch, githubRepo: string): Promise<string> {
  return parseRefsHead(await fetchText(refsUrl(githubRepo)));
}

/** Reads a package from the npm registry; an unknown package is `published: false`, not an error. */
export async function readNpmPackage(fetchText: LiveFetch, name: string): Promise<NpmPackage> {
  try {
    return parseNpmPackage(await fetchText(npmUrl(name), { accept: NPM_ACCEPT }));
  } catch (e) {
    if (e instanceof HttpError && e.status === 404) return { published: false, versions: [] };
    throw e;
  }
}
