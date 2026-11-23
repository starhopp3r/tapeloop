/**
 * The project summary and stage table as short text, for the tt_status tool and anything else that
 * shows status in plain text. One line per stage, so the model can always afford to read it.
 */
import type { ProjectStatus, StageView } from "./state.js";

const WIDTH = 130;

function clip(text: string, width = WIDTH): string {
  return text.length <= width ? text : `${text.slice(0, width - 1)}…`;
}

/** Joins phrases with "; ", dropping empty ones and each phrase's final full stop. */
function phrases(items: (string | undefined)[]): string {
  return items
    .filter((x): x is string => Boolean(x))
    .map((x) => x.replace(/\.$/, ""))
    .join("; ");
}

function evidenceText(stage: StageView): string {
  const e = stage.evidence;
  if (!e) return "";
  if (e.kind === "check") return e.what;
  const when = (e.finishedAt ?? e.startedAt).slice(0, 16).replace("T", " ");
  if (e.kind === "ci") {
    const where = [
      e.evidence.job ?? "CI",
      e.evidence.commit ? `@${e.evidence.commit.slice(0, 7)}` : "",
    ].join("");
    return `CI ${where}${e.evidence.runUrl ? ` ${e.evidence.runUrl}` : ""}, ${when}`;
  }
  const what = e.evidence.summary ?? e.evidence.command ?? "local run";
  return `local: ${what}${e.evidence.log ? ` (log ${e.evidence.log})` : ""}, ${when}`;
}

function whereItRuns(stage: StageView): string {
  if (stage.local && stage.ci) return `local or CI (${stage.ci.job})`;
  if (stage.ci) return `CI only (${stage.ci.job})`;
  return "local only";
}

function stageDetail(stage: StageView, status: ProjectStatus): string {
  if (stage.mode === "submit") {
    const r = status.readiness;
    if (!r) return "";
    return r.ready
      ? `ready: submit at ${r.url} (TapeLoop does not submit)`
      : `blocked by ${r.blockers.map((b) => b.stage).join(", ")}`;
  }
  const detail = designDetail(stage);
  if (stage.status === "passed") return detail;
  // A setup stage says exactly what to do; an advisory one says it does not hold anything back.
  if (stage.action) {
    const why = stage.status === "stale" ? detail : phrases(stage.reasons);
    return phrases([stage.action, stage.status === "not-started" ? undefined : why]);
  }
  if (stage.advisory) return phrases(["advisory", detail]);
  return detail;
}

function designDetail(stage: StageView): string {
  switch (stage.status) {
    case "passed":
      return phrases([evidenceText(stage), ...stage.hints.slice(0, 1)]);
    case "stale":
      return `was ${stage.was}; ${phrases([stage.reasons.join(", ")])}`;
    case "failed":
    case "in-progress":
      return phrases([evidenceText(stage), ...stage.reasons, ...stage.hints]);
    default:
      return phrases([
        ...stage.reasons.slice(0, 1),
        ...stage.hints.slice(0, 1),
        stage.mode === "run" ? whereItRuns(stage) : undefined,
      ]);
  }
}

/** Short multi-line text: one summary line, notes, then one line per stage. */
export function formatProjectStatus(status: ProjectStatus): string {
  const { identity, project } = status;
  if (!identity.isTinyTapeout) {
    return [`Not a Tiny Tapeout project: ${identity.root}`, ...identity.notes].join("\n");
  }
  const t = identity.template;
  const name = project?.title ? `"${project.title}"` : "(untitled)";
  const shape = [project?.topModule, project?.tiles ? `${project.tiles} tiles` : undefined]
    .filter(Boolean)
    .join(", ");
  const head = [
    shape ? `${name} (${shape})` : name,
    t ? `${t.id} template (${t.kind})` : "template unknown",
    identity.pdk ? `PDK ${identity.pdk}` : "PDK unknown",
    identity.shuttle ? `shuttle ${identity.shuttle}` : undefined,
  ].filter(Boolean);
  const lines = [clip(head.join(", "))];
  lines.push(
    identity.source === "project.json"
      ? `Identity: .tapeloop/project.json (created by TapeLoop from ${identity.manifest?.createdFrom.commit.slice(0, 12)})`
      : "Identity: inferred from info.yaml and the workflows (not created by TapeLoop)",
  );
  for (const note of [...identity.notes, ...status.notes]) lines.push(clip(`Note: ${note}`));
  if (!t) return lines.join("\n");

  const idWidth = Math.max(...status.stages.map((s) => s.id.length));
  const statusText = (s: StageView) =>
    s.mode === "submit"
      ? status.readiness?.ready
        ? "ready"
        : "not ready"
      : s.status.replace("-", " ");
  lines.push("Stages:");
  for (const stage of status.stages) {
    const row = `  ${stage.id.padEnd(idWidth)}  ${statusText(stage).padEnd(11)}  ${stageDetail(stage, status)}`;
    lines.push(clip(row.trimEnd()));
  }
  return lines.join("\n");
}
