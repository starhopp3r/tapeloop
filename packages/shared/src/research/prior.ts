/**
 * Prior designs' figures (ADR 0014, Amendments, 2026-11-30, prior-design figures). Tiny Tapeout's
 * shuttle repositories keep, for each digital project, `projects/<top>/stats/metrics.csv`: the
 * metrics of the harden that went on the chip (LibreLane's final metrics), beside the project's
 * final layout (`<top>.oas` or `<top>.gds`), its `info.yaml` and `commit_id.json`. TapeLoop reads
 * those first; when a project has no stats, or as a cross-check, it measures the layout itself with
 * the KLayout module it pins for /view-chip. Only reads: one design's files, at a recorded commit of
 * the shuttle repository, through gh (free) and a direct download with a size cap.
 *
 * What each figure is:
 * - **Logic cells**: standard-cell instances in the final layout, without fill, decap, tap (well tap,
 *   filltie), endcap and antenna-diode cells. From the stats: the standard cells LibreLane counts
 *   (which already leave fill and decap out) less its tap, endcap and antenna classes. From the
 *   layout: instances of the PDK's standard cells whose names are not those kinds.
 * - **Logic area**: the sum of those cells' outlines, in µm²: the stats' class areas, or each cell's
 *   outline on the PDK's cell-boundary layer (sky130 81/4, IHP 189/4, GF 0/0).
 * - **Core area**: the stats' `design__core__area`, or the extent of every standard cell's outline,
 *   fill included, which fills the core's rows.
 * - **Utilisation**: logic area ÷ core area. The flow's own figure (`design__instance__utilization`,
 *   which also counts taps and endcaps) is given beside it.
 * - **Timing**: only from the stats: the worst setup and hold slack over the harden's corners, at
 *   the project's own `CLOCK_PERIOD` (its `src/config.json` at the commit `commit_id.json` names).
 *   A layout holds no timing: "not available from the layout".
 * Checked against TapeLoop's own hardens on sky130A, gf180mcuD and ihp-sg13cmos5l (2026-11-30): the
 * layout measurement equals each harden's logic cells, logic area and core area to the rounding of
 * its metrics.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parse as parseYaml } from "yaml";
import type { Runner } from "../project/run.js";
import { DownloadError, download } from "./fetch.js";
import type { FetchFn } from "./firecrawl.js";
import { cachedJson, TT_INDEX } from "./free.js";
import type { ResearchDirs } from "./settings.js";

export type FigureSource = "stats" | "layout" | "hardened" | "claim";

/** The label each source carries in the prior-designs table. */
export const FIGURE_LABEL: Record<FigureSource, string> = {
  stats: "published in the shuttle repository's stats",
  layout: "measured from the published layout",
  hardened: "hardened locally",
  claim: "a published claim",
};

export interface PriorFigures {
  source: FigureSource;
  logicCells?: number;
  logicArea?: number;
  coreArea?: number;
  /** Logic area ÷ core area, 0 to 1. */
  utilisation?: number;
  /** The flow's own utilisation, taps and endcaps included. */
  flowUtilisation?: number;
  die?: { width: number; height: number };
  /** Worst setup and hold slack over the corners, ns; only from stats or a harden. */
  setupSlack?: number;
  holdSlack?: number;
  /** The CLOCK_PERIOD the slack was measured at, ns. */
  clockPeriod?: number;
  /** OpenLane 1's worst negative slack: 0 when no path fails, not the margin. */
  slackIsWns?: boolean;
}

export interface PriorDesign {
  shuttle: string;
  pdk: string;
  project: string;
  title?: string;
  tiles?: string;
  /** Where its files are: the shuttle repository at a commit. */
  repo: string;
  commit: string;
  folder: string;
  /** The project's own repository and commit, from commit_id.json. */
  origin?: { repo: string; commit: string };
  read: string;
  stats?: PriorFigures;
  layout?: PriorFigures & { file: string; agrees?: string };
  /** Why the stats or the layout gave nothing. */
  notes: string[];
}

