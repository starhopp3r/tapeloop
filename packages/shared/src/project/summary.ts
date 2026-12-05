/**
 * The project summary and stage table as short text, for the tt_status tool and anything else that
 * shows status in plain text. One line per stage, so the model can always afford to read it.
 */
import { liveNow, templateLive } from "../live/live.js";
import { ciToolsLine, shuttleFacts } from "../live/words.js";
import type { ProjectStatus, StageRecord, StageView, VoidRun } from "./state.js";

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

function recordText(r: StageRecord): string {
  const when = (r.finishedAt ?? r.startedAt).slice(0, 16).replace("T", " ");
  if (r.source === "ci") {
    const where = [
      r.evidence.job ?? "CI",
      r.evidence.commit ? `@${r.evidence.commit.slice(0, 7)}` : "",
    ].join("");
    return `CI ${where}${r.evidence.runUrl ? ` ${r.evidence.runUrl}` : ""}, ${when}`;
  }
  const what = r.evidence.summary ?? r.evidence.command ?? "local run";
  return `local: ${what}${r.evidence.log ? ` (log ${r.evidence.log})` : ""}, ${when}`;
}

/** The evidence: the check's, or each source's result (marked when it no longer counts). */
function evidenceText(stage: StageView): string {
  const e = stage.evidence;
  if (!e) return "";
  if (e.kind === "check") return e.what;
  const parts = (["local", "ci"] as const).flatMap((source) => {
    const sv = stage.sources[source];
    if (!sv) return [];
    const mark =
      sv.status === stage.status || stage.status === "stale"
        ? ""
        : ` [${sv.status.replace("-", " ")}]`;
    return [`${recordText(sv.record)}${mark}`];
  });
  return parts.join("; ");
}

function whereItRuns(stage: StageView): string {
  if (stage.local && stage.ci) return `local or CI (${stage.ci.job})`;
  if (stage.ci) return `CI only (${stage.ci.job})`;
  return "local only";
}

/**
 * A void run, said for what it was: it is not evidence and changed nothing (ADR 0003, Amendments,
 * 2026-11-25). It leads the line, so clipping never hides it.
 */
export function voidText(v: VoidRun): string {
  if (v.reason === "precondition") {
    const why = v.summary.replace(/^[\w-]+ did not run: /, "").replace(/\.$/, "");
    return `last local run did not start, not evidence (${why})`;
  }
  const what =
    v.reason === "cancelled" ? "cancelled" : "stopped because the container runtime went away";
  return `last local run ${what}, not evidence`;
}

function stageDetail(stage: StageView, status: ProjectStatus): string {
  const detail = stageDetailOf(stage, status);
  return stage.voided ? phrases([voidText(stage.voided), detail]) : detail;
}

function stageDetailOf(stage: StageView, status: ProjectStatus): string {
  if (stage.mode === "submit") {
    const r = status.readiness;
    if (!r) return "";
    const closed =
      r.shuttle && !r.shuttle.open ? `no shuttle is open for this template (${r.shuttle.id})` : "";
    if (r.ready)
      return closed
        ? `ready, but ${closed}: nothing can be submitted until one opens`
        : `ready: submit at ${r.url} (TapeLoop does not submit)`;
    return `blocked by ${r.blockers.map((b) => b.stage).join(", ")}${closed ? `; ${closed}` : ""}`;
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
      return `was ${stage.was === "unjudged" ? "ran, not judged" : stage.was}; ${phrases([stage.reasons.join(", ")])}`;
    case "failed":
    case "in-progress":
      // A disagreement between local and CI leads, so a clipped line still shows it.
      if (stage.disagreement) {
        return phrases([...stage.reasons, evidenceText(stage), ...stage.hints]);
      }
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
  if (status.readiness?.shuttle) {
    // Not clipped: the model quotes shuttle dates only from here (ADR 0011).
    lines.push(`Shuttle: ${status.readiness.shuttle.facts}`);
    if (t) {
      const now = liveNow();
      const live = templateLive(t, now);
      const mine = status.readiness.shuttle.id;
      for (const s of live.open.filter((x) => x.id !== mine))
        lines.push(
          `Also open on ${t.pin.pdk}: ${shuttleFacts(s.id, { value: s, ...live.openAsOf }, now)}`,
        );
    }
  }
  // CI runs other tools than the pins when tt-gds-action's tag moved (ADR 0004, Amendments,
  // 2026-12-05). Not clipped: it carries both versions of each tool.
  if (t) {
    const now = liveNow();
    const ci = ciToolsLine(t, templateLive(t, now), now, identity.shuttle);
    if (ci) lines.push(ci);
  }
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
