/**
 * The grilling's decision map (ADR 0008 and ADR 0014, Amendments, 2026-11-30). Before asking
 * anything, the agent maps every decision the spec will need, grouped into topics. A decision the
 * project's files or Tiny Tapeout's documents already answer is **known**: it is put to the user with
 * the others of its topic, once, as "I will assume these; say if any is wrong". A decision that needs
 * the user's judgment is asked alone, with its options and what each costs. An answer may open a
 * follow-up decision, asked next. The user can say "That's enough" at any point: every decision still
 * open is then decided by TapeLoop and marked **assumed**, not agreed.
 *
 * Statuses: `pending` (not yet put to the user), `agreed` (the user chose or confirmed it), `assumed`
 * (TapeLoop decided it after "That's enough", or the user's process skipped it), `open` (the user
 * asked for research first; the recommended answer stands as an assumption until research reports).
 * Research takes assumed and open decisions as its first candidates; the spec marks each line agreed,
 * assumed or open.
 *
 * The map lives in `.tapeloop/grilling.json` in the project, committed with the spec it produced.
 */
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { writeFileAtomic } from "../project/manifest.js";

export const GRILLING_FILE = ".tapeloop/grilling.json";

/** The topics every design is mapped against; the agent adds topics or drops one with a reason. */
export const DEFAULT_TOPICS = [
  { id: "purpose", title: "Purpose and use" },
  { id: "pins", title: "Inputs, outputs and pins" },
  { id: "behaviour", title: "Behaviour and protocol" },
  { id: "clock-reset", title: "Clock and reset" },
  { id: "speed", title: "Speed" },
  { id: "area", title: "Area and tile size" },
  { id: "testing", title: "How it will be tested" },
  { id: "demo", title: "Showing it working on the demo board" },
  { id: "risks", title: "Risks and unknowns" },
  { id: "scope", title: "Out of scope" },
] as const;

export type DecisionKind = "known" | "judgment";
export type DecisionStatus = "pending" | "agreed" | "assumed" | "open";

export interface DecisionOption {
  label: string;
  /** What choosing it costs: area, speed, pins, money, effort, what the user gives up. */
  cost: string;
}

export interface GrillDecision {
  id: string;
  topic: string;
  question: string;
  kind: DecisionKind;
  /** Known: the answer the project or a document gives. Judgment: the recommended option's label. */
  proposal: string;
  /** Known: where the answer comes from (a project file, a Tiny Tapeout page). */
  source?: string;
  /** Judgment: the options, recommended first. */
  options?: DecisionOption[];
  status: DecisionStatus;
  /** The answer that stands: the user's choice or words, or the proposal when assumed. */
  answer?: string;
  /** A follow-up: the decision whose answer opened this one. */
  after?: string;
  /** A conflict: the earlier decision this one conflicts with. */
  conflicts?: string;
  /** Why it was assumed: "That's enough", or the user's process. */
  why?: string;
}

export interface Topic {
  id: string;
  title: string;
}

export interface DecisionMap {
  version: 1;
  design: string;
  process: "light" | "full";
  topics: Topic[];
  /** Default topics left out, each with its reason. */
  dropped: { topic: string; reason: string }[];
  decisions: GrillDecision[];
  /** Set when the user said "That's enough". */
  enough?: string;
  finished?: string;
  createdAt: string;
  updatedAt: string;
}

export interface MapInput {
  design: string;
  process: "light" | "full";
  topics: Topic[];
  dropped?: { topic: string; reason: string }[];
  decisions: {
    id: string;
    topic: string;
    question: string;
    kind: DecisionKind;
    proposal: string;
    source?: string;
    options?: DecisionOption[];
  }[];
}

const ID = /^[a-z0-9][a-z0-9-]{0,40}$/;

/** A known decision's answer is one decision, not a bundle. */
export const KNOWN_MAX = 240;