// ---------------------------------------------------------------- the stats

/**
 * A shuttle repository's metrics.csv as a map: LibreLane's "Metric,Value" rows, or OpenLane 1's
 * single wide row under a header (shuttles up to TT06; keys such as NonPhysCells, CoreArea_um^2).
 */
export function parseMetricsCsv(text: string): Map<string, number | string> {
  const out = new Map<string, number | string>();
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  const head = (lines[0] ?? "").split(",");
  if (head.length > 2 && lines.length >= 2) {
    const row = (lines[1] as string).split(",");
    head.forEach((k, i) => {
      const v = (row[i] ?? "").trim();
      const n = Number(v);
      out.set(k.trim(), v !== "" && !Number.isNaN(n) ? n : v);
    });
    return out;
  }
  for (const line of lines.slice(1)) {
    const i = line.lastIndexOf(",");
    if (i <= 0) continue;
    const k = line.slice(0, i).trim();
    const v = line.slice(i + 1).trim();
    const n = Number(v);
    out.set(k, v === "" ? v : Number.isNaN(n) && !/^nan$/i.test(v) ? v : n);
  }
  return out;
}

/** LibreLane's metrics.json, the same map. */
export function metricsFromJson(text: string): Map<string, number | string> {
  // Python's json.dump writes Infinity and NaN, which JSON.parse refuses.
  const fixed = text.replace(/:\s*-?Infinity\b/g, ': "Infinity"').replace(/:\s*NaN\b/g, ': "NaN"');
  const raw = JSON.parse(fixed) as Record<string, unknown>;
  const out = new Map<string, number | string>();
  for (const [k, v] of Object.entries(raw))
    if (typeof v === "number" || typeof v === "string") out.set(k, v);
  return out;
}

const NON_LOGIC_CLASSES = ["tap_cell", "endcap_cell", "antenna_cell", "welltap_cell"];

function num(m: Map<string, number | string>, k: string): number | undefined {
  const v = m.get(k);
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}

/** The figures a harden's metrics give (published stats, or a local harden). */
export function figuresFromMetrics(
  m: Map<string, number | string>,
  source: FigureSource,
  clockPeriod?: number,
): PriorFigures {
  // OpenLane 1 (shuttles up to TT06): logic cells are its "non-physical" cells (TotalCells less
  // decap, welltap, diode and fill); no logic area; Final_Util in percent; wns 0 when nothing fails.
  if (m.has("NonPhysCells")) {
    const wns = num(m, "wns");
    const period = num(m, "CLOCK_PERIOD") ?? clockPeriod;
    const util = num(m, "Final_Util");
    return {
      source,
      ...(num(m, "NonPhysCells") !== undefined
        ? { logicCells: num(m, "NonPhysCells") as number }
        : {}),
      ...(num(m, "CoreArea_um^2") !== undefined
        ? { coreArea: num(m, "CoreArea_um^2") as number }
        : {}),
      ...(util !== undefined ? { flowUtilisation: util / 100 } : {}),
      ...(wns !== undefined ? { setupSlack: wns, slackIsWns: true } : {}),
      ...(period !== undefined ? { clockPeriod: period } : {}),
    };
  }
  const stdCount = num(m, "design__instance__count__stdcell");
  const stdArea = num(m, "design__instance__area__stdcell");
  let nonCount = 0;
  let nonArea = 0;
  for (const c of NON_LOGIC_CLASSES) {
    nonCount += num(m, `design__instance__count__class:${c}`) ?? 0;
    nonArea += num(m, `design__instance__area__class:${c}`) ?? 0;
  }
  const core = num(m, "design__core__area");
  const logicArea = stdArea !== undefined ? stdArea - nonArea : undefined;
  const bbox = String(m.get("design__die__bbox") ?? "")
    .split(/\s+/)
    .map(Number);
  const setup = num(m, "timing__setup__ws");
  const hold = num(m, "timing__hold__ws");
  const flow = num(m, "design__instance__utilization");
  return {
    source,
    ...(stdCount !== undefined ? { logicCells: stdCount - nonCount } : {}),
    ...(logicArea !== undefined ? { logicArea: round(logicArea, 3) } : {}),
    ...(core !== undefined ? { coreArea: core } : {}),
    ...(logicArea !== undefined && core ? { utilisation: logicArea / core } : {}),
    ...(flow !== undefined ? { flowUtilisation: flow } : {}),
    ...(bbox.length === 4 && bbox.every(Number.isFinite)
      ? {
          die: {
            width: round((bbox[2] as number) - (bbox[0] as number), 3),
            height: round((bbox[3] as number) - (bbox[1] as number), 3),
          },
        }
      : {}),
    ...(setup !== undefined ? { setupSlack: setup } : {}),
    ...(hold !== undefined ? { holdSlack: hold } : {}),
    ...(clockPeriod !== undefined ? { clockPeriod } : {}),
  };
}

