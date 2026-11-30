/**
 * Silicon art's layer and rules for each PDK (ADR 0013), from data/art.json. Every value there
 * cites its file and line; this module only reads and checks it, and works out the numbers the
 * converter needs for a square size.
 *
 * A picture becomes squares of one size on one grid. Two squares side by side merge, so a shape is
 * at least one square wide; two squares with an empty square between them are one square apart; an
 * isolated square or hole has one square's area.
 *
 * - The whole square (`wholeSquare`) is at least the width, every spacing (the wide-metal ones too),
 *   and the square roots of the minimum area and hole area: every shape is legal on its own, as
 *   long as no two squares touch only at a corner. Art at or above it is made exactly as before the
 *   smaller squares, so art applied then keeps its files byte for byte.
 * - The smallest square (`minSquare`, the default since ADR 0013's 2026-11-30 amendment on smaller squares) is only the width, the spacing
 *   and any wide-spacing rule a two-square line already triggers (IHP's Mn.e). Below the whole square
 *   the art is legal after clean-up (`squareRules`, convert.ts): every shape at least `nShape`
 *   squares, every enclosed hole at least `nHole`, and holes on a lattice so no solid area reaches
 *   the smallest width a rule limits (the slot rules, and the wide-spacing rules the square does
 *   not meet). ADR 0013, Amendments, 2026-11-30, smaller squares.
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

type Need = { size: number; from: ArtRule[] };
function largest(): { need: Need; consider: (value: number, rule: ArtRule) => void } {
  const need: Need = { size: 0, from: [] };
  return {
    need,
    consider(value, rule) {
      if (value > need.size + 1e-12) {
        need.size = value;
        need.from = [rule];
      } else if (Math.abs(value - need.size) <= 1e-12) need.from.push(rule);
    },
  };
}

/**
 * The square every shape is legal at on its own (see above): the only square before 2026-11-30
 * (sky130A 0.49 µm, ihp-sg13cmos5l 0.6 µm, gf180mcuD 0.38 µm).
 */
export function wholeSquare(p: ArtPdk): Need {
  const { need, consider } = largest();
  for (const r of p.rules) {
    if (r.value === undefined) continue;
    if (r.kind === "width" || r.kind === "space" || r.kind === "wideSpace") consider(r.value, r);
    else if (r.kind === "area" || r.kind === "holeArea") consider(Math.sqrt(r.value), r);
  }
  return { size: ceilToGrid(need.size, p.grid), from: need.from };
}

/**
 * The smallest square: the width, the spacing, and every wide-spacing rule whose "wider than"
 * a two-square line already exceeds (sky130A 0.3 µm, ihp-sg13cmos5l 0.24 µm, gf180mcuD 0.28 µm).
 * Below the whole square the art is legal after clean-up (`squareRules`).
 */
export function minSquare(p: ArtPdk): Need {
  const { need, consider } = largest();
  for (const r of p.rules)
    if ((r.kind === "width" || r.kind === "space") && r.value !== undefined) consider(r.value, r);
  const wide = p.rules
    .filter((r) => r.kind === "wideSpace" && r.value !== undefined && r.over !== undefined)
    .sort((a, b) => (a.over ?? 0) - (b.over ?? 0));
  for (const r of wide)
    if ((r.over ?? 0) < 2 * ceilToGrid(need.size, p.grid) - 1e-9) consider(r.value ?? 0, r);
  return { size: ceilToGrid(need.size, p.grid), from: need.from };
}

/** What a square size asks of the art (ADR 0013, Amendments, 2026-11-30, smaller squares). */
export interface SquareRules {
  /** µm. */
  square: number;
  /** At or above the whole square: every shape legal on its own, made as before the smaller squares. */
  whole: boolean;
  /** The smallest shape and enclosed hole, in squares (1: any). */
  nShape: number;
  nHole: number;
  /** The rules nShape and nHole come from. */
  shapeRule?: ArtRule;
  holeRule?: ArtRule;
  /** The widest solid metal allowed, µm, and the rules that set it; undefined: no limit. */
  limit?: number;
  limitRules: ArtRule[];
  /** Squares across the limit, the side of a lattice hole in squares, and the lattice's period. */
  k?: number;
  holeSize: number;
  period?: number;
}

const EPS = 1e-9;

/**
 * The numbers a square size needs. At or above the whole square: one-square holes for the slot
 * rule, every holePeriod squares, as before. Below it: shapes and holes from the area rules; the
 * limit is the smallest of the slot rules and of the wide-spacing rules the square does not meet
 * (their "wider than"); holes h × h (h² ≥ nHole), each with a ring of metal, every k − h − 1
 * squares, so every solid k-window holds one.
 */
export function squareRules(p: ArtPdk, square: number): SquareRules {
  const whole = square >= wholeSquare(p).size - EPS;
  const slot = p.rules.find((r) => r.kind === "slot" && r.value !== undefined);
  if (whole) {
    const limit = slot?.value;
    const out: SquareRules = { square, whole, nShape: 1, nHole: 1, limitRules: [], holeSize: 1 };
    if (slot && limit !== undefined) {
      const k = Math.ceil(limit / square - EPS);
      Object.assign(out, { limit, k, period: Math.max(2, k - 2), limitRules: [slot] });
    }
    return out;
  }
  const area = p.rules.find((r) => r.kind === "area" && r.value !== undefined);
  const holeArea = p.rules.find((r) => r.kind === "holeArea" && r.value !== undefined);
  const count = (r: ArtRule | undefined) =>
    r ? Math.max(1, Math.ceil((r.value as number) / (square * square) - EPS)) : 1;
  const nShape = count(area);
  const nHole = count(holeArea);
  const limits: { at: number; rule: ArtRule }[] = [];
  if (slot) limits.push({ at: slot.value as number, rule: slot });
  for (const r of p.rules)
    if (r.kind === "wideSpace" && r.over !== undefined && (r.value ?? 0) > square + EPS)
      limits.push({ at: r.over, rule: r });
  let holeSize = 1;
  while (holeSize * holeSize < nHole) holeSize++;
  const out: SquareRules = {
    square,
    whole,
    nShape,
    nHole,
    ...(area && nShape > 1 ? { shapeRule: area } : {}),
    ...(holeArea && nHole > 1 ? { holeRule: holeArea } : {}),
    limitRules: [],
    holeSize,
  };
  if (limits.length > 0) {
    const limit = Math.min(...limits.map((l) => l.at));
    const k = Math.ceil(limit / square - EPS);
    out.limit = limit;
    out.limitRules = limits.filter((l) => l.at <= limit + EPS).map((l) => l.rule);
    out.k = k;
    out.period = Math.max(holeSize + 1, k - holeSize - 1);
  }
  return out;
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