/**
 * A known decision's source names where the answer is written (a project file, a Tiny Tapeout page or
 * tool file), or says "default: <reason>" for what a beginner cannot judge (SETTINGS.md). A design
 * proposal ("Design assumption: …", "proposal", "the user's answer") is not a source.
 */
export function knownSource(source: string): boolean {
  const s = source.trim();
  if (/^default:\s*\S/i.test(s)) return true;
  if (
    /^(design\s+)?(assumption|proposal)|^(the\s+)?user'?s\b|\bdesign assumption\b|\bproposal\b/i.test(
      s,
    )
  )
    return false;
  return /[\w-]+\/[\w.-]+|\b[\w-]+\.(v|sv|py|yaml|yml|json|md|toml|mk)\b|Makefile|tinytapeout\.com|https?:\/\//.test(
    s,
  );
}

/** What is wrong with a map the agent proposes; empty when it can be used. */
export function mapProblems(m: MapInput): string[] {
  const p: string[] = [];
  if (!m.design.trim()) p.push("name the design in one line");
  if (m.topics.length === 0) p.push("give the topics");
  const topicIds = new Set<string>();
  for (const t of m.topics) {
    if (!ID.test(t.id)) p.push(`topic id "${t.id}": use lower-case words and hyphens`);
    if (topicIds.has(t.id)) p.push(`topic "${t.id}" is listed twice`);
    topicIds.add(t.id);
  }
  const dropped = new Map((m.dropped ?? []).map((d) => [d.topic, d.reason.trim()]));
  for (const d of DEFAULT_TOPICS)
    if (!topicIds.has(d.id) && !dropped.get(d.id))
      p.push(
        `topic "${d.id}" (${d.title}) is neither mapped nor dropped with a reason: add it, or give it in dropped with a one-line reason`,
      );
  const ids = new Set<string>();
  for (const d of m.decisions) {
    if (!ID.test(d.id)) p.push(`decision id "${d.id}": use lower-case words and hyphens`);
    if (ids.has(d.id)) p.push(`decision "${d.id}" is listed twice`);
    ids.add(d.id);
    if (!topicIds.has(d.topic))
      p.push(`decision "${d.id}" names topic "${d.topic}", not in topics`);
    if (!d.question.trim()) p.push(`decision "${d.id}" has no question`);
    if (!d.proposal.trim()) p.push(`decision "${d.id}" has no proposal`);
    if (d.kind === "known" && !d.source?.trim())
      p.push(`decision "${d.id}" is known: say where the answer comes from (source)`);
    // Found in the real run of 2026-11-30: design proposals put in the batches as "known", sourced
    // "Design assumption: …", several decisions to an item, so the user confirmed them with one key.
    if (d.kind === "known" && d.source && !knownSource(d.source))
      p.push(
        `decision "${d.id}" is known, but its source "${d.source.slice(0, 60)}" is not a project file or a Tiny Tapeout document: a choice you propose is a judgment (options with costs); a default a beginner cannot judge says "default: <reason>"`,
      );
    if (d.kind === "known" && d.proposal.length > KNOWN_MAX)
      p.push(
        `decision "${d.id}" is known but its answer runs to ${d.proposal.length} characters: one decision per item (at most ${KNOWN_MAX}); split it, and make any choice in it a judgment`,
      );
    if (d.kind === "judgment") {
      const o = d.options ?? [];
      if (o.length < 2 || o.length > 5)
        p.push(`decision "${d.id}" needs two to five options, each with its cost`);
      if (o.some((x) => !x.label.trim() || !x.cost.trim()))
        p.push(`decision "${d.id}": every option needs a label and what it costs`);
      if (o.length > 0 && o[0]?.label !== d.proposal)
        p.push(
          `decision "${d.id}": the proposal must be the first option's label (recommended first)`,
        );
    }
  }
  for (const t of m.topics)
    if (!m.decisions.some((d) => d.topic === t.id))
      p.push(`topic "${t.id}" has no decision: add one, or drop the topic with a reason`);
  return p;
}

