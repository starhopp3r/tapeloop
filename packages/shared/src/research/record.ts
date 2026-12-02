/**
 * The research record (ADR 0014): `docs/research.md` in the project, and what `.tapeloop/project.json`
 * says about it. Research is advisory and never a stage: it shows in tt_status and the dashboard as
 * done, none, or older than the spec, and never counts towards readiness.
 *
 * The report's shape is fixed so later skills can read just its brief: a title and date, a two-sentence
 * summary, a brief of at most one page, findings by sub-question, "Conflicts with what we agreed",
 * "Unresolved", "Documents not read" and the sources with the date each was read. A later question
 * adds a dated section ("## Added <date>: <question>") and the brief is rewritten.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PROJECT_FILE, parseManifest, writeFileAtomic } from "../project/manifest.js";
import { markdownSections, sectionHasText } from "../project/markdown.js";

export const REPORT_FILE = "docs/research.md";
export const SPEC_FILE = "docs/spec.md";

/** The report's sections, in order, as level-2 headings. */
export const REPORT_SECTIONS = [
  "Summary",
  "Brief",
  "Findings",
  "Follow-up pass",
  "Conflicts with what we agreed",
  "Unresolved",
  "Angles left out",
  "Documents not read",
  "Sources",
] as const;

/** The six angles a chip design is researched from (TRACKS.md). */
export const RESEARCH_ANGLES = [
  "prior art",
  "architecture",
  "standards",
  "limits",
  "verification",
  "pitfalls",
] as const;
export type ResearchAngle = (typeof RESEARCH_ANGLES)[number];

/** The angle a free-text label names ("Prior art", "standards (protocol)"), if one. */
export function angleOf(label: string): ResearchAngle | undefined {
  const l = label.toLowerCase();
  return RESEARCH_ANGLES.find((a) => l.includes(a));
}

/** Angles the report's "Angles left out" section does not name. */
export function missingLeftOutAngles(report: string, leftOut: readonly string[]): string[] {
  const s = markdownSections(report, "Angles left out").find((x) => x.title === "Angles left out");
  const text = (s?.lines.join("\n") ?? "").toLowerCase();
  return leftOut.filter((a) => !text.includes(a.toLowerCase()));
}

/** The brief stays within a page. */
export const BRIEF_MAX_WORDS = 600;

/**
 * What is wrong with a report's shape; empty when it has every section and a dated title. A deep
 * report has its own sections (depth.ts, DEEP_REPORT_SECTIONS).
 */
