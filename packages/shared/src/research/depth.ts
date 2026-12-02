/**
 * Research depths (ADR 0014, Amendments, 2026-11-30): Quick, Standard and Deep, each with its own
 * credit cap, the plan dialog's estimates, the run's source log, the rounds of a deep run and their
 * stopping rule, the two-source rule and the deep report's checks.
 *
 * - **Quick** is the light run of 2026-11-29: two or three tracks of `trackSteps`, one follow-up pass,
 *   the check of the spec's numbers.
 * - **Standard** is the full run of 2026-11-29: three to five tracks, the follow-up pass, the check.
 * - **Deep** starts from the grilling's record: five to eight tracks of `deepTrackSteps`, then up to
 *   two more rounds aimed at the gaps and contradictions the lead found (`deepRoundSteps` a track, at
 *   most four tracks a round), a check pass that re-reads every figure the spec will depend on, a
 *   target of `deepMinSources` distinct sources read, and two independent sources for every finding a
 *   decision rests on wherever two exist.
 *
 * The source log (`<run>-log.jsonl` beside the ledger) is appended by every process of the run, the
 * lead and each researcher: one line per search and per read. A source counts as **read** when
 * tt_web_read returned its own text (a page, a repository file, or pages of a document): not a search
 * snippet, a refused read, a read that failed, or an error page. Two sources are **independent** when
 * their origins differ: the owner on GitHub, otherwise the site's registrable domain.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { markdownSections, sectionHasText } from "../project/markdown.js";
import type { RunLedger } from "./budget.js";
import type { ResearchSettings } from "./settings.js";

export const DEPTHS = ["deep", "standard", "quick"] as const;
export type Depth = (typeof DEPTHS)[number];

export const DEPTH_LABEL: Record<Depth, string> = {
  deep: "Deep",
  standard: "Standard",
  quick: "Quick",
};

/** How many tracks each depth runs, at most and at least (the lead orders its list by importance). */
export const DEPTH_TRACKS: Record<Depth, { min: number; max: number }> = {
  quick: { min: 2, max: 3 },
  standard: { min: 3, max: 5 },
  deep: { min: 5, max: 8 },
};

/** A deep run's rounds: the first, then at most two more aimed at gaps and contradictions. */
export const DEEP_MAX_ROUNDS = 3;
/** Tracks in a deep run's second or third round. */
export const DEEP_ROUND_TRACKS = 4;

/** The credit cap of a depth, from the settings. */
export function depthCap(depth: Depth, s: ResearchSettings): number {
  return depth === "deep" ? s.deepCreditCap : depth === "quick" ? s.quickCreditCap : s.creditCap;
}

/** The tracks a depth runs from the lead's list, which is ordered most important first. */
export function tracksFor(depth: Depth, listed: number): number {
  return Math.min(listed, DEPTH_TRACKS[depth].max);
}

/**
 * Credits per step. The upper figure assumes every step is a paid Firecrawl call (a search is 2
 * credits, a page 1; about two steps in five are searches). The usual figure is what the three real
 * runs of 2026-11-29 spent, many steps being free (GitHub, Tiny Tapeout's index, documents
 * downloaded directly): 21 credits for 40 steps, 10 for 36 and 24 for 50, about 0.45 a step.
 */
export const CREDITS_PER_STEP = { most: 1.4, usual: 0.45 } as const;
/**
 * Seconds a step takes in a researcher, measured on 2026-11-29: three tracks of 32 steps in all ran
 * in 145 s two at a time, about 9 s a step, with the model's own turns between them.
 */
export const SECONDS_PER_STEP = 10;
/** The lead's own minutes: reading the tracks, planning the rounds, writing the report. */
const LEAD_MINUTES: Record<Depth, number> = { quick: 3, standard: 4, deep: 8 };

export interface DepthEstimate {
  depth: Depth;
  tracks: number;
  /** Every step the run may take: tracks, later rounds, the follow-up pass and the check. */
  steps: number;
  /** The most it may spend, never over the cap. */
  creditsMost: number;
  /** What a run of this shape usually spends. */
  creditsUsual: number;
  cap: number;
  minutes: number;
}

