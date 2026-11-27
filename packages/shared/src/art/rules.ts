/**
 * Silicon art's layer and rules for each PDK (ADR 0013), from data/art.json. Every value there
 * cites its file and line; this module only reads and checks it, and works out the one number the
 * converter needs: the smallest square that is legal on its own.
 *
 * A picture becomes squares of one size on one grid. Two squares side by side merge, so a shape is
 * at least one square wide; two squares with an empty square between them are one square apart; an
 * isolated square or hole has one square's area. So a square at least as large as the width, every
 * spacing (the wide-metal ones too, since a one-square gap can sit beside a large solid area), the
 * square root of the minimum area and of the minimum hole area makes every shape legal, as long as
 * no two squares touch only at a corner (convert.ts never lets them).
 */
import { readDataJson } from "../data.js";

export interface ArtCite {
  file: string;
  lines: string;
  /** "pdk": the PDK at its precheck version; "tt-support-tools": the precheck image's commit. */
  at: "pdk" | "tt-support-tools" | "web";
  quote: string;
}

export type ArtRuleKind =
  | "width"
  | "space"
  | "wideSpace"
  | "area"
  | "holeArea"
  | "angle"
  | "slot"
  | "density";

export interface ArtRule {
  id: string;
  kind: ArtRuleKind;
  /** µm, µm² or degrees; for "slot", the widest solid metal in µm. */
  value?: number;
  /** wideSpace: applies next to metal wider than this, in µm. */
  over?: number;
  /** density: percentages, and what they apply over. */
  min?: number;
  max?: number;
  scope?: string;
  /** Whether CI's precheck checks it. */
  precheck: boolean;
  words: string;
  cite: ArtCite[];
}

export interface ArtPdk {
  pdk: string;
  layer: {
    name: string;
    lyp: string;
    gds: [number, number];
    lef: string;
    cite: ArtCite[];
    conflict?: string;
  };
  boundary: { lyp: string; gds: [number, number]; cite: ArtCite[] };
  above: string;
  grid: number;
  rules: ArtRule[];
  checks: string[];
  /** The PDK's size on disk at its precheck version, for the download dialog. */
  checkPdkSize: string;
}