export function reportProblems(
  text: string,
  sections: readonly string[] = REPORT_SECTIONS,
): string[] {
  const problems: string[] = [];
  if (!/^# .+/m.test(text)) problems.push('no title ("# Research: <the question>")');
  if (!/\b(20\d\d-\d\d-\d\d)\b/.test(text.split("\n").slice(0, 6).join("\n")))
    problems.push("no date (YYYY-MM-DD) in the first lines");
  for (const name of sections) {
    const s = markdownSections(text, name).find(
      (x) => x.title.toLowerCase() === name.toLowerCase(),
    );
    if (!s) problems.push(`no "## ${name}" section`);
    else if (!sectionHasText(s))
      problems.push(`"## ${name}" is empty (write "None." when there is nothing)`);
  }
  if (reportFindings(text).length === 0)
    problems.push(
      'the findings carry no ids: number each one "**F1.1**", with an anchor, as REPORT.md shows',
    );
  const brief = markdownSections(text, "Brief").find((x) => x.title === "Brief");
  if (brief) {
    const n = brief.lines.join(" ").split(/\s+/).filter(Boolean).length;
    if (n > BRIEF_MAX_WORDS)
      problems.push(`the brief has ${n} words; keep it under ${BRIEF_MAX_WORDS}`);
  }
  const summary = markdownSections(text, "Summary").find((x) => x.title === "Summary");
  if (summary) {
    const sentences = summary.lines
      .join(" ")
      .split(/(?<=[.!?])\s+/)
      .filter((s) => s.trim().length > 2);
    if (sentences.length > 3)
      problems.push(`the summary has ${sentences.length} sentences; it should have two`);
  }
  return problems;
}

/** A finding's id in the report, `**F2.1**`: sub-question 2, finding 1. */
const FINDING = /\*\*F(\d+)\.(\d+)\*\*([^\n]*)/g;

export interface ResearchFinding {
  id: string;
  /** Its figure is a claim: from the web or a document, not yet confirmed by TapeLoop's tools. */
  claim: boolean;
  /** Its figure was read by OCR. */
  ocr: boolean;
}

/** The findings the report numbers, with their marks. */
export function reportFindings(text: string): ResearchFinding[] {
  const out: ResearchFinding[] = [];
  for (const m of text.matchAll(FINDING)) {
    const rest = (m[3] ?? "").toLowerCase();
    out.push({
      id: `F${m[1]}.${m[2]}`,
      claim: /\(claim\b|claim\)/.test(rest),
      ocr: /read by ocr/.test(rest),
    });
  }
  return out;
}

/** The spec's citations of findings: `research [F2.1](research.md#f2-1)`, each with its line. */
export function specCitations(
  spec: string,
): { id: string; line: string; lineNumber: number; index: number }[] {
  const out: { id: string; line: string; lineNumber: number; index: number }[] = [];
  spec.split("\n").forEach((line, i) => {
    for (const m of line.matchAll(/research,?\s*\[?F(\d+)\.(\d+)\]?/gi))
      out.push({ id: `F${m[1]}.${m[2]}`, line, lineNumber: i + 1, index: m.index ?? 0 });
  });
  return out;
}

/**
 * What is wrong with the spec's citations of the report: a finding that does not exist, or a
 * finding marked as a claim or as read by OCR whose citation does not say so.
 */
export function citationProblems(spec: string, report: string): string[] {
  const findings = new Map(reportFindings(report).map((f) => [f.id, f]));
  const problems: string[] = [];
  for (const c of specCitations(spec)) {
    const f = findings.get(c.id);
    if (!f) {
      problems.push(
        `docs/spec.md:${c.lineNumber} cites ${c.id}, which docs/research.md does not have`,
      );
      continue;
    }
    const near = c.line.slice(c.index, c.index + 90).toLowerCase();
    if (f.claim && !near.includes("claim"))
      problems.push(`docs/spec.md:${c.lineNumber} rests on ${c.id}, a claim, without saying so`);
    if (f.ocr && !near.includes("ocr"))
      problems.push(
        `docs/spec.md:${c.lineNumber} rests on ${c.id}, read by OCR, without saying so`,
      );
  }
  return problems;
}

/** The brief's text, which later skills read instead of the whole report, whatever the depth. */
export function reportBrief(text: string): string | undefined {
  const s = markdownSections(text, "Brief").find((x) => x.title === "Brief");
  return s ? s.lines.join("\n").trim() : undefined;
}

export interface ResearchSection {
  date: string;
  question: string;
}

export interface ResearchRecord {
  report: string;
  /** The first research's date, YYYY-MM-DD. */
  date: string;
  question: string;
  /** What it was based on: the spec's decisions at the time. */
  basedOn: { spec: string; decisions: string | null; note: string };
  /** Later questions, each a dated section of the report. */
  sections: ResearchSection[];
  /** "partial" when gathering was cancelled or stopped at the credit cap. */
  completeness: "complete" | "partial";
  /** Firecrawl credits the research spent in all. */
  credits: number;
  /** Quick, Standard or Deep (ADR 0014, Amendments, 2026-11-30); absent before depths. */
  depth?: "quick" | "standard" | "deep";
  /** What the run did: rounds, tracks, distinct sources read and their origins. */
  method?: { rounds: number; tracks: number; sources: number; origins: number; stop?: string };
}

/** sha256 of the spec's "Decisions" section: what the research was based on. */
export function decisionsDigest(root: string): string | null {
  const p = join(root, SPEC_FILE);
  if (!existsSync(p)) return null;
  const s = markdownSections(readFileSync(p, "utf8"), "Decisions")[0];
  if (!s) return null;
  return createHash("sha256").update(s.lines.join("\n").trim()).digest("hex").slice(0, 16);
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** The record from project.json, or undefined when there is none or it cannot be read. */
export function readResearchRecord(root: string): ResearchRecord | undefined {
  const path = join(root, PROJECT_FILE);
  if (!existsSync(path)) return undefined;
  try {
    const r = (JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>).research;
    if (!isRecord(r) || typeof r.date !== "string" || typeof r.report !== "string")
      return undefined;
    const b = isRecord(r.basedOn) ? r.basedOn : {};
    return {
      report: r.report,
      date: r.date,
      question: typeof r.question === "string" ? r.question : "",
      basedOn: {
        spec: typeof b.spec === "string" ? b.spec : SPEC_FILE,
        decisions: typeof b.decisions === "string" ? b.decisions : null,
        note: typeof b.note === "string" ? b.note : "",
      },
      sections: Array.isArray(r.sections)
        ? (r.sections as unknown[]).filter(isRecord).map((s) => ({
            date: String(s.date ?? ""),
            question: String(s.question ?? ""),
          }))
        : [],
      completeness: r.completeness === "partial" ? "partial" : "complete",
      credits: typeof r.credits === "number" ? r.credits : 0,
      ...(r.depth === "quick" || r.depth === "standard" || r.depth === "deep"
        ? { depth: r.depth }
        : {}),
      ...(isRecord(r.method) &&
      typeof r.method.rounds === "number" &&
      typeof r.method.tracks === "number" &&
      typeof r.method.sources === "number" &&
      typeof r.method.origins === "number"
        ? {
            method: {
              rounds: r.method.rounds,
              tracks: r.method.tracks,
              sources: r.method.sources,
              origins: r.method.origins,
              ...(typeof r.method.stop === "string" ? { stop: r.method.stop } : {}),
            },
          }
        : {}),
    };
  } catch {
    return undefined;
  }
}

/** Writes the record into project.json, keeping every other key. Throws without a usable project.json. */
export function writeResearchRecord(root: string, record: ResearchRecord): void {
  const path = join(root, PROJECT_FILE);
  const raw = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
  parseManifest(raw);
  writeFileAtomic(path, `${JSON.stringify({ ...raw, research: record }, null, 2)}\n`);
}

export interface ResearchState {
  status: "none" | "done" | "older";
  record?: ResearchRecord;
  /** One line for tt_status and the dashboard. */
  line: string;
}

/**
 * Done, none, or older than the spec. Older: the spec's decisions changed since the research was
 * based on them, and the spec does not cite the research's latest brief (to-spec cites it when it
 * uses the research, so a spec written from it is not "newer").
 */
export function researchState(root: string): ResearchState {
  const record = readResearchRecord(root);
  if (!record)
    return {
      status: "none",
      line: "none (/skill:deep-research)",
    };
  const latest = [record.date, ...record.sections.map((s) => s.date)].sort().at(-1) ?? record.date;
  const reportThere = existsSync(join(root, record.report));
  const partial = record.completeness === "partial" ? ", partial" : "";
  if (!reportThere)
    return {
      status: "none",
      record,
      line: `none: ${record.report} is missing (project.json says research of ${latest})`,
    };
  const specPath = join(root, SPEC_FILE);
  const spec = existsSync(specPath) ? readFileSync(specPath, "utf8") : undefined;
  const now = decisionsDigest(root);
  const cites = spec?.includes("research.md") === true && spec.includes(latest);
  const changed = spec !== undefined && now !== record.basedOn.decisions;
  if (changed && !cites)
    return {
      status: "older",
      record,
      line: `older than the spec (${record.report}, ${latest}${partial}): the spec's decisions changed since; /skill:deep-research can look again`,
    };
  const citeCount = spec !== undefined ? specCitations(spec).length : 0;
  const problems =
    spec !== undefined
      ? citationProblems(spec, readFileSync(join(root, record.report), "utf8"))
      : [];
  const citing =
    spec === undefined
      ? ""
      : citeCount === 0
        ? "; the spec cites no finding"
        : `; the spec cites ${citeCount} finding${citeCount === 1 ? "" : "s"}${problems.length ? ` (${problems.length} to fix: ${problems.slice(0, 2).join("; ")})` : ""}`;
  return {
    status: "done",
    record,
    line: `done (${record.report}, brief of ${latest}${partial}${citing}); advisory, never a gate`,
  };
}