export function estimateDepth(
  depth: Depth,
  listed: number,
  s: ResearchSettings,
  concurrency: number,
  hasKey: boolean,
): DepthEstimate {
  const tracks = tracksFor(depth, listed);
  const cap = depthCap(depth, s);
  const steps =
    depth === "deep"
      ? tracks * s.deepTrackSteps +
        (DEEP_MAX_ROUNDS - 1) * DEEP_ROUND_TRACKS * s.deepRoundSteps +
        s.checkSteps
      : tracks * s.trackSteps + s.followupSteps + s.checkSteps;
  const most = hasKey ? Math.min(cap, Math.round(steps * CREDITS_PER_STEP.most)) : 0;
  const usual = hasKey ? Math.min(most, Math.round(steps * CREDITS_PER_STEP.usual)) : 0;
  const slots = Math.max(1, Math.min(concurrency, tracks));
  // Firecrawl's free plan starts at most 10 requests a minute across every process.
  const researcherMinutes = Math.max(
    (steps * SECONDS_PER_STEP) / slots / 60,
    hasKey ? (steps * CREDITS_PER_STEP.usual) / 10 : 0,
  );
  return {
    depth,
    tracks,
    steps,
    creditsMost: most,
    creditsUsual: usual,
    cap,
    minutes: Math.ceil(researcherMinutes + LEAD_MINUTES[depth]),
  };
}

/** The plan dialog's line for a depth. */
export function depthOption(e: DepthEstimate, recommended: boolean): string {
  const what =
    e.depth === "deep"
      ? `${e.tracks} tracks, up to ${DEEP_MAX_ROUNDS} rounds, every figure re-checked`
      : e.depth === "standard"
        ? `${e.tracks} tracks and a follow-up pass`
        : `${e.tracks} tracks and a follow-up pass, the shortest`;
  const credits =
    e.creditsMost === 0
      ? "free sources only"
      : `usually about ${e.creditsUsual} credits, at most ${e.creditsMost} (cap ${e.cap})`;
  return `${DEPTH_LABEL[e.depth]}: ${what} · about ${e.minutes} min · ${credits}${recommended ? " (recommended)" : ""}`;
}

/**
 * The depth the dialog selects: Deep, unless the balance cannot cover what it may spend; then the
 * deepest one the balance covers (Quick when none does). With no known balance, Deep.
 */
export function selectDepth(
  estimates: readonly DepthEstimate[],
  balance: number | undefined,
): { depth: Depth; short?: Depth } {
  // The deepest depth offered is the one wanted: Deep, or Standard when the list is too short for
  // Deep (found in the real run of 2026-11-30, prior-design figures: "cannot cover Deep" was said
  // of a Deep that was not offered).
  const offered = DEPTHS.filter((d) => estimates.some((e) => e.depth === d));
  const wanted = offered[0] ?? "deep";
  if (balance === undefined) return { depth: wanted };
  for (const d of offered) {
    const e = estimates.find((x) => x.depth === d) as DepthEstimate;
    if (e.creditsMost <= balance) return d === wanted ? { depth: d } : { depth: d, short: wanted };
  }
  return { depth: offered.at(-1) ?? "quick", short: wanted };
}

// ---------------------------------------------------------------- the source log

export const ROUND_ENV = "TAPELOOP_RESEARCH_ROUND";
/** The sub-question a researcher's track answers, so the Sources list can be grouped by it. */
export const TRACK_ENV = "TAPELOOP_RESEARCH_TRACK";
export const PASS_NAME_ENV = "TAPELOOP_RESEARCH_PASS";

export interface LogEntry {
  at: string;
  kind: "search" | "read" | "not-read" | "refused";
  /** A read's address or a search's source. */
  target: string;
  /** A read's origin, for independence. */
  origin?: string;
  /** page, repository file, document, or a search's source. */
  what?: string;
  round: number;
  pass: string;
  /** The sub-question of the track that made it; "the lead" for the lead's own. */
  track?: string;
}

export function researchLogPath(runsDir: string, run: string): string {
  return join(runsDir, `${run}-log.jsonl`);
}