function round(n: number, d: number): number {
  const f = 10 ** d;
  return Math.round(n * f) / f;
}

// ---------------------------------------------------------------- the layout

/**
 * The KLayout measurement, run as `python -I -c MEASURE_SCRIPT <layout>`: one JSON line with the
 * top cell, the instance counts and outline areas by kind, and the core's extent.
 */
export const MEASURE_SCRIPT = String.raw`
import sys, json, re
import klayout.db as db
path = sys.argv[1]
STD = re.compile(r"^(sky130_(fd|ef)_sc_\w+?__|gf180mcu_fd_sc_\w+?__|sg13g2_|sg13cmos5l_)")
KIND = re.compile(r"(?:__|_)(decap|fillcap|fill|filltie|tapvpwrvgnd|tap|endcap|diode|antenna|antennanp)(?:_\w+)?$")
KINDS = {"decap": "decap", "fillcap": "decap", "fill": "fill", "filltie": "tap", "tapvpwrvgnd": "tap", "tap": "tap", "endcap": "endcap", "diode": "antenna", "antenna": "antenna", "antennanp": "antenna"}
BOUND = [(81, 4), (189, 4), (0, 0)]
ly = db.Layout()
ly.read(path)
tops = ly.top_cells()
top = max(tops, key=lambda c: c.child_instances())
dbu = ly.dbu
bidx = [i for i in (ly.find_layer(l, d) for (l, d) in BOUND) if i is not None]
outlines = {}
def outline(ci):
    if ci in outlines:
        return outlines[ci]
    c = ly.cell(ci)
    o = None
    for i in bidx:
        b = c.bbox_per_layer(i)
        if not b.empty():
            o = (b, "boundary")
            break
    if o is None:
        o = (c.bbox(), "bbox")
    outlines[ci] = o
    return o
counts = dict(logic=0, fill=0, decap=0, tap=0, endcap=0, antenna=0, macro=0, other=0)
areas = dict.fromkeys(counts, 0.0)
how = set()
core = db.Box()
for inst in top.each_inst():
    n = inst.cell.name
    k = inst.size() if inst.is_regular_array() else 1
    if not STD.match(n):
        counts["other" if n.upper().startswith("VIA") else "macro"] += k
        continue
    o, h = outline(inst.cell_index)
    how.add(h)
    m = KIND.search(n)
    kind = KINDS[m.group(1)] if m else "logic"
    if n == "sky130_ef_sc_hd__decap_12":
        kind = "decap"
    counts[kind] += k
    areas[kind] += o.width() * dbu * o.height() * dbu * k
    core += inst.bbox() if inst.is_regular_array() else o.transformed(inst.trans)
die = top.bbox()
print(json.dumps({"top": top.name, "counts": counts, "areas": areas, "how": sorted(how),
  "core": [core.width() * dbu, core.height() * dbu], "die": [die.width() * dbu, die.height() * dbu]}))
`;

