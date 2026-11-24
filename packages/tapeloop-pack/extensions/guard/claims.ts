// The evidence check on claims: when the model's reply asserts that a stage passed, states a
// timing or area figure as a result, or says the project is ready to submit, compare that with the
// flow state and say so when the evidence is missing, stale or failed.
//
// It reads English by pattern, so it errs towards silence: a missed claim is cheaper than a wrong
// correction. A sentence counts only when it is a plain statement whose subject is the stage
// ("The RTL tests passed", "DRC is clean", "Worst setup slack is 2.1 ns"). Instructions, next-step
// lists, questions, negations, and future, modal or conditional sentences never count. It never
// blocks anything; docs/security.md says so.
import type { FlowView } from "../ui/flow.ts";

/** Words that name each stage, by stage id. Stages a template lacks are ignored. */
const STAGE_WORDS: Record<string, RegExp> = {
  "rtl-test": /\b(rtl tests?|rtl simulation|cocotb tests?|unit tests?|tests|testbench)\b/g,
  "gl-test": /\b(gate[- ]level (tests?|simulation)|gl[- ]tests?)\b/g,
  harden: /\b(harden(ing)?|librelane( run| flow)?|gds (build|generation))\b/g,
  docs: /\b(docs check|documentation check|docs stage)\b/g,
  precheck: /\bprecheck\b/g,
  drc: /\b(drc|design rule check)\b/g,
  lvs: /\blvs\b/g,
  simulation: /\b(simulation|ngspice run)\b/g,
  "post-layout-sim": /\bpost[- ]layout sim(ulation)?\b/g,
  export: /\b(gds and lef export|export stage)\b/g,
  viewer: /\b(viewer( job| page)?)\b/g,
};

/** A finished result: past or perfect tense, or a present state that reports a result. */
const DEFINITE =
  /^(?:(?:has|have|had) )?(?:now |all |both )?(?:passed|succeeded|completed successfully|finished successfully|came back clean|(?:is|are|was|were) (?:now |all )?(?:clean|green|passing))\b|^(?:now|all|both) pass(?:es)?\b/;
/** A bare present tense, which can describe expected behaviour: shown, not forced. */
const BORDERLINE = /^(?:pass(?:es)?|succeeds?)\b/;

/**
 * Anything that makes a sentence something other than a plain statement of a result: questions,
 * negations, modal, future and conditional wording, and instructions to check something.
 */
const HEDGE = new RegExp(
  [
    "\\?",
    "\\b(?:not|no longer|never|cannot|yet|stale|unless|until|once|if|when|whenever|after|before|whether|unless)\\b",
    "n't\\b",
    "\\bfail(?:s|ed|ing)?\\b",
    "\\b(?:should|would|could|might|may|must|will|shall|going to|need|needs|needed|have to|has to|want|wants)\\b",
    "'ll\\b",
    "\\b(?:expect\\w*|hope\\w*|probably|likely|presumably|assum\\w*|seems?|appears?)\\b",
    "\\b(?:verify|verified that|ensure|make sure|confirm|check (?:that|whether|if)|wait for|watch)\\b",
    "\\b(?:next|then|later|still|remaining|plan\\w*|so that|in order to|to pass|to succeed|let's|let me|todo|to-do)\\b",
  ].join("|"),
);

/** Verbs that open an instruction, when a sentence or clause starts with one. */
const IMPERATIVE = new Set(
  (
    "push run rerun re-run verify check ensure make confirm wait watch fix enable open submit add update commit " +
    "write set go use look review start call ask try consider remember please then next finally keep fill rename " +
    "replace create edit move delete remove install read compare simulate lint retry re-harden"
  ).split(" "),
);

/** A lead-in that starts a list of things still to do. */
const PLAN_LEAD =
  /^(?:#+\s*)?(?:\*\*)?(?:next steps?|steps|to do|todo|remaining( steps| work)?|still to do|what'?s left|plan|before (?:you )?submit\w*|to finish|follow[- ]ups?|then)\b[^.!?]*:?(?:\*\*)?\s*:?\s*$/i;
const LIST_ITEM = /^\s*(?:[-*+•]|\d+[.)])\s+/;

