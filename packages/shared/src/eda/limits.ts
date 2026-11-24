/**
 * Analog pass criteria (ADR 0004, Amendments, 2026-11-25). The limits of every measurement are
 * declared once, in the Verification section of docs/spec.md, in one table:
 *
 *   | Testbench | Stage | Measurement | Min | Max | Unit |
 *   |---|---|---|---|---|---|
 *   | sim/tb_divider.spice | simulation | vout | 0.85 | 0.95 | V |
 *
 * Testbenches hold only `.meas` statements named like the Measurement column, never a number, so
 * the spec and a testbench cannot disagree. The testbenches named in the table are the project's
 * declared testbenches: only a run of all of them records stage evidence. Min and Max are numbers
 * in the row's unit with SPICE scale suffixes (f p n u m k meg g t; `m` is milli, `meg` mega, as in
 * SPICE); `—` (or `-`, or empty) leaves that side open. A row with both sides open declares the
 * measurement without judging it.
 *
 * The table is read from the Verification heading alone, whatever other sections the spec has, so
 * an imported design with only that section can pass simulation.
 */
import { markdownSections } from "../project/markdown.js";

export const SIM_STAGES = ["simulation", "post-layout-sim"] as const;
export type SimStage = (typeof SIM_STAGES)[number];

export const SPEC_PATH = "docs/spec.md";
export const LIMITS_SECTION = "Verification";
export const LIMITS_COLUMNS = ["Testbench", "Stage", "Measurement", "Min", "Max", "Unit"] as const;

export interface LimitRow {
  testbench: string;
  stage: SimStage;
  /** As written; matched against ngspice's names ignoring case. */
  measurement: string;
  min?: number;
  max?: number;
  /** The cells as written, for reports ("850m"). */
  minText: string;
  maxText: string;
  unit: string;
  /** 1-based line in docs/spec.md. */
  line: number;
}

export interface LimitsProblem {
  message: string;
  /** 1-based line in docs/spec.md. */
  line?: number;
}

export interface SimLimits {
  /** True when the spec has a Verification section holding the limits table. */
  table: boolean;
  rows: LimitRow[];
  problems: LimitsProblem[];
}

/** Powers of ten for SPICE scale suffixes, applied in the decimal string so 950m is exactly 0.95. */
const EXPONENT: Record<string, number> = {
  f: -15,
  p: -12,
  n: -9,
  u: -6,
  µ: -6,
  m: -3,
  k: 3,
  meg: 6,
  g: 9,
  t: 12,
};

const OPEN = new Set(["", "—", "–", "-", "n/a", "none"]);

/** A SPICE number: "0.85", "850m", "1.2e-3", "4meg". Undefined when it is not one. */
export function spiceNumber(text: string): number | undefined {
  const m = /^([+-]?(?:\d+\.?\d*|\.\d+))(?:e([+-]?\d+))?(meg|[fpnuµmkgt])?$/i.exec(text.trim());
  if (!m) return undefined;
  const exp = Number(m[2] ?? 0) + (m[3] ? (EXPONENT[m[3].toLowerCase()] ?? 0) : 0);
  const n = Number(`${m[1]}e${exp}`);
  return Number.isFinite(n) ? n : undefined;
}

function cells(line: string): string[] | undefined {
  const t = line.trim();
  if (!t.startsWith("|")) return undefined;
  const inner = t.replace(/^\|/, "").replace(/\|\s*$/, "");
  return inner.split("|").map((c) => c.trim());
}

const unquote = (c: string) => c.replace(/^`(.*)`$/, "$1").trim();
const isSeparator = (cs: string[]) => cs.every((c) => /^:?-{2,}:?$/.test(c));