export interface LayoutMeasure {
  top: string;
  counts: Record<string, number>;
  areas: Record<string, number>;
  how: string[];
  core: [number, number];
  die: [number, number];
}

/** The figures a layout gives: no timing. */
export function figuresFromLayout(m: LayoutMeasure): PriorFigures {
  const coreArea = round(m.core[0] * m.core[1], 3);
  const logicArea = round(m.areas.logic ?? 0, 3);
  const flowArea = logicArea + (m.areas.tap ?? 0) + (m.areas.endcap ?? 0) + (m.areas.antenna ?? 0);
  return {
    source: "layout",
    logicCells: m.counts.logic ?? 0,
    logicArea,
    coreArea,
    ...(coreArea > 0
      ? { utilisation: logicArea / coreArea, flowUtilisation: flowArea / coreArea }
      : {}),
    die: { width: round(m.die[0], 3), height: round(m.die[1], 3) },
  };
}

/** How a layout measurement compares with the stats, in one line. */
export function agreement(stats: PriorFigures, layout: PriorFigures): string {
  const parts: string[] = [];
  if (stats.logicCells !== undefined && layout.logicCells !== undefined)
    parts.push(
      stats.logicCells === layout.logicCells
        ? `logic cells equal (${layout.logicCells})`
        : `logic cells ${layout.logicCells} against ${stats.logicCells}`,
    );
  if (stats.logicArea && layout.logicArea)
    parts.push(
      `logic area within ${pct(Math.abs(layout.logicArea - stats.logicArea) / stats.logicArea)}`,
    );
  if (stats.coreArea && layout.coreArea)
    parts.push(
      `core area within ${pct(Math.abs(layout.coreArea - stats.coreArea) / stats.coreArea)}`,
    );
  return parts.join(", ");
}

function pct(x: number): string {
  return `${(x * 100).toFixed(x < 0.001 ? 2 : 1)}%`;
}

// ---------------------------------------------------------------- reading a design

export interface PriorDeps {
  dirs: ResearchDirs;
  run: Runner;
  cwd: string;
  fetchFn?: FetchFn;
  /** The pinned KLayout's Python, when its environment is ready. */
  klayoutPython?: string;
  /** The largest layout file read, in bytes. */
  maxLayoutBytes: number;
  now?: () => Date;
}

interface IndexShuttle {
  id?: string;
  repo?: string;
  pdk?: string;
}

const NAME = /^[A-Za-z0-9_]{1,120}$/;

async function ghJson(d: PriorDeps, path: string): Promise<unknown> {
  const r = await d.run("gh", ["api", path], { cwd: d.cwd, timeoutMs: 60_000 });
  if (r.code !== 0)
    throw new Error(
      `gh api ${path}: ${(r.stderr || r.stdout).trim().split("\n").at(-1) ?? `exit ${r.code}`}`,
    );
  return JSON.parse(r.stdout) as unknown;
}

async function ghFile(
  d: PriorDeps,
  ownerRepo: string,
  path: string,
  ref: string,
): Promise<string | undefined> {
  try {
    const j = (await ghJson(d, `repos/${ownerRepo}/contents/${path}?ref=${ref}`)) as {
      content?: string;
      encoding?: string;
    };
    return j.content
      ? Buffer.from(j.content.replace(/\s/g, ""), "base64").toString("utf8")
      : undefined;
  } catch {
    return undefined;
  }
}

function cachePath(d: PriorDeps, ...parts: string[]): string {
  return join(d.dirs.root, "prior", ...parts);
}