export function appendLog(runsDir: string, run: string, e: LogEntry): void {
  const path = researchLogPath(runsDir, run);
  mkdirSync(dirname(path), { recursive: true });
  // One short line per append: O_APPEND keeps lines from several processes whole.
  appendFileSync(path, `${JSON.stringify(e)}\n`);
}

export function readLog(runsDir: string, run: string): LogEntry[] {
  const path = researchLogPath(runsDir, run);
  if (!existsSync(path)) return [];
  const out: LogEntry[] = [];
  for (const line of readFileSync(path, "utf8").split("\n")) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line) as LogEntry);
    } catch {
      // A torn line from a killed process is skipped.
    }
  }
  return out;
}

/** Two-label suffixes under a country code, where the registrable domain has three labels. */
const SECOND_LEVEL = new Set(["co", "com", "ac", "org", "gov", "edu", "net", "or", "ne", "go"]);

/** A source's origin: `github:<owner>` on GitHub, `local:<file>` on this machine, else its domain. */
export function sourceOrigin(target: string): string {
  if (!/^https?:\/\//i.test(target)) return `local:${basename(target)}`;
  let u: URL;
  try {
    u = new URL(target);
  } catch {
    return target;
  }
  const host = u.hostname.toLowerCase().replace(/^www\./, "");
  if (host === "github.com" || host === "raw.githubusercontent.com" || host === "gist.github.com") {
    const owner = u.pathname.split("/").filter(Boolean)[0]?.toLowerCase();
    return owner ? `github:${owner}` : "github";
  }
  if (host.endsWith(".github.io")) return `github:${host.split(".")[0]}`;
  const labels = host.split(".");
  if (labels.length <= 2) return host;
  const second = labels[labels.length - 2] as string;
  const n = (labels[labels.length - 1] as string).length === 2 && SECOND_LEVEL.has(second) ? 3 : 2;
  return labels.slice(-n).join(".");
}

/** An address as a source: without its fragment, query kept, trailing slash dropped. */
export function sourceKey(target: string): string {
  return target.replace(/#.*$/, "").replace(/\/+$/, "");
}

/** What a tt_web_read answer says happened, from its first line. */
export function classifyRead(answer: string): LogEntry["kind"] | "again" {
  const head = answer.slice(0, 400);
  if (/^Not read:/.test(head)) return "not-read";
  if (/\(again, at no cost\)/.test(head)) return "again";
  if (
    /budget of \d+ searches and reads is spent|steps are spent|was stopped by the user|reached its credit cap|round is closed/.test(
      head,
    )
  )
    return "refused";
  return "read";
}

/** What kind of source a read answer was. */
export function readWhat(answer: string): string {
  const head = answer.slice(0, 200);
  if (/^Repository file/.test(head)) return "repository file";
  if (/^(Page|Image|File) /.test(head)) return "page";
  return "document";
}

export interface RunProgress {
  searches: number;
  reads: number;
  /** Distinct sources read, by address. */
  sources: number;
  /** Distinct origins among them. */
  origins: number;
  notRead: number;
  refused: number;
  documents: number;
  byRound: Record<number, { reads: number; sources: number }>;
}

export function runProgress(entries: readonly LogEntry[]): RunProgress {
  const seen = new Set<string>();
  const origins = new Set<string>();
  const docs = new Set<string>();
  const byRound: RunProgress["byRound"] = {};
  let searches = 0;
  let reads = 0;
  let notRead = 0;
  let refused = 0;
  for (const e of entries) {
    if (e.kind === "search") searches++;
    else if (e.kind === "not-read") notRead++;
    else if (e.kind === "refused") refused++;
    else if (e.kind === "read") {
      reads++;
      byRound[e.round] ??= { reads: 0, sources: 0 };
      const r = byRound[e.round] as { reads: number; sources: number };
      r.reads++;
      const k = sourceKey(e.target);
      if (!seen.has(k)) {
        seen.add(k);
        r.sources++;
      }
      if (e.origin) origins.add(e.origin);
      if (e.what === "document") docs.add(k);
    }
  }
  return {
    searches,
    reads,
    sources: seen.size,
    origins: origins.size,
    notRead,
    refused,
    documents: docs.size,
    byRound,
  };
}

// ---------------------------------------------------------------- rounds

export type StopReason = "no-gaps" | "budget" | "rounds" | "user";

/** The words the report's Method section uses for each reason; finish looks for them. */
export const STOP_WORDS: Record<StopReason, string> = {
  "no-gaps": "the reviewer found no gap that matters to a decision",
  budget: "the budget ended",
  rounds: `the ${DEEP_MAX_ROUNDS} rounds are done`,
  user: "stopped by the user",
};

export interface RoundRequest {
  gaps: { gap: string; decision: string }[];
  contradictions: { claim: string; decision: string }[];
  /** The reviewer's gaps that matter, and the thin parts (thinParts); each counts. */
  reviewed?: readonly ReviewGap[];
}

/**
 * Whether a deep run opens another round, or why it stops. Only a gap or contradiction a decision
 * depends on counts. The budget has ended when the run was stopped at its cap or fewer credits
 * remain than one more round usually spends.
 */
export function decideRound(
  round: number,
  req: RoundRequest,
  ledger: RunLedger | undefined,
  s: ResearchSettings,
): { open: true; round: number } | { open: false; stop: StopReason } {
  if (ledger?.stopped) return { open: false, stop: "user" };
  const matter =
    req.gaps.filter((g) => g.gap.trim() && g.decision.trim()).length +
    req.contradictions.filter((c) => c.claim.trim() && c.decision.trim()).length +
    (req.reviewed ?? []).filter((g) => g.matters).length;
  if (matter === 0) return { open: false, stop: "no-gaps" };
  if (round >= DEEP_MAX_ROUNDS) return { open: false, stop: "rounds" };
  if (ledger) {
    const left = ledger.cap - ledger.used - ledger.reserved;
    const need = Math.ceil(s.deepRoundSteps * CREDITS_PER_STEP.usual);
    if (ledger.capReached || left < need) return { open: false, stop: "budget" };
  }
  return { open: true, round: round + 1 };
}

// ---------------------------------------------------------------- the deep report

/** A deep report's sections, in order (ADR 0014, Amendments, 2026-11-30). */
export const DEEP_REPORT_SECTIONS = [
  "Summary",
  "Brief",
  "Prior designs",
  "Options",
  "Requirements checklist",
  "Limits",
  "Testing",
  "Pitfalls",
  "Risks",
  "Findings",
  "Checks",
  "Conflicts with what we agreed",
  "Open questions",
  "Angles left out",
  "Documents not read",
  "Method",
  "Sources",
] as const;

function section(text: string, name: string): string | undefined {
  const s = markdownSections(text, name).find((x) => x.title.toLowerCase() === name.toLowerCase());
  return s && sectionHasText(s) ? s.lines.join("\n") : undefined;
}

function hasTable(body: string): boolean {
  return body.split("\n").filter((l) => /^\s*\|.*\|\s*$/.test(l)).length >= 3;
}

export interface FindingSources {
  id: string;
  /** The finding is one a spec decision rests on: marked "(decision …)". */
  decision: boolean;
  /** It says only one source exists: marked "(one source …)". */
  oneSource: boolean;
  origins: string[];
}

/** Each finding's links and marks: a finding runs from its `**F1.2**` to the next bullet or heading. */
export function findingSources(text: string): FindingSources[] {
  const out: FindingSources[] = [];
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const m = /\*\*F(\d+)\.(\d+)\*\*(.*)$/.exec(lines[i] as string);
    if (!m) continue;
    let body = m[3] ?? "";
    for (let j = i + 1; j < lines.length; j++) {
      const l = lines[j] as string;
      if (/^\s*[-*] |^#{1,6} /.test(l) || /\*\*F\d+\.\d+\*\*/.test(l)) break;
      body += `\n${l}`;
    }
    const head = body.slice(0, 200).toLowerCase();
    const origins = new Set<string>();
    for (const link of body.matchAll(/\]\((https?:\/\/[^)\s]+)\)/g))
      origins.add(sourceOrigin(link[1] as string));
    out.push({
      id: `F${m[1]}.${m[2]}`,
      decision: /\(decision\b/.test(head),
      oneSource: /\(one source\b/.test(body.toLowerCase()),
      origins: [...origins],
    });
  }
  return out;
}

/** The two-source rule: a finding a decision rests on cites two independent sources, or says why not. */
export function twoSourceProblems(text: string): string[] {
  return findingSources(text)
    .filter((f) => f.decision && f.origins.length < 2 && !f.oneSource)
    .map(
      (f) =>
        `${f.id} is marked "(decision …)" but cites ${f.origins.length === 0 ? "no source" : `one origin (${f.origins[0]})`}: cite a second, independent source, or mark it "(one source: <why no second exists>)"`,
    );
}

export function twoSourceCount(text: string): {
  decision: number;
  twoSources: number;
  oneSource: number;
} {
  const f = findingSources(text).filter((x) => x.decision);
  return {
    decision: f.length,
    twoSources: f.filter((x) => x.origins.length >= 2).length,
    oneSource: f.filter((x) => x.origins.length < 2).length,
  };
}

/** What a deep report lacks beyond the common checks (record.ts reportProblems). */
export function deepReportProblems(text: string, stop: StopReason | undefined): string[] {
  // The sections themselves are checked by reportProblems(text, DEEP_REPORT_SECTIONS).
  const problems: string[] = [];
  const prior = section(text, "Prior designs");
  if (prior && !(hasTable(prior) && /tile/i.test(prior) && /clock/i.test(prior)))
    problems.push(
      '"## Prior designs" needs a table comparing them: size in tiles, cell count, utilisation and clock, where stated ("not stated" otherwise)',
    );
  const options = section(text, "Options");
  if (options && !(hasTable(options) && /recommend/i.test(options)))
    problems.push('"## Options" needs a table of what each option costs, and a recommendation');
  const req = section(text, "Requirements checklist");
  if (req && !/^\s*[-*] \[[ xX]\]/m.test(req) && !hasTable(req))
    problems.push('"## Requirements checklist" needs a checklist ("- [ ] …") or a table');
  const testing = section(text, "Testing");
  if (testing && !/\]\(https?:\/\//.test(testing))
    problems.push('"## Testing" needs the sources of test vectors, linked');
  const method = (section(text, "Method") ?? "").toLowerCase();
  if (method) {
    for (const w of ["round", "track", "source", "credit"])
      if (!method.includes(w)) problems.push(`"## Method" does not say the ${w}s`);
    if (!/\bleft\b/.test(method))
      problems.push('"## Method" does not say how many credits were left');
    if (!method.includes("reviewer"))
      problems.push('"## Method" does not say what the reviewer said at the end');
    if (stop && !method.includes(STOP_WORDS[stop]))
      problems.push(`"## Method" does not say why the run stopped: "${STOP_WORDS[stop]}"`);
  }
  problems.push(...twoSourceProblems(text));
  for (const g of thinParts(text))
    problems.push(
      `"## ${g.part}": ${g.missing}. Fill it, or say under "Not published" what was tried (two addresses or more) and where else the figures could come from`,
    );
  return problems;
}

// ---------------------------------------------------------------- every source, by sub-question

export interface ReadSource {
  url: string;
  key: string;
  date: string;
  what: string;
  track: string;
}

/** Every source read in the run, once each, by the track that first read it, in reading order. */
export function sourcesByTrack(entries: readonly LogEntry[]): Map<string, ReadSource[]> {
  const seen = new Set<string>();
  const out = new Map<string, ReadSource[]>();
  for (const e of entries) {
    if (e.kind !== "read") continue;
    const key = sourceKey(e.target);
    if (seen.has(key)) continue;
    seen.add(key);
    const track = e.track?.trim() || (e.pass === "check" ? "the check pass" : "the lead");
    const list = out.get(track) ?? [];
    list.push({ url: e.target, key, date: e.at.slice(0, 10), what: e.what ?? "page", track });
    out.set(track, list);
  }
  return out;
}

/** The report's "## Sources" body: every source read, grouped by sub-question, each with its date. */
export function sourcesMarkdown(entries: readonly LogEntry[]): string {
  const groups = sourcesByTrack(entries);
  if (groups.size === 0) return "None read in this run.";
  return [...groups.entries()]
    .map(([track, list]) =>
      [`### ${track}`, "", ...list.map((r) => `- ${r.url} — read ${r.date} (${r.what})`)].join(
        "\n",
      ),
    )
    .join("\n\n");
}

/** Sources the run read that the report's "## Sources" section does not list. */
export function missingSources(report: string, entries: readonly LogEntry[]): string[] {
  const s = markdownSections(report, "Sources").find((x) => x.title.toLowerCase() === "sources");
  const body = s?.lines.join("\n") ?? "";
  const listed = new Set(
    [...body.matchAll(/https?:\/\/(?:[^\s()<>[\]"'`]+|\([^\s()]*\))+/g)].map((m) =>
      sourceKey((m[0] as string).replace(/[.,;:]+$/, "")),
    ),
  );
  const out: string[] = [];
  for (const list of sourcesByTrack(entries).values())
    for (const r of list) {
      if (listed.has(r.key)) continue;
      if (!/^https?:\/\//i.test(r.url) && body.includes(r.url)) continue;
      out.push(r.url);
    }
  return out;
}

// ---------------------------------------------------------------- the reviewer and thin parts

export interface ReviewGap {
  /** The report's part ("Prior designs") or the decision ("run clock") it is about. */
  part: string;
  missing: string;
  /** The decision it matters to; empty when none. */
  decision: string;
  matters: boolean;
}

export interface ReviewVerdict {
  round: number;
  at: string;
  gaps: ReviewGap[];
  summary: string;
}

/**
 * Parts written after the rounds (the check pass's verdicts, the method's totals, the full source
 * list): a draft's placeholder there is not a gap another round could fill. Found in the real run of
 * 2026-11-30 (follow-ups), whose three reviews each counted the unfinished Checks as a gap.
 */
export const AFTER_ROUNDS_PARTS = /^\s*(checks|method|sources)\b/i;

/** The reviewer's gaps that matter to a round: a decision depends on them and a round could fill them. */
export function roundGaps(v: ReviewVerdict | undefined): ReviewGap[] {
  return (v?.gaps ?? []).filter((g) => g.matters && !AFTER_ROUNDS_PARTS.test(g.part));
}

export function reviewPath(runsDir: string, run: string, round: number): string {
  return join(runsDir, `${run}-review-${round}.json`);
}

export function readReview(runsDir: string, run: string, round: number): ReviewVerdict | undefined {
  const p = reviewPath(runsDir, run, round);
  if (!existsSync(p)) return undefined;
  try {
    return JSON.parse(readFileSync(p, "utf8")) as ReviewVerdict;
  } catch {
    return undefined;
  }
}

/** Parts that, empty or mostly empty, are a gap in themselves (the owner's follow-up brief). */
const REQUIRED_PARTS = ["Prior designs", "Options", "Requirements checklist", "Limits", "Testing"];
const NOT_STATED = /^\s*(not stated|n\/a|none|unknown|—|-|–|\?)?\s*$/i;

/**
 * A part the report says cannot be filled from public sources: a line beginning "Not published"
 * that names what was tried, two addresses or more, and where else the figures could come from.
 */
function documentedUnavailable(body: string, part = ""): boolean {
  return body.split(/\n\s*\n/).some((para) => {
    if (!/^\s*(#+\s*)?(\*\*)?not published\b/i.test(para)) return false;
    const tried = (para.match(/https?:\/\/|`[^`]+`/g) ?? []).length;
    if (!(tried >= 2 && /could come from|could be (had|read|measured)|other source/i.test(para)))
      return false;
    // For prior designs, only after the shuttle repository's stats and its layout were both
    // checked, and it says so (ADR 0014, Amendments, 2026-11-30, prior-design figures).
    if (part === "Prior designs")
      return (
        /\bstats\b/i.test(para) &&
        /\blayout\b/i.test(para) &&
        /tinytapeout-|TinyTapeout\/tinytapeout/i.test(para)
      );
    return true;
  });
}

/** The labels the prior-designs table's "Figures from" column may carry. */
export const PRIOR_LABELS = [
  "published in the shuttle repository's stats",
  "measured from the published layout",
  "hardened locally",
  "a published claim",
  "none found",
];

/**
 * The prior-designs table's shape (ADR 0014, Amendments, 2026-11-30, prior-design figures): columns
 * for the PDK, the tile size, logic cells, utilisation and where each row's figures came from, a
 * label on every row, and the line offering /harden-prior somewhere in the report.
 */
export function priorTableProblems(report: string): string[] {
  const sec = markdownSections(report, "Prior designs").find(
    (x) => x.title.toLowerCase() === "prior designs",
  );
  if (!sec) return [];
  const body = sec.lines.join("\n");
  const rows = body.split("\n").filter((l) => /^\s*\|.*\|\s*$/.test(l));
  const problems: string[] = [];
  if (rows.length >= 2) {
    const head = (rows[0] as string).toLowerCase();
    for (const [want, re] of [
      ["the PDK", /pdk/],
      ["the tile size", /tile/],
      ["logic cells", /\bcells\b/],
      ["utilisation", /utili[sz]ation/],
      ["where the figures came from", /figures from|source of|\bfrom\b/],
    ] as const)
      if (!re.test(head)) problems.push(`"## Prior designs": the table has no column for ${want}`);
    const unlabelled = rows
      .slice(2)
      .filter((r) => !PRIOR_LABELS.some((l) => r.toLowerCase().includes(l)));
    if (unlabelled.length > 0)
      problems.push(
        `"## Prior designs": ${unlabelled.length} row(s) do not say where their figures came from (${PRIOR_LABELS.slice(
          0,
          4,
        )
          .map((l) => `"${l}"`)
          .join(", ")})`,
      );
  }
  if (!/\/harden-prior\b/.test(report))
    problems.push(
      'the report has prior designs but no line offering "/harden-prior owner/repo@commit" for a like-for-like harden',
    );
  return problems;
}

/**
 * Thin parts of a Deep draft that count as gaps without anyone's judgment: a required part with no
 * text, or with only "None."; a Prior designs table where half the designs or more have no cell count
 * or utilisation. A part that says, under "Not published", what was tried and where else the figures
 * could come from is not counted.
 */
export function thinParts(report: string): ReviewGap[] {
  const gaps: ReviewGap[] = [];
  for (const name of REQUIRED_PARTS) {
    const sec = markdownSections(report, name).find(
      (x) => x.title.toLowerCase() === name.toLowerCase(),
    );
    const body = sec?.lines.join("\n").trim() ?? "";
    if (documentedUnavailable(body, name)) continue;
    if (!body || /^none\.?$/i.test(body)) {
      gaps.push({ part: name, missing: "the part is empty", decision: "", matters: true });
      continue;
    }
    if (name !== "Prior designs") continue;
    const rows = body.split("\n").filter((l) => /^\s*\|.*\|\s*$/.test(l));
    if (rows.length < 3) continue;
    const head = (rows[0] as string).split("|").map((c) => c.trim().toLowerCase());
    const data = rows.slice(2).map((r) => r.split("|").map((c) => c.trim()));
    for (const want of ["cells", "utilisation"]) {
      const col = head.findIndex((h) =>
        want === "cells" ? /\bcells\b/.test(h) : /^utili[sz]ation/.test(h),
      );
      if (col < 0) {
        gaps.push({
          part: name,
          missing: `the table has no ${want} column`,
          decision: "tile budget",
          matters: true,
        });
        continue;
      }
      const empty = data.filter(
        (r) => NOT_STATED.test(r[col] ?? "") || /not (stated|published|found)/i.test(r[col] ?? ""),
      ).length;
      if (data.length > 0 && empty * 2 >= data.length)
        gaps.push({
          part: name,
          missing: `${want} not stated for ${empty} of ${data.length} designs`,
          decision: "tile budget",
          matters: true,
        });
    }
  }
  return gaps;
}