export interface ArtData {
  checked: string;
  corridorMargin: number;
  pinBand: number;
  pdks: Record<string, ArtPdk>;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

const KINDS: readonly ArtRuleKind[] = [
  "width",
  "space",
  "wideSpace",
  "area",
  "holeArea",
  "angle",
  "slot",
  "density",
];

function cites(v: unknown, where: string): ArtCite[] {
  if (!Array.isArray(v) || v.length === 0) throw new Error(`${where}.cite must list sources`);
  return v.map((c, i) => {
    if (!isRecord(c)) throw new Error(`${where}.cite[${i}] must be an object`);
    const at = c.at;
    if (at !== "pdk" && at !== "tt-support-tools" && at !== "web")
      throw new Error(`${where}.cite[${i}].at must be pdk, tt-support-tools or web`);
    if (typeof c.file !== "string" || typeof c.lines !== "string" || typeof c.quote !== "string")
      throw new Error(`${where}.cite[${i}] needs file, lines and quote`);
    if (at !== "web" && !/^\d+(?:-\d+)?(?:,\d+(?:-\d+)?)*$/.test(c.lines))
      throw new Error(`${where}.cite[${i}].lines must name lines`);
    return { file: c.file, lines: c.lines, at, quote: c.quote };
  });
}

const num = (v: unknown, where: string): number => {
  if (typeof v !== "number" || !Number.isFinite(v) || v < 0)
    throw new Error(`${where} must be a number`);
  return v;
};

export function parseArtData(json: unknown): ArtData {
  if (!isRecord(json)) throw new Error("art.json must be an object");
  const placement = json.placement;
  if (!isRecord(placement)) throw new Error("art.json: placement must be an object");
  if (!isRecord(json.pdks)) throw new Error("art.json: pdks must be an object");
  const pdks: Record<string, ArtPdk> = {};
  for (const [pdk, raw] of Object.entries(json.pdks)) {
    const w = `art.json pdks.${pdk}`;
    if (!isRecord(raw)) throw new Error(`${w} must be an object`);
    const layer = raw.layer;
    const boundary = raw.boundary;
    const grid = raw.grid;
    if (!isRecord(layer) || !isRecord(boundary) || !isRecord(grid))
      throw new Error(`${w} needs layer, boundary and grid`);
    const pair = (v: unknown, where: string): [number, number] => {
      if (!Array.isArray(v) || v.length !== 2 || !v.every((n) => Number.isInteger(n)))
        throw new Error(`${where} must be [layer, datatype]`);
      return [v[0] as number, v[1] as number];
    };
    const rules: ArtRule[] = [];
    if (!Array.isArray(raw.rules)) throw new Error(`${w}.rules must be a list`);
    for (const [i, r] of raw.rules.entries()) {
      const rw = `${w}.rules[${i}]`;
      if (!isRecord(r)) throw new Error(`${rw} must be an object`);
      if (typeof r.id !== "string" || !KINDS.includes(r.kind as ArtRuleKind))
        throw new Error(`${rw} needs an id and a known kind`);
      const rule: ArtRule = {
        id: r.id,
        kind: r.kind as ArtRuleKind,
        precheck: r.precheck === true,
        words: typeof r.words === "string" ? r.words : "",
        cite: cites(r.cite, rw),
      };
      if (r.value !== undefined) rule.value = num(r.value, `${rw}.value`);
      if (r.over !== undefined) rule.over = num(r.over, `${rw}.over`);
      if (r.min !== undefined) rule.min = num(r.min, `${rw}.min`);
      if (r.max !== undefined) rule.max = num(r.max, `${rw}.max`);
      if (typeof r.scope === "string") rule.scope = r.scope;
      if (rule.kind !== "density" && rule.value === undefined)
        throw new Error(`${rw} needs a value`);
      rules.push(rule);
    }
    pdks[pdk] = {
      pdk,
      layer: {
        name: String(layer.name),
        lyp: String(layer.lyp),
        gds: pair(layer.gds, `${w}.layer.gds`),
        lef: String(layer.lef),
        cite: cites(layer.cite, `${w}.layer`),
        ...(typeof layer.conflict === "string" ? { conflict: layer.conflict } : {}),
      },
      boundary: {
        lyp: String(boundary.lyp),
        gds: pair(boundary.gds, `${w}.boundary.gds`),
        cite: cites(boundary.cite, `${w}.boundary`),
      },
      above: String(raw.above ?? ""),
      grid: num(grid.value, `${w}.grid.value`),
      rules,
      checks: Array.isArray(raw.checks) ? raw.checks.map(String) : [],
      checkPdkSize: typeof raw.checkPdkSize === "string" ? raw.checkPdkSize : "several GB",
    };
  }
  return {
    checked: String(json.checked),
    corridorMargin: num(placement.corridorMargin, "art.json placement.corridorMargin"),
    pinBand: num(placement.pinBand, "art.json placement.pinBand"),
    pdks,
  };
}

let cached: ArtData | undefined;
export function loadArtData(dir?: string): ArtData {
  if (dir) return parseArtData(readDataJson("art.json", dir));
  cached ??= parseArtData(readDataJson("art.json"));
  return cached;
}

/** The art layer and rules for a PDK, or undefined when TapeLoop has none for it. */
export function artPdk(pdk: string, data: ArtData = loadArtData()): ArtPdk | undefined {
  return data.pdks[pdk];
}

/** Rounds up to the grid, in whole grid steps (no floating-point residue). */
export function ceilToGrid(um: number, grid: number): number {
  const steps = Math.ceil(um / grid - 1e-9);
  return roundUm(steps * grid);
}

/** A length in µm rounded to the nanometre, so sums of grid steps compare exactly. */
export function roundUm(um: number): number {
  return Math.round(um * 1000) / 1000;
}

/** The rules the square size comes from, and the size itself: legal on its own (see above). */
export function minSquare(p: ArtPdk): { size: number; from: ArtRule[] } {
  let need = 0;
  const from: ArtRule[] = [];
  const consider = (value: number, rule: ArtRule) => {
    if (value > need + 1e-12) {
      need = value;
      from.length = 0;
      from.push(rule);
    } else if (Math.abs(value - need) <= 1e-12) from.push(rule);
  };
  for (const r of p.rules) {
    if (r.value === undefined) continue;
    if (r.kind === "width" || r.kind === "space" || r.kind === "wideSpace") consider(r.value, r);
    else if (r.kind === "area" || r.kind === "holeArea") consider(Math.sqrt(r.value), r);
  }
  return { size: ceilToGrid(need, p.grid), from };
}

/**
 * The largest square the rules leave room for. Where a rule limits solid metal (GF's slotting, sky130's
 * 3 µm), holes keep every solid area under the limit, and that needs a solid window of the limit to
 * be at least four squares across: so a square is at most a quarter of the limit (sky130A: 0.75 µm).
 * Otherwise 10 µm, larger than any tile's art needs.
 */
export function maxSquare(p: ArtPdk): number {
  const limit = p.rules.find((r) => r.kind === "slot")?.value;
  if (limit === undefined) return 10;
  return Math.floor(limit / 4 / p.grid + 1e-9) * p.grid;
}

/** The largest spacing any rule asks for: what a power stripe's corridor keeps on each side. */
export function maxSpacing(p: ArtPdk): number {
  return Math.max(
    0,
    ...p.rules.filter((r) => r.kind === "space" || r.kind === "wideSpace").map((r) => r.value ?? 0),
  );
}

/** The widest solid metal allowed (GF's slotting rule), or undefined. */
export function slotLimit(p: ArtPdk): number | undefined {
  return p.rules.find((r) => r.kind === "slot")?.value;
}

export function densityRule(p: ArtPdk): ArtRule | undefined {
  return p.rules.find((r) => r.kind === "density");
}
