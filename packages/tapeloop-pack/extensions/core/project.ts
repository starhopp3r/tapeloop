// The project model for extensions: the one module through which the UI, tools and skills read a
// project's identity and stage status, and record stage results. The model itself lives in
// @tapeloop/shared (detection, info.yaml, stages, .tapeloop/state.json); this module adds Pi's
// inter-extension event bus.
//
// Every recorded result, and every status change refresh() notices, is announced on `pi.events`
// as PROJECT_CHANGED. Other extensions call projectModel(pi.events) and subscribe with
// pi.events.on(PROJECT_CHANGED, ...). Nothing is cached between calls: state.json and the files are
// the truth, so separate model instances never disagree.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { EventBus } from "@earendil-works/pi-coding-agent";
import {
  detectProject,
  type Evidence,
  editInfoYaml,
  finishStage,
  formatProjectStatus,
  type InfoEdits,
  type InfoProblem,
  loadTemplates,
  type ProjectIdentity,
  type ProjectStatus,
  projectStatus,
  type RecordOptions,
  type RunOutcome,
  recordStage,
  type StageRecord,
  startStage,
  type Template,
  validateInfoYaml,
  writeFileAtomic,
} from "@tapeloop/shared";

/** Channel on pi.events for project changes. Payload: ProjectChangedEvent. */
export const PROJECT_CHANGED = "tapeloop:project-changed";

export interface ProjectChangedEvent {
  /** The project root. */
  root: string;
  /** "recorded": a stage result was written; "refreshed": status changed since last announced. */
  reason: "recorded" | "refreshed";
  /** The stage that was recorded, for "recorded". */
  stage?: string;
  status: ProjectStatus;
}

export interface ProjectModel {
  /** Identity and stage table for the project at or above cwd. */
  status(cwd: string): ProjectStatus;
  /** The same as short text: what tt_status returns. */
  summary(cwd: string): string;
  /** Re-reads status and announces it when it differs from the last one this model announced. */
  refresh(cwd: string): ProjectStatus;
  /**
   * Changes info.yaml values in place, keeping its comments and layout (editInfoYaml). Nothing is
   * written when the edit leaves an error on a field it touched; those problems are returned.
   * A written edit is announced like any other change.
   */
  editInfo(cwd: string, edits: InfoEdits): { written: boolean; problems: InfoProblem[] };
  startStage(cwd: string, stage: string, evidence: Pick<Evidence, "command" | "log">): StageRecord;
  finishStage(
    cwd: string,
    stage: string,
    runId: string,
    outcome: RunOutcome & Pick<Evidence, "exitCode" | "log" | "summary">,
  ): StageRecord | undefined;
  /**
   * Records a finished result. CI recorders pass the commit's input fingerprint and the job's
   * times in `options`, so the result is measured against the commit it ran on.
   */
  recordStage(
    cwd: string,
    stage: string,
    source: "local" | "ci",
    outcome: { passed: boolean } & Omit<Evidence, "pid">,
    options?: Pick<RecordOptions, "inputs" | "times">,
  ): StageRecord;
}

/** What makes two statuses different for an announcement: identity, project, statuses and reasons. */
export function statusSignature(status: ProjectStatus): string {
  return JSON.stringify([
    status.identity.root,
    status.identity.template?.id,
    status.identity.pdk,
    status.identity.manifest?.shuttleChoice,
    status.project,
    status.stages.map((s) => [
      s.id,
      s.status,
      s.reasons,
      s.hints,
      s.action,
      s.voided?.at,
      Object.values(s.sources).map((sv) => sv.record.id),
    ]),
    status.readiness?.ready,
    status.notes,
  ]);
}

export interface ProjectModelDeps {
  /** Defaults to the registry in data/templates.json. */
  templates?: readonly Template[];
}

export function projectModel(events: EventBus, deps: ProjectModelDeps = {}): ProjectModel {
  let templates = deps.templates;
  const registry = () => {
    templates ??= loadTemplates();
    return templates;
  };
  const announced = new Map<string, string>();
  const identity = (cwd: string): ProjectIdentity => detectProject(cwd, registry());
  const announce = (event: ProjectChangedEvent) => {
    announced.set(event.root, statusSignature(event.status));
    events.emit(PROJECT_CHANGED, event);
  };
  const recorded = <R extends StageRecord | undefined>(
    id: ProjectIdentity,
    stage: string,
    record: R,
  ): R => {
    announce({ root: id.root, reason: "recorded", stage, status: projectStatus(id) });
    return record;
  };

  return {
    status: (cwd) => projectStatus(identity(cwd)),
    summary: (cwd) => formatProjectStatus(projectStatus(identity(cwd))),
    refresh(cwd) {
      const status = projectStatus(identity(cwd));
      const root = status.identity.root;
      if (announced.get(root) !== statusSignature(status)) {
        announce({ root, reason: "refreshed", status });
      }
      return status;
    },
    editInfo(cwd, edits) {
      const id = identity(cwd);
      const path = join(id.root, "info.yaml");
      const next = editInfoYaml(readFileSync(path, "utf8"), edits);
      const touched = [
        ...Object.keys(edits.project ?? {}).map((k) => `project.${k}`),
        ...Object.keys(edits.pinout ?? {}).map((k) => `pinout.${k}`),
      ];
      const problems = validateInfoYaml(next, id.template).problems.filter(
        (p) => p.severity === "error" && touched.includes(p.path),
      );
      if (problems.length > 0) return { written: false, problems };
      writeFileAtomic(path, next);
      const status = projectStatus(identity(cwd));
      announce({ root: status.identity.root, reason: "refreshed", status });
      return { written: true, problems: [] };
    },
    startStage(cwd, stage, evidence) {
      const id = identity(cwd);
      return recorded(id, stage, startStage(id, stage, evidence));
    },
    finishStage(cwd, stage, runId, outcome) {
      const id = identity(cwd);
      return recorded(id, stage, finishStage(id, stage, runId, outcome));
    },
    recordStage(cwd, stage, source, outcome, options) {
      const id = identity(cwd);
      return recorded(id, stage, recordStage(id, stage, source, outcome, options));
    },
  };
}