/** A shuttle's repository from Tiny Tapeout's index ("ttgf26a" → TinyTapeout/tinytapeout-gf-26a). */
export async function shuttleRepo(
  d: PriorDeps,
  shuttle: string,
): Promise<{ ownerRepo: string; pdk: string }> {
  const top = (await cachedJson(
    `${TT_INDEX}index.json`,
    join(d.dirs.index, "index.json"),
    d.fetchFn ?? fetch,
    (d.now?.() ?? new Date()).getTime(),
  )) as { shuttles?: IndexShuttle[] };
  const s = (top.shuttles ?? []).find((x) => x.id === shuttle);
  const m = s?.repo
    ? /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(s.repo)
    : null;
  if (!s || !m)
    throw new Error(`Tiny Tapeout's index has no shuttle "${shuttle}" with a repository`);
  return { ownerRepo: m[1] as string, pdk: s.pdk ?? "" };
}

/**
 * A prior design's figures: the shuttle repository's stats when it has them, the layout measured
 * when KLayout is ready (a cross-check, or the figures when there are no stats). Cached by the
 * shuttle repository's commit, so the same design is read once.
 */
export async function priorDesign(
  d: PriorDeps,
  shuttle: string,
  project: string,
): Promise<PriorDesign> {
  if (!/^[a-z0-9]{2,20}$/.test(shuttle))
    throw new Error(`"${shuttle}" is not a shuttle id (ttgf26a, tt06)`);
  if (!NAME.test(project)) throw new Error(`"${project}" is not a top module name`);
  const { ownerRepo, pdk } = await shuttleRepo(d, shuttle);
  const head = (await ghJson(d, `repos/${ownerRepo}/commits/HEAD`)) as { sha?: string };
  const commit = head.sha ?? "";
  if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error(`${ownerRepo} gave no commit`);
  const cached = cachePath(d, "figures", ownerRepo.replace("/", "__"), commit, `${project}.json`);
  if (existsSync(cached)) {
    try {
      return JSON.parse(readFileSync(cached, "utf8")) as PriorDesign;
    } catch {
      // Read again.
    }
  }
  const folder = `projects/${project}`;
  const today = (d.now?.() ?? new Date()).toISOString().slice(0, 10);
  const out: PriorDesign = {
    shuttle,
    pdk,
    project,
    repo: ownerRepo,
    commit,
    folder,
    read: today,
    notes: [],
  };
  let listing: { name?: string; size?: number; type?: string }[] = [];
  try {
    const raw = await ghJson(d, `repos/${ownerRepo}/contents/${folder}?ref=${commit}`);
    if (Array.isArray(raw)) listing = raw as typeof listing;
  } catch {
    out.notes.push(`${ownerRepo} has no ${folder} at ${commit.slice(0, 12)}`);
  }
  const names = new Set(listing.map((f) => f.name ?? ""));
  const info = names.has("info.yaml")
    ? await ghFile(d, ownerRepo, `${folder}/info.yaml`, commit)
    : undefined;
  if (info) {
    try {
      const y = parseYaml(info) as { project?: { title?: string; tiles?: string } };
      if (typeof y.project?.title === "string") out.title = y.project.title.slice(0, 120);
      if (typeof y.project?.tiles === "string" && /^\d+x\d+$/.test(y.project.tiles))
        out.tiles = y.project.tiles;
    } catch {
      // A title and a tile size are conveniences.
    }
  }
  const pdkJson = names.has("pdk.json")
    ? await ghFile(d, ownerRepo, `${folder}/pdk.json`, commit)
    : undefined;
  if (pdkJson) {
    try {
      const p = (JSON.parse(pdkJson) as { PDK?: string }).PDK;
      if (typeof p === "string" && /^[\w.-]{2,40}$/.test(p)) out.pdk = p;
    } catch {
      // The index's PDK stands.
    }
  }
  const commitId = names.has("commit_id.json")
    ? await ghFile(d, ownerRepo, `${folder}/commit_id.json`, commit)
    : undefined;
  let clockPeriod: number | undefined;
  if (commitId) {
    try {
      const c = JSON.parse(commitId) as { repo?: string; commit?: string };
      const m =
        typeof c.repo === "string"
          ? /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(c.repo)
          : null;
      if (m && typeof c.commit === "string" && /^[0-9a-f]{40}$/.test(c.commit)) {
        out.origin = { repo: m[1] as string, commit: c.commit };
        const cfg = await ghFile(d, out.origin.repo, "src/config.json", c.commit);
        const p = cfg ? (JSON.parse(cfg) as { CLOCK_PERIOD?: unknown }).CLOCK_PERIOD : undefined;
        if (typeof p === "number" && p > 0 && p < 1e6) clockPeriod = p;
      }
    } catch {
      // The clock period is optional.
    }
  }
  // The stats: the harden's own metrics.
  const stats = await ghFile(d, ownerRepo, `${folder}/stats/metrics.csv`, commit);
  if (stats) out.stats = figuresFromMetrics(parseMetricsCsv(stats), "stats", clockPeriod);
  else out.notes.push(`no stats/metrics.csv in ${ownerRepo}/${folder} at ${commit.slice(0, 12)}`);
  // The layout: measured as a cross-check, or for the figures when there are no stats.
  const layoutName = [`${project}.oas`, `${project}.gds`].find((n) => names.has(n));
  if (!layoutName) out.notes.push(`no layout (${project}.oas or .gds) in ${ownerRepo}/${folder}`);
  else if (!d.klayoutPython)
    out.notes.push(
      "the layout was not measured: KLayout's environment is not set up (/view-chip or tapeloop doctor sets it up)",
    );
  else {
    const url = `https://raw.githubusercontent.com/${ownerRepo}/${commit}/${folder}/${layoutName}`;
    try {
      const file = await fetchLayout(d, url, layoutName);
      const r = await d.run(d.klayoutPython, ["-I", "-c", MEASURE_SCRIPT, file], {
        cwd: d.cwd,
        timeoutMs: 300_000,
      });
      if (r.code !== 0)
        throw new Error(`KLayout: ${(r.stderr.trim().split("\n").at(-1) ?? "").slice(0, 200)}`);
      const m = JSON.parse(r.stdout.trim().split("\n").at(-1) ?? "{}") as LayoutMeasure;
      const fig = figuresFromLayout(m);
      out.layout = {
        ...fig,
        file: url,
        ...(out.stats ? { agrees: agreement(out.stats, fig) } : {}),
      };
    } catch (err) {
      out.notes.push(
        `the layout was not measured: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
  mkdirSync(join(cached, ".."), { recursive: true });
  const tmp = `${cached}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmp, JSON.stringify(out, null, 2));
  renameSync(tmp, cached);
  return out;
}

/** Downloads a layout once, with the size cap; kept by its content's sha256 in the research cache. */
async function fetchLayout(d: PriorDeps, url: string, name: string): Promise<string> {
  const byUrl = cachePath(
    d,
    "layouts",
    `${createHash("sha256").update(url).digest("hex").slice(0, 32)}.json`,
  );
  if (existsSync(byUrl)) {
    try {
      const f = (JSON.parse(readFileSync(byUrl, "utf8")) as { file?: unknown }).file;
      if (typeof f === "string" && existsSync(f)) return f;
    } catch {
      // Corrupt index entry; fall through to re-download.
    }
  }
  let bytes: Buffer;
  try {
    bytes = (
      await download(url, {
        maxBytes: d.maxLayoutBytes,
        timeoutMs: 120_000,
        ...(d.fetchFn ? { fetchFn: d.fetchFn } : {}),
      })
    ).bytes;
  } catch (err) {
    if (err instanceof DownloadError && err.reason === "too-large")
      throw new Error(
        `the layout is over the ${Math.round(d.maxLayoutBytes / 1e6)} MB limit (research.maxDownloadMB)`,
      );
    throw err;
  }
  const ext = name.endsWith(".oas") ? "oas" : "gds";
  const file = cachePath(
    d,
    "layouts",
    `${createHash("sha256").update(bytes).digest("hex")}.${ext}`,
  );
  mkdirSync(join(file, ".."), { recursive: true });
  if (!existsSync(file)) {
    const tmpFile = `${file}.${process.pid}.${Date.now()}.tmp`;
    writeFileSync(tmpFile, bytes);
    renameSync(tmpFile, file);
  }
  const tmpIdx = `${byUrl}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmpIdx, JSON.stringify({ url, file }));
  renameSync(tmpIdx, byUrl);
  return file;
}

// ---------------------------------------------------------------- the table

function f0(n?: number): string {
  return n === undefined ? "not stated" : Math.round(n).toLocaleString("en-GB");
}
function fp(n?: number): string {
  return n === undefined ? "not stated" : `${(n * 100).toFixed(1)}%`;
}

/** The table's figures for one source, as cells: logic cells, utilisation, timing. */
export function figureCells(f: PriorFigures): {
  cells: string;
  utilisation: string;
  timing: string;
} {
  const at = f.clockPeriod ? ` at ${f.clockPeriod} ns` : "";
  const slack = (n: number) =>
    Math.abs(n) >= 1e30 ? "no constrained path" : `${n >= 0 ? "+" : ""}${n.toFixed(2)} ns`;
  const timing =
    f.source === "layout"
      ? "not available from the layout"
      : f.setupSlack === undefined
        ? "not stated"
        : f.slackIsWns
          ? `${f.setupSlack < 0 ? `worst negative slack ${f.setupSlack.toFixed(2)} ns` : "no setup violation (OpenLane reports 0, not the margin)"}${at}`
          : `setup ${slack(f.setupSlack)}, hold ${f.holdSlack === undefined ? "not stated" : slack(f.holdSlack)}${at}`;
  return { cells: f0(f.logicCells), utilisation: fp(f.utilisation), timing };
}

/**
 * The prior-designs row for a design: its tile size and PDK (and when that is not the project's
 * PDK, that its figures are not directly comparable), the figures from the best source with their
 * label, the link at the commit, and the date read.
 */
export function priorRow(p: PriorDesign, projectPdk?: string): string {
  const s = p.stats && p.stats.logicCells !== undefined ? p.stats : undefined;
  const f = s ?? p.layout;
  const c = f
    ? figureCells(f)
    : { cells: "not stated", utilisation: "not stated", timing: "not stated" };
  // Stats without a logic area (OpenLane 1): the utilisation is the layout's, and says so.
  let utilFrom = "";
  if (s && s.utilisation === undefined && p.layout?.utilisation !== undefined) {
    c.utilisation = figureCells(p.layout).utilisation;
    utilFrom = "; utilisation measured from the published layout";
  }
  const other = projectPdk && p.pdk && p.pdk !== projectPdk;
  const pdk = other ? `${p.pdk} (another PDK: not directly comparable)` : p.pdk;
  const link = `[${p.repo}@${p.commit.slice(0, 7)}](https://github.com/${p.repo}/tree/${p.commit}/${p.folder})`;
  const label = f ? FIGURE_LABEL[f.source] : "none found";
  const cross = s && p.layout?.agrees ? `; layout cross-check: ${p.layout.agrees}` : "";
  return `| ${p.title ?? p.project} | ${p.shuttle}, ${pdk} | ${p.tiles ?? "not stated"} | ${c.cells} | ${c.utilisation} | ${c.timing} | ${label}${utilFrom}${cross}, ${link}, read ${p.read} |`;
}

export const PRIOR_TABLE_HEAD = [
  "| Design | Shuttle, PDK | Tile size | Logic cells | Utilisation | Timing at its clock | Figures from |",
  "|---|---|---|---|---|---|---|",
];