export function newMap(m: MapInput, now = new Date()): DecisionMap {
  const at = now.toISOString();
  return {
    version: 1,
    design: m.design.trim(),
    process: m.process,
    topics: m.topics.map((t) => ({ id: t.id, title: t.title.trim() })),
    dropped: (m.dropped ?? []).map((d) => ({ topic: d.topic, reason: d.reason.trim() })),
    decisions: m.decisions.map((d) => ({
      id: d.id,
      topic: d.topic,
      question: d.question.trim(),
      kind: d.kind,
      proposal: d.proposal.trim(),
      ...(d.source ? { source: d.source.trim() } : {}),
      ...(d.options ? { options: d.options.map((o) => ({ label: o.label, cost: o.cost })) } : {}),
      status: "pending" as const,
    })),
    createdAt: at,
    updatedAt: at,
  };
}

export function readMap(root: string): DecisionMap | undefined {
  const p = join(root, GRILLING_FILE);
  if (!existsSync(p)) return undefined;
  try {
    const v = JSON.parse(readFileSync(p, "utf8")) as DecisionMap;
    return v && v.version === 1 && Array.isArray(v.decisions) && Array.isArray(v.topics)
      ? v
      : undefined;
  } catch {
    return undefined;
  }
}

export function writeMap(root: string, m: DecisionMap, now = new Date()): void {
  const p = join(root, GRILLING_FILE);
  mkdirSync(dirname(p), { recursive: true });
  m.updatedAt = now.toISOString();
  writeFileAtomic(p, `${JSON.stringify(m, null, 2)}\n`);
}

// ---------------------------------------------------------------- the order of asking

export type NextStep =
  | { kind: "confirm"; topic: Topic; decisions: GrillDecision[] }
  | { kind: "ask"; topic: Topic; decision: GrillDecision }
  | { kind: "done" };

function pending(m: DecisionMap, topic: string): GrillDecision[] {
  return m.decisions.filter((d) => d.topic === topic && d.status === "pending");
}

/**
 * What to put to the user next. A follow-up or a conflict comes first, wherever its topic is; then
 * topic by topic, the topic's known decisions as one batch, then its judgment decisions one at a time.
 */
export function nextStep(m: DecisionMap): NextStep {
  if (m.enough || m.finished) return { kind: "done" };
  const raised = m.decisions.find((d) => d.status === "pending" && (d.after || d.conflicts));
  if (raised) {
    const topic = m.topics.find((t) => t.id === raised.topic) as Topic;
    if (raised.kind === "known")
      return {
        kind: "confirm",
        topic,
        decisions: m.decisions.filter(
          (d) => d.status === "pending" && d.kind === "known" && (d.after || d.conflicts),
        ),
      };
    return { kind: "ask", topic, decision: raised };
  }
  for (const t of m.topics) {
    const p = pending(m, t.id);
    const known = p.filter((d) => d.kind === "known");
    if (known.length > 0) return { kind: "confirm", topic: t, decisions: known };
    const judgment = p.find((d) => d.kind === "judgment");
    if (judgment) return { kind: "ask", topic: t, decision: judgment };
  }
  return { kind: "done" };
}

/** "Topic 3 of 8, 2 decisions left": where the interview is, for every prompt. */
export function grillProgress(m: DecisionMap): string {
  const left = m.decisions.filter((d) => d.status === "pending").length;
  const step = nextStep(m);
  if (step.kind === "done")
    return `All ${m.topics.length} topics settled (${m.decisions.length} decisions)`;
  const i = m.topics.findIndex((t) => t.id === step.topic.id) + 1;
  const here = pending(m, step.topic.id).length;
  return `Topic ${i} of ${m.topics.length}: ${step.topic.title}, ${here} decision${here === 1 ? "" : "s"} left here, ${left} in all`;
}

// ---------------------------------------------------------------- answers