/** Reads the limits table from the text of docs/spec.md. */
export function parseSimLimits(specText: string): SimLimits {
  const out: SimLimits = { table: false, rows: [], problems: [] };
  for (const section of markdownSections(specText, LIMITS_SECTION)) {
    let header: number[] | undefined;
    section.lines.forEach((raw, i) => {
      const line = section.start + i + 1;
      const cs = cells(raw);
      if (!cs) {
        header = undefined;
        return;
      }
      if (!header) {
        const names = cs.map((c) => c.toLowerCase());
        const idx = LIMITS_COLUMNS.map((c) => names.indexOf(c.toLowerCase()));
        if (idx.every((x) => x >= 0)) {
          header = idx;
          out.table = true;
        }
        return;
      }
      if (isSeparator(cs)) return;
      const [tb, st, me, mn, mx, un] = header.map((k) => unquote(cs[k] ?? ""));
      const problems: string[] = [];
      if (!tb) problems.push("the Testbench cell is empty");
      if (!SIM_STAGES.includes(st as SimStage))
        problems.push(`Stage is "${st}"; it must be ${SIM_STAGES.join(" or ")}`);
      if (!me || !/^[A-Za-z_][\w.]*$/.test(me))
        problems.push(`Measurement "${me}" is not a .meas name`);
      const bound = (text: string, side: string) => {
        if (OPEN.has(text.toLowerCase())) return undefined;
        const n = spiceNumber(text);
        if (n === undefined)
          problems.push(`${side} "${text}" is not a number (use SPICE suffixes, or — for none)`);
        return n;
      };
      const min = bound(mn ?? "", "Min");
      const max = bound(mx ?? "", "Max");
      if (min !== undefined && max !== undefined && min > max)
        problems.push(`Min ${mn} is above Max ${mx}`);
      if (problems.length > 0) {
        out.problems.push({ message: `Limits row: ${problems.join("; ")}.`, line });
        return;
      }
      out.rows.push({
        testbench: (tb as string).replace(/^\.\//, ""),
        stage: st as SimStage,
        measurement: me as string,
        ...(min === undefined ? {} : { min }),
        ...(max === undefined ? {} : { max }),
        minText: mn as string,
        maxText: mx as string,
        unit: un ?? "",
        line,
      });
    });
  }
  if (out.table && out.rows.length === 0 && out.problems.length === 0)
    out.problems.push({ message: "The limits table has no rows." });
  return out;
}

/** The testbenches declared for a stage, in table order. */
export function declaredTestbenches(limits: SimLimits, stage: SimStage): string[] {
  return [...new Set(limits.rows.filter((r) => r.stage === stage).map((r) => r.testbench))];
}

/** What to add when nothing is declared for a stage: the exact table and where it goes. */
export function nothingDeclaredMessage(stage: SimStage): string {
  const example = stage === "simulation" ? "sim/tb.spice" : "sim/tb_post_layout.spice";
  return `No testbench is declared for ${stage}. Add a "## ${LIMITS_SECTION}" section to ${SPEC_PATH} with the table | ${LIMITS_COLUMNS.join(" | ")} | and one row per measurement your testbench's .meas lines produce, e.g. | ${example} | ${stage} | vout | 0.85 | 0.95 | V |. The other spec sections are not needed.`;
}

export type RowVerdict = "inside" | "outside" | "missing" | "not judged";

export interface Judgement {
  testbench: string;
  measurement: string;
  value?: number;
  /** The value as ngspice printed it. */
  printed?: string;
  min?: string;
  max?: string;
  unit: string;
  verdict: RowVerdict;
  /** Where the row is: docs/spec.md:<line>. */
  declared: string;
}

export type SimVerdict = "passed" | "failed" | "not judged";

/** A row's verdict for the measurements one testbench run produced. */
export function judgeRow(row: LimitRow, measurements: Record<string, string>): Judgement {
  const key = Object.keys(measurements).find(
    (k) => k.toLowerCase() === row.measurement.toLowerCase(),
  );
  const printed = key === undefined ? undefined : measurements[key];
  const value = printed === undefined ? undefined : Number(printed);
  const base = {
    testbench: row.testbench,
    measurement: row.measurement,
    ...(printed === undefined ? {} : { printed }),
    ...(row.min === undefined ? {} : { min: row.minText }),
    ...(row.max === undefined ? {} : { max: row.maxText }),
    unit: row.unit,
    declared: `${SPEC_PATH}:${row.line}`,
  };
  if (value === undefined || !Number.isFinite(value)) return { ...base, verdict: "missing" };
  if (row.min === undefined && row.max === undefined)
    return { ...base, value, verdict: "not judged" };
  const inside =
    (row.min === undefined || value >= row.min) && (row.max === undefined || value <= row.max);
  return { ...base, value, verdict: inside ? "inside" : "outside" };
}

/**
 * The verdict over every row judged: failed when any measurement is outside its limits or was not
 * produced; passed only when every row is inside; otherwise (some or all rows without limits, or
 * no rows) not judged.
 */
export function overallVerdict(judgements: readonly Judgement[]): SimVerdict {
  if (judgements.some((j) => j.verdict === "outside" || j.verdict === "missing")) return "failed";
  if (judgements.length > 0 && judgements.every((j) => j.verdict === "inside")) return "passed";
  return "not judged";
}