const TIMING_FIGURE =
  /\b(?:worst |wns|tns|setup |hold )?(?:slack|utili[sz]ation|density|core area|die area|cell area|area|fmax|max(?:imum)? frequency)\b[^.;]{0,40}?\b(?:is|was|of|at|=|:|came (?:in|out) at|reached)\s*[-+]?\d+(?:\.\d+)?\s*(?:ns|ps|%|µm²|um²|um\^2|µm\^2|mm²|mhz|ghz)/;
const TIMING_RESULT =
  /^(?:timing|the design|it|the harden|the clock)\b[^.;]{0,20}?\b(?:is met|was met|meets timing|met timing|closes|closed|has (?:no|zero) (?:timing )?violations)\b/;
const READY =
  /^(?:the (?:design|project|chip)|it|everything|we|you)\b[^.;]{0,20}?\b(?:is|are|'s|'re) (?:now )?(?:ready|all set) (?:to|for) (?:submit|submission|tape ?out)\b/;

export interface Claim {
  stage: string;
  sentence: string;
  kind: "stage" | "timing" | "ready";
  /** "definite": a stated result; "borderline": a bare present tense ("the tests pass"). */
  certainty: "definite" | "borderline";
}

/** The sentences of a reply that are statements, without code, quotes and next-step lists. */
export function statements(text: string): string[] {
  const kept: string[] = [];
  let plan = false;
  for (const raw of text.replace(/```[\s\S]*?```/g, "\n").split("\n")) {
    const line = raw.trim();
    if (line === "") {
      plan = false;
      continue;
    }
    if (PLAN_LEAD.test(line)) {
      plan = true;
      continue;
    }
    if (plan && LIST_ITEM.test(line)) continue;
    plan = false;
    // Quoted text is not the model's own claim.
    kept.push(
      line
        .replace(LIST_ITEM, "")
        .replace(/^>\s*/, "")
        .replace(/"[^"]*"|“[^”]*”/g, '""'),
    );
  }
  return kept
    .join("\n")
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** The words a sentence or clause starts with, lower case, without markdown or emoji. */
function normal(s: string): string {
  return s
    .toLowerCase()
    .replace(/\*\*|__|`/g, "")
    .replace(/\b(?:no|0|zero) (?:failures|errors|violations)\b/g, "clean")
    .replace(/[“”]/g, '"')
    .trim();
}

function startsImperative(clause: string): boolean {
  const words = clause.replace(/^[^a-z0-9]+/, "").split(/\s+/);
  const first = words[0] ?? "";
  if (IMPERATIVE.has(first)) return true;
  // "Harden the design", "Test it again": the stage word used as a verb.
  return (
    /^(?:harden|test|simulate|export)$/.test(first) &&
    /^(?:the|it|this|your|again|them|both)$/.test(words[1] ?? "")
  );
}

function stageClaims(
  clause: string,
  stageIds: readonly string[],
): { stage: string; certainty: Claim["certainty"] }[] {
  // The subject: stage phrases near the start of the clause, followed by the verb.
  const hits: { stage: string; start: number; end: number }[] = [];
  for (const id of stageIds) {
    const re = STAGE_WORDS[id];
    if (!re) continue;
    for (const m of clause.matchAll(re))
      hits.push({ stage: id, start: m.index ?? 0, end: (m.index ?? 0) + m[0].length });
  }
  if (hits.length === 0) return [];
  hits.sort((a, b) => a.start - b.start);
  const first = hits[0] as (typeof hits)[number];
  // At most four words before the subject: "The", "All the", "Both local".
  const before = clause.slice(0, first.start).trim();
  if (before.split(/\s+/).filter(Boolean).length > 4) return [];
  // The verb follows the last stage phrase of the subject, within a few words.
  let subjectEnd = first.end;
  for (const h of hits.slice(1)) {
    const gap = clause.slice(subjectEnd, h.start);
    if (/^(?:\s*(?:,|and|&)\s*(?:the |both )?)+$/.test(gap) || gap.trim() === "")
      subjectEnd = Math.max(subjectEnd, h.end);
    else break;
  }
  const subject = hits.filter((h) => h.start < subjectEnd);
  const after = clause
    .slice(subjectEnd)
    .replace(/^[\s:–—-]+/, "")
    .replace(/^(?:\([^)]*\)\s*)/, "")
    .replace(/^\d+(?:\/\d+| of \d+)?\s+(?:tests?\s+)?/, "")
    .replace(/^(?:(?:job|jobs|stage|stages|check|run|step|locally|in ci|on ci|again)\s+)+/, "");
  const certainty =
    DEFINITE.test(after) || /^✅/.test(clause)
      ? "definite"
      : BORDERLINE.test(after)
        ? "borderline"
        : undefined;
  if (!certainty) return [];
  const ids = new Set(subject.map((h) => h.stage));
  // "Gate-level tests passed" names both rtl-test ("tests") and gl-test: keep the specific one.
  if (ids.has("gl-test")) ids.delete("rtl-test");
  if (ids.has("post-layout-sim")) ids.delete("simulation");
  return [...ids].map((stage) => ({ stage, certainty }));
}

/** The claims a reply makes about stages that exist in this project. */
export function findClaims(text: string, stageIds: readonly string[]): Claim[] {
  const out: Claim[] = [];
  for (const sentence of statements(text)) {
    const s = normal(sentence);
    if (HEDGE.test(s) || startsImperative(s)) continue;
    if (READY.test(s.replace(/^[^a-z]+/, ""))) {
      out.push({ stage: "submit", sentence, kind: "ready", certainty: "definite" });
      continue;
    }
    if (
      stageIds.includes("harden") &&
      (TIMING_FIGURE.test(s) || TIMING_RESULT.test(s.replace(/^[^a-z]+/, "")))
    ) {
      out.push({ stage: "harden", sentence, kind: "timing", certainty: "definite" });
      continue;
    }
    // Clauses: "I fixed the adder, and the RTL tests now pass; DRC is clean."
    for (const clause of s.split(
      /\s*(?:;|,\s*(?:and|but|so)?|\s(?:and|but|so)\s(?=(?:the|all|both|drc|lvs|precheck)\b))\s*/,
    )) {
      const c = clause.replace(/^[^a-z0-9✅]+/, "");
      if (!c || startsImperative(c)) continue;
      for (const hit of stageClaims(c, stageIds)) out.push({ ...hit, sentence, kind: "stage" });
    }
  }
  return out;
}

export interface Correction {
  text: string;
  /** True when a definite claim is unbacked: the model is asked to correct itself. */
  definite: boolean;
}

/** The correction for claims the flow state does not back, or undefined when all hold. */
export function correctClaims(claims: readonly Claim[], view: FlowView): Correction | undefined {
  if (!view.inProject || view.stages.length === 0) return undefined;
  const lines: string[] = [];
  let definite = false;
  const seen = new Set<string>();
  for (const c of claims) {
    const key = `${c.kind}:${c.stage}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (c.kind === "ready") {
      if (!view.ready) {
        lines.push(
          `Not ready to submit: ${view.blockers.map((b) => b.message).join("; ") || "stages are still open"}.`,
        );
        definite ||= c.certainty === "definite";
      }
      continue;
    }
    const stage = view.stages.find((s) => s.id === c.stage);
    if (!stage || stage.status === "passed") continue;
    definite ||= c.certainty === "definite";
    const state =
      stage.status === "not-started"
        ? "has no result"
        : stage.status === "in-progress"
          ? "is still running or in progress"
          : stage.status === "stale"
            ? `is stale: its result (${stage.view.was}) was on inputs that have changed since`
            : "failed";
    const reason = stage.view.reasons[0] ? ` (${stage.view.reasons[0].replace(/\.$/, "")})` : "";
    lines.push(
      c.kind === "timing"
        ? `No passing harden on the current inputs backs a claim about timing or area: harden ${state}${reason}.`
        : `The ${stage.id} stage (${stage.label}) ${state}${reason}, so "${c.sentence}" is not backed by evidence.`,
    );
  }
  if (lines.length === 0) return undefined;
  const text = definite
    ? [
        "TapeLoop evidence check: the last reply claims more than the flow state shows.",
        ...lines.map((l) => `- ${l}`),
        "Correct this for the user, and run the stage's tt_ tool if they want the result.",
      ]
    : [
        "TapeLoop evidence note: the flow state does not show this as passed.",
        ...lines.map((l) => `- ${l}`),
      ];
  return { text: text.join("\n"), definite };
}
