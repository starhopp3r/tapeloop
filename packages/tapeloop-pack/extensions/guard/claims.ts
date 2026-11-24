// The evidence check on claims: when the model's reply says a stage passed (or quotes timing or
// area, which only a harden can back), compare that with the flow state and say so when the
// evidence is missing, stale or failed. It reads English sentences with keywords, so it misses
// paraphrases and never blocks anything; docs/security.md says so.
import type { FlowView } from "../ui/flow.ts";

/** Words that name each stage, by stage id. Stages a template lacks are ignored. */
const STAGE_WORDS: Record<string, RegExp> = {
  "rtl-test": /\b(rtl tests?|cocotb tests?|unit tests?|the tests|all tests|tests|testbench)\b/,
  "gl-test": /\b(gate[- ]level (tests?|simulation)|gl[- ]tests?)\b/,
  harden: /\b(harden(ing)?|librelane( run| flow)?|the flow|gds (build|generation))\b/,
  docs: /\b(docs check|documentation check|docs stage)\b/,
  precheck: /\bprecheck\b/,
  drc: /\b(drc|design rule check)\b/,
  lvs: /\blvs\b/,
  simulation: /\b(simulation|ngspice)\b/,
  "post-layout-sim": /\bpost[- ]layout sim(ulation)?\b/,
  export: /\b(gds and lef export|export( stage)?)\b/,
  viewer: /\bviewer( job)?\b/,
};

const POSITIVE =
  /\b(pass(es|ed|ing)?|succeed(s|ed)?|successful(ly)?|green|clean|is done|are done|completed?|all good|no (errors|violations|failures))\b|✅/;
const NEGATIVE =
  /\b(not|n't|never|no longer|fail(s|ed|ing|ure)?|stale|until|unless|once|if|whether|should|will|would|could|might|need(s|ed)? to|let me|i'll|going to|next|yet|try|run(ning)? (it|them|the))\b|\?/;
const TIMING_AREA =
  /\b(timing (is )?(met|clean|closes|closed)|(positive|no negative) slack|slack (is|of) |setup slack|hold slack|utili[sz]ation (is|of)|fits in (one|a|\d+) tiles?|area (is|of) )/;
const READY = /\bready (to|for) (submit|submission|tape ?out)\b/;

export interface Claim {
  stage: string;
  sentence: string;
  /** "timing" when the claim is about timing or area; "ready" for readiness. */
  kind: "stage" | "timing" | "ready";
}

function sentences(text: string): string[] {
  return text
    .replace(/```[\s\S]*?```/g, " ")
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** The positive claims a reply makes about stages that exist in this project. */
export function findClaims(text: string, stageIds: readonly string[]): Claim[] {
  const out: Claim[] = [];
  for (const sentence of sentences(text)) {
    const s = sentence.toLowerCase();
    if (NEGATIVE.test(s)) continue;
    if (READY.test(s)) {
      out.push({ stage: "submit", sentence, kind: "ready" });
      continue;
    }
    if (TIMING_AREA.test(s) && stageIds.includes("harden")) {
      out.push({ stage: "harden", sentence, kind: "timing" });
      continue;
    }
    if (!POSITIVE.test(s)) continue;
    const named = stageIds.filter((id) => STAGE_WORDS[id]?.test(s));
    // "gate-level tests pass" names both rtl-test ("tests") and gl-test: keep the specific one.
    const specific = named.includes("gl-test") ? named.filter((id) => id !== "rtl-test") : named;
    const withoutPost = specific.includes("post-layout-sim")
      ? specific.filter((id) => id !== "simulation")
      : specific;
    for (const stage of withoutPost) out.push({ stage, sentence, kind: "stage" });
  }
  return out;
}

/** The correction for claims the flow state does not back, or undefined when all hold. */
export function correctClaims(claims: readonly Claim[], view: FlowView): string | undefined {
  if (!view.inProject || view.stages.length === 0) return undefined;
  const lines: string[] = [];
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
      }
      continue;
    }
    const stage = view.stages.find((s) => s.id === c.stage);
    if (!stage || stage.status === "passed") continue;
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
  return [
    "TapeLoop evidence check: the last reply claims more than the flow state shows.",
    ...lines.map((l) => `- ${l}`),
    "Correct this for the user, and run the stage's tt_ tool if they want the result.",
  ].join("\n");
}