export const ENOUGH = "That's enough: decide the rest";
export const RESEARCH_FIRST = "Not sure: research it first";
export const ALL_CORRECT = "All correct (recommended)";

/** "That's enough": every decision still pending is decided by TapeLoop and marked assumed. */
export function sayEnough(m: DecisionMap, now = new Date()): GrillDecision[] {
  const out: GrillDecision[] = [];
  for (const d of m.decisions)
    if (d.status === "pending") {
      d.status = "assumed";
      d.answer = d.proposal;
      d.why = "the user said that's enough";
      out.push(d);
    }
  m.enough = now.toISOString();
  return out;
}

/** The user confirmed a topic's batch: every decision in it is agreed as proposed. */
export function confirmBatch(m: DecisionMap, ids: readonly string[]): void {
  for (const d of m.decisions)
    if (ids.includes(d.id) && d.status === "pending") {
      d.status = "agreed";
      d.answer = d.proposal;
    }
}

/** The user's answer to one judgment decision: an option's label, or their own words. */
export function answerDecision(
  m: DecisionMap,
  id: string,
  answer: string,
): GrillDecision | undefined {
  const d = m.decisions.find((x) => x.id === id);
  if (!d) return undefined;
  if (answer === RESEARCH_FIRST) {
    d.status = "open";
    d.answer = d.proposal;
    d.why = "the user asked for research first";
  } else {
    d.status = "agreed";
    d.answer = answer.replace(/ \(recommended\)$/, "");
  }
  return d;
}

/** Changes a decision's answer to what the user said (after "say if any is wrong"); agreed. */
export function reviseDecision(
  m: DecisionMap,
  id: string,
  answer: string,
): GrillDecision | undefined {
  const d = m.decisions.find((x) => x.id === id);
  if (!d) return undefined;
  d.status = "agreed";
  d.answer = answer.trim();
  return d;
}

/** A decision an answer opened, or one that conflicts with an earlier answer; asked next. */
export function addDecision(
  m: DecisionMap,
  d: MapInput["decisions"][number] & { after?: string; conflicts?: string },
): string[] {
  const probe: MapInput = {
    design: m.design,
    process: m.process,
    topics: m.topics,
    dropped: [
      ...m.dropped,
      ...DEFAULT_TOPICS.filter((t) => !m.topics.some((x) => x.id === t.id)).map((t) => ({
        topic: t.id,
        reason: "dropped",
      })),
    ],
    decisions: [d],
  };
  const problems = mapProblems(probe).filter((p) => !/has no decision/.test(p));
  if (m.decisions.some((x) => x.id === d.id)) problems.push(`decision "${d.id}" exists already`);
  if (!d.after && !d.conflicts)
    problems.push(
      "say which answer opened it (after) or which decision it conflicts with (conflicts)",
    );
  const ref = d.after ?? d.conflicts;
  if (ref && !m.decisions.some((x) => x.id === ref)) problems.push(`no decision "${ref}"`);
  if (problems.length > 0) return problems;
  m.decisions.push({
    id: d.id,
    topic: d.topic,
    question: d.question.trim(),
    kind: d.kind,
    proposal: d.proposal.trim(),
    ...(d.source ? { source: d.source } : {}),
    ...(d.options ? { options: d.options } : {}),
    status: "pending",
    ...(d.after ? { after: d.after } : {}),
    ...(d.conflicts ? { conflicts: d.conflicts } : {}),
  });
  return [];
}

// ---------------------------------------------------------------- the questions

export interface PromptQuestion {
  id: string;
  label: string;
  prompt: string;
  options: { label: string; description?: string }[];
}

