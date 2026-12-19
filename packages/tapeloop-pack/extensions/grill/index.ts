// The grilling's decision map (ADR 0008 and ADR 0014, Amendments, 2026-11-30): tt_decisions. The
// agent maps every decision the spec needs before asking anything; the tool then puts each topic's
// known decisions to the user as one batch ("I will assume these; say if any is wrong"), asks each
// judgment decision alone with its options and costs, asks a follow-up an answer opened next, shows
// where the interview is ("Topic 3 of 8, …"), and offers "That's enough" on every question: TapeLoop
// then decides the rest and marks each one assumed, not agreed. The map is .tapeloop/grilling.json.

import type {
  AgentToolResult,
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import {
  addDecision,
  answerDecision,
  askQuestion,
  confirmBatch,
  confirmQuestion,
  DEFAULT_TOPICS,
  type DecisionMap,
  decisionLines,
  detectProject,
  ENOUGH,
  grillProgress,
  loadTemplates,
  type MapInput,
  mapProblems,
  newMap,
  nextStep,
  readMap,
  reviseDecision,
  sayEnough,
  summaryText,
  writeMap,
} from "@tapeloop/shared";
import { Type } from "typebox";
import { askUser, type Question, type QuestionDetails } from "../ui/question.ts";

function text(t: string): { type: "text"; text: string } {
  return { type: "text", text: t };
}

function err(t: string): AgentToolResult<unknown> {
  return { content: [text(t)], details: {}, isError: true };
}

const OptionSchema = Type.Object({
  label: Type.String({ description: "The option, a few words." }),
  cost: Type.String({
    description: "What choosing it costs: area, speed, pins, effort, what is given up.",
  }),
});

const DecisionSchema = Type.Object({
  id: Type.String({ description: "A short slug: run-clock, isa, program-memory." }),
  topic: Type.String({ description: "The id of its topic." }),
  question: Type.String({ description: "The decision as a question, one line." }),
  kind: Type.Union([Type.Literal("known"), Type.Literal("judgment")], {
    description:
      "known: the project's files or Tiny Tapeout's documents already answer it (put to the user in its topic's batch); judgment: it needs the user's judgment (asked alone, with options and costs).",
  }),
  proposal: Type.String({
    description:
      "known: the answer; judgment: the recommended option's label, which is also the first option.",
  }),
  source: Type.Optional(
    Type.String({
      description: "known: where the answer comes from (a project file, a Tiny Tapeout page).",
    }),
  ),
  options: Type.Optional(
    Type.Array(OptionSchema, {
      description: "judgment: two to five options, recommended first, each with its cost.",
    }),
  ),
});

export interface GrillDeps {
  /** Replaces the asking (tests). */
  ask?: (ctx: ExtensionContext, questions: Question[]) => Promise<QuestionDetails>;
}

export function createGrill(pi: ExtensionAPI, deps: GrillDeps = {}) {
  const subagent = process.env.TAPELOOP_SUBAGENT || undefined;
  const ask = (ctx: ExtensionContext, qs: Question[], signal?: AbortSignal) =>
    deps.ask ? deps.ask(ctx, qs) : askUser(ctx, qs, signal);

  const rootOf = (ctx: ExtensionContext) => {
    const id = detectProject(ctx.cwd, loadTemplates());
    return id.isTinyTapeout ? id.root : ctx.cwd;
  };

  /** What the agent does next, with where the interview is. */
  function nextLine(m: DecisionMap): string {
    const step = nextStep(m);
    if (step.kind === "done")
      return `${grillProgress(m)}. Call tt_decisions with action finish for the summary and the spec's lines.`;
    return `${grillProgress(m)}. Next: tt_decisions action next (it asks the ${step.kind === "confirm" ? `batch of ${step.decisions.length} for "${step.topic.title}"` : `decision "${step.decision.id}"`}).`;
  }

  function enoughResult(root: string, m: DecisionMap): AgentToolResult<unknown> {
    const assumed = sayEnough(m);
    writeMap(root, m);
    return {
      content: [
        text(
          [
            `The user said that's enough. TapeLoop decided the ${assumed.length} remaining decision${assumed.length === 1 ? "" : "s"}; each is marked assumed, not agreed:`,
            ...assumed.map((d) => `- ${d.question}: ${d.answer}`),
            "Ask nothing more. Call tt_decisions action finish, show its summary, and list these as assumed.",
          ].join("\n"),
        ),
      ],
      details: { enough: true, assumed: assumed.map((d) => d.id) },
    };
  }

  pi.registerTool({
    name: "tt_decisions",
    label: "GrillDecision map",
    description: [
      "The grilling's decision map (grill-with-docs and grilling skills). action map: before asking anything, give every decision the spec will need, grouped into topics (the ten default topics unless dropped with a reason); each decision is known (the project or Tiny Tapeout's documents answer it) or judgment (options with costs, recommended first).",
      "action next: asks the next thing: a topic's known decisions as one batch, or one judgment decision; every question shows the progress and offers \"That's enough\", after which TapeLoop decides the rest, marked assumed.",
      "action revise: records the user's correction to a batch item. action add: a follow-up an answer opened, or a decision that conflicts with an earlier answer; it is asked next.",
      "action finish: the summary (agreed, assumed, open questions for research) and the lines for the spec's Decisions and assumptions. The map is .tapeloop/grilling.json.",
    ].join(" "),
    promptSnippet: "Map every decision before grilling, then ask them topic by topic with progress",
    parameters: Type.Object({
      action: Type.Union([
        Type.Literal("map"),
        Type.Literal("next"),
        Type.Literal("revise"),
        Type.Literal("add"),
        Type.Literal("finish"),
        Type.Literal("status"),
      ]),
      design: Type.Optional(Type.String({ description: "map: the design, one line." })),
      process: Type.Optional(Type.Union([Type.Literal("light"), Type.Literal("full")])),
      topics: Type.Optional(
        Type.Array(Type.Object({ id: Type.String(), title: Type.String() }), {
          description: `map: the topics in the order to ask them. Defaults: ${DEFAULT_TOPICS.map((t) => `${t.id} (${t.title})`).join(", ")}.`,
        }),
      ),
      dropped: Type.Optional(
        Type.Array(Type.Object({ topic: Type.String(), reason: Type.String() }), {
          description: "map: each default topic left out, with a one-line reason.",
        }),
      ),
      decisions: Type.Optional(Type.Array(DecisionSchema, { description: "map: every decision." })),
      decision: Type.Optional(
        Type.Object(
          {
            ...DecisionSchema.properties,
            after: Type.Optional(
              Type.String({ description: "add: the decision whose answer opened it." }),
            ),
            conflicts: Type.Optional(
              Type.String({ description: "add: the earlier decision it conflicts with." }),
            ),
          },
          { description: "add: the decision to add to the map." },
        ),
      ),
      id: Type.Optional(Type.String({ description: "revise: the decision to change." })),
      answer: Type.Optional(Type.String({ description: "revise: what the user said instead." })),
    }),
    async execute(_id, params, signal, _onUpdate, ctx) {
      if (subagent) return err("A sub-agent does not grill the user; report to the parent.");
      const root = rootOf(ctx);
      if (params.action === "map") {
        const input: MapInput = {
          design: params.design ?? "",
          process: params.process ?? "light",
          topics: params.topics ?? [],
          dropped: params.dropped ?? [],
          decisions: (params.decisions ?? []) as MapInput["decisions"],
        };
        const problems = mapProblems(input);
        if (problems.length > 0)
          return err(
            [
              "The map is not ready:",
              ...problems.map((p) => `- ${p}`),
              "Fix these and call map again.",
            ].join("\n"),
          );
        const m = newMap(input);
        writeMap(root, m);
        const known = m.decisions.filter((d) => d.kind === "known").length;
        return {
          content: [
            text(
              [
                `GrillDecision map: ${m.topics.length} topics, ${m.decisions.length} decisions (${known} known, put as one batch per topic; ${m.decisions.length - known} for the user's judgment, asked one at a time).`,
                nextLine(m),
              ].join("\n"),
            ),
          ],
          details: { topics: m.topics.length, decisions: m.decisions.length, known },
        };
      }
      const m = readMap(root);
      if (!m) return err("There is no decision map: call tt_decisions with action map first.");
      if (params.action === "status")
        return { content: [text(`${nextLine(m)}\n\n${summaryText(m)}`)], details: { map: m } };
      if (params.action === "revise") {
        if (!params.id || !params.answer) return err("revise needs id and answer.");
        const d = reviseDecision(m, params.id, params.answer);
        if (!d) return err(`No decision "${params.id}".`);
        writeMap(root, m);
        return {
          content: [
            text(
              `Recorded: ${d.question}: ${d.answer} (agreed). If this answer opens a decision or conflicts with an earlier one, add it; then ${nextLine(m)}`,
            ),
          ],
          details: { id: d.id },
        };
      }
      if (params.action === "add") {
        if (!params.decision) return err("add needs a decision.");
        const problems = addDecision(m, params.decision as Parameters<typeof addDecision>[1]);
        if (problems.length > 0) return err(problems.map((p) => `- ${p}`).join("\n"));
        writeMap(root, m);
        return {
          content: [text(`Added "${params.decision.id}"; it is asked next. ${nextLine(m)}`)],
          details: {},
        };
      }
      if (params.action === "finish") {
        if (!m.finished) m.finished = new Date().toISOString();
        writeMap(root, m);
        return {
          content: [
            text(
              [
                summaryText(m),
                "",
                'The spec\'s "Decisions and assumptions" lines (write them as they are; agreed values are binding, assumed ones are the first candidates for research):',
                ...decisionLines(m),
              ].join("\n"),
            ),
          ],
          details: { finished: true },
        };
      }
      // next
      const step = nextStep(m);
      if (step.kind === "done") return { content: [text(nextLine(m))], details: { done: true } };
      const q =
        step.kind === "confirm"
          ? confirmQuestion(m, step.topic, step.decisions)
          : askQuestion(m, step.decision);
      const details = await ask(ctx, [{ ...q, allowOther: true }], signal);
      if (details.error)
        return {
          content: [
            text(
              `${details.error} Settle the rest yourself: call tt_decisions with action next no more; list the remaining decisions as assumptions in plain text.`,
            ),
          ],
          details: { error: details.error },
        };
      const a = details.answers[0];
      if (details.cancelled || !a)
        return {
          content: [
            text("The user closed the question without answering. Stop and wait for the user."),
          ],
          details: { cancelled: true },
        };
      if (a.label === ENOUGH) return enoughResult(root, m);
      if (step.kind === "confirm") {
        const ids = step.decisions.map((d) => d.id);
        if (a.wasCustom) {
          // The user typed a correction: everything they did not name stands as agreed; the agent
          // records each correction with revise.
          confirmBatch(m, ids);
          writeMap(root, m);
          return {
            content: [
              text(
                [
                  `The user corrected the batch for "${step.topic.title}": "${a.label}".`,
                  `Items: ${step.decisions.map((d, i) => `${i + 1}. ${d.id}`).join(", ")}.`,
                  "Record each correction with tt_decisions action revise (id, answer); the items not named stand as agreed. If a correction opens a decision or conflicts with an earlier answer, add it.",
                ].join("\n"),
              ),
            ],
            details: { corrected: a.label, ids },
          };
        }
        confirmBatch(m, ids);
        writeMap(root, m);
        return {
          content: [
            text(
              `Agreed as proposed: ${step.decisions.map((d) => d.id).join(", ")}. ${nextLine(m)}`,
            ),
          ],
          details: { agreed: ids },
        };
      }
      const d = answerDecision(m, step.decision.id, a.label);
      writeMap(root, m);
      return {
        content: [
          text(
            [
              `${step.decision.question}: ${d?.answer} (${d?.status === "open" ? "open: research first; the recommended answer stands as an assumption" : a.wasCustom ? "agreed, in the user's words" : "agreed"}).`,
              "If this answer opens a new decision or conflicts with an earlier one, add it (action add, with after or conflicts) before calling next.",
              nextLine(m),
            ].join("\n"),
          ),
        ],
        details: { id: step.decision.id, status: d?.status, answer: d?.answer },
      };
    },
  });
}

export default function grill(pi: ExtensionAPI) {
  createGrill(pi);
}