/** The batch of a topic's known decisions, put once: "I will assume these; say if any is wrong". */
export function confirmQuestion(
  m: DecisionMap,
  topic: Topic,
  ds: readonly GrillDecision[],
): PromptQuestion {
  const lines = ds.map(
    (d, i) => `${i + 1}. ${d.question}: ${d.proposal}${d.source ? ` (${d.source})` : ""}`,
  );
  return {
    id: `confirm-${topic.id}`,
    label: topic.title.split(" ")[0] ?? topic.id,
    prompt: [
      grillProgress(m),
      `I will assume these; say if any is wrong (type the number and what instead):`,
      ...lines,
    ].join("\n"),
    options: [
      { label: ALL_CORRECT, description: "Each is recorded as agreed." },
      {
        label: ENOUGH,
        description: "TapeLoop decides every remaining decision and marks it assumed, not agreed.",
      },
    ],
  };
}

/** One judgment decision, with its options and what each costs. */
export function askQuestion(m: DecisionMap, d: GrillDecision): PromptQuestion {
  const opened = d.after
    ? `Your answer to "${m.decisions.find((x) => x.id === d.after)?.question ?? d.after}" opened this.`
    : d.conflicts
      ? `This conflicts with "${m.decisions.find((x) => x.id === d.conflicts)?.question ?? d.conflicts}".`
      : "";
  return {
    id: d.id,
    label: d.id.split("-")[0] ?? d.id,
    prompt: [grillProgress(m), ...(opened ? [opened] : []), d.question].join("\n"),
    options: [
      ...(d.options ?? []).map((o, i) => ({
        label: i === 0 ? `${o.label} (recommended)` : o.label,
        description: o.cost,
      })),
      {
        label: RESEARCH_FIRST,
        description: `"${d.proposal}" stands as an assumption until research reports.`,
      },
      {
        label: ENOUGH,
        description: "TapeLoop decides this and every remaining decision, marked assumed.",
      },
    ],
  };
}

// ---------------------------------------------------------------- the summary

export interface GrillSummary {
  agreed: GrillDecision[];
  assumed: GrillDecision[];
  open: GrillDecision[];
}

export function summarize(m: DecisionMap): GrillSummary {
  return {
    agreed: m.decisions.filter((d) => d.status === "agreed"),
    assumed: m.decisions.filter((d) => d.status === "assumed" || d.status === "pending"),
    open: m.decisions.filter((d) => d.status === "open"),
  };
}

function topicTitle(m: DecisionMap, id: string): string {
  return m.topics.find((t) => t.id === id)?.title ?? id;
}

/** The spec's "Decisions and assumptions" lines, one per decision, marked agreed, assumed or open. */
export function decisionLines(m: DecisionMap): string[] {
  return m.decisions.map((d) => {
    const mark = d.status === "agreed" ? "Agreed" : d.status === "open" ? "Open" : "Assumed";
    const why =
      d.status === "assumed"
        ? ` (assumed, not agreed: ${d.why ?? "decided by TapeLoop"})`
        : d.status === "open"
          ? " (open: research first; this stands as an assumption until then)"
          : "";
    return `- **${mark} — ${topicTitle(m, d.topic)}: ${d.question}** ${d.answer ?? d.proposal}${why}`;
  });
}

/** The closing summary: what was agreed, what was assumed, and the questions handed to research. */
export function summaryText(m: DecisionMap): string {
  const s = summarize(m);
  const line = (d: GrillDecision) => `- ${d.question}: ${d.answer ?? d.proposal}`;
  return [
    `Agreed (${s.agreed.length}):`,
    ...(s.agreed.length ? s.agreed.map(line) : ["- none"]),
    `Assumed, not agreed (${s.assumed.length}):`,
    ...(s.assumed.length ? s.assumed.map(line) : ["- none"]),
    `Open questions handed to research (${s.open.length}):`,
    ...(s.open.length ? s.open.map((d) => `- ${d.question}`) : ["- none"]),
    s.assumed.length
      ? "Research takes these open questions first, then the assumptions; agreed decisions are checked, never changed."
      : "Research takes these open questions first; agreed decisions are checked, never changed.",
  ].join("\n");
}
